// Isolated double for the notification center. No prompts or OS deliveries.
#import <UserNotifications/UserNotifications.h>
#include "../garden-view/QuitAlerts.h"
#include <QCoreApplication>
#include <QTimer>

class TestOwner : public QObject {
    Q_OBJECT
public:
    bool ready=false;
    bool browserAvailable() const { return ready; }
    void setReady(bool value) {
        ready=value;
        emit browserChanged();
    }
signals:
    void browserChanged();
};

@interface CalendarCenter : NSObject
@property BOOL grant;
@property NSUInteger removals;
@property qint64 now;
@property qint64 resumeAt;
@property (strong) NSMutableArray<UNNotificationRequest *> *requests;
@property (strong) NSArray<NSString *> *cancelled;
@end
@implementation CalendarCenter
- (void)requestAuthorizationWithOptions:(UNAuthorizationOptions)options
                      completionHandler:(void (^)(BOOL, NSError *))reply {
    reply(self.grant,nil);
}
- (void)addNotificationRequest:(UNNotificationRequest *)request
         withCompletionHandler:(void (^)(NSError *))reply {
    [self.requests addObject:request];
    if (self.resumeAt) self.now=self.resumeAt;
    reply(nil);
}
- (void)removePendingNotificationRequestsWithIdentifiers:(NSArray<NSString *> *)identifiers {
    ++self.removals;
    self.cancelled=identifiers;
}
@end

static CalendarCenter *fixture;
static QList<qint64> clockChanges;
qint64 registrationSecond() {
    const auto now=fixture.now ? fixture.now : QDateTime::currentSecsSinceEpoch();
    if (!clockChanges.isEmpty()) fixture.now=clockChanges.takeFirst();
    return now;
}
UNUserNotificationCenter *alertCenter() {
    return (UNUserNotificationCenter *)fixture;
}

