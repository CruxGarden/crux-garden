// Treat excerpts as plain UTF-8. A prefix may stop inside one final scalar.
// Keep the limit in UTF-16 units for Qt, without returning half a surrogate.
const prefixBytes = 16 * 1024;
const extensions = new Set(
  [
    'txt md markdown rst log csv tsv json jsonl xml toml yaml yml ini html htm css scss',
    'js jsx cjs mjs ts tsx cts mts py rb php swift kt kts java c cc cpp h hpp cs go rs',
    'lua sql sh bash zsh qml vue svelte',
  ]
    .join(' ')
    .split(' '),
);
function textName(title) {
  const dot = title.lastIndexOf('.');
  return dot < 0
    ? /^(?:readme|license|makefile|dockerfile)$/i.test(title)
    : extensions.has(title.slice(dot + 1).toLowerCase());
}
function excerpt(bytes, partial = false) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, {
      stream: partial,
    });
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)) return;
    const end = /[\ud800-\udbff]/.test(text.charAt(4095)) ? 4095 : 4096;
    return {
      text: text.slice(0, end),
      truncated: partial || text.length > end,
    };
  } catch {
    return;
  }
}
module.exports = { prefixBytes, textName, excerpt };
