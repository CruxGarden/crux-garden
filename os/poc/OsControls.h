#pragma once

#include "FrameStats.h"
#include "ControllerDevices.h"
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

    Q_PROPERTY(bool bluetoothBusy READ bluetoothBusy NOTIFY bluetoothBusyChanged)
    Q_PROPERTY(QVariantMap bluetoothResult READ bluetoothResult NOTIFY bluetoothResultChanged)

    Q_PROPERTY(bool testingPad READ testingPad WRITE setTestingPad NOTIFY testingPadChanged)

    bool padTestActive = false;
    QString error;
    QProcess power;
    // The device panels are mutually exclusive. Share a bounded private
    // transport but never a request schema or a result.
    enum class Radio { Wifi, Bluetooth };
    Radio current = Radio::Wifi;
    QProcess *radioTask = nullptr;
    QByteArray radioOutput;
    QVariantMap wifiSnapshot, bluetoothSnapshot;

public:
    QString powerError() const { return error; }
    bool wifiBusy() const { return radioTask && current==Radio::Wifi; }
    QVariantMap wifiResult() const { return wifiSnapshot; }

    Q_INVOKABLE void wifiClear() {
        if (wifiBusy()) finishRadio(radioTask, {});
        else if (!wifiSnapshot.isEmpty()) { wifiSnapshot.clear(); emit wifiResultChanged(); }
    }

    Q_INVOKABLE void wifiRequest(const QVariantMap &fields) {
        if (radioTask) return;
        current = Radio::Wifi;
        if (!radioInstalled("wifi.py")) {
            finishRadio(nullptr, wifiUnavailable());
            return;
        }
        if (!wifiAllowed(fields)) {
            finishRadio(nullptr, {{"error", "Refresh Wi-Fi and choose a network again."}});
            return;
        }

        requestRadio(fields, "wifi.py", 35000);
    }

    bool bluetoothBusy() const { return radioTask && current==Radio::Bluetooth; }
    QVariantMap bluetoothResult() const { return bluetoothSnapshot; }

    bool testingPad() const { return padTestActive; }
    void setTestingPad(bool active) {
        if (padTestActive==active || (active && radioTask)) return;
        padTestActive=active;
        emit testingPadChanged();
    }

    // The reader already checked foreground focus. Keep test input out of
    // shortcuts and Guide handling, even when this button ends the test.
    bool testPadButton(quint64 device, int key, bool stick, bool guide) {
        if (!padTestActive) return false;
        QString action;
        switch (key) {
        case Qt::Key_Up: action=stick ? "stickUp" : "up"; break;
        case Qt::Key_Down: action=stick ? "stickDown" : "down"; break;
        case Qt::Key_Left: action=stick ? "stickLeft" : "left"; break;
        case Qt::Key_Right: action=stick ? "stickRight" : "right"; break;
        case Qt::Key_PageUp: action="leftShoulder"; break;
        case Qt::Key_PageDown: action="rightShoulder"; break;
        case Qt::Key_Return: action="ok"; break;
        case Qt::Key_Escape: action="back"; break;
        case Qt::Key_HomePage: action=guide ? "guide" : "start"; break;
        default: return false;
        }
        emit padTestInput(QString::number(device),action);
        return true;
    }

    Q_INVOKABLE void bluetoothClear() {
        setTestingPad(false);
        if (bluetoothBusy()) finishRadio(radioTask, {});
        else if (!bluetoothSnapshot.isEmpty()) {
            bluetoothSnapshot.clear();
            emit bluetoothResultChanged();
        }
    }

    Q_INVOKABLE void bluetoothRequest(const QVariantMap &fields) {
        if (radioTask || padTestActive) return;
        current = Radio::Bluetooth;
        if (!radioInstalled("bluetooth.py"))
            return finishRadio(nullptr, ControllerDevices::result("unavailable"));
        if (!ControllerDevices::allowed(bluetoothSnapshot, fields))
            return finishRadio(nullptr, ControllerDevices::result("missing"));
        const auto action = fields.value("action").toString();
        requestRadio(fields, "bluetooth.py",
                     action=="pair" || action=="connect" ? 65000 : action=="scan" ? 20000 : 14000);
    }

