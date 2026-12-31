import QtQuick

// Loading, authorization, input and motion have separate lifetimes. Keep the
// loaded page for a normal return. Revoke access immediately, even mid-fade.
// The caller owns active so ending private browsing can destroy both panes.
Loader {
    id: surface
    required property bool presented
    property bool authorized: true
    property bool interactive: true
    property bool instant: systemStill
    property real exposure: 1
    readonly property real routeProgress: authorized ? motion.progress : 0
    enabled: authorized && presented && interactive
    visible: opacity>0
    opacity: routeProgress*exposure
    RouteMotion {
        id: motion
        presented: surface.authorized && surface.presented
        instant: surface.instant || !surface.authorized
    }
}
