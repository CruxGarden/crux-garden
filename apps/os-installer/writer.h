#pragma once
#include <QStringList>

namespace Installer {
inline const QString disksProgram = QStringLiteral("/usr/bin/gnome-disks");

// Only open the source. The writer's interactive dialog owns all device choices.
inline QStringList writerArguments(const QString &program, const QString &image) {
    if (program == disksProgram)
        return {QStringLiteral("--restore-disk-image"), image};
    return {image};
}
} // namespace Installer
