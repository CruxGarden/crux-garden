#pragma once

#include "FrameStats.h"
#include <QFile>
#include <QFileInfo>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QProcess>
#include <QRegularExpression>
#include <QSet>
#include <QTimer>
#include <QVariantMap>
#ifdef Q_OS_LINUX
#include <unistd.h>
#endif

class OsControls final : public FrameStats {
    Q_OBJECT
    Q_PROPERTY(QString powerError READ powerError NOTIFY powerErrorChanged)
    Q_PROPERTY(bool wifiBusy READ wifiBusy NOTIFY wifiBusyChanged)
    Q_PROPERTY(QVariantMap wifiResult READ wifiResult NOTIFY wifiResultChanged)

    QString error;
    QProcess power;
    QProcess *wifiTask = nullptr;
    QByteArray wifiOutput;
    QVariantMap wifiSnapshot;

public:
    QString powerError() const { return error; }
    bool wifiBusy() const { return wifiTask != nullptr; }
    QVariantMap wifiResult() const { return wifiSnapshot; }

    Q_INVOKABLE void wifiClear() {
        if (wifiTask || !wifiSnapshot.isEmpty()) finishWifi(wifiTask, {});
    }

    Q_INVOKABLE void wifiRequest(const QVariantMap &fields) {
        if (wifiBusy()) return;
        if (!wifiInstalled()) {
            finishWifi(nullptr, wifiUnavailable());
            return;
        }
        if (!wifiAllowed(fields)) {
            finishWifi(nullptr, {{"error", "Refresh Wi-Fi and choose a network again."}});
            return;
        }

        // Each request has its own pipe. Never inherit a bus address, debug
        // configuration or credentials, or put a password in the command line.
        auto *task = new QProcess(this);
        wifiTask = task;
        QProcessEnvironment env;
        env.insert("LANG", "C.UTF-8");
        task->setProcessEnvironment(env);
        task->setWorkingDirectory("/");
        task->setStandardErrorFile(QProcess::nullDevice());
#ifdef Q_OS_LINUX
        task->setUnixProcessParameters(QProcess::UnixProcessFlag::CloseFileDescriptors |
                                       QProcess::UnixProcessFlag::DisableCoreDumps);
#endif
        connect(task, &QProcess::readyReadStandardOutput, this, [this, task] {
            if (task == wifiTask && !readWifi(task)) finishWifi(task, wifiUnavailable());
        });
        connect(task, &QProcess::finished, this, [this, task](int code, QProcess::ExitStatus status) {
            task->deleteLater();
            if (task != wifiTask) return;
            if (status != QProcess::NormalExit || code != 0 || !readWifi(task))
                finishWifi(task, wifiUnavailable());
            else
                finishWifi(task, wifiReply(QJsonDocument::fromJson(wifiOutput).object()));
        });
        connect(task, &QProcess::errorOccurred, this, [this, task](QProcess::ProcessError problem) {
            if (problem == QProcess::FailedToStart) task->deleteLater();
            if (task == wifiTask) finishWifi(task, wifiUnavailable());
        });
        QTimer::singleShot(35000, task, [this, task] {
            if (task == wifiTask)
                finishWifi(task, {{"error", "Wi-Fi did not finish in time. Refresh to check its status."}});
        });
        task->start("/usr/bin/python3", {"-I", "-B", "/usr/libexec/crux-home/wifi.py"});
        if (task != wifiTask) return;
        auto input = QJsonDocument(QJsonObject::fromVariantMap(fields)).toJson(QJsonDocument::Compact);
        const bool sent = task->write(input) == input.size();
        input.fill('\0');
        task->closeWriteChannel();
        if (task != wifiTask) return;
        if (!sent) finishWifi(task, wifiUnavailable());
        else emit wifiBusyChanged();
    }

    void attach(QQuickWindow *window) {
        if (qEnvironmentVariable("CRUX_OS_SESSION") == "1") {
            connect(window, &QQuickWindow::frameSwapped, this, [] {
                QFile ready("/run/crux-os/ready");
                if (!ready.open(QIODevice::WriteOnly))
                    qWarning() << "Could not record first frame" << ready.errorString();
            }, Qt::ConnectionType(Qt::SingleShotConnection | Qt::QueuedConnection));
        }
        FrameStats::attach(window);
        connect(&power, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
            if (code || status != QProcess::NormalExit) powerFailed();
        });
        connect(&power, &QProcess::errorOccurred, this, [this] { powerFailed(); });
    }

    Q_INVOKABLE void requestPower(bool restart) {
        if (power.state() != QProcess::NotRunning ||
            qEnvironmentVariable("CRUX_OS_SESSION") != QStringLiteral("1")) {
            powerFailed();
            return;
        }
        error.clear();
        emit powerErrorChanged();
        // Use the active seat's normal logind permissions. No shell or elevation.
        power.start("/usr/bin/systemctl", {"--no-ask-password", restart ? "reboot" : "poweroff"});
    }

signals:
    void powerErrorChanged();
    void wifiBusyChanged();
    void wifiResultChanged();

