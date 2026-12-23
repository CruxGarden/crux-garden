// Isolated double for the notification center. No prompts or OS deliveries.
#import <UserNotifications/UserNotifications.h>
#include "../garden-view/MacAlerts.h"
#include <QCoreApplication>
#include <QTimer>

@interface CalendarCenter : NSObject
@property BOOL grant;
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
    reply(nil);
}
- (void)removePendingNotificationRequestsWithIdentifiers:(NSArray<NSString *> *)identifiers {
    self.cancelled=identifiers;
}
@end

static CalendarCenter *fixture;
UNUserNotificationCenter *alertCenter() {
    return (UNUserNotificationCenter *)fixture;
}

int main(int argc,char **argv) {
    @autoreleasepool {
        QCoreApplication app(argc,argv);
        fixture=[CalendarCenter new];
        fixture.requests=[NSMutableArray array];
        MacAlerts alerts;
        const qint64 stamp=(qint64)[NSDate date].timeIntervalSince1970+3600;
        const QJsonArray times{1,stamp,stamp,stamp+1};
        alerts.schedule(times,false);
        if (fixture.requests.count) return 1;
        int phase=0;
        QObject::connect(&alerts,&MacAlerts::changed,&app,[&] {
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
                alerts.reclaim();
                if (fixture.cancelled.count!=32) return app.exit(4);
                for (int i=0;i<2;++i) {
                    auto request=fixture.requests[i];
                    auto trigger=(UNCalendarNotificationTrigger *)request.trigger;
                    if (![request.identifier isEqual:fixture.cancelled[i]] ||
                        trigger.repeats || trigger.nextTriggerDate.timeIntervalSince1970!=stamp+i ||
                        ![request.content.body isEqual:@"A timer or reminder is due."] ||
                        request.content.sound || request.content.userInfo.count) return app.exit(5);
                }
                alerts.toggle();
            } else if (phase==2 && alerts.state()=="off") {
                alerts.schedule(times,false);
                app.exit(fixture.requests.count==2 ? 0 : 6);
            } else app.exit(7);
        });
        QTimer::singleShot(0,&alerts,&MacAlerts::toggle);
        QTimer::singleShot(3000,&app,[]{ QCoreApplication::exit(8); });
        return app.exec();
    }
}
