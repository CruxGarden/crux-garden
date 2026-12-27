// One short-lived companion to Home. Request activation, but only report
// compositor-confirmed focus. Window titles never enter the control channel.
#include <errno.h>
#include <poll.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#include <wayland-client.h>
#include "toplevel-client.h"

typedef struct zwlr_foreign_toplevel_manager_v1 Manager;
typedef struct zwlr_foreign_toplevel_handle_v1 Handle;

struct window {
    struct wl_list link;
    Handle *handle;
    bool home, active;
    bool next_home, next_active, next_call;
};

static struct {
    struct wl_list windows;
    Manager *manager;
    struct wl_seat *seat;
    uint32_t seat_name, manager_name;
    struct window *home, *previous, *focused;
    bool failed;
    enum { INITIAL, AWAY, HOME, LOST } reported;
} session;

// Toplevel changes take effect atomically at done. In particular a focus
// transfer can arrive as two separate batches, in either order.
static void app_id(void *data, Handle *handle, const char *id) {
    (void)handle;
    struct window *window = data;
    window->next_home = strcmp(id, "garden.crux.Home") == 0;
    window->next_call = strcmp(id, "garden.crux.TVCall") == 0;
}

static void state(void *data, Handle *handle, struct wl_array *states) {
    (void)handle;
    struct window *window = data;
    window->next_active = false;
    uint32_t *value;
    wl_array_for_each(value, states) {
        if (*value == ZWLR_FOREIGN_TOPLEVEL_HANDLE_V1_STATE_ACTIVATED)
            window->next_active = true;
    }
}

static void done(void *data, Handle *handle) {
    (void)handle;
    struct window *window = data;
    window->home = window->next_home;
    if (session.home && window->home != (session.home == window)) {
        // Never switch to a replacement Home or resume a lookalike.
        session.failed = true;
        return;
    }
    if (window->active == window->next_active) return;
    window->active = window->next_active;
    if (window->active) {
        session.focused = window;
        // A transient call window exits on focus loss. Keep the game as
        // the Resume target when a visitor returns to Home and takes a call.
        if (session.home && window != session.home && !window->next_call)
            session.previous = window;
    } else if (session.focused == window) {
        session.focused = NULL;
    }
}

static void closed(void *data, Handle *handle) {
    struct window *window = data;
    if (session.home == window) {
        session.home = NULL;
        session.failed = true;
    }
    if (session.previous == window) session.previous = NULL;
    if (session.focused == window) session.focused = NULL;
    wl_list_remove(&window->link);
    zwlr_foreign_toplevel_handle_v1_destroy(handle);
    free(window);
}

static void ignore_title(void *data, Handle *handle, const char *title) {
    (void)data; (void)handle; (void)title;
}
static void ignore_output(void *data, Handle *handle, struct wl_output *output) {
    (void)data; (void)handle; (void)output;
}

static const struct zwlr_foreign_toplevel_handle_v1_listener listener = {
    .title = ignore_title, .app_id = app_id,
    .output_enter = ignore_output, .output_leave = ignore_output,
    .state = state, .done = done, .closed = closed,
};

static void toplevel(void *data, Manager *manager, Handle *handle) {
    (void)data; (void)manager;
    struct window *window = calloc(1, sizeof *window);
    if (!window) {
        zwlr_foreign_toplevel_handle_v1_destroy(handle);
        session.failed = true;
        return;
    }
    window->handle = handle;
    wl_list_insert(&session.windows, &window->link);
    if (zwlr_foreign_toplevel_handle_v1_add_listener(handle, &listener, window) < 0)
        session.failed = true;
}

static void finished(void *data, Manager *manager) {
    (void)data;
    zwlr_foreign_toplevel_manager_v1_destroy(manager);
    session.manager = NULL;
    session.failed = true;
}

static const struct zwlr_foreign_toplevel_manager_v1_listener manager_listener = {
    .toplevel = toplevel, .finished = finished,
};

static void global(void *data, struct wl_registry *registry, uint32_t name,
                   const char *interface, uint32_t version) {
    (void)data;
    if (strcmp(interface, wl_seat_interface.name) == 0) {
        // The TV session has one seat. Never choose between multiple users.
        if (session.seat) { session.failed = true; return; }
        session.seat_name = name;
        session.seat = wl_registry_bind(registry, name, &wl_seat_interface, 1);
        if (!session.seat) session.failed = true;
    } else if (strcmp(interface, zwlr_foreign_toplevel_manager_v1_interface.name) == 0) {
        if (session.manager || version < 2) { session.failed = true; return; }
        session.manager_name = name;
        // Bind v2 even on v3 servers. Parent-child relationships are irrelevant.
        session.manager = wl_registry_bind(registry, name, &zwlr_foreign_toplevel_manager_v1_interface, 2);
        if (!session.manager ||
            zwlr_foreign_toplevel_manager_v1_add_listener(session.manager, &manager_listener, NULL) < 0)
            session.failed = true;
    }
}

