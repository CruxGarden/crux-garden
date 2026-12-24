#include "../garden-view/VisitDisplaySession.h"
#include <QCoreApplication>
#include <QThread>
#include <iostream>

#define CHECK(test) do { if (!(test)) { \
    std::cerr << "Visit display check failed on line " << __LINE__ << ": " #test << std::endl; \
    return 1; \
} } while (false)

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    VisitDisplaySession session;
    auto *controls=session.controls();
    const auto *meta=controls->metaObject();
    CHECK(!controls->parent() && meta->indexOfProperty("key")==-1);
    CHECK(meta->indexOfSignal("command(QJsonObject)")==-1);
    CHECK(meta->indexOfMethod("receive(QJsonObject)")==-1 && meta->indexOfMethod("reset()")==-1);
    int updates=0;
    QObject::connect(qobject_cast<VisitDisplayControls *>(controls),&VisitDisplayControls::changed,[&] { ++updates; });
    QList<QJsonObject> sent;
    QObject::connect(&session,&VisitDisplaySession::command,[&](const QJsonObject &packet) { sent.append(packet); });
    const auto state=[&](const QString &stage,bool busy=false) {
        return controls->property("stage").toString()==stage && controls->property("busy").toBool()==busy
            && controls->property("available").toBool()==(stage!="closed");
    };
    const auto take=[&](const QString &key,const QString &action,int waitMs=0) {
        QElapsedTimer elapsed;
        elapsed.start();
        while (sent.isEmpty() && elapsed.elapsed()<waitMs) {
            QCoreApplication::processEvents();
            QThread::msleep(5);
        }
        return sent.size()==1 && sent.takeFirst()==QJsonObject{{"key",key},{"action",action}};
    };
    const auto offer=[&](const QString &key,const QString &stage) {
        session.receive({{"key",key},{"stage",stage},{"offer",true}});
    };
    const auto reply=[&](const QString &key,const QString &stage) {
        session.receive({{"key",key},{"stage",stage}});
    };
    const QString a(32,'a'),b(32,'b'),c(32,'c'),d(32,'d'),e(32,'e'),f(32,'f');
    CHECK(state("closed"));
    offer(a.toUpper(),"waiting");
    offer(a+"\n","prepared");
    offer(a,"request");
    reply(a,"prepared");
    session.receive({{"key",a},{"stage","waiting"},{"offer","true"}});
    session.receive({{"key",a},{"stage","waiting"},{"offer",true},{"contact","private"}});
    session.act("ring");
    session.leave();
    CHECK(updates==0 && state("closed") && sent.isEmpty());

    offer(a,"prepared");
    offer(a,"waiting");
    CHECK(updates==1 && state("prepared") && sent.isEmpty());
    const QString competing(32,'0');
    offer(competing,"waiting");
    CHECK(take(competing,"leave") && state("prepared"));
    session.act("poll");
    session.act("ask");
    session.act("decline");
    CHECK(sent.isEmpty());
    CHECK(QMetaObject::invokeMethod(controls,"act",Q_ARG(QString,QString("ring"))));
    CHECK(take(a,"ring") && state("prepared",true));
    session.act("ring");
    reply(b,"closed");
    reply(a,"prepared");
    reply(a,"review");
    session.receive({{"key",a},{"stage","asking"},{"offer",false}});
    CHECK(sent.isEmpty() && state("prepared",true));
    reply(a,"asking");
    session.act("ring");
    CHECK(state("asking") && sent.isEmpty());
    CHECK(QMetaObject::invokeMethod(controls,"leave"));
    reply(a,"asking");
    session.leave();
    CHECK(take(a,"leave") && state("closed"));

    offer(b,"waiting");
    session.act("ask");
    session.act("ring");
    CHECK(state("waiting") && sent.isEmpty());
    CHECK(take(b,"poll",2500) && state("waiting"));
    reply(b,"request");
    CHECK(state("request"));
    CHECK(take(b,"poll",2500) && state("request"));
    session.act("ask");
    session.act("decline");
    reply(a,"request");
    reply(b,"review");
    CHECK(sent.isEmpty() && state("request",true));
    reply(b,"request");
    CHECK(take(b,"ask") && state("request",true));
    session.act("ask");
    reply(b,"request");
    CHECK(sent.isEmpty() && state("request",true));
    reply(b,"review");
    session.act("ask");
    session.act("decline");
    CHECK(state("review") && sent.isEmpty());
    session.reset();
    CHECK(state("closed") && sent.isEmpty());

    offer(c,"waiting");
    CHECK(take(c,"poll",2500));
    reply(c,"request");
    session.act("decline");
    CHECK(take(c,"decline") && state("request",true));
    reply(c,"closed");
    CHECK(state("closed") && sent.isEmpty());

    offer(d,"prepared");
    CHECK(take(d,"poll",2500));
    session.act("ring");
    reply(d,"closed");
    CHECK(state("closed") && sent.isEmpty());

    // A lost poll must release the grant, discard any queued press and
    // never re-arm on a late response. Service loss sends nothing.
    offer(e,"prepared");
    CHECK(take(e,"poll",2500));
    session.act("ring");
    CHECK(take(e,"leave",6500));
    reply(e,"prepared");
    CHECK(state("closed") && sent.isEmpty());
    offer(f,"prepared");
    session.act("ring");
    CHECK(take(f,"ring"));
    session.reset();
    reply(f,"asking");
    CHECK(state("closed") && sent.isEmpty());
    // Leaving during a background poll cancels the press immediately.
    const QString g(32,'1');
    offer(g,"prepared");
    CHECK(take(g,"poll",2500));
    session.act("ring");
    session.leave();
    CHECK(take(g,"leave") && state("closed"));
    reply(g,"prepared");
    CHECK(state("closed") && sent.isEmpty());

    // A synchronous write failure in the native adapter resets the session
    // inside command(). No pending action or timer may be restored on return.
    QObject::connect(&session,&VisitDisplaySession::command,[&](const QJsonObject &) { session.reset(); });
    const QString h(32,'2');
    offer(h,"prepared");
    session.act("ring");
    CHECK(take(h,"ring") && state("closed"));
    return 0;
}
