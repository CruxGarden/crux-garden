// Run against the installed owner in a disposable profile. This executable
// never links a notification backend, opens a real Home or displays a grant.
#include "../garden-view/QuitPlan.h"
#include <QCoreApplication>
#include <QDateTime>
#include <QDir>
#include <QProcess>
#include <QTemporaryDir>
#include <cstdio>

static int checkFrames() {
    const qint64 requestedAt=1798012345678LL;
    const auto request=quitAlertRequest(requestedAt);
    const auto message=QJsonDocument::fromJson(request).object();
    if (!request.endsWith('\n') || request.count('\n')!=1 || message.size()!=2 ||
        message["op"]!="quitAlerts" || message["requestedAt"].toInteger()!=requestedAt) return 12;
    // During the last write two deadlines elapsed. Group their deferred
    // wakeups but keep the original seconds for the platform freshness check.
    const auto crossing=readQuitPlan("{\"quitAlerts\":[1798012346,1798012347,1798012355]}\n");
    if (!crossing) return 13;
    const auto scheduled=prepareQuitSchedule(*crossing,requestedAt/1000,1798012348);
    if (scheduled.deadlines!=*crossing || scheduled.wakeups!=QList<qint64>{1798012350,1798012355})
        return 14;
    // The wall clock moved back during shutdown. The owner exports
    // pending deadlines against the corrected clock, even before the
    // original cutoff. Never recover a past wake from that invalid cutoff.
    const auto rollback=prepareQuitSchedule({99,100,101,103,104},103,100);
    if (rollback.deadlines!=QJsonArray{101,103,104} ||
        rollback.wakeups!=QList<qint64>{102,103,104}) return 15;
    const auto empty=readQuitPlan("{\"navigation\":{}}\r\n{\"quitAlerts\":[]}\r\n");
    if (!empty || !empty->isEmpty()) return 1;
    for (const auto bad:{
        "{\"quitAlerts\":[123,\"private\"]}\n", "{\"quitAlerts\":[1.5]}\n",
        "{\"quitAlerts\":[0]}\n", "{\"quitAlerts\":[253402300800]}\n",
        "{\"quitAlerts\":[123,123]}\n", "{\"quitAlerts\":[124,123]}\n",
        "{\"quitAlerts\":[],\"title\":\"private\"}\n", "{\"quitAlerts\":null}\n",
        "{\"quitAlerts\":[123],\"quitAlerts\":[]}\n",
        "{\"quitAlerts\":[]}", "{\"quitAlerts\":[]}\n{}\n", "{}\n"})
        if (readQuitPlan(bad)) return 2;
    QJsonArray seconds;
    const auto frame=[&] {
        return QJsonDocument(QJsonObject{{"quitAlerts",seconds}}).toJson(QJsonDocument::Compact)+'\n';
    };
    for (int i=0; i<32; ++i) seconds.append(2000000000+i);
    if (readQuitPlan(frame())!=seconds) return 3;
    seconds.append(2000000032);
    if (readQuitPlan(frame())) return 4;
    return 0;
}

static int checkOwner(const QString &node,const QString &host) {
    QTemporaryDir profile;
    if (!profile.isValid() || !QDir(profile.path()).mkdir("Home-v1")) return 5;
    const auto directory=profile.filePath("Home-v1");
    QProcessEnvironment env;
    for (const auto key:{"SystemRoot","WINDIR"})
        if (qEnvironmentVariableIsSet(key)) env.insert(key,qEnvironmentVariable(key));
    for (const auto key:{"HOME","USERPROFILE","APPDATA","LOCALAPPDATA","TEMP","TMP","TMPDIR"})
        env.insert(key,profile.path());
    const auto second=QDateTime::currentSecsSinceEpoch()+3600;
    const auto add=[&](qint64 ms) {
        return QJsonObject{{"op","add"},{"kind","reminder"},{"title","Private test"},
                           {"at",second*1000+ms}};
    };
    QJsonArray items;
    auto run=[&](const char *phase,QJsonArray commands,bool optIn,const QJsonArray &expected,bool wrongProfile=false) {
        // Never log the private pipe, browser grant, or test profile path.
        std::fprintf(stderr,"Starting Calendar handoff (%s)\n",phase);
        std::fflush(stderr);
        QProcess child;
        auto launch=env;
        if (wrongProfile) launch.insert("CRUX_HOME_EXPECTED_PROFILE",QString(64,'0'));
        child.setProcessEnvironment(launch);
        child.setWorkingDirectory(profile.path());
        child.start(node,{"--jitless",host,directory,"off","home"});
        if (!child.waitForStarted(10000)) {
            std::fprintf(stderr,"Calendar owner launch failed for %s (%d)\n",phase,int(child.error()));
            return false;
        }
        int serial=0;
        for (const auto command:commands) {
            QJsonObject packet{{"v",1},{"id","household-"+QString::number(++serial)},
                               {"op","household"},{"area","agenda"},{"value",command}};
            child.write(QJsonDocument(QJsonObject{{"navigation",packet}}).toJson(QJsonDocument::Compact)+'\n');
        }
        if (optIn) child.write(quitAlertRequest(QDateTime::currentMSecsSinceEpoch()));
        child.closeWriteChannel();
        if (!child.waitForFinished(30000)) {
            std::fprintf(stderr,"Calendar owner did not finish %s (%d)\n",phase,int(child.error()));
            child.kill();
            child.waitForFinished(5000);
            return false;
        }
        std::fprintf(stderr,"Calendar owner finished %s (exit %d, status %d)\n",phase,child.exitCode(),int(child.exitStatus()));
        std::fflush(stderr);
        if (child.exitStatus()!=QProcess::NormalExit) return false;
        const auto output=child.readAllStandardOutput();
        if (wrongProfile) return child.exitCode()!=0 && output.isEmpty();
        if (child.exitCode()!=0) return false;
        int replies=0, exports=0;
        for (const auto &line:output.split('\n')) {
            const auto reply=QJsonDocument::fromJson(line).object();
            if (reply.contains("quitAlerts")) ++exports;
            if (!reply.contains("navigation")) continue;
            const auto result=reply["navigation"].toObject()["result"].toObject();
            if (!result["items"].isArray()) return false;
            items=result["items"].toArray();
            ++replies;
        }
        return replies==serial && exports==int(optIn) && (!optIn || readQuitPlan(output)==expected);
    };
    // The first quit saves a reminder without exporting it. The next opt-in
    // must recover that reminder and coalesce another in the same UTC second.
    if (!run("opt-out",{add(1)},false,{}) || items.size()!=1) return 6;
    // A failed profile check must not issue a grant or any replacement plan.
    if (!run("profile rejection",{},true,{},true)) return 11;
    if (!run("coalescing",{add(999),add(1100)},true,{second+1,second+2}) || items.size()!=3) return 7;
    QJsonArray cancel;
    for (const auto item:items)
        cancel.append(QJsonObject{{"op","cancel"},{"id",item.toObject()["id"]}});
    if (!run("cancel",cancel,true,{}) || !items.isEmpty()) return 8;
    if (!run("reopen",{QJsonObject{{"op","list"}}},false,{}) || !items.isEmpty()) return 9;
    return 0;
}

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    const auto frames=checkFrames();
    if (frames) return frames;
    if (argc==1) return 0;
    if (argc!=3) return 10;
    const auto result=checkOwner(app.arguments().at(1),app.arguments().at(2));
    if (!result) std::fprintf(stderr,"Calendar quit export, coalescing, cancellation and reopen passed\n");
    return result;
}
