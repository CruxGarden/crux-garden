// Only UTF-8 text tracks. Never expose playlists, scripts, embedded objects,
// arbitrary text files or fields extracted from a video's metadata.
const { extname } = require('node:path');
const limit = 1024 * 1024;
const formats = new Map([
  ['.srt', 'application/x-subrip'],
  ['.vtt', 'text/vtt'],
]);
const normalized = (s) => s.normalize('NFC').toLowerCase();
function stem(title) {
  return normalized(title.slice(0, -extname(title).length));
}
const languages = new Intl.DisplayNames(['en'], {
  type: 'language',
  fallback: 'none',
});
function matches(title) {
  const ext = extname(title).toLowerCase();
  const mime = formats.get(ext);
  if (!mime) return [];
  const full = stem(title);
  let name = full;
  const names = [];
  function add() {
    if (name)
      names.push({ stem: name, suffix: full.slice(name.length) + ext, mime });
  }
  // Keep every possible stem and refuse ambiguous matches rather than
  // guessing whether "Film.en" was a full title or a language annotation.
  add();
  const flag = /[.](?:forced|default|sdh|cc)$/.exec(name);
  if (flag) {
    name = name.slice(0, flag.index);
    add();
  }
  const lang = /[.]([a-z]{2,3}(?:-[a-z]{2})?)$/.exec(name);
  if (lang && languages.of(lang[1])) {
    name = name.slice(0, lang.index);
    add();
  }
  return names;
}

function valid(bytes, mime) {
  if (!bytes || !bytes.length || bytes.length > limit) return false;
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  const vtt = mime === 'text/vtt';
  if (!vtt && mime !== 'application/x-subrip') return false;
  text = text.replace(/\r\n?/g, '\n').trimEnd();
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) return false;
  const blocks = text.split(/\n{2,}/);
  if (vtt && blocks.shift() !== 'WEBVTT') return false;
  if (!blocks.length || blocks.length > 25000) return false;
  const clock = vtt
    ? /^(?:(\d{2,3}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/
    : /^(\d{2,3}):([0-5]\d):([0-5]\d),(\d{3})$/;
  function time(s) {
    const m = clock.exec(s);
    return m
      ? ((Number(m[1] || 0) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 +
          Number(m[4])
      : NaN;
  }
  for (const block of blocks) {
    if (block.length > 8192) return false;
    const lines = block.split('\n');
    if (/^\d{1,9}$/.test(lines[0])) lines.shift();
    else if (!vtt) return false;
    if (lines.length < 2 || lines.length > 16) return false;
    const times = lines.shift().split(/[ \t]+-->[ \t]+/);
    if (times.length !== 2 || !(time(times[1]) > time(times[0]))) return false;
    const caption = lines.join('\n').replace(/<\/?[ibu]>/gi, '');
    if (!caption.trim() || /<|-->/.test(caption)) return false;
  }
  return true;
}

async function verified(entry, mime, store) {
  if (!entry || entry.size < 12 || entry.size > limit) return;
  // read verifies the full digest including packed files. Return only
  // this checked buffer, even for range requests.
  const bytes = await store.read(entry.fingerprint);
  if (bytes?.length === entry.size && valid(bytes, mime)) return bytes;
}
module.exports = { matches, stem, verified, valid, limit };
