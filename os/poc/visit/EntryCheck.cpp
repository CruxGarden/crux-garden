// Command-line policy with a fake meeting and no graphics, devices or network.
#include <QJsonObject>
#include <functional>
#include "TvEntry.h"

struct Meeting : QObject {
    QString family = "home.example:8443";
    int polls = 0;
    bool valid = false;
    bool interrupt = false;
    QJsonObject options() const {
        if (family.isEmpty()) return {};
        return {{"family", family}, {"relay", "unrelated"}, {"discovery", "unrelated"}};
    }
    void listenForRing(std::function<void(bool)> done) {
        ++polls;
        if (interrupt) return QCoreApplication::quit();
        if (valid) QTimer::singleShot(1, this, [done] { done(true); });
        else done(false);
    }
};

static TvEntry parse(QList<QByteArray> args) {
    QList<char *> values;
    for (auto &arg : args) values << arg.data();
    return TvEntry::parse(values.size(), values.data());
}

int main(int argc, char **argv) {
    QCoreApplication app(argc, argv);
    Meeting meeting;
    const auto family = parse({"tv", "--family-name"});
    const auto listen = parse({"tv", "--listen", "home.example:8443"});
    const auto answer = parse({"tv", "--answer-direct", "home.example:8443"});
    if (parse({"tv"}).mode != TvEntry::Visit ||
        family.mode != TvEntry::FamilyName || listen.mode != TvEntry::Listen ||
        answer.mode != TvEntry::AnswerDirect || answer.family != meeting.family ||
        parse({"tv", "--listen"}).mode != TvEntry::Invalid ||
        parse({"tv", "--answer-direct", ""}).mode != TvEntry::Invalid ||
        parse({"tv", "--listen", QByteArray(260, 'x')}).mode != TvEntry::Invalid ||
        parse({"tv", "--answer-direct", "home.example", "--extra"}).mode != TvEntry::Invalid ||
        parse({"tv", "--family-name", "home.example"}).mode != TvEntry::Invalid ||
        parse({"tv", "--host", "home.example"}).mode != TvEntry::Invalid)
        qFatal("Unexpected command accepted or valid command rejected");
    auto *out = std::tmpfile();
    if (!out || family.runHeadless(meeting, out) != 0 || meeting.polls)
        qFatal("Name query failed or contacted the network");
    std::rewind(out);
    char buffer[512];
    const auto length = std::fread(buffer, 1, sizeof(buffer), out);
    std::fclose(out);
    if (QByteArrayView(buffer, length) != "home.example:8443\n")
        qFatal("Output must contain only the configured display name");
    meeting.family.clear();
    if (family.runHeadless(meeting) != 2 || listen.runHeadless(meeting) != 2 || meeting.polls)
        qFatal("Missing profile did not fail closed");
    meeting.family = "home.example";
    if (listen.runHeadless(meeting) != 2 || meeting.polls)
        qFatal("Changed host or port did not fail closed");
    meeting.family = answer.family;
    if (listen.runHeadless(meeting) != 2 || meeting.polls != 1)
        qFatal("Failure was treated as an invitation");
    meeting.valid = true;
    if (listen.runHeadless(meeting) != 0 || meeting.polls != 2)
        qFatal("Valid invitation was lost");
    meeting.interrupt = true;
    if (listen.runHeadless(meeting) != 2 || meeting.polls != 3)
        qFatal("Event loop exit was treated as an invitation");
    qInfo("PASS: fixed TV commands, name only, changed host, invitation and interruption");
}
