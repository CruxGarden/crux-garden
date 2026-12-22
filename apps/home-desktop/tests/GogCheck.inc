// Exercise the native picker continuations with disposable, non-executable
// bytes. Remove the source before restoring to prove we use Garden originals.
{
    QTemporaryDir input, output;
    const QString folder="Lunar Valley";
    const QStringList names={"setup_lunar_valley.exe","setup_lunar_valley-1.bin","setup_lunar_valley-2.bin"};
    if (!input.isValid() || !output.isValid() || !QDir(input.path()).mkdir(folder)) return 86;
    for (const auto &name:names) {
        QFile fixture(input.filePath(folder+"/"+name));
        const auto bytes=name.toUtf8();
        if (!fixture.open(QIODevice::WriteOnly|QIODevice::NewOnly) || fixture.write(bytes)!=bytes.size()) return 86;
    }
    if (!call("visitView",{"files"}) || !wait([&]{return view.property("filesOpen").toBool();})) return 87;
    auto *pane=window->findChild<QObject *>("homeFiles");
    auto *manager=pane ? pane->findChild<QObject *>("fileManager") : nullptr;
    if (!manager) return 87;
    auto ui=engine.newQObject(manager);
    const auto idle=[&]{return !ui.property("busy").toBool() && !ui.property("importing").toBool()
        && !ui.property("externalChange").toBool() && !ui.property("revision").toString().isEmpty();};
    if (!wait(idle)) return 87;
    ui.property("reviewSource").callWithInstance(ui,{QUrl::fromLocalFile(input.filePath(folder)).toString(),"gog"});
    if (!wait([&]{return idle() && ui.property("dialogReady").toBool();})) return 88;
    const auto job=ui.property("job");
    auto *confirm=manager->findChild<QQuickItem *>("confirmMigration");
    if (job.property("gog").property("platform").toString()!="Windows" ||
        job.property("count").toInt()!=3 || !confirm || !confirm->isVisible() || !confirm->isEnabled()) return 88;
    capture("GOG-review.png");
#if defined(HOME_DEVICE) && defined(Q_OS_LINUX)
    confirm->forceActiveFocus(Qt::TabFocusReason);
    if (!confirm->hasActiveFocus()) return 89;
    key(Qt::Key_Return);
#else
    if (!QMetaObject::invokeMethod(confirm,"click")) return 89;
#endif
    if (!wait([&] {
        return idle() && ui.property("job").isNull() && !ui.property("dialogVisible").toBool();
    })) return 89;
    const auto rows=ui.property("rows");
    int at=-1;
    for (int i=1;i<rows.property("length").toInt();++i)
        if (rows.property(i).property("gogBackup").toBool() && rows.property(i).property("title").toString()==folder) at=i;
    if (at<1 || !input.remove()) return 90;
    ui.property("apply").callWithInstance(ui,{"restoreGog",at,QUrl::fromLocalFile(output.path()).toString()});
    if (!wait(idle)) return 91;
    for (const auto &name:names) {
        QFile restored(output.filePath(folder+"/"+name));
        if (!restored.open(QIODevice::ReadOnly) || restored.readAll()!=name.toUtf8()) return 92;
    }
    qInfo()<<"GOG review, backup and restore after removing synthetic source passed";
}
