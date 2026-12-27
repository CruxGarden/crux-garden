// One outbound TV connection to a private computer on the same LAN.
// A new TV compares digits on this TLS session. Both screens may opt
// into one short-lived return, which still requires fresh owner approval.
'use strict';
const tls = require('node:tls');
const { isIPv4 } = require('node:net');
const { randomBytes, timingSafeEqual } = require('node:crypto');
const { addresses, identity } = require('./devices.cjs');
const { callDisplay } = require('./visit-call-display.cjs');
const protocol = 'crux-visit-control-1';
const rememberProtocol = 'crux-visit-remember-1';
const pairProtocols = [rememberProtocol, protocol];
const returnSeconds = 30 * 60;
const options = { minVersion: 'TLSv1.3' };
const groupModes = [
  'groupLive',
  'groupMuted',
  'groupLiveVideo',
  'groupMutedVideo',
];
const groupPending = ['groupMuting', 'groupMutingVideo', 'groupSwitching'];
const modes = [
  ...groupModes,
  'prepared',
  'groupReady',
  'waiting',
  'chooseCall',
  'incomingAudio',
  'incomingVideo',
  'incomingBoth',
  'live',
  'liveVideo',
  'muted',
  'mutedVideo',
];
const replies = [
  ...modes,
  ...groupPending,
  'asking',
  'groupAsked',
  'waitingGroupCall',
  'request',
  'review',
  'muting',
  'mutingVideo',
  'switching',
  'ending',
  'reviewAudio',
  'reviewVideo',
  'waitingCall',
  'waitingControls',
  'waitingGroup',
  'decliningCall',
];
const actions = [
  'ring',
  'ask',
  'decline',
  'poll',
  'requestAudio',
  'requestVideo',
  'declineCall',
  'mute',
  'audio',
  'end',
  'leave',
];
const validId = (id) => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
const local = (ip, test) =>
  test
    ? ip === '127.0.0.1'
    : isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
