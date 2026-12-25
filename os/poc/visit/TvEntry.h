#pragma once
#include <QCoreApplication>
#include <QJsonObject>
#include <QTimer>
#include <QRegularExpression>
#include <cstdio>

// Parse before Qt can consume command-line options. Only a family already
// provisioned on this TV can be selected, never a user-supplied endpoint.
struct TvEntry {
    enum Mode { Invalid, Visit, FamilyName, Listen, ListenRelay, ListenLookup,
                AnswerDirect, AnswerRelay, AnswerLookup } mode = Invalid;
    QString family, relay, discovery, groupTag;

    bool listening() const { return mode == Listen || mode == ListenRelay || mode == ListenLookup; }
    bool answering() const { return mode == AnswerDirect || mode == AnswerRelay || mode == AnswerLookup; }

    // The final argument pins the guest number and ordered public roster
    // through Home's one-shot listen and its later foreground answer.
    static int guestSeat(const QString &tag) {
        static const QRegularExpression pattern(R"(\Agroup:[23]:[a-f0-9]{64}\z)");
        return pattern.match(tag).hasMatch() ? tag.at(6).digitValue() - 1 : -1;
    }

    static bool matchesProfile(const QJsonObject &options, const QString &tag) {
        if (!options.contains("groupSeat")) return tag.isEmpty();
        const int seat = guestSeat(tag);
        return seat >= 0 && options.value("groupSeat").toInt(-1) == seat;
    }

    // An opted-in route must still match the address shown by Home.
    // A changed or revoked grant never turns a lookup or relay into direct.
    bool approved(const QJsonObject &options, const QString &currentTag = {}) const {
        if (family.isEmpty() || options.value("family").toString() != family || currentTag != groupTag) return false;
        if (!matchesProfile(options, groupTag)) return false;
        if (mode == ListenRelay || mode == AnswerRelay)
            return !relay.isEmpty() && options.value("relay").toString() == relay;
        if (mode == ListenLookup || mode == AnswerLookup)
            return !discovery.isEmpty() && options.value("discovery").toString() == discovery;
        return mode == Listen || mode == AnswerDirect;
    }

    static TvEntry parse(int argc, char **argv) {
        if (argc == 1) return {Visit, {}, {}, {}, {}};
        if (argc == 2 && QByteArrayView(argv[1]) == "--family-name") return {FamilyName, {}, {}, {}, {}};
        if (argc < 3 || argc > 5 || !*argv[2] || QByteArrayView(argv[2]).size() > 259) return {};
        const auto command = QByteArrayView(argv[1]);
        const auto host = QString::fromLatin1(argv[2]);
        QString tag;
        if (argc >= 4 && QByteArrayView(argv[argc - 1]).startsWith("group:")) {
            if (QByteArrayView(argv[argc - 1]).size() != 72) return {};
            tag = QString::fromLatin1(argv[--argc]);
            if (guestSeat(tag) < 0) return {};
        }
        if (argc == 3) {
            if (command == "--listen") return {Listen, host, {}, {}, tag};
            if (command == "--answer-direct") return {AnswerDirect, host, {}, {}, tag};
            return {};
        }
        if (argc != 4 || !*argv[3] || QByteArrayView(argv[3]).size() > 265) return {};
        const auto address = QString::fromLatin1(argv[3]);
        if (address.startsWith("turns:")) {
            if (command == "--listen-relay") return {ListenRelay, host, address, {}, tag};
            if (command == "--answer-relay") return {AnswerRelay, host, address, {}, tag};
        }
        if (address.startsWith("stun:") && address.size() <= 264) {
            if (command == "--listen-lookup") return {ListenLookup, host, {}, address, tag};
            if (command == "--answer-lookup") return {AnswerLookup, host, {}, address, tag};
        }
        return {};
    }

    // A short-lived, headless process reports only display addresses or an
    // invitation exit status. Unrelated event-loop exits never count as calls.
    template<class Meeting>
    int runHeadless(Meeting &meeting, FILE *out = stdout) const {
        const auto options = meeting.options();
        const auto tag = meeting.groupTag();
        const auto name = options.value("family").toString();
        if (name.isEmpty()) return 2;
        if (mode == FamilyName) {
            // TV 1 invites the guests. Only TVs 2 and 3 may wait.
            if (!matchesProfile(options, tag)) return 2;
            // The tag stays in Home, off the screen and out of the WebEngine.
            auto text = name.toLatin1() + '\n';
            for (auto key : {"relay", "discovery"}) {
                const auto address = options.value(key).toString();
                if (!address.isEmpty()) text += address.toLatin1() + '\n';
            }
            if (!tag.isEmpty()) text += tag.toLatin1() + '\n';
            const auto size = static_cast<size_t>(text.size());
            return std::fwrite(text.constData(), 1, size, out) == size && !std::fflush(out) ? 0 : 2;
        }
        if (!listening() || !approved(options, tag)) return 2;
        QJsonObject route{{"family", family}};
        if (mode == ListenRelay) route.insert("relay", relay);
        if (mode == ListenLookup) route.insert("discovery", discovery);
        if (!tag.isEmpty()) {
            if (!meeting.approveGroup(route, tag)) return 2;
        } else if (mode != Listen && !meeting.matches(route)) return 2;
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
