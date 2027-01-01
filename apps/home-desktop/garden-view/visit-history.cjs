// Explicit personal saves use the API's portable private graph. Their files
// stay outside Library search and backup snapshots, just like phone archives.
'use strict';
const { createHash, randomBytes } = require('node:crypto');
const { transcript, localLines } = require('./visit-transcript.cjs');
const { readPortableContent } = require('./content-graph.cjs');
const { privateId, garden, portable } = require('./portable-content.cjs');
const { isDeepStrictEqual } = require('node:util');
const fs = require('node:fs');
const { join } = require('node:path');
const { firstMarker, finishLink } = require('./first-start.cjs');
const { syncDirectory } = require('./object-store.cjs');
const {
  check,
  folder,
  hex,
  readAt,
  stat,
  same,
  withInput,
} = require('./home-backup-profile.cjs');

const maxVisitBytes = 3 * 1024 * 1024;
const validId = (id) => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
const text = (value, max) =>
  typeof value === 'string' && value.length <= max && !!value.trim();
const time = (at) =>
  Number.isSafeInteger(at) && at >= 0 && at <= 8640000000000000;
const count = (n) => Number.isInteger(n) && n >= 1 && n <= 200;
function validLines(lines) {
  return (
    Array.isArray(lines) &&
    count(lines.length) &&
    lines.every(
      (line) =>
        line &&
        (Object.hasOwn(line, 'alias')
          ? Object.keys(line).length === 4 &&
            typeof line.alias === 'string' &&
            /^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,23}$/.test(line.alias) &&
            line.alias === line.alias.trim()
          : Object.keys(line).length === 3) &&
        typeof line.mine === 'boolean' &&
        time(line.at) &&
        text(line.body, 2000),
    )
  );
}
function valid(input) {
  const keys = Object.keys(input).length;
  switch (input.op) {
    case 'list':
      return keys === 1;
    case 'open':
    case 'delete':
      return keys === 2 && validId(input.id);
    case 'save':
      return (
        (Object.hasOwn(input, 'nonce')
          ? keys === 4 && validId(input.nonce)
          : keys === 3) &&
        text(input.title, 80) &&
        validLines(input.lines)
      );
    default:
      return false;
  }
}

// Keep original file handles and nonce receipts stable, including older
// saves. The private owner, never a supplied address, selects the root.
function visitGarden(profile) {
  return garden(privateId('visits:' + profile));
}
function record(profile, handle, summary) {
  return portable(
    visitGarden(profile).id,
    'saved-visit',
    privateId('saved-visit:' + profile + ':' + handle),
    summary,
  );
}

// The first JSON line is a bounded summary. Listing needs no transcript
// parsing and the summary and lines are published in a single file.
function readVisit(file, id, profile, open) {
  finishLink(file);
  let upgrade;
  const visit = withInput(
    file,
    (fd, size) => {
      const prefix = readAt(fd, Math.min(size, 2048));
      const end = prefix.indexOf(10);
      check(end > 0);
      const header = JSON.parse(prefix.toString('utf8', 0, end));
      if (header.profile !== profile) return;
      const stored = Object.hasOwn(header, 'record')
        ? header.record
        : record(profile, id, header);
      const item = readPortableContent(
        visitGarden(profile),
        stored,
        'saved-visit',
      );
      check(item.id === privateId('saved-visit:' + profile + ':' + id));
      const meta = item.value;
      check(
        meta.id === id &&
          text(meta.title, 80) &&
          time(meta.at) &&
          count(meta.count),
      );
      if (!open)
        return { id, title: meta.title, at: meta.at, count: meta.count };
      const snapshot = JSON.parse(
        readAt(fd, size - end - 1, end + 1).toString('utf8'),
      );
      const legacy = Array.isArray(snapshot);
      const lines = legacy ? snapshot : localLines(item.id, snapshot);
      check(validLines(lines) && lines.length === meta.count);
      if (legacy) {
        const summary = { id, title: meta.title, at: meta.at, count: meta.count };
        upgrade = { original: fs.fstatSync(fd, { bigint: true }), summary };
      }
      return { title: meta.title, lines };
    },
    maxVisitBytes,
  );
  if (upgrade) {
    // Publish only a complete graph, after the verified read has closed.
    // Never change an entry just because it appeared in a directory listing.
    const staged = file + '.upgrade-' + randomBytes(16).toString('hex');
    const original = upgrade.original;
    firstMarker(staged, encode(profile, id, upgrade.summary, visit.lines));
    try {
      const current = stat(file);
      check(same(original, current) && current.nlink === 1n &&
        current.ctimeNs === original.ctimeNs && current.size === original.size);
      fs.renameSync(staged, file);
      syncDirectory(require('node:path').dirname(file));
    } finally {
      if (stat(staged)) fs.unlinkSync(staged);
    }
  }
  return visit;
}
function encode(profile, id, summary, lines) {
  const saved = record(profile, id, summary);
  const data = JSON.stringify({ profile, record: saved }) + '\n' +
    JSON.stringify(transcript(saved.crux.id, lines));
  check(Buffer.byteLength(data) <= maxVisitBytes);
  return data;
}

function visitHistory(directory, profile, input) {
  if (!valid(input)) return [400];
  check(hex(profile));
  const home = folder(directory);
  const root = join(home, 'visits');
  if (!stat(root)) {
    if (input.op !== 'save')
      return input.op === 'list' ? [200, { items: [] }] : [404];
    fs.mkdirSync(root, { mode: 0o700 });
    syncDirectory(home);
  }
  folder(root);
  if (process.platform !== 'win32') {
    const info = stat(root);
    check(info.uid === BigInt(process.getuid()) && !(info.mode & 0o077n));
  }
  if (input.op === 'save') {
    // The file itself is the durable receipt for an explicit save retry.
    // Scope the nonce to this profile, without indexing text or storing a
    // second copy. Never replace a different conversation on a collision.
    const id = input.nonce
      ? createHash('sha256')
          .update('visit-save:' + profile + ':' + input.nonce)
          .digest('hex')
          .slice(0, 32)
      : randomBytes(16).toString('hex');
    const file = join(root, id);
    if (input.nonce && stat(file)) {
      const saved = readVisit(file, id, profile, true);
      return saved?.title === input.title &&
        isDeepStrictEqual(saved.lines, input.lines)
        ? [200, { id }]
        : [409];
    }
    const summary = {
      id,
      title: input.title,
      at: Date.now(),
      count: input.lines.length,
    };
    firstMarker(file, encode(profile, id, summary, input.lines));
    return [200, { id }];
  }
  if (input.op === 'list') {
    const items = [];
    for (const id of fs.readdirSync(root)) {
      if (!validId(id)) continue;
      const item = readVisit(join(root, id), id, profile, false);
      if (item) items.push(item);
    }
    return [200, { items: items.sort((a, b) => b.at - a.at) }];
  }
  const file = join(root, input.id);
  if (!stat(file)) return [404];
  const visit = readVisit(file, input.id, profile, input.op === 'open');
  if (!visit) return [404];
  if (input.op === 'open') return [200, { lines: visit.lines }];
  fs.unlinkSync(file);
  syncDirectory(root);
  return [200, { ok: true }];
}

module.exports = { visitHistory, maxVisitBytes };
