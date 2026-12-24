// One local display per live wait. Only the owner knows waitId. The separate
// browser can exchange a link once and can only respond to this exact review.
'use strict';
const { randomBytes } = require('node:crypto');
const nonce = () => randomBytes(16).toString('hex');
function visitDisplays() {
  const waits = new Map();
  function begin(waitId, expires) {
    if (waits.has(waitId)) return;
    const entry = { expires, until: performance.now() + 300000 };
    waits.set(waitId, entry);
    return {
      ready(expires) {
        entry.expires = expires;
        entry.until = Math.min(entry.until, performance.now() + 30000);
        entry.ready = true;
      },
      declined: () => entry.declined === true,
      close() {
        if (waits.get(waitId) === entry) waits.delete(waitId);
      },
    };
  }
  function live(entry) {
    return (
      entry && Date.now() < entry.expires && performance.now() < entry.until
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
        entry.display = undefined;
        return { stage: 'closed' };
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
