#pragma once
#include <QCoreApplication>
#include <QDir>
#include <QJsonObject>
#include <QTimer>
#include <QRegularExpression>
#include <cstdio>
#ifdef Q_OS_UNIX
#include <fcntl.h>
#include <unistd.h>

// The no-argument TV window has a one-way startup channel. Separate it
// from stdout before starting Qt or Chromium. It carries at most six fixed
// bytes, closes on exec, and ends before the local page is served.
class TvStartup {
    int fd = -1;
    const char *next = "TQALWR";
    void closeChannel() {
        if (fd >= 0) ::close(fd);
        fd = -1;
    }
public:
    explicit TvStartup(bool direct) {
        if (!direct) return;
        fd = ::fcntl(STDOUT_FILENO, F_DUPFD_CLOEXEC, 3);
        if (::dup2(STDERR_FILENO, STDOUT_FILENO) < 0) {
            ::close(STDOUT_FILENO);
            closeChannel();
        }
    }
    TvStartup(const TvStartup &) = delete;
    TvStartup &operator=(const TvStartup &) = delete;
    ~TvStartup() { closeChannel(); }
    void mark(char step) {
        if (fd < 0) return;
        if (*next != step || ::write(fd, next, 1) != 1) {
            closeChannel();
            return;
        }
        ++next;
        if (!*next) closeChannel();
    }
};
#endif

// Parse before Qt can consume command-line options. Only a family already
// provisioned on this TV can be selected, never a user-supplied endpoint.
struct TvEntry {
    enum Mode { Invalid, Visit, Standby, ContactHost, ContactGuest, InvitedTrio, FamilyName, SetupStatus, Listen, ListenRelay, ListenLookup,
                AnswerDirect, AnswerRelay, AnswerLookup } mode = Invalid;
    QString family, relay, discovery, groupTag;
    bool trio = false;

    bool contact() const { return mode == ContactHost || mode == ContactGuest; }
    bool listening() const { return mode == Listen || mode == ListenRelay || mode == ListenLookup; }
    bool answering() const { return mode == AnswerDirect || mode == AnswerRelay || mode == AnswerLookup; }

    // The final argument pins the guest number and ordered public roster
    // through Home's one-shot listen and its later foreground answer.
    static int tagSeat(const QString &tag, bool includeHost = false) {
        static const QRegularExpression pattern(R"(\Agroup:[123]:[a-f0-9]{64}\z)");
        if (!pattern.match(tag).hasMatch()) return -1;
        const int seat = tag.at(6).digitValue() - 1;
        return seat == 0 && !includeHost ? -1 : seat;
    }

    static bool matchesProfile(const QJsonObject &options, const QString &tag) {
        if (!options.contains("groupSeat")) return tag.isEmpty();
        const int seat = tagSeat(tag);
        return seat >= 0 && options.value("groupSeat").toInt(-1) == seat;
    }

    // An opted-in route must still match the address shown by Home.
    // A changed or revoked grant never turns a lookup or relay into direct.
    bool approved(const QJsonObject &options, const QString &currentTag = {}) const {
        if (family.isEmpty() || options.value("family").toString() != family || currentTag != groupTag) return false;
        if (!matchesProfile(options, groupTag)) return false;
        if (mode == ListenRelay || mode == AnswerRelay)
            return !relay.isEmpty() && options.value("relay").toString() == relay;
        if (mode == ListenLookup || mode == AnswerLookup)
            return !discovery.isEmpty() && options.value("discovery").toString() == discovery;
        return mode == Listen || mode == AnswerDirect;
    }

    // The offline installer VM has a display but no render node. Keep
    // hardware rendering on TVs that have a usable GPU.
    static bool needsSoftware(const QDir &dri) {
        return dri.entryList({"renderD*"}, QDir::Files | QDir::System | QDir::Readable | QDir::Writable).isEmpty();
    }

