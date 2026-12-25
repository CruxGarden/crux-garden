#pragma once
#include <QCoreApplication>
#include <QJsonObject>
#include <QTimer>
#include <cstdio>

// Parse before Qt can consume command-line options. Only a family already
// provisioned on this TV can be selected, never a user-supplied endpoint.
struct TvEntry {
    enum Mode { Invalid, Visit, FamilyName, Listen, ListenRelay, ListenLookup,
                AnswerDirect, AnswerRelay, AnswerLookup } mode = Invalid;
    QString family, relay, discovery;

    bool listening() const { return mode == Listen || mode == ListenRelay || mode == ListenLookup; }
    bool answering() const { return mode == AnswerDirect || mode == AnswerRelay || mode == AnswerLookup; }

    // An opted-in route must still match the address shown by Home.
    // A changed or revoked grant never turns a lookup or relay into direct.
    bool approved(const QJsonObject &options) const {
        if (options.contains("groupSeat") || family.isEmpty() || options.value("family").toString() != family) return false;
        if (mode == ListenRelay || mode == AnswerRelay)
            return !relay.isEmpty() && options.value("relay").toString() == relay;
        if (mode == ListenLookup || mode == AnswerLookup)
            return !discovery.isEmpty() && options.value("discovery").toString() == discovery;
        return mode == Listen || mode == AnswerDirect;
    }

    static TvEntry parse(int argc, char **argv) {
        if (argc == 1) return {Visit, {}, {}, {}};
        if (argc == 2 && QByteArrayView(argv[1]) == "--family-name") return {FamilyName, {}, {}, {}};
        if ((argc != 3 && argc != 4) || !*argv[2] || QByteArrayView(argv[2]).size() > 259) return {};
        const auto command = QByteArrayView(argv[1]);
        const auto host = QString::fromLatin1(argv[2]);
        if (argc == 3) {
            if (command == "--listen") return {Listen, host, {}, {}};
            if (command == "--answer-direct") return {AnswerDirect, host, {}, {}};
            return {};
        }
        if (!*argv[3] || QByteArrayView(argv[3]).size() > 265) return {};
        const auto address = QString::fromLatin1(argv[3]);
        if (address.startsWith("turns:")) {
            if (command == "--listen-relay") return {ListenRelay, host, address, {}};
            if (command == "--answer-relay") return {AnswerRelay, host, address, {}};
        }
        if (address.startsWith("stun:") && address.size() <= 264) {
            if (command == "--listen-lookup") return {ListenLookup, host, {}, address};
            if (command == "--answer-lookup") return {AnswerLookup, host, {}, address};
        }
        return {};
    }

    // A short-lived, headless process reports only display addresses or an
    // invitation exit status. Unrelated event-loop exits never count as calls.
    template<class Meeting>
    int runHeadless(Meeting &meeting, FILE *out = stdout) const {
        const auto options = meeting.options();
        // Group visits require all three TVs to join in the foreground.
        if (options.contains("groupSeat")) return 2;
        const auto name = options.value("family").toString();
        if (name.isEmpty()) return 2;
        if (mode == FamilyName) {
            // Display only the approved endpoints, never the profile or credentials.
            auto text = name.toLatin1() + '\n';
            for (auto key : {"relay", "discovery"}) {
                const auto address = options.value(key).toString();
                if (!address.isEmpty()) text += address.toLatin1() + '\n';
            }
            const auto size = static_cast<size_t>(text.size());
            return std::fwrite(text.constData(), 1, size, out) == size && !std::fflush(out) ? 0 : 2;
        }
        if (!listening() || !approved(options)) return 2;
        if (mode == ListenRelay && !meeting.matches({{"family", family}, {"relay", relay}})) return 2;
        if (mode == ListenLookup && !meeting.matches({{"family", family}, {"discovery", discovery}})) return 2;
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
