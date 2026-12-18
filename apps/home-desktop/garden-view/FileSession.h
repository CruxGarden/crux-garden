#pragma once
#include <QDir>
#include <QFile>
#include <QLockFile>
#include <QProcess>
#include <QStandardPaths>
#include <QJsonObject>

// A single private child owns this isolated desktop profile. Qt never writes SQL.
class FileSession final : public QObject {
    Q_OBJECT
    QProcess child;
    QByteArray buffer;
    QString directory;
    QLockFile lock;
    bool pending = false;
    QString migrationRevision;
public:
    explicit FileSession(QString dir) : directory(dir), lock(dir+"/owner.lock") {
        connect(&child,&QProcess::readyReadStandardOutput,this,[this]{
            buffer += child.readAllStandardOutput();
            while (buffer.contains('\n')) {
                const auto end = buffer.indexOf('\n');
                const auto reply = QJsonDocument::fromJson(buffer.left(end));
                buffer.remove(0,end+1);
                if (reply.object().contains("done")) {
                    emit progress(reply.object()["done"].toInt(),reply.object()["total"].toInt());
                    continue;
                }
                pending = false;
                migrationRevision.clear();
                if (!reply.isObject()) emit failed();
                else emit result(reply.object().toVariantMap());
            }
        });
        connect(&child,&QProcess::errorOccurred,this,[this]{ emit failed(); });
        connect(&child,&QProcess::finished,this,[this]{ emit failed(); });
        connect(&child,&QProcess::readyReadStandardError,this,[this]{child.readAllStandardError();});
    }
    ~FileSession() {
        child.disconnect(this);
        child.closeWriteChannel();
        if (child.state()!=QProcess::NotRunning && !child.waitForFinished(4000)) {
            child.kill();
            child.waitForFinished();
        }
    }
    Q_INVOKABLE bool start() {
        if (directory.isEmpty() || !QDir().mkpath(directory) || !lock.tryLock(0)) return false;
        auto base=QCoreApplication::applicationDirPath()+"/../Resources/files";
        QString node=base+"/node", runtime=base, host=base+"/apps/home-desktop/garden-view/file-owner.cjs";
#ifdef HOME_FILES_API
        if (!QFile::exists(host)) {
            node=FILES_NODE;
            runtime=HOME_FILES_API;
            host=FILES_HOST;
        }
#endif
        if (!QFile::exists(node) || !QFile::exists(host)) return false;
        auto env=QProcessEnvironment::systemEnvironment();
        env.remove("NODE_OPTIONS"); env.remove("NODE_PATH");
        child.setProcessEnvironment(env);
        // The isolated preview has one local owner. Launch policy limits
        // the profile preference. Command text never selects its own access.
        const auto args=QCoreApplication::arguments();
        const QString access=args.contains("--ai-off") ? "off" :
                             args.contains("--gyro-files-read-only") ? "search" : "drafts";
        child.start(node,{host,runtime,directory,access});
        return send({{"op","read"}});
    }
    Q_INVOKABLE bool send(QVariantMap request) {
        if (pending || child.state()==QProcess::NotRunning) return false;
        auto data=QJsonDocument::fromVariant(request).toJson(QJsonDocument::Compact)+'\n';
        pending=child.write(data)==data.size();
        if (pending && request.value("op").toString()=="migrate")
            migrationRevision=request.value("revision").toString();
        return pending;
    }
    // One-way control. The original migrate request still owns the only reply.
    Q_INVOKABLE bool pauseMigration() {
        if (!pending || migrationRevision.isEmpty() || child.state()!=QProcess::Running) return false;
        const auto data=QJsonDocument(QJsonObject{{"op","pause"},{"revision",migrationRevision}})
                            .toJson(QJsonDocument::Compact)+'\n';
        return child.write(data)==data.size();
    }
signals:
    void failed();
    void progress(int done, int total);
    void result(QVariantMap reply);
};
