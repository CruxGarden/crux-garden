// One local display per live wait. Only the owner knows waitId. The separate
// browser may review one incoming request or ring one owner-selected person.
'use strict';
const { randomBytes } = require('node:crypto');
const presenceMs = 8000;
const nonce = () => randomBytes(16).toString('hex');
function visitDisplays() {
  const waits = new Map();
  function begin(waitId, expires, caller) {
    if (waits.has(waitId)) return;
    const entry = {
      expires,
      caller,
      until: performance.now() + (caller ? 60000 : 300000),
    };
    waits.set(waitId, entry);
    return {
      live: () => live(entry),
      waitForRing(signal) {
        return new Promise((resolve, reject) => {
          signal.throwIfAborted();
          const cancel = () => reject(Error());
          signal.addEventListener('abort', cancel, { once: true });
          entry.ring = () => {
            signal.removeEventListener('abort', cancel);
            entry.ring = undefined;
            entry.expires = Date.now() + 90000;
            entry.until = performance.now() + 90000;
            resolve(entry.expires);
          };
        });
      },
      ready(expires) {
        entry.expires = expires;
        entry.until = Math.min(entry.until, performance.now() + 30000);
        entry.ready = true;
      },
      declined: () => entry.declined === true,
      close() {
        clearTimeout(entry.lease);
        if (waits.get(waitId) === entry) waits.delete(waitId);
      },
    };
  }
  function live(entry) {
    return (
      entry &&
      !entry.caller?.signal.aborted &&
      Date.now() < entry.expires &&
      performance.now() < entry.until &&
      (!entry.lastSeen ||
        (performance.now() < entry.lastSeen + presenceMs &&
          Date.now() < entry.seenAt + presenceMs))
    );
  }
  function owner(input) {
    const { waitId, action } = input;
    if (Object.keys(input).length !== 3) return [400];
    const entry = waits.get(waitId);
    if (!live(entry)) return [410];
    if (action === 'link' && !entry.ready && !entry.display) {
      const link = nonce();
      entry.display = { link };
      return [200, { link }];
    }
    if (action === 'stop') {
      entry.caller?.abort();
      entry.display = undefined;
      return [200, { state: 'closed' }];
    }
    if (action !== 'check') return [400];
    if (entry.declined) return [200, { state: 'decline' }];
    const display = entry.display;
    return [
      200,
      {
        state: !display
          ? 'closed'
          : display.choice || (display.ticket ? 'linked' : 'waiting'),
      },
    ];
  }
  function viewer(action, credential) {
    if (!/^Display [a-f0-9]{32}$/.test(credential)) return;
    const key = credential.slice(8);
    for (const entry of waits.values()) {
      const display = entry.display;
      if (!display || !live(entry)) continue;
      if (action === 'claim' && display.link === key) {
        display.link = undefined;
        display.ticket = nonce();
        return { ticket: display.ticket };
      }
      if (display.ticket !== key) continue;
      if (action === 'leave') {
        entry.caller?.abort();
        entry.display = undefined;
        return { stage: 'closed' };
      }
      if (entry.caller) {
        if (action === 'ring' && entry.ring) {
          display.choice = 'ring';
          entry.ring();
        } else if (action !== 'poll') return;
        // A killed tab may never send leave. Lost presence cancels even
        // when the meeting server still has an outstanding request.
        entry.lastSeen = performance.now();
        entry.seenAt = Date.now();
        clearTimeout(entry.lease);
        entry.lease = setTimeout(
          () => entry.caller.abort(),
          presenceMs,
        ).unref();
        return { stage: display.choice ? 'asking' : 'prepared' };
      }
      if (action === 'ask' || action === 'decline') {
        if (!entry.ready || display.choice) return;
        display.choice = action;
        if (action === 'decline') entry.declined = true;
      } else if (action !== 'poll') return;
      return {
        stage:
          display.choice === 'decline'
            ? 'closed'
            : display.choice
              ? 'review'
              : entry.ready
                ? 'request'
                : 'waiting',
      };
    }
  }
  return { begin, owner, viewer };
}
module.exports = { visitDisplays };
