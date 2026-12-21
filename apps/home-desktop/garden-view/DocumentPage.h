#pragma once
#include "PdfPage.h"
#include <QFile>
#include <QFileInfo>
#include <QTemporaryDir>
#include <memory>
#ifdef Q_OS_UNIX
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif
#ifdef Q_OS_MACOS
#include <ImageIO/ImageIO.h>
#endif

namespace DocumentPage {
#ifdef Q_OS_MACOS
inline QVariantMap still(const QByteArray &bytes,bool webp,int width) {
    if (webp) {
        if (!bytes.startsWith("RIFF") || bytes.mid(8,4)!="WEBP" ||
            (bytes.mid(12,4)=="VP8X" && (bytes.size()<=20 || (bytes[20]&2)))) return {};
    } else if (bytes.mid(4,4)!="ftyp") return {};

    auto data=CFDataCreateWithBytesNoCopy(nullptr,
        reinterpret_cast<const UInt8 *>(bytes.constData()),bytes.size(),kCFAllocatorNull);
    if (!data) return {};
    auto source=CGImageSourceCreateWithData(data,nullptr);
    CFRelease(data);
    if (!source) return {};
    const auto releaseSource=qScopeGuard([&]{ CFRelease(source); });
    auto type=CGImageSourceGetType(source);
    if (!type || (webp ? !CFEqual(type,CFSTR("org.webmproject.webp")) :
        (!CFEqual(type,CFSTR("public.heic")) && !CFEqual(type,CFSTR("public.heif")))) ||
        CGImageSourceGetCount(source)!=1) return {};

    auto props=CGImageSourceCopyPropertiesAtIndex(source,0,nullptr);
    if (!props) return {};
    const auto releaseProps=qScopeGuard([&]{ CFRelease(props); });
    if (CFDictionaryContainsKey(props,kCGImagePropertyHEICSDictionary)) return {};
    const auto dimension=[&](CFStringRef key) {
        const auto n=static_cast<CFNumberRef>(CFDictionaryGetValue(props,key));
        int value=0;
        if (!n || CFGetTypeID(n)!=CFNumberGetTypeID() ||
            !CFNumberGetValue(n,kCFNumberIntType,&value)) return 0;
        return value;
    };
    const int w=dimension(kCGImagePropertyPixelWidth), h=dimension(kCGImagePropertyPixelHeight);
    if (w<1 || h<1 || w>8192 || h>8192 || w*h>(webp?20000000:50000000)) return {};

    // Decode only the primary still, with the encoded orientation applied.
    // Drawing into a fresh bitmap discards EXIF, locations and auxiliary data.
    auto limit=CFNumberCreate(nullptr,kCFNumberIntType,&width);
    if (!limit) return {};
    const void *keys[]={kCGImageSourceCreateThumbnailFromImageAlways,
                        kCGImageSourceCreateThumbnailWithTransform,kCGImageSourceThumbnailMaxPixelSize};
    const void *values[]={kCFBooleanTrue,kCFBooleanTrue,limit};
    auto options=CFDictionaryCreate(nullptr,keys,values,3,&kCFTypeDictionaryKeyCallBacks,
                                    &kCFTypeDictionaryValueCallBacks);
    CFRelease(limit);
    if (!options) return {};
    auto thumbnail=CGImageSourceCreateThumbnailAtIndex(source,0,options);
    CFRelease(options);
    if (!thumbnail) return {};
    const auto releaseImage=qScopeGuard([&]{ CGImageRelease(thumbnail); });
    const auto x=CGImageGetWidth(thumbnail), y=CGImageGetHeight(thumbnail);
    if (!x || !y || x>size_t(width) || y>size_t(width) ||
        CGImageSourceGetStatusAtIndex(source,0)!=kCGImageStatusComplete) return {};
    QImage image(int(x),int(y),QImage::Format_ARGB32_Premultiplied);
    if (image.isNull()) return {};
    image.fill(Qt::transparent);
    auto rgb=CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    if (!rgb) return {};
    auto context=CGBitmapContextCreate(image.bits(),x,y,8,image.bytesPerLine(),rgb,
        kCGBitmapByteOrder32Host | unsigned(kCGImageAlphaPremultipliedFirst));
    CGColorSpaceRelease(rgb);
    if (!context) return {};
    CGContextDrawImage(context,CGRectMake(0,0,x,y),thumbnail);
    CGContextRelease(context);
    QBuffer png;
    if (!png.open(QIODevice::WriteOnly) || !image.save(&png,"PNG")) return {};
    return {{"pages",1},{"image",QStringLiteral("data:image/png;base64,")+
        QString::fromLatin1(png.data().toBase64())}};
}
#endif

// Queued work must not keep a closed preview on disk. Hold the verified
// slot only until we have its descriptor. Back can then unlink the copy
// while an in-flight decode finishes, and queued requests skip the read.
inline QVariantMap load(const std::weak_ptr<QTemporaryDir> &owner,const QString &suffix,int page,int width) {
#if defined(Q_OS_LINUX) || defined(Q_OS_MACOS)
    auto slot=owner.lock();
    if (!slot || !slot->isValid()) return {};
    const auto path=slot->filePath("original");
    const bool pdf=suffix=="pdf";
    if (page<1 || width<1 || path.contains(QChar::Null)) return {};
#ifdef Q_OS_MACOS
    if (!pdf && (page!=1 || (suffix!="webp" && suffix!="heic" && suffix!="heif"))) return {};
#else
    if (!pdf) return {};
#endif
    const QFileInfo info(path);
    if (!info.isAbsolute() || info.isSymLink() || !info.isFile()) return {};
    const qint64 size=info.size();
    if (size<1 || size>(pdf?32:16)*1024*1024) return {};
    const int fd=::open(QFile::encodeName(path).constData(),O_RDONLY|O_CLOEXEC|O_NOFOLLOW|O_NONBLOCK);
    if (fd<0) return {};
    const auto closeFile=qScopeGuard([&]{ ::close(fd); });
    slot.reset();
    if (owner.expired()) return {};
    struct stat status{};
    if (::fstat(fd,&status) || !S_ISREG(status.st_mode) || status.st_size!=size) return {};
    QFile file;
    if (!file.open(fd,QIODevice::ReadOnly|QIODevice::Unbuffered)) return {};
    const auto bytes=file.read(size);
    if (bytes.size()!=size || file.error()!=QFile::NoError || file.size()!=size || owner.expired()) return {};
    if (pdf) return PdfPage::render(bytes,page,width);
#ifdef Q_OS_MACOS
    return still(bytes,suffix=="webp",std::min(width,2400));
#endif
#else
    Q_UNUSED(owner)
    Q_UNUSED(suffix)
    Q_UNUSED(page)
    Q_UNUSED(width)
#endif
    return {};
}
}
