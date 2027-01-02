import QtQuick
import "Palettes.js" as Palette
QtObject {
    Component.onCompleted: {
        const results = []
        const weather = {rain:[1,0,0], storm:[0,1,0], snow:[0,0,1]}
        function read(sun) {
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
            return clear
        }
        for (const hour of Palette.lightHours.slice(1)) results.push(read(Palette.solar(hour)))
        const indices = Palette.lightHours.slice(1).map(h => {
            const sun = Palette.solar(h)
            return sun.mix === 0 ? sun.first : sun.last
        })
        const levels = indices.map(index => Palette.forestMix[index])
        const stops = Palette.solarPath.map(row => [row[0], indices.indexOf(row[1])])
        // Qt tints before rounding. The clients blend exported 8-bit tones,
        // so a channel may differ from the live Qt surface by one step.
        for (let slot = 0; slot < 96; ++slot) {
            const sun = Palette.solar(slot / 4)
            const start = results[indices.indexOf(sun.first)]
            const end = results[indices.indexOf(sun.last)]
            const actual = read(sun)
            for (const sky of ["clear", ...Object.keys(weather)]) {
                const tones = row => sky === "clear" ? row : row.weather[sky]
                for (const key of Object.keys(tones(actual))) {
                    if (key === "weather") continue
                    for (const offset of [0, 2, 4]) {
                        const value = row => parseInt(tones(row)[key].slice(offset, offset + 2), 16)
                        const blend = Math.round(value(start) + (value(end) - value(start)) * sun.mix)
                        // Snow can brighten text past white. The exported endpoint
                        // clips at 255 before blending, Qt clips after blending.
                        const clippedInk = sky === "snow" && key === "ink" &&
                            (value(start) === 255 || value(end) === 255)
                        const delta = value(actual) - blend
                        if (!(delta >= -1 && delta <= (clippedInk ? 2 : 1))) {
                            console.error("Qt palette mismatch", slot / 4, sky, key, offset)
                            Qt.exit(1)
                            return
                        }
                    }
                }
            }
        }
        const samples = [1.5, 3.75, 5.125, 6.4375, 7.125, 12.5, 18.5625, 19.875, 21.25, 23.0].map(hour => {
            const sun = Palette.solar(hour)
            return [indices.indexOf(sun.first), indices.indexOf(sun.last), sun.mix]
        })
        console.log("PALETTE",JSON.stringify({results, stops, samples, levels}))
        Qt.quit()
    }
}
