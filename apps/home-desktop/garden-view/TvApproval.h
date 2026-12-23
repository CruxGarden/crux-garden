#pragma once

#include <QString>
#include <QByteArray>
#include <chrono>
#include <QObject>
#include <QSocketNotifier>
#include <QTimer>
#include <functional>
#include <utility>
#ifdef Q_OS_LINUX
#include <cerrno>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/un.h>
#include <time.h>
#include <unistd.h>
#endif

namespace TvApproval {
// STATUS carries an absolute deadline from the same OS, never wall time.
inline qint64 bootMilliseconds() {
#ifdef Q_OS_LINUX
    timespec value{};
    if (::clock_gettime(CLOCK_BOOTTIME,&value)!=0) return -1;
    return qint64(value.tv_sec)*1000 + value.tv_nsec/1000000;
#else
    // Only the isolated parser fixture runs off Linux.
    using namespace std::chrono;
    return duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
#endif
}

inline bool supported(const QString &role,const QString &client) {
    return (role=="games" && (client=="heroic" || client=="steam" || client=="retroarch")) ||
           ((role=="films" || role=="music") && client=="jellyfin");
}

// A new visit, even to the same app, must obtain its own offer. Never give
// QML the nonce, a Flatpak reference, an executable or a socket path.
class Offer {
    QString area,key;
    quint64 visit=0;
    QByteArray nonce;
    qint64 expiry=0;
public:
    int remainingMs(qint64 now=bootMilliseconds()) const {
        if (nonce.isEmpty() || now<0 || expiry<=now || expiry-now>180000) return 0;
        return int(expiry-now);
    }
    bool accept(const QString &role,const QString &client,quint64 generation,const QByteArray &reply) {
        nonce.clear();
        if (!supported(role,client)) return false;
        const auto prefix="OFFER "+client.toLatin1()+" ";
        if (!reply.startsWith(prefix) || reply.size()>64 || reply.size()<prefix.size()+35 ||
            reply.at(prefix.size()+32)!=' ' || !reply.endsWith('\n')) return false;
        const auto token=reply.mid(prefix.size(),32);
        for (char c:token) if (!(c>='0' && c<='9') && !(c>='a' && c<='f')) return false;
        const auto stamp=reply.sliced(prefix.size()+33).chopped(1);
        bool valid=false;
        expiry=stamp.toLongLong(&valid);
        if (!valid || QByteArray::number(expiry)!=stamp) return false;
        area=role;
        key=client;
        visit=generation;
        nonce=token;
        if (!remainingMs()) { nonce.clear(); return false; }
        return true;
    }
    bool matches(const QString &role,const QString &client,quint64 generation) const {
        return remainingMs()>0 && visit==generation && area==role && key==client;
    }
    // A status check must never replace a reviewed nonce or renew its deadline.
    bool confirms(const QString &role,const QString &client,quint64 generation,const QByteArray &reply) const {
        return matches(role,client,generation) &&
            reply=="OFFER "+key.toLatin1()+" "+nonce+" "+QByteArray::number(expiry)+"\n";
    }
    QByteArray take(const QString &role,const QString &client,quint64 generation) {
        const bool ok=matches(role,client,generation);
        const auto token=std::exchange(nonce,{});
        return ok ? "INSTALL "+key.toLatin1()+" "+token+"\n" : QByteArray{};
    }
};

#ifdef Q_OS_LINUX
inline bool rootPeer(int fd) {
    ucred peer{};
    socklen_t size=sizeof(peer);
    return ::getsockopt(fd,SOL_SOCKET,SO_PEERCRED,&peer,&size)==0 && size==sizeof(peer) && peer.uid==0;
}
inline int connectOwner() {
    const char directory[]="/run/crux-client-approval";
    const sockaddr_un address{AF_UNIX,"/run/crux-client-approval/offer"};
    struct stat parent{},node{};
    // The session runs as greetd. Check its primary group and refuse
    // redirected paths or a listener running as the shared account.
    if (::geteuid()==0 || ::lstat(directory,&parent)!=0 || !S_ISDIR(parent.st_mode) ||
        parent.st_uid!=0 || parent.st_gid!=::getgid() || (parent.st_mode&07777)!=0750 ||
        ::lstat(address.sun_path,&node)!=0 || !S_ISSOCK(node.st_mode) ||
        node.st_uid!=0 || node.st_gid!=parent.st_gid || (node.st_mode&07777)!=0660) return -1;
    const int fd=::socket(AF_UNIX,SOCK_STREAM|SOCK_CLOEXEC|SOCK_NONBLOCK,0);
    if (fd<0) return -1;
    if (::connect(fd,reinterpret_cast<const sockaddr *>(&address),sizeof(address))==0 && rootPeer(fd)) return fd;
    ::close(fd);
    return -1;
}
#endif

// Each request gets one reply terminated by EOF. Only INSTALL may hold
// the socket open while the owner deploys the reviewed transaction.
class Exchange final : public QObject {
    using Receive=std::function<void(QByteArray)>;
#ifdef Q_OS_LINUX
    QSocketNotifier reader{QSocketNotifier::Read};
    QTimer deadline;
    QByteArray reply;
    Receive receive;
    bool installing=false;
    void finish(bool complete) {
        auto done=std::move(receive);
        auto message=std::move(reply);
        if (installing && message!="INSTALLED\n" && message!="FAILED\n" && message!="DENIED\n")
            complete=false;
        cancel();
        if (done) done(complete ? message : QByteArray{});
    }
    void readReply() {
        char bytes[65];
        for (;;) {
            const auto n=::recv(reader.socket(),bytes,sizeof(bytes),MSG_DONTWAIT);
            if (n<0 && (errno==EAGAIN || errno==EINTR)) return;
            if (n<=0) return finish(n==0);
            if (reply.size()+n>64) return finish(false);
            reply.append(bytes,n);
        }
    }
#endif
public:
    static constexpr int probeTimeout=1500;
    static constexpr int installTimeout=600000;
    explicit Exchange(QObject *parent=nullptr) : QObject(parent) {
#ifdef Q_OS_LINUX
        deadline.setSingleShot(true);
        deadline.setTimerType(Qt::PreciseTimer);
        connect(&deadline,&QTimer::timeout,this,[this]{ finish(false); });
        connect(&reader,&QSocketNotifier::activated,this,[this]{ readReply(); });
#endif
    }
    ~Exchange() override { cancel(); }
    void cancel() {
#ifdef Q_OS_LINUX
        deadline.stop();
        reader.setEnabled(false);
        if (reader.isValid()) {
            ::close(reader.socket());
            reader.setSocket(-1);
        }
        receive={};
        reply.clear();
#endif
    }
    bool request(const QByteArray &command,Receive done) {
#ifdef Q_OS_LINUX
        return begin(connectOwner(),command,std::move(done));
#else
        Q_UNUSED(command)
        Q_UNUSED(done)
        return false;
#endif
    }
#ifdef Q_OS_LINUX
    // Takes ownership of an already-verified descriptor. Tests use a private socketpair.
    bool begin(int fd,const QByteArray &command,Receive done) {
        if (fd<0) return false;
        if (reader.isValid() || command.isEmpty() ||
            ::send(fd,command.constData(),command.size(),MSG_NOSIGNAL|MSG_DONTWAIT)!=command.size() ||
            ::shutdown(fd,SHUT_WR)!=0) {
            ::close(fd);
            return false;
        }
        receive=std::move(done);
        reader.setSocket(fd);
        reader.setEnabled(true);
        installing=command.startsWith("INSTALL ");
        deadline.start(installing ? installTimeout : probeTimeout);
        return true;
    }
#endif
};
} // namespace TvApproval
