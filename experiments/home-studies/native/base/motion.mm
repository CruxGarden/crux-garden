#import <AppKit/AppKit.h>
bool reducedMotion() {
  return [[NSWorkspace sharedWorkspace] accessibilityDisplayShouldReduceMotion];
}
