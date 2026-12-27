// Paired personal Home check only. BrowserCapture has intercepted the
// owner URL. It must never go to a log, file or ordinary process stream.
{
    constexpr int channel=3;
    struct stat info{};
    if (::fstat(channel,&info)!=0 || !S_ISSOCK(info.st_mode)) return 250;
    for (int fd:{0,1,2}) {
        struct stat other{};
        if (::fstat(fd,&other)==0 && other.st_dev==info.st_dev && other.st_ino==info.st_ino) return 250;
    }
    int type=0;
    socklen_t size=sizeof(type);
    if (::getsockopt(channel,SOL_SOCKET,SO_TYPE,&type,&size)!=0 || type!=SOCK_STREAM) return 250;
    for (bool peer:{false,true}) {
        sockaddr_un address{};
        auto *name=reinterpret_cast<sockaddr *>(&address);
        socklen_t length=sizeof(address);
        if ((peer ? ::getpeername(channel,name,&length) : ::getsockname(channel,name,&length))!=0 ||
            address.sun_family!=AF_UNIX) return 250;
#ifdef Q_OS_MACOS
        // Darwin pads an unnamed socketpair address to sizeof(sockaddr).
        if (address.sun_path[0]) return 250;
#else
        // Also exclude Linux abstract names (a leading zero and more bytes).
        if (length!=offsetof(sockaddr_un,sun_path)) return 250;
#endif
    }
#ifdef Q_OS_MACOS
    const int one=1;
    if (::setsockopt(channel,SOL_SOCKET,SO_NOSIGPIPE,&one,sizeof(one))!=0) return 250;
    constexpr int flags=MSG_DONTWAIT;
#else
    constexpr int flags=MSG_DONTWAIT|MSG_NOSIGNAL;
#endif
    const auto writeLine=[](QByteArray line) {
        line.append('\n');
        return ::send(channel,line.constData(),line.size(),flags)==line.size();
    };

    auto *controls=files.visitControls();
    auto *remote=window->findChild<QObject *>("visitDisplay");
    if (!controls || !remote) return 253;
    const auto isOpen=[&]{return remote->property("opened").toBool();};
    const auto onShelf=[&]{
        return closed() && view.property("shownTab").toInt()==2 &&
               view.property("appIndex").toInt()==count-1 && view.property("preview").toInt()==-1;
    };
    QElapsedTimer budget;
    budget.start();
    const auto pump=[&] {
        QCoreApplication::processEvents(QEventLoop::AllEvents,5);
        return budget.elapsed()<180000 && browser.count==1 && nav.error().isEmpty();
    };
    const auto settle=[&](auto ready) {
        QElapsedTimer step;
        step.start();
        while (step.elapsed()<7000 && pump()) {
            if (ready()) return true;
            QThread::msleep(5);
        }
        return false;
    };
    window->requestActivate();
    if (!settle([&]{return window->isActive() && onShelf();})) return 253;
    if (!writeLine(expected.toString().toUtf8())) return 251;

    QByteArray input;
    while (pump()) {
        const auto end=input.indexOf('\n');
        if (end<0) {
            if (input.size()>5) return 252;
            char bytes[64];
            const auto n=::recv(channel,bytes,sizeof(bytes),MSG_DONTWAIT);
            if (n>0) input.append(bytes,n);
            else if (n<0 && (errno==EAGAIN || errno==EWOULDBLOCK || errno==EINTR)) QThread::msleep(5);
            else return 251;
            continue;
        }
        const auto command=input.left(end);
        input.remove(0,end+1);
        if (command=="quit") return 0;
        if (command=="open") {
            // A late grant must never accidentally open the browser again.
            if (!settle([&]{return onShelf() && controls->property("available").toBool();})) return 253;
            key(Qt::Key_Return);
            if (!settle(isOpen)) return 253;
        } else if (command=="down" || command=="ok" || command=="back") {
            if (!isOpen() || !window->isActive()) return 253;
            key(command=="down" ? Qt::Key_Down : command=="ok" ? Qt::Key_Return : Qt::Key_Escape);
            if (!settle([&]{
                return onShelf() || (command!="back" && isOpen() && !controls->property("busy").toBool());
            })) return 253;
        } else if (command!="state") return 252;

        QString focus;
        if (const auto *item=window->activeFocusItem()) {
            const auto name=item->objectName();
            for (const auto *button:{"visitStatus","visitMute","visitEnd","visitAudio",
                                     "visitClose","visitRing","visitDecline","visitAsk",
                                     "visitRequestAudio","visitRequestVideo","visitDeclineCall"})
                if (name==button) focus=name;
        }
        const QJsonObject reply{{"stage",controls->property("stage").toString()},
                                {"opened",isOpen()},{"focus",focus},{"shelf",onShelf()}};
        if (!writeLine(QJsonDocument(reply).toJson(QJsonDocument::Compact))) return 251;
    }
    return 254;
}
