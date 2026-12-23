#include "QuitAlerts.h"
#include "WindowsTray.h"
#include <utility>

QuitAlerts::~QuitAlerts()=default;

void QuitAlerts::toggle() {
    if (status=="enabled") status="off";
    else {
        calendarReady();
        status=reclaimed && WindowsTray::available() ? "enabled" : "denied";
    }
    emit changed();
}

bool QuitAlerts::reclaim() { return WindowsTray::takeOver(); }

void QuitAlerts::submit(const QuitSchedule &plan,bool sound) {
    if (!reclaimed || plan.wakeups.isEmpty()) return;
    WindowsTray::Queue queue;
    queue.earliest=plan.wakeups.first();
    queue.sound=sound;
    for (const auto time:plan.deadlines) queue.times.push_back(time.toInteger());
    WindowsTray::prepare(std::move(queue));
}
