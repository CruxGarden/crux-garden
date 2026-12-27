#pragma once

#include <QDir>
#include <QElapsedTimer>
#include <QFile>
#include <QMap>
#include <QPointer>
#include <QQmlApplicationEngine>
#include <QQuickWindow>
#include <QSet>
#include <QTemporaryDir>
#include <QThread>
#include "../navigation/GardenNavigation.h"

// Device Home, inside the disposable reader check. End the child while it
// is copying, then again on the Stop screen. Neither loss is a user action.
template<class Wait, class Key>
static bool checkImportRecovery(QQmlApplicationEngine &engine, QQuickWindow *window,
                                GardenNavigation &nav, FileSession &files,
                                const QTemporaryDir &profile, Wait wait, Key key) {
    QTemporaryDir source;
    if (!source.isValid()) return false;
    const auto root=source.filePath("originals");
    const auto detached=source.filePath("away");
    if (!QDir().mkdir(root)) return false;
    constexpr int count=80;
    const auto name=[](int index){return QString("recovery-%1.txt").arg(index,3,10,QChar('0'));};
    const auto write=[&](int index,const QByteArray &bytes) {
        QFile file(QDir(root).filePath(name(index)));
        return file.open(QIODevice::WriteOnly) && file.write(bytes)==bytes.size() && file.flush();
    };
    for (int i=0;i<count;++i) if (!write(i,"first")) return false;
    auto view=engine.newQObject(window);
    const auto controller=[&]{
        auto *pane=window->findChild<QObject *>("homeFiles");
        return pane ? pane->findChild<QObject *>("fileManager") : nullptr;
    };
    QPointer<QObject> manager=controller();
    if (!manager) return false;
    auto ui=engine.newQObject(manager);
    const auto job=[&]{return ui.property("job");};
    const auto focused=[&](const char *button) {
        auto *item=window->activeFocusItem();
        return item && item->isVisible() && item->objectName()==QString::fromLatin1(button);
    };
    const auto reviewing=[&]{
        return ui.property("dialogReady").toBool() && !ui.property("busy").toBool() &&
               !ui.property("importing").toBool() && job().property("count").toInt()==count &&
               focused("confirmMigration");
    };
    ui.property("reviewSource").callWithInstance(ui,{QUrl::fromLocalFile(root).toString(),"drive-export"});
    if (!wait(reviewing) || job().property("started").toBool()) return false;
    // The ordinary navigation wait fails on any disconnection. Only here
    // is service loss expected. Drive the actual Back and Retry shortcuts.
    const auto duringLoss=[&](auto ready) {
        QElapsedTimer timer;
        timer.start();
        while (timer.elapsed()<10000) {
            QCoreApplication::processEvents();
            view.property("tick").callWithInstance(view,{1.0/30});
            if (ready()) return true;
            QThread::msleep(5);
        }
        return false;
    };
    const auto retry=[&] {
        if (!duringLoss([&]{return !nav.error().isEmpty() && ui.property("offline").toBool() &&
                                   !ui.property("dialogVisible").toBool();})) {
            qWarning()<<"Disconnected review blocked Back";
            return false;
        }
        if (!job().isNull() || !ui.property("notice").toString().contains("Retry")) return false;
        key(Qt::Key_Back);
        if (!duringLoss([&]{return !view.property("filesOpen").toBool() && view.property("headerEnabled").toBool();})) {
            qWarning()<<"Remote Back failed to leave disconnected Files";
            return false;
        }
        key(Qt::Key_Return);
        if (!wait([&]{
            QCoreApplication::sendPostedEvents(nullptr,QEvent::DeferredDelete);
            return !manager && nav.page().value("status")=="ready";
        })) return false;
        view.property("openFiles").callWithInstance(view,{""});
        manager=controller();
        if (!manager) return false;
        ui=engine.newQObject(manager);
        return wait(reviewing) && job().property("started").toBool() && job().property("sourceHint").isUndefined();
    };
    {
        QObject observer;
        bool attempted=false,stopped=false;
        QObject::connect(&files,&FileSession::progress,&observer,[&](int done,int total){
            if (!attempted && done>=8 && total>=count && done<total) {
                attempted=true;
                stopped=files.interruptTestService(profile);
            }
        },Qt::QueuedConnection);
        key(Qt::Key_Return);
        if (!duringLoss([&]{return attempted;}) || !stopped || !QDir().rename(root,detached)) return false;
    }
    if (!retry()) { qWarning()<<"Cannot recover interrupted copy"; return false; }
    const auto verified=[&]{return job().property("verified").toInt();};
    const auto before=verified();
    if (before<1 || before>=count-1) return false;
    const auto copies=[&]{
        QMap<QString,QString> ids;
        QSet<QString> seen;
        for (const auto &item : ui.property("rows").toVariant().toList()) {
            const auto row=item.toMap();
            const auto title=row["title"].toString(),id=row["id"].toString();
            if (!title.startsWith("recovery-")) continue;
            if (id.isEmpty() || ids.contains(title) || seen.contains(id)) return QMap<QString,QString>{};
            ids.insert(title,id);
            seen.insert(id);
        }
        return ids;
    };
    const auto initial=copies();
    if (initial.size()<before || initial.size()>before+1) return false;
    key(Qt::Key_Back);
    if (!wait([&]{return focused("returnToResume");})) return false;
    key(Qt::Key_Back);
    if (!wait(reviewing) || verified()!=before) return false;
    key(Qt::Key_Back);
    if (!wait([&]{return focused("returnToResume");}) || !files.interruptTestService(profile) ||
        !retry() || verified()!=before || copies()!=initial) {
        qWarning()<<"Cannot recover from service loss while deciding whether to stop";
        return false;
    }
    key(Qt::Key_Return);
    if (!wait([&]{return reviewing() && !ui.property("notice").toString().isEmpty();}) ||
        verified()<before || verified()>initial.size() || copies()!=initial ||
        !QDir().rename(detached,root) || !write(count-1,"other")) return false;
    key(Qt::Key_Return);
    if (!wait([&]{return reviewing() && verified()==count-1;}) ||
        job().property("sourceHint").toString()!=name(count-1) || !write(count-1,"first")) return false;
    key(Qt::Key_Return);
    if (!wait([&]{return job().isNull() && !ui.property("importing").toBool() &&
                         !ui.property("busy").toBool() && !ui.property("dialogVisible").toBool();})) return false;
    const auto finalIds=copies();
    if (finalIds.size()!=count) return false;
    for (int i=0;i<count;++i) if (!finalIds.contains(name(i))) return false;
    for (auto it=initial.cbegin();it!=initial.cend();++it)
        if (finalIds.value(it.key())!=it.value()) return false;
    ui.property("showTransfer").callWithInstance(ui,{0});
    if (!wait([&]{return ui.property("dialogReady").toBool();})) return false;
    const auto receipt=ui.property("activity").property("receipt");
    return receipt.property("verified").toInt()==count && receipt.property("remaining").toInt()==0 &&
           receipt.property("verifiedBytes").toInt()==count*5 && !receipt.property("stopped").toBool();
}
