import { connectMedia, setStreamMuted, setVideoPaused } from './media.js';
import { connectDirect } from './mesh.js';
import { mediaRoutes } from './routes.mjs';

// One participant, one capture lifetime, at most one audible route.
// Candidate routes are verified offscreen, then swapped as a unit.
export function session(invitation, update, control, requestReturn) {
  let returnPass, permitted;
  let socket, resume, retry, silence, limit;
  let controlUrl = control?.urls[0] ?? 'ws://' + location.host + '/room';
  let backupUrl,
    approvedBackup = false,
    standbyTicket;
  function standby(ticket) {
    standbyTicket = ticket;
    patch({ standbyReady: !!ticket });
  }
  // On wake the browser can dispatch a queued grant or button press before
  // its timeout. Check both clocks before renewing or opening capture.
  function watchControl(ms = 6500, reason = 'Connection closed') {
    clearTimeout(silence);
    limit = { wall: Date.now() + ms, elapsed: performance.now() + ms, reason };
    silence = setTimeout(() => leave(reason), ms);
  }
  // A hosted route keeps independent track clones. End every route if
  // capture stops, even when a grant arrives before the ended event.
  let captureTracks = [];
  function captureEnded() {
    leave('Capture ended');
  }
  function active() {
    if (ended) return false;
    if (captureTracks.some((track) => track.readyState === 'ended')) {
      captureEnded();
      return false;
    }
    if (
      !limit ||
      (Date.now() < limit.wall && performance.now() < limit.elapsed)
    )
      return true;
    leave(limit.reason);
    return false;
  }
  let removing, removalTimeout, retryRemoval, contactRetry, withdrawal;
  function clearRemoval() {
    clearTimeout(removalTimeout);
    clearTimeout(retryRemoval);
    clearTimeout(contactRetry);
    withdrawal?.close();
    withdrawal = removing = null;
  }
  // If the main link dropped the organizer's message, try one new
  // connection to the very same gateway. Never activate a standby here.
  function retryDismiss(target, epoch) {
    if (ended || removing !== target || !resume || pending) return;
    const link = new WebSocket(controlUrl);
    withdrawal = link;
    const timeout = setTimeout(() => link.close(), 3000);
    link.onclose = () => clearTimeout(timeout);
    link.onmessage = async (event) => {
      link.onmessage = null;
      try {
        const { type, nonce } = JSON.parse(event.data);
        if (type !== 'challenge') return link.close();
        const request = { id: state.id, dismiss: resume, target, epoch };
        const proof = await window.proveVisit(link.url, nonce, request);
        if (
          ended ||
          link !== withdrawal ||
          link.readyState !== WebSocket.OPEN ||
          !proof
        )
          return link.close();
        link.send(JSON.stringify({ ...request, proof }));
      } catch {
        link.close();
      }
    };
  }
  let current,
    pending,
    source,
    ended = false;
  let state = { status: 'Connecting', muted: false, peers: [] };
  const patch = (fields) => {
    state = { ...state, ...fields };
    update(state);
  };
  const send = (data) => {
    if (state.suspended || !active() || socket.readyState !== WebSocket.OPEN)
      return false;
    socket.send(JSON.stringify(data));
    return true;
  };
  function closeChat() {
    if (!state.chat) return;
    if (!ended) send({ type: 'chatClose', key: state.chat.key });
    patch({ chat: null });
  }
  let exchangeNumber = 0;
  function closeFiles(exchange = state.files) {
    if (!exchange || exchange !== state.files) return;
    clearTimeout(exchange.timer);
    exchange.channel.close();
    patch({ files: null });
  }
  function shareable(route, id) {
    return (
      control &&
      active() &&
      !state.suspended &&
      !removing &&
      !pending &&
      socket.readyState === WebSocket.OPEN &&
      current === route &&
      route?.link.canShare?.(id)
    );
  }
  function exchange(route, id, channel, incoming) {
    if (state.files || !shareable(route, id)) return channel.close();
    const files = {
      id,
      channel,
      key: ++exchangeNumber,
      phase: incoming ? 'incoming' : 'waiting',
    };
    const expires = performance.now() + 30000;
    const stop = () => closeFiles(files);
    const accept = () => {
      if (
        state.files !== files ||
        performance.now() >= expires ||
        !shareable(route, id) ||
        channel.readyState !== 'open'
      )
        return stop();
      clearTimeout(files.timer);
      channel.onmessage = null;
      if (incoming) {
        try {
          channel.send('accepted');
        } catch {
          return stop();
        }
      }
      files.phase = 'open';
      patch({ files });
    };
    files.timer = setTimeout(stop, 30000);
    files.stop = stop;
    if (incoming) files.accept = accept;
    channel.onmessage = ({ data }) => {
      if (!incoming && data === 'accepted') accept();
      else stop();
    };
    channel.onclose = channel.onerror = stop;
    patch({ files });
  }
  function draw() {
    if (!current) {
      closeChat();
      closeFiles();
    }
    patch({
      // Keep people in their original places when subscriptions arrive out of order.
      peers: current
        ? current.members
            .filter((m) => current.link.streams.has(m.id))
            .map((m) => [m.id, current.link.streams.get(m.id)])
        : [],
      filePeers: current?.members
        .filter(({ id }) => current.link.canShare?.(id))
        .map(({ id }) => id),
      host: current?.host,
      epoch: current?.epoch,
    });
  }
  function reset() {
    pending?.controller.abort();
    current?.controller.abort();
    pending = current = null;
    draw();
  }
  function leave(reason = 'Visit ended') {
    if (ended) return;
    ended = true;
    clearTimeout(retry);
    clearRemoval();
    clearTimeout(silence);
    resume = standbyTicket = null;
    socket.close(1000);
    const canAsk =
      reason === 'Visit ended' &&
      returnPass &&
      !state.suspended &&
      !state.changing &&
      state.peers.length >= 2;
    reset();
    for (const track of captureTracks)
      track.removeEventListener('ended', captureEnded);
    source?.stop();
    patch({
      ended: true,
      returning: false,
      standbyReady: false,
      stream: null,
      status: reason,
      question: null,
      canAsk: !!canAsk,
    });
  }
  async function prepare(msg) {
    // Enforce the original local decision even after standby or reconnect.
    if (
      msg.host === 'Direct'
        ? !permitted?.allowDirect
        : !permitted?.allowed.includes(msg.host)
    )
      return leave('Unapproved media route');
    if (removing && msg.members.some((member) => member.id === removing))
      return;
    pending?.controller.abort();
    const { epoch, host } = msg;
    const candidate = {
      epoch,
      host,
      members: msg.members,
      controller: new AbortController(),
    };
    closeChat();
    closeFiles();
    pending = candidate;
    patch({
      status: current ? 'Changing connection' : 'Connecting',
      changing: true,
    });
    const expected = msg.members.filter((m) => m.id !== state.id);
    const options = {
      stream: source.stream,
      signal: candidate.controller.signal,
      onChange: () => {
        if (current === candidate) draw();
      },
      onLost: () => {
        if (pending === candidate) send({ type: 'failed', epoch });
        if (current === candidate) {
          current = null;
          draw();
          patch({ status: 'Reconnecting' });
          send({ type: 'lost', epoch });
        }
      },
    };
    try {
      candidate.link =
        host === 'Direct'
          ? connectDirect({
              ...options,
              id: state.id,
              onShare: control
                ? (id, channel) => exchange(candidate, id, channel, true)
                : undefined,
              expected,
              send: (to, sdp) => send({ type: 'signal', epoch, to, sdp }),
            })
          : await connectMedia({ ...options, url: msg.url, token: msg.token });
      while (pending === candidate) {
        const ready = await candidate.link.ready(expected);
        if (pending !== candidate) return;
        if (ready) {
          send({ type: 'ready', epoch });
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    } catch {
      if (pending === candidate) send({ type: 'failed', epoch });
    }
  }
  function connect(takeOver = false) {
    if (!active()) return;
    let opened = false;
    const channel = new WebSocket(takeOver ? backupUrl : controlUrl);
    socket = channel;
    let challenged = false,
      awaiting;
    channel.onopen = () => {
      opened = true;
    };
    async function identify(nonce) {
      const request = takeOver
        ? { id: state.id, ticket: standbyTicket }
        : resume
          ? { id: state.id, resume, epoch: current?.epoch }
          : (requestReturn ?? { invitation });
      const proof = await window.proveVisit(channel.url, nonce, request);
      if (
        channel !== socket ||
        !active() ||
        channel.readyState !== WebSocket.OPEN
      )
        return;
      if (!proof) return leave('Invitation closed');
      channel.send(JSON.stringify({ ...request, proof }));
    }
    channel.onclose = (e) => {
      if (channel !== socket || !active()) return;
      if (
        removing ||
        e.code !== 1006 ||
        !resume ||
        (takeOver && controlUrl !== backupUrl)
      )
        return leave(
          e.code === 4003 ? 'Invitation closed' : 'Connection closed',
        );
      if (!state.suspended) {
        watchControl(5000);
        pending?.controller.abort();
        pending = null;
        closeFiles();
        setStreamMuted(source.stream, true);
        setVideoPaused(source.stream, true);
        patch({
          status: 'Reconnecting · Media paused',
          changing: true,
          suspended: true,
          chat: null,
          question: null,
        });
      }
      // Give the original gateway the first chance to resume this seat.
      retry = setTimeout(
        () => connect(!opened && approvedBackup && !!standbyTicket),
        250,
      );
    };
    channel.onmessage = (e) => {
      if (channel !== socket || !active()) return;
      const msg = JSON.parse(e.data);
      if (msg.type === 'challenge') {
        if (challenged) return leave('Invitation closed');
        challenged = true;
        void identify(msg.nonce).catch(() => {
          if (channel === socket) leave('Invitation closed');
        });
        return;
      }
      if (msg.type === 'ping') {
        awaiting = msg.check;
        send({ type: 'pong', check: awaiting });
        return;
      }
      // A one-way partition can keep delivering pings even though the
      // gateway no longer hears us. Require a fresh round trip.
      if (msg.type === 'received') {
        if (awaiting && msg.check === awaiting) {
          awaiting = null;
          watchControl();
        }
        return;
      }
      if (msg.type === 'granted') {
        watchControl();
        resume = msg.resume;
        returnPass = msg.returnPass;
        if (takeOver) {
          controlUrl = backupUrl;
          approvedBackup = false;
          standby(null);
          patch({ transferred: true });
        }
        if (state.suspended) {
          if (!msg.keptEpoch) reset();
          setStreamMuted(source.stream, state.muted);
          setVideoPaused(source.stream, state.videoPaused);
          patch({
            status: current ? 'Connected' : 'Reconnecting',
            changing: !current,
            suspended: false,
          });
          if (msg.keptEpoch && !current)
            send({ type: 'lost', epoch: msg.keptEpoch });
        }
        return;
      }
      if (state.chat && state.chat.key === msg.key) {
        const chat = state.chat;
        if (msg.type === 'chatClosed') closeChat();
        if (msg.type === 'chatReaders')
          patch({ chat: { ...chat, ids: msg.ids, audience: msg.audience } });
        if (msg.type === 'chatRejected')
          patch({ chat: { ...chat, failed: true } });
        if (msg.type === 'chatLine') {
          const lines = [
            ...chat.lines.slice(-49),
            { from: msg.from, body: msg.body },
          ];
          patch({ chat: { ...chat, lines } });
        }
      }
      if (msg.type === 'returnProgress' && requestReturn && !state.id)
        patch({
          returning: true,
          status: msg.waitingForRoute
            ? 'Waiting for the call to reconnect'
            : 'Waiting for everyone',
        });
      if (msg.type === 'transferUnavailable' && current && !pending)
        patch({ status: 'Connected · Cannot switch control now' });
      if (msg.type === 'transferRequest') {
        if (
          !standbyTicket ||
          removing ||
          pending ||
          !current ||
          current.epoch !== msg.epoch
        )
          return send({ type: 'transferVote', key: msg.key, allow: false });
        patch({ question: { transfer: true, key: msg.key } });
      }
      if (msg.type === 'returnRequest' && !removing)
        patch({ question: { id: msg.id, key: msg.key } });
      if (msg.type === 'transferClosed' && state.question?.key === msg.key)
        patch({
          question: null,
          status: msg.approved
            ? 'Switching control'
            : 'Connected · Control stays with Birch',
        });
      if (msg.type === 'returnClosed' && state.question?.key === msg.key)
        patch({ question: null });
      if (msg.type === 'invited') {
        if (requestReturn) watchControl(30000, 'Invitation closed');
        if (control) {
          if (msg.backup !== control.backup) return leave('Gateway changed');
          backupUrl = control.urls[1];
        } else if (/^ws:\/\/127\.0\.0\.1:\d{1,5}\/room$/.test(msg.backup))
          backupUrl = msg.backup;
        patch({
          id: msg.id,
          owner: msg.owner,
          status: 'Ready',
          returning: false,
          backupOffered: !!backupUrl,
        });
      }
      if (msg.type === 'standby' && approvedBackup && !removing)
        standby(msg.ticket);
      if (msg.type === 'notice') patch({ status: msg.text, changing: false });
      if (msg.type === 'clear') {
        reset();
        patch({ status: 'Reconnecting', changing: false });
      }
      if (
        current &&
        (msg.type === 'clearActive' ||
          (msg.type === 'lost' && current.host === msg.host))
      ) {
        current.controller.abort();
        current = null;
        draw();
        patch({ status: 'Reconnecting' });
      }
      if (msg.type === 'prepare' && source) void prepare(msg);
      if (!pending || pending.epoch !== msg.epoch) return;
      if (msg.type === 'signal') pending.link?.receive?.(msg.from, msg.sdp);
      if (msg.type === 'abort') {
        pending.controller.abort();
        pending = null;
        patch({ changing: false });
      }
      if (msg.type === 'commit') {
        clearRemoval();
        const old = current;
        current = pending;
        pending = null;
        draw();
        patch({ status: 'Connected', changing: false, backup: msg.backup });
        old?.controller.abort();
      }
    };
  }
  if (requestReturn) watchControl(35000, 'Request expired');
  connect();
  return {
    join(capture, policy, allowBackup = false, microphone = false, hosts) {
      if (!active() || source || !state.id) return;
      permitted = mediaRoutes(policy, hosts);
      if (!permitted) return;
      if (socket.readyState !== WebSocket.OPEN)
        return leave('Connection closed');
      source = capture(state.id);
      captureTracks = source.stream.getTracks();
      if (!active()) return;
      for (const track of captureTracks)
        track.addEventListener('ended', captureEnded);
      const camera = source.stream.getVideoTracks()[0];
      const video = !!camera;
      watchControl();
      const muted = microphone !== true;
      setStreamMuted(source.stream, muted);
      if (!muted) source.enableAudio();
      patch({
        stream: source.stream,
        muted,
        videoPaused: video && !camera.enabled,
        status: 'Joining',
        changing: true,
      });
      approvedBackup = allowBackup === true && !!backupUrl;
      send({
        type: 'join',
        video,
        policy,
        hosts: policy === 'Direct' ? undefined : hosts,
        approvedBackup,
      });
    },
    shareFiles(id, epoch) {
      if (state.files || current?.epoch !== epoch || !shareable(current, id))
        return;
      const channel = current.link.share(id);
      if (channel) exchange(current, id, channel, false);
    },
    closeFiles: () => closeFiles(),
    openChat() {
      if (
        !control ||
        ended ||
        !current ||
        state.chat ||
        state.suspended ||
        pending ||
        removing ||
        socket.readyState !== WebSocket.OPEN
      )
        return;
      const key = crypto.randomUUID();
      patch({ chat: { key, ids: [], lines: [] } });
      send({ type: 'chatOpen', epoch: current.epoch, key });
    },
    closeChat,
    message(audience, body) {
      if (
        !audience ||
        state.chat?.audience !== audience ||
        ended ||
        !current ||
        state.suspended ||
        pending ||
        removing ||
        socket.readyState !== WebSocket.OPEN ||
        !body.trim() ||
        body.length > 512
      )
        return false;
      if (
        !send({
          type: 'chatSend',
          epoch: current.epoch,
          key: state.chat.key,
          audience,
          body,
        })
      )
        return false;
      patch({ chat: { ...state.chat, failed: false } });
      return true;
    },
    mute() {
      if (!active() || !source || (state.suspended && state.muted)) return;
      const muted = !state.muted;
      if (!muted) source.enableAudio();
      setStreamMuted(source.stream, muted);
      patch({ muted });
    },
    toggleVideo() {
      // During an interruption the person may opt out of automatic
      // resumption. They cannot turn the video back on until control returns.
      if (
        !active() ||
        !source?.stream.getVideoTracks().length ||
        (state.suspended && state.videoPaused)
      )
        return;
      const videoPaused = !state.videoPaused;
      setVideoPaused(source.stream, videoPaused);
      patch({ videoPaused });
    },
    leave,
    ask() {
      if (!ended || !state.canAsk || !returnPass) return;
      const request = { id: state.id, returning: returnPass };
      returnPass = null;
      return session(null, update, control, request);
    },
    transfer(epoch) {
      if (
        !state.owner ||
        !standbyTicket ||
        removing ||
        pending ||
        state.question ||
        !current ||
        epoch !== current.epoch
      )
        return;
      send({ type: 'transfer', epoch });
    },
    vote(key, allow) {
      if (ended || state.suspended || state.question?.key !== key) return;
      const transfer = state.question.transfer;
      if (transfer && (!standbyTicket || removing || pending || !current))
        allow = false;
      if (!send({ type: transfer ? 'transferVote' : 'returnVote', key, allow }))
        return;
      patch({
        question: transfer && allow ? { ...state.question, voted: true } : null,
      });
    },
    move: (host) => send({ type: 'move', host }),
    remove(id) {
      // Even if the primary dies before acknowledging the removal, never
      // rejoin with a ticket that includes the person being removed.
      if (ended || !state.owner || removing || state.suspended) return;
      if (!current?.members.some((m) => m.id === id && id !== state.id)) return;
      const epoch = current.epoch;
      removing = id;
      retryRemoval = setTimeout(() => retryDismiss(id, epoch), 800);
      // The reviewed contact link can close that guest's local session
      // even if the entire gateway stalls. Only a roster commit can resume us.
      if (control)
        contactRetry = setTimeout(() => {
          if (!ended && removing === id && !pending)
            void window.contactTrial('withdraw', id);
        }, 1700);
      standby(null);
      reset();
      patch({ status: 'Removing guest', changing: true });
      removalTimeout = setTimeout(
        () => leave('Visit ended. Could not confirm guest removal.'),
        15000,
      );
      send({ type: 'remove', id });
    },
  };
}
