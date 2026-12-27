// One local display per live wait. Only the owner knows waitId. The separate
// browser may review one incoming request or ring one owner-selected person.
'use strict';
const { randomBytes } = require('node:crypto');
const presenceMs = 8000;
const nonce = () => randomBytes(16).toString('hex');
function visitDisplays(offerDisplay, test = false) {
  const waits = new Map();
  function requestActive() {
    for (const entry of waits.values())
      if (live(entry) && entry.display?.native) return true;
    return false;
  }
  const calls = require('./visit-call-display.cjs').callDisplay(
    offerDisplay,
    () => requestActive() || !!lan?.busy(),
    presenceMs,
  );
  const lan =
    offerDisplay &&
    require('./visit-lan.cjs').privateScreen(
      test,
      () => requestActive() || calls.active(),
    );
  // Release the old key before delivering a replacement, even when the
  // owner revokes and relinks between two polls on the private pipe.
  function release(entry) {
    const prior = entry.display;
    entry.display = undefined;
    if (prior?.lan) lan.release(prior.lan);
    else if (prior?.native)
      offerDisplay({ key: prior.ticket, stage: 'closed' });
  }
  function begin(waitId, expires, caller) {
    if (waits.has(waitId)) return;
    const entry = {
      expires,
      caller,
      until: performance.now() + (caller ? 60000 : 300000),
    };
    waits.set(waitId, entry);
    const keeping = () =>
      Boolean(
        waits.get(waitId) === entry &&
        live(entry) &&
        entry.display?.keep &&
        entry.display.choice === (entry.caller ? 'ring' : 'ask'),
      );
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
      keeping,
      retain() {
        if (!keeping()) return;
        const nextId = lan.retain(entry.display.lan);
        if (nextId) entry.display = undefined;
        return nextId;
      },
      declined: () => entry.declined === true,
      close() {
        release(entry);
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
    if (input.op === 'tvVisit') {
      const entry = waits.get(waitId);
      if (
        !lan ||
        Object.keys(input).length !== (input.keep === true ? 4 : 3) ||
        typeof input.id !== 'string'
      )
        return [400];
      if (!live(entry)) return [410];
      if (entry.ready || entry.display) return [409];
      const display = {
        lan: input.id,
        ticket: nonce(),
        keep: input.keep === true,
      };
      const attached = lan.attach(
        input.id,
        entry.caller ? 'prepared' : 'waiting',
        () => entry.display === display && live(entry),
        (word) => viewer(word, 'Display ' + display.ticket, false, true),
      );
      if (!attached) return [409];
      entry.display = display;
      return [200, { state: 'linked' }];
    }
    if (Object.keys(input).length !== 3) return [400];
    const entry = waits.get(waitId);
    if (!live(entry)) return [410];
    if (action === 'link' && !entry.ready && !entry.display) {
      const link = nonce();
      entry.display = { link };
      return [200, offerDisplay ? { link, native: true } : { link }];
    }
    if (
      action === 'home' &&
      offerDisplay &&
      !entry.ready &&
      (!entry.display || entry.display.link)
    ) {
      // Move an unused link onto the private child pipe. No URL or owner
      // token crosses to QML. Never replace a grant already claimed there.
      if (requestActive() || calls.active() || lan?.busy()) return [409];
      const key = nonce();
      entry.display = { native: true, ticket: key };
      const result = viewer('poll', 'Display ' + key, true);
      if (!result) {
        entry.display = undefined;
        return [410];
      }
      offerDisplay({ key, stage: result.stage, offer: true });
      return [200, { state: 'linked' }];
    }
    if (action === 'stop') {
      entry.caller?.abort();
      release(entry);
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
  function viewer(action, credential, native = false, shared = false) {
    if (!/^Display [a-f0-9]{32}$/.test(credential)) return;
    const key = credential.slice(8);
    for (const entry of waits.values()) {
      const display = entry.display;
      if (
        !display ||
        Boolean(display.native) !== native ||
        Boolean(display.lan) !== shared ||
        !live(entry)
      )
        continue;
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
  function control(packet) {
    if (
      !offerDisplay ||
      !packet ||
      Object.keys(packet).length !== 2 ||
      typeof packet.key !== 'string' ||
      !/^[a-f0-9]{32}$/.test(packet.key) ||
      ![
        'poll',
        'ring',
        'ask',
        'decline',
        'leave',
        'requestAudio',
        'requestVideo',
        'declineCall',
        'mute',
        'audio',
        'end',
      ].includes(packet.action)
    )
      return;
    const { key, action } = packet;
    const call = calls.control(key, action);
    if (call) return call;
    const result = viewer(action, 'Display ' + key, true);
    return { key, stage: result?.stage ?? 'closed' };
  }
  return {
    begin,
    owner,
    viewer,
    control,
    call: calls.owner,
    screen: lan?.owner,
    close: lan?.close,
    native: !!offerDisplay,
  };
}
module.exports = { visitDisplays };