int main(int argc,char **argv) {
    @autoreleasepool {
        QCoreApplication app(argc,argv);
        fixture=[CalendarCenter new];
        fixture.requests=[NSMutableArray array];
        QuitAlerts alerts;
        const qint64 stamp=(qint64)[NSDate date].timeIntervalSince1970+3600;
        const QJsonArray times{1,stamp,stamp,stamp+1};
        alerts.schedule(times,false);
        if (fixture.requests.count) return 1;
        int phase=0;
        QObject::connect(&alerts,&QuitAlerts::changed,&app,[&] {
            if (alerts.state()=="requesting") return;
            if (phase==0 && alerts.state()=="denied") {
                alerts.schedule(times,false);
                if (fixture.requests.count) return app.exit(2);
                ++phase;
                fixture.grant=YES;
                alerts.toggle();
            } else if (phase==1 && alerts.state()=="enabled") {
                ++phase;
                alerts.schedule(times,false);
                if (fixture.requests.count!=2) return app.exit(3);
                // A failed start must leave the previous session's slots
                // pending. Retry can claim them once the profile opens.
                TestOwner owner;
                QuitAlerts reopened;
                reopened.connectOwner(owner);
                owner.setReady(false);
                if (fixture.removals || reopened.state()!="off") return app.exit(9);
                owner.setReady(true);
                // A handshake alone cannot arm the in-app deadlines. Even
                // a successful open may fail before the first Calendar read.
                if (fixture.removals) return app.exit(11);
                owner.setReady(false);
                reopened.calendarReady();
                if (fixture.removals) return app.exit(12);
                owner.setReady(true);
                if (fixture.removals) return app.exit(13);
                reopened.calendarReady();
                if (fixture.removals!=1 || fixture.cancelled.count!=32) return app.exit(4);
                reopened.calendarReady();
                owner.setReady(false);
                owner.setReady(true);
                reopened.calendarReady();
                if (fixture.removals!=1) return app.exit(10);
                for (int i=0;i<2;++i) {
                    auto request=fixture.requests[i];
                    auto trigger=(UNCalendarNotificationTrigger *)request.trigger;
                    // Check the calendar even on test hosts where a missing
                    // identifier would default to Gregorian and mask the bug.
                    auto parts=trigger.dateComponents;
                    if (![parts.calendar.calendarIdentifier isEqual:NSCalendarIdentifierGregorian] ||
                        !parts.timeZone || parts.timeZone.secondsFromGMT!=0) return app.exit(21);
                    if (![request.identifier isEqual:fixture.cancelled[i]] ||
                        trigger.repeats || trigger.nextTriggerDate.timeIntervalSince1970!=stamp+i ||
                        ![request.content.body isEqual:@"A timer or reminder is due."] ||
                        request.content.sound || request.content.userInfo.count) return app.exit(5);
                }
                QuitAlerts silent;
                silent.connectOwner(owner,true);
                owner.setReady(false);
                if (fixture.removals!=1) return app.exit(14);
                owner.setReady(true);
                if (fixture.removals!=2) return app.exit(15);
                const auto crossed=(qint64)[NSDate date].timeIntervalSince1970;
                // On a quick quit before Calendar takes ownership, a just-due
                // slot may already have fired. Never replay it.
                alerts.schedule({crossed},false,crossed-1);
                // The previous plan still owns this second when it passes
                // between preparing the replacement and retiring old slots.
                fixture.now=stamp;
                alerts.schedule({stamp},false);
                fixture.now=0;
                if (fixture.requests.count!=2 || fixture.removals!=2) return app.exit(17);
                alerts.connectOwner(owner);
                owner.setReady(true);
                alerts.schedule({},false);
                if (fixture.removals!=3) return app.exit(16);
                // After a successful handoff the same clock edge is safe:
                // one wake covers a crossed and an imminent deadline.
                alerts.schedule({crossed,crossed+1},false,crossed-1);
                if (fixture.requests.count!=3) return app.exit(18);
                auto imminent=fixture.requests.lastObject;
                auto wake=(UNCalendarNotificationTrigger *)imminent.trigger;
                auto calendar=[NSCalendar calendarWithIdentifier:NSCalendarIdentifierGregorian];
                auto target=[calendar dateFromComponents:wake.dateComponents];
                if (wake.repeats || target.timeIntervalSince1970<crossed+2 ||
                    imminent.content.sound || imminent.content.userInfo.count) return app.exit(19);
                alerts.schedule({crossed-30},false,crossed-31);
                if (fixture.requests.count!=3) return app.exit(20);

                // Sleep during the first submission. Never submit it again.
                // A wake at +22 is exactly 15 seconds after +7. A deadline
                // one second older must expire, even if a wake was deferred.
                for (const int offset : {6,7,21}) {
                    [fixture.requests removeAllObjects];
                    fixture.now=stamp-10;
                    fixture.resumeAt=stamp+20;
                    QJsonArray deadlines{stamp,stamp+offset};
                    if (offset==21) deadlines.append(stamp+22);
                    deadlines.append(stamp+30);
                    const bool sound=offset==7;
                    alerts.schedule(deadlines,sound);
                    const QList<qint64> expected=offset==6 ? QList<qint64>{stamp,stamp+30}
                                                           : QList<qint64>{stamp,stamp+22,stamp+30};
                    if (fixture.requests.count!=NSUInteger(expected.size())) return app.exit(22);
                    for (int i=0;i<expected.size();++i) {
                        auto request=fixture.requests[i];
                        auto trigger=(UNCalendarNotificationTrigger *)request.trigger;
                        if (trigger.nextTriggerDate.timeIntervalSince1970!=expected[i] ||
                            ![request.identifier isEqual:fixture.cancelled[i]] ||
                            trigger.repeats || (request.content.sound!=nil)!=sound ||
                            request.content.userInfo.count || ![request.content.title isEqual:@"Crux Garden"] ||
                            ![request.content.body isEqual:@"A timer or reminder is due."]) return app.exit(23);
                    }
                }
                [fixture.requests removeAllObjects];
                // The Mac wakes 20 seconds late, then corrects its clock
                // during registration. Both expired reminders stay skipped.
                // The one exactly 15 seconds old keeps its original date.
                fixture.resumeAt=0;
                fixture.now=stamp+20;
                clockChanges={stamp-10};
                alerts.schedule({stamp,stamp+4,stamp+5,stamp+30},false);
                auto first=(UNCalendarNotificationTrigger *)fixture.requests.firstObject.trigger;
                auto last=(UNCalendarNotificationTrigger *)fixture.requests.lastObject.trigger;
                if (fixture.requests.count!=2 || first.nextTriggerDate.timeIntervalSince1970!=stamp+5 ||
                    last.nextTriggerDate.timeIntervalSince1970!=stamp+30) return app.exit(24);
                [fixture.requests removeAllObjects];
                // Suspend or correct the clock while constructing the first
                // request, before it leaves Home. Never submit an elapsed
                // trigger or let its old time hide a distinct reminder.
                struct Jump { QList<int> clock,expected; };
                for (const Jump &jump : {
                    Jump{{-10,13},{15,30}},     // The first wake is exactly 15 seconds late.
                    Jump{{-10,14},{16,30}},     // Only a later reminder can still wake.
                    Jump{{-10,44},{}},          // Every deadline has expired.
                    Jump{{10,-10},{0,3,15,30}}, // A rollback separates two reminders.
                    Jump{{-10,5,20},{22,30}},   // Suspend again during the rebuild.
                }) {
                    for (int offset : jump.clock) clockChanges.append(stamp+offset);
                    fixture.now=clockChanges.takeFirst();
                    alerts.schedule({stamp,stamp+3,stamp+15,stamp+30},false);
                    if (!clockChanges.isEmpty() || fixture.requests.count!=NSUInteger(jump.expected.size()))
                        return app.exit(25);
                    for (int i=0;i<jump.expected.size();++i) {
                        auto request=fixture.requests[i];
                        auto trigger=(UNCalendarNotificationTrigger *)request.trigger;
                        if (trigger.nextTriggerDate.timeIntervalSince1970!=stamp+jump.expected[i] ||
                            ![request.identifier isEqual:fixture.cancelled[i]] ||
                            trigger.repeats || request.content.sound) return app.exit(26);
                    }
                    [fixture.requests removeAllObjects];
                }
                fixture.now=0;
                alerts.toggle();
            } else if (phase==2 && alerts.state()=="off") {
                alerts.schedule(times,false);
                app.exit(fixture.requests.count==0 ? 0 : 6);
            } else app.exit(7);
        });
        QTimer::singleShot(0,&alerts,&QuitAlerts::toggle);
        QTimer::singleShot(3000,&app,[]{ QCoreApplication::exit(8); });
        return app.exec();
    }
}

#include "MacAlertsCheck.moc"
