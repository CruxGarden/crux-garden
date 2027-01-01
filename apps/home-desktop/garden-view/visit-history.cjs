// Explicit personal saves use the API's portable private graph. Their files
// stay outside Library search and backup snapshots, just like phone archives.
'use strict';
const { createHash, randomBytes } = require('node:crypto');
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
  return withInput(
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
      const lines = JSON.parse(
        readAt(fd, size - end - 1, end + 1).toString('utf8'),
      );
      check(validLines(lines) && lines.length === meta.count);
      return { title: meta.title, lines };
    },
    maxVisitBytes,
  );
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
    firstMarker(
      file,
      JSON.stringify({ profile, record: record(profile, id, summary) }) +
        '\n' +
        JSON.stringify(input.lines),
    );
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
