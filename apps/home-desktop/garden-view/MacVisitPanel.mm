#import <AppKit/AppKit.h>
#import <AVFoundation/AVFoundation.h>
#import <WebKit/WebKit.h>

#include "MacVisitPanel.h"
#include <QGuiApplication>
#include <QTimer>
#include <QRegularExpression>

namespace {
bool deviceAvailable(AVMediaType type) {
    const auto status=[AVCaptureDevice authorizationStatusForMediaType:type];
    return status==AVAuthorizationStatusAuthorized || status==AVAuthorizationStatusNotDetermined;
}
bool ownerRoot(NSURL *url,NSInteger port) {
    return [url.scheme isEqualToString:@"http"] && [url.host isEqualToString:@"127.0.0.1"] &&
           url.port.integerValue==port && [url.path isEqualToString:@"/"] &&
           !url.user && !url.password && !url.query;
}
}

// No context menu that could open a link, save the page or copy its URL.
@interface HomeVisitView : WKWebView
@end
@implementation HomeVisitView
- (NSMenu *)menuForEvent:(NSEvent *)event { return nil; }
@end

@interface HomeVisitDelegate : NSObject <WKNavigationDelegate,WKUIDelegate,WKScriptMessageHandler>
@property (nonatomic,weak) WKWebView *view;
@property (nonatomic) NSInteger port;
@property (nonatomic) BOOL started;
@property (nonatomic) BOOL accepted;
@property (nonatomic) BOOL ready;
@property (nonatomic,strong) NSOpenPanel *picker;
@property (nonatomic,copy) void (^finish)(BOOL browser);
@end

