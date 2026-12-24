// One browser-owned call. Neither the peer's call ID nor a saved contact
// identifies this grant. A new attempt always uses two fresh local secrets.
'use strict';
const { randomBytes } = require('node:crypto');

function callDisplay(offer, requestActive, lifetime) {
  let current;
  function close(notify = true) {
    if (!current) return;
    const { key, timer } = current;
    current = undefined;
    clearTimeout(timer);
    if (notify) offer({ key, stage: 'closed' });
  }
  // Either endpoint disappearing retires the controls. The call stays
  // with the owner, who can continue or end it in the browser.
  function active() {
    if (!current) return false;
    for (const seen of [current.owner, current.remote]) {
      if (
        Date.now() - seen.wall >= lifetime ||
        performance.now() - seen.time >= lifetime
      ) {
        close();
        return false;
      }
    }
    return true;
  }
  function seen() {
    return { wall: Date.now(), time: performance.now() };
  }
  function watch() {
    clearTimeout(current.timer);
    const delay =
      lifetime +
      Math.min(current.owner.time, current.remote.time) -
      performance.now();
    current.timer = setTimeout(
      () => {
        if (active()) watch();
      },
      Math.max(1, Math.ceil(delay)),
    );
    current.timer.unref?.();
  }
  function stage() {
    if (current.pending === 'end') return 'ending';
    if (current.pending === 'audio') return 'switching';
    const mic =
      current.pending === 'mute' ? 'muting' : current.muted ? 'muted' : 'live';
    return current.video ? mic + 'Video' : mic;
  }
  function owner(input) {
    if (!offer) return [403];
    const { id, action, muted, video } = input;
    if (
      Object.keys(input).length !== 5 ||
      typeof video !== 'boolean' ||
      typeof id !== 'string' ||
      !/^[0-9a-f]{32}$/.test(id) ||
      typeof muted !== 'boolean' ||
      !['start', 'stop', 'sync'].includes(action)
    )
      return [400];
    if (action === 'start') {
      if (active() || requestActive()) return [409];
      const key = randomBytes(16).toString('hex');
      current = { id, key, muted, video, owner: seen(), remote: seen() };
      watch();
      offer({ key, stage: stage(), offer: true });
    } else {
      if (!active() || id !== current.id) return [410];
      if (action === 'stop') {
        close();
        return [200, { state: 'closed' }];
      }
      // A downgrade is permanent. Never let stale state enable another route.
      if (!current.video && video) {
        close();
        return [409];
      }
      current.owner = seen();
      current.video = video;
      current.muted = muted;
      if (
        (current.pending === 'mute' && muted) ||
        (current.pending === 'audio' && !video)
      )
        current.pending = undefined;
      if (current.pending) return [200, { state: current.pending }];
    }
    return [200, { state: 'linked' }];
  }
  function control(key, action) {
    if (!active() || key !== current.key) return;
    if (action === 'leave') {
      close(false);
      return { key, stage: 'closed' };
    }
    // A concurrent browser action may have satisfied the request already.
    if (!current.pending && ['mute', 'audio', 'end'].includes(action)) {
      if (
        action === 'end' ||
        (action === 'mute' && !current.muted) ||
        (action === 'audio' && current.video)
      )
        current.pending = action;
    } else if (action !== 'poll') {
      close();
      return { key, stage: 'closed' };
    }
    current.remote = seen();
    return { key, stage: stage() };
  }
  return { active, owner, control };
}
module.exports = { callDisplay };
