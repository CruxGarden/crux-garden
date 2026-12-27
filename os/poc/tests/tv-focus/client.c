// A real xdg-shell window. Report the compositor's activation, independently
// of any focus helper. The parent closes this fixture by closing its stdin.
#define _GNU_SOURCE
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>
#include <wayland-client.h>
#include "xdg-shell.h"

static struct wl_compositor *compositor;
static struct wl_shm *shm;
static struct xdg_wm_base *shell;
static struct wl_surface *surface;
static int width = 320, height = 180, active, mapped, acknowledged;
static unsigned color;

static void global(void *data, struct wl_registry *registry, uint32_t name,
                   const char *interface, uint32_t version) {
    if (!strcmp(interface, "wl_compositor"))
        compositor = wl_registry_bind(registry, name, &wl_compositor_interface, 1);
    if (!strcmp(interface, "wl_shm"))
        shm = wl_registry_bind(registry, name, &wl_shm_interface, 1);
    if (!strcmp(interface, "xdg_wm_base"))
        shell = wl_registry_bind(registry, name, &xdg_wm_base_interface, 1);
}

static void removed(void *data, struct wl_registry *registry, uint32_t name) {}
static void ping(void *data, struct xdg_wm_base *base, uint32_t serial) {
    xdg_wm_base_pong(base, serial);
}

static void configure(void *data, struct xdg_toplevel *window, int32_t w, int32_t h,
                      struct wl_array *states) {
    uint32_t *state;
    active = 0;
    wl_array_for_each(state, states)
        if (*state == XDG_TOPLEVEL_STATE_ACTIVATED) active = 1;
    if (w > 0 && h > 0 && w <= 4096 && h <= 4096) {
        width = w;
        height = h;
    }
}

static void commit(void *data, struct xdg_surface *role, uint32_t serial) {
    xdg_surface_ack_configure(role, serial);
    if (!mapped) {
        int size = width * height * 4;
        int fd = memfd_create("test-window", MFD_CLOEXEC);
        if (fd < 0 || ftruncate(fd, size)) exit(3);
        unsigned *pixels = mmap(NULL, size, PROT_WRITE, MAP_SHARED, fd, 0);
        if (pixels == MAP_FAILED) exit(4);
        for (int i = 0; i < width * height; ++i) pixels[i] = color;
        munmap(pixels, size);
        struct wl_shm_pool *pool = wl_shm_create_pool(shm, fd, size);
        struct wl_buffer *buffer = wl_shm_pool_create_buffer(
            pool, 0, width, height, width * 4, WL_SHM_FORMAT_XRGB8888);
        wl_shm_pool_destroy(pool);
        close(fd);
        wl_surface_attach(surface, buffer, 0, 0);
        wl_surface_damage(surface, 0, 0, width, height);
        mapped = 1;
    }
    wl_surface_commit(surface);
    if (active != acknowledged) {
        puts(active ? "active" : "inactive");
        fflush(stdout);
        acknowledged = active;
    }
}

static void closed(void *data, struct xdg_toplevel *window) {
    fputs("Unexpected compositor close request\n", stderr);
    exit(5);
}

int main(int argc, char **argv) {
    if (argc != 2) return 1;
    color = !strcmp(argv[1], "garden.crux.Home") ? 0x16443b : 0x543434;
    struct wl_display *display = wl_display_connect(NULL);
    if (!display) return 2;
    struct wl_registry *registry = wl_display_get_registry(display);
    const struct wl_registry_listener globals = {global, removed};
    wl_registry_add_listener(registry, &globals, NULL);
    if (wl_display_roundtrip(display) < 0 || !compositor || !shm || !shell) return 2;

    const struct xdg_wm_base_listener pings = {ping};
    xdg_wm_base_add_listener(shell, &pings, NULL);
    surface = wl_compositor_create_surface(compositor);
    struct xdg_surface *role = xdg_wm_base_get_xdg_surface(shell, surface);
    const struct xdg_surface_listener commits = {commit};
    xdg_surface_add_listener(role, &commits, NULL);
    struct xdg_toplevel *window = xdg_surface_get_toplevel(role);
    const struct xdg_toplevel_listener events = {.configure = configure, .close = closed};
    xdg_toplevel_add_listener(window, &events, NULL);
    xdg_toplevel_set_app_id(window, argv[1]);
    xdg_toplevel_set_title(window, "Fixture");
    wl_surface_commit(surface);

    struct pollfd fds[] = {{wl_display_get_fd(display), POLLIN, 0}, {STDIN_FILENO, POLLIN, 0}};
    int probes = 0;
    for (;;) {
        if (wl_display_flush(display) < 0 || poll(fds, 2, -1) < 0) return 6;
        if (fds[0].revents && wl_display_dispatch(display) < 0) return 7;
        if (fds[1].revents) {
            char probe;
            ssize_t count = read(STDIN_FILENO, &probe, 1);
            if (count == 0) break;
            // A hidden client must still be responsive and retain its state.
            if (count != 1 || probe != '?' || wl_display_roundtrip(display) < 0 || active) return 8;
            printf("hidden %d\n", ++probes);
            fflush(stdout);
        }
    }
    xdg_toplevel_destroy(window);
    xdg_surface_destroy(role);
    wl_surface_destroy(surface);
    wl_display_flush(display);
    wl_display_disconnect(display);
    return 0;
}