private:
    QVariantMap unavailable() const {
        return current==Radio::Wifi ? wifiUnavailable() : ControllerDevices::result("unavailable");
    }
    void requestRadio(const QVariantMap &fields, const QString &helper, int timeout) {
        // Each request has its own pipe. Never inherit a bus address, debug
        // configuration or credentials, or put a password in the command line.
        auto *task = new QProcess(this);
        radioTask = task;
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
            if (task == radioTask && !readRadio(task)) finishRadio(task, unavailable());
        });
        connect(task, &QProcess::finished, this, [this, task](int code, QProcess::ExitStatus status) {
            task->deleteLater();
            if (task != radioTask) return;
            if (status != QProcess::NormalExit || code != 0 || !readRadio(task))
                finishRadio(task, unavailable());
            else {
                const auto reply = QJsonDocument::fromJson(radioOutput).object();
                finishRadio(task, current==Radio::Wifi ? wifiReply(reply) : ControllerDevices::reply(reply));
            }
        });
        connect(task, &QProcess::errorOccurred, this, [this, task](QProcess::ProcessError problem) {
            if (problem == QProcess::FailedToStart) task->deleteLater();
            if (task == radioTask) finishRadio(task, unavailable());
        });
        QTimer::singleShot(timeout, task, [this, task] {
            if (task == radioTask)
                finishRadio(task, current==Radio::Bluetooth ? ControllerDevices::result("timeout") :
                            QVariantMap{{"error", "Wi-Fi did not finish in time. Refresh to check its status."}});
        });
        task->start("/usr/bin/python3", {"-I", "-B", "/usr/libexec/crux-home/" + helper});
        if (task != radioTask) return;
        auto input = QJsonDocument(QJsonObject::fromVariantMap(fields)).toJson(QJsonDocument::Compact);
        const bool sent = task->write(input) == input.size();
        input.fill('\0');
        task->closeWriteChannel();
        if (task != radioTask) return;
        if (!sent) finishRadio(task, unavailable());
        else if (current==Radio::Wifi) emit wifiBusyChanged();
        else emit bluetoothBusyChanged();
    }

public:
    void attach(QQuickWindow *window) {
        FrameStats::attach(window);
        connect(&power, &QProcess::finished, this, [this](int code, QProcess::ExitStatus status) {
            if (code || status != QProcess::NormalExit) powerFailed();
        });
        connect(&power, &QProcess::errorOccurred, this, [this] { powerFailed(); });
    }

    // Only read the two public numbers. The shared TV account has no
    // access to the update database or the privileged stage command.
    Q_INVOKABLE QVariantMap previewBuilds() const {
        auto number = [](const QString &path) -> QString {
            const QFileInfo info(path);
            if (!info.isFile() || info.isSymLink() || info.ownerId() != 0 ||
                info.permission(QFileDevice::WriteOther) || info.permission(QFileDevice::WriteGroup) ||
                info.size() > 20) return {};
            QFile file(path);
            if (!file.open(QIODevice::ReadOnly)) return {};
            const QString sequence = QString::fromLatin1(file.read(21)).trimmed();
            static const QRegularExpression valid("^[1-9][0-9]{0,18}$");
            return valid.match(sequence).hasMatch() ? sequence : QString{};
        };
        const auto running = number("/usr/share/crux-os/sequence");
        if (running.isEmpty()) return {};
        const auto staged = number("/run/crux-preview-staged");
        return {{"running", running}, {"staged", staged.toULongLong() > running.toULongLong() ? staged : QString{}}};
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
    void bluetoothBusyChanged();
    void bluetoothResultChanged();
    void testingPadChanged();
    void padTestInput(const QString &device, const QString &action);

private:
    static bool radioInstalled([[maybe_unused]] const QString &helper) {
#if defined(HOME_DEVICE) && defined(Q_OS_LINUX)
        return geteuid() != 0 && qEnvironmentVariable("CRUX_OS_SESSION") == "1" &&
               QFileInfo("/proc/self/exe").canonicalFilePath() == "/usr/libexec/crux-home/gyro" &&
               QFileInfo("/usr/libexec/crux-home/" + helper).isFile();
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

    bool readRadio(QProcess *task) {
        constexpr int limit = 32768;
        radioOutput += task->read(limit + 1 - radioOutput.size());
        return radioOutput.size() <= limit;
    }

    void finishRadio(QProcess *task, const QVariantMap &snapshot) {
        // Revoke this pipe before killing it. Late exits and partial output
        // from a dismissed panel cannot populate a subsequent session.
        radioTask = nullptr;
        radioOutput.clear();
        if (task && task->state() != QProcess::NotRunning) task->kill();
        if (current==Radio::Wifi) {
            wifiSnapshot = snapshot;
            emit wifiResultChanged();
            if (task) emit wifiBusyChanged();
        } else {
            bluetoothSnapshot = snapshot;
            emit bluetoothResultChanged();
            if (task) emit bluetoothBusyChanged();
        }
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
