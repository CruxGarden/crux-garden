// Local, built-in desktop Mood. Shared projects can never supply a skin.
.pragma library

const desktop = "#008080"
const title = "#000080"
const face = "#c0c0c0"
const paper = "#ffffff"
const shadow = "#808080"
const ink = "#000000"
const surfaces = {
    classic:true, shadow:shadow, light:Qt.vector4d(1,1,1,0), panel:face, inset:paper,
    nightSelectedInk:ink, nightAccent:ink, nightSelection:title, controlActive:title,
    controlActiveInk:paper, controlNightHover:paper, controlNightRest:face,
    controlNightFocus:title, controlDayFocus:title, controlDayHover:paper,
    controlDayRest:face, focusStroke:1, coverLight:paper, ink:ink
}

function icon(role) {
    const roles = ["home","library","apps","gyro","mood","settings","atlas","builder",
                   "file","website","music","quiz","art"]
    if (role==="folder") role="library"
    if (role==="photos") role="art"
    return "qrc:/classic/"+(roles.includes(role)?role:"apps")+".png"
}
