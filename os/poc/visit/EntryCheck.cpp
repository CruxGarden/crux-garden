// Command-line policy with a fake meeting and no graphics, devices or network.
#include <QJsonObject>
#include <functional>
#include "TvEntry.h"

struct Meeting : QObject {
    QString family = "home.example:8443";
    QString relay;
    int polls = 0, reviews = 0;
    bool current = true;
    bool valid = false;
    bool interrupt = false;
    QJsonObject options() const {
        if (family.isEmpty()) return {};
        QJsonObject publicOptions{{"family", family}, {"discovery", "unrelated"}};
        if (!relay.isEmpty()) publicOptions.insert("relay", relay);
        return publicOptions;
    }
    bool matches(const QJsonObject &route) {
        ++reviews;
        return current && route == QJsonObject{{"family", family}, {"relay", relay}};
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
    const auto viaRelay = parse({"tv", "--listen-relay", "home.example:8443", "turns:relay.example:5349"});
    const auto answerRelay = parse({"tv", "--answer-relay", "home.example:8443", "turns:relay.example:5349"});
    if (parse({"tv"}).mode != TvEntry::Visit ||
        family.mode != TvEntry::FamilyName || listen.mode != TvEntry::Listen ||
        answer.mode != TvEntry::AnswerDirect || answer.family != meeting.family ||
        !answer.relay.isEmpty() || !listen.relay.isEmpty() ||
        viaRelay.mode != TvEntry::ListenRelay || !viaRelay.listening() || viaRelay.answering() ||
        answerRelay.mode != TvEntry::AnswerRelay || !answerRelay.answering() || answerRelay.listening() ||
        viaRelay.family != meeting.family || answerRelay.family != meeting.family ||
        answerRelay.relay != "turns:relay.example:5349" || viaRelay.relay != answerRelay.relay ||
        parse({"tv", "--answer-relay", "home.example"}).mode != TvEntry::Invalid ||
        parse({"tv", "--listen-relay", "home.example", ""}).mode != TvEntry::Invalid ||
        parse({"tv", "--listen-relay", "home.example", QByteArray(266, 'x')}).mode != TvEntry::Invalid ||
        parse({"tv", "--answer-relay", "home.example", "relay", "--extra"}).mode != TvEntry::Invalid ||
        parse({"tv", "--listen", "home.example", "relay"}).mode != TvEntry::Invalid ||
        parse({"tv", "--listen"}).mode != TvEntry::Invalid ||
        parse({"tv", "--answer-direct", ""}).mode != TvEntry::Invalid ||
        parse({"tv", "--listen", QByteArray(260, 'x')}).mode != TvEntry::Invalid ||
        parse({"tv", "--answer-direct", "home.example", "--extra"}).mode != TvEntry::Invalid ||
        parse({"tv", "--family-name", "home.example"}).mode != TvEntry::Invalid ||
        parse({"tv", "--host", "home.example"}).mode != TvEntry::Invalid)
        qFatal("Unexpected command accepted or valid command rejected");
    auto checkNames = [&](QByteArrayView expected) {
        auto *out = std::tmpfile();
        if (!out || family.runHeadless(meeting, out) != 0 || meeting.polls || meeting.reviews)
            qFatal("Name query failed or contacted the network");
        std::rewind(out);
        char buffer[600];
        const auto length = std::fread(buffer, 1, sizeof(buffer), out);
        std::fclose(out);
        if (QByteArrayView(buffer, length) != expected)
            qFatal("Output must contain only the configured display addresses");
    };
    checkNames("home.example:8443\n");
    if (viaRelay.runHeadless(meeting) != 2 || meeting.polls)
        qFatal("Missing relay fell back to direct");
    meeting.relay = "turns:relay.example:5348";
    if (viaRelay.runHeadless(meeting) != 2 || meeting.polls)
        qFatal("Changed relay port did not fail closed");
    meeting.relay = viaRelay.relay;
    checkNames("home.example:8443\nturns:relay.example:5349\n");
    meeting.family.clear();
    if (family.runHeadless(meeting) != 2 || listen.runHeadless(meeting) != 2 || meeting.polls)
        qFatal("Missing profile did not fail closed");
    meeting.family = "home.example";
    if (listen.runHeadless(meeting) != 2 || viaRelay.runHeadless(meeting) != 2 || meeting.polls)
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
    if (meeting.reviews) qFatal("Direct invitation silently selected relay");
    meeting.interrupt = false;
    meeting.current = false;
    if (viaRelay.runHeadless(meeting) != 2 || meeting.polls != 3 || meeting.reviews != 1)
        qFatal("Revoked relay passed review");
    meeting.current = true;
    if (viaRelay.runHeadless(meeting) != 0 || meeting.polls != 4 || meeting.reviews != 2)
        qFatal("Approved family and relay not used");
    meeting.valid = false;
    if (viaRelay.runHeadless(meeting) != 2 || meeting.polls != 5 || meeting.reviews != 3)
        qFatal("Failed relay invitation fell back or skipped review");
    qInfo("PASS: TV commands, display addresses, direct and relay invitations, revocation and interruption");
}
