#pragma once
// Compiled only for an explicitly pinned, isolated trial. Exercise the real
// display clock and service. Image capture is outside the measured intervals.
#include "../garden-view/FileSession.h"
#include "../garden-view/GraphWarmup.h"
#include <QPointer>
#include <QSignalBlocker>
#include <algorithm>
#include <cmath>
#include <QElapsedTimer>
#include <QEventLoop>
#include "AtlasFrames.h"
#include <QKeyEvent>
#include <QQuickItem>
#include <QQuickWindow>
#include <QQmlApplicationEngine>
#include <QQmlContext>
#include <QTimer>
#include "AtlasNotes.h"

// Measure the complete field edit to first visible result swap, including
// the QML debounce, owner round trip, ListView and frame scheduling.
inline int checkAtlasSearchFrames(QQuickWindow *window, QJSValue map, int copies, void (*spin)(int)) {
    auto *field=window->findChild<QQuickItem *>("mapSearch");
    auto *rail=window->findChild<QQuickItem *>("mapNeighbors");
    if (!field || !rail) return 117;
    field->forceActiveFocus(Qt::TabFocusReason);
    spin(400);
    AtlasFrames frames(window);
    qInfo()<<"Search start active"<<window->isActive()<<"exposed"<<window->isExposed();
    // Observe a real delegate on the GUI thread. Wait for the next
    // scene synchronization and swap, not a frame already in flight.
    const bool compound=QCoreApplication::arguments().contains("--atlas-compound-frames");
    const auto sample=[&](QString term,int expected, bool firstPage=false) {
        if (compound) term+=" type:file";
        const auto reason=term.startsWith("year:")?"Modified":(compound || term.contains(" type:"))?"Title + type":term.startsWith("type:")?"Type":"Title";
        double model=-1;
        const auto ms=frames.timeToSwap([&]{field->setProperty("text",term);},[&](double elapsed) {
            const auto hits=map.property("hits");
            if (hits.property("query").toString()!=term ||
                map.property("matchReason").toString()!=reason) return false;
            if (firstPage) {
                if (!hits.property("counting").toBool() || hits.property("items").property("length").toInt()!=24 ||
                    !hits.property("total").isUndefined()) return false;
            } else if (hits.property("total").toInt()!=expected) return false;
            if (model<0) model=elapsed;
            auto *row=rail->property("currentItem").value<QQuickItem *>();
            if (!row || !row->isVisible() || rail->opacity()<=0 ||
                row->property("text").toString()!=hits.property("items").property(0).property("title").toString()) return false;
            const auto y=row->mapToItem(rail,QPointF()).y();
            return y>=0 && y<rail->height();
        });
        qInfo()<<"Atlas search"<<term<<"model ms"<<model<<"swap ms"<<ms;
        return ms;
    };
    if (QCoreApplication::arguments().contains("--atlas-date-frames")) {
        QElapsedTimer edit;
        edit.start();
        const auto first=sample("year:2026",14+101022*copies,true);
        if (!first) return 126;
        const auto elapsed=edit.nsecsElapsed()/1.e6;
        const auto rest=frames.timeToSwap([]{},[&](double) {
            const auto hits=map.property("hits");
            return hits.property("query").toString()=="year:2026" &&
                !hits.property("counting").toBool() && hits.property("total").toInt()==14+101022*copies;
        });
        if (!rest || !field->hasActiveFocus()) return 127;
        qInfo()<<"Modified first page ms"<<first<<"exact swap ms"<<elapsed+rest;
        const auto empty=frames.timeToSwap([&]{field->setProperty("text","year:1986");},[&](double) {
            const auto hits=map.property("hits");
            return hits.property("query").toString()=="year:1986" && hits.property("progress").isUndefined() &&
                hits.property("total").isNumber() && hits.property("total").toInt()==0 &&
                hits.property("items").property("length").toInt()==0 &&
                map.property("matchReason").toString()=="Modified";
        });
        if (!empty || !field->hasActiveFocus()) return 128;
        qInfo()<<"Modified confirmed empty ms"<<empty;
        qInfo()<<"Search end active"<<window->isActive()<<"exposed"<<window->isExposed();
        return frames.report("Modified search")?0:129;
    }
    if (QCoreApplication::arguments().contains("--atlas-sparse-frames")) {
        // A progress reply must not look like a confirmed empty result.
        // On a large trial, replace the pending query before it emits a row.
        if (copies>=10) {
            field->setProperty("text","txt type:h");
            QElapsedTimer wait;
            wait.start();
            while (!map.property("hits").property("progress").isObject() && wait.elapsed()<3000) spin(2);
            const auto pending=map.property("hits");
            if (!pending.property("progress").isObject() ||
                pending.property("items").property("length").toInt()!=0) return 119;
        }
        if (!sample("After rain type:pdf",1)) return 120;
        spin(200);
        const auto result=map.property("hits");
        if (result.property("items").property(0).property("title").toString()!="After rain 9.pdf" ||
            !field->hasActiveFocus()) return 121;
        for (const auto &term:{QStringLiteral("After rain type:zip"),QStringLiteral("First light type:csv"),
                              QStringLiteral("txt type:csv"),QStringLiteral("txt type:x"),
                              QStringLiteral("UnseenXYZ type:csv"),QStringLiteral("First glacier type:csv"),
                              QStringLiteral("year:2000"),
                              QStringLiteral("year:2020")}) {
            const auto empty=frames.timeToSwap([&]{field->setProperty("text",term);},[&](double) {
                const auto hits=map.property("hits");
                return hits.property("query").toString()==term && hits.property("progress").isUndefined() &&
                    hits.property("total").isNumber() && hits.property("total").toInt()==0 &&
                    hits.property("items").property("length").toInt()==0 &&
                    map.property("matchReason").toString()==(term.startsWith("year:")?"Modified":"Title + type");
            });
            if (!empty) return 122;
            qInfo()<<"Atlas confirmed empty"<<term<<"swap ms"<<empty;
            spin(100);
        }
        for (const auto &term:{QStringLiteral("year:1999"),QStringLiteral("year:2008"),QStringLiteral("year:2014")}) {
            const int total=term=="year:1999"?33:term=="year:2008"?1210:900*copies;
            if (!sample(term,total,true)) return 130;
            const auto rest=frames.timeToSwap([]{},[&](double) {
                const auto hits=map.property("hits");
                return hits.property("query").toString()==term && !hits.property("counting").toBool() &&
                    hits.property("total").toInt()==total;
            });
            if (!rest || !field->hasActiveFocus()) return 131;
            qInfo()<<"Modified sparse"<<term<<"additional count ms"<<rest;
        }
        // A populated extension must still match the literal suffix and
        // finish its count without losing the first page or field focus.
        {
            QElapsedTimer clock;
            clock.start();
            const int total=4500*copies-1;
            const auto page=sample("After rain type:txt",total,true);
            if (!page) return 241;
            const auto elapsed=clock.nsecsElapsed()/1.e6;
            const auto rest=frames.timeToSwap([]{},[&](double) {
                const auto hits=map.property("hits");
                return hits.property("query").toString()=="After rain type:txt" &&
                    !hits.property("counting").toBool() && hits.property("total").toInt()==total &&
                    hits.property("items").property("length").toInt()==24;
            });
            if (!rest || !field->hasActiveFocus()) return 242;
            qInfo()<<"Initial extension page ms"<<page<<"exact swap ms"<<elapsed+rest;
        }
        QElapsedTimer started;
        started.start();
        const auto first=sample("Last light type:c",33,true);
        if (!first) return 123;
        const auto elapsed=started.nsecsElapsed()/1.e6;
        const auto rest=frames.timeToSwap([]{},[&](double) {
            const auto hits=map.property("hits");
            return hits.property("query").toString()=="Last light type:c" &&
                !hits.property("counting").toBool() && hits.property("total").toInt()==33;
        });
        if (!rest || !field->hasActiveFocus()) return 124;
        qInfo()<<"Late suffix first page ms"<<first<<"exact swap ms"<<elapsed+rest;
        qInfo()<<"Search end active"<<window->isActive()<<"exposed"<<window->isExposed();
        return frames.report("Sparse search")?0:125;
    }
    // An empty result cannot measure time to a useful row. Both filters
    // have deterministic, nonempty results at every supported scale.
    const bool filters=QCoreApplication::arguments().contains("--atlas-filter-frames");
    QVector<double> wide,one;
    for (int i=0;i<20;++i) {
        if (!filters && i==0) {
            // On first use a slow exact total can obscure a responsive
            // first page. Measure both swaps for the same edit.
            QElapsedTimer edit;
            edit.start();
            const auto query=compound ? QStringLiteral("First light type:file") : QStringLiteral("First light");
            const auto first=sample("First light",9000*copies,true);
            if (!first) return 231;
            const auto elapsed=edit.nsecsElapsed()/1.e6;
            const auto remaining=frames.timeToSwap([]{},[&](double) {
                const auto hits=map.property("hits");
                return hits.property("query").toString()==query &&
                    !hits.property("counting").toBool() && hits.property("total").toInt()==9000*copies;
            });
            if (!remaining) return 231;
            wide.append(elapsed+remaining);
            qInfo()<<(compound?"Initial compound page ms":"Initial title page ms")
                   <<first<<"exact swap ms"<<wide.last();
        } else {
            wide.append(filters ? sample("type:file",100000*copies) : sample("First light",9000*copies));
        }
        if (!wide.last()) return 231;
        spin(200);
        one.append(filters ? sample("type:csv",25000*copies) : sample("Specimen 9999",1));
        if (!one.last()) return 232;
        spin(200);
    }
    qInfo()<<"Search end active"<<window->isActive()<<"exposed"<<window->isExposed();
    if (!frames.report("During searches")) return 233;
    for (auto *times:{&wide,&one}) {
        std::sort(times->begin(),times->end());
        const auto name=filters ? (times==&wide?"All files":"CSV") : (times==&wide?"Broad":"Single");
        qInfo()<<name<<"median ms"<<(times->at(9)+times->at(10))/2
            <<"p95"<<times->at(18)<<"max"<<times->last()<<"over 100 ms"
            <<std::count_if(times->begin(),times->end(),[](double ms){return ms>100;});
    }
    // Keep the existing measurements above inclusive of exact totals.
    // A different broad term must paint an actionable first page earlier.
    if (!filters) {
        const auto ms=sample("First lig",9000*copies,true);
        if (!ms || !map.property("available").toBool()) return 234;
        rail->forceActiveFocus(Qt::TabFocusReason);
        rail->setProperty("currentIndex",15);
        QElapsedTimer countTimer;
        countTimer.start();
        const bool during=map.property("hits").property("counting").toBool();
        for (auto type : {QEvent::KeyPress,QEvent::KeyRelease}) {
            QKeyEvent down(type,Qt::Key_Down,Qt::NoModifier);
            QCoreApplication::sendEvent(window,&down);
        }
        if (!during || rail->property("currentIndex").toInt()!=16) return 235;
        const double keyMs=countTimer.nsecsElapsed()/1.e6;
        spin(12);
        QPointer<QQuickItem> row=rail->property("currentItem").value<QQuickItem *>();
        if (!row) return 235;
        const auto y=row->mapToItem(rail,QPointF()).y();
        QElapsedTimer wait;
        wait.start();
        while (map.property("hits").property("counting").toBool() && wait.elapsed()<5000) spin(4);
        if (map.property("hits").property("total").toInt()!=9000*copies ||
            !row || !rail->hasActiveFocus() || rail->property("currentIndex").toInt()!=16 ||
            row!=rail->property("currentItem").value<QQuickItem *>() ||
            std::abs(row->mapToItem(rail,QPointF()).y()-y)>1) return 236;
        qInfo()<<"First page swap ms"<<ms<<"Down handled ms"<<keyMs
               <<"retained row and focus through exact count, additional ms"<<countTimer.elapsed();

        // Navigate immediately, before the rail asks for an exact count.
        auto *range=window->findChild<QQuickItem *>("atlasPageRange");
        if (!range || !sample("First li",9000*copies,true)) return 237;
        const auto firstId=map.property("hits").property("items").property(0).property("id").toString();
        auto turn=[&](int direction,int start,const QString &label) {
            if (!map.property("hits").property("counting").toBool()) return false;
            QElapsedTimer elapsed;
            elapsed.start();
            map.property("turnPage").callWithInstance(map,{direction});
            while (map.property("loading").toBool() && elapsed.elapsed()<5000) spin(2);
            const auto hits=map.property("hits");
            qInfo()<<"Pending page"<<start<<"model ms"<<elapsed.nsecsElapsed()/1.e6;
            return hits.property("start").toInt()==start && hits.property("counting").toBool() &&
                hits.property("items").property("length").toInt()==24 &&
                range->property("text").toString()==label;
        };
        if (firstId.isEmpty() || !turn(1,24,"25–48") ||
            map.property("hits").property("items").property(0).property("id").toString()==firstId ||
            !turn(1,48,"49–72") || !turn(-1,24,"25–48") || !turn(-1,0,"1–24") ||
            map.property("hits").property("items").property(0).property("id").toString()!=firstId)
            return 238;
        if (!sample("Specimen 9999",1)) return 239;
        spin(200);
        const auto latest=map.property("hits");
        const auto replacement=compound?"Specimen 9999 type:file":"Specimen 9999";
        if (latest.property("query").toString()!=replacement || latest.property("total").toInt()!=1 ||
            latest.property("counting").toBool()) return 240;
        qInfo()<<"Paging during count and replacing the pending search passed";
    }
    return 0;
}

