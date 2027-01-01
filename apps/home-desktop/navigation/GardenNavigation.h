#pragma once
#include <array>
#include <QAbstractListModel>
#include <QClipboard>
#include <QGuiApplication>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QKeySequence>
#include <QLockFile>
#include <QProcess>
#include <QRegularExpression>
#include <QTimer>
#ifdef HOME_SERVICE
#include "../garden-view/FileSession.h"
#include "BuilderOutput.h"
#include <QUuid>
#endif

// This model owns visits, not placement. The running scene accepts a staged
// answer at the invisible point of its normal shelf transition.
class GardenNavigation final : public QAbstractListModel {
    Q_OBJECT
    Q_PROPERTY(QVariantMap destinations READ destinations NOTIFY changed)
    Q_PROPERTY(QVariantMap page READ page NOTIFY changed)
    Q_PROPERTY(bool refreshing READ refreshing NOTIFY changed)
    Q_PROPERTY(bool privateAtlas READ privateAtlas NOTIFY privacyChanged)
    Q_PROPERTY(bool busy READ busy NOTIFY changed)
    Q_PROPERTY(QString error READ error NOTIFY changed)
    Q_PROPERTY(bool canBack READ canBack NOTIFY changed)
    Q_PROPERTY(bool canForward READ canForward NOTIFY changed)
    Q_PROPERTY(int count READ count NOTIFY changed)
    Q_PROPERTY(QString route READ route NOTIFY changed)
    Q_PROPERTY(QJsonObject atlasView READ atlasView NOTIFY changed)
    Q_PROPERTY(QVariantList backKeys READ backKeys CONSTANT)
    Q_PROPERTY(QVariantList forwardKeys READ forwardKeys CONSTANT)
    static QVariantList historyKeys(QKeySequence::StandardKey action, Qt::Key hardware, Qt::Key arrow) {
        // Avoid registering the same shortcut twice on platforms where
        // Alt+Arrow is already one of the standard bindings.
        auto keys = QKeySequence::keyBindings(action);
        keys.append(QKeySequence(hardware));
        keys.append(QKeySequence(Qt::AltModifier | arrow));
        QVariantList result;
        for (const auto &key : keys) {
            auto text = key.toString(QKeySequence::PortableText);
            if (!text.isEmpty() && !result.contains(text)) result.append(text);
        }
        return result;
    }
    QVariantList backKeys() const { return historyKeys(QKeySequence::Back, Qt::Key_Back, Qt::Key_Left); }
    QVariantList forwardKeys() const { return historyKeys(QKeySequence::Forward, Qt::Key_Forward, Qt::Key_Right); }
    struct Visit {
        QString route, after, focus;
        bool contents = false, chooseParent = false;
        QString filesIntent;
        // Bounded, in-memory return position. Never add this to a URL or
        // send it to the owner along with the route.
        QJsonObject atlas, view;
    };
    enum Mode { Push, Replace, Back, Forward };
    QList<Visit> past, future;
    Visit current, requested;
    QJsonObject pendingOrigin;
    Mode mode = Replace;
    int choiceStart = 0;
    QJsonArray rows, shortcuts;
    QJsonObject shown, staged, catalog;
    // Both Atlas panes share one owner, one revision, and one request serial.
    // Supersede reads only in their originating pane.
    struct AtlasRequests {
        int map = 0, preview = 0, saved = 0, devices = 0;
        bool reading = false;
        bool idle() const { return !map && !preview && !saved && !devices; }
    };
    std::array<AtlasRequests,2> atlas{};
    bool privateBrowsing = false;
    int filePreview = 0, builder = 0, invitePane = -1;
    void checkTimeout() {
#ifdef HOME_SERVICE
        if (awaitingHello) return;
#endif
        if (!pending && !edit && !filePreview && !builder && atlas[0].idle() && atlas[1].idle()) timeout.stop();
    }
    QString message, film, films;
#ifdef HOME_SERVICE
    FileSession &session;
    BuilderOutput output;
    QString bridgeId;
    int duet=0;
    bool awaitingHello = false;
#else
    QString profile;
    QLockFile lock;
    QProcess child;
    QByteArray input;
#endif
    QTimer timeout;
    int serial = 0, pending = 0, edit = 0;
    bool connected = false, dirty = false;
    static constexpr int maxBytes = 256 * 1024;

