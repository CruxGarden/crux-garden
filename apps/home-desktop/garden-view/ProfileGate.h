#pragma once

#include <QCoreApplication>
#include <QDir>
#include <QEventLoop>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLockFile>
#include <QNetworkInterface>
#include <QProcess>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QQuickWindow>
#include <QTimer>
#include <QUuid>
#include <memory>
#if defined(HOME_DEVICE) && defined(Q_OS_LINUX)
#include "HomeProfileWait.h"
#include "../navigation/LinuxGamepad.h"
#endif

// No personal data process, listener or cached view exists until unlock.
// The short-lived control process receives the PIN only through stdin.
class ProfileGate final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QString name READ name CONSTANT)
    Q_PROPERTY(bool remote READ remote CONSTANT)
    Q_PROPERTY(QString settingsSuffix READ settingsSuffix CONSTANT)
    Q_PROPERTY(QVariantMap profile READ profile NOTIFY profileChanged)
    QVariantMap current;
    QString base, selected, ticket, label;
    std::unique_ptr<QLockFile> lock;
    QEventLoop gate;
    bool switching=false;
    bool rosterReady=false;
public:
    static QString runtime() {
        const auto bin=QCoreApplication::applicationDirPath();
#ifdef Q_OS_MACOS
        return bin+"/../Resources/files";
#elif defined(Q_OS_WIN)
        return bin+"/../files";
#elif defined(HOME_DEVICE)
        return bin+"/files";
#else
        return bin+"/../lib/crux-home/files";
#endif
    }
    static QString node() {
#ifdef Q_OS_MACOS
        return runtime()+"/node";
#elif defined(Q_OS_WIN)
        return runtime()+"/node.exe";
#else
        return QFile::exists("/usr/bin/node-22") ? "/usr/bin/node-22" : "/usr/bin/node";
#endif
    }
    Q_INVOKABLE QString requestId() const { return QUuid::createUuid().toString(QUuid::WithoutBraces); }
    QString settingsSuffix() const {
        // Node returns native separators. Keep its exact path for the owner
        // session, but compare Qt paths when choosing the original settings.
        const auto path=QDir::fromNativeSeparators(selected);
        return path==QDir(base).filePath("Home-v1") ? QString() : "-"+QFileInfo(path).dir().dirName();
    }
    bool remote() const {
#ifdef HOME_DEVICE
        return true;
#else
        return false;
#endif
    }
    // Inspect the local link only. No scan, internet probe or extra grant.
    Q_INVOKABLE bool connected() const {
        if (!remote() || current.value("role").toString()!="admin") return false;
        for (const auto &link:QNetworkInterface::allInterfaces()) {
            const auto flags=link.flags();
            if (!(flags & QNetworkInterface::IsRunning) || (flags & QNetworkInterface::IsLoopBack)) continue;
            for (const auto &entry:link.addressEntries())
                if (entry.ip().isGlobal()) return true;
        }
        return false;
    }
    Q_SIGNAL void profileChanged();
    QVariantMap profile() const { return current; }
    QString name() const { return label; }
    QString directory() const { return selected; }
    void authorize(QProcessEnvironment &env) const {
        if (!ticket.isEmpty()) {
            env.insert("CRUX_PEOPLE_ROOT",base);
            env.insert("CRUX_PEOPLE_TICKET",ticket);
        }
    }
    Q_INVOKABLE QVariantMap transact(const QVariantMap &request) {
        const QVariantMap failed{{"error","Profiles unavailable"}};
        if (!lock || !lock->isLocked()) return failed;
        const QString op=request.value("op").toString();
        QVariantMap input=request;
        if (request.contains("ticket")) return failed;
        if (!ticket.isEmpty()) {
            if (op!="preferences" && op!="manage") return failed;
            input.insert("ticket",ticket);
        } else if (op!="list" && op!="unlock" && op!="create") return failed;
        QProcess control;
        auto env=QProcessEnvironment::systemEnvironment();
        for (const auto &key:env.keys())
            if (key.startsWith("NODE_") || key.startsWith("CRUX_PEOPLE_")) env.remove(key);
        control.setProcessEnvironment(env);
        control.start(node(),{"--jitless",runtime()+"/home.cjs","--profiles",base});
        if (!control.waitForStarted(5000)) return failed;
        control.write(QJsonDocument::fromVariant(input).toJson(QJsonDocument::Compact));
        control.closeWriteChannel();
        if (!control.waitForFinished(10000) || control.exitStatus()!=QProcess::NormalExit || control.exitCode()) return failed;
        const auto reply=QJsonDocument::fromJson(control.readAllStandardOutput()).object();
        // The capability and private directory never cross into QML.
        if (reply.contains("error")) return {{"error",reply["error"].toString()}};
        if (op=="list" && reply["people"].isArray()) {
            rosterReady=true;
            return {{"people",reply["people"].toVariant()},{"admins",reply["admins"].toVariant()},
                    {"last",reply["last"].toString()}};
        }
        if (op=="manage" && reply["profiles"].isArray())
            return {{"profiles",reply["profiles"].toVariant()}};
        const auto person=reply["profile"].toObject().toVariantMap();
        if (person.value("id").toString().isEmpty()) return failed;
        if (!ticket.isEmpty()) {
            if (op!="preferences" || current.value("id")!=person.value("id")) return failed;
            current=person;
            emit profileChanged();
            return {{"profile",current}};
        }
        if (reply["ticket"].toString().size()!=64 || reply["directory"].toString().isEmpty()) return failed;
        current=person;
        selected=reply["directory"].toString();
        ticket=reply["ticket"].toString();
        label=reply["name"].toString();
        QTimer::singleShot(0,&gate,&QEventLoop::quit);
        return {{"ok",true}};
    }
    bool unlock(const QString &root) {
        if (root.isEmpty() || !QDir().mkpath(root)) return false;
        base=root;
        lock=std::make_unique<QLockFile>(root+"/profiles.lock");
        if (!lock->tryLock(0)) return false;
#if defined(HOME_DEVICE) && defined(Q_OS_LINUX)
        std::unique_ptr<HomeProfileWait> waiting;
        if (qEnvironmentVariable("CRUX_OS_SESSION")=="1")
            waiting=std::make_unique<HomeProfileWait>(QStringLiteral("/run/crux-os"));
#endif
        QQmlApplicationEngine screen;
        screen.rootContext()->setContextProperty("profileGate",this);
        screen.load(QUrl("qrc:/ProfileGate.qml"));
        if (screen.rootObjects().isEmpty()) return false;
        auto window=qobject_cast<QQuickWindow *>(screen.rootObjects().first());
        if (!window) return false;
        connect(window,&QWindow::visibleChanged,&gate,[this](bool visible){ if (!visible) gate.quit(); });
#ifdef HOME_DEVICE
#ifdef Q_OS_LINUX
        if (waiting) {
            new HomePad::Reader(window, {});
            if (rosterReady) waiting->awaitingInput(window);
        }
#endif
        window->showFullScreen();
#else
        window->show();
#endif
        gate.exec();
#if defined(HOME_DEVICE) && defined(Q_OS_LINUX)
        waiting.reset();
#endif
        return !ticket.isEmpty();
    }
    Q_INVOKABLE void lockHome() {
        if (!ticket.isEmpty()) {
            switching=true;
            QCoreApplication::quit();
        }
    }
    ~ProfileGate() override {
        // The service, its token and all profile-specific QML are torn down
        // before reopening the picker. Never reuse a previous web session.
        if (!switching) return;
#if defined(HOME_DEVICE) && defined(Q_OS_LINUX)
        // Home is the Cage session client. greetd starts the next clean
        // session when we exit, including a new Wayland display and picker.
        if (qEnvironmentVariable("CRUX_OS_SESSION")=="1") return;
#endif
        lock.reset();
        QProcess::startDetached(QCoreApplication::applicationFilePath(), QCoreApplication::arguments().mid(1));
    }
};
