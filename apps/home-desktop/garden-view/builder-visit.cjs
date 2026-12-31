// Local handoff only. The native picker chooses the one Library item.
// No Library ID, owner credential or save capability belongs on a peer channel.
const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { confirmedProject, voices } = require('./builder-projects.cjs');
const { privateLinkWarning } = require('./BuilderFormat.js');

const minute = 60_000;
const invalid = { status: 400 };
const conflict = { status: 409 };
const unavailable = 'Reopen the project in Atlas to invite someone.';

// All operations, including the read immediately before an edit, run on
// Home's existing serialized owner queue. Keep grants out of SQLite and URLs.
function projectVisits(owner, changed, clock = () => performance.now()) {
  const grants = new Map();
  let closed = false;
  function revoke(key) {
    clearTimeout(grants.get(key)?.timer);
    grants.delete(key);
  }
  function remember(project, claimed) {
    const key = randomUUID();
    const ttl = claimed ? 240 * minute : 15 * minute;
    const timer = setTimeout(() => revoke(key), ttl);
    timer.unref();
    grants.set(key, { project, claimed, until: clock() + ttl, timer });
    return key;
  }
  function current(key, entry) {
    return !closed && grants.get(key) === entry && clock() < entry.until;
  }
  async function builder(value) {
    const reply = await owner.navigate({
      v: 1,
      id: 0,
      op: 'builder',
      value,
      revision: owner.currentRevision(),
    });
    return reply.result?.project;
  }
  function draft({ kind, title, body, voice }) {
    return {
      kind,
      title,
      body,
      ...(kind === 'music' && { voice: voices[voice] }),
    };
  }
  async function invite(packet) {
    const revision = owner.currentRevision();
    const id = packet.value?.id;
    if (
      closed ||
      packet.v !== 1 ||
      !Number.isSafeInteger(packet.id) ||
      packet.browser ||
      typeof id !== 'string' ||
      packet.revision !== revision
    )
      return { error: unavailable };
    for (const [key, entry] of grants) if (!current(key, entry)) revoke(key);
    const project = await builder({ action: 'read', id });
    if (
      closed ||
      !project ||
      project.id !== id ||
      owner.currentRevision() !== revision
    )
      return { error: unavailable };
    const warning = privateLinkWarning(project.title, project.body);
    if (warning) return { error: warning };
    if (!confirmedProject({ action: 'save', confirm: true, ...draft(project) }))
      return { error: unavailable };
    // Opening the same item again cancels its unopened link.
    for (const [key, entry] of grants)
      if (!entry.claimed && entry.project.id === id) revoke(key);
    if (grants.size >= 8)
      return { error: 'End a Builder visit before inviting again.' };
    return { revision, inviteId: remember(project, false) };
  }

  async function web(input) {
    const { action, grant, inviteId, confirm, body, voice } = input;
    const claim = action === 'claim';
    const key = claim ? inviteId : grant;
    if (
      typeof key !== 'string' ||
      !['claim', 'release', 'update'].includes(action)
    )
      return invalid;
    const entry = grants.get(key);
    if (!entry || entry.claimed === claim || !current(key, entry))
      return conflict;
    if (action === 'release') {
      if (Object.keys(input).length !== 2) return invalid;
      revoke(key);
      return { status: 200, result: { released: true } };
    }
    const { project } = entry;
    const { id, kind, title } = project;
    if (claim) {
      if (Object.keys(input).length !== 2) return invalid;
    } else {
      const fields = ['action', 'grant', 'body', 'confirm'];
      if (kind === 'music') fields.push('voice');
      if (
        Object.keys(input).some((k) => !fields.includes(k)) ||
        !confirmedProject({
          action: 'save',
          confirm,
          body,
          title,
          kind,
          ...(kind === 'music' && { voice }),
        })
      )
        return invalid;
    }
    // Unrelated Library work is fine. Changed content, title, placement,
    // permissions or Trash require a fresh invitation. Never retarget by name.
    const latest = await builder({ action: 'read', id });
    if (!current(key, entry) || !isDeepStrictEqual(project, latest)) {
      revoke(key);
      return conflict;
    }
    if (claim) {
      revoke(key);
      return {
        status: 200,
        result: { grant: remember(latest, true), project: draft(latest) },
      };
    }
    const update = {
      action: 'save',
      id,
      kind,
      title,
      body,
      ...(kind === 'music' && { voice: voices.indexOf(voice) }),
    };
    if (body !== latest.body || update.voice !== latest.voice) {
      const saved = await builder(update);
      if (!saved || saved.id !== id) return conflict;
      entry.project = saved;
      changed();
    }
    return { status: 200, result: { saved: true } };
  }
  return {
    invite,
    web,
    close() {
      closed = true;
      for (const key of grants.keys()) revoke(key);
    },
  };
}
module.exports = { projectVisits };
