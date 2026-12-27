// Check the same inventory gate used by Qt before it calls BlueZ.
#include "../../ControllerDevices.h"

int main() {
    using namespace ControllerDevices;
    const QString id="/org/bluez/hci0/dev_00_00_00_00_00_02";
    auto row=QJsonObject{{"id",id},{"name","Controller"},{"paired",false},{"connected",false}};
    auto inventory=[](QJsonArray rows) {
        return reply({{"state","ready"},{"devices",rows}});
    };
    auto accepts=[&](const QVariantMap &snapshot,const QString &action) {
        return allowed(snapshot, {{"action",action},{"id",id}});
    };
    if (!allowed({},{{"action","list"}}) || allowed({},{{"action","scan"}}) ||
        !allowed(result("off"),{{"action","powerOn"}}) ||
        allowed(result("off"),{{"action","powerOn"},{"id",id}})) return 1;
    auto available=inventory({row});
    if (!allowed(available,{{"action","scan"}}) || !accepts(available,"pair") ||
        accepts(available,"connect") || accepts(available,"forget") ||
        allowed(available,{{"action","pair"},{"id",id+"0"}}) ||
        allowed(available,{{"action","pair"},{"id",id},{"trusted",true}})) return 2;
    row["paired"]=true;
    auto saved=inventory({row});
    if (accepts(saved,"pair") || accepts(saved,"disconnect") ||
        !accepts(saved,"connect") || !accepts(saved,"forget")) return 3;
    row["connected"]=true;
    auto connected=inventory({row});
    if (!accepts(connected,"disconnect") || accepts(connected,"forget") ||
        accepts(connected,"pair") || accepts(connected,"connect") || accepts(connected,"trust")) return 4;
    if (inventory({row,row})!=result("unavailable")) return 5;
    row["name"]="bad\u202e";
    if (inventory({row})!=result("unavailable")) return 6;
    row["name"]="Controller";
    row["id"]=id+"/extra";
    if (inventory({row})!=result("unavailable")) return 7;
    row["id"]=id;
    row["connected"]="yes";
    if (inventory({row})!=result("unavailable")) return 8;
    return 0;
}
