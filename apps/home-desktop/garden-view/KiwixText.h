#pragma once

#include <QString>
#include <QVariant>
#include <QHash>

namespace Wikipedia {

// A small prose projection of Wikipedia's HTML. We never instantiate an HTML
// renderer or pass markup, attributes, URLs, images or scripts to Qt Quick.
// Keep scanning linear and bound both layout work per delegate and row count.
inline QString entities(QStringView text) {
    static const QHash<QString,QString> names{
        {"amp","&"},{"gt",">"},{"lt","<"},{"quot","\""},{"apos","'"},{"nbsp"," "},
        {"ndash","–"},{"mdash","—"},{"hellip","…"},{"rsquo","’"},{"lsquo","‘"},
        {"ldquo","“"},{"rdquo","”"},{"middot","·"},{"thinsp"," "}};
    QString output;
    for (qsizetype i=0;i<text.size();++i) {
        if (text[i]=='&') {
            auto token=text.sliced(i+1).left(16);
            const auto n=token.indexOf(';');
            if (n>0) {
                auto key=token.left(n).toString();
                auto value=names.value(key);
                if (key.startsWith('#')) {
                    bool hex=key.startsWith("#x",Qt::CaseInsensitive);
                    bool ok=false;
                    const char32_t code=key.mid(hex?2:1).toUInt(&ok,hex?16:10);
                    if (ok && code>=32 && code<=0x10ffff && !QChar::isSurrogate(code))
                        value=QString::fromUcs4(&code,1);
                }
                if (!value.isEmpty()) { output+=value; i+=n+1; continue; }
            }
        }
        output+=text[i];
    }
    return output;
}

inline QVariantList prose(const QByteArray &bytes) {
    if (!bytes.isValidUtf8() || bytes.contains('\0')) return {};
    const QString html=QString::fromUtf8(bytes);
    const QStringView data(html);
    QString inside,block,skip;
    QVariantList rows;
    int depth=0;
    auto flush=[&] {
        if (block.isEmpty()) return;
        const auto text=inside.simplified();
        for (qsizetype i=0;i<text.size() && rows.size()<512;) {
            auto stop=qMin(i+1400,text.size());
            if (stop<text.size()) {
                const auto space=text.lastIndexOf(' ',stop);
                if (space>i+750) stop=space;
                if (text[stop].isLowSurrogate()) --stop;
            }
            rows.append(QVariantMap{{"text",text.sliced(i,stop-i).trimmed()},
                                    {"heading",block.startsWith('h')}});
            i=stop;
        }
        inside.clear();
        block.clear();
    };
    for (qsizetype i=0;i<data.size();) {
        if (rows.size()>=512) break;
        if (data[i]!='<') {
            const auto end=data.indexOf('<',i);
            const auto next=end<0 ? data.size() : end;
            if (skip.isEmpty() && !block.isEmpty()) inside+=entities(data.sliced(i,next-i));
            i=next;
            continue;
        }
        if (data.sliced(i).startsWith(u"<!--")) {
            const auto end=data.indexOf(u"-->",i+4);
            if (end<0) return {};
            i=end+3;
            continue;
        }
        ++i;
        const bool closing=i<data.size() && data[i]=='/';
        if (closing) ++i;
        const auto start=i;
        while (i<data.size() && data[i].isLetterOrNumber()) ++i;
        auto tag=data.sliced(start,i-start).toString().toLower();
        QChar quote;
        for (;i<data.size();++i) {
            const auto c=data[i];
            if (!quote.isNull()) { if (quote==c) quote=QChar(); }
            else if (c=='"' || c==QChar(39)) quote=c;
            else if (c=='>') break;
        }
        if (i>=data.size()) return {};
        const bool empty=data[i-1]=='/';
        ++i;
        if (!skip.isEmpty()) {
            if (tag==skip && !empty) {
                depth+=closing ? -1 : 1;
                if (!depth) skip.clear();
            }
            continue;
        }
        if (tag=="script" || tag=="style" || tag=="head" || tag=="noscript" ||
            tag=="figure" || tag=="table" || tag=="nav" || tag=="footer" ||
            tag=="svg" || tag=="iframe" || tag=="sup" || tag=="template") {
            if (!closing && !empty) { skip=tag; depth=1; }
        } else if (tag=="p" || tag=="li" || tag=="h2" || tag=="h3" || tag=="h4" || tag=="blockquote") {
            flush();
            if (!closing && !empty) block=tag;
        } else if (tag=="br") inside+=' ';
    }
    flush();
    if (rows.size()>=512) rows.append(QVariantMap{{"text","This article is shortened."},{"heading",false}});
    return rows;
}
} // namespace Wikipedia
