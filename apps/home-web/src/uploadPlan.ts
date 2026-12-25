// The volunteer sends the other N - 1 streams to each of N - 1 Homes.
// Decimal units. Include the same 20% reserve as the forwarding policy.
// Derive both the disclosure and the data budget locally on every Home.
export function uploadPlan(size: number, video: boolean) {
  if (
    !Number.isInteger(size) ||
    size < 3 ||
    size > 8 ||
    typeof video !== 'boolean'
  )
    throw Error('Invalid group');
  const peers = size - 1;
  const durationMs = 6000;
  const perPeerKbps = peers * (video ? 2600 : 100);
  const perPeerBytes = (perPeerKbps * durationMs) / 8;
  return {
    durationMs,
    perPeerBytes,
    totalBytes: perPeerBytes * peers,
    mbps: (perPeerKbps * peers) / 1000,
  };
}
