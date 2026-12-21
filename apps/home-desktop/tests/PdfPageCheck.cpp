#include "../garden-view/DocumentPage.h"
#include <QGuiApplication>
#include <QPainter>
#include <QPdfWriter>
#include <future>

// Standalone, offscreen check using a generated document and disposable slot.
int main(int argc,char **argv) {
    QGuiApplication app(argc,argv);
    QBuffer buffer;
    if (!buffer.open(QIODevice::WriteOnly)) return 1;
    {
        QPdfWriter pdf(&buffer);
        pdf.setResolution(72);
        if (!pdf.setPageLayout(QPageLayout(QPageSize(QSize(300,400)),
            QPageLayout::Portrait,QMarginsF(),QPageLayout::Point))) return 2;
        QPainter painter(&pdf);
        if (!painter.isActive()) return 3;
        painter.fillRect(0,0,150,200,Qt::red);
        if (!pdf.newPage()) return 4;
        painter.fillRect(150,200,150,200,Qt::blue);
        if (!painter.end()) return 5;
    }
    const auto bytes=buffer.data();
    for (int page:{1,2}) {
        const int width=page*600;
        const auto result=std::async(std::launch::async,[&]{
            return PdfPage::render(bytes,page,width);
        }).get();
        if (result.size()!=2 || result.value("pages").toInt()!=2) return 6;
        const auto data=result.value("image").toByteArray();
        const QByteArray prefix="data:image/png;base64,";
        if (!data.startsWith(prefix)) return 7;
        const auto image=QImage::fromData(QByteArray::fromBase64(data.mid(prefix.size())),"PNG");
        if (image.size()!=QSize(width,width*4/3)) return 8;
        if (image.pixelColor(50,50)!=(page==1 ? Qt::red : Qt::white) ||
            image.pixelColor(width-50,image.height()-50)!=(page==1 ? Qt::white : Qt::blue)) return 9;
    }
    if (!PdfPage::render(bytes,0,600).isEmpty() || !PdfPage::render(bytes,3,600).isEmpty() ||
        !PdfPage::render(bytes,1,599).isEmpty() || !PdfPage::render(bytes,1,2401).isEmpty() ||
        !PdfPage::render("invalid",1,600).isEmpty()) return 10;
    if (!PdfPage::Detail::pixels(1,50,0,600).isEmpty() ||
        PdfPage::Detail::pixels(4,3,90,600)!=QSize(600,800) ||
        PdfPage::Detail::pixels(1,8,0,2400)!=QSize(480,3840)) return 11;
    // A queued request must not extend a preview's lifetime. Exercise the
    // same weak slot handoff as FileSession with deterministic scheduling.
    auto slot=std::make_shared<QTemporaryDir>();
    if (!slot->isValid()) return 12;
    const auto path=slot->filePath("original");
    QFile file(path);
    if (!file.open(QIODevice::WriteOnly) || file.write(bytes)!=bytes.size() || !file.flush()) return 13;
    file.close();
    if (DocumentPage::load(slot,"pdf",1,600).value("pages").toInt()!=2) return 14;
    auto queued=std::async(std::launch::deferred,[pending=std::weak_ptr(slot)] {
        return DocumentPage::load(pending,"pdf",2,600);
    });
    slot.reset();
    if (QFileInfo::exists(path) || !queued.get().isEmpty()) return 15;
    return 0;
}
