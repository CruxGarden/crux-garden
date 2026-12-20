#pragma once
#include <QAbstractTextDocumentLayout>
#include <QBuffer>
#include <QPainter>
#include <QPainterPath>
#include <QPdfWriter>
#include <QTextBlock>
#include <QTextCursor>
#include <QTextDocument>

// Generate only in memory. The owner still checks the selected turn and
// authorizes the Library write. Neither input is interpreted as markup.
namespace GyroPdf {
inline QString render(const QString &name, const QString &text) {
    if (name.size()>256 || text.size()>12000 || text.trimmed().isEmpty() ||
        !name.isValidUtf16() || !text.isValidUtf16()) return {};
    QString title=name.simplified();
    if (title.endsWith(".pdf",Qt::CaseInsensitive)) title.chop(4);
    title=title.trimmed();
    if (title.isEmpty()) return {};

    constexpr auto limit=2*1024*1024;
    QBuffer output;
    if (!output.open(QIODevice::WriteOnly)) return {};
    {
        QPdfWriter pdf(&output);
        pdf.setResolution(144); // Two layout units per typographic point.
        pdf.setCreator("Crux Garden");
        pdf.setTitle(title);
        if (!pdf.setPageLayout(QPageLayout(QPageSize(QPageSize::A4),QPageLayout::Portrait,
                                          QMarginsF(54,36,54,32),QPageLayout::Point))) return {};
        const QColor evergreen("#164d40"), mint("#60be9c"), rule("#b8dbcf");
        const int width=pdf.width(), height=pdf.height(), top=104;
        const int body=height-top-82;
        QFont reading;
        reading.setPointSizeF(11.5);
        QFont display("Outfit");
        display.setPointSizeF(24);
        display.setWeight(QFont::DemiBold);

        QTextDocument doc;
        doc.documentLayout()->setPaintDevice(&pdf);
        doc.setLayoutEnabled(false);
        doc.setDocumentMargin(0);
        doc.setDefaultFont(reading);
        doc.setUseDesignMetrics(true);
        QTextOption options;
        options.setWrapMode(QTextOption::WrapAtWordBoundaryOrAnywhere);
        options.setTabStopDistance(56);
        doc.setDefaultTextOption(options);
        doc.setPageSize(QSizeF(width,body));

        QTextCursor cursor(&doc);
        QTextCharFormat heading;
        heading.setFont(display);
        heading.setForeground(evergreen);
        QTextBlockFormat first;
        first.setBottomMargin(28);
        cursor.setBlockFormat(first);
        cursor.insertText(title,heading);
        QTextBlockFormat paragraph;
        paragraph.setLineHeight(132,QTextBlockFormat::ProportionalHeight);
        QTextCharFormat ink;
        ink.setFont(reading);
        ink.setForeground(QColor("#203a34"));
        // Recognize only a leading run of one to six hashes and a space.
        // Keep HTML, image URLs and inline formatting literal.
        for (const auto &line : text.split('\n')) {
            QStringView part(line);
            if (part.endsWith('\r')) part.chop(1);
            int depth=0;
            while (depth<6 && depth<part.size() && part[depth]=='#') ++depth;
            if (depth && part.size()>depth+1 && part[depth]==' ' &&
                !part.sliced(depth+1).trimmed().isEmpty()) {
                QTextBlockFormat section;
                section.setTopMargin(12);
                section.setBottomMargin(6);
                auto style=heading;
                style.setFontPointSize(depth==1 ? 17 : depth==2 ? 15 : 13);
                cursor.insertBlock(section,style);
                cursor.insertText(part.sliced(depth+1).trimmed().toString(),style);
            } else {
                cursor.insertBlock(paragraph,ink);
                cursor.insertText(part.toString(),ink);
            }
        }
        doc.setLayoutEnabled(true);

        QPainter painter;
        if (!painter.begin(&pdf)) return {};
        painter.setRenderHint(QPainter::Antialiasing);
        const int pages=doc.pageCount();
        QFont wordmark("Cormorant Garamond",17);
        QFont label("Outfit",10);
        label.setLetterSpacing(QFont::AbsoluteSpacing,2);
        auto block=doc.begin();
        int line=0;
        for (int page=0;page<pages;++page) {
            if (output.size()>limit || (page && !pdf.newPage())) return {};
            // A two-leaf mark and quiet running header leave room for the answer.
            QPainterPath leaves;
            leaves.moveTo(16,34);
            leaves.cubicTo(4,34,0,24,0,16);
            leaves.cubicTo(12,16,16,23,16,34);
            leaves.moveTo(19,30);
            leaves.cubicTo(17,15,24,7,39,5);
            leaves.cubicTo(39,21,31,28,19,30);
            painter.fillPath(leaves,mint);
            painter.setPen(evergreen);
            painter.setFont(wordmark);
            painter.drawText(QPointF(53,32),"Crux Garden");
            painter.setFont(label);
            painter.drawText(QRectF(0,0,width,42),Qt::AlignRight|Qt::AlignVCenter,"GYRO");
            painter.setPen(QPen(rule,1));
            painter.drawLine(0,60,width,60);
            painter.drawLine(0,height-52,width,height-52);
            painter.setPen(QPen(mint,4));
            painter.drawLine(0,height-52,60,height-52);
            painter.setPen(evergreen);
            painter.drawText(QRectF(0,height-42,width,42),Qt::AlignRight|Qt::AlignVCenter,
                             QStringLiteral("%1 of %2").arg(page+1).arg(pages));

            // Draw each laid-out line once. Clipping the whole document
            // per page can duplicate invisible text in PDF search and copy.
            painter.setPen(ink.foreground().color());
            while (block.isValid()) {
                const auto *layout=block.layout();
                if (line==layout->lineCount()) {
                    block=block.next();
                    line=0;
                    continue;
                }
                const auto row=layout->lineAt(line);
                if (layout->position().y()+row.y()+row.ascent()>=(page+1)*body) break;
                row.draw(&painter,layout->position()+QPointF(0,top-page*body));
                ++line;
            }
        }
        if (!painter.end()) return {};
    }
    if (output.size()>limit || !output.data().startsWith("%PDF-")) return {};
    return QString::fromLatin1(output.data().toBase64());
}
}