    void fail(QString text = QStringLiteral("Home unavailable")) {
        pending = edit = builder = 0;
        invitePane = -1;
        atlas = {};
        filePreview = 0;
        staged = {};
        timeout.stop();
        message = text;
        emit cancelled();
        emit changed();
    }
    void start() {
#ifdef HOME_SERVICE
        message.clear();
        awaitingHello = send({{"op","hello"}}) != 0;
#else
        if (child.state() != QProcess::NotRunning)
            return;
        input.clear();
        connected = dirty = false;
        message.clear();
        child.start(HOME_NODE, {HOME_HOST, HOME_API, profile});
        timeout.start();
#endif
        emit changed();
    }
    int send(QJsonObject data) {
        data.insert("v", 1);
        data.insert("id", ++serial);
#ifdef HOME_SERVICE
        if (!session.navigate(data)) {
            fail("Home disconnected");
            return 0;
        }
#else
        child.write(QJsonDocument(data).toJson(QJsonDocument::Compact) + "\n");
#endif
        timeout.start();
        return serial;
    }
    static QString home(QString id) { return "/home?garden=" + id; }
    static QString detail(QString id, QString garden) { return "/c/" + id + "?garden=" + garden; }
    void request(Visit visit, Mode action, QJsonObject origin = {}) {
        if (privateBrowsing && action != Replace) return;
        if (!connected || edit)
            return;
        QJsonObject query{{"op", "open"}};
        if (!parse(visit.route, query))
            return fail();
        if (!visit.after.isEmpty())
            query.insert("after", visit.after);
        mode = action;
        requested = visit;
        pendingOrigin = origin;
        staged = {};
        message.clear();
        pending = send(query);
        emit cancelled();
        emit changed();
    }
    void receive(const QJsonObject &packet) {
        if (packet["v"].toInt() != 1) return fail();
        if (packet["event"] == "ready") {
#ifdef HOME_SERVICE
            if (!awaitingHello) return;
            awaitingHello = false;
#endif
            auto ids = packet["shortcuts"].toArray();
            if (ids.size() != 3 || (!shortcuts.isEmpty() && ids != shortcuts)) return fail();
            shortcuts = ids;
            catalog = packet;
            film = packet["film"].toString();
            films = packet["films"].toString();
            connected = true;
            if (current.route.isEmpty())
                current.route = "/home";
            request(current, Replace);
            return;
        }
        if (packet["event"] == "devicesChanged") {
            // Grants can change independently of the library revision.
            // Retire outstanding replies in both panes before dismissing names.
            for (auto &pane : atlas) pane.devices = 0;
            emit deviceAccessChanged();
            checkTimeout();
            return;
        }
        if (packet["event"] == "invalidate") {
            if (!connected) return;
            // Never deliver a label or preview from a superseded revision.
            filePreview = 0;
            int dropped = 0;
            for (int i=0;i<int(atlas.size());++i) {
                auto &pane = atlas[i];
                pane.saved = pane.preview = pane.devices = 0;
                if (pane.reading && pane.map) {
                    pane.map = 0;
                    dropped |= 1 << i;
                }
            }
            emit atlasInvalidated(dropped);
            if (!staged.isEmpty())
                request(requested, mode, pendingOrigin);
            else if (pending || edit)
                dirty = true;
            else
                request(current, Replace);
            return;
        }
        const int id = packet["id"].toInt();
        auto result = packet["result"].toObject();
#ifdef HOME_SERVICE
        if (duet && id==duet) {
            duet=0;
            emit duetResult(result);
            return;
        }
#endif
        if (builder && id==builder) {
            builder=0;
            checkTimeout();
#ifdef HOME_SERVICE
            // Never send a browser handoff (or the owner URL) to the scene.
            if (invitePane>=0) {
                const int pane=invitePane;
                invitePane=-1;
                QString error=result["error"].toString();
                if (error.isEmpty() && (privateBrowsing || !session.openProjectVisit(result["inviteId"].toString())))
                    error="Could not open Connect. Try again.";
                emit projectInvited(pane,error);
                return;
            }
#endif
            if (result["builderApps"].isArray() && !privateBrowsing) {
                catalog.insert("builderApps",result["builderApps"]);
                emit changed();
            }
            emit builderResult(result);
            return;
        }
        if (filePreview && id == filePreview) {
            filePreview = 0;
            result.insert("requestId",id);
            emit previewResult(result);
            checkTimeout();
            return;
        }
        if (id > 0) {
            for (auto &pane : atlas) {
                if (id == pane.devices) {
                    pane.devices = 0;
                    result.insert("requestId",id);
                    emit deviceResult(result);
                    checkTimeout();
                    return;
                }
                if (id != pane.saved && id != pane.preview && id != pane.map) continue;
                result.insert("requestId",id);
                if (id == pane.saved) {
                    pane.saved = 0;
                    emit savedResult(result);
                } else if (id == pane.preview) {
                    pane.preview = 0;
                    emit previewResult(result);
                } else {
                    pane.map = 0;
                    emit mapResult(result);
                }
                checkTimeout();
                return;
            }
        }
        if (edit && id == edit) {
            edit = 0;
            dirty = false;
            if (!result.contains("id")) {
                requested = current;
                mode = Replace;
                return fail("Change unavailable");
            }
#ifdef HOME_SERVICE
            request({home(result["id"].toString())}, Push);
#else
            request(current, Replace);
#endif
            return;
        }
        if (!pending || id != pending)
            return;
        timeout.stop();
        if (dirty) {
            dirty = false;
            request(requested, mode, pendingOrigin);
            return;
        }
        auto status = result["status"].toString();
#ifdef HOME_SERVICE
        if (status == "unavailable" && requested.route != home(shortcuts[0].toString())) {
            // A trashed item or ancestor must never remain on the shelf.
            request({home(shortcuts[0].toString())}, mode);
            return;
        }
#endif
        if (status == "unplaced")
            return fail("Folder unavailable");
        // When the chain ends at a fork, Up asks for a parent. Resolve
        // again so a move between the original visit and Up is respected.
        if (requested.chooseParent && status == "ready") {
            auto choices = result["containers"].toArray();
            if (result["chain"].toArray().size() == 1 && choices.size() > 1) {
                status = "choose";
                result = {{"status", status}, {"choices", choices}};
            } else
                requested.chooseParent = false;
        }
        if (status == "choose") {
            QJsonArray options;
            const auto list = result["choices"].toArray();
            for (int i = 0; i < qMin(4, int(list.size())); ++i)
                options.append(list.at(i));
            result.insert("items", options);
            if (list.size() > 4)
                result.insert("next", "choice");
            result.insert("breadcrumb", "Choose a folder");
            result.insert("tab", 1);
        } else if (status == "ready") {
            const auto garden = result["garden"].toObject()["id"].toString();
            const auto item = result["cruxId"].toString();
            requested.route = item.isEmpty() ? home(garden) : detail(item, garden);
            QStringList titles;
            QString up;
            int section = 0;
            for (auto entry : result["chain"].toArray()) {
                auto row = entry.toObject();
                if (row["id"] == shortcuts[1])
                    section = 1;
                if (row["id"] == shortcuts[2])
                    section = 2;
                titles << (row["id"] == shortcuts[0] ? "Home" : row["title"].toString());
            }
            auto chain = result["chain"].toArray();
            if (item.isEmpty()) {
                up = chain.size() > 1 ? home(chain.at(chain.size() - 2).toObject()["id"].toString())
                                      : QString();
                if (requested.contents && (garden == shortcuts[0] || garden == shortcuts[2]))
                    up = home(garden);
            } else
                up = home(garden);
            if (!result.contains("section")) result.insert("section", section);
            result.insert("up", up);
            if (up.isEmpty() && result["containers"].toArray().size() > 1)
                result.insert("chooseUp", true);
            result.insert("breadcrumb", titles.join("   ›   "));
#ifdef HOME_SERVICE
            const int tab = result["section"].toInt();
            if (tab != 1) result.insert("items", QJsonArray{});
#else
            const int tab = requested.contents || !item.isEmpty()
                                ? 1
                                : garden == shortcuts[0] ? 0 : garden == shortcuts[2] ? 2 : 1;
#endif
            result.insert("tab", tab);
            if (tab == 1 && !requested.after.isEmpty() && result["items"].toArray().isEmpty()) {
                requested.after.clear();
                request(requested, mode, pendingOrigin);
                return;
            }
        } else
            return fail();
#ifdef HOME_SERVICE
        if (!result["role"].toString().isEmpty() && !result["cruxId"].toString().isEmpty()) {
            pending = 0;
            pendingOrigin = {};
            emit changed();
            emit launchView(result["role"].toString(),requested.filesIntent);
            return;
        }
#endif
        if (result["builderApps"].isArray() && !privateBrowsing)
            catalog.insert("builderApps",result.take("builderApps"));
        staged = result;
        emit ready(result["tab"].toInt());
    }

public:
    static bool parse(const QString &route, QJsonObject &query) {
        const static QString uuid =
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
        const static QRegularExpression grammar("\\A/(?:home|c/(" + uuid + "))(?:\\?garden=(" + uuid +
                                                "))?\\z");
        auto match = grammar.match(route);
        if (!match.hasMatch())
            return false;
        if (!match.captured(1).isEmpty())
            query.insert("cruxId", match.captured(1));
        if (!match.captured(2).isEmpty())
            query.insert("gardenId", match.captured(2));
        return true;
    }
#ifdef HOME_SERVICE
    // The opening notice leaves a single unnumbered reply outstanding.
    // Disconnects and ordinary route errors must still end a probe.
    bool openingDelayed() const {
        return awaitingHello && !connected && current.route.isEmpty() &&
               message == QStringLiteral("Home is still opening");
    }
    void requestTimedOut() {
        if (awaitingHello) return fail("Home is still opening");
        fail();
    }
    explicit GardenNavigation(FileSession &owner) : session(owner) {
        timeout.setSingleShot(true);
        timeout.setInterval(10000);
        connect(&timeout, &QTimer::timeout, this, &GardenNavigation::requestTimedOut);
        // A cold projection can take longer than a normal navigation.
        // Bound the exception to an explicit owner signal, including when
        // Files or another client started the rebuild before this request.
        connect(&owner,&FileSession::atlasBuildingChanged,this,[this] {
            timeout.setInterval(session.atlasBuilding() ? 300000 : 10000);
        });
        connect(&owner,&FileSession::navigationReply,this,&GardenNavigation::receive);
        auto invalidate = [this] { receive({{"v",1},{"event","invalidate"}}); };
        connect(&owner,&FileSession::changed,this,invalidate);
        connect(&owner,&FileSession::revisionChanged,this,invalidate);
        connect(&owner,&FileSession::failed,this,[this] {
            awaitingHello = connected = false;
            fail("Home disconnected");
        });
        QTimer::singleShot(0,this,&GardenNavigation::start);
    }
#else
    explicit GardenNavigation(const QString &directory)
        : profile(directory), lock(directory + "/owner.lock") {
        timeout.setSingleShot(true);
        timeout.setInterval(10000);
        connect(&timeout, &QTimer::timeout, &child, &QProcess::kill);
        connect(&child, &QProcess::readyReadStandardError, this,
                [this] { qDebug().noquote() << child.readAllStandardError(); });
        connect(&child, &QProcess::readyReadStandardOutput, this, [this] {
            input += child.readAllStandardOutput();
            int n;
            while ((n = input.indexOf('\n')) >= 0 && n <= maxBytes) {
                auto line = input.left(n);
                input.remove(0, n + 1);
                receive(QJsonDocument::fromJson(line).object());
            }
            if (input.size() > maxBytes)
                child.kill();
        });
        connect(&child, &QProcess::finished, this, [this] {
            connected = false;
            fail("Home disconnected");
        });
        connect(&child, &QProcess::errorOccurred, this, [this](auto error) {
            if (error == QProcess::FailedToStart)
                fail("Could not start Home");
        });
    }
    bool launch() {
        lock.setStaleLockTime(0);
        if (!lock.tryLock())
            return false;
        start();
        return true;
    }
    ~GardenNavigation() {
        child.disconnect(this);
        child.closeWriteChannel();
        if (child.state() != QProcess::NotRunning && !child.waitForFinished(2000)) {
            child.kill();
            child.waitForFinished();
        }
    }
#endif
    bool privateAtlas() const { return privateBrowsing; }
    Q_INVOKABLE bool setPrivateAtlas(bool enabled) {
        if (enabled && (busy() || !connected || !message.isEmpty())) return false;
        if (enabled == privateBrowsing) return true;
        // Retire both panes' reads without rewinding the serial or touching
        // ordinary Home visits, Files, note recovery or the owner process.
        atlas = {};
        checkTimeout();
#ifdef HOME_SERVICE
        // Queue the cache reset before any subsequent Atlas search. It has
        // no UI callback and cannot replace the current route or Files edit.
        if (!enabled && connected)
            session.navigate({{"v",1},{"id",++serial},{"op","endPrivateAtlas"}});
#endif
        privateBrowsing = enabled;
        emit privacyChanged();
        return true;
    }
    QVariantMap destinations() const { return catalog.toVariantMap(); }
    Q_INVOKABLE void visit(QString id, bool garden, QString filesIntent = {}, QJsonObject origin = {}) {
        if (busy()) return;
        Visit target{garden ? home(id) : "/c/"+id};
        target.filesIntent=filesIntent;
        request(target,Push,origin);
    }
    // Browsing quickly may supersede an inspection, never a map operation.
    // Addresses are public identities. The shell's internal lookup requests
    // can omit a parent during discovery and must never appear on the clipboard.
    Q_INVOKABLE QVariantMap parseAddress(const QString &route) const {
        static const QString uuid =
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";
        static const QRegularExpression path(
            "\\A/garden/(" + uuid + ")(?:/crux/(" + uuid + "))?\\z");
        static const QRegularExpression option(
            "\\A(gate|graft|growth)=(" + uuid + ")\\z");
        const QVariantMap invalid{{"invalid",true}};
        if (shortcuts.isEmpty() || route.size()>320) return invalid;
        const auto parts=route.split('?');
        const auto match=path.match(parts.first());
        if (!match.hasMatch() || parts.size()>2) return invalid;
        const auto garden=match.captured(1).toLower();
        const auto item=match.captured(2).toLower();
        const auto root=shortcuts[0].toString();
        QVariantMap fields{{"gardenId",garden}};
        if (item.isEmpty()) return garden==root && parts.size()==1 ? fields : invalid;
        if (item==root) return invalid;
        fields.insert("cruxId",item);
        if (parts.size()==2) {
            const auto parameters=parts.last().split('&');
            for (const auto &parameter:parameters) {
                const auto pair=option.match(parameter);
                const auto key=pair.captured(1)+"Id";
                if (!pair.hasMatch() || fields.contains(key)) return invalid;
                fields.insert(key,pair.captured(2).toLower());
            }
        }
        return fields;
    }
    // Conversation scopes are resource identities. A Gate, Graft or
    // version context must not become a recipient or an alternate scope.
    Q_INVOKABLE QString locationId(const QString &address) const {
        if (!connected || privateBrowsing || !message.isEmpty() || address.isEmpty()) return {};
        const auto place=parseAddress(address);
        return place.value("cruxId",place.value("gardenId")).toString();
    }
    Q_INVOKABLE QString addressFor(const QString &id, const QString &parent, const QVariantMap &context) const {
        if (shortcuts.isEmpty() || id.isEmpty()) return {};
        const bool root=id==shortcuts[0].toString();
        QString route=root ? "/garden/"+id : "/garden/"+parent+"/crux/"+id;
        QVariantMap expected{{"gardenId",root?id:parent}};
        if (!root) expected.insert("cruxId",id);
        for (const QString key:{"gate","graft","growth"}) {
            const auto value=context.value(key+"Id").toString();
            if (value.isEmpty()) continue;
            route+=(route.contains('?') ? "&" : "?")+key+"="+value;
            expected.insert(key+"Id",value);
        }
        return parseAddress(route)==expected ? route : QString();
    }
    Q_INVOKABLE bool copyAddress(const QString &id, const QString &parent, const QVariantMap &context) const {
        if (privateBrowsing) return false;
        const auto route = addressFor(id, parent, context);
        if (route.isEmpty()) return false;
        auto *board = QGuiApplication::clipboard();
        if (!board) return false;
        board->setText(route);
        return true;
    }
    Q_INVOKABLE int savedPlaces(QVariantMap fields, int index) {
        if (privateBrowsing) return 0;
        if (!connected || index < 0 || index >= int(atlas.size())) return 0;
        fields.insert("op","atlasSaved");
        return atlas[index].saved = send(QJsonObject::fromVariantMap(fields));
    }
    // The Files inspector shares the authorized preview endpoint but never
    // replaces an outstanding request in either Atlas pane.
#ifdef HOME_SERVICE
    bool sendBuilder(const QVariantMap &value,const QString &revision) {
        if (!connected || privateBrowsing || builder || !message.isEmpty()) return false;
        builder=send({{"op","builder"},{"value",QJsonObject::fromVariantMap(value)},{"revision",revision}});
        return builder!=0;
    }
    Q_INVOKABLE bool builderCommand(const QVariantMap &value,const QString &revision) {
        return value.value("action").toString()!="invite" && sendBuilder(value,revision);
    }
    Q_INVOKABLE bool inviteProject(const QString &id,const QString &revision,int pane) {
        if (pane<0 || pane>=int(atlas.size()) || id.isEmpty() || revision.isEmpty() ||
            busy() || !session.allowExternal || !session.personalBrowserAvailable()) return false;
        if (!sendBuilder({{"action","invite"},{"id",id}},revision)) return false;
        invitePane=pane;
        return true;
    }
    Q_INVOKABLE bool livePattern(QString action,QString body,int voice) {
        if (!session.allowExternal || !connected || privateBrowsing || !message.isEmpty()) return false;
        if (action=="join") bridgeId=QUuid::createUuid().toString(QUuid::WithoutBraces);
        if (bridgeId.isEmpty() || (duet && action=="poll")) return false;
        const bool leave=action=="leave";
        QJsonObject value{{"action",action},{"bridgeId",bridgeId}};
        if (!leave) { value["body"]=body; value["voice"]=voice; }
        // A music update is disposable and must never restart the timeout on a navigation.
        const int id=++serial;
        if (!session.navigate({{"v",1},{"id",id},{"op","jam"},{"value",value}})) return false;
        duet=leave ? 0 : id;
        if (leave) bridgeId.clear();
        return true;
    }
    Q_INVOKABLE bool playStep(int row, int voice) { return output.play(row,voice,-1,0); }
    Q_INVOKABLE bool playDuet(int row,int voice,int other,int second) { return output.play(row,voice,other,second); }
    Q_INVOKABLE void stopSteps() { output.stop(); }
    Q_INVOKABLE bool exportProject(QUrl url,QString kind,QString contents) {
        return !privateBrowsing && BuilderOutput::save(url,kind,contents);
    }
#endif
    Q_INVOKABLE int inspectFile(QString id, QString revision) {
        if (!connected) return 0;
        return filePreview = send({{"op","atlasPreview"},{"cruxId",id},{"revision",revision}});
    }
    Q_INVOKABLE int inspectDevices(QString id, QString revision, int index) {
        if (!connected || index < 0 || index >= int(atlas.size())) return 0;
        return atlas[index].devices = send({{"op","atlasDevices"},{"cruxId",id},{"revision",revision}});
    }
    Q_INVOKABLE int inspectCrux(QString id, QString revision, int index) {
        if (!connected || index < 0 || index >= int(atlas.size())) return 0;
        return atlas[index].preview = send({{"op","atlasPreview"},{"cruxId",id},{"revision",revision}});
    }
    Q_INVOKABLE int mapCommand(QVariantMap query, int index) {
        const auto op=query.value("op").toString();
        if (!connected || index < 0 || index >= int(atlas.size())) return 0;
        if (privateBrowsing && op!="map") return 0;
        if (op!="map" && op!="mark" && op!="version" && op!="restoreVersion") return 0;
        auto &pane = atlas[index];
        pane.reading=op=="map" || op=="version";
        if (op=="map" && index==1) query.insert("secondPane",true);
        return pane.map = send(QJsonObject::fromVariantMap(query));
    }
    QVariantMap page() const { return shown.toVariantMap(); }
    int count() const { return rows.size(); }
    int rowCount(const QModelIndex &parent = {}) const override {
        return parent.isValid() ? 0 : count();
    }
    QHash<int, QByteArray> roleNames() const override { return {{Qt::UserRole, "card"}}; }
    QVariant data(const QModelIndex &index, int role) const override {
        return role == Qt::UserRole && index.isValid() ? rows.at(index.row()).toVariant() : QVariant();
    }
    bool refreshing() const {
        return mode == Replace && !shown.isEmpty() && current.route == requested.route;
    }
    bool busy() const { return pending || edit || (!connected && message.isEmpty()); }
    QString error() const { return message; }
    bool canBack() const { return !past.empty(); }
    bool canForward() const { return !future.empty(); }
    QJsonObject atlasView() const { return privateBrowsing ? QJsonObject{} : current.view; }
    QString route() const {
        const auto chain = shown["chain"].toArray();
        const auto parent = !shown["cruxId"].toString().isEmpty() ? shown["garden"].toObject() :
            chain.size()>1 ? chain.at(chain.size()-2).toObject() : QJsonObject{};
        const auto id=shown["item"].toObject()["id"].toString();
        const auto place=current.view["place"].toObject();
        const auto context=place["id"]==id && place["contextRevision"]==shown["revision"]
            ? place["context"].toObject().toVariantMap() : QVariantMap{};
        return addressFor(id,parent["id"].toString(),context);
    }
    Q_INVOKABLE int accept() {
        if (staged.isEmpty())
            return -1;
        const bool same = current.route == requested.route && current.after == requested.after &&
                          current.contents == requested.contents &&
                          current.chooseParent == requested.chooseParent;
        const auto place=pendingOrigin.value("place").toObject();
        const bool sameView=mode==Push && !pendingOrigin.isEmpty() &&
            place["id"]==staged["item"].toObject()["id"] && !pendingOrigin.value("shelf").isObject();
        if (sameView) requested.view=pendingOrigin;
        if (mode == Back) {
            future.append(current);
            past.removeLast();
        }
        if (mode == Forward || (mode == Push && (!same || (!pendingOrigin.isEmpty() && !sameView)))) {
            // Attach the origin only after the new destination was accepted.
            // Cancellation and superseded requests must leave history alone.
            current.atlas = pendingOrigin;
            past.append(current);
            if (past.size() > 128)
                past.removeFirst();
            if (mode == Forward)
                future.removeLast();
            else
                future.clear();
        }
        pendingOrigin = {};
        current = requested;
        const auto restore = current.atlas;
        current.atlas = {};
        beginResetModel();
        shown = staged;
        staged = {};
        choiceStart = 0;
        rows = shown["items"].toArray();
        endResetModel();
        pending = 0;
        emit changed();
        if (!restore.isEmpty()) emit resumeAtlas(restore);
        if (current.focus.isEmpty())
            return -1;
        for (int i = 0; i < count(); ++i)
            if (rows.at(i).toObject()["id"] == current.focus)
                return i;
        return count() ? 0 : -1;
    }
    Q_INVOKABLE void header(int tab) {
        if (tab >= 0 && tab < shortcuts.size())
            request({home(shortcuts.at(tab).toString())}, Push);
    }
    Q_INVOKABLE void contents() {
        if (!busy())
            request({current.route, {}, {}, true}, Push);
    }
    Q_INVOKABLE void remember(int index) {
        if (index >= 0 && index < count())
            current.focus = rows.at(index).toObject()["id"].toString();
    }
    Q_INVOKABLE void select(int index) {
        if (index < 0 || index >= count())
            return;
        auto row = rows.at(index).toObject();
        current.focus = row["id"].toString();
        if (shown["status"] == "choose") {
            QJsonObject q;
            parse(current.route, q);
            request({current.chooseParent ? home(current.focus)
                                          : detail(q["cruxId"].toString(), current.focus)},
                    Replace);
        } else
            request({row["kind"] == "garden"
                         ? home(current.focus)
                         : detail(current.focus, shown["garden"].toObject()["id"].toString())},
                    Push);
    }
    Q_INVOKABLE void nextPage() {
        if (shown["status"] == "choose") {
            nextChoices();
            return;
        }
        auto cursor = shown["next"].toString();
        if (!cursor.isEmpty())
            request({current.route, cursor, {}, current.contents}, Push);
    }
    Q_INVOKABLE void up() {
        auto parent = shown["up"].toString();
        if (!parent.isEmpty())
            request({parent}, Push);
        else if (shown["chooseUp"].toBool())
            request({current.route, {}, {}, false, true}, Push);
    }
    Q_INVOKABLE void back() {
        if (pending) {
            pending = 0;
            pendingOrigin = {};
            staged = {};
            timeout.stop();
            emit cancelled();
            emit changed();
            if (dirty) {
                dirty = false;
                request(current, Replace);
            }
        } else if (canBack())
            request(past.last(), Back);
    }
    Q_INVOKABLE void forward(QJsonObject origin = {}) {
        if (!busy() && canForward())
            request(future.last(), Forward, origin);
    }
    Q_INVOKABLE void retry() {
        if (connected) {
            request(requested, mode, pendingOrigin);
            return;
        }
#ifdef HOME_SERVICE
        if (busy()) return;
        // An owner can be recovering files before it answers. One hello
        // has one unnumbered reply. Keep waiting without repeating either
        // the request or the session reset. Only a service failure ends it.
        if (awaitingHello) {
            message.clear();
            timeout.start();
            emit changed();
            return;
        }
        // Drop stale page models and return snapshots before the handshake.
        // Keep the shortcut IDs pinned to this Home and the serial monotonic.
        emit resettingSession();
        beginResetModel();
        rows={};
        shown={};
        catalog={};
        past.clear();
        future.clear();
        current=requested=Visit{};
        pendingOrigin={};
        dirty=false;
        endResetModel();
        if (!session.reconnect()) return fail("Home disconnected");
#endif
        start();
    }
    Q_INVOKABLE void nextChoices() {
        if (shown["status"] != "choose")
            return;
        const auto choices = shown["choices"].toArray();
        choiceStart = choiceStart + 4 >= choices.size() ? 0 : choiceStart + 4;
        beginResetModel();
        rows = {};
        for (int i = choiceStart; i < qMin(choiceStart + 4, int(choices.size())); ++i)
            rows.append(choices.at(i));
        endResetModel();
        emit changed();
    }
    Q_INVOKABLE void originalLink() { request({detail(film, films)}, Push); }
    Q_INVOKABLE void change(bool move, QString title) {
        if (busy() || !connected || shown["status"] != "ready" || shown["tab"].toInt() != 1 ||
            !shown["cruxId"].isNull())
            return;
        edit = send({{"op", move ? "moveFilm" : "create"},
                     {"title", title},
                     {"revision", shown["revision"]},
                     {"gardenId", shown["garden"].toObject()["id"]}});
        emit changed();
    }
#ifndef HOME_SERVICE
    void restartTest() { child.kill(); }
#endif
signals:
    void privacyChanged();
    void resettingSession();
    void changed();
    void resumeAtlas(QJsonObject origin);
    void mapResult(QJsonObject result);
    void duetResult(QJsonObject result);
    void builderResult(QJsonObject result);
    void projectInvited(int pane,QString error);
    void previewResult(QJsonObject result);
    void savedResult(QJsonObject result);
    void deviceResult(QJsonObject result);
    void deviceAccessChanged();
    void atlasInvalidated(int droppedReads);
    void launchView(QString role, QString filesIntent);
    void ready(int tab);
    void cancelled();
};
