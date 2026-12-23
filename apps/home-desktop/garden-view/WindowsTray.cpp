#include "WindowsTray.h"
#ifdef HOME_QUIT_ALERTS
#include <QImage>
#endif
#include <windows.h>
#include <shellapi.h>
#include <chrono>
#include <utility>

namespace WindowsTray {
void Lease::release() {
    if (event) CloseHandle(event);
    event=nullptr;
}

bool Lease::acquire(const wchar_t *name) {
    if (event) return active();
    event=CreateEventW(nullptr,TRUE,FALSE,name);
    if (!event) return false;
    if (GetLastError()!=ERROR_ALREADY_EXISTS) return true;
    // Never reset the old owner's signal. Qt backs off before retrying.
    SetEvent(event);
    release();
    return false;
}

bool Lease::active() const {
    return event && WaitForSingleObject(event,0)==WAIT_TIMEOUT;
}

static Lease session;
static Queue pending;
static struct Mark {
    HICON handle=nullptr;
    ~Mark() { if (handle) DestroyIcon(handle); }
} mark;
static constexpr UINT callback=WM_APP+1;
static UINT restart=0;
static Second now();

bool takeOver() {
    return session.acquire(L"Local\\CruxGarden.Home.Calendar.v1");
}

bool available() {
    return session.active() && FindWindowW(L"Shell_TrayWnd",nullptr);
}

void prepare(Queue plan) {
    if (!session.active()) return;
#ifdef HOME_QUIT_ALERTS
    // Convert the bundled Home mark while Qt resources are still available.
    const QImage image(QStringLiteral(":/mark.png"));
    if (!mark.handle && !image.isNull())
        mark.handle=image.scaled(32,32,Qt::KeepAspectRatio,Qt::SmoothTransformation).toHICON();
#endif
    pending=std::move(plan);
}

static LRESULT CALLBACK receive(HWND window,UINT message,WPARAM w,LPARAM l) {
    // Explorer broadcasts this synchronously. Never leave an invisible
    // long-lived process if its notification icon is lost.
    if (restart && message==restart) {
        DestroyWindow(window);
        return 0;
    }
    if (message==WM_TIMER) {
        if (!session.active() || pending.next()<=now()) EndMenu();
        return 0;
    }
    if (message==callback && (l==WM_RBUTTONUP || l==WM_LBUTTONUP || l==NIN_KEYSELECT)) {
        const auto menu=CreatePopupMenu();
        if (!menu) return 0;
        AppendMenuW(menu,MF_STRING,1,L"Stop Crux Garden reminders");
        POINT point{};
        GetCursorPos(&point);
        SetForegroundWindow(window);
        // TrackPopupMenu has a nested message loop. Break it on takeover
        // or a deadline, even if a menu was left open before switching apps.
        if (!SetTimer(window,1,250,nullptr)) { DestroyMenu(menu); return 0; }
        const auto selected=TrackPopupMenu(menu,TPM_RETURNCMD | TPM_RIGHTBUTTON,
                                          point.x,point.y,0,window,nullptr);
        KillTimer(window,1);
        DestroyMenu(menu);
        if (selected==1) DestroyWindow(window);
        else PostMessageW(window,WM_NULL,0,0);
        return 0;
    }
    return DefWindowProcW(window,message,w,l);
}

static Second now() {
    using namespace std::chrono;
    return duration_cast<seconds>(system_clock::now().time_since_epoch()).count();
}

// Run only after Qt, Home's service and the profile lock have shut down.
// There is no service installation, logon task or on-disk reminder list.
void run() {
    if (!pending.next() || !available()) return;
    WNDCLASSW type{};
    type.hInstance=GetModuleHandleW(nullptr);
    type.lpfnWndProc=receive;
    type.lpszClassName=L"CruxGarden.Calendar";
    if (!RegisterClassW(&type)) return;
    const auto window=CreateWindowExW(WS_EX_TOOLWINDOW,type.lpszClassName,L"Crux Garden reminders",
        WS_POPUP,0,0,0,0,nullptr,nullptr,type.hInstance,nullptr);
    if (!window) return;
    NOTIFYICONDATAW icon{};
    icon.cbSize=sizeof(icon);
    icon.hWnd=window;
    icon.uID=1;
    icon.uFlags=NIF_ICON | NIF_TIP | NIF_MESSAGE;
    icon.uCallbackMessage=callback;
    icon.hIcon=mark.handle ? mark.handle : LoadIconW(nullptr,MAKEINTRESOURCEW(32516));
    lstrcpynW(icon.szTip,L"Crux Garden reminders - click for options",128);
    if (!Shell_NotifyIconW(NIM_ADD,&icon)) {
        DestroyWindow(window);
        return;
    }
    restart=RegisterWindowMessageW(L"TaskbarCreated");
    const auto stop=session.handle();
    ULONGLONG finishing=0;
    while (IsWindow(window) && session.active()) {
        const auto stamp=now();
        if (pending.take(stamp) && session.active()) {
            icon.uFlags=NIF_INFO | NIF_REALTIME;
            icon.dwInfoFlags=NIIF_INFO | NIIF_RESPECT_QUIET_TIME | (pending.sound ? 0 : NIIF_NOSOUND);
            lstrcpynW(icon.szInfoTitle,L"Crux Garden",64);
            lstrcpynW(icon.szInfo,L"A timer or reminder is due.",256);
            // Consume before requesting delivery. Never retry even if suppressed.
            if (Shell_NotifyIconW(NIM_MODIFY,&icon)) finishing=GetTickCount64()+12000;
        }
        const auto ticks=GetTickCount64();
        if (!pending.next() && finishing<=ticks) break;
        const Second delay=pending.next()-stamp;
        const DWORD wait=pending.next() ? (delay>30 ? 30000 : DWORD(delay*1000))
                                        : DWORD(finishing-ticks);
        const auto result=MsgWaitForMultipleObjectsEx(1,&stop,wait,QS_ALLINPUT,MWMO_INPUTAVAILABLE);
        if (result==WAIT_OBJECT_0 || result==WAIT_FAILED) break;
        MSG message{};
        while (PeekMessageW(&message,nullptr,0,0,PM_REMOVE)) {
            if (message.message==WM_QUIT) {
                DestroyWindow(window);
                break;
            }
            TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
    Shell_NotifyIconW(NIM_DELETE,&icon);
    if (IsWindow(window)) DestroyWindow(window);
}
}
