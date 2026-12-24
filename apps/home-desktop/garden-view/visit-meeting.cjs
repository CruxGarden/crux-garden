// Personal owner only. A contact can never choose where Home sends codes.
// The owner API never returns the credential or accepts a URL during exchange.
'use strict';
const { createHash } = require('node:crypto');
const { isAbsolute } = require('node:path');
const fs = require('node:fs');
const { withInput, readAt } = require('./home-backup-profile.cjs');

function familyMeeting(file) {
  const config = readMeetingFile(file);
  if (config) return createMeeting(config.origin, config.token);
}

function readMeetingFile(file) {
  if (!file || !isAbsolute(file)) return;
  try {
    const { origin, token } = withInput(
      file,
      (fd, size) => {
        const info = fs.fstatSync(fd);
        if (
          process.platform !== 'win32' &&
          (info.uid !== process.getuid() || info.mode & 0o077)
        )
          throw Error();
        return JSON.parse(readAt(fd, size).toString('utf8'));
      },
      4096,
    );
    return { origin, token };
  } catch {
    return;
  }
}

function createMeeting(origin, token) {
  try {
    if (typeof origin !== 'string' || origin.length > 300) return;
    const url = new URL(origin);
    if (
      url.origin !== origin ||
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) ||
      typeof token !== 'string' ||
      !/^[a-zA-Z0-9_-]{43,128}$/.test(token)
    )
      return;
    const active = new Map();
    const idle = Symbol('idle');
    async function post(room, side, data, signal, allowIdle = false) {
      const response = await fetch(origin + '/v1/meet', {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ room, side, data }),
      });
      if (allowIdle && response.status === 408) {
        await response.body?.cancel();
        return idle;
      }
      if (!response.ok || !response.body) throw Error();
      const chunks = [];
      let bytes = 0;
      for await (const chunk of response.body) {
        if ((bytes += chunk.length) > 66000) throw Error();
        chunks.push(chunk);
      }
      signal.throwIfAborted();
      return JSON.parse(Buffer.concat(chunks)).data;
    }
    const requests = require('./visit-ring.cjs').rings(post, active, idle);
    function cancel(id) {
      requests.discard(id);
      active.get(id)?.abort();
      active.delete(id);
    }
    async function exchange(item, input, disconnected, groupSide) {
      const { id, phase, attempt, data } = input;
      const keys = [item.own.x, item.peer].sort();
      const group = groupSide !== undefined;
      const side = group ? groupSide : keys[0] === item.own.x ? 0 : 1;
      const reviewing = input.op === 'reviewExchange';
      const valid = group ? validChat : reviewing ? validReview : validCode;
      const start = phase === 'ready';
      const sending = (phase === 'offer' ? 0 : 1) === side;
      if (
        Object.keys(input).length !== 5 ||
        !['ready', 'offer', 'answer'].includes(phase) ||
        typeof data !== 'string' ||
        typeof attempt !== 'string' ||
        (start
          ? attempt !== '' || !/^[a-f0-9]{32}$/.test(data)
          : !/^[a-f0-9]{64}$/.test(attempt) ||
            (sending ? !valid(data) : data !== ''))
      )
        return [400];
      if (active.has(id) || requests.busy(id)) return [409];
      const controller = new AbortController();
      active.set(id, controller);
      const signal = AbortSignal.any([
        disconnected,
        controller.signal,
        AbortSignal.timeout(50000),
      ]);
      try {
        // Pair-specific public keys serve only as an opaque meeting address.
        // Every round after readiness uses both Homes' fresh random values.
        const room = createHash('sha256')
          .update(
            JSON.stringify([
              group
                ? 'reviewed chat'
                : reviewing
                  ? ['private review', ...keys]
                  : keys,
              phase,
              attempt,
            ]),
          )
          .digest('hex');
        const other = await post(room, side, data, signal);
        if (
          typeof other !== 'string' ||
          (start
            ? !/^[a-f0-9]{32}$/.test(other) || other === data
            : sending
              ? other !== ''
              : !valid(other))
        )
          throw Error();
        return [200, { side, data: other }];
      } catch {
        controller.abort();
        return [502];
      } finally {
        if (active.get(id) === controller) active.delete(id);
      }
    }
    return { origin, exchange, cancel, ring: requests.ring };
  } catch {
    return;
  }
}
function validReview(data) {
  return (
    data.length <= 65536 &&
    /^crux-review-1\.[A-Za-z0-9+/]+={0,2}\.[A-Za-z0-9_-]{86}$/.test(data)
  );
}
function validChat(data) {
  return (
    data.length <= 65536 &&
    /^crux-chat-2\.[A-Za-z0-9+/]+={0,2}\.[A-Za-z0-9_-]{86}$/.test(data)
  );
}
function validCode(data) {
  return (
    data.length <= 65536 &&
    /^crux-return-1\.[A-Za-z0-9+/]+={0,2}\.[A-Za-z0-9_-]{86}$/.test(data)
  );
}
module.exports = { familyMeeting, createMeeting, readMeetingFile };
