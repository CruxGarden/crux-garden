#pragma once

#include <cstdint>
#include <string>
#include <vector>

// The tray gets only deadlines and mute state. No profile, labels or API.
namespace WindowsTray {
using Second = std::int64_t;
struct Queue {
    std::vector<Second> times;
    Second earliest = 0;
    bool sound = false;

    Second next() const {
        if (times.empty()) return 0;
        return times.front()<earliest ? earliest : times.front();
    }

    bool take(Second now) {
        if (now<next() || times.empty()) return false;
        auto first=times.begin();
        bool fresh=false;
        while (first!=times.end() && *first<=now) {
            fresh=*first>=now-15;
            ++first;
        }
        times.erase(times.begin(),first);
        return fresh;
    }
};

#ifdef _WIN32
// Hold a cancellation event from the first verified Calendar snapshot
// through shutdown. Reopening during teardown also cancels a pending tray.
class Lease {
    void *event=nullptr;
public:
    Lease()=default;
    Lease(const Lease &)=delete;
    Lease &operator=(const Lease &)=delete;
    ~Lease() { release(); }
    void release();
    bool acquire(const wchar_t *name);
    bool active() const;
    void *handle() const { return event; }
};
#endif

bool takeOver();
bool available();
void prepare(Queue plan);
void run();
}