inline int checkAtlasImport(QQmlApplicationEngine &engine, QQuickWindow *window) {
    auto spin=[](int ms) {
        QEventLoop loop;
        QTimer::singleShot(ms,&loop,&QEventLoop::quit);
        loop.exec();
    };
    const auto key=[&](int code) {
        for (auto type : {QEvent::KeyPress,QEvent::KeyRelease}) {
            QKeyEvent event(type,code,Qt::NoModifier);
            QCoreApplication::sendEvent(window,&event);
        }
    };
    window->show();
    window->raise();
    window->requestActivate();
    spin(1800);
    auto view=engine.newQObject(window);
    if (QCoreApplication::arguments().contains("--atlas-folder-cold")) {
        auto until=[&](auto ready) {
            QElapsedTimer timeout;
            timeout.start();
            while (!ready() && timeout.elapsed()<10000) spin(20);
            return ready();
        };
        const auto args=QCoreApplication::arguments();
        const bool replace=args.contains("--atlas-profile-change");
        const bool interrupt=args.contains("--atlas-interrupted-edit");
        const bool stop=args.contains("--atlas-owner-exit");
        auto *session=engine.rootContext()->contextProperty("fileSession").value<QObject *>();
        auto *navigation=engine.rootContext()->contextProperty("gardenNav").value<QObject *>();
        auto *runtime=qobject_cast<FileSession *>(session);
        if (!runtime || !navigation) return 212;
        if (replace || interrupt) {
            QFile marker(QString::fromUtf8(HOME_GARDEN_TRIAL)+"/.scale-atlas");
            if (!stop || !args.contains("--ai-off") || !marker.open(QIODevice::ReadOnly) ||
                marker.read(32)!="Expeditions 100K\n") return 212;
        }
        bool checkReplacement=replace;
        const auto retry=[&](QObject *atlas,QObject *manager) {
            QPointer<QObject> previousAtlas(atlas),previousFiles(manager);
            if (checkReplacement) {
                checkReplacement=false;
                // The harness substitutes only closed scratch databases, leaving
                // the Qt lock in place. No path override in the app.
                qInfo()<<"Ready for replacement profile";
                if (!until([]{return QFile::exists("replacement-ready");})) return 229;
                bool issued=false;
                const auto watch=QObject::connect(runtime,&FileSession::browserChanged,[&]{
                    if (runtime->browserAvailable()) issued=true;
                });
                key(Qt::Key_Return);
                const bool refused=until([&]{return !previousAtlas && !previousFiles &&
                    !navigation->property("busy").toBool() && !navigation->property("error").toString().isEmpty();});
                QObject::disconnect(watch);
                if (!refused || issued || runtime->draftCount() || runtime->browserAvailable() || navigation->property("canBack").toBool() ||
                    navigation->property("canForward").toBool() || navigation->property("count").toInt() ||
                    !navigation->property("page").toMap().isEmpty() || !navigation->property("destinations").toMap().isEmpty() ||
                    !navigation->property("route").toString().isEmpty()) return 230;
                view.property("openMap").callWithInstance(view);
                view.property("openFiles").callWithInstance(view,{QString()});
                if (view.property("mapOpen").toBool() || view.property("filesOpen").toBool()) return 231;
                qInfo()<<"Changed profile refused without sharing labels, history, previews or browser access";
                if (!until([]{return QFile::exists("original-ready");})) return 232;
            }
            key(Qt::Key_Return);
            if (!until([&]{return navigation->property("error").toString().isEmpty() &&
                    !navigation->property("busy").toBool() && view.property("headerEnabled").toBool();})) return 216;
            if (previousAtlas || previousFiles || navigation->property("canBack").toBool() ||
                navigation->property("canForward").toBool() || !runtime->browserAvailable()) return 217;
            return 0;
        };
        for (const auto &arg:args) {
            if (arg.startsWith("--atlas-note=")) {
                if (!replace || !until([&]{return !navigation->property("busy").toBool();})) return 151;
                return checkAtlasNotes(engine,window,*runtime,arg.section('=',1),until,retry);
            }
        }
        if (replace) {
            // Create real history. A blank session after failure must not
            // retain the old Library shelf or a route to it.
            auto nav=engine.newQObject(navigation);
            if (!until([&]{return !navigation->property("busy").toBool();})) return 225;
            nav.property("header").callWithInstance(nav,{1});
            if (!until([&]{return navigation->property("canBack").toBool() &&
                view.property("headerEnabled").toBool() && navigation->property("count").toInt()>0;})) return 225;
        }
        if (!until([&]{
                if (!view.property("mapOpen").toBool()) view.property("openMap").callWithInstance(view);
                return view.property("mapOpen").toBool();
            })) return 203;
        auto *atlas=window->findChild<QObject *>("homeMap");
        if (!atlas || !until([&]{return atlas->property("available").toBool();})) return 204;
        auto *query=atlas->findChild<QQuickItem *>("mapSearch");
        auto map=engine.newQObject(atlas);
        map.property("switchView").callWithInstance(map,{0});
        if (!query) return 205;
        query->setProperty("text","Specimen 9999");
        if (!until([&]{return map.property("detail").property("title").toString()=="Specimen 9999.txt";})) return 206;
        const auto target=map.property("detail").property("id").toString();
        auto *button=atlas->findChild<QQuickItem *>("showInFolder");
        if (!button || !button->isEnabled() || !QMetaObject::invokeMethod(button,"click")) return 207;
        auto *files=window->findChild<QObject *>("homeFiles");
        auto *manager=files ? files->findChild<QObject *>("fileManager") : nullptr;
        auto *shelf=files ? files->findChild<QQuickItem *>("filesShelf") : nullptr;
        if (!manager || !shelf) return 208;
        auto owner=engine.newQObject(manager);
        const auto focused=[&]{
            const int slot=shelf->property("currentIndex").toInt();
            return !owner.property("busy").toBool() && slot>=0 && shelf->hasActiveFocus() &&
                   owner.property("page").property("ids").property(slot).toString()==target;
        };
        if (!until(focused)) return 209;
        key(Qt::Key_Back);
        if (!until([&]{return view.property("mapOpen").toBool() && !view.property("filesOpen").toBool() &&
                map.property("detail").property("id").toString()==target;})) return 210;
        qInfo()<<"Atlas first reveal before opening Files and Back passed";
        // Deliver the real failure signal on a second visit. The shell must
        // offer recovery without reopening a blank or stale Atlas overlay.
        if (!button->isEnabled() || !QMetaObject::invokeMethod(button,"click") || !until(focused)) return 211;
        const QString renamed="Specimen 9999 revised.txt";
        if (interrupt) {
            // Lose the acknowledgement after the child has committed. QML
            // still has a pending rename when the real process exits.
            const QSignalBlocker drop(runtime);
            const int index=owner.property("items").property(shelf->property("currentIndex").toInt()).toInt();
            if (owner.property("rows").property(index).property("id").toString()!=target) return 226;
            auto change=engine.newObject();
            change.setProperty("title",renamed);
            owner.property("apply").callWithInstance(owner,{"rename",index,change,index});
            if (!owner.property("busy").toBool() || !runtime->trialCommandPending() ||
                !until([&]{return !runtime->trialCommandPending();})) return 227;
        }
        if (stop) {
            if (!runtime->stopTrialOwner()) return 215;
        } else if (!QMetaObject::invokeMethod(session,"failed")) return 212;
        if (!owner.property("offline").toBool() || navigation->property("error").toString().isEmpty()) return 212;
        if (interrupt && !owner.property("notice").toString().contains("before confirming")) return 228;
        key(Qt::Key_Back);
        spin(500);
        if (view.property("mapOpen").toBool() || view.property("filesOpen").toBool() ||
            !view.property("headerEnabled").toBool()) return 213;
        view.property("openMap").callWithInstance(view);
        if (view.property("mapOpen").toBool()) return 214;
        qInfo()<<"Folder visit owner failure returned to Home with Retry";
        if (!stop) return 0;
        // Retry must dispose both stale views and obtain the new revision.
        const auto oldRevision=owner.property("revision").toString();
        if (int status=retry(atlas,manager)) return status;
        view.property("openMap").callWithInstance(view);
        atlas=window->findChild<QObject *>("homeMap");
        if (!atlas || !until([&]{return atlas->property("available").toBool();})) return 218;
        map=engine.newQObject(atlas);
        query=atlas->findChild<QQuickItem *>("mapSearch");
        if (!query || !query->property("text").toString().isEmpty()) return 219;
        map.property("switchView").callWithInstance(map,{0});
        query->setProperty("text","Specimen 9999");
        if (!until([&]{return map.property("detail").property("id").toString()==target;})) return 220;
        if (interrupt && map.property("detail").property("title").toString()!=renamed) return 233;
        button=atlas->findChild<QQuickItem *>("showInFolder");
        if (!button || !button->isEnabled() || !QMetaObject::invokeMethod(button,"click")) return 221;
        files=window->findChild<QObject *>("homeFiles");
        manager=files ? files->findChild<QObject *>("fileManager") : nullptr;
        shelf=files ? files->findChild<QQuickItem *>("filesShelf") : nullptr;
        if (!manager || !shelf) return 222;
        owner=engine.newQObject(manager);
        if (!until(focused) || owner.property("offline").toBool() || owner.property("revision").toString()==oldRevision ||
            owner.property("gyroAccess").toString()!="off") return 223;
        key(Qt::Key_Back);
        if (!until([&]{return view.property("mapOpen").toBool() && !view.property("filesOpen").toBool() &&
                map.property("detail").property("id").toString()==target;})) return 224;
        if (interrupt) {
            if (runtime->trialRenames()!=1) return 234;
            qInfo()<<"Recovered committed rename after lost acknowledgement without replay";
        }
        qInfo()<<"Retry reopened the owner with fresh Atlas, Files and AI Off";
        return 0;
    }
    int copies=1;
    for (const auto &arg : QCoreApplication::arguments()) {
        if (!arg.startsWith("--atlas-files=")) continue;
        const int files=arg.section('=',1).toInt();
        if (files<100000 || files%100000 || files>10000000) return 112;
        copies=files/100000;
    }
    const bool filesCompound=QCoreApplication::arguments().contains("--files-compound-frames");
    const bool filesDates=QCoreApplication::arguments().contains("--files-date-frames");
    if (filesDates || filesCompound || QCoreApplication::arguments().contains("--files-history")) {
        auto until=[&](auto ready) {
            QElapsedTimer timeout;
            timeout.start();
            while (!ready() && timeout.elapsed()<10000) spin(20);
            return ready();
        };
        view.property("openFiles").callWithInstance(view,{QString()});
        QObject *manager=nullptr;
        if (!until([&] {
            for (auto *candidate:window->findChildren<QObject *>("fileManager")) {
                if (!candidate->property("page").isNull() && candidate->property("page").isValid()) {
                    manager=candidate;
                    return true;
                }
            }
            return false;
        })) return 181;
        auto files=engine.newQObject(manager);
        auto *field=manager->findChild<QObject *>("filesSearch");
        auto *shelf=manager->findChild<QQuickItem *>("filesShelf");
        if (!field || !shelf) return 182;
        auto current=[&] {return files.property("host").property("currentId").toString();};
        auto ready=[&] {return !files.property("busy").toBool() && files.property("scan").isNull();};
        if (filesDates || filesCompound) {
            // Compare the native warmup to the interactive JS solver outside
            // frame timing. Use non-contiguous identities and cross-links.
            QFile script(":/Map.js");
            if (!script.open(QIODevice::ReadOnly)) return 195;
            auto check=engine.evaluate("(function(native){"+QString::fromUtf8(script.readAll())+R"JS(
                const ids=Array.from({length:42},(_,i)=>3*i)
                const links=ids.slice(1).map((to,i)=>({from:ids[Math.floor(i/3)],to}))
                links.push({from:3,to:9,link:true})
                for(const dim of [2,3]) for(const steps of [55,72,120]){
                    const js=simulation(ids,links,dim), fast=simulation(ids,links,dim)
                    if (!native.settle(fast,steps)) return false
                    settle(js,steps)
                    for(const id of ids) for(const k of ['x','y','z','vx','vy','vz'])
                        if (!(Math.abs(js.points[id][k]-fast.points[id][k])<1e-6)) return false
                    if (Math.abs(js.alpha-fast.alpha)>1e-12) return false
                }
                return true
            }) )JS");
            auto *warmup=window->findChild<GraphWarmup *>();
            if (!check.isCallable() || !warmup) {
                qWarning()<<"Warmup check unavailable"<<check.toString()<<warmup;
                return 195;
            }
            const auto same=check.call({engine.newQObject(warmup)});
            if (!same.isBool() || !same.toBool()) {
                qWarning()<<"Graph warmup differs from JS"<<same.toString();
                return 195;
            }
            // Start from Files, without warming the calendar in Atlas.
            // Replace an in-flight search and verify the final count never
            // replaces the delegates or moves the user's selected row.
            auto *search=qobject_cast<QQuickItem *>(field);
            if (!search || !until(ready)) return 181;
            spin(400);
            search->forceActiveFocus(Qt::TabFocusReason);
            AtlasFrames frames(window);
            auto *runtime=qobject_cast<FileSession *>(engine.rootContext()->contextProperty("fileSession").value<QObject *>());
            if (!runtime) return 190;
            bool started=false;
            QObject observer;
            QObject::connect(runtime,&FileSession::shelfCounted,&observer,[&](const QVariantMap &){started=true;});
            // Measure through the presentation boundary. The final response
            // includes the IPC and decoding time of any progress requests.
            QElapsedTimer elapsed;
            double sent=-1,received=-1,model=-1;
            QObject::connect(runtime,&FileSession::shelfSent,&observer,[&]{
                if (sent<0) sent=elapsed.nsecsElapsed()/1.e6;
            });
            QObject::connect(runtime,&FileSession::shelfReceived,&observer,[&]{
                received=elapsed.nsecsElapsed()/1.e6;
            });
            const auto edit=[&](QString query,auto ready) {
                sent=received=model=-1;
                const auto swapped=frames.timeToSwap([&]{
                    elapsed.start();
                    field->setProperty("text",query);
                },[&](double ms){
                    if (!ready()) return false;
                    model=ms;
                    return true;
                });
                qInfo()<<"Files shelf"<<query<<"sent ms"<<sent<<"received ms"<<received
                       <<"model ms"<<model<<"swap ms"<<swapped;
                return sent>=0 && received>=sent && model>=received && swapped>=model ? swapped : 0.;
            };
            const auto showing=[&](QString previous,int amount) {
                const auto ids=files.property("page").property("ids");
                const auto id=ids.property(0).toString();
                auto *tile=shelf->property("currentItem").value<QQuickItem *>();
                return ready() && ids.property("length").toInt()==amount && !id.isEmpty() &&
                    id!=previous && tile && tile->isVisible() && shelf->opacity()>0 &&
                    engine.newQObject(tile).property("item").property("id").toString()==id;
            };
            const auto pending=[&] {
                return files.property("counting").toBool() &&
                    files.property("countingFilter").toString()==files.property("filterKey").toString();
            };
            if (filesCompound) {
                QString top;
                const int expected=9000*copies;
                for (int pass=0;pass<2;++pass) {
                    const auto previous=files.property("page").property("ids").property(0).toString();
                    QElapsedTimer clock;
                    clock.start();
                    const auto broad=edit("First light type:file",[&] {
                        return showing(previous,96) && (pending() || files.property("pageTotal").toInt()==expected);
                    });
                    if (!broad || !search->hasActiveFocus()) return 196;
                    const auto id=files.property("page").property("ids").property(0).toString();
                    if (pass && top!=id) return 196;
                    top=id;
                    shelf->setProperty("currentIndex",2);
                    QPointer<QQuickItem> selected=shelf->property("currentItem").value<QQuickItem *>();
                    if (files.property("counting").toBool() && !frames.timeToSwap([]{},[&](double) {
                        return !files.property("counting").toBool();
                    })) return 197;
                    qInfo()<<"Files compound initial ms"<<broad<<"exact ms"<<clock.elapsed()<<"total"<<files.property("pageTotal").toInt();
                    if (!selected || selected!=shelf->property("currentItem").value<QQuickItem *>() ||
                        shelf->property("currentIndex").toInt()!=2 || !search->hasActiveFocus() ||
                        files.property("pageTotal").toInt()!=expected) return 197;
                    if (!edit("Specimen 9999 type:file",[&] {
                        return showing(top,1) && files.property("pageTotal").toInt()==1;
                    }) || !search->hasActiveFocus()) return 198;
                }
                // A different spelling forces a new count. Switch to one
                // match before it completes and reject late pager updates.
                started=false;
                const auto single=files.property("page").property("ids").property(0).toString();
                if (!edit("type:file First light",[&] {return pending() && showing(single,96);})) return 197;
                if (copies>=10 && !until([&]{return started;})) return 197;
                if (!edit("Specimen 9999 type:file",[&] {
                    return showing(top,1) && files.property("pageTotal").toInt()==1;
                })) return 198;
                spin(180);
                if (!search->hasActiveFocus() || !showing(top,1) ||
                    files.property("page").property("ids").property(0).toString()!=single ||
                    files.property("pageTotal").toInt()!=1) return 198;
                qInfo()<<"Cancelled the Files count and retained the single match";
                return frames.report("Files compound") ? 0 : 199;
            }
            const auto first=[&](QString query,QString previous) {
                return edit(query,[&] {return pending() && showing(previous,96);});
            };
            const auto initial=first("year:1993",{});
            const auto prior=files.property("page").property("ids").property(0).toString();
            if (!initial || !search->hasActiveFocus() || !until([&]{return started;})) return 191;
            QElapsedTimer clock;
            clock.start();
            const auto replacement=first("year:2002",prior);
            if (!replacement || !search->hasActiveFocus()) return 192;
            shelf->setProperty("currentIndex",2);
            QPointer<QQuickItem> selected=shelf->property("currentItem").value<QQuickItem *>();
            const auto settled=frames.timeToSwap([]{},[&](double) {
                return !files.property("counting").toBool() && files.property("pageTotal").toInt()>192;
            });
            qInfo()<<"Files date initial ms"<<initial<<"replacement ms"<<replacement
                   <<"exact ms"<<clock.elapsed()<<"total"<<files.property("pageTotal").toInt();
            if (!settled || !selected || !search->hasActiveFocus() ||
                selected!=shelf->property("currentItem").value<QQuickItem *>() ||
                shelf->property("currentIndex").toInt()!=2) return 193;
            const auto empty=edit("after:2002-05-03 before:2002-05-04",
                [&]{return ready() && files.property("pageTotal").toInt()==0 &&
                    files.property("page").property("ids").property("length").toInt()==0;});
            qInfo()<<"Files date confirmed empty ms"<<empty;
            return empty && search->hasActiveFocus() && frames.report("Files date") ? 0 : 194;
        }
        const auto root=current();
        files.setProperty("sortByName",true);
        field->setProperty("text","type:csv");
        if (!until([&] {return ready() && files.property("page").property("total").toInt()>=25000;})) return 183;
        const auto match=files.property("page").property("ids").property(0).toString();
        files.property("goTo").callWithInstance(files,{match});
        if (!until([&] {return ready() && current()==match;})) return 184;
        auto previous=files.property("visits").property(files.property("location").toInt()-1);
        if (previous.property("query").toString()!="type:csv") return 185;
        // Simulate a stale address without deleting anything from the pinned fixture.
        previous.setProperty("id","a386f819-fbe6-413a-9c83-9a661b589294");
        files.property("stepPage").callWithInstance(files,{-1});
        const auto exposed=!field->property("text").toString().isEmpty();
        if (!until(ready)) return 186;
        qInfo()<<"Files stale history exposed before reply"<<exposed<<"unavailable"<<files.property("page").property("unavailable").toBool();
        if (exposed || current()!=root || files.property("sortByName").toBool() || !field->property("text").toString().isEmpty() ||
            !files.property("page").property("unavailable").toBool()) return 187;
        shelf->forceActiveFocus(Qt::TabFocusReason);
        key(Qt::Key_Forward);
        if (!until([&] {return ready() && current()==match;})) return 188;
        auto *filters=manager->findChild<QObject *>("filesFilters");
        if (!filters || !QMetaObject::invokeMethod(filters,"click") ||
            !until([&] {return filters->property("showing").toBool();})) return 189;
        key(Qt::Key_Back);
        if (!until([&] {return !filters->property("showing").toBool() && ready();}) || current()!=match) return 190;
        shelf->forceActiveFocus(Qt::TabFocusReason);
        key(Qt::Key_Back);
        if (!until([&] {return ready() && current()==root;})) return 191;
        qInfo()<<"Files history fallback, Forward, filters and Back passed";
        // A folder reveal is unfiltered even when its origin is a sorted,
        // paged Files search. Keep the query private until the return read.
        files.setProperty("sortByName",true);
        field->setProperty("text","type:csv");
        if (!until([&]{return ready() && files.property("page").property("total").toInt()>=25000;})) return 192;
        files.property("loadPage").callWithInstance(files,{root,96});
        if (!until([&]{return ready() && files.property("page").property("start").toInt()==96;})) return 193;
        auto grid=engine.newQObject(shelf);
        shelf->forceActiveFocus(Qt::TabFocusReason);
        shelf->setProperty("currentIndex",43);
        grid.property("positionViewAtIndex").callWithInstance(grid,{43,1});
        spin(350);
        auto rowY=[&]{
            auto *row=shelf->property("currentItem").value<QQuickItem *>();
            return row ? row->mapToItem(shelf,QPointF()).y() : -1000.;
        };
        const auto source=files.property("page").property("ids").property(43).toString();
        const auto before=rowY();
        key(Qt::Key_B);
        auto *atlas=window->findChild<QObject *>("homeMap");
        if (!atlas || !until([&]{return atlas->property("available").toBool() && atlas->property("currentId").toString()==source;})) return 194;
        auto map=engine.newQObject(atlas);
        auto *query=atlas->findChild<QQuickItem *>("mapSearch");
        if (!query) return 195;
        map.property("switchView").callWithInstance(map,{0});
        query->setProperty("text","Specimen 9999");
        if (!until([&]{return map.property("detail").property("title").toString()=="Specimen 9999.txt";})) return 196;
        const auto target=map.property("detail").property("id").toString();
        const auto parent=map.property("detail").property("parent").toString();
        auto *button=atlas->findChild<QQuickItem *>("showInFolder");
        if (!button || !button->isEnabled() || !QMetaObject::invokeMethod(button,"click")) return 197;
        if (!until([&]{return ready() && current()==parent && !view.property("mapOpen").toBool();})) return 198;
        const auto page=files.property("page");
        const int slot=shelf->property("currentIndex").toInt();
        qInfo()<<"Unfiltered reveal"<<page.property("start").toInt()<<slot<<rowY()<<shelf->hasActiveFocus();
        if (page.property("start").toInt()!=9984 || !field->property("text").toString().isEmpty() ||
            page.property("ids").property(slot).toString()!=target || !shelf->hasActiveFocus() || rowY()<0 || rowY()>=shelf->height()) return 199;
        key(Qt::Key_Back);
        if (!until([&]{return ready() && view.property("mapOpen").toBool() &&
            map.property("detail").property("id").toString()==target && map.property("currentId").toString()==source;})) return 200;
        map.property("dismissed").callWithInstance(map);
        if (!until([&]{return ready() && shelf->hasActiveFocus() && shelf->property("currentIndex").toInt()==43;})) return 201;
        spin(250);
        qInfo()<<"Recovered filtered Files origin"<<files.property("page").property("start").toInt()<<before<<rowY();
        if (current()!=root || !files.property("sortByName").toBool() || field->property("text").toString()!="type:csv" ||
            files.property("page").property("start").toInt()!=96 || files.property("page").property("ids").property(43).toString()!=source ||
            std::abs(before-rowY())>1) return 202;
        return 0;
    }
    QElapsedTimer timer;
    timer.start();
    // A cold owner may still be opening the large fixture after first paint.
    while (!view.property("mapOpen").toBool() && timer.elapsed()<10000) {
        view.property("openMap").callWithInstance(view);
        if (!view.property("mapOpen").toBool()) spin(50);
    }
    // Preserve the regular deadline. A diagnostic run can still measure
    // interaction if the service eventually responds to the original hello.
    if (!view.property("mapOpen").toBool() &&
        QCoreApplication::arguments().contains("--atlas-after-startup")) {
        qWarning()<<"Atlas missed initial open deadline";
        while (!view.property("mapOpen").toBool() && timer.elapsed()<90000) {
            spin(100);
            view.property("openMap").callWithInstance(view);
        }
        qInfo()<<"Atlas delayed open requested ms"<<timer.elapsed();
        timer.restart();
    }
    auto *item=window->findChild<QObject *>("homeMap");
    if (!item) return 110;
    auto map=engine.newQObject(item);
    auto waitForPage=[&]() {
        auto *status=window->findChild<QQuickItem *>("preparingAtlas");
        bool building=false;
        while (!item->property("available").toBool()) {
            if (!building && status && status->isVisible()) {
                qInfo()<<"Atlas preparation visible ms"<<timer.elapsed();
                building=true;
            }
            if (timer.elapsed()>=(building ? 300000 : 10000)) break;
            spin(4);
        }
        return item->property("available").toBool();
    };
    if (!waitForPage()) return 111;
    const int count=map.property("branchPage").property("count").toInt();
    qInfo()<<"Atlas open ms"<<timer.elapsed()<<"identities"<<count
           <<"pixels"<<window->size()*window->devicePixelRatio();
    if (count!=14+101022*copies) return 112;
    auto visit=[&](QString title) {
        const auto rows=map.property("rows");
        for(int i=0;i<rows.property("length").toInt();++i) {
            if (rows.property(i).property("title").toString()!=title) continue;
            timer.restart();
            map.property("inspect").callWithInstance(map,{i});
            if (!waitForPage()) return false;
            qInfo()<<title<<"ms"<<timer.elapsed()<<"loaded"<<map.property("rows").property("length").toInt();
            spin(680);
            return map.property("selected").property("title").toString()==title;
        }
        return false;
    };
    spin(600);
    if(!visit("Library") || !visit("Expeditions")) return 113;
    if (QCoreApplication::arguments().contains("--atlas-search-frames") ||
        QCoreApplication::arguments().contains("--atlas-compound-frames") ||
        QCoreApplication::arguments().contains("--atlas-date-frames") ||
        QCoreApplication::arguments().contains("--atlas-sparse-frames") ||
        QCoreApplication::arguments().contains("--atlas-filter-frames")) {
        if (QCoreApplication::arguments().contains("--atlas-search-delay")) spin(35000);
        return checkAtlasSearchFrames(window,map,copies,spin);
    }
    auto capture=[&](QString name) {
        if (QCoreApplication::arguments().contains("--atlas-grabs"))
            window->grabWindow().save(name+".png");
    };
    capture("Atlas");
    AtlasFrames frames(window);
    QObject listener;
    if (QCoreApplication::arguments().contains("--atlas-panes")) {
        window->resize(1600,920);
        spin(400);
        auto *desk=window->findChild<QQuickItem *>("atlasWorkspace");
        if (!desk) return 163;
        auto workspace=engine.newQObject(desk);
        workspace.property("addPane").callWithInstance(workspace);
        auto other=workspace.property("currentPane");
        timer.restart();
        while (!other.property("available").toBool() && timer.elapsed()<5000) spin(10);
        if (!workspace.property("divided").toBool() ||
            other.property("currentId").toString()!=map.property("currentId").toString()) return 164;
        if (!visit("Field recordings 2017") ||
            other.property("selected").property("title").toString()!="Expeditions") return 165;
        spin(700);
        qInfo()<<"Split Atlas pixels"<<window->size()*window->devicePixelRatio()
               <<"active"<<window->isActive()<<"exposed"<<window->isExposed()
               <<"loaded"<<map.property("rows").property("length").toInt()
               <<other.property("rows").property("length").toInt();
        capture("TwoGraphs");
        for (int dimension : {3,2}) {
            other.property("switchView").callWithInstance(other,{dimension});
            spin(700);
            QElapsedTimer motion;
            motion.start();
            auto drive=QObject::connect(window,&QQuickWindow::afterAnimating,&listener,[&] {
                const double t=motion.elapsed()/1000.;
                map.setProperty("yaw",.65*t);
                map.setProperty("zoom",1.35+.25*std::sin(t));
                if (dimension==3) other.setProperty("yaw",-.48*t);
                else other.setProperty("panX",70*std::sin(t));
                other.setProperty("zoom",1.25+.2*std::cos(2*t));
            });
            frames.reset();
            spin(7100);
            QObject::disconnect(drive);
            if (!frames.report(dimension==3?"Split 3D and 3D":"Split 3D and 2D")) return 166;
            capture(dimension==3?"TwoOrbits":"TwoModes");
        }
        // The independent owner cursors must survive a page request from
        // one pane while the other still displays a different result set.
        auto *left=item->findChild<QQuickItem *>("mapSearch");
        auto *right=other.toQObject()->findChild<QQuickItem *>("mapSearch");
        if (!left || !right || left==right) return 167;
        auto matched=[](const QJSValue &pane,const QString &term,int total,int start) {
            const auto hits=pane.property("hits");
            return pane.property("matchReason").toString()=="Title" &&
                hits.property("query").toString()==term && hits.property("total").toInt()==total &&
                hits.property("start").toInt()==start && hits.property("items").property("length").toInt()>0;
        };
        for (bool swap : {false,true}) {
            const auto broad=swap?other:map, single=swap?map:other;
            (swap?right:left)->setProperty("text","First light");
            (swap?left:right)->setProperty("text","Specimen 9999");
            for (int page : {0,24}) {
                if (page) broad.property("turnPage").callWithInstance(broad,{1});
                timer.restart();
                while (!matched(broad,"First light",9000*copies,page) || !matched(single,"Specimen 9999",1,0)) {
                    if (timer.elapsed()>=5000) return 168;
                    spin(8);
                }
            }
        }
        qInfo()<<"Both panes returned independent results and paged the broad search";
        return 0;
    }
    frames.reset();
    for (int i=0;i<2;i++) {
        if (!visit("Field recordings 2017") || !visit("Aurora") ||
            !visit("Field recordings 2017") || !visit("Expeditions")) return 114;
    }
    if (!frames.report("Branch changes")) return 115;
    for (int dimensions : {3,2}) {
        map.property("switchView").callWithInstance(map,{dimensions});
        spin(700);
        capture(dimensions==3 ? "Orbit" : "Flat");
        QElapsedTimer motion;
        motion.start();
        bool dragging=false;
        int ticks=0;
        auto drive=QObject::connect(window,&QQuickWindow::afterAnimating,&listener,[&] {
            const auto seconds=motion.elapsed()/1000.;
            if (dimensions==3) map.setProperty("yaw",seconds*.65);
            else map.setProperty("panX",75*std::sin(seconds*1.5));
            map.setProperty("zoom",1.4+.4*std::sin(2*seconds));
            if (seconds>1 && seconds<5.5) {
                map.property("dragNode").callWithInstance(map,{0,.55*std::cos(seconds*1.4),.45*std::sin(seconds*1.4)});
                dragging=true;
            } else if (dragging) {
                map.property("releaseNode").callWithInstance(map);
                dragging=false;
            }
            ++ticks;
        });
        frames.reset();
        spin(7100);
        QObject::disconnect(drive);
        qInfo()<<"Interaction updates"<<ticks;
        if (!ticks || !frames.report(dimensions==3 ? "3D" : "2D")) return 116;
    }
    auto *search=window->findChild<QObject *>("mapSearch");
    if (!search) return 117;
    if (QCoreApplication::arguments().contains("--atlas-tags")) {
        const auto origin=map.property("currentId").toString();
        const auto originalZoom=map.property("zoom").toNumber();
        search->setProperty("text","#");
        spin(550);
        if (!map.property("results").property("length").toInt()) return 125;
        capture("Tags");
        map.property("selectResult").callWithInstance(map,{map.property("results").property(0)});
        spin(550);
        if (!map.property("results").property("length").toInt() ||
            !search->property("text").toString().startsWith('#') ||
            search->property("text").toString().size()<2) return 126;
        const auto topic=map.property("rows");
        if (!map.property("inTopic").toBool() || topic.property("length").toInt()!=5 ||
            map.property("currentId").toString()!="#field-notes") return 127;
        for (int i=1; i<=4; ++i) {
            if (topic.property(i).property("parent").toInt()!=0 ||
                topic.property(i).property("id").toString()!=map.property("results").property(i-1).property("id").toString()) return 128;
        }
        spin(650);
        capture("Topic");
        map.property("switchView").callWithInstance(map,{3});
        spin(900);
        capture("Topic3D");
        map.property("switchView").callWithInstance(map,{2});
        map.property("openSelection").callWithInstance(map);
        spin(600);
        if (map.property("inTopic").toBool() || map.property("currentId").toString()!=origin ||
            std::abs(map.property("zoom").toNumber()-originalZoom)>.001) return 129;
        search->setProperty("text","#field-notes");
        spin(550);
        const auto member=map.property("rows").property(4).property("id").toString();
        map.property("choose").callWithInstance(map,{4});
        timer.restart();
        if (!waitForPage() || map.property("currentId").toString()!=member ||
            map.property("inTopic").toBool()) return 130;
        map.property("step").callWithInstance(map,{-1});
        spin(700);
        if (!map.property("inTopic").toBool() || map.property("currentId").toString()!="#field-notes" ||
            map.property("rows").property(4).property("id").toString()!=member) return 136;
        map.property("step").callWithInstance(map,{1});
        spin(600);
        if (map.property("currentId").toString()!=member || map.property("inTopic").toBool()) return 137;
    }
    for (auto term : {QStringLiteral("First light"),QStringLiteral("Specimen 9999")}) {
        timer.restart();
        search->setProperty("text",term);
        while ((map.property("hits").property("query").toString()!=term ||
                map.property("hits").property("counting").toBool() ||
                map.property("hits").property("progress").isObject()) && timer.elapsed()<5000) spin(4);
        const auto hits=map.property("hits");
        const int total=hits.property("total").toInt();
        qInfo()<<term<<"including debounce ms"<<timer.elapsed()<<"matches"<<total;
        if (hits.property("query").toString()!=term || total!=(term.startsWith("First")?9000*copies:1)) return 118;
        spin(500);
        if (total>1) {
            capture("Search");
            map.property("turnPage").callWithInstance(map,{1});
            spin(500);
            // Return to a scrolled row, not just the correct page of results.
            auto *rail=item->findChild<QQuickItem *>("mapNeighbors");
            if (!rail || map.property("paging").property("start").toInt()!=24) return 138;
            rail->forceActiveFocus(Qt::TabFocusReason);
            rail->setProperty("currentIndex",16);
            auto list=engine.newQObject(rail);
            list.property("positionViewAtIndex").callWithInstance(list,{16,1}); // ListView.Center
            map.property("moveCamera").callWithInstance(map,{31,-14});
            map.property("zoomAt").callWithInstance(map,{1.25});
            spin(400);
            const auto offset=[&] {
                auto *row=rail->property("currentItem").value<QQuickItem *>();
                return row ? row->mapToItem(rail,QPointF()).y() : -1000.;
            };
            const auto y=offset();
            const auto zoom=map.property("zoom").toNumber(), pan=map.property("panX").toNumber();
            const auto entry=map.property("results").property(16).property("id").toString();
            if (entry.isEmpty() || y<0 || y>=rail->height()) return 147;
            key(Qt::Key_Return);
            spin(600);
            if (map.property("currentId").toString()!=entry) return 139;
            // Simulate an obsolete offset. The real service must seek the
            // focused ID again rather than trusting the original page.
            auto trail=map.property("backTrail");
            auto visitState=trail.property(trail.property("length").toInt()-1);
            if (visitState.property("anchor").toString()!=entry || visitState.property("result").toInt()!=24) return 151;
            visitState.setProperty("result",0);
            map.property("step").callWithInstance(map,{-1});
            spin(700);
            qInfo()<<"Atlas return row"<<rail->property("currentIndex")<<"offset"<<y<<offset()
                   <<"zoom"<<zoom<<map.property("zoom").toNumber()<<"pan"<<pan<<map.property("panX").toNumber();
            if (map.property("paging").property("start").toInt()!=24 ||
                map.property("results").property(16).property("id").toString()!=entry ||
                !rail->hasActiveFocus() || rail->property("currentIndex").toInt()!=16 ||
                std::abs(offset()-y)>1 || std::abs(map.property("zoom").toNumber()-zoom)>.001 ||
                std::abs(map.property("panX").toNumber()-pan)>.1) return 140;
            capture("AtlasReturn");
            key(Qt::Key_Down);
            if (rail->property("currentIndex").toInt()!=17) return 148;
            map.property("step").callWithInstance(map,{1});
            spin(500);
            if (map.property("currentId").toString()!=entry) return 149;
            map.property("step").callWithInstance(map,{-1});
            spin(700);
            if (rail->property("currentIndex").toInt()!=17 || !rail->hasActiveFocus()) return 150;
        }
    }
    map.property("selectResult").callWithInstance(map,{map.property("results").property(0)});
    timer.restart();
    if (!waitForPage() || !visit("Research library 2026")) return 119;
    if (map.property("paging").property("total").toInt()!=10000) return 120;
    capture("Wide");
    map.property("turnPage").callWithInstance(map,{1});
    spin(500);
    if (map.property("paging").property("start").toInt()!=24) return 121;
    const auto wide=map.property("selected").property("id");
    view.setProperty("mapOpen",false);
    view.property("openFiles").callWithInstance(view,{QString()});
    spin(600);
    QObject *manager=nullptr;
    for(auto *candidate : window->findChildren<QObject *>("fileManager"))
        if (candidate->property("page").isValid() && !candidate->property("page").isNull()) manager=candidate;
    if(!manager) return 122;
    auto files=engine.newQObject(manager);
    files.property("openDestination").callWithInstance(files,{wide});
    spin(1200);
    if (files.property("page").property("total").toInt()!=10000) return 123;
    if (QCoreApplication::arguments().contains("--files-views") && files.property("mode").toString()!="Grid") {
        // An interrupted view trial may leave this generated folder in Gallery.
        files.property("layout").callWithInstance(files,{"Grid"});
        spin(800);
        if (files.property("mode").toString()!="Grid") return 170;
    }
    files.property("loadPage").callWithInstance(files,{wide,9984});
    spin(700);
    if (files.property("items").property("length").toInt()!=16) return 124;
    capture("Files");
    files.property("up").callWithInstance(files);
    spin(600);
    if (files.property("host").property("currentId").toString()==wide.toString()) return 131;
    files.property("stepPage").callWithInstance(files,{-1});
    spin(600);
    if (files.property("host").property("currentId").toString()!=wide.toString() ||
        files.property("page").property("start").toInt()!=9984) return 132;
    auto *field=manager->findChild<QObject *>("filesSearch");
    if (!field) return 133;
    field->setProperty("text","type:csv");
    timer.restart();
    while(files.property("page").property("total").toInt()!=25000*copies && timer.elapsed()<5000) spin(10);
    if (files.property("page").property("total").toInt()!=25000*copies) return 134;
    files.property("loadPage").callWithInstance(files,{wide,96});
    spin(600);
    auto *shelf=manager->findChild<QQuickItem *>("filesShelf");
    if (!shelf) return 152;
    auto grid=engine.newQObject(shelf);
    shelf->forceActiveFocus(Qt::TabFocusReason);
    shelf->setProperty("currentIndex",43);
    grid.property("positionViewAtIndex").callWithInstance(grid,{43,1});
    spin(300);
    auto fileOffset=[&] {
        auto *row=shelf->property("currentItem").value<QQuickItem *>();
        return row ? row->mapToItem(shelf,QPointF()).y() : -1000.;
    };
    const auto fileY=fileOffset();
    if (fileY<0 || fileY>=shelf->height()) return 153;
    auto fileMatch=files.property("page").property("ids").property(43).toString();
    if (fileMatch.isEmpty()) return 141;
    key(Qt::Key_Return);
    spin(600);
    if (files.property("host").property("currentId").toString()!=fileMatch ||
        !field->property("text").toString().isEmpty()) return 143;
    auto previous=files.property("visits").property(files.property("location").toInt()-1);
    if (previous.property("start").toInt()!=96) return 154;
    previous.setProperty("start",0);
    files.property("back").callWithInstance(files);
    spin(700);
    qInfo()<<"Files return row"<<shelf->property("currentIndex")<<"offset"<<fileY<<fileOffset();
    if (!shelf->hasActiveFocus() || shelf->property("currentIndex").toInt()!=43 ||
        std::abs(fileOffset()-fileY)>1) return 155;
    if (field->property("text").toString()!="type:csv" ||
        files.property("page").property("start").toInt()!=96 ||
        files.property("page").property("ids").property(43).toString()!=fileMatch) return 142;
    capture("FilesReturn");
    const auto nextKey=grid.property("layoutGrid").property("columns").toInt();
    key(Qt::Key_Down);
    if (nextKey<=0 || shelf->property("currentIndex").toInt()!=43+nextKey) return 156;
    key(Qt::Key_Up);
    if (shelf->property("currentIndex").toInt()!=43) return 157;
    if (QCoreApplication::arguments().contains("--files-views")) {
        const auto depth=files.property("location").toInt();
        const auto zoom=files.property("host").property("zoom").toNumber();
        for (const auto &mode : {QString("List"),QString("Gallery"),QString("Columns"),QString("Grid")}) {
            timer.restart();
            files.property("layout").callWithInstance(files,{mode});
            while (files.property("busy").toBool() && timer.elapsed()<5000) spin(8);
            const auto ms=timer.elapsed();
            spin(540);
            const auto page=files.property("page");
            const auto y=fileOffset();
            const auto maxY=std::max(0.,shelf->height()-shelf->property("cellHeight").toDouble());
            qInfo()<<"Paged layout"<<mode<<"ms"<<ms<<"start"<<page.property("start").toInt()
                   <<"index"<<shelf->property("currentIndex").toInt()<<"offset"<<fileY<<y;
            if (files.property("mode").toString()!=mode || files.property("location").toInt()!=depth ||
                !shelf->hasActiveFocus() || shelf->property("currentIndex").toInt()!=43 ||
                page.property("start").toInt()!=96 || page.property("ids").property(43).toString()!=fileMatch ||
                field->property("text").toString()!="type:csv" || y<0 || y>=shelf->height() ||
                std::abs(y-std::min(maxY,fileY))>1 ||
                std::abs(files.property("host").property("zoom").toNumber()-zoom)>.001) return 169;
        }
    }
    const auto beforeAtlas=fileOffset();
    key(Qt::Key_B);
    spin(800);
    if (!view.property("mapOpen").toBool() || map.property("currentId").toString()!=fileMatch) return 158;
    map.property("step").callWithInstance(map,{-1});
    spin(850);
    if (view.property("mapOpen").toBool() || !shelf->hasActiveFocus() ||
        field->property("text").toString()!="type:csv" ||
        files.property("page").property("ids").property(43).toString()!=fileMatch ||
        shelf->property("currentIndex").toInt()!=43 || std::abs(fileOffset()-beforeAtlas)>1) return 159;
    key(Qt::Key_Down);
    if (shelf->property("currentIndex").toInt()!=43+nextKey) return 160;
    qInfo()<<"Atlas and Files restored topic, result pages and stable identities";
    if (QCoreApplication::arguments().contains("--atlas-tags")) {
        field->setProperty("text","type:md #field-notes text:garden");
        timer.restart();
        while(files.property("page").property("total").toInt()!=1 && timer.elapsed()<5000) spin(10);
        if (files.property("page").property("total").toInt()!=1 ||
            files.property("items").property("length").toInt()!=1) return 135;
        spin(500);
        capture("Filtered");
    }
    if (QCoreApplication::arguments().contains("--files-views")) {
        // Sibling navigation must work even when the destination is outside
        // the active 96-item projection. Resolve by identity, then go Back.
        window->resize(1520,880);
        files.property("setMode").callWithInstance(files,{0});
        spin(850);
        files.property("layout").callWithInstance(files,{"Columns"});
        auto *path=manager->findChild<QQuickItem *>("filesPlaces");
        if (!path) return 171;
        auto column=engine.newQObject(path);
        timer.restart();
        while (!column.property("peers").property("length").toInt() && timer.elapsed()<5000) spin(15);
        const auto peers=column.property("peers");
        if (!path->isVisible() || !peers.property("length").toInt() || peers.property("length").toInt()>24) return 172;
        const auto peer=peers.property(0).property("id").toString();
        const auto origin=files.property("host").property("currentId").toString();
        const auto filter=field->property("text").toString();
        spin(500);
        capture("FileColumns");
        if (peer.isEmpty() || peer==origin) return 173;
        column.property("enter").callWithInstance(column,{peer});
        spin(750);
        if (files.property("host").property("currentId").toString()!=peer ||
            files.property("mode").toString()!="Columns" || !field->property("text").toString().isEmpty()) return 174;
        files.property("back").callWithInstance(files);
        spin(850);
        if (files.property("host").property("currentId").toString()!=origin ||
            field->property("text").toString()!=filter) return 175;
        qInfo()<<"Columns reached a sibling and recovered the original filter on Back";
    }
    return 0;
}
