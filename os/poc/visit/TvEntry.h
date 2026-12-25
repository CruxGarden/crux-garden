#pragma once
#include <QCoreApplication>
#include <QTimer>
#include <cstdio>

// Parse before Qt can consume command-line options. Only a family already
// provisioned on this TV can be selected, never a user-supplied endpoint.
struct TvEntry {
    enum Mode { Invalid, Visit, FamilyName, Listen, AnswerDirect } mode = Invalid;
    QString family;

    static TvEntry parse(int argc, char **argv) {
        if (argc == 1) return {Visit, {}};
        if (argc == 2 && QByteArrayView(argv[1]) == "--family-name") return {FamilyName, {}};
        if (argc != 3 || !*argv[2] || QByteArrayView(argv[2]).size() > 259) return {};
        if (QByteArrayView(argv[1]) == "--listen") return {Listen, QString::fromLatin1(argv[2])};
        if (QByteArrayView(argv[1]) == "--answer-direct") return {AnswerDirect, QString::fromLatin1(argv[2])};
        return {};
    }

    // A short-lived, headless process reports only a display name or an
    // invitation exit status. Unrelated event-loop exits never count as calls.
    template<class Meeting>
    int runHeadless(Meeting &meeting, FILE *out = stdout) const {
        const auto name = meeting.options().value("family").toString();
        if (name.isEmpty()) return 2;
        if (mode == FamilyName)
            return std::fprintf(out, "%s\n", name.toLatin1().constData()) > 0 && !std::fflush(out) ? 0 : 2;
        if (mode != Listen || family != name) return 2;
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
