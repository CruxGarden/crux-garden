const { before, test } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { randomUUID } = require('node:crypto');
const { runInNewContext } = require('node:vm');
const { build } = require('esbuild');
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// Render Atlas against an isolated owner projection. Collect the same actions
// React passes to the controls, without a browser, device or Home profile.
let Atlas, reply, request;
before(async () => {
  const result = await build({
    entryPoints: [join(__dirname, '../src/Atlas.tsx')],
    bundle: true,
    packages: 'external',
    jsx: 'automatic',
    format: 'cjs',
    write: false,
    plugins: [{
      name: 'fixture',
      setup(builder) {
        builder.onResolve({ filter: /^\.\/useHomeRead$/ }, () => ({ path: 'owner', external: true }));
      },
    }],
  });
  const mod = {};
  const owner = {
    unavailableAddress: 'Unavailable',
    useHomeRead(path) {
      request = path;
      return reply;
    },
  };
  runInNewContext(result.outputFiles[0].text, {
    module: mod, URLSearchParams,
    require: (name) => name === 'owner' ? owner : require(name),
  });
  Atlas = mod.exports.Atlas;
});

const library = randomUUID(), apps = randomUUID(), origin = randomUUID(), related = randomUUID();
const note = { id: randomUUID(), parentId: library, title: 'Connect', note: true };
const version = { id: randomUUID(), parentId: note.id, title: 'First draft', version: true };
const path = '/garden/' + library + '/crux/' + note.id;
const context = path + '?gate=' + origin + '&graft=' + related;
const saved = context + '&growth=' + version.id;

function render(item, graph, place, recovery, neighbor, canBuildApps = true) {
  let tree, moved;
  const actions = [];
  reply = {
    recovery,
    data: recovery ? undefined : {
      revision: '1', canBuildApps,
      place: { library, apps, home: randomUUID(), shortcuts: [], ...place },
      window: { focus: item.id, ids: [version.id], total: 1, start: 0 },
      nodes: [item, ...[neighbor ?? note, version].filter(row => row.id !== item.id)],
      edges: neighbor ? [{ src: item.id, dst: neighbor.id, placement: false }] : [],
      detail: { id: item.id, children: 1, tags: [] },
    },
  };
  const props = {
    library, selected: library, token: 'private-test-token', revision: '1',
    graph: { group: 0, focus: item.id, view: 'Meta', ...graph },
    tools: { visit: [{ label: 'Visit family', open: () => actions.push('visit') }] },
    back: () => actions.push('back'), forward: () => actions.push('forward'),
    open: id => actions.push(id),
    project: (next, follow) => { moved = { next, follow }; },
  };
  const html = renderToStaticMarkup(createElement(function View() {
    tree = Atlas(props);
    return tree;
  }));
  const controls = [];
  function collect(element) {
    if (Array.isArray(element)) return element.forEach(collect);
    if (!element?.props) return;
    controls.push(element.props);
    collect(element.props.children);
  }
  collect(tree);
  const click = name => controls.find(p => p.children === name || p.children?.props?.label === name).onClick();
  return { html, controls, click, actions, move: () => moved };
}

test('Versions, View current and a newly marked version keep the Gate and Graft of this note', () => {
  const current = render(note, { address: context }, { address: context, exact: true });
  assert.doesNotMatch(current.html, /Visit family|private-test-token/);
  current.click(version.title);
  assert.equal(current.move().next.address, saved);
  assert.equal(current.move().next.focus, version.id);
  assert.equal(current.move().follow, true);
  const old = render(version, current.move().next, { address: saved, exact: true });
  const query = new URL(request, 'http://localhost').searchParams;
  assert.equal(query.get('id'), version.id);
  assert.equal(query.get('address'), saved);
  assert.equal(query.has('graft'), false);
  old.click('View current');
  assert.equal(old.move().next.address, context);
  assert.equal(old.move().next.focus, note.id);
  const marked = randomUUID();
  current.controls.find(p => p.note === note.id).visit(marked);
  assert.equal(current.move().next.address, context + '&growth=' + marked);
  current.click('Apps');
  assert.equal(current.move().next.focus, apps);
  assert.equal(current.move().next.address, undefined);
});

