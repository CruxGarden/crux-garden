#import <UserNotifications/UserNotifications.h>
#include "QuitAlerts.h"
#include <QCoreApplication>
#include <QPointer>
#include <QDebug>

#ifdef HOME_TEST_ALERT_CENTER
extern UNUserNotificationCenter *alertCenter();
extern qint64 registrationSecond();
#else
static qint64 registrationSecond() {
    return QDateTime::currentSecsSinceEpoch();
}
static UNUserNotificationCenter *alertCenter() {
    return [UNUserNotificationCenter currentNotificationCenter];
}
#endif

namespace {
constexpr int limit = 32;
NSString *slotName(int index) {
    return [NSString stringWithFormat:@"garden.crux.calendar.%d", index];
}
}

QuitAlerts::~QuitAlerts() = default;

bool QuitAlerts::reclaim() {
    // Only after taking the installation lock. Leave unrelated alerts alone.
    auto names = [NSMutableArray<NSString *> array];
    for (int i=0; i<limit; ++i) [names addObject:slotName(i)];
    [alertCenter() removePendingNotificationRequestsWithIdentifiers:names];
    return true;
}

void QuitAlerts::toggle() {
    if (status=="requesting") return;
    if (status=="enabled") {
        status="off";
        emit changed();
        return;
    }
    status="requesting";
    emit changed();
    QPointer<QuitAlerts> guard(this);
    [alertCenter()
        requestAuthorizationWithOptions:UNAuthorizationOptionSound|UNAuthorizationOptionAlert
        completionHandler:^(BOOL granted, NSError *error) {
            const bool ok=granted && !error;
            QMetaObject::invokeMethod(QCoreApplication::instance(),[guard,ok] {
                if (!guard) return;
                guard->status=ok ? "enabled" : "denied";
                emit guard->changed();
            },Qt::QueuedConnection);
        }];
}

void QuitAlerts::submit(const QuitSchedule &plan,bool sound) {
    // A clean export may arrive before the first successful Calendar read.
    // Clear leftover slots even when this shorter plan has no deadlines.
    const bool alreadyReclaimed=reclaimed;
    calendarReady();
    if (plan.wakeups.isEmpty()) return;
    // During a quick relaunch the old slots may have fired before removal.
    qint64 coveredThrough=alreadyReclaimed ? 0 : registrationSecond();
    auto calendar=[[NSCalendar alloc] initWithCalendarIdentifier:NSCalendarIdentifierGregorian];
    calendar.timeZone=[NSTimeZone timeZoneForSecondsFromGMT:0];
    auto center=alertCenter();
    auto content=[[UNMutableNotificationContent alloc] init];
    content.title=@"Crux Garden";
    content.body=@"A timer or reminder is due.";
    if (sound) content.sound=[UNNotificationSound defaultSound];
    auto group=dispatch_group_create();
    int index=0;
    qint64 latestObserved=0;
    const auto wakeFor=[&](qint64 at) {
        const auto now=registrationSecond();
        latestObserved=qMax(latestObserved,now);
        return quitWakeup(at,now,latestObserved);
    };
    const auto makeRequest=[&](qint64 stamp) {
        auto date=[NSDate dateWithTimeIntervalSince1970:stamp];
        auto parts=[calendar components:NSCalendarUnitYear|NSCalendarUnitMonth|NSCalendarUnitDay|
            NSCalendarUnitHour|NSCalendarUnitMinute|NSCalendarUnitSecond fromDate:date];
        // Otherwise the trigger interprets this Gregorian year in the
        // user's preferred calendar and may never find a matching date.
        parts.calendar=calendar;
        parts.timeZone=calendar.timeZone;
        auto trigger=[UNCalendarNotificationTrigger triggerWithDateMatchingComponents:parts repeats:NO];
        return [UNNotificationRequest requestWithIdentifier:slotName(index) content:content trigger:trigger];
    };
    for (const auto value : plan.deadlines) {
        const auto at=value.toInteger();
        if (at<=coveredThrough) continue;
        const auto stamp=wakeFor(at);
        if (!stamp) continue;
        auto request=makeRequest(stamp);
        // Sleep may span trigger construction. Rebuild an unsent request
        // once from the original deadline. Never submit a stale trigger
        // or keep shutdown waiting for an unstable clock.
        const auto verified=wakeFor(at);
        if (!verified) continue;
        if (verified!=stamp) {
            request=makeRequest(verified);
            if (wakeFor(at)!=verified) continue;
        }
        coveredThrough=verified;
        ++index;
        dispatch_group_enter(group);
        [center addNotificationRequest:request withCompletionHandler:^(NSError *error) {
            if (error) qWarning("macOS could not schedule a Calendar alert");
            dispatch_group_leave(group);
        }];
    }
    // Keep the profile lock through submission, but never hang a shutdown.
    if (dispatch_group_wait(group,dispatch_time(DISPATCH_TIME_NOW,NSEC_PER_SEC)))
        qWarning("Calendar alert submission timed out");
}