    static TvEntry parse(int argc, char **argv) {
        if (argc < 2 || QByteArrayView(argv[1]) != "--trio") return parsePrimary(argc, argv);
        if (argc < 3) return {};
        if (argc == 3 && QByteArrayView(argv[2]).size() == 72) {
            const auto tag = QString::fromLatin1(argv[2]);
            if (tagSeat(tag, true) >= 0) return {Visit, {}, {}, {}, tag, true};
        }
        auto entry = parsePrimary(argc - 1, argv + 1);
        if (entry.mode != FamilyName && entry.groupTag.isEmpty()) return {};
        entry.trio = true;
        return entry;
    }

private:
    static TvEntry parsePrimary(int argc, char **argv) {
        if (argc == 1) return {Visit, {}, {}, {}, {}};
        if (argc == 2 && QByteArrayView(argv[1]) == "--direct-standby") return {Standby, {}, {}, {}, {}};
        if (argc == 2 && QByteArrayView(argv[1]) == "--invited-trio") return {InvitedTrio, {}, {}, {}, {}, true};
        if (argc == 2 && QByteArrayView(argv[1]) == "--contact-host") return {ContactHost, {}, {}, {}, {}};
        if (argc == 2 && QByteArrayView(argv[1]) == "--contact-guest") return {ContactGuest, {}, {}, {}, {}};
        if (argc == 2 && QByteArrayView(argv[1]) == "--setup-status") return {SetupStatus, {}, {}, {}, {}};
        if (argc == 2 && QByteArrayView(argv[1]) == "--family-name") return {FamilyName, {}, {}, {}, {}};
        if (argc < 3 || argc > 5 || !*argv[2] || QByteArrayView(argv[2]).size() > 259) return {};
        const auto command = QByteArrayView(argv[1]);
        const auto host = QString::fromLatin1(argv[2]);
        QString tag;
        if (argc >= 4 && QByteArrayView(argv[argc - 1]).startsWith("group:")) {
            if (QByteArrayView(argv[argc - 1]).size() != 72) return {};
            tag = QString::fromLatin1(argv[--argc]);
            if (tagSeat(tag) < 0) return {};
        }
        if (argc == 3) {
            if (command == "--listen") return {Listen, host, {}, {}, tag};
            if (command == "--answer-direct") return {AnswerDirect, host, {}, {}, tag};
            return {};
        }
        if (argc != 4 || !*argv[3] || QByteArrayView(argv[3]).size() > 265) return {};
        const auto address = QString::fromLatin1(argv[3]);
        if (address.startsWith("turns:")) {
            if (command == "--listen-relay") return {ListenRelay, host, address, {}, tag};
            if (command == "--answer-relay") return {AnswerRelay, host, address, {}, tag};
        }
        if (address.startsWith("stun:") && address.size() <= 264) {
            if (command == "--listen-lookup") return {ListenLookup, host, {}, address, tag};
            if (command == "--answer-lookup") return {AnswerLookup, host, {}, address, tag};
        }
        return {};
    }

public:
    // A short-lived, headless process reports only display addresses or an
    // invitation exit status. Unrelated event-loop exits never count as calls.
    template<class Meeting>
    int runHeadless(Meeting &meeting, FILE *out = stdout) const {
        const auto options = meeting.options();
        const auto tag = meeting.groupTag();
        const auto name = options.value("family").toString();
        if (name.isEmpty()) return 2;
        if (mode == FamilyName) {
            // The extra slot also advertises seat 1 for starting a visit.
            // Primary discovery still advertises only eligible receivers.
            if (trio) {
                const int seat = tagSeat(tag, true);
                if (seat < 0 || seat != options.value("groupSeat").toInt(-1)) return 2;
            } else if (!matchesProfile(options, tag)) return 2;
            // The tag stays in Home, off the screen and out of the WebEngine.
            auto text = name.toLatin1() + '\n';
            for (auto key : {"relay", "discovery"}) {
                const auto address = options.value(key).toString();
                if (!address.isEmpty()) text += address.toLatin1() + '\n';
            }
            if (!tag.isEmpty()) text += tag.toLatin1() + '\n';
            const auto size = static_cast<size_t>(text.size());
            return std::fwrite(text.constData(), 1, size, out) == size && !std::fflush(out) ? 0 : 2;
        }
        if (!listening() || !approved(options, tag)) return 2;
        QJsonObject route{{"family", family}};
        if (mode == ListenRelay) route.insert("relay", relay);
        if (mode == ListenLookup) route.insert("discovery", discovery);
        if (!tag.isEmpty()) {
            if (!meeting.approveGroup(route, tag)) return 2;
        } else if (mode != Listen && !meeting.matches(route)) return 2;
        bool invited = false;
        QTimer::singleShot(0, &meeting, [&] {
            meeting.listenForRing([&](bool valid) {
                invited = valid;
                QCoreApplication::quit();
            });
        });
        return QCoreApplication::exec() == 0 && invited ? 0 : 2;
    }
};
