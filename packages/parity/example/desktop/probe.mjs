function prepare(text) {
  if (!/\S/.test(text)) return false;
  return text;
}
console.log(JSON.stringify({ multiline: prepare('a\nb'), blank: prepare('  ') }));
