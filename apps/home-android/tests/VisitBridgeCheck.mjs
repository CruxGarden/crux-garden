// No WebView, camera, microphone, files or external traffic.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
const source = readFileSync(new URL('../trial/visit-bridge.js', import.meta.url), 'utf8');
let receive, click;
let track = { readyState: 'live' };
const window = {
  addEventListener(type, handler) { assert.equal(type, 'message'); receive = handler; },
  removeEventListener() {},
  alert() {},
};
const document = {
  hidden: false,
  addEventListener(type, handler) { assert.equal(type, 'click'); click = handler; },
};
const navigator = { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) } };
runInNewContext(source, { window, navigator, document, btoa, Response });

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
await navigator.mediaDevices.getUserMedia({ audio: true });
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
console.log('Android scoped bridge, contact status, document streaming and capture guards passed');
