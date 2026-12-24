// SCTP packets may arrive before the local open event. Install after the
// handshake handlers, before negotiation. Keep their existing deadlines.
export function deferUntilOpen(
  channel: RTCDataChannel,
  fail: () => void,
  maxPackets: number,
  maxChars: number,
) {
  const receive = channel.onmessage;
  if (!receive || channel.readyState !== 'connecting') return;
  const opened = channel.onopen;
  const pending: MessageEvent[] = [];
  function hold(packet: MessageEvent) {
    if (
      typeof packet.data !== 'string' ||
      pending.length >= maxPackets ||
      packet.data.length > maxChars
    ) {
      fail();
      return;
    }
    pending.push(packet);
  }
  channel.onmessage = hold;
  channel.onopen = (event) => {
    if (channel.onmessage !== hold || channel.readyState !== 'open') return;
    channel.onopen = null;
    channel.onmessage = receive;
    opened?.call(channel, event);
    for (const packet of pending) {
      // A rejection, cancellation or listener change ends this handshake.
      if (channel.readyState !== 'open' || channel.onmessage !== receive) break;
      receive.call(channel, packet);
    }
  };
}
