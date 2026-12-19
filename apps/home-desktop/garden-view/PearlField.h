#pragma once

#include <QList>
#include <QQuickItem>
#include <QSGGeometryNode>
#include <QSGVertexColorMaterial>
#include <cmath>
#include <algorithm>
#include <array>

// Distant pearls and threads share one scene graph draw. Build plain vertex
// data on the GUI thread. Never touch the JS engine from the render thread.
class PearlField : public QQuickItem {
    Q_OBJECT
    using Vertex = QSGGeometry::ColoredPoint2D;
    QVector<Vertex> mesh;

public:
    explicit PearlField(QQuickItem *parent=nullptr) : QQuickItem(parent) {
        setFlag(ItemHasContents);
    }

    Q_INVOKABLE void draw(const QList<float> &data, const QColor &thread, const QColor &leaf,
                          const QColor &garden, const QColor &match) {
        // Projected center, radius, parent index, light level, folded descendants.
        const int count=data.size()/6;
        struct Dot { float x, y, r; int parent, level, folded; };
        QVector<Dot> dots;
        dots.reserve(count);
        for (int i=0;i<count;i++) {
            const auto value=[&](int n){return data[6*i+n];};
            dots.append({float(value(0)),float(value(1)),float(value(2)),int(value(3)),int(value(4)),int(value(5))});
        }
        mesh.clear();
        constexpr int sides=12;
        mesh.reserve(count*(sides*3+6));
        const auto vertex=[&](float x,float y,QRgb c) {
            mesh.append(Vertex{x,y,uchar(qRed(c)),uchar(qGreen(c)),uchar(qBlue(c)),uchar(qAlpha(c))});
        };
        const QRgb line=qPremultiply(thread.rgba());
        for (const auto &a:dots) {
            if (a.parent<0 || a.parent>=count || !a.r) continue;
            const auto &b=dots[a.parent];
            const float dx=b.x-a.x, dy=b.y-a.y, len=std::hypot(dx,dy);
            if (!b.r || len<1) continue;
            const float x=-dy*.45f/len, y=dx*.45f/len;
            vertex(a.x+x,a.y+y,line); vertex(a.x-x,a.y-y,line); vertex(b.x+x,b.y+y,line);
            vertex(b.x+x,b.y+y,line); vertex(a.x-x,a.y-y,line); vertex(b.x-x,b.y-y,line);
        }
        static const auto circle=[] {
            std::array<QPointF,sides+1> ring;
            for (int i=0;i<=sides;i++) {
                const double angle=i*6.283185307179586/sides;
                ring[i]=QPointF(std::cos(angle),std::sin(angle));
            }
            return ring;
        }();
        // Each distant Garden gets a small halo of its unloaded descendants.
        // These are counts, never independently selectable or simulated IDs.
        // Reuse a sunflower pattern and keep the mesh bounded at every scale.
        static const auto offsets=[] {
            std::array<QPointF,128> pattern;
            for (int i=0;i<int(pattern.size());i++) {
                const double r=.98+.31*std::sqrt(i+.5);
                pattern[i]=QPointF(r*std::cos(i*2.399963),r*std::sin(i*2.399963));
            }
            return pattern;
        }();
        int remaining=12000;
        const QRgb mote=qPremultiply(leaf.rgba());
        for (const auto &p:dots) {
            if (!p.folded || p.x < -32 || p.y < -32 || p.x>width()+32 || p.y>height()+32) continue;
            const int samples=std::min({p.folded,int(offsets.size()),remaining});
            remaining-=samples;
            const float r=std::clamp(p.r*.16f,.44f,.95f);
            for(int j=0;j<samples;j++) {
                const float x=p.x+offsets[j].x()*p.r, y=p.y+offsets[j].y()*p.r;
                vertex(x-r,y,mote); vertex(x,y-r,mote); vertex(x+r,y,mote);
                vertex(x+r,y,mote); vertex(x,y+r,mote); vertex(x-r,y,mote);
            }
        }
        for (const auto &p:dots) {
            if (!p.r || p.x < -p.r || p.y < -p.r || p.x>width()+p.r || p.y>height()+p.r) continue;
            const auto &tint=p.level==2 ? match : p.level==1 ? garden : leaf;
            const auto center=qPremultiply(tint.lighter(130).rgba()), rim=qPremultiply(tint.darker(135).rgba());
            for (int j=0;j<sides;j++) {
                vertex(p.x-.22f*p.r,p.y-.28f*p.r,center);
                for (int k=j;k<=j+1;k++)
                    vertex(p.x+p.r*circle[k].x(),p.y+p.r*circle[k].y(),rim);
            }
        }
        update();
    }

protected:
    QSGNode *updatePaintNode(QSGNode *old, UpdatePaintNodeData *) override {
        auto *node=static_cast<QSGGeometryNode *>(old);
        if (!node) {
            node=new QSGGeometryNode;
            node->setMaterial(new QSGVertexColorMaterial);
            node->setFlag(QSGNode::OwnsMaterial);
            auto *geometry=new QSGGeometry(QSGGeometry::defaultAttributes_ColoredPoint2D(),0);
            geometry->setDrawingMode(QSGGeometry::DrawTriangles);
            node->setGeometry(geometry);
            node->setFlag(QSGNode::OwnsGeometry);
        }
        auto *geometry=node->geometry();
        if (geometry->vertexCount()!=mesh.size()) geometry->allocate(mesh.size());
        std::copy(mesh.cbegin(),mesh.cend(),geometry->vertexDataAsColoredPoint2D());
        node->markDirty(QSGNode::DirtyGeometry);
        return node;
    }
};
