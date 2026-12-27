#pragma once
#include <QBuffer>
#include <QImage>
#include <QScopeGuard>
#include <QVariantMap>
#include <algorithm>
#include <cmath>

#if defined(Q_OS_MACOS)
#include <CoreGraphics/CoreGraphics.h>
#elif defined(Q_OS_LINUX)
#include <QDeadlineTimer>
#include <QProcess>
#include <sys/resource.h>
#include <unistd.h>
#endif

// Render a single, inert page from verified bytes. Neither the source path
// nor interactive document objects cross into the viewer.
namespace PdfPage {
namespace Detail {
constexpr int maxPages=100000, maxWidth=2400, maxHeight=3840;
inline QSize pixels(double w,double h,int rotation,int width) {
    if (!std::isfinite(w) || !std::isfinite(h) || w<=0 || h<=0 ||
        w>8*h || h>8*w || rotation%90) return {};
    if (rotation%180) std::swap(w,h);
    const double ratio=h/w;
    const int x=std::min(width,int(maxHeight/ratio));
    return {x,qRound(x*ratio)};
}

#if defined(Q_OS_MACOS)
inline QImage draw(const QByteArray &bytes,int index,int width,int &pages) {
    auto data=CFDataCreateWithBytesNoCopy(nullptr,
        reinterpret_cast<const UInt8 *>(bytes.constData()),bytes.size(),kCFAllocatorNull);
    if (!data) return {};
    auto provider=CGDataProviderCreateWithCFData(data);
    CFRelease(data);
    if (!provider) return {};
    auto doc=CGPDFDocumentCreateWithProvider(provider);
    CGDataProviderRelease(provider);
    if (!doc) return {};
    const auto release=qScopeGuard([&]{ CGPDFDocumentRelease(doc); });
    if (CGPDFDocumentIsEncrypted(doc)) return {};
    const auto count=CGPDFDocumentGetNumberOfPages(doc);
    if (count>maxPages || size_t(index)>count) return {};
    pages=int(count);
    auto page=CGPDFDocumentGetPage(doc,index);
    if (!page) return {};
    const auto crop=CGPDFPageGetBoxRect(page,kCGPDFCropBox);
    const int rotation=CGPDFPageGetRotationAngle(page);
    const auto size=pixels(crop.size.width,crop.size.height,rotation,width);
    if (size.isEmpty()) return {};
    QImage image(size,QImage::Format_RGB32);
    if (image.isNull()) return {};
    image.fill(Qt::white);
    auto rgb=CGColorSpaceCreateDeviceRGB();
    if (!rgb) return {};
    auto ctx=CGBitmapContextCreate(image.bits(),size.width(),size.height(),8,
        image.bytesPerLine(),rgb,kCGBitmapByteOrder32Host | unsigned(kCGImageAlphaNoneSkipFirst));
    CGColorSpaceRelease(rgb);
    if (!ctx) return {};
    // Core Graphics fits large pages but will not enlarge small ones.
    // Let it resolve the crop origin and rotation in points, then zoom.
    auto points=crop.size;
    if (rotation%180) std::swap(points.width,points.height);
    CGContextScaleCTM(ctx,size.width()/points.width,size.height()/points.height);
    const auto area=CGRectMake(0,0,points.width,points.height);
    CGContextConcatCTM(ctx,CGPDFPageGetDrawingTransform(page,kCGPDFCropBox,area,0,true));
    CGContextDrawPDFPage(ctx,page);
    CGContextRelease(ctx);
    return image;
}
#elif defined(Q_OS_LINUX)
inline QByteArray tool(bool info,QStringList args,const QByteArray &bytes,QDeadlineTimer deadline) {
    QProcess proc;
    proc.setWorkingDirectory("/");
    QProcessEnvironment env;
    env.insert("LC_ALL","C");
    env.insert("HOME","/nonexistent");
    proc.setProcessEnvironment(env);
    proc.setUnixProcessParameters(QProcess::UnixProcessFlag::CloseFileDescriptors);
    proc.setChildProcessModifier([]{
        const rlimit none{0,0};
        if (setrlimit(RLIMIT_CORE,&none)) _exit(1);
        const rlimit memory{512*1024*1024,512*1024*1024};
        if (setrlimit(RLIMIT_AS,&memory)) _exit(1);
    });
    proc.setStandardErrorFile(QProcess::nullDevice());
    const int limit=info ? 65536 : maxWidth*maxHeight*3+64;
    QObject::connect(&proc,&QProcess::readyReadStandardOutput,&proc,[&]{
        if (proc.bytesAvailable()>limit) proc.kill();
    });
    // One final "-" selects stdin. Omitting an output prefix sends the
    // single PPM to stdout. No source-derived arguments or output files.
    args.append("-");
    proc.start(info ? "/usr/bin/pdfinfo" : "/usr/bin/pdftoppm",args);
    if (!proc.waitForStarted(deadline.remainingTime()) || proc.write(bytes)!=bytes.size()) {
        proc.kill();
        return {};
    }
    proc.closeWriteChannel();
    if (!proc.waitForFinished(deadline.remainingTime())) {
        proc.kill();
        proc.waitForFinished(1000);
        return {};
    }
    if (proc.exitStatus()!=QProcess::NormalExit || proc.exitCode()!=0 ||
        proc.bytesAvailable()>limit) return {};
    return proc.readAllStandardOutput();
}

inline QImage draw(const QByteArray &bytes,int index,int width,int &pages) {
    QDeadlineTimer deadline(6000);
    const auto number=QString::number(index);
    const QStringList range{"-f",number,"-l",number};
    const auto info=tool(true,range,bytes,deadline);
    // Reject duplicate fields even if a document title imitates pdfinfo.
    const auto lines=info.split('\n');
    const auto field=[&](QByteArray key) {
        QByteArray value;
        for (const auto &line:lines) {
            const auto text=line.simplified();
            if (!text.startsWith(key)) continue;
            if (!value.isNull()) return QByteArray{};
            value=text.mid(key.size());
        }
        return value;
    };
    pages=field("Pages: ").toInt();
    if (pages<index || pages>maxPages || field("Encrypted: ")!="no") return {};
    const auto key="Page "+number.toLatin1();
    const auto dimensions=field(key+" size: ").split(' ');
    bool ok=false;
    const auto rotation=field(key+" rot: ").toInt(&ok);
    if (!ok || dimensions.size()<4 || dimensions[1]!="x" || dimensions[3]!="pts") return {};
    const auto size=pixels(dimensions[0].toDouble(),dimensions[2].toDouble(),rotation,width);
    if (size.isEmpty()) return {};
    const auto ppm=tool(false,range+QStringList{"-singlefile","-cropbox","-hide-annotations",
        "-scale-to",QString::number(std::max(size.width(),size.height())),
        "-W",QString::number(maxWidth),"-H",QString::number(maxHeight)},bytes,deadline);
    const auto end=ppm.indexOf('\n',3);
    if (!ppm.startsWith("P6\n") || end<6 || end>32 || ppm.mid(end,5)!="\n255\n") return {};
    const auto fields=ppm.mid(3,end-3).split(' ');
    if (fields.size()!=2) return {};
    const int w=fields[0].toInt(), h=fields[1].toInt();
    if (w<=0 || h<=0 || w>maxWidth || h>maxHeight ||
        qAbs(w-size.width())>1 || qAbs(h-size.height())>1 || ppm.size()!=end+5+w*h*3) return {};
    return QImage(reinterpret_cast<const uchar *>(ppm.constData()+end+5),
                  w,h,3*w,QImage::Format_RGB888).copy();
}
#endif
}

inline QVariantMap render(const QByteArray &pdf,int page,int width) {
#if defined(Q_OS_MACOS) || defined(Q_OS_LINUX)
    if (pdf.size()>32*1024*1024 || !pdf.startsWith("%PDF-") ||
        page<1 || page>Detail::maxPages || width<600 || width>Detail::maxWidth) return {};
    int pages=0;
    auto image=Detail::draw(pdf,page,width,pages);
    if (image.isNull()) return {};
    QBuffer png;
    if (!png.open(QIODevice::WriteOnly) || !image.save(&png,"PNG")) return {};
    return {{"pages",pages},{"image",QStringLiteral("data:image/png;base64,")+
        QString::fromLatin1(png.data().toBase64())}};
#else
    Q_UNUSED(pdf)
    Q_UNUSED(page)
    Q_UNUSED(width)
    return {};
#endif
}
}
