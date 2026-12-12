#import <AppKit/AppKit.h>
bool reducedMotion() {
  return [[NSWorkspace sharedWorkspace] accessibilityDisplayShouldReduceMotion];
}

void preventNap() {
    static id token=[[NSProcessInfo processInfo] beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep reason:@"Measure real-time animation while display is locked"];
    (void)token;
}
