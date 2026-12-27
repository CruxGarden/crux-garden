import { deferUntilOpen } from './channelOpen';
import { routeSdp } from './dataRoute';
import { codeLimit, gather } from './gardenPeer';
import { selectedPath } from './groupMesh';
import { uploadPlan } from './uploadPlan';

type Probe = {
  seat: number;
  size: number;
  host: number;
  relay?: RTCIceServer;
  upload?: { video: boolean };
  authorized?: () => boolean;
  send: (to: number, desc: RTCSessionDescriptionInit) => void;
  done: (ok: boolean) => void;
};

type Link = {
  pc: RTCPeerConnection;
  channel: RTCDataChannel;
  sent: boolean;
  received: boolean;
  ready: boolean;
  receipt: boolean;
  acknowledged: number;
};

// Indexed ASCII blocks make missing, duplicate and out-of-order data detectable.
const blocks = Array.from({ length: 8 }, (_, i) => String(i).repeat(16 * 1024));

const interval = 50;
const checkpoint = 10; // Every half second.
const grace = 750;
const lateness = 200;
const queueLimit = 256 * 1024;

// Spread any rounding across intervals and messages. The sequence number is
// included in the byte budget. No clock, rate or address goes into a receipt.
function burst(bytes: number, ticks: number, tick: number) {
  const target = (n: number) => Math.floor((bytes * n) / ticks);
  const length = target(tick) - target(tick - 1);
  const chunks = Math.ceil(length / (16 * 1024));
  return Array.from({ length: chunks }, (_, i) => {
    const size =
      Math.floor((length * (i + 1)) / chunks) -
      Math.floor((length * i) / chunks);
    return (tick + '-' + i).padEnd(size, '_');
  });
}