test('Removing an Apps shortcut clears only its Graft and stays at the same Library identity', () => {
  const address = path + '?gate=' + origin + '&graft=' + apps;
  const app = render(note, { address }, {
    address, exact: true, graft: apps, app: { pages: [], pinned: true },
  });
  app.controls.find(p => p.app).changed('removeFromApps', note.id);
  assert.equal(app.move().next.address, path + '?gate=' + origin);
  assert.equal(app.move().next.graft, undefined);
  assert.equal(app.move().follow, undefined);
});

test('A malformed local app can be edited or unpinned but cannot run or be added to Apps', () => {
  const address = path + '?gate=' + origin + '&graft=' + apps;
  const pinned = render(note, { address }, {
    address, exact: true, graft: apps, repair: { pinned: true },
  });
  assert.match(pinned.html, /Edit app/);
  assert.match(pinned.html, /Remove from Apps/);
  assert.doesNotMatch(pinned.html, /Run app|Add to Apps|New app/);
  pinned.controls.find(p => p.app).changed('removeFromApps', note.id);
  assert.equal(pinned.move().next.address, path + '?gate=' + origin);
  const place = { address: path, repair: { pinned: false } };
  const local = render(note, {}, place);
  assert.match(local.html, /Edit app/);
  assert.doesNotMatch(local.html, /Run app|Add to Apps|Remove from Apps|New app/);
  const readOnly = render(note, {}, place, null, null, false);
  assert.doesNotMatch(readOnly.html, /Edit app|Remove from Apps|Run app|Add to Apps|New app/);
});

test('A graph neighbor uses the linked address Home provided, separately from placements and Apps', () => {
  const source = { id: origin, parentId: randomUUID(), title: note.title };
  const address = '/garden/' + source.parentId + '/crux/' + origin;
  const linkedAddress = path + '?gate=' + origin + '&graft=' + origin;
  const neighbor = { ...note, linkedAddress };
  function follow(from, destination, shortcuts = []) {
    const screen = render(from, { view: 'Graph' }, { address, shortcuts }, null, destination);
    screen.controls.find(p => p.near).go(destination.id);
    assert.equal(screen.move().next.focus, destination.id);
    return screen.move().next;
  }
  const linked = follow(source, neighbor);
  assert.equal(linked.address, linkedAddress);
  assert.equal(linked.graft, undefined);
  assert.equal(follow(source, note).address, undefined);
  assert.equal(follow({ ...source, id: library }, neighbor).address, undefined);
  const pinned = follow({ ...source, id: apps }, neighbor, [note.id]);
  assert.equal(pinned.graft, apps);
  assert.equal(pinned.address, undefined);
});

test('Connect and Builder actions require the installed role and an explicit choice', () => {
  const connect = render({ ...note, role: 'visit', title: 'Builder' }, {}, { address: path });
  assert.deepEqual(connect.actions, []);
  assert.doesNotMatch(connect.html, /New app/);
  connect.click('Visit family');
  assert.deepEqual(connect.actions, ['visit']);
  const builder = render({ ...note, role: 'builder' }, {}, { address: path });
  assert.match(builder.html, /New app/);
  assert.doesNotMatch(builder.html, /Visit family/);
  assert.deepEqual(builder.actions, []);
});

test('Invalid shortcut, moved target or missing exact resolution leaves Back, Forward and Library available', () => {
  for (const screen of [
    render(note, { graft: apps }, { address: path }),
    render(note, { focus: randomUUID() }, { address: path }),
    render(note, { address: context }, { address: path }),
    render(note, {}, {}, createElement('p', { role: 'alert' }, 'Removed')),
  ]) {
    assert.match(screen.html, /role="alert"/);
    assert.doesNotMatch(screen.html, /Connect|Run app|Open in Files/);
    screen.click('Back');
    screen.click('Forward');
    screen.click('Open Library in Files');
    assert.deepEqual(screen.actions, ['back', 'forward', library]);
  }
});