static void removed(void *data, struct wl_registry *registry, uint32_t name) {
    (void)data; (void)registry;
    if (session.seat_name == name || session.manager_name == name) session.failed = true;
}

static const struct wl_registry_listener registry_listener = { global, removed };

static bool identify_home(void) {
    struct window *window;
    wl_list_for_each(window, &session.windows, link) {
        if (window->home) {
            if (session.home || !window->active) return false;
            session.home = window;
        } else if (window->active) return false;
    }
    return session.home && session.focused == session.home;
}

static void report(void) {
    if (!session.previous) {
        if (session.reported == HOME || session.reported == AWAY) {
            session.reported = LOST;
            puts("lost");
        }
    } else if (session.focused == session.home && session.reported != HOME) {
        session.reported = HOME;
        puts("home");
    } else if (session.focused == session.previous && session.reported != AWAY) {
        session.reported = AWAY;
        puts("away");
    }
}

static bool command(const char *line, size_t size) {
    struct window *target;
    if (size == 4 && !memcmp(line, "home", 4)) target = session.home;
    else if (size == 6 && !memcmp(line, "resume", 6)) target = session.previous;
    else return false;
    if (target && target != session.focused)
        zwlr_foreign_toplevel_handle_v1_activate(target->handle, session.seat);
    return true;
}

static bool run(struct wl_display *display) {
    // First barrier discovers globals, second obtains the initial views.
    if (wl_display_roundtrip(display) < 0 || session.failed || !session.manager || !session.seat ||
        wl_display_roundtrip(display) < 0 || session.failed || !identify_home()) return false;
    puts("ready");
    char line[6];
    size_t used = 0;
    struct pollfd fds[] = {
        { .fd = wl_display_get_fd(display) }, { .fd = STDIN_FILENO, .events = POLLIN },
    };
    for (;;) {
        if (wl_display_dispatch_pending(display) < 0 || session.failed) return false;
        report();
        fds[0].events = POLLIN;
        if (wl_display_flush(display) < 0) {
            if (errno != EAGAIN) return false;
            fds[0].events |= POLLOUT;
        }
        if (poll(fds, 2, -1) < 0) {
            if (errno == EINTR) continue;
            return false;
        }
        // Process closed handles before any simultaneously readable command.
        if (fds[0].revents & (POLLHUP | POLLERR | POLLNVAL)) return false;
        if (fds[0].revents & POLLIN) {
            if (wl_display_dispatch(display) < 0 || session.failed) return false;
        }
        if (fds[1].revents) {
            char bytes[128];
            ssize_t count = read(STDIN_FILENO, bytes, sizeof bytes);
            if (count == 0) return true;
            if (count < 0) {
                if (errno == EINTR || errno == EAGAIN) continue;
                return false;
            }
            for (ssize_t i = 0; i < count; ++i) {
                if (bytes[i] == '\n') {
                    if (!command(line, used)) return false;
                    used = 0;
                } else if (used < sizeof line) line[used++] = bytes[i];
                else return false;
            }
        }
    }
}

int main(int argc, char **argv) {
    (void)argv;
    setvbuf(stdout, NULL, _IOLBF, 0);
    wl_list_init(&session.windows);
    struct wl_display *display = argc == 1 ? wl_display_connect(NULL) : NULL;
    struct wl_registry *registry = display ? wl_display_get_registry(display) : NULL;
    bool ok = registry && wl_registry_add_listener(registry, &registry_listener, NULL) == 0 &&
              run(display);
    struct window *window, *next;
    wl_list_for_each_safe(window, next, &session.windows, link) closed(window, window->handle);
    if (session.manager) zwlr_foreign_toplevel_manager_v1_destroy(session.manager);
    if (session.seat) wl_seat_destroy(session.seat);
    if (registry) wl_registry_destroy(registry);
    if (display) wl_display_disconnect(display);
    if (!ok) puts("error");
    return ok ? EXIT_SUCCESS : EXIT_FAILURE;
}
