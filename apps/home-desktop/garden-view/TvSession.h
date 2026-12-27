#pragma once

#include <QProcess>
#include <QProcessEnvironment>
#include <functional>

// Cage keeps Home underneath the active client. Watch only the Flatpak
// child we started. Never terminate a game to implement the Back button.
namespace TvSession {
inline QProcessEnvironment environment(const QProcessEnvironment &session) {
    QProcessEnvironment env;
    for (const auto *key:{"HOME","USER","LOGNAME","LANG","LC_ALL","LC_CTYPE","LC_MESSAGES","TZ",
                         "XDG_SESSION_TYPE","XDG_RUNTIME_DIR","XDG_CURRENT_DESKTOP","XDG_DATA_DIRS",
                         "WAYLAND_DISPLAY","DISPLAY","XAUTHORITY","DBUS_SESSION_BUS_ADDRESS",
                         "PULSE_SERVER","PIPEWIRE_REMOTE"})
        if (session.contains(key)) env.insert(key,session.value(key));
    env.insert("PATH","/usr/bin:/bin");
    return env;
}

inline void watch(QProcess *child,QObject *owner,std::function<void(bool)> done) {
    QObject::connect(child,&QProcess::errorOccurred,owner,[done](QProcess::ProcessError error) {
        // Crashed is followed by finished. A failed start has no finished signal.
        if (error==QProcess::FailedToStart) done(false);
    });
    QObject::connect(child,&QProcess::finished,owner,[done](int code,QProcess::ExitStatus how) {
        done(how==QProcess::NormalExit && code==0);
    });
}
}
