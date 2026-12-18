const prepare = text => text.trim() ? text : false;
console.log(JSON.stringify({ multiline: prepare('a\nb'), blank: prepare('  ') }));
