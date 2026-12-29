#pragma once
#include <QQuickPaintedItem>
#include <QPainter>
#include <QPainterPath>
#include <QMatrix4x4>
#include <algorithm>
#include <array>
#include <cmath>

// Small projected models for the tool carousel. Use the same projection in
// the accelerated scene and the software renderer used on low-end devices.
class AtlasSculpture : public QQuickPaintedItem {
    Q_OBJECT
    QString tool;
    float yaw=0, phase=0;
    std::array<QColor,5> ink;
public:
    Q_INVOKABLE void pose(const QString &name,float angle,float t,const QVariantList &palette) {
        if (palette.size()!=5) return;
        tool=name;
        yaw=angle;
        phase=t;
        for(int i=0;i<5;i++) ink[i]=palette[i].value<QColor>();
        update();
    }

    void paint(QPainter *p) override {
        if (tool.isEmpty()) return;
        p->setRenderHint(QPainter::Antialiasing);
        p->translate(width()/2,height()/2);
        p->scale(width()/160,height()/160);
        constexpr float pi=3.14159265f;
        using V=QVector3D;
        QMatrix4x4 model;
        model.rotate(yaw,0,1,0);
        model.rotate(6*std::cos(phase),1,0,0);
        const auto project=[](V v){
            const float zoom=335/(335-v.z());
            return QPointF(v.x()*zoom,v.y()*zoom);
        };
        QLinearGradient band(-49,38,46,-51);
        for(int i=0;i<4;i++) band.setColorAt(i/3.,ink[i]);
        const auto glow=[&](QPointF center,double radius,QColor color,double power) {
            QRadialGradient light(center,radius);
            color.setAlphaF(power);
            light.setColorAt(0,color);
            color.setAlpha(0);
            light.setColorAt(1,color);
            p->setBrush(light);
            p->setPen(Qt::NoPen);
            p->drawEllipse(center,radius,radius);
        };
        glow({},79,ink[1],.26);
        const auto bead=[&](V point,double r){
            const auto center=project(model.map(point));
            glow(center,r*5,ink[4],.64);
            QRadialGradient light(center,r,center-QPointF(.35*r,.4*r));
            light.setColorAt(0,Qt::white);
            light.setColorAt(.7,ink[4]);
            light.setColorAt(1,ink[1].lighter(140));
            p->setBrush(light);
            p->drawEllipse(center,r,r);
        };
        // Sample in model space. Separate front and back strokes make the
        // far side visible through the near surface, like Gyro's rings.
        const auto line=[&](int n,auto curve,double size,double opacity,bool accent=false) {
            QPainterPath front,back;
            auto last=model.map(curve(0.f));
            for(int i=1;i<=n;i++) {
                const auto next=model.map(curve(float(i)/n));
                auto &path=(last.z()+next.z()<0 ? back : front);
                if(path.isEmpty() || path.currentPosition()!=project(last)) path.moveTo(project(last));
                path.lineTo(project(next));
                last=next;
            }
            const QPen pen(accent?QBrush(ink[4]):QBrush(band),size,Qt::SolidLine,Qt::RoundCap,Qt::RoundJoin);
            p->setOpacity(opacity*.43);
            p->strokePath(back,pen);
            p->setOpacity(opacity);
            p->strokePath(front,pen);
            p->setOpacity(1);
        };
        if(tool=="website") {
            model.rotate(-21,0,0,1);
            model.rotate(10,1,0,0);
            for(int i=0;i<12;i++) {
                const float a=i*pi/12+phase;
                line(68,[&](float f){
                    const float v=f*2*pi;
                    return V(43*std::cos(v)*std::cos(a),43*std::sin(v),43*std::cos(v)*std::sin(a));
                },.92,.87);
            }
            for(int i=-5;i<=5;i++) {
                const float a=i*pi/12;
                line(68,[&](float f){return V(43*std::cos(a)*std::cos(2*pi*f),43*std::sin(a),43*std::cos(a)*std::sin(2*pi*f));},1,.8);
            }
            const auto orbit=[&](float f){return V(63*std::cos(f*2*pi),8*std::sin(f*2*pi),63*std::sin(f*2*pi));};
            line(84,orbit,5,.2,true);
            line(84,orbit,1.18,1,true);
            bead(orbit(.09f+phase/(2*pi)),3.8);
        } else if(tool=="file") {
            model.rotate(42+9*std::sin(2*phase),0,0,1);
            for(int i=0;i<54;i++) for(int side:{-1,1}) {
                const float f=i/53.f, bend=std::sin(pi*f), x=side*(29*bend+6*(1-f));
                line(12,[&](float t){
                    return V(-4*bend+t*x+8*t*t*f,33-85*f-t*(23*bend+6),(13+6*std::cos(3*phase+f*pi))*std::sin(pi*t)*bend+2*t);
                },1,i%11==0?.98:.66);
            }
            line(30,[](float t){return V(2-23*t+27*t*t,62-120*t,4);},1.7,1,true);
            bead({2,62,4},2.8f+1.2f*std::sin(phase*3));
        } else if(tool=="quiz") {
            for(int i=0;i<36;i++) {
                const float f=i*2*pi/36, d=9*std::sin(f), z=10*std::cos(f);
                line(44,[&](float t){
                    const float a=pi+t*1.43f*pi;
                    return V((28+d)*std::cos(a),-19+(28+d)*std::sin(a),z);
                },1,.7);
                line(20,[&](float t){
                    const float u=1-t;
                    return V(6.11f*u*u+26*t*u+d*(.22f*u-.64f*t),8.33f+16*t+d*.976f*u*u,z);
                },1,.8);
            }
            bead({0,44+4*std::sin(3*phase),2},8);
        } else if(tool=="art") {
            static const char *wing[]={"100000","111000","111100","111110","011111","001111","000111","001111","011110","111100","011000","010000"};
            // Each pair of wings shares a hinge. Brief beats settle into a glide.
            const float beat=.5f+.5f*std::cos(phase*6+.6f*std::sin(phase*2));
            const float fold=.08f+.92f*beat*beat*(.76f+.24f*std::cos(phase*2));
            for(int side:{-1,1}) for(int y=0;y<12;y++) for(int x=0;x<6;x++) {
                if(wing[y][x]=='0') continue;
                auto point=[&](float dx,float dy,float dz){
                    const float u=(5.95f-x)*8+dx;
                    return project(model.map(V{side*u*std::cos(fold),(y-5.6f)*8+dy,u*std::sin(fold)+dz}));
                };
                const auto a=point(-3.5,-3.5,2),b=point(3.5,-3.5,2),c=point(3.5,3.5,2),d=point(-3.5,3.5,2);
                p->setBrush(band);
                p->setOpacity(.32);
                p->drawPolygon(QPolygonF{b,c,point(3.5,3.5,-3),point(3.5,-3.5,-3)});
                p->setOpacity(.62+((x*3+y*7)%5)*.09);
                p->drawPolygon(QPolygonF{a,b,c,d});
            }
            p->setOpacity(1);
            bead({0,-5,8},3);
        } else if(tool=="mood" || tool=="photos" || tool=="settings") {
            const int petals=tool=="settings"?10:7;
            for(int i=0;i<petals;i++) {
                const float a=i*2*pi/petals+phase*.32f;
                const float r=tool=="settings" ? 37 : 28;
                for(int j=0;j<5;j++) line(44,[&](float t){
                    const float along=r+(53-r-j*1.8f)*std::cos(2*pi*t);
                    const float across=(14-j)*std::sin(2*pi*t);
                    return V(along*std::cos(a)-across*std::sin(a),along*std::sin(a)+across*std::cos(a),
                             across+8*std::cos(t*2*pi+phase*2));
                },1.55,.8);
            }
            bead({0,0,4},10);
        } else if(tool=="gyro") {
            for(int i=0;i<3;i++) {
                auto ring=model;
                model.rotate(i*60+phase*15,0,0,1);
                model.rotate(i==0 ? 8 : 62,1,0,0);
                line(80,[&](float t){return V((48-i*5)*std::cos(t*2*pi),(48-i*5)*std::sin(t*2*pi),0);},3,1);
                model=ring;
            }
            bead({0,0,0},11);
        } else if(tool!="music") {
            model.rotate(-23,1,0,0);
            model.rotate(36,0,1,0);
            const int layers=tool=="library"?3:1;
            const float h=layers==1 ? 30 : 7;
            for(int i=0;i<layers;i++) {
                const float center=(i-(layers-1)*.5f)*24;
                for(int side:{-1,1}) for(int j=0;j<=8;j++) {
                    const float level=center+h*(j/4.f-1);
                    const float edge=j==0 || j==8 ? 1 : .35f;
                    line(1,[&](float t){return V(66*t-33,level,33*side);},1.3,edge);
                    line(1,[&](float t){return V(33*side,level,66*t-33);},1.3,edge);
                }
                for(int x:{-1,1}) for(int z:{-1,1})
                    line(1,[&](float t){return V(x*33,center+h*(t*2-1),z*33);},1.5,1,true);
            }
            if(layers==1) bead({0,0,0},8);
        } else {
            for(int j=0;j<=36;j++) {
                const float f=j/36.f;
                line(74,[&](float t){
                    const float x=-64+128*t, power=4*t*(1-t);
                    return V(x,power*(36*std::sin(.086f*x+3.6f*f+phase*3)+14*std::sin(.15f*x-2*f-phase*2)),
                        47*(f-.5f)*power);
                },j%18==0?1.5:.92,j%18==0?1:.68);
            }
        }
    }
};
