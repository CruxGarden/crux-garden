// This grammar has no executable constructs. Both the native reader and
// exported page use the same paragraph and heading boundaries.
function sections(body) {
    const result = []
    let paragraph = []
    function finish() {
        if (paragraph.length) result.push({text:paragraph.join("\n"), heading:false})
        paragraph = []
    }
    for (const line of body.split(/\r\n?|\n/)) {
        const heading = /^#+\s+(.+)$/.exec(line.trim())
        if (heading || !line.trim()) finish()
        if (heading) result.push({text:heading[1], heading:true})
        else if (line.trim()) paragraph.push(line)
    }
    finish()
    return result
}

function parse(kind, title, body) {
    title = title.trim()
    if (!title || title.length > 120 || /[\x00-\x1f]/.test(title))
        return {problem:"Give your creation a title of up to 120 characters."}
    if (!body.trim() || body.length > 12000)
        return {problem:"Add content of up to 12,000 characters."}
    try {
        // QML does not provide String.isWellFormed. Reject broken UTF-16.
        encodeURIComponent(title + "\n" + body)
    } catch (_) {
        return {problem:"Remove incomplete characters before saving."}
    }
    if (body.includes("\0")) return {problem:"Remove null characters before saving."}
    if (kind === "app") return appPages(body)
    if (kind === "website") return {sections:sections(body)}
    if (kind === "file") return {sections:[{text:body, heading:false}]}
    if (kind !== "quiz") return {problem:"Choose a type of creation."}
    const questions = []
    const lines = body.split(/\r\n?|\n/)
    for (let i=0; i<lines.length; ++i) {
        if (!lines[i].trim()) continue
        if (questions.length === 50) return {problem:"Use up to 50 questions."}
        const answers = lines[i].split("|").map(field => field.trim())
        const prompt = answers.shift()
        if (!prompt || answers.length < 2 || answers.length > 6 || answers.some(a => !a))
            return {problem:"Line "+(i+1)+" needs a question and 2 to 6 answers separated by |. Put the correct answer first."}
        const lower = answers.map(a => a.toLowerCase())
        if (lower.some((a,j) => lower.indexOf(a)!==j))
            return {problem:"Give each answer on line "+(i+1)+" different wording."}
        questions.push({prompt, answers})
    }
    return {questions}
}

function shuffled(answers) {
    const result = answers.slice()
    for (let i=result.length-1; i>0; --i) {
        const j = Math.floor(Math.random()*(i+1))
        const value = result[j]
        result[j] = result[i]
        result[i] = value
    }
    return result
}

function escapeText(text) {
    return text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;")
}

function page(title, blocks) {
    const name = escapeText(title.trim())
    return [
        '<!doctype html>',
        '<html lang="en"><head><meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">',
        '<title>'+name+'</title>',
        '<style>',
        'html{color-scheme:light dark;font:112.5%/1.65 system-ui,sans-serif}',
        'body{margin:0 auto;max-width:62ch;padding:clamp(1rem,6vw,5rem);overflow-wrap:anywhere}',
        'h1,h2{line-height:1.18;letter-spacing:-.025em;text-wrap:balance}',
        'h1{font-size:clamp(2rem,6vw,3.5rem)}h2{margin-top:2em}p{white-space:pre-wrap}',
        '</style></head><body><main>',
        '<h1 dir="auto">'+name+'</h1>',
        ...blocks.map(block => {
            const tag = block.heading ? "h2" : "p"
            return "<"+tag+' dir="auto">'+escapeText(block.text)+"</"+tag+">"
        }),
        '</main></body></html>',
        ''
    ].join("\n")
}

// The owner and the QML player accept the same closed set of controls.
// Links stay inside this document. All other content is literal text.
function appPages(body) {
    const pages = []
    let page, controls = 0, blocks = 0
    for (const line of body.split(/\r\n?|\n/)) {
        const text = line.trim()
        if (!text) continue
        if (/^#(\s|$)/.test(text)) {
            const title = text.slice(1).trim()
            if (!title || title.length > 80 || pages.some(p => p.title === title))
                return {problem:"Give each page a unique name of up to 80 characters."}
            if (pages.length >= 24) return {problem:"Use up to 24 pages."}
            page = {title, blocks:[]}
            pages.push(page)
            continue
        }
        if (!page) return {problem:"Start with # and a page name."}
        if (++blocks > 100) return {problem:"Use up to 100 lines of content."}
        const match = /^(=|>|\[ \])(?:\s+|$)/.exec(text)
        const type = !match ? "copy" : match[1] === "=" ? "counter" : match[1] === ">" ? "link" : "task"
        const label = match ? text.slice(match[0].length) : text
        if (match && (!label || label.length > 80))
            return {problem:"Give each control a label of up to 80 characters."}
        if (match) ++controls
        page.blocks.push({type, text:label})
    }
    if (!controls) return {problem:"Add a counter (=), a task ([ ]) or a link (>) followed by a name."}
    for (const p of pages) {
        if (!p.blocks.length) return {problem:"Add content to each page."}
        for (const block of p.blocks) {
            if (block.type !== "link") continue
            block.target = pages.findIndex(other => other.title === block.text)
            if (block.target < 0) return {problem:"Each > link must match a page name."}
        }
    }
    return {pages}
}

// A note stores its local links inline. Never copy the underlying Home
// identities to a shared project, even for a removed or moved destination.
function privateLinkWarning(title, body) {
    const address = /(?:\/|%2f)garden(?:\/|%2f)[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/i
    if ((typeof title === "string" && address.test(title)) ||
            (typeof body === "string" && address.test(body)))
        return "Remove private links before sharing."
}

if (typeof module !== "undefined") module.exports = {appPages, privateLinkWarning}
