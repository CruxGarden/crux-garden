// No WebView, camera, microphone, files or external traffic.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
const source = readFileSync(new URL('../trial/visit-bridge.js', import.meta.url), 'utf8');
let receive, click, pause, hide, title;
let track = { readyState: 'live' };
const window = {
  addEventListener(type, handler) {
    if (type === 'pagehide') hide = handler;
    else { assert.equal(type, 'message'); receive = handler; }
  },
  removeEventListener() {},
  alert() {},
};
const document = {
  hidden: false,
  title: 'Visit family',
  querySelector(selector) { assert.equal(selector, 'title'); return this; },
  addEventListener(type, handler) {
    if (type === 'visibilitychange') pause = handler;
    else { assert.equal(type, 'click'); click = handler; }
  },
};
class MutationObserver {
  constructor(handler) { title = handler; }
  observe(element) { assert.equal(element, document); }
}
let requested = 0;
const navigator = { mediaDevices: { getUserMedia: async () => {
  requested++;
  return { getTracks: () => [track] };
} } };
runInNewContext(source, { window, navigator, document, MutationObserver, btoa, Response });

let cancel = false;
const calls = [];
const local = {
  postMessage(text) {
    const { id, body } = JSON.parse(text);
    calls.push(body);
    const status = cancel ? 409 : 200;
    const data = { saved: true, contacts: [{ id: '1', label: 'A' }, { id: '2', label: 'B' }] };
    this.onmessage({ data: JSON.stringify({ id, status, data }) });
  },
};
receive({ data: 'visit', ports: [local] });
await assert.rejects(window.fetch('https://owner.invalid/api/files', { method: 'POST' }));
await assert.rejects(window.fetch('/exchange', { method: 'GET' }));
await assert.rejects(window.fetch('/exchange', { method: 'POST', body: '{}', signal: AbortSignal.abort() }));
assert.equal(calls.length, 0);
const status = await window.fetch('/exchange', { method: 'POST', body: '{"action":"direct-status"}' });
assert.equal((await status.json()).contacts.length, 2);
const bytes = Buffer.alloc(70000, 0xf7);
const file = new Blob([bytes]);
assert.equal(await window.saveVisitFile('test', file), true);
assert.deepEqual(calls.map(c => c.action), ['direct-status', 'save-open', 'save-chunk', 'save-chunk', 'save-chunk', 'save-end']);
assert.deepEqual(Buffer.concat(calls.slice(2, -1).map(c => Buffer.from(c.chunk, 'base64'))), bytes);
cancel = true;
assert.equal(await window.saveVisitFile('test', file), false);
assert.equal(window.visitChoosingDocument, false);
assert.equal(calls.at(-1).action, 'save-open');
const capture = () => navigator.mediaDevices.getUserMedia({ audio: true, video: true });
await assert.rejects(capture());
assert.equal(requested, 0);
document.title = 'TV call';
await capture();
const choose = () => {
  let denied = false;
  click({ target: { matches: () => true }, preventDefault() { denied = true; } });
  return !denied;
};
assert.equal(choose(), false);
assert.equal(await window.saveVisitFile('test', file), false);
track.readyState = 'ended';
assert.equal(choose(), true);
await assert.rejects(navigator.mediaDevices.getUserMedia({ video: true }));
window.visitChoosingDocument = false;
for (const interrupt of [
  () => { document.title = 'Call paused'; title(); document.title = 'TV call'; title(); },
  () => { document.hidden = true; pause(); document.hidden = false; pause(); },
  () => hide(),
]) {
  // Simulate a permission prompt still pending as a second call starts.
  track = { readyState: 'live', stop() { this.readyState = 'ended'; } };
  const first = capture();
  const second = capture();
  assert.equal(choose(), false);
  interrupt();
  await Promise.all([assert.rejects(first), assert.rejects(second)]);
  assert.equal(track.readyState, 'ended');
  track.readyState = 'live';
  await capture();
  interrupt();
  assert.equal(track.readyState, 'ended');
}
assert.equal(requested, 7);
console.log('Android scoped bridge, contact status, document streaming and capture cancellation passed');
