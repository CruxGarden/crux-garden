// Starting budgets for the isolated SFU trial. Reserve 80 kbps for speech from
// every microphone (including muted ones), plus 2 Mbps per enabled camera.
// Budget every tile at full rate until a subscriber actually requests a lower
// layer. Keep 20% of measured upload free for overhead, repairs and variation.
const audioKbps = 80;
const videoKbps = 2000;
const uploadLimit = 0.8;
const maxLoad = 0.85;
const maxLoss = 0.05;
const maxRttMs = 450;
const switchMargin = 0.1;

function uniqueIds(items) {
  if (!Array.isArray(items)) return false;
  const seen = new Set();
  for (const item of items) {
    const id = item?.id;
    if (typeof id !== 'string' || !id.trim() || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

function within(value, limit) {
  return Number.isFinite(value) && value >= 0 && value <= limit;
}

function rank(host, members, totalKbps) {
  if (
    host.online !== true ||
    host.willing !== true ||
    !members.every((member) => member.allowed.includes(host.id)) ||
    !within(host.load, maxLoad) ||
    !Number.isFinite(host.uploadMbps) ||
    host.uploadMbps <= 0
  )
    return null;

  let outboundKbps = 0;
  let worstLoss = 0;
  let worstRtt = 0;
  for (const member of members) {
    // One device per Garden in this trial. Forward all other microphones
    // and cameras to each remote device. A local viewer costs no WAN upload.
    if (member.id === host.id) continue;
    const link =
      host.links && Object.hasOwn(host.links, member.id)
        ? host.links[member.id]
        : null;
    if (!within(link?.rttMs, maxRttMs) || !within(link?.loss, maxLoss))
      return null;
    worstLoss = Math.max(worstLoss, link.loss);
    worstRtt = Math.max(worstRtt, link.rttMs);
    outboundKbps += totalKbps - streamKbps(member);
  }
  const utilization = outboundKbps / (host.uploadMbps * 1000);
  if (utilization > uploadLimit) return null;

  // Prefer speech quality for the worst-connected person. A very fast link
  // at one home cannot compensate for loss or long delays at another.
  return (
    (0.45 * worstLoss) / maxLoss +
    (0.3 * worstRtt) / maxRttMs +
    (0.15 * utilization) / uploadLimit +
    (0.1 * host.load) / maxLoad
  );
}

function streamKbps(member) {
  return audioKbps + (member.video ? videoKbps : 0);
}

// Callers supply a fresh snapshot of consenting, authenticated members and
// host measurements. A manual request can select only an eligible host.
// Null means no move is authorized. Revalidate before committing any switch.
export function chooseHost({ members, hosts, current, requested }) {
  const none = { primary: null, backup: null };
  if (
    !uniqueIds(members) ||
    !members.length ||
    !uniqueIds(hosts) ||
    !members.every(
      (m) => typeof m.video === 'boolean' && Array.isArray(m.allowed),
    )
  )
    return none;

  const total = members.reduce((sum, m) => sum + streamKbps(m), 0);
  const eligible = [];
  for (const host of hosts) {
    const score = rank(host, members, total);
    if (score !== null) eligible.push({ id: host.id, score });
  }
  // Stable tie break across languages and locales for ASCII host IDs.
  eligible.sort(
    (a, b) => a.score - b.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  if (!eligible.length) return none;

  const best = eligible[0];
  const active = eligible.find((h) => h.id === current);
  const primary =
    requested != null
      ? eligible.find((h) => h.id === requested)
      : active && active.score <= best.score + switchMargin
        ? active
        : best;
  if (!primary) return none;
  return {
    primary: primary.id,
    backup: eligible.find((h) => h !== primary)?.id ?? null,
  };
}
