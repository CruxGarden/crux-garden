import { deferUntilOpen } from './channelOpen';
import { routeSdp } from './dataRoute';
import { codeLimit, gather } from './gardenPeer';
import { selectedPath } from './groupMesh';

type Probe = {
  seat: number;
  size: number;
  host: number;
  relay?: RTCIceServer;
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
};

// Indexed ASCII blocks make missing, duplicate and out-of-order data detectable.
const blocks = Array.from({ length: 8 }, (_, i) => String(i).repeat(16 * 1024));

export function hostProbe({ seat, size, host, relay, send, done }: Probe) {
  const hosting = seat === host;
  const links = new Map<number, Link>();
  const expires = Date.now() + 25000;
  let finished = false;
  let closed = false;
  let transferring = false;
  let count = 0;
  const timeout = window.setTimeout(fail, 25000);

  function close() {
    if (closed) return;
    closed = true;
    window.clearTimeout(timeout);
    for (const { pc, channel } of links.values()) {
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
    if (Date.now() >= expires) fail();
    return !closed && !finished;
  }
  function success() {
    if (!pending()) return;
    finished = true;
    window.clearTimeout(timeout);
    // The chat owner closes the star after collecting everyone's result.
    done(true);
  }

  async function verify() {
    const checks = await Promise.all(
      Array.from(links.values(), ({ pc }) => selectedPath(pc, !!relay)),
    );
    if (!checks.every(Boolean)) throw Error();
    return pending();
  }
  async function opened(link: Link) {
    if (pending() && (await verify())) {
      link.ready = true;
      link.channel.send('ready');
    }
  }

  async function packet(link: Link, data: unknown) {
    if (!pending()) return;
    if (!link.sent || !link.received) return fail();
    if (hosting) {
      if (!link.ready && data === 'ready') {
        link.ready = true;
        if (Array.from(links.values()).some((other) => !other.ready)) return;
        if (!(await verify())) return;
        transferring = true;
        // Queue one block on every link before starting the next block.
        for (const block of blocks)
          for (const other of links.values()) other.channel.send(block);
        return;
      }
      if (!transferring || data !== 'received' || link.receipt) return fail();
      link.receipt = true;
      if (Array.from(links.values()).some((other) => !other.receipt)) return;
      if (!(await verify())) return;
      for (const other of links.values()) other.channel.send('confirmed');
      success();
      return;
    }
    if (!link.ready) return fail();
    if (link.receipt && data === 'confirmed') return success();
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
