// Command-line policy with a fake meeting and no graphics, devices or network.
#include <QJsonObject>
#include <QTemporaryDir>
#include <QFile>
#include <QProcess>
#include <functional>
#include "TvEntry.h"

struct Meeting : QObject {
    QString family = "home.example:8443";
    QString relay, discovery;
    QJsonObject expectedRoute;
    QString tag;
    int groupReviews = 0;
    QString groupTag() const { return tag; }
    bool approveGroup(const QJsonObject &route, const QString &requested) {
        ++groupReviews;
        return current && tag == requested && !tag.isEmpty() && route == expectedRoute;
    }
    int polls = 0, reviews = 0;
    int groupSeat = -1;
    bool current = true;
    bool valid = false;
    bool interrupt = false;
    QJsonObject options() const {
        if (family.isEmpty()) return {};
        QJsonObject publicOptions{{"family", family}, {"unrelated", "never print this"}};
        if (!relay.isEmpty()) publicOptions.insert("relay", relay);
        if (!discovery.isEmpty()) publicOptions.insert("discovery", discovery);
        if (groupSeat >= 0) publicOptions.insert("groupSeat", groupSeat);
        return publicOptions;
    }
    bool matches(const QJsonObject &route) {
        ++reviews;
        return current && route == expectedRoute;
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
#ifdef Q_OS_UNIX
    if (app.arguments().contains("--check-status")) {
        TvStartup status(true);
        status.mark('T');
        if (::write(STDOUT_FILENO, "unrelated", 9) != 9) return 93;
        if (app.arguments().contains("--invalid")) status.mark('!');
        for (const char stage : QByteArray("QALWRR")) status.mark(stage);
        return 0;
    }
    QProcess probe;
    probe.start(app.applicationFilePath(), {"--check-status"});
    if (!probe.waitForFinished(5000) || probe.exitCode() ||
        probe.readAllStandardOutput() != "TQALWR" || probe.readAllStandardError() != "unrelated")
        return 92;
    probe.start(app.applicationFilePath(), {"--check-status", "--invalid"});
    if (!probe.waitForFinished(5000) || probe.exitCode() || probe.readAllStandardOutput() != "T")
        return 94;
#endif
    QTemporaryDir graphics;
    if (!graphics.isValid()) return 90;
    const QDir dri(graphics.path());
    QFile display(dri.filePath("card0")), renderer(dri.filePath("renderD128"));
    if (!display.open(QIODevice::ReadWrite) || !TvEntry::needsSoftware(dri) ||
        !renderer.open(QIODevice::ReadWrite) || TvEntry::needsSoftware(dri)) return 91;
    if (parse({"tv","--direct-standby"}).mode != TvEntry::Standby ||
        parse({"tv","--direct-standby","extra"}).mode != TvEntry::Invalid ||
        parse({"tv","--trio","--direct-standby"}).mode != TvEntry::Invalid) return 95;
    Meeting meeting;
    const auto temporary = parse({"tv","--invited-trio"});
    if (temporary.mode != TvEntry::InvitedTrio || !temporary.trio || temporary.contact() ||
        parse({"tv","--invited-trio","secret"}).mode != TvEntry::Invalid ||
        parse({"tv","--trio","--invited-trio"}).mode != TvEntry::Invalid) return 1;
    const auto caller = parse({"tv","--contact-host"});
    const auto guest = parse({"tv","--contact-guest"});
    if (!caller.contact() || caller.mode != TvEntry::ContactHost || !guest.contact() ||
        guest.mode != TvEntry::ContactGuest || guest.listening() || guest.answering() ||
        parse({"tv","--trio","--contact-host"}).mode != TvEntry::Invalid ||
        parse({"tv","--contact-guest","secret"}).mode != TvEntry::Invalid ||
        parse({"tv","--contact-host","--family-name"}).mode != TvEntry::Invalid)
        qFatal("Contact helper accepted unexpected arguments");
    const auto status = parse({"tv", "--setup-status"});
    if (status.mode != TvEntry::SetupStatus || status.trio || status.listening() || status.answering() ||
        parse({"tv", "--trio", "--setup-status"}).mode != TvEntry::Invalid ||
        parse({"tv", "--setup-status", "home.example"}).mode != TvEntry::Invalid ||
        parse({"tv", "--setup-status", "--trio"}).mode != TvEntry::Invalid)
        qFatal("Unexpected TV setup status command");
    const auto family = parse({"tv", "--family-name"});
    const auto listen = parse({"tv", "--listen", "home.example:8443"});
    const auto answer = parse({"tv", "--answer-direct", "home.example:8443"});
    const auto viaRelay = parse({"tv", "--listen-relay", "home.example:8443", "turns:relay.example:5349"});
    const auto answerRelay = parse({"tv", "--answer-relay", "home.example:8443", "turns:relay.example:5349"});
    const auto lookup = parse({"tv", "--listen-lookup", "home.example:8443", "stun:home.example:3478"});
    const auto answerLookup = parse({"tv", "--answer-lookup", "home.example:8443", "stun:home.example:3478"});
    if (!lookup.listening() || !answerLookup.answering() || lookup.answering() || answerLookup.listening() ||
        lookup.family != meeting.family || answerLookup.family != meeting.family ||
        !lookup.relay.isEmpty() || !answerLookup.relay.isEmpty() ||
        lookup.discovery != "stun:home.example:3478" || answerLookup.discovery != lookup.discovery ||
        !listen.discovery.isEmpty() || !answer.discovery.isEmpty() ||
        !viaRelay.discovery.isEmpty() || !answerRelay.discovery.isEmpty() ||
        parse({"tv", "--listen-lookup", "home.example"}).mode != TvEntry::Invalid ||
        parse({"tv", "--answer-lookup", "home.example", ""}).mode != TvEntry::Invalid ||
        parse({"tv", "--listen-lookup", "home.example", "turns:relay.example:5349"}).mode != TvEntry::Invalid ||
        parse({"tv", "--answer-relay", "home.example", "stun:home.example:3478"}).mode != TvEntry::Invalid ||
        parse({"tv", "--answer-lookup", "home.example", "stun:home.example:3478", "extra"}).mode != TvEntry::Invalid)
        qFatal("Unexpected address lookup command or route");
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
    const auto trio = parse({"tv", "--trio", "--family-name"});
    if (!trio.trio || trio.mode != TvEntry::FamilyName || trio.runHeadless(meeting) != 2)
        qFatal("Private profile exposed as an extra trio");
    auto checkNames = [&](QByteArrayView expected, bool extra = false) {
        auto *out = std::tmpfile();
        if (!out || (extra ? trio : family).runHeadless(meeting, out) != 0 || meeting.polls || meeting.reviews)
            qFatal("Name query failed or contacted the network");
        std::rewind(out);
        char buffer[800];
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
    if (lookup.runHeadless(meeting) != 2 || answerLookup.approved(meeting.options()))
        qFatal("Missing lookup fell back to relay or direct");
    meeting.discovery = "stun:home.example:3479";
    if (lookup.runHeadless(meeting) != 2 || answerLookup.approved(meeting.options()))
        qFatal("Changed lookup port did not fail closed");
    meeting.discovery = "stun:other.example:3478";
    if (lookup.runHeadless(meeting) != 2 || answerLookup.approved(meeting.options()))
        qFatal("Changed lookup host did not fail closed");
    meeting.discovery = lookup.discovery;
    meeting.relay.clear();
    checkNames("home.example:8443\nstun:home.example:3478\n");
    meeting.relay = viaRelay.relay;
    checkNames("home.example:8443\nturns:relay.example:5349\nstun:home.example:3478\n");
    if (!answerLookup.approved(meeting.options()) || !answerRelay.approved(meeting.options()) ||
        !answer.approved(meeting.options())) qFatal("Valid answer route refused");
    // No untagged background listening, automatic answer or private
    // fallback. The host and any guest without a valid tag cannot wait.
    for (int seat : {0, 1, 2}) {
        meeting.groupSeat = seat;
        if (family.runHeadless(meeting) != 2 || listen.runHeadless(meeting) != 2 ||
            lookup.runHeadless(meeting) != 2 || viaRelay.runHeadless(meeting) != 2 ||
            answer.approved(meeting.options()) || answerLookup.approved(meeting.options()) ||
            answerRelay.approved(meeting.options()) || meeting.polls || meeting.reviews)
            qFatal("Group profile accepted a private invitation");
    }
    const auto digest = QByteArray(64,'f');
    if (parse({"tv", "--trio"}).mode != TvEntry::Invalid ||
        parse({"tv", "--trio", "group:4:" + digest}).mode != TvEntry::Invalid ||
        parse({"tv", "--trio", "--listen", "home.example"}).mode != TvEntry::Invalid ||
        parse({"tv", "--trio", "--answer-direct", "home.example"}).mode != TvEntry::Invalid ||
        parse({"tv", "--trio", "--answer-relay", "home.example", "turns:relay.example:5349"}).mode != TvEntry::Invalid ||
        parse({"tv", "--trio", "--listen-lookup", "home.example", "stun:home.example:3478"}).mode != TvEntry::Invalid ||
        parse({"tv", "--trio", "--listen", "home.example", "group:1:" + digest}).mode != TvEntry::Invalid ||
        parse({"tv", "--trio", "--answer-direct", "home.example", "group:1:" + digest}).mode != TvEntry::Invalid)
        qFatal("Unpinned trio or host invitation accepted");
    for (int seat : {0, 1, 2}) {
        const auto tag = "group:" + QByteArray::number(seat + 1) + ":" + digest;
        meeting.groupSeat = seat;
        meeting.tag = QString::fromLatin1(tag);
        const auto visit = parse({"tv", "--trio", tag});
        if (!visit.trio || visit.mode != TvEntry::Visit || visit.groupTag != meeting.tag ||
            parse({"tv", tag}).mode != TvEntry::Invalid) qFatal("Wrong trio launch");
        checkNames("home.example:8443\nturns:relay.example:5349\nstun:home.example:3478\n" + tag + "\n", true);
        if (!seat && family.runHeadless(meeting) != 2) qFatal("Legacy host can wait");
    }
    for (const QByteArray &bad : { "group:1:" + digest, "group:4:" + digest, "group:2:" + digest.toUpper(),
                                   "group:3:" + digest.chopped(1), "group:3:" + digest + "\n" }) {
        if (parse({"tv","--listen","home.example",bad}).mode != TvEntry::Invalid ||
            parse({"tv","--answer-relay","home.example","turns:relay.example:5349",bad}).mode != TvEntry::Invalid)
            qFatal("Bad roster tag accepted");
    }
    meeting.groupSeat = 1;
    meeting.tag = QString::fromLatin1("group:2:" + digest);
    checkNames("home.example:8443\nturns:relay.example:5349\nstun:home.example:3478\ngroup:2:" + digest + "\n");
    meeting.groupSeat = 2;
    if (family.runHeadless(meeting) != 2) qFatal("Seat mismatch exposed a waiting option");
    meeting.tag.clear();
    meeting.groupSeat = -1;
    meeting.family.clear();
    if (family.runHeadless(meeting) != 2 || listen.runHeadless(meeting) != 2 || meeting.polls)
        qFatal("Missing profile did not fail closed");
    meeting.family = "home.example";
    if (listen.runHeadless(meeting) != 2 || viaRelay.runHeadless(meeting) != 2 ||
        lookup.runHeadless(meeting) != 2 || answerLookup.approved(meeting.options()) || meeting.polls)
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
    meeting.expectedRoute = {{"family", meeting.family}, {"relay", meeting.relay}};
    meeting.current = false;
    if (viaRelay.runHeadless(meeting) != 2 || meeting.polls != 3 || meeting.reviews != 1)
        qFatal("Revoked relay passed review");
    meeting.current = true;
    if (viaRelay.runHeadless(meeting) != 0 || meeting.polls != 4 || meeting.reviews != 2)
        qFatal("Approved family and relay not used");
    meeting.valid = false;
    if (viaRelay.runHeadless(meeting) != 2 || meeting.polls != 5 || meeting.reviews != 3)
        qFatal("Failed relay invitation fell back or skipped review");
    meeting.expectedRoute = {{"family", meeting.family}, {"discovery", meeting.discovery}};
    meeting.current = false;
    if (lookup.runHeadless(meeting) != 2 || meeting.polls != 5 || meeting.reviews != 4)
        qFatal("Revoked lookup passed review");
    meeting.current = true;
    meeting.valid = true;
    if (lookup.runHeadless(meeting) != 0 || meeting.polls != 6 || meeting.reviews != 5)
        qFatal("Approved lookup route not used");
    meeting.valid = false;
    if (lookup.runHeadless(meeting) != 2 || meeting.polls != 7 || meeting.reviews != 6)
        qFatal("Failed lookup invitation fell back or skipped review");
    for (int guest : {2, 3}) {
        meeting.groupSeat = guest - 1;
        const auto tag = "group:" + QByteArray::number(guest) + ":" + digest;
        const auto name = meeting.family.toLatin1();
        for (bool extra : {false, true}) {
          for (const auto &endpoint : {QString{}, meeting.relay, meeting.discovery}) {
            const bool direct = endpoint.isEmpty();
            const bool relay = endpoint == meeting.relay;
            QList<QByteArray> args{"tv", direct ? "--listen" : relay ? "--listen-relay" : "--listen-lookup", name};
            meeting.expectedRoute = {{"family", meeting.family}};
            if (!direct) {
                args.append(endpoint.toLatin1());
                meeting.expectedRoute.insert(relay ? "relay" : "discovery", endpoint);
            }
            args.append(tag);
            if (extra) args.insert(1, "--trio");
            const auto wait = parse(args);
            args[extra ? 2 : 1] = direct ? "--answer-direct" : relay ? "--answer-relay" : "--answer-lookup";
            const auto join = parse(args);
            if (wait.trio != extra || join.trio != extra) qFatal("Group slot changed");
            const auto polls = meeting.polls, reviews = meeting.groupReviews;
            meeting.tag = QString::fromLatin1(tag);
            if (!wait.listening() || !join.answering() || !join.approved(meeting.options(), meeting.tag) ||
                answer.approved(meeting.options(), meeting.tag)) qFatal("Guest answer validation failed");
            meeting.tag.replace('f','a');
            if (wait.runHeadless(meeting) != 2 || join.approved(meeting.options(), meeting.tag))
                qFatal("Changed roster accepted");
            meeting.tag.clear();
            meeting.groupSeat = -1;
            if (wait.runHeadless(meeting) != 2 || join.approved(meeting.options()) ||
                meeting.polls != polls || meeting.groupReviews != reviews) qFatal("Guest invitation became private");
            meeting.groupSeat = guest - 1;
            meeting.tag = QString::fromLatin1(tag);
            meeting.current = false;
            if (wait.runHeadless(meeting) != 2 || meeting.polls != polls)
                qFatal("Revoked guest route reached network");
            meeting.current = true;
            meeting.valid = true;
            if (wait.runHeadless(meeting) != 0 || meeting.polls != polls + 1 ||
                meeting.groupReviews != reviews + 2 || meeting.reviews != 6)
                qFatal("Guest route or roster lost");
          }
        }
    }
    qInfo("PASS: TV commands, display addresses, private and group invitations, route and roster checks");
}
