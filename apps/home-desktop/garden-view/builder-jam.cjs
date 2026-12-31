// One personal Home process, one active Connect tab and one local Builder.
// Each side opts in with a private per-session ID. Neither learns the other's
// ID. No saved project, owner identity, callback, audio or transport credentials
// travel over this bridge. The caller is responsible for authenticating the tab.
const { validSource, voices } = require('./builder-projects.cjs');
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const leaseMs = 8000;
const ended = { active: false, ended: true };

function createJam(clock = () => performance.now()) {
  let session = {},
    timeout;
  function reset() {
    clearTimeout(timeout);
    session = {};
  }
  function expire() {
    const now = clock();
    if (Object.values(session).some((side) => side.until <= now)) reset();
  }

  function exchange(side, frame) {
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return;
    const { action, bridgeId, body, voice, beatEpoch } = frame;
    const web = side === 'web';
    const keys = ['action', 'bridgeId'];
    if (typeof bridgeId !== 'string' || !uuid.test(bridgeId)) return;
    let timbre;
    if (action === 'join' || action === 'poll') {
      keys.push('body', 'voice');
      if (web) {
        keys.push('beatEpoch');
        if (
          !Number.isSafeInteger(beatEpoch) ||
          Math.abs(Date.now() - beatEpoch) > 86400000
        )
          return;
      }
      timbre = web ? voices.indexOf(voice) : voice;
      if (
        !Number.isInteger(timbre) ||
        timbre < 0 ||
        timbre >= voices.length ||
        !validSource('music', body)
      )
        return;
    } else if (action !== 'leave') return;
    if (Object.keys(frame).some((key) => !keys.includes(key))) return;

    expire();
    const local = session[side];
    const peer = session[web ? 'qt' : 'web'];
    // Poll cannot rejoin after timeout. A second tab cannot claim, observe
    // or terminate an existing tab's link even with the same owner credential.
    if (local ? local.bridgeId !== bridgeId : action !== 'join') return ended;
    if (action === 'leave') {
      reset();
      return ended;
    }
    session[side] = {
      bridgeId,
      body,
      timbre,
      beatEpoch,
      until: clock() + leaseMs,
    };
    clearTimeout(timeout);
    timeout = setTimeout(reset, leaseMs);
    timeout.unref();
    if (!peer) return { active: false };
    return {
      active: true,
      peerBody: peer.body,
      peerVoice: web ? voices[peer.timbre] : peer.timbre,
      ...(!web && { beatEpoch: peer.beatEpoch }),
    };
  }

  return {
    web: (frame) => exchange('web', frame),
    native: (frame) => exchange('qt', frame),
    close: reset,
  };
}
module.exports = { createJam };
