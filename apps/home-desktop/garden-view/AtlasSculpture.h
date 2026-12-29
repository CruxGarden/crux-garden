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
        // The same flared span, curled lip and translucent gills as
        // home-scene/plasma.frag's veil, projected here as ribbons in 3D.
        // Each edge catches light. Only the free end responds to the breeze.
        const auto rim=[&](auto curve,int count=36) {
            line(count,curve,5,.09);
            line(count,curve,1.45,.9);
            line(count,curve,.54,.68,true);
        };
        const auto veil=[&](float angle,float length,float span,float seed,V root) {
            const float c=std::cos(angle),s=std::sin(angle);
            const float wave=std::sin(phase+seed);
            const auto surface=[&](float u,float t){
                const float lip=1-.24f*u*u+.12f*std::sin(3.5f*u+2.2f+seed+.32f*wave)
                              +.137f*u+.027f*std::sin(8*u+seed);
                const float y=t*lip;
                const float fold=3.5f*u+2.2f*y+seed+.32f*wave;
                const float x=span*((u+.11f*std::sin(fold))*(.031f+.21f*y+.85f*y*y)
                              +.31f*wave*y*y+.08f*y*std::sin(4*y+seed));
                const float depth=span*y*(.56f*std::sin(fold)+.12f*std::cos(8*u-3*y+seed));
                return root+V(x*c+length*y*s,x*s-length*y*c,depth);
            };
            const int threads=width()>120 ? 36 : 16;
            for(int i=0;i<=threads;i++) {
                const float u=2.f*i/threads-1;
                const auto vein=[&](float t){return surface(u,t);};
                if(i==0 || i==threads) rim(vein,18);
                else line(16,vein,.95,.17+.14*std::cos(3.5f*u+seed+.32f*wave));
            }
            rim([&](float f){return surface(f*2-1,1);});
        };
        if(tool=="website") {
            model.rotate(-21,0,0,1);
            model.rotate(10,1,0,0);
            // A softly ribbed seed globe. The orbit remains legible when small.
            for(int i=0;i<22;i++) {
                const float a=i*pi/22+phase*.48f;
                line(68,[&](float f){
                    const float v=f*2*pi;
                    const float r=43+2.8f*std::sin(6*a+2*v+.4f*std::sin(phase));
                    const float curl=a+.22f*std::sin(v+phase*.52f);
                    return V(r*std::cos(v)*std::cos(curl),43*std::sin(v),r*std::cos(v)*std::sin(curl));
                },.94,i%4==0?.92:.37);
            }
            for(int i=-4;i<=4;i+=2) {
                const float a=i*pi/12;
                line(68,[&](float f){return V(43*std::cos(a)*std::cos(2*pi*f),43*std::sin(a),43*std::cos(a)*std::sin(2*pi*f));},1,.39);
            }
            rim([&](float f){
                const float a=2*pi*f,r=43+1.4f*std::sin(a*4+phase);
                return V(r*std::cos(a),43*std::sin(a),1);
            },72);
            const auto orbit=[&](float f){return V(63*std::cos(f*2*pi),8*std::sin(f*2*pi),63*std::sin(f*2*pi));};
            line(84,orbit,5,.2,true);
            line(84,orbit,1.18,1,true);
            bead(orbit(.09f+phase/(2*pi)),3.8);
        } else if(tool=="file") {
            model.rotate(42+9*std::sin(2*phase),0,0,1);
            veil(-.12f,87,24,.4f,{0,34,0});
            veil(.16f,78,20,2.75f,{0,34,1});
            line(30,[](float t){return V(2-23*t+27*t*t,62-120*t,4);},1.7,1,true);
            bead({2,62,4},2.8f+1.2f*std::sin(phase*3));
        } else if(tool=="quiz") {
            for(int i=0;i<36;i++) {
                const float f=i*2*pi/36, d=9*std::sin(f), z=10*std::cos(f);
                line(44,[&](float t){
                    const float a=pi+t*1.43f*pi;
                    const float r=28+d*(.15f+.85f*t)+4*(1-t)*std::sin(3*a+f+phase);
                    return V(r*std::cos(a),-19+r*std::sin(a),z);
                },1.1,i%9==0?.94:.34);
                line(20,[&](float t){
                    const float u=1-t;
                    return V(6.11f*u*u+26*t*u+d*(.22f*u-.64f*t),8.33f+16*t+d*.976f*u*u,z);
                },1.1,i%9==0?.94:.34);
            }
            bead({0,44+4*std::sin(3*phase),2},8);
        } else if(tool=="art") {
            static const char *wing[]={"100000","111000","111100","111110","011111","001111","000111","001111","011110","111100","011000","010000"};
            // Each pair of wings shares a hinge. Brief beats settle into a glide.
            const float beat=.5f+.5f*std::cos(phase*3+.4f*std::sin(phase*2));
            const float fold=.08f+.92f*beat*beat*(.76f+.24f*std::cos(phase*2));
            for(int side:{-1,1}) {
                const auto body=model;
                model.rotate(-side*fold*180/pi,0,1,0);
                veil(side*.95f,54,21,1.2f,{0,-3,0});
                veil(side*2.22f,40,18,3.1f,{0,2,1});
                model=body;
            }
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
                p->setOpacity(.26+((x*3+y*7)%5)*.1);
                p->drawPolygon(QPolygonF{a,b,c,d});
            }
            p->setOpacity(1);
            bead({0,-5,8},3);
        } else if(tool=="mood" || tool=="photos" || tool=="folder") {
            const bool flower=tool=="mood";
            const V socket(0,flower?18:9,0);
            const float lean=.08f*std::sin(phase);
            rim([&](float t){
                return socket+V((7+4*lean)*std::sin(t*pi*1.4f),t*(56-socket.y()),0);
            },20);
            veil(-.68f+lean,flower?64:44,23,.39f,socket);
            veil(.09f+lean,flower?65:40,28,2.27f,socket);
            veil(.91f+lean,flower?68:52,19,4.8f,socket);
            if(flower) veil(-.13f+lean,50,24,4.7f,socket);
            bead(socket,4);
        } else if(tool=="settings") {
            const int petals=10;
            for(int i=0;i<petals;i++) {
                const float a=i*2*pi/petals+phase*.32f;
                const float r=37;
                for(int j=0;j<5;j++) line(44,[&](float t){
                    const float along=r+(53-r-j*1.8f)*std::cos(2*pi*t);
                    const float across=(14-j)*std::sin(2*pi*t);
                    return V(along*std::cos(a)-across*std::sin(a),along*std::sin(a)+across*std::cos(a),
                             across+8*std::cos(t*2*pi+phase*2));
                },1.55,.8);
            }
            bead({0,0,4},10);
        } else if(tool=="app") {
            // Four rounded keys with a pearl suspended over the active key.
            model.rotate(-12,1,0,0);
            for(int x:{-1,1}) for(int y:{-1,1}) {
                const float z=7*std::sin(phase+x*1.7f+y);
                const auto curve=[](float v){return std::copysign(std::sqrt(std::abs(v)),v);};
                for(int j=0;j<7;j++) {
                    const float w=22-j*1.25f;
                    line(52,[&](float t){
                        return V(27*x+w*curve(std::cos(t*2*pi)),27*y+w*curve(std::sin(t*2*pi)),z+j);
                    },j ? 1.1 : 2.6,j ? .44 : 1);
                }
                if(x==1 && y==-1) bead({27,-27,z+10},9);
            }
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
                        47*(f-.5f)*power+4*std::sin(phase+5*t)*power);
                },j%18==0?1.7:.85,j%18==0?1:.32);
            }
        }
    }
};
