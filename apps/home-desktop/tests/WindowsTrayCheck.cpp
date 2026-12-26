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
    // The first shell request spans the next deadline. Returning from
    // that call must not start a second wait based on the pre-call clock.
    Queue delayed{{100,120,121,180},100,false};
    Second wall=100;
    int sent=0;
    bool audible=false;
    const auto clock=[&] { return wall; };
    const auto active=[] { return true; };
    const auto send=[&](bool sound) {
        ++sent;
        audible|=sound;
        if (sent==1) wall=122;
    };
    const auto wait=delayed.dispatch(clock,active,send);
    wall+=wait/1000;
    delayed.dispatch(clock,active,send);
    delayed.dispatch(clock,active,send);
    if (sent!=2 || audible || wait!=0 || delayed.next()!=180) return 10;

    wall=179;
    if (delayed.dispatch(clock,active,send)!=1000 || sent!=2) return 13;

    // Simulate resuming seven seconds after expiry. Windows relative
    // waits exclude sleep, so the original timeout may still be pending.
    Queue sleeping{{250},250,true};
    wall=100;
    const auto timeout=sleeping.dispatch(clock,active,send);
    if (sent!=2 || timeout!=5000) return 11;
    wall=257+timeout/1000;
    sleeping.dispatch(clock,active,send);
    sleeping.dispatch(clock,active,send);
    if (sent!=3 || !audible || sleeping.next()) return 12;

    // Pause between observing a due slot and submitting to the shell.
    // A newer reminder crossed before submission shares a single alert.
    struct Pause { Second first, resumed, other; int expected; Second next; };
    for (const auto pause : {Pause{100,116,180,0,180}, Pause{100,115,180,1,180},
                             Pause{100,99,180,0,100}, Pause{116,115,180,0,180},
                             Pause{100,108,107,1,200}, Pause{100,119,118,1,200}}) {
        Queue interrupted{{100,pause.other,200},100,false};
        int deliveries=0;
        wall=pause.first;
        const auto check=[&] { wall=pause.resumed; return true; };
        bool rang=false;
        const auto submit=[&](bool sound) { ++deliveries; rang|=sound; };
        interrupted.dispatch(clock,check,submit);
        if (deliveries!=pause.expected || rang || interrupted.next()!=pause.next) return 14;
        interrupted.dispatch(clock,active,submit);
        if (deliveries!=pause.expected || rang) return 15;
        if (pause.next==100) {
            wall=100;
            interrupted.dispatch(clock,active,submit);
            interrupted.dispatch(clock,active,submit);
            if (deliveries!=1 || rang || interrupted.next()!=pause.other) return 16;
        }
    }
    // The shell returns after sleep with one expired slot and one exactly
    // 15 seconds old. The clock is corrected before the next dispatch.
    // Never revive the expired slot, even if it appears upcoming again.
    for (const Second corrected : {100,101}) {
        Queue resumed{{100,101,102,300},100,false};
        wall=100;
        int delivered=0;
        const auto submit=[&](bool) { if (++delivered==1) wall=117; };
        resumed.dispatch(clock,active,submit);
        wall=corrected;
        resumed.dispatch(clock,active,submit);
        if (delivered!=1 || resumed.next()!=102) return 18;
        wall=102;
        resumed.dispatch(clock,active,submit);
        resumed.dispatch(clock,active,submit);
        if (delivered!=2 || resumed.next()!=300) return 19;
    }

    // A verified reopen during the check retires this tray.
    Queue cancelled{{100,102},100,true};
    wall=100;
    const auto reopened=[&] { wall=102; return false; };
    if (cancelled.dispatch(clock,reopened,send)!=0 || sent!=3) return 17;

    // The old tray was paused after checking its lease. Home reopened
    // before the tray resumed to claim a still-fresh reminder.
    for (const Second resumed : {100,102}) {
        Queue prior{{100,102,300},100,true};
        bool owner=true;
        int samples=0;
        const auto resume=[&] {
            if (++samples==1) return Second{100};
            owner=false;
            return resumed;
        };
        const auto ownsTray=[&] { return owner; };
        const auto remaining=prior.dispatch(resume,ownsTray,send);
        if (sent!=3) return 20;
        if (remaining!=0) return 21;
    }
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
