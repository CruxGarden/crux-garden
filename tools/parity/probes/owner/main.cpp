#include <QtQuickTest/quicktest.h>
#include <QQmlEngine>
#include <QQmlContext>
#include "FileSession.h"
#include "garden.h"
#include <cstring>

// Relaunch the actual packaged owner in the same disposable profile. Never
// expose the local browser URL, fetch credentials or use the installed Home.
class OwnerCheck final : public QObject {
    Q_OBJECT
    Q_PROPERTY(QObject *session READ session NOTIFY changed)
    QTemporaryDir scratch;
    QUrl captured;
    std::unique_ptr<FileSession> current;
public:
    QObject *session() const { return current.get(); }

    Q_INVOKABLE bool reopen() {
        if (!scratch.isValid()) return false;
        current.reset();
        current=std::make_unique<FileSession>(scratch.filePath("Home-v1"));
        emit changed();
        return current->launch();
    }
    Q_INVOKABLE bool checkDevicesLink() {
        if (!current || !current->browserAvailable()) return false;
        const auto home=current->localUrl();
        auto devices=home;
        devices.setFragment("devices:"+home.fragment());
        QDesktopServices::setUrlHandler("http",this,"capture");
        const bool valid=current->openDevices() && captured==devices &&
                         current->openBrowser() && captured==home;
        QDesktopServices::unsetUrlHandler("http");
        captured.clear();
        return valid;
    }
    // Inspect the shipped stereo waveform without touching an output device.
    Q_INVOKABLE QVariantList measureBell() const {
        const auto pcm=timerBellPcm(48000);
        constexpr int stride=2*sizeof(qint16);
        if (pcm.isEmpty() || pcm.size()%stride) return {};
        int peak=0,first=0,last=0;
        for (qsizetype i=0; i<pcm.size(); i+=stride) {
            qint16 pair[2];
            std::memcpy(pair,pcm.constData()+i,stride);
            if (pair[0]!=pair[1]) return {};
            last=std::abs(int(pair[0]));
            if (i==0) first=last;
            peak=std::max(peak,last);
        }
        const double amplitude=peak/32768.0;
        return {int(pcm.size()/stride),first,last,amplitude>0.1 && amplitude<0.2};
    }
signals:
    void changed();
public slots:
    void capture(const QUrl &url) { captured=url; }
    void qmlEngineAvailable(QQmlEngine *engine) {
        engine->rootContext()->setContextProperty("fixture",this);
    }
    void cleanupTestCase() { current.reset(); }
};

QUICK_TEST_MAIN_WITH_SETUP(owner,OwnerCheck)
#include "main.moc"
