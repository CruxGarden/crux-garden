// Exercise the installed Office worker, Files and remote after the source
// folder is gone. Never use a real document or print reader contents.
{
    QTemporaryDir docs;
    if (!docs.isValid()) return 231;
    struct Sample { QString name, expected; QByteArray bytes; };
    const QList<Sample> examples = {
        {"Field.docx", "Fern & <b>leaf</b>", {}},
        {"Damaged.docx", "Could not preview this file.", "PK broken"},
        {"Notes.txt", "A green morning", "A green morning"},
        {"Light.js", "<b>light</b>", "const name = '<b>light</b>';"},
        {"Water.xlsx", "Watering", {}}, {"Sky.pptx", "Clouds", {}},
        {"Sprout.odt", "Seeds", {}}, {"Sprout.ods", "Roots", {}},
        {"Sprout.odp", "Shoots", {}},
    };
    auto links = engine.newArray(examples.size());
    for (int i = 0; i < examples.size(); ++i) {
        const auto &sample = examples.at(i);
        const auto location = docs.filePath(sample.name);
        if (sample.bytes.isEmpty()) {
            if (!QFile::copy(":/reader-check/" + sample.name, location)) return 231;
        } else {
            QFile file(location);
            if (!file.open(QIODevice::WriteOnly) || file.write(sample.bytes) != sample.bytes.size()) return 231;
        }
        links.setProperty(i, QUrl::fromLocalFile(location).toString());
    }
    auto batch = engine.newObject();
    batch.setProperty("urls", links);
    batch.setProperty("folder", false);
    ui.property("apply").callWithInstance(ui, {"inspect", 0, batch});
    if (!wait([&] { return readyDialog() && ui.property("job").property("count").toInt() == examples.size(); }) ||
        !finishCopy() || !docs.remove()) return 232;

    QJsonArray checked;
    for (const auto &sample : examples) {
        QString id;
        for (const auto &item : ui.property("rows").toVariant().toList()) {
            const auto row = item.toMap();
            if (row["title"].toString() == sample.name) id = row["id"].toString();
        }
        if (id.isEmpty()) return 233;
        ui.property("openDestination").callWithInstance(ui, {id});
        auto *body = pane->findChild<QQuickItem *>("fileReaderText");
        auto *view = pane->findChild<QQuickItem *>("fileReaderScroll");
        if (!body || !view || !wait([&] {
                return body->isVisible() && ui.property("previewText").isString();
            }) || !body->property("text").toString().contains(sample.expected)) {
            qWarning() << "Offline text preview failed for" << sample.name;
            return 234;
        }
        auto *scroll = view->property("contentItem").value<QObject *>();
        if (!scroll || body->property("textFormat").toInt() != Qt::PlainText ||
            scroll->property("contentY").toReal() != 0) return 235;
        if (sample.name == "Field.docx") {
            if (!body->property("text").toString().contains("End of field notes")) return 235;
            if (!wait([&] { return view->hasActiveFocus() &&
                                    scroll->property("contentHeight").toReal() > view->height(); })) return 235;
            key(Qt::Key_Down);
            if (!wait([&] { return scroll->property("contentY").toReal() > 0; })) {
                qWarning() << "Remote could not scroll the document";
                return 236;
            }
            key(Qt::Key_Up);
            if (!wait([&] { return scroll->property("contentY").toReal() == 0; })) return 236;
            key(Qt::Key_PageDown);
            if (!wait([&] { return scroll->property("contentY").toReal() > 0; })) return 236;
        }
        if (sample.name == "Sprout.odp") {
            // Simulate another client changing the shelf after a subsequent
            // command has replaced the original preview request.
            manager->setProperty("command", "read");
            emit files.changed();
        } else {
            key(sample.name == "Light.js" ? Qt::Key_Escape : Qt::Key_Back);
        }
        if (!ui.property("previewText").isNull() || !body->property("text").toString().isEmpty()) return 237;
        if (!wait([&] { return !pane->property("modalVisible").toBool() && idle(); }) ||
            pane->property("currentId").toString() != id) {
            qWarning() << "Remote did not leave a clean preview for" << sample.name;
            return 237;
        }
        checked.append(sample.name);
    }
    observed.insert("text-readers", checked);
}
