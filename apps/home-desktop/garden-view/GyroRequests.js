// Shared by the Qt composer and Home. These are routing hints only. The
// owner parses the original command, checks permissions and requires review.
function withoutPrefix(text) {
    return text.replace(/^(?:gyro,? +)?(?:please +)?(?:(?:can|could|would) you +)?(?:please +)?/i, "")
}

function asksAboutFiles(text) {
    const question = text.trim().replace(/\s+/g, " ").replace(/^gyro,? /i, "").replace(/[.?!]$/, "")
    if (/^what (?:can you do (?:with|to|in) (?:my |the )?files|(?:file commands|file actions|file tools) (?:do you (?:have|support)|can you use))$/i.test(question)) return true
    if (!/^(?:please )?(?:can|could|would) you /i.test(question)) return false
    const subject = withoutPrefix(question).replace(/ for me$/i, "")
    if (/^(?:only navigate|do more than navigate)(?: (?:in|through) (?:my )?files)?$/i.test(subject)) return true
    const request = subject.replace(/^help me /i, "")
    const verb = /^(?:access|manage|organize|search|open|create|make|edit|rename|move|copy|tag|trash|restore) /i
    if (!verb.test(request)) return false
    const target = request.replace(verb, "").replace(/^(?:and|or) /i, "").replace(verb, "")
    return /^(?:(?:my|a|the) )?(?:new )?(?:files?|folders?|notes?)(?: (?:and|or) (?:files?|folders?|notes?))?$/i.test(target)
}

// Dictation may spell out the leading number. Normalize only a single
// integer from zero to ninety-nine. The full grammar still has to match.
function spokenTarget(text) {
    const small = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ")
    const tens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ")
    const words = text.toLowerCase().split(/[ -]/)
    const units = small.indexOf(words[0])
    if (units >= 0) return units + text.slice(words[0].length)
    const decade = tens.indexOf(words[0])
    if (decade < 0) return text
    const tail = small.indexOf(words[1])
    const compound = tail > 0 && tail < 10
    const length = words[0].length + (compound ? 1 + words[1].length : 0)
    return ((decade + 2) * 10 + (compound ? tail : 0)) + text.slice(length)
}

// Only accept a single bounded duration. No inferred units or compound commands.
function timerRequest(line) {
    const words = withoutPrefix(line.trim().replace(/\s+/g, " ")).toLowerCase().replace(/[.?!]$/, "").replace(/,? please$/, "")
    if (!/^(?:set|start|create) .+\btimer\b|^(?:set|start|create) timer\b/.test(words)) return null
    const invalid = { invalid:true }
    if (line.length > 160 || /[\n\r]/.test(line.trim())) return invalid
    const match = /^(?:set|start|create) (?:(?:a |the )?timer for (.+)|(.+) timer)$/.exec(words)
    if (!match) return invalid
    const duration = (match[1] || match[2]).replace(/^(?:a|an) (hours?|minutes?|seconds?)$/, "one $1").replace(/^(?:a|an) /,"")
    const parsed = /^(\d{1,5})[ -](hour|minute|second)s?$/.exec(spokenTarget(duration))
    if (!parsed) return invalid
    const amount=Number(parsed[1])
    const seconds=amount*({hour:3600,minute:60,second:1})[parsed[2]]
    if (seconds < 1 || seconds > 86400) return invalid
    return {seconds, label:amount+" "+parsed[2]+(amount===1?"":"s")}
}