function code(socket, purpose = 'control') {
  if (!pairProtocols.includes(socket.alpnProtocol)) throw Error();
  const bytes = socket.exportKeyingMaterial(
    4,
    purpose === 'microphone'
      ? 'EXPORTER-Crux-Visit-Mic-v1'
      : purpose === 'camera'
        ? 'EXPORTER-Crux-Visit-Camera-v1'
        : 'EXPORTER-Crux-Visit-Control-v1',
  );
  return String(bytes.readUInt32BE() % 100000000).padStart(8, '0');
}
function deadline(ms) {
  const wall = Date.now(),
    time = performance.now();
  const remaining = () =>
    Math.max(0, ms - Math.max(Date.now() - wall, performance.now() - time));
  const expired = () => remaining() <= 0;
  expired.remaining = remaining;
  return expired;
}
// One memory-only shortcut per process. Consume it before either side
// opens a socket, even on cancellation, failed reuse or a busy port.
function shortcut() {
  let value, timer;
  function forget() {
    clearTimeout(timer);
    value = undefined;
  }
  function available() {
    if (value?.expired()) forget();
    return !!value;
  }
  return {
    forget,
    available,
    save(data) {
      forget();
      value = { ...data, expired: deadline(returnSeconds * 1000) };
      timer = setTimeout(forget, returnSeconds * 1000).unref();
    },
    take() {
      if (!available()) return;
      const saved = value;
      forget();
      return saved;
    },
  };
}
// TLS callbacks can run while OpenSSL is still reading the handshake.
// Retire application state immediately, then close just the outer socket
// after the callback returns. It owns the underlying TCP connection.
function disconnect(socket) {
  if (!socket || socket.destroyed) return;
  socket.on('error', () => {});
  setImmediate(() => socket.destroy());
}
// Controls remain fixed words in both directions. A live, linked TV may
// also receive bounded audio or picture records. Never accept remote JSON,
// executable commands, file names or URLs on this channel.
function listen(socket, receive, stop, limit = 32) {
  let buffer = '';
  socket.on('data', (data) => {
    buffer += data.toString('latin1');
    let end;
    while ((end = buffer.indexOf('\n')) !== -1) {
      if (!end || end > limit) return stop();
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      receive(line);
      if (socket.destroyed) return;
    }
    if (buffer.length > limit) stop();
  });
  socket.on('error', stop).on('end', stop).on('close', stop);
}
function validFrame(kind, data) {
  if (kind === 'clear') return data === undefined;
  if (
    typeof data !== 'string' ||
    !data.length ||
    data.length % 4 ||
    data.length > 65536 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
  )
    return false;
  const bytes = Buffer.from(data, 'base64');
  if (bytes.toString('base64') !== data) return false;
  if (kind === 'audio') return bytes.length <= 4800 && bytes.length % 2 === 0;
  return (
    kind === 'video' &&
    bytes.length >= 4 &&
    bytes.readUInt16BE() === 0xffd8 &&
    bytes.readUInt16BE(bytes.length - 2) === 0xffd9
  );
}
function budget() {
  let since = performance.now(),
    count = 0,
    bytes = 0;
  return (length) => {
    if (performance.now() - since >= 1000) {
      since = performance.now();
      count = bytes = 0;
    }
    bytes += length;
    return ++count <= 64 && bytes <= 1200000;
  };
}
function stopGroupCamera(e) {
  if (!e.video) return;
  e.video = false;
  // In-flight pictures can cross the camera-off reply. Keep only the
  // rate limit for discarding them until the TV's next control request.
  if (e.call && e.cameraBudget)
    e.drainingCamera = { budget: e.cameraBudget, notified: false };
  e.requestedCamera = undefined;
  e.cameraBudget = undefined;
  e.cameraFrame = undefined;
  e.cameraStarted = false;
}
function playback(e, input) {
  // Group playback carries a remote mix independent of the local camera.
  // Each return device needs its own request and comparison.
  const group = input.op === 'tvGroupPlayback';
  if (!e.watch || !(group ? e.group : e.controls)) return [403];
  const { action, data } = input;
  const size = Object.keys(input).length;
  if (action === 'start' && size === 3) {
    if (e.frames) return [409];
    e.frames = budget();
    return [200, { state: 'ready' }];
  }
  if (
    !e.frames ||
    (group &&
      !['audio', 'video', 'clear', 'allowMic', 'allowCamera'].includes(action))
  )
    return [403];
  // Verify the connection in the other direction before the TV can talk.
  // The two screens derive their comparison digits independently.
  if (action === 'allowCamera') {
    if (
      size !== 3 ||
      !e.video ||
      !e.requestedCamera ||
      e.requestedCamera() ||
      e.cameraBudget ||
      e.transition
    )
      return [403];
    e.cameraBudget = budget();
    e.socket.write('compareCamera\n');
    return [200, { state: 'compareCamera', code: code(e.socket, 'camera') }];
  }
  if (action === 'allowMic') {
    if (
      size !== 3 ||
      (group && !e.muted) ||
      !e.requestedMic ||
      e.requestedMic() ||
      e.voice ||
      e.transition
    )
      return [403];
    e.voice = [];
    e.micBudget = budget();
    e.socket.write('compareMic\n');
    return [200, { state: 'compareMic', code: code(e.socket, 'microphone') }];
  }
  if (size !== (action === 'clear' ? 3 : 4) || !validFrame(action, data))
    return [400];
  // Keep control polling alive until the owner receives the pending
  // command. Rejecting an in-flight frame would retire the call grant
  // before the browser could switch both cameras off or hang up.
  if (
    e.transition === 'ending' ||
    (e.transition === 'switching' && action === 'video')
  )
    return [200, { state: 'skipped' }];
  if (action === 'video' && !group && !e.video) return [403];
  if (e.socket.writableLength > 98304 || !e.frames(data?.length || 0))
    return [429];
  e.socket.write(action + ':' + (data || '') + '\n');
  // Piggyback return speech only on audio acknowledgements. No polling
  // loop or independent server, and no playback of a stale backlog.
  const result = { state: 'sent' };
  if (action === 'audio' && e.cameraFrame) {
    const frame = e.cameraFrame;
    e.cameraFrame = undefined;
    if (e.video && !e.transition && !frame.old())
      result.cameraFrame = frame.data;
  }
  if (action === 'audio' && e.voice?.length && !e.transition) {
    const voice = e.voice
      .splice(0)
      .filter((frame) => !frame.old())
      .map((frame) => frame.data);
    if (voice.length) result.voice = voice;
  }
  return [200, result];
}

