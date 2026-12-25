#pragma once

#include <QFileInfo>
#include <QProcess>
#include <QProcessEnvironment>

// One installed, sandboxed call window. No profile, URL, argument or
// file descriptor from the owner service goes to the visitor.
namespace TvCall {
inline QString executable() {
    return QStringLiteral("/usr/libexec/crux-home/crux-tv-call");
}
inline bool installed() {
#if defined(HOME_DEVICE) && defined(HOME_SERVICE) && defined(Q_OS_LINUX)
    const QFileInfo file(executable());
    return qEnvironmentVariable("CRUX_OS_SESSION")=="1" &&
        file.isFile() && file.isExecutable() && file.ownerId()==0 &&
        !file.isSymLink() && file.canonicalFilePath()==executable() &&
        !(file.permissions() & (QFileDevice::WriteGroup | QFileDevice::WriteOther));
#else
    return false;
#endif
}
inline void prepare(QProcess &child,const QProcessEnvironment &session) {
    QProcessEnvironment env;
    for (const auto *key:{"HOME","LANG","LC_ALL","LC_CTYPE","LC_MESSAGES","XDG_RUNTIME_DIR",
                          "WAYLAND_DISPLAY","DBUS_SESSION_BUS_ADDRESS"})
        if (session.contains(key)) env.insert(key,session.value(key));
    env.insert("CRUX_OS_SESSION","1");
    env.insert("XDG_SESSION_TYPE","wayland");
    env.insert("QT_QPA_PLATFORM","wayland");
    env.insert("PATH","/usr/bin:/bin");
    child.setProcessEnvironment(env);
    child.setProgram(executable());
    child.setArguments({});
    child.setWorkingDirectory("/usr/libexec/crux-home");
#ifdef Q_OS_LINUX
    child.setUnixProcessParameters(QProcess::UnixProcessFlag::CloseFileDescriptors);
#endif
    child.setStandardInputFile(QProcess::nullDevice());
    child.setStandardOutputFile(QProcess::nullDevice());
    child.setStandardErrorFile(QProcess::nullDevice());
}
}
