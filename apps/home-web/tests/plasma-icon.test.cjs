const { test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const { buildSync } = require('esbuild');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const figures = require('../../home-scene/plasma-icons.json');

const script = buildSync({
  entryPoints: [join(__dirname, '../src/PlasmaIcon.tsx')],
  bundle: true,
  packages: 'external',
  jsx: 'automatic',
  format: 'cjs',
  write: false,
}).outputFiles[0].text;
const mod = {};
runInNewContext(script, { module: mod, require });
const { PlasmaIcon, PlasmaFinishes } = mod.exports;

test('Atlas uses shared contours for the same item across names and compact rows', () => {
  const render = (item) => renderToStaticMarkup(createElement(PlasmaIcon, { item }));
  const finishes = renderToStaticMarkup(createElement(PlasmaFinishes));
  for (const [kind, parts] of Object.entries(figures)) {
    const markup = render({ role: kind, title: 'A different title' });
    assert.equal(render({ symbol: kind }), markup);
    assert.match(markup, /aria-hidden="true"/);
    for (const part of parts) {
      if (part.finish === 'pearl') {
        assert.ok(markup.includes(`cx="${part.x}" cy="${part.y}" r="${part.r}"`));
      } else assert.ok(markup.includes(`d="${part.d}"`));
    }
    for (const [, id] of markup.matchAll(/url\(#([^)]+)\)/g))
      assert.ok(finishes.includes(`id="${id}"`));
  }
  assert.equal(render({ title: 'Gyro', garden: false }), render({ symbol: 'file' }));
  assert.equal(render({ title: 'Music', garden: true }), render({ symbol: 'folder' }));
  assert.equal(render({ title: 'Art', builder: 'quiz' }), render({ symbol: 'quiz' }));
  assert.equal(render({ role: 'visit', builder: 'app' }), render({ symbol: 'visit' }));
  assert.equal(render({ symbol: 'constructor' }), render({ symbol: 'generic' }));
});

test('Plasma contours use the shared native path grammar and fit the design square', () => {
  const commands = { M: 2, L: 2, C: 6, Q: 4, Z: 0 };
  const geometry = new Set();
  for (const [role, parts] of Object.entries(figures)) {
    assert.equal(parts.filter(p => p.finish === 'pearl').length, role === 'gyro' ? 1 : 0, role);
    const paths = parts.filter(p => p.d).map(p => p.d).join(' ');
    assert.ok(paths && !geometry.has(paths), role);
    geometry.add(paths);
    for (const part of parts) {
      if (part.finish === 'pearl') {
        assert.ok(part.r > 0 && [part.x, part.y].every(v => v >= part.r && v <= 100 - part.r), role);
        continue;
      }
      assert.match(part.d, /^M/);
      assert.ok(part.width > 0);
      for (const cmd of part.d.split(/(?=[MLQCZ])/)) {
        const values = cmd.slice(1).trim();
        const coords = values ? values.split(' ') : [];
        assert.equal(coords.length, commands[cmd[0]], role);
        for (const value of coords) {
          assert.match(value, /^\d+(?:\.\d+)?$/);
          assert.ok(+value <= 100, role);
        }
      }
    }
  }
});
