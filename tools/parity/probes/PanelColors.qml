import QtQuick
import "Palettes.js" as Palette
QtObject {
    Component.onCompleted: {
        const results = []
        const weather = {rain:[1,0,0], storm:[0,1,0], snow:[0,0,1]}
        for (const hour of Palette.lightHours.slice(1)) {
            const sun = Palette.solar(hour)
            function colors(rain,storm,snow) {
                const p = Palette.surfaces(sun,rain,storm,snow)
                const tones = {
                    panel:p.panel, action:p.nightSelection, field:p.inset,
                    ink:p.nightSelectedInk, quiet:p.nightAccent, rest:p.controlNightRest,
                    active:p.controlActive, activeInk:p.controlActiveInk,
                    hover:p.controlNightHover, pressed:p.controlNightFocus
                }
                for (const key in tones) tones[key] = String(tones[key]).slice(1)
                return tones
            }
            const clear = colors(0,0,0)
            clear.weather = {}
            for (const name in weather) clear.weather[name] = colors(...weather[name])
            results.push(clear)
        }
        const indices = Palette.lightHours.slice(1).map(h => {
            const sun = Palette.solar(h)
            return sun.mix === 0 ? sun.first : sun.last
        })
        const stops = Palette.solarPath.map(row => [row[0], indices.indexOf(row[1])])
        console.log("PALETTE",JSON.stringify({results, stops}))
        Qt.quit()
    }
}