function privateScreen(test = false, otherBusy = () => false) {
  const hosts = () => (test ? ['127.0.0.1'] : addresses());
  const recent = shortcut();
  let current;
  function close(entry = current) {
    if (!entry || entry !== current) return;
    current = undefined;
    clearInterval(entry.timer);
    entry.server?.close();
    disconnect(entry.socket || entry.raw);
    if (entry.key) entry.call.control(entry.key, 'leave');
  }
  function live(entry) {
    if (!entry || entry !== current) return false;
    if (
      (!entry.approved && entry.expired?.()) ||
      entry.handoff?.remote() ||
      (entry.key ? !entry.call.active() : entry.until() || entry.absent())
    ) {
      close(entry);
      return false;
    }
    return true;
  }
  async function open(id, host, resume = false) {
    if (live(current) || otherBusy()) return [409];
    const saved = resume ? recent.take() : undefined;
    if (resume && !saved) return [410];
    if (resume) host = saved.host;
    if (!hosts().includes(host) || !local(host, test)) return [400];
    const entry = (current = {
      id,
      host,
      resume,
      expired: saved?.expired,
      sessionIdContext:
        saved?.sessionIdContext || randomBytes(16).toString('hex'),
      until: deadline(120000),
      absent: deadline(8000),
    });
    const stop = () => close(entry);
    entry.timer = setInterval(() => live(entry), 500).unref();
    try {
      const { key, cert } = await identity(host);
      if (!live(entry)) return [410];
      const server = (entry.server = tls.createServer(
        {
          ...options,
          ALPNProtocols: resume ? [rememberProtocol] : pairProtocols,
          sessionIdContext: entry.sessionIdContext,
          sessionTimeout: returnSeconds,
          ticketKeys: saved?.ticketKeys,
          key,
          cert,
          handshakeTimeout: 5000,
        },
        (socket) => {
          if (
            !live(entry) ||
            entry.socket ||
            !local(socket.remoteAddress, test)
          )
            return disconnect(socket);
          entry.socket = socket;
          if (
            resume &&
            (socket.alpnProtocol !== rememberProtocol ||
              !socket.isSessionReused())
          )
            return stop();
          listen(
            socket,
            (word) => {
              if (!live(entry)) return stop();
              // Both endpoints check TLS reuse before the owner is asked.
              if (resume && !entry.returning && word === 'returning') {
                entry.returning = true;
                socket.write('returning\n');
                return;
              }
              // Only a reply to a poll may advance the shared display. Always
              // show the waiting stage, even if approval beat the first poll.
              if (entry.handoff) {
                if (word !== 'poll') return stop();
                if (!entry.key || !entry.handoff.shown) {
                  entry.handoff.shown = true;
                  entry.handoff.remote = deadline(8000);
                  socket.write(entry.handoff.state + '\n');
                  return;
                }
                entry.handoff = undefined;
              }
              if (!entry.key) return stop();
              if (
                word === 'watch' &&
                (entry.controls || entry.group) &&
                !entry.watch
              ) {
                entry.watch = true;
                return;
              }
              if (
                word === 'requestMic' &&
                entry.frames &&
                !entry.requestedMic &&
                !entry.transition
              ) {
                entry.requestedMic = deadline(45000);
                return;
              }
              if (
                word === 'requestCamera' &&
                entry.video &&
                entry.frames &&
                !entry.transition &&
                !entry.requestedCamera
              ) {
                entry.requestedCamera = deadline(45000);
                return;
              }
              if (word.startsWith('camera:')) {
                const data = word.slice(7);
                const limit =
                  entry.cameraBudget || entry.drainingCamera?.budget;
                if (!limit || !validFrame('video', data) || !limit(data.length))
                  return stop();
                if (!entry.video || entry.transition) return;
                if (!entry.cameraStarted && entry.requestedCamera())
                  return stop();
                entry.cameraStarted = true;
                // Keep only the latest frame, never a queue of pictures.
                entry.cameraFrame = { data, old: deadline(250) };
                return;
              }
              if (word.startsWith('voice:')) {
                const data = word.slice(6);
                if (
                  !entry.voice ||
                  (entry.group && !entry.micStarted && entry.requestedMic()) ||
                  data.length !== 3200 ||
                  !validFrame('audio', data) ||
                  !entry.micBudget(data.length)
                )
                  return stop();
                if (entry.transition) return;
                entry.micStarted = true;
                if (entry.voice.length === 3) entry.voice.shift();
                entry.voice.push({ data, old: deadline(150) });
                return;
              }
              if (!actions.includes(word)) return stop();
              const reply = entry.call.control(entry.key, word);
              if (reply?.stage === 'ending' || reply?.stage === 'switching')
                entry.transition = reply.stage;
              if (reply?.stage === 'groupSwitching') stopGroupCamera(entry);
              if (entry.drainingCamera?.notified)
                entry.drainingCamera = undefined;
              else if (entry.drainingCamera)
                entry.drainingCamera.notified = true;
              if (!reply || reply.stage === 'closed') return stop();
              socket.write(reply.stage + '\n');
            },
            stop,
            65543,
          );
          if (resume) return;
          try {
            entry.code = code(socket);
            entry.remember = socket.alpnProtocol === rememberProtocol;
          } catch {
            stop();
          }
        },
      ));
      // Exactly one raw connection, before even a TLS handshake completes.
      // No server will accept tickets issued by a return listener.
      server.on('connection', (raw) => {
        if (entry !== current || entry.raw || !local(raw.remoteAddress, test))
          return raw.destroy();
        entry.raw = raw;
        server.close();
        raw.on('close', stop);
      });
      server.on('tlsClientError', stop);
      await new Promise((resolve, reject) => {
        server.on('error', (err) => {
          stop();
          reject(err);
        });
        server.listen({ host, port: saved?.port || 0, backlog: 1 }, resolve);
      });
      if (!live(entry)) return [410];
      entry.port = server.address().port;
      return [
        200,
        {
          ...(resume ? { state: 'waiting' } : { address: host + ':' + entry.port }),
          // A return can be almost out of time before the listener opens.
          remainingMs: Math.floor(
            Math.min(entry.until.remaining(), entry.expired?.remaining() ?? Infinity),
          ),
        },
      ];
    } catch {
      stop();
      return [409];
    }
  }
  function prepareCalls(e) {
    e.call = callDisplay(
      (packet) => {
        if (!packet.offer) return close(e);
        e.key = packet.key;
        if (!e.handoff) e.socket.write(packet.stage + '\n');
      },
      otherBusy,
      8000,
    );
  }
  // Hold a verified connection, never a standing permission. Only the
  // new owner ID may start the next step and both ends must stay present.
  function hold(e, state, video = false) {
    e.key = undefined;
    e.id = randomBytes(16).toString('hex');
    e.handoff = { state, video, remote: deadline(8000), shown: false };
    e.until = deadline(
      ['waitingCall', 'waitingGroupCall'].includes(state) ? 120000 : 60000,
    );
    e.absent = deadline(8000);
    return e.id;
  }
  function owner(input) {
    const { id, action, op } = input;
    const size = Object.keys(input).length;
    if (op === 'tvLink' && action === 'hosts' && size === 2) {
      const result = { hosts: hosts().filter((ip) => local(ip, test)) };
      if (recent.available()) result.saved = true;
      return [200, result];
    }
    if (op === 'tvLink' && action === 'forget' && size === 2) {
      recent.forget();
      if (current?.resume && !current.approved) close();
      return [200, { state: 'forgotten' }];
    }
    if (!validId(id)) return [400];
    if (op === 'tvLink' && action === 'start' && size === 4)
      return open(id, input.host);
    if (op === 'tvLink' && action === 'resume' && size === 3)
      return open(id, undefined, true);
    const e = current;
    if (!live(e) || id !== e.id) return [410];
    if (op === 'tvLink') {
      if (action === 'stop' && size === 3) {
        close(e);
        return [200, { state: 'closed' }];
      }
      if (action === 'sync' && size === 3 && e.handoff && !e.key) {
        e.absent = deadline(8000);
        return [200, { state: e.handoff.state }];
      }
      if (e.approved) return [409];
      if (action === 'sync' && size === 3) {
        e.absent = deadline(8000);
        if (e.returning) return [200, { state: 'returning' }];
        if (e.remember) return [200, { state: 'compare', remember: true }];
        return [200, { state: e.code ? 'compare' : 'waiting' }];
      }
      const remember = e.remember && size === 5 && input.remember === true;
      const verified = e.resume
        ? e.returning && size === 3
        : (size === 4 || remember) &&
          e.code &&
          typeof input.code === 'string' &&
          /^\d{8}$/.test(input.code) &&
          timingSafeEqual(Buffer.from(e.code), Buffer.from(input.code));
      if (action !== 'approve' || !verified) {
        close(e);
        return [403];
      }
      if (remember) {
        recent.save({
          host: e.host,
          port: e.port,
          sessionIdContext: e.sessionIdContext,
          ticketKeys: e.server.getTicketKeys(),
        });
        e.socket.write('remembered\n');
      }
      e.approved = true;
      e.until = deadline(5000);
      prepareCalls(e);
      return [200, { state: 'approved' }];
    }
    if (op === 'tvGroupVisit') {
      if (!e.approved) return [403];
      if (size !== 3) return [400];
      if (action === 'start') {
        // A local request to open the privately selected group. No group
        // identity, chat invitation or remote contact goes over this link.
        const visit = {
          asked: false,
          absent: deadline(8000),
          expired: deadline(60000),
        };
        const ready = attach(
          id,
          'groupReady',
          () => !visit.absent() && !visit.expired(),
          (word) => {
            if (word === 'ring' && !visit.asked) visit.asked = true;
            else if (word !== 'poll') return;
            return { stage: visit.asked ? 'groupAsked' : 'groupReady' };
          },
        );
        if (!ready) return [409];
        e.visit = visit;
      }
      if (!e.visit) return [409];
      if (action === 'keep' && e.visit.asked) {
        e.visit = undefined;
        prepareCalls(e);
        return [
          200,
          { state: 'waitingGroupCall', nextId: hold(e, 'waitingGroupCall') },
        ];
      }
      if (action !== 'sync' && action !== 'start') return [409];
      e.visit.absent = deadline(8000);
      return [200, { state: e.visit.asked ? 'asked' : 'ready' }];
    }
    if (op === 'tvPlayback' || op === 'tvGroupPlayback')
      return playback(e, input);
    const request = op === 'tvRequest' || op === 'tvGroupRequest';
    if (!e.approved || (!request && op !== 'tvControl' && op !== 'tvGroup'))
      return [403];
    if (
      !e.call.owner ||
      (e.key && (action === 'start' || modes.includes(action)))
    )
      return [409];
    if (e.handoff && !e.key) {
      const next =
        e.handoff.state === 'waitingCall'
          ? 'tvRequest'
          : e.handoff.state === 'waitingGroupCall'
            ? 'tvGroupRequest'
            : e.handoff.state === 'waitingGroup'
              ? 'tvGroup'
              : 'tvControl';
      if (
        op !== next ||
        action !== 'start' ||
        (input.video && !e.handoff.video)
      )
        return [409];
    }
    // Bind the purpose at the first request, before any TV reply.
    // A personal invitation cannot be repurposed for a group or vice versa.
    if (request && e.request && e.request !== op) return [409];
    if (request && (action === 'keepAudio' || action === 'keepVideo')) {
      const video = action === 'keepVideo';
      const result = e.call.owner(
        {
          ...input,
          op: 'callRequest',
          action: video ? 'confirmVideo' : 'confirmAudio',
        },
        true,
      );
      if (result[0] !== 200) return result;
      // Retain only the verified socket. Neither the original request ID
      // nor the old display grant can control this call.
      return [
        200,
        {
          state: 'confirmed',
          nextId: hold(
            e,
            op === 'tvGroupRequest' ? 'waitingGroup' : 'waitingControls',
            video,
          ),
        },
      ];
    }
    const result = e.call.owner({
      ...input,
      op: request
        ? 'callRequest'
        : op === 'tvGroup'
          ? 'groupDisplay'
          : 'callDisplay',
    });
    if (request && result[0] === 200) e.request = op;
    if (result[0] !== 200 || action === 'stop' || request) return result;
    if (action === 'start') e.video = input.video;
    if (op === 'tvGroup') {
      if (action === 'start') e.group = true;
      if (!input.video) stopGroupCamera(e);
      // Never keep two speaking routes open. Returning to the computer
      // retires this socket, including any pending TV comparison.
      if (e.voice && !input.muted) {
        close(e);
        return [409];
      }
      e.muted = input.muted;
    } else {
      if (action === 'start') e.controls = true;
      if (!input.video) {
        e.video = false;
        e.cameraFrame = undefined;
      }
    }
    if (
      e.video &&
      e.requestedCamera &&
      !e.requestedCamera() &&
      !e.cameraBudget &&
      !e.transition
    )
      result[1].requestCamera = true;
    if (e.watch) result[1].watch = true;
    if (e.requestedMic && !e.requestedMic() && !e.voice && !e.transition)
      result[1].requestMic = true;
    return result;
  }
  // A visit controller may only ring or review one signed request.
  function attach(id, stage, active, action) {
    const e = current;
    if (
      !live(e) ||
      e.id !== id ||
      !e.approved ||
      e.key ||
      e.handoff ||
      otherBusy()
    )
      return false;
    e.key = randomBytes(16).toString('hex');
    let absent = deadline(8000);
    e.call = {
      active: () => !absent() && active(),
      control: (_, word) => {
        if (!['poll', 'ring', 'ask', 'decline', 'leave'].includes(word)) return;
        absent = deadline(8000);
        return action(word);
      },
    };
    e.socket.write(stage + '\n');
    return true;
  }
  // Invoked from the signed visit only after mutual receipt. Retire the
  // visit controller and require the private owner to approve a new one.
  function retain(id) {
    const e = current;
    if (
      !live(e) ||
      e.id !== id ||
      !e.key ||
      e.visit ||
      e.call.owner ||
      otherBusy()
    )
      return;
    prepareCalls(e);
    return hold(e, 'waitingCall');
  }
  function release(id) {
    if (current?.id === id) close();
  }
  function shutdown() {
    recent.forget();
    close();
  }
  return {
    owner,
    close: shutdown,
    attach,
    retain,
    release,
    busy: () => !!current,
  };
}

