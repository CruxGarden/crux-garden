#pragma once
#include <QQuickPaintedItem>
#include <QPainter>
#include <QPainterPath>
#include <QMatrix4x4>
#include <QRegularExpression>
#include <array>
#include <cmath>

// The Mood supplies a fixed front elevation. Only projection, depth and
// reflection change between Browse, Orbit and the graph.
class AtlasSculpture : public QQuickPaintedItem {
    Q_OBJECT
    Q_PROPERTY(QVariantList contours READ contours WRITE setContours)
    struct Layer {
        QString finish;
        QPainterPath path;
        qreal width;
        QPointF center;
        qreal radius;
    };
    QVariantList data;
    QList<Layer> surfaces;
    QString tool;
    float yaw=0, phase=0;
    std::array<QColor,5> ink;

    // Absolute paths from the bundled Plasma catalog, parsed once per role.
    static QPainterPath outline(const QString &d) {
        QPainterPath path;
        static const QRegularExpression commands("([MLQCZ])([^MLQCZ]*)");
        auto it=commands.globalMatch(d);
        while (it.hasNext()) {
            const auto cmd=it.next();
            const auto coords=cmd.captured(2).split(' ',Qt::SkipEmptyParts);
            const auto point=[&](int i) { return QPointF(coords.value(i).toDouble(),coords.value(i+1).toDouble()); };
            switch (cmd.captured(1).at(0).unicode()) {
                case 'M': path.moveTo(point(0)); break;
                case 'L': path.lineTo(point(0)); break;
                case 'Q': path.quadTo(point(0),point(2)); break;
                case 'C': path.cubicTo(point(0),point(2),point(4)); break;
                case 'Z': path.closeSubpath(); break;
            }
        }
        return path;
    }
public:
    QVariantList contours() const {return data;}
    void setContours(const QVariantList &layers) {
        data=layers;
        surfaces.clear();
        for(const auto &value:layers) {
            const auto layer=value.toMap();
            surfaces.append({layer["finish"].toString(),outline(layer["d"].toString()),
                layer["width"].toDouble(),{layer["x"].toDouble(),layer["y"].toDouble()},layer["r"].toDouble()});
        }
        update();
    }

    Q_INVOKABLE void pose(const QString &name,float angle,float t,const QVariantList &palette) {
        if (palette.size()!=5) return;
        tool=name;
        yaw=angle;
        phase=t;
        for(int i=0;i<5;i++) ink[i]=palette[i].value<QColor>();
        update();
    }

    void paint(QPainter *p) override {
        if(tool.isEmpty() || surfaces.isEmpty()) return;
        p->save();
        p->setRenderHint(QPainter::Antialiasing);
        p->translate(width()/2,height()/2);
        p->scale(width()/100,height()/100);
        QMatrix4x4 model;
        model.rotate(yaw,0,1,0);
        model.rotate(6*std::cos(phase),1,0,0);
        auto plane=[&](qreal z) {
            auto m=model;
            m.translate(-50,-50,z);
            return m.toTransform(285);
        };
        // QTransform::map(path) can close open subpaths under perspective.
        // Project the control points instead, preserving gaps and round caps.
        const auto project=[](QPainterPath path,const QTransform &transform) {
            for(int i=0;i<path.elementCount();i++) {
                const QPointF point=transform.map(QPointF(path.elementAt(i)));
                path.setElementPositionAt(i,point.x(),point.y());
            }
            return path;
        };
        const auto pearl=[&](QPointF center,qreal r) {
            auto color=ink[4];
            p->setPen(Qt::NoPen);
            QRadialGradient light(center,r*2.6);
            color.setAlphaF(.55);
            light.setColorAt(0,color);
            color.setAlpha(0);
            light.setColorAt(1,color);
            p->setBrush(light);
            p->drawEllipse(center,r*2.6,r*2.6);
            QRadialGradient core(center,r,center-QPointF(.28*r,.32*r));
            core.setColorAt(0,Qt::white);
            core.setColorAt(.68,ink[4]);
            core.setColorAt(1,ink[1].lighter(122));
            p->setBrush(core);
            p->drawEllipse(center,r,r);
        };
        QLinearGradient band(-35,34,31,-39);
        for(int i=0;i<4;i++) band.setColorAt(i/3.,ink[i]);
        const auto material=[&](qreal strength) {
            QLinearGradient face(-28,-36,27,36);
            auto tint=ink[1]; tint.setAlphaF(strength);
            face.setColorAt(0,tint);
            tint=ink[3]; tint.setAlphaF(strength*.52);
            face.setColorAt(.58,tint);
            tint=ink[0]; tint.setAlphaF(strength*.80);
            face.setColorAt(1,tint);
            return face;
        };
        const auto stroke=[&](const QPainterPath &path,QBrush color,qreal size,qreal strength) {
            p->setOpacity(strength);
            p->strokePath(path,QPen(color,size,Qt::SolidLine,Qt::RoundCap,Qt::RoundJoin));
            p->setOpacity(1);
        };
        // Keep a full pixel at list size, without the web of overlapping
        // filaments that used to close the counters when icons turned.
        const qreal minimum=100/qMax<qreal>(width(),1);
        const QBrush edge(band);
        const auto front=plane(1);
        const auto back=plane(-3.5);
        for(const auto &layer:surfaces) {
            if(layer.finish=="pearl") {
                pearl(plane(3).map(layer.center),layer.radius);
                continue;
            }
            const qreal w=qMax(minimum,layer.width);
            const bool line=layer.finish=="line";
            const auto path=project(layer.path,front);
            if(!line) {
                const qreal density=layer.finish=="fold"?.54:layer.finish=="shade"?.17:.34;
                stroke(project(layer.path,back),edge,w,.24);
                p->fillPath(path,material(density));
            }
            if(layer.finish=="light") p->fillPath(path,ink[4]);
            if(width()>=80) stroke(path,edge,w+3,.11);
            stroke(path,line?QBrush(ink[1]):edge,w,1);
            if(width()>=64) stroke(path.translated(0,-w*.26),ink[4],w*.31,.68);
        }
        p->restore();
    }
};
