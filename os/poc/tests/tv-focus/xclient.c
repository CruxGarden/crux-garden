// Simulate a game using Xwayland. Verify focus by querying the X server
// itself each time the test probes a hidden client.
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <xcb/xcb.h>

int main(void) {
    xcb_connection_t *conn=xcb_connect(NULL,NULL);
    if (xcb_connection_has_error(conn)) return 1;
    xcb_screen_t *screen=xcb_setup_roots_iterator(xcb_get_setup(conn)).data;
    xcb_window_t window=xcb_generate_id(conn);
    uint32_t mask[]={screen->black_pixel,XCB_EVENT_MASK_FOCUS_CHANGE};
    xcb_create_window(conn,XCB_COPY_FROM_PARENT,window,screen->root,0,0,640,360,0,
        XCB_WINDOW_CLASS_INPUT_OUTPUT,screen->root_visual,XCB_CW_BACK_PIXEL|XCB_CW_EVENT_MASK,mask);
    xcb_map_window(conn,window);
    struct pollfd fds[]={{xcb_get_file_descriptor(conn),POLLIN,0},{STDIN_FILENO,POLLIN,0}};
    int active=0, probes=0, pending=0;
    setvbuf(stdout,NULL,_IOLBF,0);
    for (;;) {
        xcb_generic_event_t *event;
        while ((event=xcb_poll_for_event(conn))) {
            const int type=event->response_type & 0x7f;
            if (type==XCB_FOCUS_IN || type==XCB_FOCUS_OUT) pending=1;
            free(event);
        }
        if (xcb_connection_has_error(conn) || xcb_flush(conn)<=0) return 2;
        // Window reparenting can briefly focus an ancestor. Ask the server
        // about the settled window before reporting a change to the driver.
        int nready=poll(fds,2,pending ? 40 : -1);
        if (nready<0) return 2;
        if (!nready) {
            xcb_get_input_focus_reply_t *reply=xcb_get_input_focus_reply(conn,xcb_get_input_focus(conn),NULL);
            if (!reply) return 5;
            int focused=reply->focus==window;
            free(reply);
            if (active!=focused) puts(focused ? "active" : "inactive");
            active=focused;
            pending=0;
            continue;
        }
        if (fds[1].revents) {
            char probe;
            ssize_t n=read(STDIN_FILENO,&probe,1);
            if (!n) break;
            if (n!=1 || probe!='?' || active) return 3;
            xcb_get_input_focus_reply_t *reply=xcb_get_input_focus_reply(conn,xcb_get_input_focus(conn),NULL);
            if (!reply || reply->focus==window) return 4;
            free(reply);
            printf("hidden %d\n",++probes);
        }
    }
    xcb_unmap_window(conn,window);
    xcb_flush(conn);
    // Allow the window manager to finish its replies to the unmap.
    usleep(60000);
    xcb_disconnect(conn);
    return 0;
}
