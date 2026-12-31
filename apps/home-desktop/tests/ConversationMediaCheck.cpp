#include "../garden-view/ConversationMedia.h"
#include <QCoreApplication>

int main(int argc,char **argv) {
    QCoreApplication app(argc,argv);
    QTemporaryDir fixture;
    if (!fixture.isValid()) return 1;
    constexpr int chunk=48*1024;
    ConversationMedia media;
    QFile file(fixture.filePath("private-name.WAV"));
    const QByteArray audio=QByteArray("RIFF....WAVE").leftJustified(chunk+13,'x');
    if (!file.open(QIODevice::WriteOnly) || file.write(audio)!=audio.size()) return 2;
    file.close();
    const auto source=QUrl::fromLocalFile(file.fileName());
    auto staged=media.choose(source);
    const auto upload=staged.value("upload").toString();
    if (QUuid(upload).isNull() || staged.size()!=3 || staged["kind"]!="audio" ||
        staged["bytes"].toInt()!=audio.size()) return 3;
    if (!file.remove()) return 4; // Send only the exact bytes selected.
    if (!media.packet("other",0).isEmpty() || !media.packet(upload,1).isEmpty() ||
        !media.packet(upload,-chunk).isEmpty() || !media.packet(upload,chunk*2).isEmpty()) return 5;
    for (int offset:{0,chunk}) {
        const auto packet=media.packet(upload,offset);
        if (packet.size()!=6 || packet["op"]!="upload" || packet["mime"]!="audio/wav" ||
            packet["upload"]!=upload || packet["offset"]!=offset || packet["bytes"]!=int(audio.size()) ||
            packet["data"].toString()!=QString::fromLatin1(audio.mid(offset,chunk).toBase64()) ||
            packet!=media.packet(upload,offset)) return 6;
    }
    const auto data=[&](int offset){return media.packet(upload,offset)["data"].toString();};
    const int size=int(audio.size());
    if (!media.receive("audio/wav",size,chunk,data(chunk)).isEmpty() ||
        !media.receive("text/html",size,0,data(0)).isEmpty() ||
        !media.receive("audio/wav",size,0,"AAAA").isEmpty() ||
        !media.receive("audio/wav",16*1024*1024+1,0,data(0)).isEmpty()) return 7;
    auto first=media.receive("audio/wav",size,0,data(0));
    if (first["offset"]!=chunk || first.contains("media") ||
        !media.receive("image/png",size,chunk,data(chunk)).isEmpty() ||
        !media.receive("audio/wav",size,chunk,data(chunk).chopped(1)).isEmpty()) return 8;
    auto result=media.receive("audio/wav",size,chunk,data(chunk));
    auto content=result["media"].toMap();
    const auto location=content["source"].toUrl();
    QFile copy(location.toLocalFile());
    if (result["offset"]!=size || content["kind"]!="audio" || !location.isLocalFile() ||
        location.toString().contains("private-name") || !copy.open(QIODevice::ReadOnly) || copy.readAll()!=audio) return 9;
    copy.close();
    media.clear(false);
    if (copy.exists() || media.packet(upload,0).isEmpty()) return 10;
    media.clear();
    if (!media.packet(upload,0).isEmpty()) return 11;
    if (!file.open(QIODevice::WriteOnly) || file.write("#EXTM3U\n")<0) return 12;
    file.close();
    if (!media.choose(source).isEmpty() || !media.choose(QUrl("https://example.invalid/song.wav")).isEmpty()) return 13;
    if (!file.resize(16*1024*1024+1) || !media.choose(source).isEmpty()) return 14;
    qInfo("Conversation media selection, chunks, replay, validation and release passed");
    return 0;
}