export function hostProbe({
  seat,
  size,
  host,
  relay,
  upload,
  authorized,
  send,
  done,
}: Probe) {
  const hosting = seat === host;
  const links = new Map<number, Link>();
  const expires = Date.now() + 25000;
  const wallOffset = Date.now() - performance.now();
  let finished = false;
  let closed = false;
  let transferring = false;
  let count = 0;
  const timeout = window.setTimeout(fail, 25000);
  let plan: ReturnType<typeof uploadPlan> | undefined;
  let wake: number | undefined;
  let deadline = Infinity;
  let start = 0;
  let tick = 0;
  let incoming: string[] = [];
  let receipts = Promise.resolve();
  let pathRevision = 0;
  let verifiedRevision = 0;

  function watchRoute(link: Link) {
    const ice = link.pc.sctp?.transport.iceTransport;
    if (!ice) return;
    // Browsers can nominate a different local interface shortly after
    // opening. Keep the agreed route class and check again before sending.
    ice.onselectedcandidatepairchange = () => {
      if (!pending()) return;
      pathRevision++;
      const pair = ice.getSelectedCandidatePair?.();
      const expected = relay ? 'relay' : 'host';
      if (
        pair &&
        (pair.local.type !== expected || pair.remote.type !== expected)
      )
        fail();
    };
  }

  function close() {
    if (closed) return;
    closed = true;
    window.clearTimeout(timeout);
    window.clearTimeout(wake);
    for (const { pc, channel } of links.values()) {
      const ice = pc.sctp?.transport.iceTransport;
      if (ice) ice.onselectedcandidatepairchange = null;
      channel.onmessage =
        channel.onopen =
        channel.onerror =
        channel.onclose =
          null;
      channel.close();
      pc.close();
    }
    links.clear();
  }
  function fail() {
    if (closed || finished) return;
    close();
    done(false);
  }
  function pending() {
    if (closed || finished) return false;
    // Some monotonic clocks pause during system sleep. Never resume an old
    // paced interval just because the timeout callback hasn't run yet.
    const now = performance.now();
    if (
      Date.now() >= expires ||
      now > deadline ||
      (plan && Date.now() - wallOffset - now > lateness) ||
      (authorized && !authorized())
    )
      fail();
    return !closed && !finished;
  }
  function success() {
    if (!pending()) return;
    finished = true;
    window.clearTimeout(timeout);
    window.clearTimeout(wake);
    // The chat owner closes the star after collecting everyone's result.
    done(true);
  }

  async function verify() {
    do {
      const revision = pathRevision;
      const checks = await Promise.all(
        Array.from(links.values(), ({ pc }) => selectedPath(pc, !!relay)),
      );
      if (!pending()) return false;
      if (!checks.every(Boolean)) throw Error();
      verifiedRevision = revision;
    } while (verifiedRevision !== pathRevision);
    return true;
  }
  async function opened(link: Link) {
    if (pending() && (await verify())) {
      link.ready = true;
      if (plan) watchRoute(link);
      link.channel.send(plan ? 'pace' : 'ready');
    }
  }

  // Schedule from one monotonic origin. Don't turn a stalled tab or slow
  // transport into a large catch-up send, even if the final byte count fits.
  async function pace() {
    if (!plan || !pending()) return;
    const due = start + (tick + 1) * interval;
    const delay = due - performance.now();
    if (delay > 0) {
      wake = window.setTimeout(() => void pace().catch(fail), Math.ceil(delay));
      return;
    }
    if (
      ((tick + 1) % checkpoint === 0 || verifiedRevision !== pathRevision) &&
      !(await verify())
    )
      return;
    const now = performance.now();
    if (now > due + lateness) return fail();
    const ticks = plan.durationMs / interval;
    const batch = burst(plan.perPeerBytes, ticks, ++tick);
    for (const other of links.values()) {
      if (now > start + (other.acknowledged + checkpoint) * interval + grace)
        return fail();
    }
    for (const chunk of batch) {
      for (const { channel } of links.values()) {
        if (
          !pending() ||
          performance.now() > due + lateness ||
          channel.bufferedAmount + chunk.length > queueLimit
        )
          return fail();
        channel.send(chunk);
      }
    }
    if (tick === ticks) {
      deadline = start + plan.durationMs + grace;
      wake = window.setTimeout(fail, Math.ceil(deadline - performance.now()));
    } else {
      wake = window.setTimeout(
        () => void pace().catch(fail),
        Math.max(0, start + (tick + 1) * interval - performance.now()),
      );
    }
  }

  function receiveChunk(link: Link, data: unknown) {
    if (!plan) return fail();
    const ticks = plan.durationMs / interval;
    const now = performance.now();
    if (!tick) start = now - interval;
    if (!incoming.length) {
      if (++tick > ticks) return fail();
      incoming = burst(plan.perPeerBytes, ticks, tick);
    }
    if (
      data !== incoming.shift() ||
      Math.abs(now - start - tick * interval) > grace
    )
      return fail();
    if (incoming.length || tick % checkpoint) return;
    // A route check may still be pending when the next checkpoint
    // arrives. Validate blocks immediately, but send receipts in order.
    // Each keeps its original deadline and requires a fresh path check.
    const received = tick;
    return (receipts = receipts.then(() => acknowledge(link, received, ticks)));
  }

  async function acknowledge(link: Link, received: number, ticks: number) {
    if (!pending()) return;
    if (link.acknowledged !== received - checkpoint) return fail();
    if (!(await verify())) return;
    if (performance.now() > start + received * interval + grace) return fail();
    link.acknowledged = received;
    if (received === ticks) {
      link.receipt = true;
      deadline = performance.now() + 2 * grace;
      wake = window.setTimeout(fail, 2 * grace);
    }
    link.channel.send('ack' + received);
  }

  async function packet(link: Link, data: unknown) {
    if (!pending()) return;
    if (!link.sent || !link.received) return fail();
    if (hosting) {
      if (!link.ready && data === (plan ? 'pace' : 'ready')) {
        link.ready = true;
        if (Array.from(links.values()).some((other) => !other.ready)) return;
        if (!(await verify())) return;
        transferring = true;
        if (plan) {
          for (const other of links.values()) watchRoute(other);
          start = performance.now();
          return pace();
        }
        // Queue one block on every link before starting the next block.
        for (const block of blocks)
          for (const other of links.values()) other.channel.send(block);
        return;
      }
      if (!transferring || link.receipt) return fail();
      if (plan) {
        const expected = link.acknowledged + checkpoint;
        if (
          data !== 'ack' + expected ||
          tick < expected ||
          performance.now() > start + expected * interval + grace
        )
          return fail();
        link.acknowledged = expected;
        if (expected * interval !== plan.durationMs) return;
      } else if (data !== 'received') return fail();
      link.receipt = true;
      if (Array.from(links.values()).some((other) => !other.receipt)) return;
      if (!(await verify())) return;
      for (const other of links.values()) other.channel.send('confirmed');
      success();
      return;
    }
    if (!link.ready) return fail();
    if (link.receipt && data === 'confirmed') return success();
    if (plan) return receiveChunk(link, data);
    if (count >= blocks.length || data !== blocks[count]) return fail();
    if (++count === blocks.length && (await verify())) {
      link.receipt = true;
      link.channel.send('received');
    }
  }

  async function describe(to: number, link: Link) {
    const { pc } = link;
    await pc.setLocalDescription();
    if (!pending()) return;
    await gather(pc);
    if (!pending()) return;
    const { type, sdp } = pc.localDescription!;
    if (sdp.length > codeLimit || type !== (hosting ? 'offer' : 'answer'))
      return fail();
    link.sent = true;
    send(to, { type, sdp: routeSdp(sdp, !!relay) });
  }
  async function accept(from: number, desc: RTCSessionDescriptionInit) {
    if (!pending()) return;
    const link = links.get(from);
    if (
      !link ||
      link.received ||
      (hosting && !link.sent) ||
      desc?.type !== (hosting ? 'answer' : 'offer') ||
      typeof desc.sdp !== 'string' ||
      desc.sdp.length > codeLimit
    )
      return fail();
    link.received = true;
    await link.pc.setRemoteDescription({
      type: desc.type,
      sdp: routeSdp(desc.sdp, !!relay),
    });
    if (!hosting && pending()) await describe(from, link);
  }

  function open(to: number) {
    const pc = new RTCPeerConnection({
      iceServers: relay ? [relay] : [],
      iceTransportPolicy: relay ? 'relay' : 'all',
    });
    let channel: RTCDataChannel;
    try {
      channel = pc.createDataChannel('host-probe', { negotiated: true, id: 0 });
    } catch (error) {
      pc.close();
      throw error;
    }
    const link: Link = {
      pc,
      channel,
      sent: false,
      received: false,
      ready: false,
      receipt: false,
      acknowledged: 0,
    };
    links.set(to, link);
    pc.onconnectionstatechange = pc.oniceconnectionstatechange = () => {
      const lost = ['disconnected', 'failed', 'closed'];
      if (
        lost.includes(pc.connectionState) ||
        lost.includes(pc.iceConnectionState)
      )
        fail();
    };
    pc.ontrack = ({ track }) => {
      track.stop();
      fail();
    };
    pc.ondatachannel = fail;
    channel.onerror = channel.onclose = fail;
    if (!hosting) channel.onopen = () => void opened(link).catch(fail);
    channel.onmessage = ({ data }) => void packet(link, data).catch(fail);
    deferUntilOpen(channel, fail, 1, 5);
    if (hosting) void describe(to, link).catch(fail);
  }

  try {
    if (
      !Number.isInteger(size) ||
      size < 3 ||
      size > 8 ||
      [seat, host].some((i) => !Number.isInteger(i) || i < 0 || i >= size)
    )
      throw Error();
    if (authorized && !authorized()) throw Error();
    if (upload !== undefined) {
      if (typeof upload?.video !== 'boolean') throw Error();
      plan = uploadPlan(size, upload.video);
    }
    for (let to = 0; to < size; to++)
      if (to !== seat && (hosting || to === host)) open(to);
  } catch {
    queueMicrotask(fail);
  }
  return {
    close,
    receive(from: number, desc: RTCSessionDescriptionInit) {
      void accept(from, desc).catch(fail);
    },
  };
}
