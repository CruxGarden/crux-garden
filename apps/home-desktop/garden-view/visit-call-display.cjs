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
    if (current.started && remaining() <= 0) {
      close();
      return false;
    }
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
  // Polling and sleep must never extend a request beyond one minute.
  function remaining() {
    const start = current.started;
    return start
      ? 60000 -
          Math.max(Date.now() - start.wall, performance.now() - start.time)
      : Infinity;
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
      Math.max(1, Math.ceil(Math.min(remaining(), delay))),
    );
    current.timer.unref?.();
  }
  function stage() {
    const name = personalStage();
    return current.group
      ? 'group' + name[0].toUpperCase() + name.slice(1)
      : name;
  }
  function personalStage() {
    if (current.started) {
      if (!current.pending) return current.mode;
      if (current.pending === 'declineCall') return 'decliningCall';
      return current.pending === 'requestAudio' ? 'reviewAudio' : 'reviewVideo';
    }
    if (current.pending === 'end') return 'ending';
    if (current.pending === 'audio') return 'switching';
    const mic =
      current.pending === 'mute' ? 'muting' : current.muted ? 'muted' : 'live';
    return current.video ? mic + 'Video' : mic;
  }
  function owner(input, retainSocket = false) {
    if (!offer) return [403];
    const { id, action, muted, video } = input;
    const group = input.op === 'groupDisplay';
    const request = input.op === 'callRequest';
    const incoming =
      request &&
      ['incomingAudio', 'incomingVideo', 'incomingBoth'].includes(action);
    const shape = request
      ? Object.keys(input).length === 3 &&
        (incoming ||
          ['start', 'stop', 'sync', 'confirmAudio', 'confirmVideo'].includes(
            action,
          ))
      : (group || input.op === 'callDisplay') &&
        Object.keys(input).length === 5 &&
        typeof muted === 'boolean' &&
        typeof video === 'boolean' &&
        ['start', 'stop', 'sync'].includes(action);
    if (!shape || typeof id !== 'string' || !/^[0-9a-f]{32}$/.test(id))
      return [400];
    if (action === 'start' || incoming) {
      if (active() || requestActive()) return [409];
      const key = randomBytes(16).toString('hex');
      current = {
        id,
        key,
        group,
        muted,
        video,
        owner: seen(),
        remote: seen(),
        started: request ? seen() : undefined,
        mode: incoming ? action : 'chooseCall',
      };
      watch();
      offer({ key, stage: stage(), offer: true });
    } else {
      if (
        !active() ||
        id !== current.id ||
        group !== current.group ||
        request !== !!current.started
      )
        return [410];
      if (action === 'stop') {
        close();
        return [200, { state: 'closed' }];
      }
      if (request) {
        if (action === 'sync') {
          if (current.pending === 'declineCall') {
            close();
            return [200, { state: 'declined' }];
          }
          current.owner = seen();
          return [200, { state: current.pending || 'linked' }];
        }
        // Only the private owner can consume the exact reviewed choice.
        // This signal grants neither capture nor controls over a live call.
        const expected =
          action === 'confirmAudio' ? 'requestAudio' : 'requestVideo';
        if (current.pending !== expected) return [409];
        // Always retire the request, even when the caller keeps its transport.
        close(!retainSocket);
        return [200, { state: 'confirmed' }];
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
    if (current.started) {
      if (
        !current.pending &&
        ((action === 'requestAudio' && current.mode !== 'incomingVideo') ||
          (action === 'requestVideo' && current.mode !== 'incomingAudio') ||
          (action === 'declineCall' && current.mode !== 'chooseCall'))
      ) {
        current.pending = action;
      } else if (action !== 'poll') {
        close();
        return { key, stage: 'closed' };
      }
      current.remote = seen();
      return { key, stage: stage() };
    }
    // A shared TV can reduce this household's capture only. Never forward
    // a room-wide end command, even if a different TV sends it directly.
    if (current.group && !['poll', 'mute', 'audio'].includes(action)) {
      close();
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