// The shared OS process is only a client. The key below is local to its
// private Qt pipe. It is unrelated to the personal Home's call credentials.
function television(notify, display, test = false) {
  const recent = shortcut();
  let session;
  function close(e = session, failed = false) {
    if (!e || session !== e) return;
    session = undefined;
    clearTimeout(e.timer);
    disconnect(e.socket);
    if (e.key) display({ key: e.key, stage: 'closed' });
    notify({ id: e.id, state: failed && !e.key ? 'failed' : 'idle' });
  }
  function link({ id, address, action, data }) {
    if (!validId(id)) return;
    if (action === 'forget') {
      recent.forget();
      if (session?.resume && !session.key) close();
      return;
    }
    if (action === 'cancel' && id === session?.id) return close();
    if (
      action === 'watch' &&
      id === session?.id &&
      (session.controls || session.group) &&
      !session.frames
    ) {
      if (session.until()) return close();
      session.frames = budget();
      session.socket.write('watch\n');
      return;
    }
    if (
      id === session?.id &&
      (action === 'requestCamera' || action === 'camera')
    ) {
      const e = session;
      if (!e.frames || !e.video || e.until() || e.socket.writableLength > 9600)
        return close(e);
      if (action === 'requestCamera' && !e.requestedCamera) {
        e.requestedCamera = deadline(45000);
        e.socket.write('requestCamera\n');
        return;
      }
      if (
        action !== 'camera' ||
        !e.cameraBudget ||
        (!e.cameraStarted && e.requestedCamera()) ||
        !validFrame('video', data) ||
        !e.cameraBudget(data.length)
      )
        return close(e);
      e.cameraStarted = true;
      e.socket.write('camera:' + data + '\n');
      return;
    }
    if (id === session?.id && (action === 'requestMic' || action === 'voice')) {
      const e = session;
      if (!e.frames || e.until() || e.socket.writableLength > 9600)
        return close(e);
      if (action === 'requestMic' && !e.requestedMic) {
        e.requestedMic = deadline(45000);
        e.socket.write('requestMic\n');
        return;
      }
      if (
        action !== 'voice' ||
        !e.micBudget ||
        (e.group &&
          !e.micStarted &&
          (e.requestedMic() ||
            !['groupMuted', 'groupMutedVideo'].includes(e.stage))) ||
        data?.length !== 3200 ||
        !validFrame('audio', data) ||
        !e.micBudget(data.length)
      )
        return close(e);
      e.micStarted = true;
      e.socket.write('voice:' + data + '\n');
      return;
    }
    const resume = action === 'resume';
    const pair = action === 'pair';
    if (action !== 'start' && !pair && !resume) return;
    close();
    const saved = resume ? recent.take() : undefined;
    if (resume) address = saved?.address;
    const e = (session = { id, resume, until: deadline(120000) });
    const stop = () => close(e, true);
    if (
      typeof address !== 'string' ||
      address.length > 21 ||
      !/^[0-9.]+:[1-9]\d{3,4}$/.test(address)
    )
      return stop();
    const [host, port] = address.split(':');
    if (!local(host, test) || +port < 1024 || +port > 65535) return stop();
    e.timer = setTimeout(stop, 6000).unref();
    // The initial connection compares digits. A return must resume the
    // saved TLS session, never fall back to an unverified new connection.
    const socket = (e.socket = tls.connect(
      {
        ...options,
        ALPNProtocols: resume
          ? [rememberProtocol]
          : pair
            ? pairProtocols
            : [protocol],
        session: saved?.ticket,
        host,
        port: +port,
        rejectUnauthorized: false,
        family: 4,
      },
      () => {
        if (session !== e || e.until()) return stop();
        try {
          clearTimeout(e.timer);
          e.timer = setTimeout(stop, 120000).unref();
          if (resume) {
            if (
              saved.expired() ||
              socket.alpnProtocol !== rememberProtocol ||
              !socket.isSessionReused()
            )
              return stop();
            socket.write('returning\n');
            return;
          }
          notify({ id, state: 'compare', code: code(socket) });
        } catch {
          stop();
        }
      },
    ));
    if (pair)
      socket.once('session', (ticket) => {
        if (session === e && !e.key && socket.alpnProtocol === rememberProtocol)
          e.ticket = ticket;
      });
    listen(
      socket,
      (stage) => {
        if (
          session !== e ||
          e.until() ||
          !pairProtocols.includes(socket.alpnProtocol)
        )
          return stop();
        if (!e.key) {
          if (saved?.expired()) return stop();
          if (resume && !e.returning) {
            if (stage !== 'returning') return stop();
            e.returning = true;
            notify({ id, state: 'returning' });
            return;
          }
          if (stage === 'remembered' && e.ticket) {
            recent.save({ address, ticket: e.ticket });
            e.ticket = undefined;
            notify({ id, state: 'remembered' });
            return;
          }
          e.ticket = undefined;
          if (!modes.includes(stage)) return stop();
          clearTimeout(e.timer);
          e.key = randomBytes(16).toString('hex');
          e.group = groupModes.includes(stage);
          e.controls = ['live', 'muted', 'liveVideo', 'mutedVideo'].includes(
            stage,
          );
          e.stage = stage;
          e.video = (e.group || e.controls) && stage.endsWith('Video');
          e.until = deadline(8000);
          socket.setTimeout(8000, stop);
          display({ key: e.key, stage, offer: true });
          if (session === e) notify({ id, state: 'ready' });
        } else {
          if (stage === 'compareCamera') {
            if (
              !e.video ||
              !e.requestedCamera ||
              e.requestedCamera() ||
              e.cameraBudget
            )
              return stop();
            e.cameraBudget = budget();
            notify({
              id,
              state: 'compareCamera',
              code: code(socket, 'camera'),
            });
            return;
          }
          if (stage === 'compareMic') {
            if (!e.requestedMic || e.requestedMic() || e.micBudget)
              return stop();
            e.micBudget = budget();
            notify({
              id,
              state: 'compareMic',
              code: code(socket, 'microphone'),
            });
            return;
          }
          if (stage.includes(':')) {
            if (!e.frames || !e.frames(stage.length)) return stop();
            const cut = stage.indexOf(':'),
              kind = stage.slice(0, cut),
              data = stage.slice(cut + 1);
            if (
              !validFrame(kind, kind === 'clear' && !data ? undefined : data) ||
              (kind === 'video' && !e.group && !e.video)
            )
              return stop();
            notify({
              id: e.id,
              state: 'media',
              received: Date.now(),
              [kind]: data || true,
            });
            return;
          }
          if (!e.pending || !replies.includes(stage)) return stop();
          const group =
            groupModes.includes(stage) || groupPending.includes(stage);
          if (e.stage === 'waitingGroup' && stage !== 'waitingGroup') {
            if (
              e.pending !== 'poll' ||
              !groupModes.includes(stage) ||
              (stage.endsWith('Video') && !e.canVideo)
            )
              return stop();
            e.group = true;
            e.video = stage.endsWith('Video');
          } else if (
            e.group !== group ||
            (group && stage.endsWith('Video') && !e.stage.endsWith('Video'))
          )
            return stop();
          if (e.stage === 'groupReady') {
            if (
              !(
                (e.pending === 'ring' && stage === 'groupAsked') ||
                (e.pending === 'poll' && stage === 'groupReady')
              )
            )
              return stop();
          } else if (
            e.stage === 'groupAsked' ||
            e.stage === 'waitingGroupCall'
          ) {
            if (
              e.pending !== 'poll' ||
              (stage !== e.stage &&
                stage !==
                  (e.stage === 'groupAsked'
                    ? 'waitingGroupCall'
                    : 'chooseCall'))
            )
              return stop();
          } else if (
            ['groupReady', 'groupAsked', 'waitingGroupCall'].includes(stage)
          )
            return stop();
          else if (stage === 'waitingCall') {
            if (
              e.pending !== 'poll' ||
              !['asking', 'review', 'waitingCall'].includes(e.stage)
            )
              return stop();
          } else if (e.stage === 'waitingCall') {
            if (e.pending !== 'poll' || stage !== 'chooseCall') return stop();
          } else if (stage === 'waitingControls' || stage === 'waitingGroup') {
            if (
              e.pending !== 'poll' ||
              !['reviewAudio', 'reviewVideo', stage].includes(e.stage)
            )
              return stop();
            if (e.stage !== stage) e.canVideo = e.stage === 'reviewVideo';
          } else if (e.stage === 'waitingControls') {
            if (
              e.pending !== 'poll' ||
              !['live', 'muted', 'liveVideo', 'mutedVideo'].includes(stage) ||
              (stage.endsWith('Video') && !e.canVideo)
            )
              return stop();
            e.controls = true;
            e.video = stage.endsWith('Video');
          } else if (
            !e.controls &&
            ['live', 'muted', 'liveVideo', 'mutedVideo'].includes(stage)
          )
            return stop();
          e.stage = stage;
          if (e.group && !stage.endsWith('Video') && e.video) {
            stopGroupCamera(e);
          } else if (!stage.endsWith('Video') && e.video) {
            e.video = false;
            if (e.frames)
              notify({
                id: e.id,
                state: 'media',
                received: Date.now(),
                clear: true,
              });
          }
          e.pending = false;
          e.until = deadline(8000);
          display({ key: e.key, stage });
        }
      },
      stop,
      65542,
    );
  }
  function control({ key, action }) {
    const e = session;
    if (!e?.key || e.key !== key) return;
    if (
      action === 'leave' ||
      e.pending ||
      e.until() ||
      (e.group && !['poll', 'mute', 'audio'].includes(action)) ||
      !actions.includes(action)
    )
      return close(e);
    e.pending = action;
    e.socket.write(action + '\n');
  }
  function shutdown() {
    recent.forget();
    close();
  }
  return { link, control, close: shutdown };
}
module.exports = { privateScreen, television };
