const { randomBytes, createHash } = require('node:crypto');
const { extname } = require('node:path');
const { applications, candidate, mediaType } = require('./media-types.cjs');
const { originals } = require('./library-search.cjs');
const { listen } = require('./library-dav.cjs');
const captions = require('./library-subtitles.cjs');

function check(ok) {
  if (!ok) throw Error('Unavailable library.');
}
function label(title, tag) {
  const ext = extname(title);
  const clean = title
    .slice(0, -ext.length)
    .normalize('NFC')
    .replace(/[\\/:<>"|?*\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[ .]+|[ .]+$/g, '');
  let base = '';
  for (const c of clean) {
    if (Buffer.byteLength(base + c) > 176) break;
    base += c;
  }
  return (base || 'Media') + ' [' + tag + ']' + ext.toLowerCase();
}

// One explicitly authorized subtree per application. Mount state belongs to
// this installation. Only the native owner may change or retrieve its URL.
async function mediaLibrary({
  app,
  db,
  profile,
  directory,
  settings,
  projection,
  store,
  shell,
  revision,
  run,
}) {
  const types = applications.get(app);
  const key = 'files:library:' + app + ':1';
  // Identifiers come only from the compiled registry, never a client.
  check(types && /^[a-z]+$/.test(app));
  const table = 'temp.library_' + app;
  const groups = Object.keys(types);
  const canMount =
    process.platform === 'darwin' &&
    ['jellyfin', 'kiwix', 'retroarch'].includes(app);
  let grant, listener, rendered, building, mount, mounting, review;
  async function connect() {
    if (mounting) return mounting;
    const active = listener;
    const attempt = async () => {
      if (mount && (await mount.active().catch(() => false))) return;
      mount = undefined;
      const next = await require('./library-mount.cjs').mountLibrary(
        directory,
        active.url,
        app,
      );
      if (listener === active) mount = next;
      else await next.stop();
    };
    mounting = attempt();
    try {
      await mounting;
    } finally {
      mounting = undefined;
    }
  }
  const permitted = (folders) =>
    !folders.includes('Subtitles') ||
    (app === 'jellyfin' && folders.includes('Videos'));
  function start(g) {
    // Subtitles are a permission, never a mount point.
    return listen(
      { ...g, folders: g.folders.filter((f) => f !== 'Subtitles') },
      () => view(g),
    );
  }
  function valid(g) {
    return (
      g?.profile === profile &&
      typeof g.root === 'string' &&
      g.root.length === 36 &&
      Array.isArray(g.folders) &&
      g.folders.length > 0 &&
      g.folders.every((f) => groups.includes(f)) &&
      permitted(g.folders) &&
      /^[a-f0-9]{64}$/.test(g.token) &&
      Number.isInteger(g.port) &&
      g.port >= 1024 &&
      g.port <= 65535 &&
      Number.isSafeInteger(g.created)
    );
  }
  async function folder(id) {
    const atlas = await projection();
    if (
      !shell.capabilities(id, true).canCreate ||
      !(await atlas.visibleOriginal(id))
    )
      return;
    return (
      await db.get(
        "SELECT title FROM cruxes WHERE id=? AND deleted IS NULL AND kind='garden'",
        [id],
      )
    )?.title;
  }
  async function original(id) {
    const expected = await db.fileContentHead(id);
    const { entry } = await db.lookupFileContent(
      { cruxId: id, path: 'original', expected },
      store.preview,
    );
    check(entry);
    return entry;
  }
  // Pair after every video has been indexed, including when the sidecar
  // was imported first or the matching video falls on another page.
  async function* pairTracks(g, schedule, target, queue) {
    let after = 0;
    for (;;) {
      const count = await schedule(async () => {
        const rows = await db.all(
          'SELECT seq,id,title,parent FROM ' +
            queue +
            ' WHERE seq>? ORDER BY seq LIMIT 16',
          [after],
        );
        for (const row of rows) {
          after = row.seq;
          const options = captions.matches(row.title);
          const videos = await db.all(
            'SELECT id,stem,name FROM ' +
              target +
              " WHERE parent=? AND stem IN (SELECT value FROM json_each(?)) AND folder='Videos' AND video IS NULL LIMIT 2",
            [row.parent, options.map((o) => o.stem)],
          );
          if (videos.length !== 1) continue;
          const [video] = videos;
          const { suffix, mime } = options.find((o) => o.stem === video.stem);
          const entry = await original(row.id).catch(() => null);
          if (!(await captions.verified(entry, mime, store).catch(() => false)))
            continue;
          const name =
            video.name.slice(0, -extname(video.name).length) + suffix;
          const tag = createHash('sha256')
            .update(row.id + entry.fingerprint)
            .digest('hex')
            .slice(0, 16);
          // Two identically named tracks are ambiguous. Hide both.
          await db.run(
            'INSERT INTO ' +
              target +
              " (folder,name,id,mime,size,time,tag,video,parent) VALUES ('Videos',?,?,?,?,?,?,?,?)" +
              ' ON CONFLICT(folder,name) DO UPDATE SET id=NULL',
            [
              name,
              row.id,
              mime,
              entry.size,
              g.created,
              tag,
              video.id,
              row.parent,
            ],
          );
        }
        return rows.length;
      });
      if (count < 16) break;
      yield;
    }
    await schedule(() => db.run('DROP TABLE ' + queue));
  }

  // A preview is a dry run of the same projection. It has no listener,
  // mount, or persisted grant and never changes the live player's index.
  async function* scan(g, schedule, summary) {
    const target = summary ? table + '_preview' : table;
    const queue = summary
      ? 'temp.library_preview_captions'
      : 'temp.library_caption_candidates';
    const tracks = g.folders.includes('Subtitles');
    await schedule(async () => {
      check(await folder(g.root));
      if (summary && !tracks) return;
      await db.run('DROP TABLE IF EXISTS ' + target);
      await db.run(
        'CREATE TABLE ' +
          target +
          '(folder TEXT,name TEXT,id TEXT,mime TEXT,size INTEGER,time INTEGER,tag TEXT,parent TEXT,stem TEXT,video TEXT,PRIMARY KEY(folder,name)) WITHOUT ROWID',
      );
      if (tracks) {
        await db.run(
          'CREATE INDEX ' +
            target +
            '_pairs ON ' +
            target.slice(5) +
            '(parent,stem)',
        );
        await db.run('DROP TABLE IF EXISTS ' + queue);
        await db.run(
          'CREATE TABLE ' +
            queue +
            '(seq INTEGER PRIMARY KEY,id TEXT,title TEXT,parent TEXT)',
        );
      }
    });
    let after = 0;
    while (true) {
      const count = await schedule(async () => {
        const atlas = await projection();
        const batch = await db.all(
          'SELECT seq,id,title,parent FROM atlas_nodes WHERE ' +
            originals +
            ' AND seq>? ORDER BY seq LIMIT 128',
          [after],
        );
        if (!batch.length) return 0;
        after = batch.at(-1).seq;
        const candidates = new Map();
        for (const row of batch) {
          const mime = candidate(row.title);
          const group =
            tracks && /[.](srt|vtt)$/i.test(row.title)
              ? 'Subtitles'
              : g.folders.find((f) => types[f].includes(mime));
          if (
            (summary || group) &&
            shell.capabilities(row.id, false).modifiable
          )
            candidates.set(row.id, { ...row, mime, group });
        }
        if (!candidates.size) return batch.length;
        const allowed = await atlas.membersWithin(
          [...candidates.keys()],
          g.root,
        );
        const members = [];
        for (const { member } of allowed) {
          const row = candidates.get(member);
          if (row.group) {
            members.push(member);
            if (summary) summary.candidates++;
          } else if (summary) {
            summary.other++;
            const ext = extname(row.title).slice(1).toUpperCase();
            if (summary.excluded.size < 4 && /^[A-Z0-9]{1,8}$/.test(ext))
              summary.excluded.add(ext);
          }
        }
        if (!members.length) return batch.length;
        const sources = await db.all(
          "SELECT id,json_extract(meta,'$.files') AS info,updated FROM cruxes WHERE id IN (SELECT value FROM json_each(?)) AND deleted IS NULL",
          [members],
        );
        const items = [],
          queued = [];
        for (const source of sources) {
          const row = candidates.get(source.id);
          const { mime, group } = row;
          const meta = JSON.parse(source.info || '{}');
          if (
            meta.file !== 'original' ||
            !Number.isSafeInteger(meta.size) ||
            meta.size < 12
          )
            continue;
          if (group === 'Subtitles') {
            if (meta.size <= captions.limit)
              queued.push([row.seq, row.id, row.title, row.parent]);
            continue;
          }
          // Older Cruxes have no recorded type. Inspect their actual bytes.
          if (meta.mimeType === undefined) {
            const entry = await original(row.id);
            if (
              !(await mediaType(
                row.title,
                entry.size,
                null,
                store,
                entry.fingerprint,
              ))
            )
              continue;
          } else if (meta.mimeType !== mime) continue;
          if (summary) {
            summary.counts[group]++;
            if (!tracks || group !== 'Videos') continue;
          }
          const tag = createHash('sha256')
            .update(row.id)
            .digest('hex')
            .slice(0, 16);
          items.push([
            group,
            label(row.title, tag),
            row.id,
            mime,
            meta.size,
            Date.parse(source.updated) || g.created,
            tag,
            tracks && group === 'Videos' ? row.parent : null,
            tracks && group === 'Videos' ? captions.stem(row.title) : null,
            null,
          ]);
        }
        if (queued.length)
          await db.run(
            'INSERT INTO ' +
              queue +
              ' SELECT value->>0,value->>1,value->>2,value->>3 FROM json_each(?)',
            [queued],
          );
        if (items.length)
          await db.run(
            'INSERT INTO ' +
              target +
              ' SELECT value->>0,value->>1,value->>2,value->>3,value->>4,value->>5,value->>6,value->>7,value->>8,value->>9 FROM json_each(?)',
            [items],
          );
        return batch.length;
      });
      if (count < 128) break;
      yield;
    }
    if (tracks) {
      yield* pairTracks(g, schedule, target, queue);
      if (summary) {
        summary.counts.Subtitles = (
          await db.get(
            'SELECT count(*) AS total FROM ' +
              target +
              ' WHERE video IS NOT NULL AND id IS NOT NULL',
          )
        ).total;
        await db.run('DROP TABLE ' + target);
      }
    }
  }

  // Build only a name index, never a second media tree. Yield the single
  // owner queue between pages and abandon the index if a writer commits.
  async function index(g, version, schedule) {
    if (rendered === version) return;
    if (building?.version === version && building.grant === g)
      return building.promise;
    async function build() {
      for await (const _ of scan(g, schedule)) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      rendered = version;
    }
    const work = (building = { grant: g, version, promise: build() });
    try {
      await work.promise;
    } finally {
      if (building === work) building = undefined;
    }
  }

  function selection(value) {
    check(Array.isArray(value.folders));
    const folders = groups.filter((f) => value.folders.includes(f));
    check(
      folders.length &&
        folders.length === value.folders.length &&
        permitted(folders),
    );
    return folders;
  }

  async function forgetPreview() {
    if (!review) return;
    review = undefined;
    if (app === 'jellyfin') {
      await db.run('DROP TABLE IF EXISTS temp.library_preview_captions');
      await db.run('DROP TABLE IF EXISTS ' + table + '_preview');
    }
  }

  // The native owner is already on the storage queue. Return between bounded
  // slices so big libraries don't block navigation or a simultaneous stream.
  // Only opaque cursors are accepted. A revision or grant change invalidates one.
  async function preview(id, value) {
    const version = revision();
    check(version);
    if (value.cursor === undefined) {
      await forgetPreview();
      const g = grant || {
        root: id,
        folders: selection(value),
        created: Date.now(),
      };
      check(await folder(g.root));
      const summary = {
        counts: Object.fromEntries(g.folders.map((f) => [f, 0])),
        excluded: new Set(),
        candidates: 0,
        other: 0,
      };
      review = {
        id,
        grant,
        version,
        summary,
        cursor: randomBytes(16).toString('hex'),
        steps: scan(g, (task) => task(), summary),
      };
    } else {
      check(
        review &&
          value.cursor === review.cursor &&
          review.id === id &&
          review.grant === grant &&
          review.version === version,
      );
    }
    const { summary, steps, cursor } = review;
    const end = performance.now() + 20;
    try {
      for (let i = 0; i < 8; i++) {
        if ((await steps.next()).done) {
          review = undefined;
          const total = Object.values(summary.counts).reduce(
            (a, b) => a + b,
            0,
          );
          return {
            counts: summary.counts,
            total,
            skipped: summary.candidates - total,
            other: summary.other,
            excluded: [...summary.excluded],
          };
        }
        if (performance.now() >= end) break;
      }
      return { cursor };
    } catch (error) {
      await forgetPreview();
      throw error;
    }
  }

  function view(g) {
    const version = revision();
    const current = () =>
      check(grant === g && version && revision() === version);
    current();
    const schedule = (task) =>
      run(async () => {
        current();
        const result = await task();
        current();
        return result;
      });
    return {
      async *pages(group) {
        await index(g, version, schedule);
        let after = '';
        for (;;) {
          const page = await schedule(() =>
            db.all(
              'SELECT name,mime,size,time,tag FROM ' +
                table +
                ' WHERE folder=? AND id IS NOT NULL AND name>? ORDER BY name LIMIT 128',
              [group, after],
            ),
          );
          if (!page.length) return;
          after = page.at(-1).name;
          yield page;
        }
      },
      async find(group, name) {
        await index(g, version, schedule);
        return schedule(async () => {
          const row = await db.get(
            'SELECT * FROM ' + table + ' WHERE folder=? AND name=?',
            [group, name],
          );
          if (!row?.id) return;
          const atlas = await projection();
          if (
            !(await folder(g.root)) ||
            !(await atlas.visibleWithin(row.id, g.root))
          )
            return;
          const entry = await original(row.id);
          if (row.video) {
            if (
              !g.folders.includes('Subtitles') ||
              entry.size !== row.size ||
              !(await atlas.visibleWithin(row.video, g.root))
            )
              return;
            const data = await captions.verified(entry, row.mime, store);
            if (data) return { ...row, entry, data };
            return;
          }
          if (
            entry.size !== row.size ||
            (await mediaType(
              name,
              entry.size,
              null,
              store,
              entry.fingerprint,
            )) !== row.mime
          )
            return;
          return { ...row, entry };
        });
      },
      async *stream(item, start, end) {
        if (item.video) {
          current();
          yield item.data.subarray(start, end + 1);
          return;
        }
        let seen = version;
        for await (const bytes of store.mediaRange(item.entry, start, end)) {
          check(grant === g);
          if (seen !== revision()) {
            // A note save or a new import should not interrupt playback.
            // Check the live permission again before sending more bytes.
            seen = await run(async () => {
              check(grant === g && revision() && (await folder(g.root)));
              const atlas = await projection();
              check(await atlas.visibleWithin(item.id, g.root));
              const live = await original(item.id);
              check(live.fingerprint === item.entry.fingerprint);
              return revision();
            });
            check(grant === g && seen === revision());
          }
          yield bytes;
        }
      },
    };
  }
  try {
    const saved = JSON.parse(settings[key] || 'null');
    if (valid(saved)) {
      grant = saved;
      listener = await start(saved);
      if (saved.mount && canMount) void connect().catch(() => {});
    }
  } catch {
    // A busy port must not prevent Home from opening. Keep revocation available.
  }
  async function stop(drain = true) {
    review = grant = rendered = undefined;
    const previous = listener;
    listener = undefined;
    const mounted = mount;
    mount = undefined;
    const requests = previous?.stop();
    // A revoke runs on the storage queue. A reader may be waiting for
    // that very queue, so only drain requests during service shutdown.
    await Promise.allSettled([
      drain ? requests : undefined,
      mounting,
      mounted?.stop(),
    ]);
  }
  return {
    stop,
    async manage(id, value) {
      check(value?.app === app);
      if (value.action === 'preview')
        return { preview: await preview(id, value) };
      await forgetPreview();
      if (value.action === 'cancelPreview') return { cancelled: true };
      if (value.action === 'revoke') {
        await db.removeSetting(key);
        await stop(false);
        if (app === 'jellyfin')
          await db.run('DROP TABLE IF EXISTS temp.library_caption_candidates');
        await db.run('DROP TABLE IF EXISTS ' + table);
      } else if (value.action === 'share') {
        const folders = selection(value);
        check(
          !grant &&
            value.consent === 'current-and-future' &&
            (await folder(id)),
        );
        const g = {
          profile,
          root: id,
          folders,
          created: Date.now(),
          token: randomBytes(32).toString('hex'),
        };
        const next = await start(g);
        g.port = next.port;
        try {
          await db.putSetting(key, JSON.stringify(g));
        } catch (error) {
          void next.stop();
          throw error;
        }
        listener = next;
        grant = g;
      } else if (value.action === 'mount') {
        check(canMount && listener && grant && (await folder(grant.root)));
        try {
          await connect();
          grant.mount = true;
          await db.putSetting(key, JSON.stringify(grant));
        } catch {
          return {
            available: groups,
            folders: grant.folders,
            title: await folder(grant.root),
            url: listener.url,
            canMount,
            mountFailed: true,
          };
        }
      } else check(value.action === 'status');
      if (!grant) return { available: groups };
      const title = await folder(grant.root);
      const mounted = mount && (await mount.active().catch(() => false));
      return {
        available: groups,
        folders: grant.folders,
        title,
        canMount,
        here: id === grant.root,
        path: mounted && title ? mount.path : undefined,
        url: title ? listener?.url : undefined,
      };
    },
  };
}
module.exports = { mediaLibrary };