// Only direct requests from the composer can open a thermostat review.
// Keep malformed setpoints local too. Never guess a unit, device or range.
function temperature(line) {
    const words = withoutPrefix(line.trim().replace(/\s+/g, " ")).replace(/[.?!]$/, "").replace(/,? please$/i, "")
    const command = /^(?:set|change|adjust) (?:(?:the|my) )?(.*)$/i.exec(words)
    if (!command || !/\b(?:temperature|thermostat)\b/i.test(command[1])) return null
    const invalid = { invalid: true }
    if (words.length > 240 || /[\r\n]/.test(line.trim()) || /\b(?:and|or|then|if|when)\b/i.test(command[1])) return invalid
    const parts = command[1].split(/ to /i)
    if (parts.length !== 2) return invalid
    const device = /^(?:(.+) )?(?:temperature|thermostat)(?: (?:in|for|on) (?:the )?(.+))?$/i.exec(parts[0])
    const value = /^(-?\d{1,3}(?:\.\d{1,2})?) *(?:°|degrees?)? *(fahrenheit|celsius|[fc])?(?: (?:in|for|on) (?:the )?(.+))?$/i.exec(spokenTarget(parts[1]))
    if (!device || !value) return invalid
    const names = [device[1], device[2], value[3]].filter(Boolean)
    if (names.length > 1) return invalid
    const name = (names[0] || "").replace(/^["“](.+)["”]$/, "$1")
    if (name.length > 96 || /[",;:?!“”<>]/.test(name)) return invalid
    const unit = value[2] ? "°" + value[2][0].toUpperCase() : ""
    return { target: Number(value[1]), unit, name }
}

// A thermostat may report a target between valid steps. Let the user
// move either way from that reading, but never round a Gyro request.
function thermostatTargets(device, value, reviewing) {
    const unavailable = { valid: false, lower: null, higher: null }
    const { min, max, step } = device
    if (!device.adjustable || !["heat","cool"].includes(device.state) ||
        !["°C","°F"].includes(device.unit) || ![min, max, step, device.target].every(Number.isFinite) ||
        min >= max || step <= 0 || step > max - min ||
        device.target < min || device.target > max) return unavailable

    function position(target) {
        if (!Number.isFinite(target) || target < min || target > max) return null
        const exact = (target - min) / step
        const nearest = Math.round(exact)
        if (!Number.isSafeInteger(nearest)) return null
        // Match Home's checkTarget tolerance before enabling Set.
        return Math.abs(exact - nearest) <= 1e-7 ? nearest : exact
    }
    const index = position(value)
    const valid = Number.isSafeInteger(index)
    if (index === null || (reviewing && !valid)) return unavailable

    // Always start from the minimum. Preserve fractional device steps
    // while avoiding accumulated drift at the last step.
    function places(number) {
        const [digits, exponent] = String(number).split("e")
        return (digits.split(".")[1] || "").length - Number(exponent || 0)
    }
    const precision = Math.min(20, Math.max(0, places(min), places(step)))
    function at(next) {
        const target = Number((min + next * step).toFixed(precision))
        return position(target) === next ? target : null
    }
    return { valid, lower: at(Math.ceil(index) - 1), higher: at(Math.floor(index) + 1) }
}

// Only direct, single-device changes. Keep group, compound and timed
// instructions out of the one-switch confirmation path.
function lightRequest(line) {
    const words = withoutPrefix(line.trim().replace(/\s+/g, " ")).replace(/[.?!]$/, "").replace(/,? please$/i, "")
    if (!/^(turn|switch) /i.test(words) || !/\b(lights?|lamps?)\b/i.test(words)) return null
    const invalid = { invalid:true }
    if (line.length > 240 || /[\r\n]/.test(line)) return invalid
    const first = /^(?:turn|switch) (on|off) (.+)$/i.exec(words)
    const last = !first && /^(?:turn|switch) (.+) (on|off)$/i.exec(words)
    if (!first && !last) return invalid
    const device = (first ? first[2] : last[1]).replace(/^the /i, "")
    const match = /^(?:(.+) (?:lamp|light)|(?:lamp|light) in (?:the )?(.+))$/i.exec(device)
    if (!match) return invalid
    const name = match[1] || match[2]
    if (name.length > 96 || /[",;:?!“”<>&+|]/.test(name) ||
        /\b(on|off|all|any|every|both|my|lights?|lamps?|and|or|if|when|then|after|before|at|until|for|tomorrow|tonight|please)\b/i.test(name))
        return invalid
    return { name, on:(first ? first[1] : last[2]).toLowerCase() === "on" }
}

function resolveLight(request, lights) {
    if (!request || !request.name || typeof request.on !== "boolean") return null
    const name = request.name.toLowerCase()
    const matches = lights.filter(lamp => {
        const label = lamp.name.toLowerCase()
        return label === name || label === name + " light" || label === name + " lamp"
    })
    return matches.length === 1 && ["on","off"].includes(matches[0].state) ? matches[0] : null
}

function route(line, cloud) {
    const words = withoutPrefix(line.trim().replace(/\s+/g, " "))
    if (!cloud && asksAboutFiles(line)) return { kind: "chat" }
    if (/^(?:(?:open|show(?: me)?|go to|take me to|switch to|navigate to) (?:my |the )?(?:atlas|files|home|apps|library|settings|migrate|photos|music|films|books|calendar|games|gog)|(?:go|take me) home)[.?!]?$/i.test(words) ||
        /^(?:show(?: me)?|locate) .+ in atlas[.?!]?$/i.test(words) ||
        /^(?:undo|rename|move|trash|restore|tag|untag|delete|remove|erase|purge|duplicate|copy|edit|replace|star|unstar|(?:create|make|new) (?:a )?(?:new )?(?:note|folder))\b/i.test(words))
        return { kind: "review" }

    // Look for an explicit file or note before the general Files shortcut.
    const search = /^(?:find|locate|open|show me|look for|search for) (?:me )?(?:(?:my|the|a) )?(?:file|note|document|photo|song|video)(?: named| called)? (.+?)\??$/i.exec(words)
        || /^open (?:my |the )?(.+?)\??$/i.exec(words)
    if (search) return { kind: "search", term: search[1].replace(/^["“]|["”]$/g, "") }
    if (/^(?:create garden |find )/i.test(words)) return { kind: "files", words }
    return { kind: "chat" }
}

if (typeof module !== "undefined") module.exports = { asksAboutFiles, withoutPrefix, route, temperature, thermostatTargets, timerRequest, lightRequest, resolveLight }
