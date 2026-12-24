// A bounded, owner-initiated wait for one saved person. No peer addresses,
// SDP, labels or media in this exchange. The existing family meeting server
// only pairs two opaque requests, so an operator cannot authorize a visit.
'use strict';
const {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomBytes,
  sign,
  verify,
} = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const nonce = () => randomBytes(16).toString('hex');
const valid = (value) =>
  typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);

function rings(post, active, idle) {
  const pending = new Map();
  function discard(id) {
    pending.get(id)?.screen?.close();
    clearTimeout(pending.get(id)?.timer);
    pending.delete(id);
  }
  async function ring(item, input, disconnected, displays) {
    const { id, action, review, waitId } = input;
    const scoped = waitId !== undefined;
    if (
      scoped &&
      (!['wait', 'ask'].includes(action) || !valid(waitId) || !displays)
    )
      return [400];
    const deciding = ['accept', 'decline', 'dismiss'].includes(action);
    const caller = action === 'ask';
    if (
      deciding
        ? Object.keys(input).length !== 4 || !valid(review)
        : Object.keys(input).length !== (scoped ? 4 : 3) ||
          (!caller && action !== 'wait')
    )
      return [400];
    if (active.has(id)) return [409];
    const current = pending.get(id);
    if (deciding && (!current || review !== current.review)) return [410];
    let accepting;
    if (current) {
      if (!deciding) return [409];
      const expired =
        Date.now() >= current.expires || performance.now() >= current.until;
      // Consume the review once. Only keep a TV that actually asked the
      // owner to accept, and only until both signed receipts arrive.
      if (action === 'accept' && !expired && current.screen?.keeping?.()) {
        accepting = current.screen;
        clearTimeout(current.timer);
        pending.delete(id);
      } else discard(id);
      if (action === 'dismiss') return [200, { dismissed: true }];
      if (expired) return [410];
    }
    const controller = new AbortController();

    const keys = [item.own.x, item.peer].sort();
    const side = keys[0] === item.own.x ? 0 : 1;
    const requester = caller ? side : 1 - side;
    const waiting = action === 'wait';
    const limit = waiting ? 300000 : deciding ? 10000 : 90000;
    const outgoingTV = scoped && caller;
    let until = Date.now() + (outgoingTV ? 60000 : limit);
    const screen = scoped
      ? displays.begin(waitId, until, outgoingTV ? controller : undefined)
      : undefined;
    if (scoped && !screen) return [409];
    active.set(id, controller);
    const signal = AbortSignal.any([disconnected, controller.signal]);
    let timer;
    function checkLive() {
      signal.throwIfAborted();
      if (Date.now() >= until || (outgoingTV && !screen.live())) throw Error();
    }
    let attempt = current?.attempt ?? '';
    async function send(phase, data, allowIdle = false) {
      checkLive();
      const room = createHash('sha256')
        .update(
          JSON.stringify(['visit-request-v1', keys, requester, phase, attempt]),
        )
        .digest('hex');
      const result = await post(
        room,
        side,
        data,
        AbortSignal.any([signal, AbortSignal.timeout(50000)]),
        allowIdle,
      );
      checkLive();
      return result;
    }
    try {
      // Hold the owner request locally. Only a fresh TV press may make
      // contact, and the TV never receives a name or a signing credential.
      if (outgoingTV) {
        timer = setTimeout(() => controller.abort(), 60000).unref();
        until = await screen.waitForRing(signal);
        clearTimeout(timer);
      }
      timer = setTimeout(() => controller.abort(), limit).unref();
      // Only an ordinary empty wait can renew. Never retry a choice or an
      // ambiguous network failure, and never spin on a rapid 408 response.
      if (!deciding) {
        while (true) {
          const local = nonce();
          const other = await send('hello', local, waiting);
          if (other === idle && waiting) {
            await delay(1000, undefined, { signal });
            continue;
          }
          if (!valid(other) || other === local) throw Error();
          attempt = side === 0 ? local + other : other + local;
          break;
        }
      }
      const privateKey = createPrivateKey({ key: item.own, format: 'jwk' });
      const peerKey = createPublicKey({
        key: { kty: 'OKP', crv: 'Ed25519', x: item.peer },
        format: 'jwk',
      });
      function message(who, intent) {
        return Buffer.from(
          JSON.stringify([
            'Crux Garden visit request v1',
            keys,
            requester,
            attempt,
            who,
            intent,
          ]),
        );
      }
      async function prove(phase, intent, choices) {
        const proof = sign(null, message(side, intent), privateKey).toString(
          'base64url',
        );
        const data = await send(phase, proof);
        if (typeof data !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(data))
          throw Error();
        const bytes = Buffer.from(data, 'base64url');
        if (bytes.toString('base64url') !== data) throw Error();
        const choice = choices.find((value) =>
          verify(null, message(1 - side, value), peerKey, bytes),
        );
        if (!choice) throw Error();
        return choice;
      }
      if (!deciding) {
        await prove('intent', action, [caller ? 'wait' : 'ask']);
        if (waiting) {
          const review = nonce(),
            expires = Math.min(until, Date.now() + 30000);
          screen?.ready(expires);
          pending.set(id, {
            screen,
            review,
            attempt,
            expires,
            until: performance.now() + 30000,
            timer: setTimeout(
              () => discard(id),
              Math.max(0, expires - Date.now()),
            ).unref(),
          });
          return [200, { review, expires }];
        }
      }
      // A TV refusal can reach this service just before the private
      // computer clicks Accept. Don't sign an approval in that race.
      const answer = current?.screen?.declined() ? 'decline' : action;
      const decision = await prove(
        'decision',
        caller ? 'pending' : answer,
        caller ? ['accept', 'decline'] : ['pending'],
      );
      if (answer === 'decline' || decision === 'decline')
        return [200, { declined: true }];
      // The requester must still be present after receiving the approval.
      // Never exchange connection codes on an abandoned invitation.
      await prove('receipt', 'received', ['received']);
      checkLive();
      // Private response only. No local screen identifier goes to the
      // rendezvous, the other Home or the signed transcript.
      const choice = outgoingTV ? screen : accepting;
      const nextId = choice?.keeping?.() ? choice.retain() : undefined;
      return [200, { attempt, side, ...(nextId && { nextId }) }];
    } catch {
      controller.abort();
      return [502];
    } finally {
      clearTimeout(timer);
      accepting?.close();
      if (screen && pending.get(id)?.screen !== screen) screen.close();
      if (active.get(id) === controller) active.delete(id);
    }
  }
  return { discard, ring, busy: (id) => pending.has(id) };
}
module.exports = { rings };
