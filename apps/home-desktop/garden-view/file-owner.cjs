// Trusted command layer. The only writer is LocalGraphRuntime. Do not expose
// its full surface to HTTP. File URLs come from the native pickers.
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const { randomUUID, createHash } = require('node:crypto');
const { createInterface } = require('node:readline');
const { installHome, mapHome, collectionFor } = require('./home-graph.cjs');
const { indexMap } = require('./map-window.cjs');
const sample = require('./sample.json');
const migration = require('./migrate.cjs');
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function requireOk(
  value,
  reason = 'That item changed. Refresh and try again.',
) {
  if (!value) throw new Error(reason);
}
function nameOf(value) {
  requireOk(
    typeof value === 'string' &&
      value.trim() &&
      value.trim().length <= 120 &&
      !/[\u0000-\u001f]/.test(value),
    'Use a name of 1 to 120 characters.',
  );
  return value.trim();
}
function put(path, bytes) {
  return {
    put: {
      id: randomUUID(),
      path,
      fingerprint: hash(bytes),
      size: bytes.length,
      mimeType: 'application/octet-stream',
      encoding: 'binary',
      mode: 0o644,
      attributes: {},
    },
    bytes,
  };
}
function blobStore(folder) {
  const location = (key) => {
    requireOk(/^[a-f0-9]{64}$/.test(key));
    return path.join(folder, key);
  };
  return {
    async read(key) {
      try {
        const bytes = fs.readFileSync(location(key));
        requireOk(
          hash(bytes) === key,
          'A stored file failed its integrity check.',
        );
        return bytes;
      } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
    },
    async write(key, bytes) {
      requireOk(hash(bytes) === key);
      if (await this.read(key)) return;
      const tmp = path.join(folder, randomUUID());
      try {
        fs.writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600, flush: true });
        fs.renameSync(tmp, location(key));
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    },
  };
}
async function openFiles(
  runtime,
  dir,
  progress = () => {},
  gyroLimit = () => 'off',
  demo = true,
  largeTrial = false,
) {
  const capacity = largeTrial ? 12000 : 1024;
  const maximum = capacity.toLocaleString('en-US');
  const { LocalGraphRuntime } = require(runtime);
  const filename = path.join(dir, 'files.db'),
    marker = path.join(dir, 'files.version');
  if (!fs.existsSync(marker)) {
    requireOk(
      fs.readdirSync(dir).every((x) => x === 'owner.lock'),
      'Choose an empty Files profile.',
    );
    fs.writeFileSync(marker, 'creating', { flag: 'wx', mode: 0o600 });
  }
  const state = fs.readFileSync(marker, 'utf8');
  requireOk(
    state === 'creating' || (state === '1' && fs.existsSync(filename)),
    'The database is missing or incompatible.',
  );
  const folder = path.join(dir, 'objects');
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const store = blobStore(folder);
  const db = await (fs.existsSync(filename)
    ? LocalGraphRuntime.open(filename)
    : LocalGraphRuntime.create(filename));
  try {
    const homeId = (await db.enterLocalGarden()).id;
    const settings = Object.fromEntries(
      (await db.listSettings()).map((x) => [x.key, x.value]),
    );
    const scope = {
      authorId: settings['cruxgarden:local:authorId'],
      homeId: settings['cruxgarden:local:homeId'],
    };
    const seedKey = 'files:seed:1';
    const seed = settings[seedKey] && JSON.parse(settings[seedKey]);
    const shell = demo
      ? null
      : await installHome(db, scope, homeId, settings, seed?.[0]);
    const root = shell?.filesRoot ?? homeId;
    const ids =
      seed ?? (demo ? sample.map((r, i) => (i ? randomUUID() : root)) : [root]);
    requireOk(ids[0] === root && (state === 'creating' || settings[seedKey]));
    if (state === 'creating') {
      if (!settings[seedKey]) await db.putSetting(seedKey, JSON.stringify(ids));
      for (let i = 1; i < ids.length; i++) {
        const r = sample[i],
          id = ids[i];
        if (await db.get('SELECT id FROM cruxes WHERE id=?', [id])) continue;
        await db.createCrux({
          ...scope,
          id,
          slug: id,
          title: r.title,
          gardenId: ids[r.parent],
          kind: r.garden ? 'garden' : 'page',
          description: r.description || '',
          meta: {
            files: {
              art: r.art,
              type: r.type,
              uses: (r.uses || []).map((j) => ids[j]),
            },
          },
        });
      }
      fs.writeFileSync(marker, '1', { flush: true });
    }
    const accessKey = 'files:gyro:1';
    const levels = ['off', 'search', 'drafts'];
    let preference = settings[accessKey] ?? 'drafts',
      proposal;
    const allowedLevel = () => Math.max(0, levels.indexOf(gyroLimit()));
    function access() {
      return (
        levels[Math.min(allowedLevel(), levels.indexOf(preference))] ?? 'off'
      );
    }

    // A shortcut may ask the trusted desktop to show a search or a form.
    // Only that desktop can confirm. Never return the owner's row snapshot here.
    function gyro(line, expected) {
      proposal = undefined;
      const mode = access();
      if (mode === 'off')
        return {
          error: 'Gyro is off in Files. You can still use Files directly.',
        };
      if (expected !== revision || pending || staged)
        return { error: 'Finish the current Files action first.' };
      const invalid = { error: 'Try “find” with a short name.' };
      if (
        typeof line !== 'string' ||
        line.length > 140 ||
        /[\u0000-\u001f]/.test(line)
      )
        return invalid;
      if (/^open files$/i.test(line)) return { action: 'open' };
      const match = /^(find|create garden|create note) (.+)$/i.exec(line);
      if (!match) return invalid;
      const kind = match[1].toLowerCase(),
        title = match[2].trim();
      if (!title || title.length > 120) return invalid;
      if (kind === 'find') return { action: 'find', title };
      if (mode !== 'drafts')
        return {
          error: 'Gyro can only search. Review Gyro in Files under Options.',
        };
      const garden = kind === 'create garden',
        token = randomUUID();
      proposal = { token, garden, revision };
      return { action: 'draft', token, garden, title };
    }
    let prefs = JSON.parse(settings['files:layout'] || '{}');
    const undo = [],
      redo = [];
    let pending = settings[migration.key]
      ? JSON.parse(settings[migration.key])
      : null;
    let staged = null;
    let rows = [],
      revision;
    let indexed, rowIds;
    const notes = new Map();
    async function refresh() {
      // Read-only projection of this installation. Keep deleted records and
      // incoming placement to restore subtrees without recreating identities.
      let raw = await db.all(
        'SELECT id,title,description,meta,kind,deleted FROM cruxes WHERE author_id=? AND home_id=? AND kind IN (?,?) ORDER BY rowid',
        [scope.authorId, scope.homeId, 'garden', 'page'],
      );
      if (shell) {
        raw = raw.filter(
          (r) =>
            !shell.builtins.has(r.id) ||
            r.id === root ||
            r.id === shell.ids.library,
        );
        raw.sort((a, b) => Number(b.id === root) - Number(a.id === root));
        requireOk(
          raw.some(
            (r) =>
              r.id === shell.ids.library && !r.deleted && r.kind === 'garden',
          ),
        );
      }
      const edges = await db.all(
        "SELECT source_id,target_id FROM dimensions WHERE type='garden' AND kind='membership' AND deleted IS NULL",
      );
      const indices = new Map(raw.map((r, i) => [r.id, i])),
        parents = new Map();
      requireOk(raw[0]?.id === root);
      for (const edge of edges) {
        if (edge.target_id === root || !indices.has(edge.target_id)) continue;
        requireOk(
          indices.has(edge.source_id) && !parents.has(edge.target_id),
          'Ambiguous placement.',
        );
        parents.set(edge.target_id, indices.get(edge.source_id));
      }
      rows = raw.map((r, i) => {
        const info = JSON.parse(r.meta || '{}')?.files || {};
        const p = prefs[r.id] || {};
        return {
          id: r.id,
          ...shell?.capabilities(r.id, r.kind === 'garden'),
          title: r.title,
          description: r.description || '',
          garden: r.kind === 'garden',
          parent: i ? parents.get(r.id) : -1,
          trashed: !!r.deleted,
          type: info.type,
          art: info.art,
          file: info.file,
          collection:
            info.file === 'original' ? collectionFor(r.title) : undefined,
          size: info.size,
          uses: (info.uses || [])
            .map((x) => indices.get(x))
            .filter(Number.isInteger),
          // A copy carries its initial layout with its identity. Subsequent
          // user preferences override that default and remain undoable.
          layout: p.layout ?? info.initialLayout,
          order: p.order,
          star: p.star,
        };
      });
      for (let i = 1; i < rows.length; i++) {
        let k = i,
          depth = 0;
        while (k !== 0) {
          k = rows[k].parent;
          requireOk(rows[k]?.garden && ++depth < 1024, 'Invalid placement.');
        }
      }
      for (const r of rows) {
        if (r.file !== 'note.txt') continue;
        if (!notes.has(r.id)) {
          const expected = await db.fileContentHead(r.id);
          const { entry, bytes } = await db.readFileContent(
            { cruxId: r.id, expected, path: r.file },
            store,
          );
          notes.set(r.id, {
            expected,
            entry,
            text: Buffer.from(bytes).toString('utf8'),
          });
        }
        const note = notes.get(r.id);
        r.description = note.text;
        r.size = note.entry.size;
      }
      // A reply can disappear after COMMIT. Never reuse a snapshot revision
      // on restart, even when the same rows and parents still exist.
      indexed = undefined;
      rowIds = indices;
      revision = randomUUID();
    }
    await refresh();
    function hidden(i) {
      for (; i > 0; i = rows[i].parent) if (rows[i].trashed) return true;
      return false;
    }
    function answer(focus, error) {
      const job = pending || staged;
      return {
        rows,
        revision,
        focus,
        error,
        gyroAccess: access(),
        gyroLimit: levels[allowedLevel()],
        canUndo: undo.length > 0,
        canRedo: redo.length > 0,
        migration: job
          ? {
              count: job.count,
              excluded: job.excluded || 0,
              bytes: job.bytes,
              started: !!pending,
              destination: rows[byId(job.destination)]?.title,
              completed: job.completed,
              total: job.entries.length,
              names: job.entries
                .filter((e) => e.file)
                .slice(0, 4)
                .map((e) => e.title),
            }
          : null,
      };
    }
    const byId = (id) => rowIds.get(id) ?? -1;
    async function content(id) {
      const r = rows[byId(id)];
      if (!r.file) return Buffer.from(r.description);
      const expected = await db.fileContentHead(id);
      const file = await db.readFileContent(
        { cruxId: id, expected, path: r.file },
        store,
      );
      requireOk(file, 'Could not read the original file.');
      return Buffer.from(file.bytes);
    }
    // Copy a snapshot of the live subtree. Allocate every identity first so
    // references within the selection point to the copies, even across roots.
    async function copyTree(roots, destination) {
      const dest = byId(destination);
      requireOk(rows[dest]?.garden && !hidden(dest));
      const order = [],
        ids = new Map();
      function include(i) {
        requireOk(
          i > 0 && !hidden(i) && !ids.has(i) && rows[i].modifiable !== false,
        );
        order.push(i);
        ids.set(i, randomUUID());
        if (rows[i].garden) {
          const children = rows
            .map((_, j) => j)
            .filter((j) => rows[j].parent === i && !rows[j].trashed);
          children
            .sort((a, b) => (rows[a].order ?? a) - (rows[b].order ?? b))
            .forEach(include);
        }
      }
      roots.forEach(include);
      requireOk(
        rows.length + order.length <= capacity,
        `That copy exceeds the ${maximum} item limit.`,
      );
      requireOk(
        !ids.has(dest),
        'Choose a location outside the selected Gardens.',
      );
      const created = roots.map((i) => ids.get(i));
      // A single owner transaction covers identities, memberships and file
      // heads. Only immutable, unreferenced blob data can outlive a rollback.
      await db.execute(async ({ lifecycle, garden, fileContent }) => {
        for (const i of order) {
          const r = rows[i],
            id = ids.get(i),
            top = roots.includes(i);
          const info = {
            type: r.type,
            art: r.art,
            file: r.file,
            size: r.size,
            initialLayout: r.layout,
            uses: r.uses.map((k) => ids.get(k) || rows[k].id),
          };
          await lifecycle.create({
            ...scope,
            id,
            slug: id,
            title: top ? r.title.slice(0, 114) + ' copy' : r.title,
            description: r.description,
            kind: r.garden ? 'garden' : 'page',
            meta: { files: info },
          });
          if (r.file) {
            // Use only an owner-verified entry. Share its immutable bytes,
            // giving the clone a fresh file identity and independent head.
            const expected = await fileContent.head(r.id);
            requireOk(expected, 'The original file has no content head.');
            const file = await fileContent.read(
              { cruxId: r.id, expected, path: r.file },
              store,
            );
            requireOk(file, 'Could not read the original file.');
            await fileContent.initialize(
              {
                cruxId: id,
                expected: null,
                edits: [{ put: { ...file.entry, id: randomUUID() } }],
                files: [],
              },
              store,
            );
          }
          await garden.add({
            ...scope,
            memberId: id,
            gardenId: top ? destination : ids.get(r.parent),
          });
        }
      });
      return {
        focus: created[0],
        inverse: created.map((id) => ({ op: 'trash', id })),
      };
    }

    async function commit(
      { op, id, value, expectedParent },
      reversing = false,
    ) {
      const index = byId(id),
        r = rows[index];
      requireOk(r && !hidden(r.parent) && (!r.trashed || op === 'trash'));
      if (r.modifiable === false)
        requireOk(
          (op === 'create' && r.canCreate) ||
            ['layout', 'prefs', 'star'].includes(op),
          'This Crux is managed by Home.',
        );
      let focus = id,
        inverse;
      if (op === 'duplicate') return copyTree([index], value);
      if (op === 'create') {
        requireOk(r.garden);
        requireOk(
          rows.length < capacity,
          `This preview holds up to ${maximum} items including Trash.`,
        );
        const uuid = randomUUID(),
          title = nameOf(value.title),
          garden = !!value.garden;
        const description = garden ? '' : String(value.description || '');
        requireOk(
          description.length <= 12000,
          'Notes are limited to 12,000 characters.',
        );
        const bytes = Buffer.from(description);
        const info = garden
          ? {}
          : { art: 12, type: 'Note', file: 'note.txt', size: bytes.length };
        await db.createCrux(
          {
            ...scope,
            id: uuid,
            gardenId: id,
            title,
            description,
            kind: garden ? 'garden' : 'page',
            slug: uuid,
            meta: { files: info },
            ...(garden ? {} : { initialFiles: [put('note.txt', bytes)] }),
          },
          undefined,
          store,
        );
        focus = uuid;
        inverse = { op: 'trash', id: uuid };
      } else if (op === 'edit') {
        const prior = notes.get(id);
        requireOk(
          prior && typeof value === 'string' && value.length <= 12000,
          'Choose a note of up to 12,000 characters.',
        );
        const change = put(r.file, Buffer.from(value));
        change.put.id = prior.entry.id;
        await db.editFileContent(
          { cruxId: id, expected: prior.expected, changes: [change] },
          store,
        );
        notes.delete(id);
        inverse = { op, id, value: prior.text };
      } else if (op === 'export') {
        requireOk(r.file, 'No downloadable file.');
        const bytes = await content(id);
        const target = fileURLToPath(value);
        const dest = path.join(
          fs.realpathSync(path.dirname(target)),
          path.basename(target),
        );
        requireOk(
          !migration.inside(fs.realpathSync(dir), dest),
          'Choose a location outside the Garden database.',
        );
        const tmp = path.join(path.dirname(dest), '.crux-' + randomUUID());
        try {
          fs.writeFileSync(tmp, bytes, {
            flag: 'wx',
            mode: 0o600,
            flush: true,
          });
          requireOk(
            hash(fs.readFileSync(tmp)) === hash(bytes),
            'Copy verification failed.',
          );
          fs.linkSync(tmp, dest);
        } finally {
          fs.rmSync(tmp, { force: true });
        }
      } else if (op === 'rename') {
        requireOk(index > 0);
        await db.updateCrux(id, { title: nameOf(value.title) });
        inverse = { op, id, value: { title: r.title } };
      } else if (op === 'grow' || (op === 'shrink' && reversing)) {
        requireOk(
          index > 0 &&
            r.garden === (op === 'shrink') &&
            !rows.some((x) => x.parent === index),
        );
        await db.updateCrux(id, { kind: op === 'grow' ? 'garden' : 'page' });
        inverse = { op: op === 'grow' ? 'shrink' : 'grow', id };
      } else if (op === 'move' || op === 'trash') {
        return changePlacement([{ op, id, value, expectedParent }]);
      } else if (
        ['star', 'layout', 'before'].includes(op) ||
        (op === 'prefs' && reversing)
      ) {
        const next = op === 'prefs' ? value : { ...prefs };
        if (op === 'before') {
          const dst = byId(value);
          requireOk(
            index > 0 &&
              rows[dst]?.parent === r.parent &&
              !hidden(dst) &&
              index !== dst,
          );
          const siblings = rows
            .map((x, i) => i)
            .filter((i) => rows[i].parent === r.parent && i !== index)
            .sort((a, b) => (rows[a].order ?? a) - (rows[b].order ?? b));
          siblings.splice(siblings.indexOf(dst), 0, index);
          siblings.forEach(
            (i, n) => (next[rows[i].id] = { ...prefs[rows[i].id], order: n }),
          );
        } else if (op === 'layout') {
          requireOk(r.garden && ['Grid', 'List', 'Gallery'].includes(value));
          next[id] = { ...prefs[id], layout: value };
        } else if (op === 'star') next[id] = { ...prefs[id], star: !r.star };
        await db.putSetting('files:layout', JSON.stringify(next));
        inverse = { op: 'prefs', id, value: prefs };
        prefs = next;
      } else throw Error('Unsupported operation.');
      return { focus, inverse: inverse ? [inverse] : [] };
    }

    // Only sibling moves and Trash changes can be grouped. Other undo
    // records are standalone commands. Never nest queued runtime methods.
    async function changePlacement(commands) {
      requireOk(commands.length);
      const seen = new Set();
      const prepared = commands.map(({ op, id, value, expectedParent }) => {
        const i = byId(id),
          row = rows[i];
        requireOk(i > 0 && !seen.has(i) && !hidden(row.parent));
        seen.add(i);
        requireOk(row.modifiable !== false);
        const parent = rows[row.parent].id;
        if (op === 'trash') {
          return {
            id,
            trashed: !row.trashed,
            focus: row.trashed ? id : parent,
            inverse: { op, id },
          };
        }
        const dst = byId(value);
        requireOk(
          op === 'move' &&
            !row.trashed &&
            parent === expectedParent &&
            dst !== row.parent &&
            rows[dst]?.garden &&
            !hidden(dst),
        );
        for (let k = dst; k >= 0; k = rows[k].parent)
          requireOk(k !== i, 'A Garden cannot contain itself.');
        return {
          move: {
            ...scope,
            gardenId: value,
            memberId: id,
            expectedParents: [parent],
          },
          focus: id,
          inverse: { op, id, value: parent, expectedParent: value },
        };
      });
      await db.execute(async ({ garden, lifecycle }) => {
        for (const item of prepared) {
          if (item.move) await garden.move(item.move);
          else await lifecycle.setTrashed(item.id, item.trashed);
        }
      });
      return {
        focus: prepared.at(-1).focus,
        inverse: prepared.map((x) => x.inverse).reverse(),
      };
    }

    async function batch({ id, value }) {
      const parent = byId(id);
      const { op, ids, to } = value;
      requireOk(
        rows[parent]?.garden &&
          !hidden(parent) &&
          Array.isArray(ids) &&
          ids.length &&
          ids.length <= 1024 &&
          new Set(ids).size === ids.length,
      );
      const indices = ids.map(byId);
      requireOk(
        indices.every((i) => i > 0 && rows[i].parent === parent && !hidden(i)),
      );
      if (op === 'duplicate') return copyTree(indices, to);
      requireOk(['move', 'trash'].includes(op));
      const result = await changePlacement(
        ids.map((item) => ({ op, id: item, expectedParent: id, value: to })),
      );
      return { ...result, focus: op === 'move' ? to : id };
    }
    function recordUndo(inverse) {
      if (!inverse.length) return;
      undo.push(inverse);
      if (undo.length > 50) undo.shift();
      redo.length = 0;
    }
    async function request(msg, signal) {
      if (msg.op === 'read') return answer(root);
      let focus, error;
      try {
        const draft = proposal;
        proposal = undefined;
        requireOk(
          msg.revision === revision,
          'Files changed. Check the result before trying again.',
        );
        if (msg.op === 'discardGyro') return answer(root);
        if (msg.op === 'confirmGyro') {
          requireOk(
            access() === 'drafts' &&
              draft &&
              draft.revision === revision &&
              draft.token === msg.value?.token &&
              draft.garden === msg.value?.garden &&
              msg.id === root,
            'This draft is no longer available. Check Gyro access and try again.',
          );
          msg = {
            op: 'create',
            id: root,
            value: {
              garden: draft.garden,
              title: msg.value.title,
              description: msg.value.description,
            },
          };
        }
        if (msg.op === 'draft') {
          const i = byId(msg.id);
          requireOk(
            !pending && !staged && i > 0 && !hidden(i) && notes.has(msg.id),
          );
          const target = fileURLToPath(msg.value);
          requireOk(
            !migration.inside(fs.realpathSync(dir), fs.realpathSync(target)),
          );
          const fd = fs.openSync(
            target,
            fs.constants.O_RDONLY |
              fs.constants.O_NOFOLLOW |
              fs.constants.O_NONBLOCK,
          );
          try {
            const stat = fs.fstatSync(fd);
            const hint = 'Choose a UTF-8 text file up to 12,000 characters.';
            requireOk(stat.isFile() && stat.size <= 48000, hint);
            const bytes = Buffer.alloc(stat.size + 1);
            requireOk(
              fs.readSync(fd, bytes, 0, bytes.length, 0) === stat.size,
              hint,
            );
            let text;
            try {
              text = new TextDecoder('utf-8', { fatal: true }).decode(
                bytes.subarray(0, stat.size),
              );
            } catch {
              throw Error(hint);
            }
            requireOk(!text.includes('\0') && text.length <= 12000, hint);
            return { ...answer(msg.id), text };
          } finally {
            fs.closeSync(fd);
          }
        }
        if (msg.op === 'preview') {
          const i = byId(msg.id),
            r = rows[i];
          requireOk(r?.file && !hidden(i));
          let text = null;
          if (r.size <= 128 * 1024) {
            const bytes = await content(r.id);
            if (!bytes.includes(0)) {
              try {
                text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
              } catch {
                /* Opaque files only show their metadata. */
              }
            }
          }
          if (msg.contentOnly)
            return { revision, focus: r.id, contentOnly: true, text };
          return { ...answer(r.id), text };
        }
        if (msg.op === 'inspect') {
          const target = byId(msg.id);
          requireOk(!pending && rows[target]?.garden && !hidden(target));
          const plan = await migration.inspect(
            dir,
            msg.value.urls,
            msg.value.folder,
            msg.id,
          );
          requireOk(
            rows.length + plan.entries.length <= capacity,
            `That exceeds the ${maximum} item preview limit.`,
          );
          staged = plan;
        } else if (msg.op === 'cancel') {
          if (pending) migration.cleanup(dir, pending);
          await db.removeSetting(migration.key);
          pending = staged = null;
        } else if (msg.op === 'migrate') {
          const job = pending || staged;
          requireOk(
            job && byId(job.destination) >= 0 && !hidden(byId(job.destination)),
          );
          // A partial import can change a subtree referenced by older undo commands.
          undo.length = redo.length = 0;
          pending = job;
          const finished = await migration.transfer({
            job,
            db,
            dir,
            scope,
            store,
            put,
            progress,
            signal,
          });
          focus = job.destination;
          if (finished) pending = staged = null;
        } else if (pending || staged)
          throw Error('Finish or dismiss the migration first.');
        else if (msg.op === 'gyroAccess') {
          requireOk(
            levels.includes(msg.value) &&
              levels.indexOf(msg.value) <= allowedLevel(),
            'This level of Gyro access is unavailable.',
          );
          await db.putSetting(accessKey, msg.value);
          preference = msg.value;
          focus = msg.id;
        } else if (msg.op === 'undo' || msg.op === 'redo') {
          const [from, to] = msg.op === 'undo' ? [undo, redo] : [redo, undo];
          requireOk(from.length);
          const commands = from.at(-1);
          if (
            commands.some(
              (cmd) =>
                cmd.op === 'shrink' &&
                rows.some((x) => x.parent === byId(cmd.id)),
            )
          ) {
            from.pop();
            throw Error(
              'This Garden still has items, including Trash. Kept it as a Garden.',
            );
          }
          const result =
            commands.length === 1
              ? await commit(commands[0], true)
              : await changePlacement(commands);
          from.pop();
          to.push(result.inverse);
          focus = result.focus;
        } else {
          const result =
            msg.op === 'batch' ? await batch(msg) : await commit(msg);
          recordUndo(result.inverse);
          focus = result.focus;
        }
      } catch (e) {
        error =
          e.code === 'EEXIST'
            ? 'Choose another name. A file already exists there.'
            : ['ENOSPC', 'EDQUOT', 'SQLITE_FULL'].includes(e.code)
              ? 'Free up space on this device and try again.'
              : e.code
                ? 'Could not complete the file operation.'
                : e.message;
      }
      await refresh();
      return answer(focus, error);
    }
    // The shelf and Files share this profile, scope, revision and undo history.
    // Resolve placement on every visit, including Back and Forward.
    async function navigate(packet) {
      const { id, op, gardenId, cruxId, after } = packet;
      const reply = (result) => ({ v: 1, id, result });
      const unavailable = () => reply({ status: 'unavailable' });
      if (packet.v !== 1 || !Number.isSafeInteger(id)) return unavailable();
      if (!shell) return unavailable();
      const { ids, builtins } = shell;
      if (op === 'hello')
        return {
          v: 1,
          event: 'ready',
          ids,
          shortcuts: [ids.home, ids.library, ids.apps],
          tabs: [ids.home, ids.library, ids.apps].map(
            (id) => builtins.get(id).title,
          ),
          apps: [...builtins.values()].filter((x) => x.parentId === ids.apps),
        };
      if (op === 'map' && packet.windowed && rows.length > 1024) {
        indexed ??= indexMap(
          await mapHome(db, scope, shell, rows, hidden, true),
        );
        if (typeof packet.query === 'string')
          return reply({
            hits: indexed.search(packet.query, packet.offset),
            revision,
          });
        return reply({
          ...indexed.branch(packet.focus, packet.offset),
          revision,
        });
      }
      if (op === 'map')
        return reply({
          ...(await mapHome(db, scope, shell, rows, hidden)),
          revision,
        });
      const visible = (id) => {
        const i = byId(id);
        return i >= 0 && !hidden(i);
      };
      if (op === 'create') {
        if (
          !visible(gardenId) ||
          !rows[byId(gardenId)].canCreate ||
          packet.revision !== revision ||
          pending ||
          staged
        )
          return unavailable();
        const created = await request({
          op: 'create',
          id: gardenId,
          revision,
          value: { garden: true, title: packet.title },
        });
        return created.error ? unavailable() : reply({ id: created.focus });
      }
      if (op === 'mark' || op === 'version' || op === 'restoreVersion') {
        if (
          !visible(cruxId) ||
          !notes.has(cruxId) ||
          !rows[byId(cruxId)].modifiable ||
          pending ||
          staged ||
          packet.revision !== revision
        )
          return unavailable();
        if (op === 'mark') {
          const title = nameOf(packet.title);
          const snapshotId = randomUUID();
          await db.createGrowthSnapshot(
            {
              cruxId,
              expected: notes.get(cruxId).expected,
              snapshotId,
              parentId: null,
              title,
            },
            store,
          );
          indexed = undefined;
          return reply({ snapshotId });
        }
        const snapshotId = packet.snapshotId;
        const found = await db.get(
          "SELECT d.id FROM dimensions d JOIN cruxes c ON c.id=d.target_id WHERE d.source_id=? AND d.target_id=? AND d.type='growth' AND d.deleted IS NULL AND c.kind='snapshot' AND c.deleted IS NULL AND c.home_id=? AND c.author_id=?",
          [cruxId, snapshotId, scope.homeId, scope.authorId],
        );
        if (!found) return unavailable();
        const expected = await db.fileContentHead(snapshotId);
        const { bytes } = await db.readFileContent(
          { cruxId: snapshotId, expected, path: 'note.txt' },
          store,
        );
        const text = Buffer.from(bytes).toString('utf8');
        const current = notes.get(cruxId);
        if (op === 'version')
          return reply({
            text,
            current: current.text,
            cruxId,
            snapshotId,
            revision,
          });
        // The API verifies the immutable Growth edge and both content heads,
        // retaining the current workspace in the same transaction as the restore.
        if (current.expected.root === expected.root) return unavailable();
        await db.restoreGrowthContent(
          {
            safety: { cruxId, expected: current.expected },
            target: { cruxId: snapshotId, expected },
          },
          store,
        );
        proposal = undefined;
        notes.delete(cruxId);
        recordUndo([{ op: 'edit', id: cruxId, value: current.text }]);
        await refresh();
        return reply({ id: cruxId, revision });
      }
      const target = cruxId ?? gardenId ?? ids.home;
      if (op !== 'open' || (!builtins.has(target) && !visible(target)))
        return unavailable();
      const page = await db.navigateGarden(
        { gardenId, cruxId, after, limit: 4 },
        scope,
      );
      if (page.status !== 'ready' || page.chain[0]?.id !== homeId)
        return unavailable();
      const destination = builtins.get(page.item.id);
      if (destination) page.item.title = destination.title;
      const item = rows[byId(page.item.id)] ?? {};
      page.role = destination?.role;
      Object.assign(
        page,
        shell.capabilities(page.item.id, page.item.kind === 'garden'),
      );
      if (!destination || destination.role === 'library') page.section = 1;
      else
        page.section =
          destination.id === ids.apps || destination.parentId === ids.apps
            ? 2
            : 0;
      return reply({
        ...page,
        revision,
        teaser: (item.description || '').slice(0, 240),
        type: item.type,
      });
    }
    return { request, navigate, gyro, close: () => db.close() };
  } catch (e) {
    await db.close();
    throw e;
  }
}
async function serve(owner) {
  // Keep a single writer. A one-way pause may arrive before the current
  // request replies, even in the same input chunk as the migrate command.
  const lines = createInterface({ input: process.stdin });
  let transfer, failure;
  let response = Promise.resolve();
  try {
    for await (const line of lines) {
      const msg = JSON.parse(line);
      if (msg.op === 'pause') {
        if (transfer && transfer.revision === msg.revision)
          transfer.control.abort();
        continue;
      }
      await response;
      if (failure) break;
      if (msg.navigation && owner.navigate) {
        const navigation = await owner.navigate(msg.navigation).catch(() => ({
          v: 1,
          id: msg.navigation.id,
          result: { status: 'error' },
        }));
        process.stdout.write(JSON.stringify({ navigation }) + '\n');
        continue;
      }
      if (msg.op === 'gyro') {
        process.stdout.write(
          JSON.stringify(await owner.gyro(msg.value, msg.revision)) + '\n',
        );
        continue;
      }
      if (msg.op === 'migrate')
        transfer = { revision: msg.revision, control: new AbortController() };
      response = owner
        .request(msg, transfer?.control.signal)
        .then((reply) => {
          transfer = undefined;
          process.stdout.write(JSON.stringify(reply) + '\n');
        })
        .catch((error) => {
          failure = error;
          lines.close();
        });
    }
  } finally {
    await response;
    await owner.close();
  }
  if (failure) throw failure;
}
module.exports = { openFiles, serve };
if (require.main === module) {
  console.log = console.info = console.debug = console.error;
  (async () => {
    const owner = await openFiles(
      process.argv[2],
      process.argv[3],
      (done, total) =>
        process.stdout.write(JSON.stringify({ done, total }) + '\n'),
      () => process.argv[4],
    );
    await serve(owner);
  })().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
