#pragma once
#include <QHash>
#include <QJSValue>
#include <QObject>
#include <QVector>
#include <cmath>

// Run the initial fixed number of Map.js stepForce iterations in one call.
// No state outlives the new layout. JS still owns animation and drag physics.
// Same D3 force model and attribution as Map.js, see licenses/ForceGraph.txt.
class GraphWarmup : public QObject {
    Q_OBJECT
    struct Point {
        double x,y,z,vx=0,vy=0,vz=0;
    };
    struct Spring {
        int from,to;
        double bias,strength;
    };
public:
    using QObject::QObject;
    Q_INVOKABLE bool settle(QJSValue state,int steps) const {
        const auto nodes=state.property("nodes"), links=state.property("springs");
        const int count=nodes.property("length").toInt(), edges=links.property("length").toInt();
        // Only freshly seeded neighborhoods enter this path.
        if (steps<1 || steps>120 || count<1 || count>128 || edges<0 || edges>16384 ||
            state.property("held").toInt()!=-1 || state.property("alpha").toNumber()!=1) return false;
        QVector<Point> points;
        QVector<Spring> springs;
        QHash<int,int> slotsById;
        points.reserve(count);
        springs.reserve(edges);
        for (int i=0;i<count;++i) {
            const auto p=nodes.property(i);
            slotsById.insert(p.property("id").toInt(),i);
            points.append({p.property("x").toNumber(),p.property("y").toNumber(),p.property("z").toNumber()});
        }
        if (slotsById.size()!=count) return false;
        for (int i=0;i<edges;++i) {
            const auto link=links.property(i);
            const auto slot=[&](const char *key) {
                return slotsById.value(link.property(key).property("id").toInt(),-1);
            };
            const int from=slot("source"), to=slot("target");
            if (from<0 || to<0) return false;
            springs.append({from,to,link.property("bias").toNumber(),link.property("strength").toNumber()});
        }
        const double force=state.property("flat").toBool() ? -30 : -60;
        double alpha=1;
        for (int n=0;n<steps;++n) {
            alpha-=alpha*.0228;
            const double charge=force*alpha;
            for (const auto &link:springs) {
                auto &a=points[link.from], &b=points[link.to];
                const double x=b.x+b.vx-a.x-a.vx, y=b.y+b.vy-a.y-a.vy, z=b.z+b.vz-a.z-a.vz;
                const double length=std::sqrt(x*x+y*y+z*z);
                const double d=length ? length : 1;
                const double f=(d-30)/d*alpha*link.strength;
                const double u=f*link.bias, v=f-u;
                b.vx-=x*u; b.vy-=y*u; b.vz-=z*u;
                a.vx+=x*v; a.vy+=y*v; a.vz+=z*v;
            }
            double cx=0,cy=0,cz=0;
            for (int i=0;i<count;++i) {
                auto &a=points[i];
                cx+=a.x; cy+=a.y; cz+=a.z;
                for (int j=0;j<i;++j) {
                    auto &b=points[j];
                    double x=b.x-a.x, y=b.y-a.y, z=b.z-a.z;
                    if (!x && !y && !z) x=1e-6;
                    const double l=x*x+y*y+z*z;
                    const double f=charge/(l<1 ? std::sqrt(l) : l);
                    a.vx+=x*f; a.vy+=y*f; a.vz+=z*f;
                    b.vx-=x*f; b.vy-=y*f; b.vz-=z*f;
                }
            }
            cx/=count; cy/=count; cz/=count;
            for (auto &p:points) {
                p.x+=(p.vx*=.6)-cx;
                p.y+=(p.vy*=.6)-cy;
                p.z+=(p.vz*=.6)-cz;
            }
        }
        for (int i=0;i<count;++i) {
            auto item=nodes.property(i);
            const auto &p=points.at(i);
            item.setProperty("x",p.x); item.setProperty("y",p.y); item.setProperty("z",p.z);
            item.setProperty("vx",p.vx); item.setProperty("vy",p.vy); item.setProperty("vz",p.vz);
        }
        state.setProperty("alpha",alpha);
        return true;
    }
};
