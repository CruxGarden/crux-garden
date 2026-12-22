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

if (typeof module !== "undefined") module.exports = { asksAboutFiles, withoutPrefix, route }
