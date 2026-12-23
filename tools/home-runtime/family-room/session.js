import { connectMedia, setStreamMuted } from './media.js';
import { connectDirect } from './mesh.js';

// One participant, one capture lifetime, at most one audible route.
// Candidate routes are verified offscreen, then swapped as a unit.
export function session(invitation, update) {
  const socket = new WebSocket('ws://' + location.host + '/room');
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
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(data));
  };
  function draw() {
    patch({
      // Keep people in their original places when subscriptions arrive out of order.
      peers: current
        ? current.members
            .filter((m) => current.link.streams.has(m.id))
            .map((m) => [m.id, current.link.streams.get(m.id)])
        : [],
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
    socket.close();
    reset();
    source?.stop();
    patch({ ended: true, stream: null, status: reason });
  }
  async function prepare(msg) {
    pending?.controller.abort();
    const { epoch, host } = msg;
    const candidate = {
      epoch,
      host,
      members: msg.members,
      controller: new AbortController(),
    };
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
  socket.onopen = () => send({ invitation });
  socket.onclose = (e) =>
    leave(e.code === 4003 ? 'Invitation closed' : 'Connection closed');
  socket.onmessage = (e) => {
    if (ended) return;
    const msg = JSON.parse(e.data);
    if (msg.type === 'invited')
      patch({ id: msg.id, owner: msg.owner, status: 'Ready' });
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
      const old = current;
      current = pending;
      pending = null;
      draw();
      patch({ status: 'Connected', changing: false, backup: msg.backup });
      old?.controller.abort();
    }
  };
  return {
    join(capture, policy) {
      if (ended || source || !state.id) return;
      source = capture(state.id);
      const video = source.stream.getVideoTracks().length > 0;
      patch({ stream: source.stream, status: 'Joining', changing: true });
      send({ type: 'join', video, policy });
    },
    mute() {
      const muted = !state.muted;
      setStreamMuted(source.stream, muted);
      patch({ muted });
    },
    leave,
    move: (host) => send({ type: 'move', host }),
    remove: (id) => send({ type: 'remove', id }),
  };
}
