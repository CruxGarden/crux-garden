#include "../garden-view/WindowsTray.h"

#ifdef _WIN32
#include <windows.h>
#endif

int main() {
    using namespace WindowsTray;
    Queue silent{{100,101,104,107,200},102,false};
    // Don't deliver early. Group coincident and late reminders.
    if (silent.next()!=102 || silent.take(101) || !silent.take(102) || silent.sound) return 1;
    if (silent.next()!=104 || silent.take(102) || !silent.take(108)) return 2;
    if (silent.next()!=200 || silent.take(216) || silent.next()!=0) return 3;
    Queue awake{{200,290,301},200,true};
    if (!awake.sound || !awake.take(305) || awake.take(305) || awake.next()!=0) return 4;
    Queue wake{{250},250,false};
    if (!wake.take(265) || wake.take(265)) return 5;
#ifdef _WIN32
    // A separate event per check. Never use the installed app's signal or shell.
    const auto name=L"Local\\CruxGarden.Test."+std::to_wstring(GetCurrentProcessId());
    Lease first, second;
    if (!first.acquire(name.c_str()) || !first.active()) return 6;
    if (second.acquire(name.c_str()) || first.active() || second.active()) return 7;
    first.release();
    if (!second.acquire(name.c_str()) || !second.active()) return 8;
    second.release();
    if (second.active()) return 9;
#endif
    return 0;
}
