#include "../garden-view/PdfPage.h"
#include <QGuiApplication>
#include <QPainter>
#include <QPdfWriter>
#include <future>

// Standalone, offscreen check. All source bytes are generated in memory.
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
    return 0;
}