@implementation HomeVisitDelegate
- (BOOL)trusted:(WKSecurityOrigin *)origin {
    return [origin.protocol isEqualToString:@"http"] && [origin.host isEqualToString:@"127.0.0.1"] &&
           origin.port==self.port;
}
- (BOOL)current:(WKWebView *)view frame:(WKFrameInfo *)frame {
    return view && view==self.view && self.accepted && frame.mainFrame && [self trusted:frame.securityOrigin] &&
           ownerRoot(view.URL,self.port);
}
- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))decision {
    // Only the one initial top-level request from native code. No reload,
    // redirects, child frames, new windows, downloads or other routes.
    const BOOL allow=view==self.view && !self.started && action.targetFrame.mainFrame &&
        [action.request.HTTPMethod isEqualToString:@"GET"] && ownerRoot(action.request.URL,self.port);
    if (allow) self.started=YES;
    decision(allow ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (void)webView:(WKWebView *)view decidePolicyForNavigationResponse:(WKNavigationResponse *)response
    decisionHandler:(void (^)(WKNavigationResponsePolicy))decision {
    NSHTTPURLResponse *http=[response.response isKindOfClass:NSHTTPURLResponse.class] ?
        (NSHTTPURLResponse *)response.response : nil;
    const BOOL allow=view==self.view && self.started && !self.accepted && response.forMainFrame &&
        http.statusCode==200 && [http.MIMEType isEqualToString:@"text/html"] && ownerRoot(http.URL,self.port);
    if (allow) self.accepted=YES;
    decision(allow ? WKNavigationResponsePolicyAllow : WKNavigationResponsePolicyCancel);
}
- (void)webView:(WKWebView *)view didReceiveServerRedirectForProvisionalNavigation:(WKNavigation *)navigation {
    if (view==self.view && self.finish) self.finish(NO);
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {
    if (view==self.view && self.finish) self.finish(!self.ready);
}
- (void)webView:(WKWebView *)view didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    if (view==self.view && !self.ready && self.finish) self.finish(error.code!=NSURLErrorCancelled);
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if (![self current:message.webView frame:message.frameInfo] || ![message.name isEqualToString:@"visitPane"] ||
        ![message.body isKindOfClass:NSString.class]) return;
    if ([message.body isEqualToString:@"ready"]) self.ready=YES;
    else if (self.ready && self.finish) {
        if ([message.body isEqualToString:@"close"]) self.finish(NO);
        else if ([message.body isEqualToString:@"browser"]) self.finish(YES);
    }
}
- (void)webView:(WKWebView *)view requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)origin
    initiatedByFrame:(WKFrameInfo *)frame type:(WKMediaCaptureType)type
    decisionHandler:(void (^)(WKPermissionDecision))decision {
    const BOOL mic=type==WKMediaCaptureTypeMicrophone || type==WKMediaCaptureTypeCameraAndMicrophone;
    const BOOL camera=type==WKMediaCaptureTypeCamera || type==WKMediaCaptureTypeCameraAndMicrophone;
    const BOOL ask=(mic || camera) && self.ready && [self current:view frame:frame] && [self trusted:origin] &&
        view.window.keyWindow && !view.hiddenOrHasHiddenAncestor && !self.picker &&
        (!mic || deviceAvailable(AVMediaTypeAudio)) && (!camera || deviceAvailable(AVMediaTypeVideo));
    // A matched origin is not a grant. WebKit and macOS still ask the person
    // after Visit's own call and device choices. Never silently grant capture.
    decision(ask ? WKPermissionDecisionPrompt : WKPermissionDecisionDeny);
}
- (void)webView:(WKWebView *)view runOpenPanelWithParameters:(WKOpenPanelParameters *)parameters
    initiatedByFrame:(WKFrameInfo *)frame completionHandler:(void (^)(NSArray<NSURL *> *))completion {
    if (!self.ready || ![self current:view frame:frame] || !view.window.keyWindow ||
        view.hiddenOrHasHiddenAncestor || self.picker || parameters.allowsDirectories) {
        completion(nil);
        return;
    }
    NSOpenPanel *panel=NSOpenPanel.openPanel;
    panel.canChooseDirectories=NO;
    panel.canChooseFiles=YES;
    panel.allowsMultipleSelection=parameters.allowsMultipleSelection;
    self.picker=panel;
    [panel beginSheetModalForWindow:view.window completionHandler:^(NSModalResponse result) {
        const BOOL valid=result==NSModalResponseOK && self.picker==panel && [self current:view frame:frame];
        self.picker=nil;
        completion(valid ? panel.URLs : nil);
    }];
}
@end

struct MacVisitPanel::Page {
    HomeVisitDelegate *delegate=[HomeVisitDelegate new];
    HomeVisitView *view=nil;
    QTimer startup;
    ~Page() {
        NSWindow *window=view.window;
        NSResponder *focus=window.firstResponder;
        const BOOL restore=[focus isKindOfClass:NSView.class] && [(NSView *)focus isDescendantOf:view];
        NSView *parent=view.superview;
        delegate.finish=nil;
        delegate.view=nil;
        [delegate.picker cancel:nil];
        [view.configuration.userContentController removeScriptMessageHandlerForName:@"visitPane"];
        view.navigationDelegate=nil;
        view.UIDelegate=nil;
        [view stopLoading];
        [view setCameraCaptureState:WKMediaCaptureStateNone completionHandler:nil];
        [view setMicrophoneCaptureState:WKMediaCaptureStateNone completionHandler:nil];
        [view setAllMediaPlaybackSuspended:YES completionHandler:nil];
        [view removeFromSuperview];
        if (restore && parent.window==window) [window makeFirstResponder:parent];
    }
};

MacVisitPanel::MacVisitPanel() = default;
MacVisitPanel::~MacVisitPanel() = default;
bool MacVisitPanel::active() const { return bool(page); }
void MacVisitPanel::close() {
    if (!page) return;
    page.reset();
    emit changed();
}

void MacVisitPanel::attach(QWindow *window) {
    if (host || !window || QGuiApplication::platformName()!="cocoa") return;
    dock=window->property("conversations").value<QObject *>();
    if (!dock || window->metaObject()->indexOfSignal("visitPaneAllowedChanged()")<0 ||
        dock->metaObject()->indexOfSignal("visitWidthChanged()")<0) return;
    host=window;
    connect(host,SIGNAL(visitPaneAllowedChanged()),this,SLOT(layout()));
    connect(dock,SIGNAL(visitWidthChanged()),this,SLOT(layout()));
    connect(host,&QWindow::widthChanged,this,&MacVisitPanel::layout);
    connect(host,&QWindow::heightChanged,this,&MacVisitPanel::layout);
    connect(host,&QWindow::visibilityChanged,this,&MacVisitPanel::layout);
    connect(host,&QObject::destroyed,this,&MacVisitPanel::close);
    connect(dock,&QObject::destroyed,this,&MacVisitPanel::close);
    connect(qGuiApp,&QGuiApplication::applicationStateChanged,this,[this](Qt::ApplicationState state) {
        if (state==Qt::ApplicationHidden || state==Qt::ApplicationSuspended) close();
    });
}
bool MacVisitPanel::allowed() const {
    return host && dock && host->isVisible() && host->visibility()!=QWindow::Minimized &&
        host->property("visitPaneAllowed").toBool() && dock->property("visitWidth").toReal()>0;
}
void MacVisitPanel::layout() {
    if (!page) return;
    if (!allowed()) return close();
    NSView *parent=page->view.superview;
    const NSRect bounds=parent.bounds;
    const CGFloat width=qMin(bounds.size.width,CGFloat(qRound(dock->property("visitWidth").toReal())));
    page->view.frame=NSMakeRect(NSMaxX(bounds)-width,NSMinY(bounds),width,bounds.size.height);
}

bool MacVisitPanel::open(const QUrl &owner,const QString &invite,std::function<void()> browser) {
    static const QRegularExpression key("^[0-9a-f]{64}$");
    static const QRegularExpression project("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$");
    if (!allowed() || active() || owner.port()<=0 || !ownerRoot(owner.toNSURL(),owner.port()) ||
        owner.fragment().size()!=64 || !key.match(owner.fragment()).hasMatch() ||
        (!invite.isEmpty() && (invite.size()!=36 || !project.match(invite).hasMatch()))) return false;
    if (![NSBundle.mainBundle objectForInfoDictionaryKey:@"NSMicrophoneUsageDescription"] ||
        ![NSBundle.mainBundle objectForInfoDictionaryKey:@"NSCameraUsageDescription"] ||
        !deviceAvailable(AVMediaTypeAudio) || !deviceAvailable(AVMediaTypeVideo)) return false;
    NSView *parent=(__bridge NSView *)(void *)host->winId();
    if (!parent.window) return false;
    auto fresh=std::make_unique<Page>();
    auto config=[WKWebViewConfiguration new];
    config.websiteDataStore=WKWebsiteDataStore.nonPersistentDataStore;
    config.preferences.javaScriptCanOpenWindowsAutomatically=NO;
    config.allowsAirPlayForMediaPlayback=NO;
    [config.userContentController addScriptMessageHandler:fresh->delegate name:@"visitPane"];
    fresh->view=[[HomeVisitView alloc] initWithFrame:NSZeroRect configuration:config];
    if (!fresh->view || fresh->view.configuration.websiteDataStore.persistent) return false;
    auto *view=fresh->view;
    auto *delegate=fresh->delegate;
    delegate.port=owner.port();
    delegate.view=view;
    view.navigationDelegate=delegate;
    view.UIDelegate=delegate;
    view.autoresizingMask=NSViewMinXMargin | NSViewHeightSizable;
    view.allowsBackForwardNavigationGestures=NO;
    delegate.finish=^(BOOL fallback) {
        // Closing destroys the delegate's block. Take a local copy before
        // allowing the browser to open, and only for this foreground owner.
        const auto launch=fallback && allowed() && host->isActive() ? browser : std::function<void()>{};
        close();
        if (launch) launch();
    };
    fresh->startup.setSingleShot(true);
    connect(&fresh->startup,&QTimer::timeout,this,[this] {
        if (page && !page->delegate.ready) page->delegate.finish(YES);
    });
    fresh->startup.start(20000);
    [parent addSubview:view];
    page=std::move(fresh);
    emit changed();
    layout();
    if (!page) return true;
    [parent.window makeFirstResponder:view];
    QUrl entry=owner;
    entry.setFragment("visit-pane:"+(invite.isEmpty() ? QString() : invite+":")+owner.fragment());
    [view loadRequest:[NSURLRequest requestWithURL:entry.toNSURL()]];
    return true;
}
