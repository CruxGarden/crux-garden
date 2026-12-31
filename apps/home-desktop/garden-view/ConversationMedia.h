#pragma once
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QJsonObject>
#include <QTemporaryDir>
#include <QUrl>
#include <QUuid>
#include <QVariantMap>
#include <memory>

// One unsent selection and one explicitly opened message per unlocked owner.
// Keep the selected file's URL and its bytes out of the message and agent APIs.
class ConversationMedia final {
    static constexpr int limit=16*1024*1024, chunk=48*1024;
    struct Type { const char *mime; const char *suffix; };
    static constexpr Type types[]={
        {"image/jpeg","jpg"},{"image/png","png"},{"audio/mpeg","mp3"},
        {"audio/wav","wav"},{"audio/mp4","m4a"},{"audio/webm","weba"},
        {"video/webm","webm"},{"video/mp4","mp4"},{"video/quicktime","mov"}
    };
    static QString kind(const QString &mime) { return mime.section('/',0,0); }
    // No playlists, document formats or filenames supplied by another profile.
    static bool matches(const QString &mime,const QByteArray &bytes) {
        if (mime=="image/jpeg") return bytes.startsWith("\xff\xd8\xff");
        if (mime=="image/png") return bytes.startsWith("\x89PNG\r\n\x1a\n") && bytes.mid(12,4)=="IHDR";
        if (mime=="audio/wav") return bytes.startsWith("RIFF") && bytes.mid(8,4)=="WAVE";
        if (mime=="audio/mpeg") return bytes.startsWith("ID3") ||
            (bytes.size()>=4 && (uchar)bytes[0]==0xff && ((uchar)bytes[1]&0xe0)==0xe0);
        if (mime=="audio/webm" || mime=="video/webm")
            return bytes.startsWith("\x1a\x45\xdf\xa3") && bytes.left(512).contains("webm");
        if (mime=="audio/mp4" || mime=="video/mp4" || mime=="video/quicktime")
            return bytes.mid(4,4)=="ftyp";
        return false;
    }
    QByteArray selected,received;
    QString upload,selectedMime,receivingMime;
    int total=0;
    std::unique_ptr<QTemporaryDir> reader;
public:
    void clear(bool selection=true) {
        reader.reset();
        received.clear();
        receivingMime.clear();
        total=0;
        if (selection) {
            selected.clear();
            selectedMime.clear();
            upload.clear();
        }
    }
    QVariantMap choose(const QUrl &source) {
        clear();
        if (!source.isLocalFile() || !source.host().isEmpty() || source.hasQuery() || source.hasFragment()) return {};
        const QFileInfo info(source.toLocalFile());
        if (!info.isAbsolute() || !info.isFile() || info.isSymLink() || info.size()<=0 || info.size()>limit) return {};
        auto suffix=info.suffix().toLower();
        if (suffix=="jpeg") suffix="jpg";
        if (suffix=="m4v") suffix="mp4";
        for (const auto &type:types) {
            if (suffix!=type.suffix) continue;
            QFile file(info.absoluteFilePath());
            if (!file.open(QIODevice::ReadOnly) || file.isSequential()) return {};
            const auto bytes=file.read(limit+1);
            if (bytes.size()!=info.size() || file.error()!=QFile::NoError || !matches(type.mime,bytes)) return {};
            selected=bytes;
            selectedMime=type.mime;
            // Recorders often give an audio-only WebM the video extension.
            if (suffix=="webm") {
                const auto tracks=bytes.left(chunk);
                if ((tracks.contains("A_OPUS") || tracks.contains("A_VORBIS")) &&
                    !tracks.contains("V_VP") && !tracks.contains("V_AV1")) selectedMime="audio/webm";
            }
            upload=QUuid::createUuid().toString(QUuid::WithoutBraces);
            return {{"upload",upload},{"bytes",selected.size()},{"kind",kind(selectedMime)}};
        }
        return {};
    }
    QJsonObject packet(const QString &id,int offset) const {
        if (upload.isEmpty() || upload!=id || offset<0 || offset%chunk || offset>=selected.size()) return {};
        return {{"op","upload"},{"upload",id},{"bytes",int(selected.size())},{"mime",selectedMime},
            {"offset",offset},{"data",QString::fromLatin1(selected.mid(offset,chunk).toBase64())}};
    }
    QVariantMap receive(const QString &mime,int size,int offset,const QString &data) {
        if (!offset) clear(false);
        if (size<=0 || size>limit || offset<0 || offset>=size || offset!=received.size() ||
            data.size()>chunk*4/3 || (offset && (size!=total || mime!=receivingMime))) return {};
        for (const auto &type:types) {
            if (mime!=type.mime) continue;
            const auto part=QByteArray::fromBase64(data.toLatin1(),QByteArray::AbortOnBase64DecodingErrors);
            if (part.size()!=qMin(chunk,size-offset) || part.toBase64()!=data.toLatin1()) return {};
            receivingMime=mime;
            total=size;
            received.append(part);
            if (received.size()<size) return {{"offset",received.size()}};
            if (!matches(mime,received)) return {};
            auto dir=std::make_unique<QTemporaryDir>(QDir::tempPath()+"/home-message-XXXXXX");
            if (!dir->isValid()) return {};
            QFile file(dir->filePath("message."+QString::fromLatin1(type.suffix)));
            if (!file.open(QIODevice::WriteOnly|QIODevice::NewOnly,QFileDevice::ReadOwner|QFileDevice::WriteOwner) ||
                file.write(received)!=size || !file.flush()) return {};
            file.close();
            received.clear();
            reader=std::move(dir);
            return {{"offset",size},{"media",QVariantMap{{"kind",kind(mime)},{"source",QUrl::fromLocalFile(file.fileName())}}}};
        }
        return {};
    }
};