private:
    static bool wifiInstalled() {
#if defined(HOME_DEVICE) && defined(Q_OS_LINUX)
        return geteuid() != 0 && qEnvironmentVariable("CRUX_OS_SESSION") == "1" &&
               QFileInfo("/proc/self/exe").canonicalFilePath() == "/usr/libexec/crux-home/gyro" &&
               QFileInfo("/usr/libexec/crux-home/wifi.py").isFile();
#else
        return false;
#endif
    }

    bool wifiAllowed(const QVariantMap &fields) const {
        const auto op = fields.value("op").toString();
        if (fields.value("op").typeId() != QMetaType::QString) return false;
        if (op == "scan" || op == "refresh") return fields.size() == 1;
        if (!wifiSnapshot.value("wifi").toBool() || fields.value("id").typeId() != QMetaType::QString)
            return false;
        const auto id = fields.value("id").toString();
        const bool confirmed = fields.size() == 3 && fields.value("confirm").typeId() == QMetaType::Bool &&
                               fields.value("confirm").toBool();
        const auto networks = wifiSnapshot.value("networks").toList();
        if (op == "connect") {
            for (const auto &entry : networks)
                if (entry.toMap().value("active").toBool()) return false;
        }
        for (const auto &entry : networks) {
            const auto row = entry.toMap();
            if (row.value("id").toString() != id) continue;
            const auto security = row.value("security").toString();
            if (security == "unsupported" || (security == "conflict" && op == "connect")) return false;
            const bool active = row.value("active").toBool();
            const bool saved = row.value("saved").toBool();
            if (op == "disconnect") return confirmed && active;
            if (op == "forget") return confirmed && saved && !active;
            if (op != "connect" || active || row.value("strength").toInt() < 0) return false;
            if (security == "open") return confirmed;
            if (saved) return fields.size() == 2;
            if (fields.size() != 3 || fields.value("password").typeId() != QMetaType::QString)
                return false;
            const auto password = fields.value("password").toString();
            // The helper validates the exact WPA mode against a fresh scan.
            return !password.isEmpty() && password.size() <= 128 && password.isValidUtf16() &&
                   !password.contains(QChar::Null) && password.toUtf8().size() <= 128;
        }
        return false;
    }

    bool readWifi(QProcess *task) {
        constexpr int limit = 32768;
        wifiOutput += task->read(limit + 1 - wifiOutput.size());
        return wifiOutput.size() <= limit;
    }

    void finishWifi(QProcess *task, const QVariantMap &snapshot) {
        // Revoke this pipe before killing it. Late exits and partial output
        // from a dismissed panel cannot populate a subsequent session.
        wifiTask = nullptr;
        wifiOutput.clear();
        wifiSnapshot = snapshot;
        if (task && task->state() != QProcess::NotRunning) task->kill();
        emit wifiResultChanged();
        if (task) emit wifiBusyChanged();
    }

    static QVariantMap wifiUnavailable() {
        return {{"error", "Wi-Fi access is unavailable. Check the device and try again."}};
    }

    static QVariantMap wifiReply(const QJsonObject &reply) {
        // Network names are the only free-form display data. Never relay
        // arbitrary helper output, diagnostics or unexpected fields to QML.
        static const QStringList failures = {
            "Invalid Wi-Fi request.", "The network changed. Refresh and choose it again.",
            "This network needs setup outside Home.", "Check the Wi-Fi password and try again.",
            "Could not connect. Check the password or forget the saved network and try again.",
            "Disconnect this network before forgetting it.",
            "Disconnect the current Wi-Fi network before switching.",
            "Wi-Fi did not finish in time. Refresh to check its status."
        };
        static const QStringList messages = {
            "Connected to Wi-Fi.", "Wi-Fi disconnected.", "Saved network forgotten.",
            "Wi-Fi is off or unavailable.", "Scan unavailable. Showing known networks.",
            "Connected for this session. Could not save the network."
        };
        if (reply.size() == 1 && failures.contains(reply.value("error").toString()))
            return reply.toVariantMap();
        const bool message = reply.contains("message");
        if (reply.size() != (message ? 4 : 3) || !reply.value("wifi").isBool() ||
            !reply.value("wired").isBool() || !reply.value("networks").isArray() ||
            (message && !messages.contains(reply.value("message").toString())))
            return wifiUnavailable();
        const auto rows = reply.value("networks").toArray();
        if (rows.size() > 32) return wifiUnavailable();
        static const QRegularExpression identifier(QStringLiteral("\\A[0-9a-f]{64}\\z"));
        static const QRegularExpression controls(QStringLiteral("[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]"));
        QSet<QString> seen;
        for (const auto &item : rows) {
            const auto row = item.toObject();
            const auto id = row.value("id").toString();
            const auto name = row.value("name").toString();
            const auto security = row.value("security").toString();
            const int strength = row.value("strength").toInt(-2);
            if (row.size() != 6 || !identifier.match(id).hasMatch() || seen.contains(id) ||
                name.isEmpty() || !name.isValidUtf16() || name.toUtf8().size() > 32 ||
                controls.match(name).hasMatch() || strength < -1 || strength > 100 ||
                !row.value("active").isBool() || !row.value("saved").isBool() ||
                (security == "conflict" && !row.value("active").toBool() && !row.value("saved").toBool()) ||
                (security != "open" && security != "personal" && security != "conflict" && security != "unsupported"))
                return wifiUnavailable();
            seen.insert(id);
        }
        return reply.toVariantMap();
    }

    void powerFailed() {
        error = QStringLiteral("Power request failed. Use the administrator console.");
        emit powerErrorChanged();
    }
};
