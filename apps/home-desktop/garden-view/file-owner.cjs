// Trusted command layer. LocalGraphRuntime owns all graph writes. Do not expose
// its full surface to HTTP. File URLs come from the native pickers.
const fs = require('node:fs');
const { Worker } = require('node:worker_threads');
const path = require('node:path');
const { atlasPath, parseAtlasAddress } = require('./atlas-address.cjs');
const { fileURLToPath, pathToFileURL } = require('node:url');
const { randomUUID, createHash } = require('node:crypto');
const { createInterface } = require('node:readline');
const { installHome, mapHome, collectionFor } = require('./home-graph.cjs');
const { advanced, contentSearch } = require('./library-search.cjs');
const { editContext } = require('./edit-context.cjs');
const { appShelf, builderProjects, projectKind, fromConnect } = require('./builder-projects.cjs');
const { filesPage, shelfSize } = require('./files-page.cjs');
const { atlasCollections } = require('./atlas-collections.cjs');
const { textName, excerpt } = require('./atlas-text.cjs');
const {
  imagePreview,
  imageName,
  imageHeader,
  maxPreviewBytes,
} = require('./atlas-image.cjs');
const { officeKind } = require('./office-preview.cjs');
const {
  mediaKind,
  stageOriginal,
  mediaResume,
} = require('./media-original.cjs');
const { atlasPages } = require('./atlas-pages.cjs');
const { indexMap } = require('./map-window.cjs');
const sample = require('./sample.json');
const migration = require('./migrate.cjs');

const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

function textOrImagePreview(detail) {
  const format = imageName(detail.title);
  if (
    format &&
    detail.image?.startsWith('data:image/' + format + ';base64,')
  )
    return {
      image: detail.image,
      pixelWidth: detail.pixelWidth,
      pixelHeight: detail.pixelHeight,
    };
  if (textName(detail.title) && typeof detail.text === 'string')
    return { text: detail.text, truncated: !!detail.truncated };
  return {};
}

// Feed a bounded document to a disposable parser, never to the browser,
// a paired device or a model. Only owner requests can invoke the worker.
async function readOffice(title, bytes) {
  const worker = new Worker(path.join(__dirname, 'office-worker.cjs'), {
    workerData: { title, bytes },
    resourceLimits: {
      maxOldGenerationSizeMb: 96,
      maxYoungGenerationSizeMb: 12,
    },
  });
  try {
    return await new Promise((resolve) => {
      const timer = setTimeout(() => finish(null), 8000);
      function finish(value) {
        clearTimeout(timer);
        resolve(
          typeof value === 'string' && value.length <= 60000 ? value : null,
        );
      }
      worker.once('message', finish);
      worker.once('error', () => finish(null));
      worker.once('exit', () => finish(null));
    });
  } finally {
    await worker.terminate();
  }
}

function requireOk(
  value,
  reason = 'That item changed. Refresh and try again.',
) {
  if (!value) throw new Error(reason);
}
// Link verified bytes into an unused name. Never replace a user file or
// publish inside Home storage, even through a symlinked parent directory.
async function saveCopy(dir, value, bytes) {
  const target = fileURLToPath(value);
  const dest = path.join(
    fs.realpathSync(path.dirname(target)),
    path.basename(target),
  );
  requireOk(
    !migration.inside(fs.realpathSync(dir), dest),
    'Choose a location outside Home storage.',
  );
  const tmp = path.join(path.dirname(dest), '.crux-' + randomUUID());
  try {
    if (typeof bytes === 'function') await bytes(tmp);
    else {
      fs.writeFileSync(tmp, bytes, {
        flag: 'wx',
        mode: 0o600,
        flush: true,
      });
      requireOk(
        hash(fs.readFileSync(tmp)) === hash(bytes),
        'Copy verification failed.',
      );
    }
    fs.linkSync(tmp, dest);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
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
function put(path, bytes, file) {
  return {
    put: {
      id: randomUUID(),
      path,
      fingerprint: file?.sha256 ?? hash(bytes),
      size: file?.size ?? bytes.length,
      mimeType: 'application/octet-stream',
      encoding: 'binary',
      mode: 0o644,
      attributes: {},
    },
    bytes,
  };
}
const { blobStore, mark, syncDirectory } = require('./object-store.cjs');
const {
  finishLink,
  firstMarker,
  firstGraph,
  checkEmpty,
} = require('./first-start.cjs');
// A private process restart must reopen the same installation and author.
// This comparison is independent of the browser grant and device permissions.
function profileKey(settings, plan) {
  const { home, library, apps } = plan.ids;
  const ids = [
    settings['cruxgarden:local:authorId'],
    settings['cruxgarden:local:homeId'],
    home,
    library,
    apps,
    plan.filesRoot,
  ];
  requireOk(ids.every((id) => typeof id === 'string' && id.length > 0));
  return hash(JSON.stringify(ids));
}

async function openFiles(
  runtime,
  dir,
  progress = () => {},
  gyroLimit = () => 'off',
  demo = true,
  service,
  providedDropbox,
  connection,
  providedDrive,
  driveConnection,
  building,
  expectedProfile,
  folderLimits,
  oneDriveConnection,
) {
  const currentDrive = () =>
    driveConnection ? driveConnection.client : providedDrive;
  const currentDropbox = () =>
    connection ? connection.client : providedDropbox;
  const connections = {
    drive: driveConnection,
    dropbox: connection,
    onedrive: oneDriveConnection,
  };
  function cloudClient(provider) {
    if (provider === 'drive') return currentDrive();
    if (provider === 'onedrive') return oneDriveConnection?.client;
    if (provider === 'dropbox') return currentDropbox();
  }
  // Bound a review or recursive copy, independently of existing entries.
  // The migration budget also checks remaining physical storage.
  const capacity = 250_000;
  const maximum = capacity.toLocaleString('en-US');
  const { LocalGraphRuntime, FileManifest } = require(runtime);
  const filename = path.join(dir, 'files.db'),
    marker = path.join(dir, 'files.version');
  // A partial restore or a redirected database must never become a new
  // library. Check before SQLite opens a journal or creates a missing file.
  const incomplete =
    'The Home profile is incomplete. Restore the complete profile.';
  const stat = (file) => fs.lstatSync(file, { throwIfNoEntry: false });
  const regular = (file) => {
    const info = stat(file);
    if (!info) return false;
    requireOk(info.isFile() && info.nlink === 1, incomplete);
    return true;
  };
  requireOk(stat(dir)?.isDirectory(), incomplete);
  if (expectedProfile === undefined) finishLink(marker);
  const hasMarker = regular(marker);
  if (!hasMarker) {
    requireOk(expectedProfile === undefined);
    checkEmpty(dir, false);
    firstMarker(marker, 'creating');
  }
  const state = fs.readFileSync(marker, 'utf8');
  if (state === 'creating') {
    requireOk(expectedProfile === undefined, incomplete);
    finishLink(filename);
  }
  const hasGraph = regular(filename);
  if (expectedProfile !== undefined) requireOk(!demo && hasGraph);
  requireOk(
    state === 'creating' || (['1', '2'].includes(state) && hasGraph),
    'The database is missing or incompatible.',
  );
  const pack = path.join(dir, 'objects.db');
  const hasPack = regular(pack);
  const objects = stat(path.join(dir, 'objects'));
  if (objects || state === '2') requireOk(objects?.isDirectory(), incomplete);
  if (state === '2') requireOk(hasPack, incomplete);
  if (!hasGraph) requireOk(!hasPack && !objects, incomplete);
  for (const [file, exists] of [
    [filename, hasGraph],
    [pack, hasPack],
  ]) {
    for (const suffix of ['-wal', '-shm', '-journal']) {
      if (regular(file + suffix)) requireOk(exists, incomplete);
    }
  }
  if (!hasGraph) {
    checkEmpty(dir, true);
    if (hasMarker) syncDirectory(dir);
    await firstGraph(LocalGraphRuntime, filename);
  }
  let store;
  const db = await LocalGraphRuntime.open(filename);
  try {
    // Check before creating a local Garden, opening the blob store,
    // resuming a transfer or starting any web or paired device listeners.
    if (expectedProfile !== undefined) {
      const saved = Object.fromEntries(
        (await db.listSettings()).map((x) => [x.key, x.value]),
      );
      requireOk(
        profileKey(saved, JSON.parse(saved['home:destinations:1'])) ===
          expectedProfile,
      );
    }
    store = blobStore(runtime, dir, state);
    const homeId = (await db.enterLocalGarden()).id;
    const settings = Object.fromEntries(
      (await db.listSettings()).map((x) => [x.key, x.value]),
    );
    const scope = {
      authorId: settings['cruxgarden:local:authorId'],
      homeId: settings['cruxgarden:local:homeId'],
    };
    const { cloudCheck } = require('./cloud-check.cjs');
    const checks = {
      drive: cloudCheck(
        currentDrive,
        migration.reader({ provider: 'drive' }).changed,
      ),
      dropbox: cloudCheck(
        currentDropbox,
        migration.reader({ provider: 'dropbox' }).changed,
      ),
    };
    const checkFor = (cloud) => checks[cloud.provider ?? 'dropbox'];
    const reviews = require('./source-reviews.cjs').sourceReviews(
      db,
      scope,
      settings,
    );
    const seedKey = 'files:seed:1';
    const seed = settings[seedKey] && JSON.parse(settings[seedKey]);
    const shell = demo
      ? null
      : await installHome(db, scope, homeId, settings, seed?.[0]);
    const profile = shell ? profileKey(settings, shell) : undefined;
    requireOk(expectedProfile === undefined || expectedProfile === profile);
    const root = shell?.filesRoot ?? homeId;
    const watch = migration.folderWatch(
      db,
      { ...scope, profile, destination: root },
      settings,
    );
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
      mark(dir);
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
          error: 'Gyro is off in Library. You can still use Library directly.',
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
          error: 'Gyro can only search. Review Gyro in Library under Options.',
        };
      const garden = kind === 'create garden',
        token = randomUUID();
      proposal = { token, garden, revision };
      return { action: 'draft', token, garden, title };
    }
    let prefs = JSON.parse(settings['files:layout'] || '{}');
    const calendar = require('./agenda-content.cjs').agendaContent(db, scope);
    const location = shell ? await require('./home-places.cjs').homePlaces(db, scope, shell) : () => undefined;
    const tagGraph = await require('./tag-graph.cjs').tagGraph(db, scope, homeId);
    const collections = atlasCollections(db, scope, homeId);

    const playback = profile && mediaResume(db, profile, settings);

    const undo = [],
      redo = [];
    let pending = settings[migration.key]
      ? JSON.parse(settings[migration.key])
      : null;
    await migration.discardDraft(
      db,
      dir,
      settings[migration.draftKey],
      pending,
    );
    await migration.recoverCloud(db, scope, dir, pending);
    let staged = null;
    // A review ID can outlive the session. Keep authorization off the
    // checkpoint and bind it to the client, account and exact review.
    const cloudReviews = new WeakMap();
    const reviewClient = (job) => cloudClient(job.cloud.provider ?? 'dropbox');
    function reviewStatus(job, client = reviewClient(job)) {
      if (!client || client.closed) return false;
      const pin = cloudReviews.get(client);
      if (pin?.job === job.job && pin.identity === client.identity)
        return pin.verified;
      // A new session needs one source check before revealing details.
      return undefined;
    }
    async function confirmSource(job, client) {
      if (!client || client.closed) return false;
      // Record a failed attempt too. A normal Files refresh must not keep
      // polling a mismatched account or a replacement folder.
      const pin = { job: job.job, identity: client.identity, verified: false };
      cloudReviews.set(client, pin);
      try {
        if (
          (await migration.reader(job.cloud).account(client)) !==
            job.cloud.source ||
          client !== reviewClient(job) ||
          client.identity !== pin.identity ||
          cloudReviews.get(client) !== pin ||
          client.closed ||
          job !== (pending ?? staged)
        )
          return false;
        pin.verified = true;
        return true;
      } catch {
        return false;
      }
    }
    async function canReadIssue(job) {
      const client = reviewClient(job);
      // OneDrive scopes the review to a replaceable folder. The Drive and
      // Dropbox transports pin their entire namespace for the session.
      if (job.cloud.provider !== 'onedrive') {
        const status = reviewStatus(job, client);
        if (status !== undefined) return status;
      }
      return confirmSource(job, client);
    }
    // A pending automatic batch requires deliberate Resume or Stop on return.
    // The checkpoint preserves IDs, never permission for the next batch.
    if (pending?.automatic && watch.summary()?.automatic)
      await watch.configure(false);
    let rows = [],
      revision;
    let indexed, memoryMap, rowIds, listFiles;
    // Avoid building the editor's full mutable model just to launch Home or
    // navigate Atlas. Check the threshold without reading file metadata.
    const graphLimit = 10000;
    async function largeCollection() {
      if (!shell) return false;
      return !!(await db.get(
        "SELECT 1 FROM cruxes WHERE author_id=? AND home_id=? AND kind IN ('garden','page') LIMIT 1 OFFSET ?",
        [scope.authorId, scope.homeId, graphLimit + shell.builtins.size - 1],
      ));
    }
    let paged = await largeCollection();
    // Freeze the existing library until the writer reaches a pause, failure or
    // completion. Note saves can change content, never placement or membership.
    let visibleUntil;
    const contentIndex = contentSearch(db, new FileManifest(store));
    // Only independent, read-only shell destinations may overtake a cold
    // projection. Keep these reads on the owner while its worker builds.
    // Never admit arbitrary IDs, edits, partial Atlas pages or import reads.
    let buildReads;
    function openDuringBuild(packet) {
      if (
        !buildReads ||
        visibleUntil !== undefined ||
        packet.op !== 'open' ||
        packet.cruxId !== undefined ||
        ![shell.ids.home, shell.ids.apps, shell.ids.library].includes(
          packet.gardenId ?? shell.ids.home,
        )
      )
        return;
      const { id, v, gardenId, after } = packet;
      const reads = buildReads;
      if (reads.size >= 16)
        return Promise.resolve({ v: 1, id, result: { status: 'unavailable' } });
      reads.size++;
      const reply = reads.tail.then(() =>
        route({ op: 'open', id, v, gardenId, after }),
      );
      const done = () => {
        reads.size--;
      };
      reads.tail = reply.then(done, done);
      return reply;
    }
    async function rebuild() {
      const { ids, builtins, filesRoot } = shell;
      // A worker cannot retire the owner's temporary trigger. A failure
      // after dropping atlas_nodes must leave ordinary Crux edits usable.
      await db.run('DROP TRIGGER IF EXISTS temp.atlas_refresh_date');
      // The owner's service queue stays occupied. Only read-only shell
      // requests above can run while this connection builds derived tables.
      const worker = new Worker(path.join(runtime, 'atlas-worker.cjs'), {
        workerData: { filename, scope, shell: { ids, builtins, filesRoot } },
      });
      buildReads = { size: 0, tail: Promise.resolve() };
      try {
        await new Promise((resolve, reject) => {
          let complete = false,
            failure;
          worker.once('message', (message) => {
            complete = message === 'complete';
          });
          worker.once('error', (error) => {
            failure = error;
          });
          worker.once('exit', (code) => {
            if (failure || code || !complete)
              reject(failure ?? Error('Atlas preparation interrupted'));
            else resolve();
          });
        });
      } finally {
        const { tail } = buildReads;
        buildReads = undefined;
        await tail;
      }
    }
    const loadAtlas = (reuseOnly = false) =>
      atlasPages(db, scope, shell, contentIndex, paged, !!service, reuseOnly);
    async function projection() {
      if (indexed) {
        // During a transfer only the pre-transfer membership is visible.
        // Apply any deferred note links before serving the next Atlas read.
        await indexed.refreshLinks();
        return indexed;
      }

      try {
        if (paged) building?.(true);
        if (paged && service && building && visibleUntil === undefined) {
          await rebuild();
          // Revalidate the seal, scope and invalidation triggers on the
          // original connection before opening any indexed page.
          indexed = await loadAtlas(true);
          requireOk(indexed, 'Atlas preparation was invalidated');
        } else indexed = await loadAtlas();
        return indexed;
      } finally {
        if (paged) building?.(false);
      }
    }
    const canFind = () =>
      access() !== 'off' && !pending && !staged && visibleUntil === undefined;
    const notes = new Map();
    const grafts = shell && require('./note-grafts.cjs').noteGrafts(db, scope, projection, settings);
    function dropModel() {
      rowIds = undefined;
      rows = [];
      notes.clear();
    }
    async function refresh(initial = false, subset = null) {
      // Read-only projection of this installation. Keep deleted records and
      // incoming placement to restore subtrees without recreating identities.
      let raw =
        subset?.raw ??
        (await db.all(
          'SELECT id,title,description,meta,kind,deleted FROM cruxes WHERE author_id=? AND home_id=? AND kind IN (?,?) AND rowid<=? ORDER BY rowid',
          [
            scope.authorId,
            scope.homeId,
            'garden',
            'page',
            visibleUntil ?? Number.MAX_SAFE_INTEGER,
          ],
        ));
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
      const edges =
        subset?.edges ??
        (await db.all(
          "SELECT source_id,target_id FROM dimensions WHERE type='garden' AND kind='membership' AND home_id=? AND deleted IS NULL",
          [scope.homeId],
        ));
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
        const meta = JSON.parse(r.meta || '{}'),
          info = meta?.files || {};
        const p = prefs[r.id] || {};
        return {
          id: r.id,
          ...shell?.capabilities(r.id, r.kind === 'garden'),
          title: r.title,
          ...(Array.isArray(meta?.tags) ? { tags: meta.tags } : {}),
          description: r.description || '',
          garden: r.kind === 'garden',
          ...(meta?.gogBackup?.version === 1 && meta.gogBackup.id === r.id
            ? { gogBackup: true }
            : {}),
          parent: i ? parents.get(r.id) : -1,
          trashed: !!r.deleted,
          type: info.type,
          art: info.art,
          file: info.file,
          ...(info.builder ? { builder: info.builder } : {}),
          ...(info.fromConnect && { fromConnect: true }),
          ...(info.mimeType ? { mimeType: info.mimeType } : {}),
          collection:
            info.file === 'original' ? collectionFor(r.title) : undefined,
          size: info.size,
          useIds: subset ? info.uses : undefined,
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
      if (!initial) {
        indexed = memoryMap = listFiles = undefined;
        revision = randomUUID();
      }
      if (!subset) paged = !!shell && rows.length > graphLimit;
      rowIds = indices;
    }
    revision = randomUUID();
    if (!paged) await refresh(true);
    else indexed = await loadAtlas(true);
    function hidden(i) {
      for (; i > 0; i = rows[i].parent) if (rows[i].trashed) return true;
      return false;
    }
    function pausedLocal() {
      return (
        pending &&
        !pending.cloud &&
        !pending.uploaded &&
        visibleUntil === undefined &&
        (pending.verified ?? 0) < pending.count
      );
    }
    function remainingReview() {
      if (pausedLocal() && (pending.entries || pending.fileEnds))
        return pending.job;
    }
    function connectionState() {
      const drive = currentDrive();
      const dropbox = currentDropbox();
      const oneDrive = oneDriveConnection?.client;
      const driveConnected = !!drive && !drive.closed;
      const dropboxConnected = !!dropbox && !dropbox.closed;
      return {
        sourceReviews: reviews.summary({
          folder: watch.identity(),
          drive: driveConnected ? drive.identity : undefined,
          onedrive: oneDrive?.identity,
          dropbox: dropboxConnected ? dropbox.identity : undefined,
        }),
        ...(oneDriveConnection
          ? {
              oneDriveConnected: !!oneDrive,
              oneDriveState: oneDriveConnection.state,
            }
          : {}),
        dropboxConnected,
        driveConnected,
        driveState: driveConnection?.state,
        dropboxState: connection?.state,
      };
    }
    // A Files revision survives sign-out. Keep the exact verification
    // private, across asynchronous shelf reads and the import's read queue.
    const reviewPins = new WeakMap();
    function deliver(reply) {
      const snapshot = reply?.migration;
      if (!snapshot?.cloud?.review) return reply;
      const job = pending ?? staged;
      const client = job?.cloud && reviewClient(job);
      if (
        client &&
        reviewStatus(job, client) &&
        cloudReviews.get(client) === reviewPins.get(snapshot)
      )
        return reply;
      const cloud = { ...snapshot.cloud };
      delete cloud.review;
      delete cloud.issue;
      return {
        ...reply,
        ...connectionState(),
        migration: { ...snapshot, names: [], cloud },
      };
    }
    function answer(focus, error, native = false) {
      const job = pending || staged;
      const client = job?.cloud && native && reviewClient(job);
      const showReview = !job?.cloud || (client && reviewStatus(job, client));
      const reply = {
        rows,
        revision,
        focus,
        error,
        gyroAccess: access(),
        gyroLimit: levels[allowedLevel()],
        canUndo: undo.length > 0,
        canRedo: redo.length > 0,
        watch: watch.summary(),
        cloudChecks: {
          drive: checks.drive.summary(),
          dropbox: checks.dropbox.summary(),
        },
        ...connectionState(),
        migration: job
          ? {
              count: job.count,
              ...(job.gog
                ? {
                    gog: {
                      review: job.job,
                      platform: job.gog.platform,
                      installer: job.gog.installer,
                    },
                  }
                : {}),
              ...(job.batches ? { batches: job.batches } : {}),
              excluded: job.excluded || 0,
              bytes: job.bytes,
              space: job.space,
              empty: job.empty || 0,
              reconciliation: job.reconciliation,
              started: !!pending,
              ...(native && pausedLocal()
                ? {
                    remainingReview: remainingReview(),
                    removableSource: ['/run/media/', '/media/', '/mnt/'].some(
                      (base) => pending.root.startsWith(base),
                    ),
                  }
                : {}),
              previous: job.previous,
              parts: job.parts,
              incoming: job.incoming,
              conflicts: job.conflicts ?? 0,
              folderReview:
                !pending && !job.cloud && job.incoming?.changed
                  ? { review: job.job, issue: issueAt(job, 0) }
                  : undefined,
              follow: job.follow,
              cloud: job.cloud
                ? {
                    provider: migration.label(job.cloud),
                    ...(job.cloud.formats?.length
                      ? { formats: job.cloud.formats }
                      : {}),
                    ...(showReview
                      ? { review: job.cloud.sizeReview ?? job.job }
                      : {}),
                    ...(job.cloud.sizeReview
                      ? {
                          oversized: job.cloud.oversized,
                          ...(showReview ? { issue: issueAt(job, 0) } : {}),
                        }
                      : {}),
                    downloading: !!pending && !job.cloud.ready,
                    more: job.cloud.more,
                    ...(!pending && job.cloud.reviewNew
                      ? { reviewNew: job.cloud.reviewNew }
                      : {}),
                    restarted: job.cloud.restarted,
                    removed: job.cloud.removed,
                    ...(job.cloud.outstandingCount
                      ? { outstanding: job.cloud.outstandingCount }
                      : {}),
                    ...(job.cloud.blocked
                      ? { blocked: job.cloud.blocked }
                      : {}),
                    ...(showReview && !pending && job.issues?.length
                      ? { issue: issueAt(job, 0) }
                      : {}),
                  }
                : undefined,
              destination: rowIds
                ? rows[byId(job.destination)]?.title
                : undefined,
              completed: job.completed,
              verified: job.verified ?? 0,
              verifiedBytes: job.verifiedBytes ?? 0,
              total: migration.total(job),
              names: !showReview
                ? []
                : (job.names ??
                  job.entries
                    .filter((e) => e.file)
                    .slice(0, 4)
                    .map((e) => e.title)),
            }
          : null,
      };
      if (client && showReview)
        reviewPins.set(reply.migration, cloudReviews.get(client));
      return reply;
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
    async function copyTree(roots, destination, guard) {
      const dest = byId(destination);
      requireOk(rows[dest]?.garden && !hidden(dest));
      const order = [],
        ids = new Map();
      const childrenByParent = new Map();
      for (const [i, r] of rows.entries()) {
        if (r.trashed) continue;
        if (!childrenByParent.has(r.parent)) childrenByParent.set(r.parent, []);
        childrenByParent.get(r.parent).push(i);
      }
      function include(i) {
        requireOk(
          i > 0 && !hidden(i) && !ids.has(i) && rows[i].modifiable !== false,
        );
        order.push(i);
        ids.set(i, randomUUID());
        if (rows[i].garden) {
          const children = childrenByParent.get(i) ?? [];
          children
            .sort((a, b) => (rows[a].order ?? a) - (rows[b].order ?? b))
            .forEach(include);
        }
      }
      roots.forEach(include);
      requireOk(
        order.length <= capacity,
        `That copy exceeds the ${maximum} item limit.`,
      );
      requireOk(
        !ids.has(dest),
        'Choose a location outside the selected Gardens.',
      );
      const topLevel = new Set(roots);
      const created = roots.map((i) => ids.get(i));
      const tagCopies = new Map();
      for (const i of order)
        if (rows[i].tags?.length)
          tagCopies.set(i, await tagGraph.plan(ids.get(i), rows[i].tags, true));
      const links = new Map();
      if (grafts) for (const i of order) {
        const row = rows[i];
        if (row.file !== 'note.txt' || row.builder || row.fromConnect) continue;
        const note = notes.get(row.id);
        const apply = await grafts.plan(ids.get(i), note.text, false);
        if (apply) links.set(i, apply);
      }
      // A single owner transaction covers identities, memberships and file
      // heads. Only immutable, unreferenced blob data can outlive a rollback.
      await db.execute(async ({ lifecycle, garden, fileContent, dimension }) => {
        guard?.();
        for (const i of order) {
          const r = rows[i],
            id = ids.get(i),
            top = topLevel.has(i);
          const info = {
            type: r.type,
            art: r.art,
            file: r.file,
            ...(r.builder ? { builder: r.builder } : {}),
            ...(r.fromConnect && { fromConnect: true }),
            ...(r.mimeType ? { mimeType: r.mimeType } : {}),
            size: r.size,
            initialLayout: r.layout,
            uses: (r.useIds ?? r.uses.map((k) => rows[k].id)).map(
              (key) => ids.get(byId(key)) ?? key,
            ),
          };
          await lifecycle.create({
            ...scope,
            id,
            slug: id,
            title: top ? r.title.slice(0, 114) + ' copy' : r.title,
            description: r.description,
            kind: r.garden ? 'garden' : 'page',
            meta: { files: info, ...(r.tags?.length ? { tags: r.tags } : {}) },
          });
          if (r.file) {
            // Use only an owner-verified entry. Share its immutable bytes,
            // giving the clone a fresh file identity and independent head.
            const expected = await fileContent.head(r.id);
            requireOk(expected, 'The original file has no content head.');
            const file = await fileContent.lookup(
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
          await links.get(i)?.(dimension);
          await tagCopies.get(i)?.(dimension);
        }
        guard?.();
      });
      return {
        focus: created[0],
        inverse: created.map((id) => ({ op: 'trash', id })),
      };
    }

    // Reuse desktop Crux metadata and the hosted SyncTagsDto label contract.
    // Updating a private Garden does not publish anything.
    async function syncTags(id, value, previous) {
      requireOk(Array.isArray(value?.labels), 'Provide a list of tags.');
      const tags = [
        ...new Set(
          value.labels.map((label) => {
            requireOk(typeof label === 'string');
            const tag = label.trim().replace(/^#/, '').toLowerCase();
            requireOk(
              /^[a-z0-9-]{1,50}$/.test(tag),
              'Use 1–50 letters, numbers or hyphens per tag.',
            );
            return tag;
          }),
        ),
      ];
      // Manual edits take ownership, even if the same labels are later
      // restored. Never let a delayed Gyro undo remove a manual addition.
      const decision = await db.get(
        "SELECT json_type(meta,'$.importTags') AS kind FROM cruxes WHERE id=?",
        [id],
      );
      await tagGraph.update(id, {
        tags,
        ...(decision?.kind ? { importTags: { done: true } } : {}),
      });
      return { op: 'syncTags', id, value: { labels: previous || [] } };
    }
    // The native transfer is the only source of this symbol. A JSON create
    // request cannot write an original, supply a path or change attribution.
    const sharedOriginal = Symbol('shared original');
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
          'Managed by Home.',
        );
      let focus = id,
        inverse;
      if (op === 'duplicate') return copyTree([index], value);
      if (op === 'create') {
        requireOk(r.garden);
        const uuid = randomUUID(),
          title = nameOf(value.title),
          garden = !!value.garden;
        if (value[sharedOriginal]) {
          const { bytes, valid } = value[sharedOriginal];
          const { put: entry } = put('original', bytes);
          await db.execute(async ({ lifecycle, garden, fileContent }) => {
            requireOk(valid());
            await lifecycle.create({
              ...scope,
              id: uuid,
              slug: uuid,
              title,
              kind: 'page',
              meta: {
                files: { file: 'original', art: 11, type: 'File', size: entry.size },
              },
            });
            await garden.add({ ...scope, memberId: uuid, gardenId: id });
            await fileContent.initialize(
              {
                cruxId: uuid,
                expected: null,
                edits: [{ put: entry }],
                files: [{ fingerprint: entry.fingerprint, bytes }],
              },
              store,
            );
            requireOk(valid());
          });
          return { focus: uuid, inverse: [{ op: 'trash', id: uuid }] };
        }
        const description = garden ? '' : String(value.description || '');
        requireOk(
          description.length <= 12000,
          'Notes are limited to 12,000 characters.',
        );
        const bytes = Buffer.from(description);
        const info = garden
          ? {}
          : { art: 12, type: 'Note', file: 'note.txt', size: bytes.length };
        if (!garden && value[projectKind]) info.builder = value[projectKind];
        if (info.builder && value[fromConnect]) info.fromConnect = true;
        const input = {
          ...scope,
          id: uuid,
          gardenId: id,
          title,
          description,
          kind: garden ? 'garden' : 'page',
          slug: uuid,
          meta: { files: info },
          ...(garden ? {} : { initialFiles: [put('note.txt', bytes)] }),
        };
        if (grafts) await grafts.create(input, store);
        else await db.createCrux(input, undefined, store);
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
        const input = { cruxId: id, expected: prior.expected, changes: [change] };
        if (grafts && !r.builder && !r.fromConnect) await grafts.edit(input, value, store);
        else await db.editFileContent(input, store);
        notes.delete(id);
        inverse = { op, id, value: prior.text };
      } else if (op === 'export') {
        requireOk(r.file, 'No downloadable file.');
        const expected = await db.fileContentHead(id);
        const { entry } = await db.lookupFileContent(
          { cruxId: id, expected, path: r.file },
          store,
        );
        requireOk(entry, 'Missing stored file.');
        await saveCopy(
          dir,
          value,
          entry.size > maxPreviewBytes
            ? (tmp) => store.exportCopy(entry, tmp)
            : await content(id),
        );
      } else if (op === 'syncTags') {
        requireOk(index > 0);
        inverse = await syncTags(id, value, r.tags);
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
    async function changePlacement(commands, guard) {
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
          requireOk(k !== i, 'A folder cannot contain itself.');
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
        guard?.();
        if (
          prepared.length > 1 &&
          lifecycle.trashMany &&
          prepared.every((item) => item.trashed)
        )
          await lifecycle.trashMany(prepared.map((item) => item.id));
        else
          for (const item of prepared) {
            if (item.move) await garden.move(item.move);
            else await lifecycle.setTrashed(item.id, item.trashed);
          }
        guard?.();
      });
      return {
        focus: prepared.at(-1).focus,
        inverse: prepared.map((x) => x.inverse).reverse(),
      };
    }

    async function batch({ id, value }, guard) {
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
      if (op === 'duplicate') return copyTree(indices, to, guard);
      requireOk(['move', 'trash'].includes(op));
      const result = await changePlacement(
        ids.map((item) => ({ op, id: item, expectedParent: id, value: to })),
        guard,
      );
      return { ...result, focus: op === 'move' ? to : id };
    }
    // The generic journal can include manual or paired edits. A Gyro
    // session gets a receipt only for the exact item it just committed.
    const gyroChanges = new WeakMap();
    function lastGyroChange(ticket) {
      const change = gyroChanges.get(undo.at(-1));
      return change && change.ticket === ticket && change.revision === revision
        ? change
        : undefined;
    }
    async function verifyChange(expected) {
      if (!canOrganize()) return false;
      const atlas = await projection();
      if (!(await atlas.verifyFiles(expected))) return false;
      if (expected.note) {
        const [cruxId] = expected.ids;
        const head = await db.fileContentHead(cruxId);
        const { entry } = await db.lookupFileContent(
          { cruxId, expected: head, path: 'note.txt' },
          store,
        );
        if (entry?.fingerprint !== expected.note) return false;
      }
      return canOrganize();
    }
    // Only the last writing tab or paired organizer can replay its own
    // uninterrupted run. A ticket alone cannot cross a pairing boundary.
    // Key by the actual bounded stack entries. Never copy note bodies or
    // expose an inverse command (or another client's stack) to the browser.
    let browserHistory;
    function recordUndo(inverse) {
      if (!inverse.length) return;
      undo.push(inverse);
      if (undo.length > 50) undo.shift();
      redo.length = 0;
    }
    function issueAt(job, index) {
      if (!job.cloud || job.cloud.sizeReview) {
        try {
          if (!job.cloud) return migration.folderIssue(dir, job, index);
          return migration.sizeIssue(dir, job, index);
        } catch {
          return undefined;
        } // Keep a damaged review cancellable.
      }
      return { ...job.issues[index], index, total: job.issues.length };
    }
    const canOrganize = () =>
      !!profile &&
      access() === 'drafts' &&
      !pending &&
      !staged &&
      visibleUntil === undefined;
    const rule = require('./import-rule.cjs').importRule({
      db,
      scope,
      settings,
      connection: oneDriveConnection,
      allowed: canOrganize,
    });
    // The model can be waiting for discovery outside the writer queue. A
    // permission change must stop it before it can send any filename or tags.
    let tagAccess = new AbortController();
    const imports = {
      get tagSignal() {
        return tagAccess.signal;
      },
      rule,
      async inspect(packet) {
        requireOk(canOrganize());
        const batch = await require('./import-tags.cjs').inspect(
          {
            db,
            scope,
            root,
            store,
            atlas: await projection(),
          },
          packet,
        );
        requireOk(canOrganize());
        return { ...batch, revision };
      },
      async commit(batch, stamp, action, draft) {
        requireOk(canOrganize() && batch.revision === revision);
        const ids = await require('./import-tags.cjs').commit(
          db,
          batch,
          stamp,
          action,
          draft,
          canOrganize,
          tagGraph,
        );
        if (action !== 'skip') {
          // A prior manual undo must not replace later additions silently.
          for (let i = undo.length - 1; i >= 0; i--)
            if (
              undo[i].some(
                (cmd) => cmd.op === 'syncTags' && ids.includes(cmd.id),
              )
            )
              undo.splice(i, 1);
          redo.length = 0;
        }
        if (paged) {
          memoryMap = listFiles = undefined;
          if (
            indexed &&
            !(await indexed
              .update(
                ids.map((id) => ({ op: 'syncTags', id })),
                ids[0],
              )
              .catch(() => false))
          )
            indexed = undefined;
          dropModel();
          revision = randomUUID();
        } else await refresh();
        return revision;
      },
    };
    let checked;
    // Check the original even if a recovered copy is destined elsewhere.
    async function draftAllowed(msg, source) {
      if (
        !shell ||
        !msg.windowed ||
        msg.browser ||
        msg.revision !== revision ||
        typeof source?.id !== 'string' ||
        typeof source.editing !== 'boolean'
      )
        return false;
      const record = await (await projection()).detail(source.id);
      if (!record) return false;
      const rights = shell.capabilities(record.id, record.garden);
      return source.editing
        ? !!record.note && rights.modifiable
        : rights.canCreate;
    }
    const libraries = new Map();
    async function documentText(atlas, id, title, size, reviewed) {
      requireOk(await atlas.visibleOriginal(id));
      const expected = await db.fileContentHead(id);
      const { entry } = await db.lookupFileContent(
        { cruxId: id, path: 'original', expected },
        store.preview,
      );
      requireOk(
        entry.size === size && entry.size <= 8 * 1024 * 1024,
      );
      const bytes = await store.read(entry.fingerprint);
      requireOk(bytes && bytes.length === entry.size);
      const text = await readOffice(title, bytes);
      const current = await db.fileContentHead(id);
      requireOk(
        text &&
          expected.root === current.root &&
          expected.revision === current.revision &&
          (await atlas.visibleOriginal(id)) &&
          reviewed === revision,
      );
      return text;
    }

    async function request(msg, signal, rechecking) {
      if (msg.op === 'noteTargets') {
        if (typeof msg.body === 'string' && msg.body.length <= 12000 && shell &&
            msg.revision === revision && visibleUntil === undefined && !msg.browser) {
          const atlas = await projection();
          return { revision, ...(await atlas.noteAttachments(msg.body)) };
        }
        const { query, start = 0 } = msg;
        if (!shell || msg.revision !== revision || visibleUntil !== undefined ||
            typeof query !== 'string' || !query.trim() || query.length > 320 ||
            !Number.isSafeInteger(start) || start < 0 || start > 10000000)
          return { revision, error: 'Reopen the note to link an item.' };
        const atlas = await projection();
        return { revision, targets: await atlas.noteTargets(query.trim(), start) };
      }
      if (msg.op === 'mediaLibrary') {
        try {
          const library = libraries.get(msg.value?.app);
          requireOk(
            library &&
              msg.windowed === true &&
              !msg.browser &&
              msg.revision === revision,
          );
          requireOk(
            msg.value?.action === 'revoke' ||
              (!pending && visibleUntil === undefined),
          );
          return {
            revision,
            mediaLibrary: await library.manage(msg.id, msg.value),
          };
        } catch {
          return {
            revision,
            error:
              'Could not update library access. Reopen Library and check the folder.',
          };
        }
      }
      if (msg.op === 'jellyfinExport') {
        try {
          const current = () =>
            msg.revision === revision && !pending && !staged;
          requireOk(
            shell &&
              service &&
              !msg.browser &&
              msg.windowed === true &&
              current(),
          );
          const copiedMedia =
            await require('./jellyfin-export.cjs').exportMedia({
              dir,
              db,
              scope,
              store,
              shell,
              atlas: await projection(),
              value: msg.value,
              current,
            });
          return { revision, copiedMedia };
        } catch {
          return {
            revision,
            error:
              'Could not copy this selection. Check the media, destination and free space, then try again.',
          };
        }
      }
      if (msg.op === 'mediaProgress') {
        if (!msg.browser && playback) await playback.update(msg);
        return {};
      }
      // A native root refresh after sign-in can restore a staged review,
      // paused copy or oversized Drive export. Browser reads stay offline.
      const active = pending ?? staged;
      if (
        msg.op === 'read' &&
        !msg.browser &&
        !Number.isSafeInteger(msg.shelfCount) &&
        msg.id === root &&
        msg.revision === revision &&
        active?.cloud &&
        reviewStatus(active) === undefined
      ) {
        await confirmSource(active, reviewClient(active));
      }
      // The review request carries identity only. Text stays in Qt.
      if (msg.op === 'checkDraft') {
        return { revision, draftAllowed: await draftAllowed(msg, msg) };
      }
      if (msg.op === 'remainingFiles') {
        const review = remainingReview();
        if (
          !msg.browser &&
          msg.id === root &&
          msg.revision === revision &&
          review &&
          msg.value?.review === review
        ) {
          try {
            return {
              revision,
              review,
              remaining: migration.remainingFiles(
                dir,
                pending,
                msg.value.start,
              ),
            };
          } catch {
            // Corrupt or unavailable staging must not look like an empty list.
          }
        }
        return {
          revision,
          error: 'File list unavailable. Return to the import review.',
        };
      }
      if (msg.op === 'checkedCopy') {
        try {
          requireOk(
            !msg.browser &&
              msg.id === root &&
              !staged &&
              !pending &&
              msg.revision === revision &&
              checked &&
              checked.revision === revision &&
              msg.value?.checkId === checked.checkId,
          );
          const copy = await require('./check-copies.cjs').checkedCopy(
            db,
            scope,
            root,
            checked,
            msg.value,
          );
          requireOk(revision === msg.revision);
          return { revision, copy };
        } catch {
          return {
            revision,
            error: 'Copy unavailable. Reopen transfer history and check again.',
          };
        }
      }
      // One private review entry per request. Never refresh the file tree,
      // invalidate a draft or resend the inventory just to page through names.
      if (
        msg.op === 'transferHistory' ||
        msg.op === 'saveReceipt' ||
        msg.op === 'checkCopies'
      ) {
        const checking = msg.op === 'checkCopies';
        const save = msg.op === 'saveReceipt';
        if (!msg.browser && msg.id === root && msg.revision === revision) {
          try {
            const {
              origin,
              candidates,
              job: receiptJob,
              pages: reviewPages,
              ...report
            } = await migration.history(db, scope, msg.value?.index, true);
            if (!save && !checking)
              return {
                revision,
                ...report,
                ...(candidates?.length && canOrganize()
                  ? { organizable: true }
                  : {}),
              };
            if (!report.receipt || msg.value.stamp !== report.stamp)
              return {
                revision,
                error: 'The selection changed. Reopen transfer history.',
              };
            if (checking) {
              if (staged || pending || !origin) throw Error();
              checked = undefined;
              const copies = await require('./check-copies.cjs').checkCopies({
                db,
                scope,
                root,
                origin,
                store,
                service,
                signal,
                progress,
              });
              if (msg.revision !== revision) throw Error();
              const checkId = randomUUID();
              checked = {
                checkId,
                revision,
                source: origin.source,
                copies: { ...copies },
              };
              return { revision, copies, checkId };
            }
            if (
              path.extname(fileURLToPath(msg.value.url)).toLowerCase() !==
              '.json'
            )
              return { revision, error: 'Choose a new JSON file.' };
            const bytes = Buffer.from(
              JSON.stringify({ version: 1, receipt: report.receipt }, null, 2) +
                '\n',
            );
            await saveCopy(dir, msg.value.url, bytes);
            return { revision, saved: true };
          } catch {
            if (checking)
              return {
                revision,
                error: signal?.aborted
                  ? 'Check stopped. No files changed.'
                  : 'Could not finish checking local copies. Reopen transfer history and try again.',
              };
            if (save)
              return {
                revision,
                error: 'Choose a new file outside Home storage.',
              };
          }
        }
        return {
          revision,
          error: 'Transfer history unavailable. Reopen Migrate and try again.',
        };
      }
      if (
        ['dropboxExports', 'driveExports', 'oneDriveExports'].includes(msg.op)
      ) {
        const provider = msg.op.slice(0, -7).toLowerCase();
        const client = cloudClient(provider);
        if (
          !msg.browser &&
          client &&
          !pending &&
          !staged &&
          msg.id === root &&
          msg.revision === revision
        ) {
          try {
            const report = await migration
              .reader({ provider })
              .exportReport(db, scope, client, msg.value?.index);
            if (cloudClient(provider) === client && !client.closed)
              return { revision, ...report };
          } catch {
            // Never report an invalid or unreadable list as successfully empty.
          }
        }
        return {
          revision,
          error:
            'Pending exports unavailable. Reopen Migrate and check the connection.',
        };
      }
      if (
        msg.op === 'dropboxIssue' ||
        msg.op === 'driveIssue' ||
        msg.op === 'oneDriveIssue' ||
        msg.op === 'folderChange'
      ) {
        const index = msg.value?.index;
        const job = pending ?? staged;
        const review = job?.cloud?.sizeReview ?? job?.job;
        const folder = msg.op === 'folderChange';
        if (
          !msg.browser &&
          msg.id === root &&
          msg.revision === revision &&
          (folder
            ? !pending && !job?.cloud && job?.incoming?.changed
            : job?.cloud &&
              (!pending || job.cloud.sizeReview) &&
              msg.op.slice(0, -5).toLowerCase() ===
                (job.cloud.provider ?? 'dropbox')) &&
          msg.value?.review === review &&
          Number.isSafeInteger(index) &&
          index >= 0 &&
          index <
            (folder
              ? job.incoming.changed
              : job.cloud.sizeReview
                ? job.cloud.oversized
                : job.issues.length) &&
          (folder || ((await canReadIssue(job)) && msg.revision === revision))
        ) {
          const issue = issueAt(job, index);
          if (issue) return { revision, review, issue };
        }
        return {
          revision,
          error: 'This review is unavailable. Check the source again.',
        };
      }
      // Desktop reads and edits stay scoped even when a browser has also
      // requested a complete snapshot from this owner.
      if (!msg.windowed) return edit(msg, signal, rechecking);
      // Separate from the foreground command slot. A stale request may
      // neither rebuild the index nor return a count for another revision.
      if (
        msg.op === 'read' &&
        !msg.browser &&
        Number.isSafeInteger(msg.shelfCount)
      ) {
        const hits =
          msg.revision === revision &&
          typeof msg.query === 'string' &&
          msg.query.length <= 320
            ? await indexed?.shelfCount(msg.query)
            : undefined;
        return { shelfCount: msg.shelfCount, revision, ...hits };
      }
      if (msg.op === 'folders') {
        if (
          shell &&
          msg.revision === revision &&
          Array.isArray(msg.exclude) &&
          msg.exclude.length <= 1024
        ) {
          const atlas = await projection();
          const directory = await atlas.folders(msg.id, msg.start, msg.exclude);
          if (directory) return { revision, directory };
        }
        return {
          revision,
          error: 'The folder changed. Reopen Library to try again.',
        };
      }
      if (
        (paged || (shell && service)) &&
        msg.op === 'preview' &&
        msg.contentOnly
      ) {
        try {
          const atlas = await projection();
          requireOk(msg.revision === revision && (await atlas.visible(msg.id)));
          const row = await db.get(
            'SELECT title,meta,kind FROM cruxes WHERE id=? AND deleted IS NULL AND author_id=? AND home_id=?',
            [msg.id, scope.authorId, scope.homeId],
          );
          const info = JSON.parse(row?.meta || '{}').files;
          requireOk(info?.file);
          const kind = info.file === 'original' && mediaKind(row.title);
          if (kind && msg.mediaSlot !== undefined && !msg.browser) {
            requireOk(await atlas.visibleOriginal(msg.id));
            const expected = await db.fileContentHead(msg.id);
            const { entry } = await db.lookupFileContent(
              { cruxId: msg.id, path: 'original', expected },
              store.preview,
            );
            requireOk(
              entry.size === info.size &&
                (await stageOriginal(
                  msg.mediaSlot,
                  row.title,
                  entry,
                  store,
                  saveCopy.bind(null, dir),
                )),
            );
            const current = await db.fileContentHead(msg.id);
            requireOk(
              expected.root === current.root &&
                expected.revision === current.revision &&
                (await atlas.visibleOriginal(msg.id)) &&
                msg.revision === revision,
            );
            return {
              revision,
              focus: msg.id,
              contentOnly: true,
              mediaKind: kind,
              ...(playback &&
              msg.resume === true &&
              (kind === 'audio' || kind === 'video')
                ? {
                    playback: playback.open(msg.id, [
                      expected.root,
                      expected.revision,
                    ]),
                  }
                : {}),
            };
          }
          if (
            info.file === 'original' &&
            officeKind(row.title) &&
            !msg.browser
          ) {
            const text = await documentText(atlas, msg.id, row.title, info.size, msg.revision);
            return { revision, focus: msg.id, contentOnly: true, text };
          }
          if (info.file === 'original' && info.size > maxPreviewBytes)
            return { revision, focus: msg.id, contentOnly: true, text: null };
          const visible =
            row.kind === 'snapshot'
              ? atlas.visibleVersion
              : atlas.visibleOriginal;
          requireOk(await visible(msg.id));
          const expected = await db.fileContentHead(msg.id);
          const saved = await db.readFileContent(
            { cruxId: msg.id, path: info.file, expected },
            store,
          );
          const current = await db.fileContentHead(msg.id);
          requireOk(
            expected.root === current.root &&
              expected.revision === current.revision &&
              (await visible(msg.id)) &&
              msg.revision === revision,
          );
          const text = previewText(Buffer.from(saved.bytes));
          return {
            revision,
            focus: msg.id,
            contentOnly: true,
            text,
            ...(info.file === 'note.txt' && !msg.browser && await atlas.noteLinks(text)),
          };
        } catch {
          return {
            revision,
            contentOnly: true,
            error: 'Could not preview this file.',
          };
        }
      }
      let result;
      try {
        result =
          paged && msg.op === 'read'
            ? answer(root, undefined, !msg.browser)
            : await edit(msg, signal, rechecking);
      } finally {
        if (paged) dropModel();
      }
      // Changing the presentation cannot change membership. A successful
      // native request can keep the authorized page, camera and scan intact.
      // Errors still require the regular fresh snapshot.
      if (
        msg.op === 'layout' &&
        msg.layoutOnly === true &&
        !msg.browser &&
        !result.error &&
        !result.migration &&
        result.focus === msg.id
      ) {
        return {
          layoutOnly: true,
          focus: result.focus,
          layout: msg.value,
          revision: result.revision,
          canUndo: result.canUndo,
          canRedo: result.canRedo,
        };
      }
      if (
        (!paged &&
          !(
            shell &&
            (advanced(msg.shelf?.query) ||
              (msg.browser && (rows.length > shelfSize || msg.shelf?.project)))
          )) ||
        !result.rows
      )
        return result;
      const atlas = await projection();
      listFiles ??= filesPage(db, scope, shell, prefs, store, atlas);
      const spec = { ...msg.shelf };
      // Resolve and locate within the same owner turn. A moved item, version
      // or revoked placement must never silently open the first page.
      let target;
      if (spec.reveal) {
        target = await atlas.resolveLink(spec.reveal);
        if (!target || target.parent !== spec.id || shell.builtins.has(target.id) ||
            !['file', 'note', 'app'].includes(target.kind)) return { unavailable: true };
        spec.anchors = [target.id];
      }
      if (!result.error && msg.op !== 'read' && !spec.id)
        spec.id = result.focus;
      if (spec.start && msg.revision !== revision) spec.start = 0;
      // Always deliver the result of a write. A content scan may need
      // several reads, so let the UI resume it after applying the revision.
      const resume = msg.op !== 'read' && /(?:^|\s)text:/i.test(spec.query);
      if (resume) spec.query = '';
      const page = await listFiles(
        spec,
        msg.op === 'read' && !msg.browser && msg.firstRows === true,
      );
      if (target) {
        const row = page.rows?.find(r => r.id === target.id);
        if (page.focus !== spec.id || !page.shelf?.ids.includes(target.id) ||
            !row || row.garden || row.trashed || page.rows[row.parent]?.id !== spec.id)
          return { unavailable: true };
        page.shelf.reveal = spec.reveal;
        page.shelf.revealed = target.id;
      }
      if (resume && !page.shelf?.unavailable) page.resumeSearch = true;
      if (page.progress && msg.op === 'read')
        return { revision, progress: page.progress };
      if (result.migration && !result.migration.destination) {
        const job = pending || staged;
        result.migration.destination = (
          await db.get('SELECT title FROM atlas_nodes WHERE id=?', [
            job.destination,
          ])
        )?.title;
      }
      return { ...result, ...page, commandFocus: result.focus };
    }
    function previewText(bytes) {
      if (bytes.length > maxPreviewBytes || bytes.includes(0)) return null;
      try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        return null;
      }
    }
    async function edit(msg, signal, rechecking, guard, automatic) {
      const scoped = msg.windowed && paged;
      if (!rowIds && !scoped) await refresh(true);
      if (msg.op === 'read') return answer(root, undefined, !msg.browser);
      const provider =
        msg.op === 'inspect'
          ? msg.value?.folder
          : ((pending ?? staged)?.cloud?.provider ?? 'dropbox');
      const client = cloudClient(provider);
      const cloudReview =
        msg.op === 'inspect' &&
        typeof provider === 'string' &&
        Object.hasOwn(connections, provider);
      let focus, error, commands, firstNewRow, sourceHint;
      let needsSpace = false;
      try {
        const draft = proposal;
        proposal = undefined;
        requireOk(
          msg.revision === revision,
          'Files changed. Check the result before trying again.',
        );
        if (msg.draftSource !== undefined) {
          requireOk(
            msg.op === 'create' &&
              msg.value?.garden === false &&
              (await draftAllowed(msg, msg.draftSource)),
            'Draft unavailable. Check access to the original note or folder.',
          );
        }
        if (msg.op === 'watchAuto') {
          const { enable, offer } = msg.value ?? {};
          requireOk(
            profile &&
              !msg.browser &&
              msg.id === root &&
              (enable === false || (enable === true && !pending && !staged)) &&
              Object.keys(msg.value).length === (enable ? 2 : 1) &&
              (await watch.configure(enable, offer)),
            'Review the watched folder again before changing automatic copies.',
          );
          return answer(root);
        }
        if (msg.op === 'forgetOneDriveRule') {
          requireOk(profile && !msg.browser && msg.id === root);
          await rule.forget(msg.value);
          return answer(root);
        }
        if (msg.op === 'submitDropbox') {
          requireOk(
            profile && !msg.browser && msg.id === root && connection?.submit,
          );
          connection.submit(msg.value?.code, msg.value?.attempt);
          return answer(root);
        }
        if (msg.op === 'cloudCheck') {
          const provider = msg.value?.provider;
          requireOk(
            !msg.browser &&
              msg.id === root &&
              !pending &&
              !staged &&
              (provider === 'drive' ||
                (provider === 'dropbox' && !connection?.submit)) &&
              checks[provider].set(msg.value.enabled),
            'Finish reviewing this account before changing automatic checks.',
          );
          return answer(root);
        }
        if (
          [
            'connectOneDrive',
            'disconnectOneDrive',
            'connectDrive',
            'disconnectDrive',
            'connectDropbox',
            'disconnectDropbox',
          ].includes(msg.op)
        ) {
          const name = msg.op.replace(/^(?:dis)?connect/, '').toLowerCase();
          const target = connections[name];
          requireOk(
            target && !msg.browser && msg.id === root && msg.value == null,
          );
          if (msg.op.startsWith('connect')) {
            requireOk(
              !Object.values(connections).some((c) => c?.state === 'waiting'),
              'Finish or cancel the pending sign-in first.',
            );
            await target.begin();
          } else {
            if (name === 'onedrive') rule.reset();
            checks[name]?.forget();
            target.disconnect();
          }
          return answer(root);
        }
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
            windowed: msg.windowed,
            op: 'create',
            id: root,
            value: {
              garden: draft.garden,
              title: msg.value.title,
              description: msg.value.description,
            },
          };
        }
        if (scoped) {
          dropModel();
          commands =
            msg.op === 'undo'
              ? undo.at(-1)
              : msg.op === 'redo'
                ? redo.at(-1)
                : msg.op === 'migrate'
                  ? [{ op: 'migrate', id: (pending || staged)?.destination }]
                  : [msg];
          const subset = await editContext(db, scope, root, [
            { id: shell.ids.library },
            ...(commands ?? []),
          ]);
          await refresh(true, subset);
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
          const text =
            r.size <= maxPreviewBytes ? previewText(await content(r.id)) : null;
          const references = shell && !msg.browser && r.file === 'note.txt'
            ? await (await projection()).noteLinks(text) : {};
          if (msg.contentOnly)
            return { revision, focus: r.id, contentOnly: true, text, ...references };
          return { ...answer(r.id), text, ...references };
        }
        if (msg.op === 'unwatch') {
          requireOk(!msg.browser && msg.id === root && !pending && !staged);
          await watch.forget();
          focus = root;
        } else if (msg.op === 'inspect') {
          const target = byId(msg.id);
          requireOk(!pending && rows[target]?.garden && !hidden(target));
          requireOk(!staged);
          const cloud = cloudReview;
          if (cloud) requireOk(!msg.browser && msg.id === root && client);
          if (msg.value.folder === 'gog')
            requireOk(!msg.browser && msg.windowed && msg.id === root);
          const watched = msg.value.folder === 'watched';
          if (watched || msg.value.folder === 'incoming')
            requireOk(!msg.browser && msg.id === root);
          let finish;
          let complete = false;
          try {
            if (cloud) finish = await reviews.begin(provider, client.identity);
            if (watched)
              finish = await reviews.begin('folder', watch.identity());
            const saved = watched ? await watch.source() : null;
            if (service && scoped) dropModel();
            if (cloud) {
              try {
                if (provider === 'onedrive') rule.reset();
                checks[provider]?.interrupt();
                staged = await migration.inspectCloud(
                  provider,
                  client,
                  dir,
                  msg.id,
                  capacity,
                  progress,
                  service,
                  store,
                  { db, capacity, scope },
                );
                // inspectCloud confirmed the current account and source
                // at the end of this review, including OneDrive's folder.
                cloudReviews.set(client, {
                  job: staged.job,
                  identity: client.identity,
                  verified: true,
                });
              } catch (cause) {
                if (migration.needsSpace(cause)) throw cause;
                throw Error(
                  'Could not verify the ' +
                    migration.label({ provider }) +
                    ' page. Check the connection, source and free space, then try again.',
                );
              }
            } else
              staged = await migration.inspect(
                dir,
                saved ? [pathToFileURL(saved.root).href] : msg.value.urls,
                saved ? 'incoming' : msg.value.folder,
                msg.id,
                capacity,
                progress,
                service,
                store,
                {
                  db,
                  capacity,
                  scope,
                  folderLimits,
                  expectedSource: saved?.source,
                  onSource: watched
                    ? undefined
                    : async (source) => {
                        finish = await reviews.begin('folder', source);
                      },
                },
              );
            if (staged.incoming && !staged.count) await watch.reviewed(staged);
            complete = true;
          } finally {
            await finish?.(complete);
          }
        } else if (msg.op === 'cancel') {
          if (pending) {
            await migration.stop({
              db,
              scope,
              job: pending,
              dir,
              store,
              service,
            });
            migration.cleanupSettled(dir, pending);
          } else if (staged?.cloud)
            await migration.discardDraft(db, dir, staged.job);
          else if (staged) migration.cleanup(dir, staged);
          pending = staged = null;
        } else if (msg.op === 'migrate') {
          const job = pending || staged;
          let checkSession;
          requireOk(
            job && byId(job.destination) >= 0 && !hidden(byId(job.destination)),
          );
          if (job.previous) throw Error('This export was already imported.');
          if (job.gog)
            requireOk(
              !msg.browser &&
                msg.windowed &&
                (pending ||
                  (msg.value?.approve === job.job &&
                    msg.value?.files === job.count)),
              'Compare the complete set with your GOG downloads before copying.',
            );
          if (!pending && job.conflicts)
            requireOk(
              !msg.browser &&
                msg.value?.approve === job.job &&
                msg.value?.preserve === job.conflicts,
              'Confirm that both versions should be kept.',
            );
          if (job.cloud) {
            const name = migration.label(job.cloud);
            requireOk(!msg.browser && client && !msg.value?.watch);
            // Resume carries no approval payload. A delayed first confirmation
            // must never restart a paused transfer, even on a fresh shelf.
            // Drive's oversized exports require their own separate approval.
            if (pending && !job.cloud.sizeReview)
              requireOk(
                msg.value == null,
                'Choose Resume to continue the paused transfer.',
              );
            if (!pending && job.cloud.reviewNew)
              requireOk(
                msg.value?.reviewNew === job.cloud.reviewNew,
                'Confirm the new files on this page before continuing.',
              );
            if (!pending && job.cloud.formats?.length)
              requireOk(
                JSON.stringify(msg.value?.formats) ===
                  JSON.stringify(job.cloud.formats),
                'Confirm the reviewed Google Drive export formats.',
              );
            if (!pending && job.cloud.blocked)
              requireOk(
                msg.value?.deferExports === job.cloud.blocked,
                'Confirm the number of documents needing a separate export before continuing.',
              );
            requireOk(
              await confirmSource(job, client),
              'Reconnect the original ' + name + ' account.',
            );
            // A cached page can outlive its grant. Bind this run to the
            // exact session checked above, even on a same-account reconnect.
            checkSession = () => {
              // A pause during approval must still save the initial Resume
              // checkpoint. Empty pages go straight to final publication.
              if (pending || !job.count) signal?.throwIfAborted();
              requireOk(
                client === reviewClient(job) && reviewStatus(job, client),
                'Reconnect the original ' + name + ' account.',
              );
            };
            if (!pending)
              requireOk(
                msg.value?.approve === job.job &&
                  msg.value?.downloadBytes === job.bytes,
                'Confirm this ' + name + ' review and its download size.',
              );
            if (!pending && (job.cloud.removed || job.incoming.held))
              requireOk(
                msg.value?.keepLocal === true,
                'Review removals and keep local copies before continuing.',
              );
            if (!job.count && !pending) {
              await migration.finishCloud(db, scope, dir, job, checkSession);
              if (job.cloud.provider === 'onedrive')
                rule.verified(client, job.cloud.source);
              checkFor(job.cloud)?.reviewed(job.cloud, client);
              staged = null;
              return answer(root);
            }
          }
          if (msg.value?.watch === true) {
            requireOk(
              !msg.browser && !pending && job.incoming && !watch.summary(),
            );
            job.follow = true;
          }
          if (job.incoming && !job.cloud && !job.count) {
            requireOk(job.follow && !pending, 'No new files to import.');
            await watch.reviewed(job);
            await migration.settle(db, scope, job);
            migration.cleanup(dir, job);
            staged = null;
            return answer(root);
          }
          if (!pending || (job.cloud && !job.cloud.ready))
            await migration.validateChanges(db, scope, dir, job, service);
          if (automatic)
            requireOk(automatic.valid() && job.automatic && !pending);
          // A failed first cloud checkpoint is still a review. Resume must
          // never bypass approval for a job the owner could not save.
          const beginCopy = () => {
            undo.length = redo.length = 0;
            pending = job;
          };
          if (!job.cloud || job.cloud.ready) beginCopy();
          if (service || scoped) {
            if (scoped) dropModel();
            if (shell) await projection();
            visibleUntil = (await db.get('SELECT max(rowid) n FROM cruxes')).n;
          }
          let finished;
          try {
            finished = await migration.transfer({
              job,
              root,
              approval: job.cloud?.sizeReview ? (msg.value ?? {}) : undefined,
              watch,
              client,
              checkSession,
              onCloudCheckpoint: beginCopy,
              db,
              dir,
              scope,
              store,
              put,
              progress: automatic ? () => {} : progress,
              rechecking,
              automatic,
              signal,
              service,
            });
          } finally {
            // Only this owner can create identities during a transfer. Carry
            // the private pre-transfer boundary separately from the command.
            if (scoped && visibleUntil !== undefined)
              commands = [{ op: 'migrate', id: job.destination }];
            firstNewRow = visibleUntil;
            visibleUntil = undefined;
          }
          focus = job.destination;
          if (finished) {
            if (job.cloud?.provider === 'onedrive')
              rule.verified(client, job.cloud.source);
            if (job.cloud) checkFor(job.cloud)?.reviewed(job.cloud, client);
            pending = staged = null;
          }
        } else if ((pending || staged) && msg.op !== 'edit')
          throw Error('Finish or dismiss the migration first.');
        else if (msg.op === 'restoreGog') {
          const index = byId(msg.id);
          requireOk(
            !msg.browser &&
              msg.windowed &&
              index > 0 &&
              !hidden(index) &&
              rows[index]?.gogBackup,
          );
          await require('./gog-backup.cjs').restore({
            db,
            scope,
            dir,
            store,
            id: msg.id,
            url: msg.value,
            authorize: () =>
              migration.checkFolder(db, scope, root, root, msg.id),
          });
          return answer(msg.id);
        } else if (msg.op === 'gyroAccess') {
          requireOk(
            levels.includes(msg.value) &&
              levels.indexOf(msg.value) <= allowedLevel(),
            'This level of Gyro access is unavailable.',
          );
          if (msg.value !== 'drafts') {
            tagAccess.abort();
            tagAccess = new AbortController();
            rule.reset();
          }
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
              'Folder still contains items. Check Trash.',
            );
          }
          const result =
            commands.length === 1
              ? await commit(commands[0], true)
              : await changePlacement(commands, guard);
          from.pop();
          to.push(result.inverse);
          focus = result.focus;
        } else {
          const result =
            msg.op === 'batch' ? await batch(msg, guard) : await commit(msg);
          recordUndo(result.inverse);
          focus = result.focus;
        }
      } catch (e) {
        // Show only the reviewed relative name on this native failed attempt.
        // Do not persist it in a receipt or attach it to browser refreshes.
        if (
          msg.op === 'migrate' &&
          !msg.browser &&
          !automatic &&
          pending &&
          !pending.cloud &&
          !pending.uploaded
        )
          sourceHint = e.sourceHint;
        needsSpace = migration.needsSpace(e);
        error =
          e.code === 'EEXIST'
            ? 'Choose another name. A file already exists there.'
            : needsSpace
              ? 'Free up space on this device and try again.'
              : e.code
                ? 'Could not complete the file operation.'
                : e.message;
      }
      if (
        needsSpace &&
        (cloudReview || (msg.op === 'migrate' && (pending ?? staged)?.cloud))
      ) {
        error =
          pending?.cloud && !pending.cloud.sizeReview
            ? 'Free up space on this device, then choose Resume.'
            : 'Free up space on this device, then review the import again.';
      }
      if (
        error &&
        !needsSpace &&
        client?.retrySeconds &&
        (msg.op === 'migrate' || msg.op === 'inspect') &&
        (provider === 'drive' ||
          provider === 'dropbox' ||
          (pending ?? staged)?.cloud)
      )
        error =
          migration.label({ provider }) +
          ' is busy. Try again in ' +
          client.retrySeconds +
          ' seconds.';
      // Note content has no effect on the frozen membership projection.
      // Keep that index alive even on conflicts so no in-flight rows leak.
      if (msg.op === 'edit' && visibleUntil !== undefined) {
        memoryMap = listFiles = undefined;
        if (indexed) await indexed.update([msg], focus, { frozen: true });
        if (scoped) dropModel();
        else await refresh(true);
        revision = randomUUID();
        return answer(focus, error);
      }
      if (
        msg.windowed &&
        shell &&
        (paged ||
          (['migrate', 'create', 'batch', 'duplicate'].includes(msg.op) &&
            (await largeCollection())))
      ) {
        // Drop the mutation model before rebuilding the read projection.
        // A subsequent write revalidates against a fresh owner snapshot.
        listFiles = memoryMap = undefined;
        // A projection failure must never report a committed edit as failed.
        if (
          indexed &&
          (error ||
            !commands?.length ||
            !(await indexed
              .update(commands, focus, { firstNewRow })
              .catch(() => false)))
        )
          indexed = undefined;
        dropModel();
        revision = randomUUID();
        paged = true;
      } else await refresh();
      const reply = answer(focus, error, !msg.browser);
      if (needsSpace && reply.migration?.cloud && !msg.browser)
        reply.migration.needsSpace = true;
      if (sourceHint && reply.migration)
        reply.migration.sourceHint = sourceHint;
      return reply;
    }
    // The shelf and Files share this profile, scope, revision and undo history.
    // Resolve placement on every visit, including Back and Forward.
    async function navigate(packet) {
      if (
        !paged ||
        !['create', 'mark', 'version', 'restoreVersion'].includes(packet.op)
      )
        return route(packet);
      dropModel();
      try {
        const subset = await editContext(db, scope, root, [
          { id: shell.ids.library },
          { id: packet.op === 'create' ? packet.gardenId : packet.cruxId },
        ]);
        await refresh(true, subset);
        return await route(packet);
      } finally {
        dropModel();
      }
    }
    // A first launch or invalid cache must not hold the Home handshake
    // behind a full projection. Only direct children of an authorized,
    // built-in destination qualify. Built-in placement comes from the
    // shell just as it does in atlasPages. Follow no aliases or links.
    async function initialChildren(parent, after, range) {
      const { authorId, homeId } = scope;
      return db.all(
        `WITH builtin(id,parent) AS (
           SELECT value->>'id',value->>'parentId' FROM json_each(?)
         ), members(id) AS (
           SELECT id FROM builtin WHERE parent=? AND id<>? ${range?.clause('id') ?? ''}
           UNION ALL
           SELECT d.target_id FROM dimensions d INDEXED BY ${range ? 'idx_dimensions_target' : 'idx_dimensions_source_type'}
           WHERE d.source_id=? AND d.type='garden' AND d.kind='membership'
             AND d.home_id=? AND d.deleted IS NULL
             ${range?.clause('d.target_id') ?? ''}
             AND d.target_id NOT IN (SELECT id FROM builtin)
             AND NOT EXISTS (
               SELECT 1 FROM dimensions other WHERE other.target_id=d.target_id
               AND other.rowid<>d.rowid AND other.home_id=d.home_id AND other.deleted IS NULL
               AND other.type='garden' AND other.kind='membership')
         )
         SELECT c.id,c.slug,c.title,c.kind FROM members m CROSS JOIN cruxes c ON c.id=m.id
         WHERE c.id>? AND c.author_id=? AND c.home_id=? AND c.deleted IS NULL
           AND c.kind IN ('garden','page') ORDER BY c.id LIMIT 5`,
        [
          [...shell.builtins.values()],
          parent,
          shell.ids.files,
          ...(range?.args ?? []),
          parent,
          homeId,
          ...(range?.args ?? []),
          after ?? '',
          authorId,
          homeId,
        ],
      );
    }
    async function shellPage(parent, after, initial) {
      const read = (range) =>
        initial
          ? initialChildren(parent, after, range)
          : db.all(
              `SELECT c.id,c.slug,c.title,c.kind
           FROM atlas_nodes n INDEXED BY ${range ? 'atlas_identity' : 'atlas_parent'} CROSS JOIN cruxes c ON c.id=n.id
           WHERE n.parent=? AND n.version=0 ${range?.clause('n.id') ?? ''} AND c.id>? AND c.rowid<=?
             AND c.author_id=? AND c.home_id=? AND c.deleted IS NULL
           ORDER BY n.id LIMIT 5`,
              [
                parent,
                ...(range?.args ?? []),
                after,
                visibleUntil ?? Number.MAX_SAFE_INTEGER,
                scope.authorId,
                scope.homeId,
              ],
            );
      // Sorting every member of a flat Library to display four cards can
      // dominate launch. Try a short prefix in the exact public ID order.
      // Only conclude a page is complete after finding the lookahead row
      // or exhausting the ID range. Sparse folders use the parent index.
      const wide = initial
        ? await db.get(
            `SELECT 1 FROM dimensions INDEXED BY idx_dimensions_source_type
            WHERE source_id=? AND type='garden' LIMIT 1 OFFSET 256`,
            [parent],
          )
        : await db.get(
            'SELECT 1 FROM atlas_summary WHERE id=? AND children>256',
            [parent],
          );
      if (wide) {
        // A cluster of unrelated or deleted IDs can hide a very wide
        // Library. Widen once, retaining eligible rows from the first
        // range. Never walk the whole ID index to find a sparse parent.
        let floor = after;
        const prefix = [];
        for (const size of [128, 2048]) {
          const edge = await db.get(
            'SELECT id FROM cruxes WHERE id>? ORDER BY id LIMIT 1 OFFSET ?',
            [floor, size - 1],
          );
          prefix.push(
            ...(await read({
              clause: (key) => `AND ${key}>?` + (edge ? ` AND ${key}<=?` : ''),
              args: edge ? [floor, edge.id] : [floor],
            })),
          );
          if (prefix.length >= 5 || !edge) return prefix.slice(0, 5);
          floor = edge.id;
        }
      }
      return read();
    }
    async function route(packet, browserPreview = false) {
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
          places: Object.fromEntries(
            [...builtins.values()]
              .filter((item) => item.id !== ids.files)
              .map(({ role, id, title, parentId, garden }) => [
                role,
                { id, title, parentId, garden },
              ]),
          ),
          shortcuts: [ids.home, ids.library, ids.apps],
          tabs: [ids.home, ids.library, ids.apps].map(
            (id) => builtins.get(id).title,
          ),
          apps: [...builtins.values()].filter(
            (x) => x.parentId === ids.apps && x.id !== ids.files,
          ),
        };
      if (op === 'builder') {
        if (browserPreview || packet.browser || !profile) return unavailable();
        if (pending || staged || visibleUntil !== undefined)
          return reply({ revision, error: 'Finish importing before using Builder.' });
        try {
          const data = await builderProjects(packet, {
            db, scope, root, library: ids.library, apps: ids.apps, projection, request, revision, nameOf,
          });
          if (data.linksChanged) {
            revision = randomUUID();
            memoryMap = undefined;
            try {
              await indexed.refreshAppLink(data.project.id);
            } catch {
              indexed = undefined;
            }
          }
          if (data.project?.kind === 'app')
            data.builderApps = await appShelf(db, scope, ids.apps, projection);
          // Only look up a label after Builder authorized the project.
          // Keep the parent local to the owner, outside the shared body.
          if (data.project?.parentId) {
            const parent = await db.get(
              'SELECT title FROM cruxes WHERE id=? AND author_id=? AND home_id=? AND deleted IS NULL',
              [data.project.parentId, scope.authorId, scope.homeId],
            );
            if (parent) data.parentTitle = parent.title;
          }
          return reply({ revision, ...data });
        } catch {
          return reply({ revision, error: 'Could not open or save this project. Check Library.' });
        }
      }
      if (op === 'map' && packet.countOnly === true) {
        if (
          packet.revision !== revision ||
          packet.within !== undefined ||
          typeof packet.query !== 'string'
        )
          return unavailable();
        const hits = await (
          await projection()
        ).countStep(packet.query, packet.secondPane);
        return hits ? reply({ hits, revision }) : unavailable();
      }
      if (op === 'map' && packet.address !== undefined) {
        const resolved =
          packet.revision === revision
            ? await (await projection()).resolveAddress(packet.address)
            : null;
        return reply({ revision, resolved });
      }
      if (op === 'atlasSaved') {
        const editing = packet.saved !== undefined;
        if (
          packet.revision !== revision ||
          (editing && (typeof packet.saved !== 'boolean' || !cruxId)) ||
          (cruxId !== undefined && typeof cruxId !== 'string')
        )
          return unavailable();
        const atlas = await projection();
        if (cruxId !== undefined && !(await atlas.visible(cruxId)))
          return unavailable();
        if (packet.collection !== undefined) {
          if (editing) return unavailable();
          const data = await collections.access(packet);
          return data ? reply({ revision, ...data }) : unavailable();
        }
        const savedIds = await collections.bookmarks(cruxId, packet.saved);
        return reply({
          revision,
          current: savedIds.includes(cruxId),
          ...(await atlas.savedPage(savedIds, packet.offset)),
        });
      }
      if (op === 'endPrivateAtlas') {
        // Only disposable, owner-local searches. Preserve the index, open
        // Files shelf, library revision, deliberate bookmarks and undo.
        memoryMap = undefined;
        await indexed?.forgetSearches();
        await contentIndex.forget();
        return reply({ cleared: true });
      }
      if (op === 'atlasDevices') {
        if (
          packet.revision !== revision ||
          cruxId !== ids.settings ||
          !(await (await projection()).visible(cruxId))
        )
          return unavailable();
        return reply({ revision });
      }
      if (op === 'atlasPreview') {
        if (typeof cruxId !== 'string' || packet.revision !== revision)
          return unavailable();
        const atlas = await projection();
        const detail = await atlas.detail(cruxId);
        if (!detail) return unavailable();
        const note = detail.note || detail.version;
        const original = detail.file === 'original';
        const format = original && imageName(detail.title);
        // Only the preview adapter can request this narrower projection.
        // Exclude note bodies, versions and unsupported formats before reading.
        if (browserPreview) {
          if (note || !original || detail.id !== cruxId) return unavailable();
          if (!format && !textName(detail.title)) return reply({ revision, detail });
        }
        const largePreview =
          original &&
          Number.isSafeInteger(detail.size) &&
          detail.size > maxPreviewBytes &&
          (format || textName(detail.title));
        if (largePreview) {
          const authorized = async () =>
            packet.revision === revision && atlas.visibleOriginal(cruxId);
          if (!(await authorized())) return unavailable();
          let expected, bytes;
          try {
            expected = await db.fileContentHead(cruxId);
            const { entry } = await db.lookupFileContent(
              { cruxId, expected, path: 'original' },
              store.preview,
            );
            if (entry.size !== detail.size) return unavailable();
            bytes = await store.previewPrefix(entry);
          } catch {
            detail.unreadable = true;
          }
          if (!(await authorized())) return unavailable();
          const current = await db.fileContentHead(cruxId);
          if (
            !expected ||
            !current ||
            packet.revision !== revision ||
            current.root !== expected.root ||
            current.revision !== expected.revision
          )
            return unavailable();
          if (bytes)
            Object.assign(
              detail,
              format ? imageHeader(bytes, format) : excerpt(bytes, true),
            );
        } else if (
          note ||
          (original &&
            Number.isSafeInteger(detail.size) &&
            detail.size >= 0 &&
            detail.size <= maxPreviewBytes)
        ) {
          const visible = detail.version
            ? atlas.visibleVersion
            : atlas.visibleOriginal;
          if (!(await visible(cruxId))) return unavailable();
          let expected;
          try {
            expected = await db.fileContentHead(cruxId);
            const saved = await db.readFileContent(
              { cruxId, expected, path: note ? 'note.txt' : 'original' },
              store.preview,
            );
            const bytes = Buffer.from(saved.bytes);
            detail.size = bytes.length;
            const image = original && imagePreview(bytes);
            if (image) {
              Object.assign(detail, image);
            } else {
              Object.assign(detail, excerpt(bytes));
              if (note) Object.assign(detail, await atlas.noteLinks(detail.text));
            }
          } catch {
            detail.unreadable = true;
          }
          const current = await db.fileContentHead(cruxId);
          if (
            !expected ||
            !current ||
            current.root !== expected.root ||
            current.revision !== expected.revision ||
            !(await visible(cruxId)) ||
            packet.revision !== revision
          )
            return unavailable();
        }
        return reply({ revision, detail });
      }
      if (
        op === 'map' &&
        (paged ||
          (visibleUntil !== undefined && packet.windowed) ||
          packet.within !== undefined ||
          advanced(packet.query))
      ) {
        const atlas = await projection();
        if (typeof packet.query === 'string') {
          const { query, within, offset, topic, anchors } = packet;
          if (
            within !== undefined &&
            (typeof within !== 'string' || !within || within.length > 128)
          )
            return unavailable();
          const hits =
            query.trim() === '#'
              ? { query, ...(await atlas.tagIndex(offset, anchors, within)) }
              : await atlas.searchWindow(
                  query,
                  offset,
                  topic,
                  anchors,
                  within,
                  packet.secondPane,
                  packet.firstRows,
                );
          if (within !== undefined) hits.within = within;
          return reply({ hits, revision });
        }
        // A history entry can have a search root independent of the
        // selected Crux. Validate both before Qt restores any search text.
        const scopeUnavailable =
          packet.within !== undefined &&
          !(await atlas.resolveAddress({ gardenId: packet.within }));
        return reply({
          ...(await atlas.branch(packet.focus, packet.offset, packet.anchors)),
          ...(scopeUnavailable ? { scopeUnavailable: true } : {}),
          revision,
        });
      }
      if (!rowIds && !paged && op !== 'open') await refresh(true);
      if (op === 'map' && packet.windowed && rows.length > 1024) {
        memoryMap ??= indexMap(
          await mapHome(db, scope, shell, rows, hidden, true),
        );
        if (typeof packet.query === 'string')
          return reply({
            hits:
              packet.query.trim() === '#'
                ? {
                    query: packet.query,
                    ...memoryMap.tagIndex(packet.offset, packet.anchors),
                  }
                : memoryMap.search(
                    packet.query,
                    packet.offset,
                    packet.topic,
                    packet.anchors,
                  ),
            revision,
          });
        return reply({
          ...memoryMap.branch(packet.focus, packet.offset, packet.anchors),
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
          windowed: true,
          revision,
          value: { garden: true, title: packet.title },
        });
        return created.error
          ? unavailable()
          : reply({ id: created.commandFocus ?? created.focus });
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
          indexed = memoryMap = listFiles = undefined;
          return reply({ snapshotId });
        }
        const snapshotId = packet.snapshotId;
        const found = await db.get(
          "SELECT d.id FROM dimensions d JOIN cruxes c ON c.id=d.target_id WHERE d.source_id=? AND d.target_id=? AND d.type='growth' AND d.home_id=? AND d.deleted IS NULL AND c.kind='snapshot' AND c.deleted IS NULL AND c.home_id=? AND c.author_id=?",
          [cruxId, snapshotId, scope.homeId, scope.homeId, scope.authorId],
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
        const restore = {
          safety: { cruxId, expected: current.expected },
          target: { cruxId: snapshotId, expected },
        };
        const row = rows[byId(cruxId)];
        if (grafts && !row.builder && !row.fromConnect) await grafts.restore(restore, text, store);
        else await db.restoreGrowthContent(restore, store);
        proposal = undefined;
        notes.delete(cruxId);
        recordUndo([{ op: 'edit', id: cruxId, value: current.text }]);
        if (paged) {
          indexed = memoryMap = listFiles = undefined;
          revision = randomUUID();
        } else await refresh();
        return reply({ id: cruxId, revision });
      }
      const target = cruxId ?? gardenId ?? ids.home;
      if (
        op !== 'open' ||
        (!builtins.has(target) &&
          !(rowIds
            ? visible(target)
            : await (await projection()).visible(target)))
      )
        return unavailable();
      // Keep authorization, route and ancestry in the local API. Its general
      // child query can scan the entire author index to return four rows.
      // Exclude the internal organizer before counting or choosing a cursor,
      // just as atlasPages does. Even a small Home has multiple pages of Apps.
      const windowed = paged || visibleUntil !== undefined || gardenId === ids.apps;
      const page = await db.navigateGarden(
        { gardenId, cruxId, after, limit: windowed ? 0 : 4 },
        scope,
      );
      if (page.status !== 'ready' || page.chain[0]?.id !== homeId)
        return unavailable();
      // The navigation API resolves authorization and ancestry against the
      // live graph. Page only the membership that existed at import start.
      if (windowed && !page.cruxId) {
        const initial =
          !indexed &&
          visibleUntil === undefined &&
          builtins.has(page.garden.id);
        if (!initial) await projection();
        const children = await shellPage(page.garden.id, after ?? '', initial);
        page.items = children.slice(0, 4);
        page.next = children.length > 4 ? page.items[3].id : null;
      }
      if (target === ids.apps && profile && !browserPreview && !packet.browser)
        page.builderApps = await appShelf(db, scope, ids.apps, projection);
      const destination = builtins.get(page.item.id);
      if (destination) page.item.title = destination.title;
      let item = rowIds ? rows[byId(page.item.id)] : null;
      if (!rowIds && !destination) {
        item = await db.get(
          "SELECT description,json_extract(meta,'$.files.type') type,json_extract(meta,'$.files.file') file FROM cruxes WHERE id=? AND author_id=? AND home_id=? AND deleted IS NULL",
          [page.item.id, scope.authorId, scope.homeId],
        );
        if (item?.file === 'note.txt') {
          const expected = await db.fileContentHead(page.item.id);
          const saved = await db.readFileContent(
            { cruxId: page.item.id, path: item.file, expected },
            store,
          );
          item.description = Buffer.from(saved.bytes).toString('utf8');
        }
      }
      item ??= {};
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
        ...(item.file === 'note.txt' && !destination ? { builder: true } : {}),
        teaser: (item.description || '').slice(0, 240),
        type: item.type,
      });
    }
    // Only the owner clock can enter this path. A caller cannot supply a
    // path, provider, destination or approval flag. Rebuild the inventory
    // inside the normal import queue, allowing reads between originals.
    async function copyAdditions(candidate) {
      if (!candidate.valid()) return false;
      let job;
      try {
        const source = await watch.source();
        requireOk(
          source.source === candidate.source && source.root === candidate.root,
        );
        const check = async () => {
          if (service) await service();
          requireOk(candidate.valid());
        };
        job = await migration.inspect(
          dir,
          [pathToFileURL(source.root).href],
          'incoming',
          root,
          capacity,
          undefined,
          check,
          store,
          {
            db,
            capacity,
            scope,
            expectedSource: source.source,
            automatic: true,
          },
        );
        const counts = job.incoming;
        requireOk(
          candidate.valid() &&
            job.watchSource === candidate.source &&
            job.root === candidate.root &&
            job.watchStamp === candidate.stamp &&
            job.automatic &&
            !job.cloud &&
            !job.conflicts &&
            counts &&
            !counts.changed &&
            !counts.missing &&
            !counts.held &&
            counts.added === job.count,
        );
        if (!job.count) {
          await watch.reviewed(job);
          migration.cleanup(dir, job);
          return true;
        }
        requireOk(job.space.available >= job.space.required);
        staged = job;
        // The approval lives in this closure. The persisted automatic marker
        // only tightens source validation and recovery, never authorizes work.
        const reply = await edit(
          { op: 'migrate', windowed: true, id: root, revision },
          {
            get aborted() {
              return !candidate.valid();
            },
          },
          undefined,
          undefined,
          candidate,
        );
        requireOk(!reply.error && !pending && !staged);
      } catch {
        try {
          // A failed receipt write can leave a pending job after reviewed()
          // already replaced the watch. No new approval can enter this queue.
          if (pending === job && job?.automatic && watch.summary()?.automatic)
            await watch.configure(false);
          else await candidate.pause();
        } finally {
          if (job && pending !== job) {
            if (staged === job) staged = null;
            migration.cleanup(dir, job);
          }
        }
      } finally {
        if (paged) dropModel();
      }
      return true;
    }
    return {
      async pollChanges(schedule = (run) => run()) {
        const polls = [watch.poll()];
        if (!pending && !staged)
          polls.push(checks.drive.poll(), checks.dropbox.poll());
        const observed = (await Promise.all(polls)).some(Boolean);
        if (!profile || pending || staged) return observed;
        const status = watch.summary();
        if (!status?.automatic || status.state !== 'changed') return observed;
        // Don't consume a stable pair if a foreground job took the queue.
        return (
          (await schedule(() => {
            if (pending || staged) return false;
            const candidate = watch.candidate();
            return candidate ? copyAdditions(candidate) : false;
          })) || observed
        );
      },
      // Pairing follows the identities in the open database, never the
      // directory name or an identity supplied by an HTTP client.
      profile,
      homeIdentity: shell?.ids.home,
      location,
      agenda: profile && require('./agenda.cjs').createAgenda({ db, profile, graph: calendar, parentId: shell.ids.calendar }),
      conversations:
        profile &&
        require('./gyro-chat.cjs').conversationStore(
          db,
          profile,
          scope,
          shell.ids.gyro,
        ),
      gyroFiles: {
        // Disclose only the effective mode, never a row or the owner's revision.
        chatAccess() {
          if (!profile || access() === 'off') return 'off';
          if (!canFind()) return 'busy';
          return canOrganize() ? 'drafts' : 'search';
        },
        async plan(intent, ticket, picks) {
          if (!canOrganize()) return;
          const expected = revision;
          if (intent.action === 'undo') {
            const change = lastGyroChange(ticket);
            if (!change)
              return {
                error:
                  'No recent Gyro change to undo. Check Library for other changes.',
              };
            return {
              review: change.review,
              command: { op: 'undo', id: root },
              revision,
              ticket,
            };
          }
          const atlas = await projection();
          if (!canOrganize() || revision !== expected) return;
          const result = await require('./gyro-plan.cjs').plan(
            { db, scope, root, shell, atlas, prefs },
            intent,
            picks,
          );
          if (canOrganize() && revision === expected)
            return { ...result, revision };
        },
        async perform(plan, beginWrite) {
          if (!canOrganize() || plan.revision !== revision) return false;
          const reversing = plan.command.op === 'undo';
          const reversingChange = reversing && lastGyroChange(plan.ticket);
          if (reversing && !reversingChange) return false;
          const previous = undo.at(-1);
          const grouped =
            plan.review.action === 'batch' || plan.review.previous === 'batch';
          if (reversing && !(await verifyChange(reversingChange.receipt.after)))
            return false;
          // Recheck inside the owner transaction, after paged rows load and
          // again before COMMIT. Revocation must roll back the whole group.
          const guard = () => {
            requireOk(
              canOrganize() &&
                plan.revision === revision &&
                (!reversing || lastGyroChange(plan.ticket) === reversingChange),
            );
            beginWrite();
          };
          if (!grouped) beginWrite();
          // Same permission checks, index invalidation, Trash and Undo as Files.
          const result = await edit(
            {
              ...plan.command,
              windowed: true,
              revision,
            },
            undefined,
            undefined,
            grouped ? guard : undefined,
          );
          if (result.error) return false;
          const entry = undo.at(-1);
          const change = {};
          // Failure after COMMIT is not permission to retry the edit. Issue
          // a Gyro Undo only for an exact result verified in the projection.
          let receipt;
          try {
            if (!reversing && (!entry || entry === previous))
              return { checkFailed: true };
            receipt = reversing
              ? reversingChange.receipt
              : require('./gyro-receipt.cjs').receipt(plan, entry);
            const expected = reversing ? receipt.reversed : receipt.after;
            if (!(await verifyChange(expected))) return { checkFailed: true };
            change.checkedCount = expected.ids.length;
            // Only return a new public Library identity after verifying the write.
            if (plan.command.op === 'create' && expected.ids.length === 1)
              change.createdId = expected.ids[0];
          } catch {
            return { checkFailed: true };
          }
          if (reversing) return change;
          // Only describe the effect. Keep prior contents and inverse IDs private.
          const { action, name, folder, garden, value } = plan.review;
          const review = {
            action: 'undo',
            previous: action,
            name,
            folder,
            garden,
          };
          if (['rename', 'move', 'duplicate', 'tag', 'untag'].includes(action))
            review.value = value;
          if (!grouped && plan.review.destinationParent)
            review.destinationParent = plan.review.destinationParent;
          if (grouped) {
            const { operation, names } = plan.review;
            Object.assign(review, { operation, names });
            if (value) review.value = value;
          }
          const ticket = randomUUID();
          gyroChanges.set(entry, { ticket, revision, review, receipt });
          return { ...change, ticket };
        },
        draftRevision() {
          return canOrganize() && shell?.capabilities(root, true).canCreate
            ? revision
            : undefined;
        },
        async saveArtifact(url, expected, beginWrite) {
          requireOk(
            canOrganize() &&
              expected === revision &&
              shell?.capabilities(root, true).canCreate,
          );
          // The staging helper owns the only path. Import exactly one original
          // via the normal copy, digest verification and recovery machinery.
          const target = { id: root, windowed: true, browser: true };
          try {
            const inspected = await request({
              ...target,
              op: 'inspect',
              revision,
              value: { urls: [url], folder: 'upload' },
            });
            requireOk(
              !inspected.error &&
                staged?.uploaded &&
                staged.count === 1 &&
                access() === 'drafts' &&
                shell.capabilities(root, true).canCreate,
            );
            staged.gyro = true;
            beginWrite();
            const imported = await request({
              ...target,
              op: 'migrate',
              revision,
            });
            requireOk(!imported.error && !pending && !staged);
          } finally {
            // The source is temporary. Never offer Resume against a vanished file.
            if (staged?.uploaded || pending?.uploaded)
              await request({ ...target, op: 'cancel', revision });
          }
        },
        // Resolve only an exact title inside this Home's live Files tree.
        // Navigation is transient. Owner-side matches never leave this session.
        async locate(name, picks = {}) {
          const expected = revision;
          const allowed = () => profile && canFind() && revision === expected;
          if (!allowed()) return;
          const atlas = await projection();
          if (!allowed()) return;
          const row = await require('./gyro-plan.cjs').exact(
            atlas,
            name,
            false,
            picks.source,
          );
          if (!allowed()) return;
          if (row.error)
            return row.matches ? { ...row, role: 'source', revision } : row;
          const current = await db.get(
            `SELECT 1 FROM cruxes c
             JOIN cruxes r ON r.id=? AND r.home_id=c.home_id AND r.author_id=c.author_id
             WHERE r.deleted IS NULL AND r.kind='garden' AND c.id=? AND c.title=?
               AND c.home_id=? AND c.author_id=? AND c.deleted IS NULL`,
            [root, row.id, row.title, scope.homeId, scope.authorId],
          );
          if (!allowed()) return;
          return current
            ? { focusId: row.id, revision }
            : { error: 'Check the full title in Library.' };
        },
        async find(query) {
          if (!canFind()) return;
          const expected = revision;
          const atlas = await projection();
          const rows = await atlas.gyroTitles(query);
          if (!canFind() || expected !== revision) return;
          if (!rows) return { indexing: true };
          const matches = [];
          for (const row of rows) {
            if (await atlas.visibleOriginal(row.id)) matches.push(row);
          }
          const distinct = await require('./gyro-plan.cjs').distinguish(
            atlas,
            matches,
          );
          if (!canFind() || expected !== revision) return;
          return distinct ? { matches, revision } : { ambiguous: true };
        },
        async open(row, expected, mediaSlot) {
          if (!canFind() || expected !== revision) return;
          const atlas = await projection();
          const current = async () => {
            if (
              !canFind() ||
              revision !== expected ||
              !(await atlas.visibleOriginal(row.id))
            )
              return false;
            const item = await db.get(
              'SELECT title FROM cruxes WHERE id=? AND deleted IS NULL',
              [row.id],
            );
            if (item?.title !== row.title) return false;
            if (row.location) {
              const ancestor = await atlas.gyroAncestor(row);
              if (!ancestor || row.location !== ancestor + ' › ' + row.folder)
                return false;
            }
            return canFind() && expected === revision;
          };
          if (!(await current())) return;
          const head = await db.fileContentHead(row.id);
          const result = await request({
            op: 'preview',
            windowed: true,
            contentOnly: true,
            id: row.id,
            revision: expected,
            mediaSlot,
          });
          if (result.error || result.focus !== row.id || !(await current()))
            return;
          const now = await db.fileContentHead(row.id);
          if (
            !canFind() ||
            expected !== revision ||
            !head ||
            now?.revision !== head.revision ||
            now.root !== head.root
          )
            return;
          return {
            title: row.title,
            text: result.text,
            mediaKind: result.mediaKind,
          };
        },
      },
      imports,
      async tagSource(id, expected) {
        requireOk(
          access() === 'drafts' &&
            expected === revision &&
            typeof id === 'string' &&
            !pending &&
            !staged &&
            visibleUntil === undefined,
        );
        const atlas = await projection();
        requireOk(await atlas.visibleOriginal(id));
        const row = await db.get(
          'SELECT title,meta FROM cruxes WHERE id=? AND author_id=? AND home_id=? AND deleted IS NULL',
          [id, scope.authorId, scope.homeId],
        );
        const meta = JSON.parse(row?.meta || '{}');
        requireOk(meta.files?.file === 'original');
        return { title: row.title, tags: meta.tags || [] };
      },
      async startLibraries(run) {
        requireOk(!libraries.size && profile && shell && service);
        for (const app of require('./media-types.cjs').applications.keys()) {
          libraries.set(
            app,
            await require('./media-library.cjs').mediaLibrary({
              app,
              db,
              profile,
              directory: dir,
              settings,
              projection,
              store,
              shell,
              run,
              revision: () =>
                !pending && visibleUntil === undefined && revision,
            }),
          );
        }
      },
      pairingScope: Object.freeze({
        ...scope,
        deviceParent: shell ? parseAtlasAddress(location('devices'), homeId).cruxId : homeId,
      }),
      openDuringBuild,
      currentRevision: () => revision,
      async noteLinks(text, inline = false) {
        if (!shell || !text?.includes('/garden/')) return {};
        return (await projection()).noteLinks(text, inline);
      },
      async indexSlice() {
        if (indexed && await indexed.indexSlice()) return true;
        if (!grafts || pending || staged || visibleUntil !== undefined) return false;
        return grafts.backfill(store, async id => {
          memoryMap = listFiles = undefined;
          if (indexed && !(await indexed.update([{ op: 'edit', id }], id).catch(() => false)))
            indexed = undefined;
        });
      },
      // The loopback client may inspect one reachable branch. Never accept
      // an arbitrary navigation packet, destination role or a filesystem path.
      async conversationTitles(ids, allowed = () => false) {
        const titles = await (await projection()).conversationTitles(ids);
        return shell ? location.addTitles(ids, titles, allowed) : titles;
      },
      async atlasPage(id, start, context) {
        const atlas = await projection();
        // Resolve a pasted path and read its projection under one owner turn.
        // Never fall back to the default Library for a stale address.
        const exact = context?.address != null;
        const target = exact ? await atlas.resolveLink(context.address) : undefined;
        if (exact) {
          if (!target || (id && target.id !== id)) return { unavailable: true };
          id = target.id;
        }
        const branch = await atlas.branch(id || root, start);
        const focus = branch.window.focus;
        // An unscoped branch may default to Home. An explicit Atlas
        // destination must resolve to the requested identity in this turn.
        if (context && (!shell || (id && focus !== id) ||
            (context.graft != null && context.graft !== shell.ids.apps)))
          return { unavailable: true };
        const detail = await atlas.detail(focus);
        const result = { ...branch, detail, revision };
        if (!context || !shell || !detail) return result;
        const { home, library, apps } = shell.ids;
        const node = branch.nodes.find((item) => item.id === focus);
        const subject = node.version ? node.parentId : focus;
        const parent = node.version ? detail.ancestors.at(-2)?.id : node.parentId;
        const address = focus === home ? { gardenId: home } : {
          gardenId: parent, cruxId: subject, ...(node.version && { growthId: focus }),
        };
        // Use the same membership and version checks as the desktop address bar.
        // A stale shortcut can never turn into permission to launch another item.
        if (!address.gardenId || await atlas.resolveAddress(address) !== focus) return result;
        const path = atlasPath(address);
        const place = {
          home, library, apps,
          address: target?.path ?? path,
          ...(exact && { exact: true }),
          shortcuts: focus === apps ? branch.nodes.filter(n => n.pinned).map(n => n.id) : [],
        };
        if (node.builder === 'app' && !node.version && focus === id &&
            !pending && !staged && visibleUntil === undefined) {
          const via = (exact ? target.context?.graftId : context.graft) === apps;
          const { project } = await builderProjects({
            value: { action: via ? 'launch' : 'read', id: focus },
          }, { db, scope, root, library, apps, projection, request, revision, nameOf });
          if (project?.kind === 'app' && !project.fromConnect &&
              await atlas.visibleWithin(focus, library) &&
              (!via || await atlas.resolveAddress({ ...address, graftId: apps }) === focus)) {
            // A note edit can invalidate the design without removing its Graft.
            // Keep repair separate from runnable pages. Only Edit reads source.
            if (project.repair) {
              if (context.allowRepair) place.repair = { pinned: project.pinned };
            } else {
              const { pages } = require('./BuilderFormat.js').appPages(project.body);
              if (pages) place.app = { pages, pinned: project.pinned };
            }
            if (via && (place.app || place.repair)) {
              place.graft = apps;
              if (!exact) place.address = atlasPath({ ...address, graftId: apps });
            }
          }
        }
        if (context.graft != null && place.graft !== context.graft)
          return { unavailable: true };
        return { ...result, place };
      },
      // Use the regular Files placement, revision, projection and undo path.
      // The owner queues this operation alongside all other local writes.
      async receiveShared(title, bytes, active) {
        const reviewed = revision;
        const valid = () =>
          !!profile &&
          !pending &&
          !staged &&
          visibleUntil === undefined &&
          reviewed === revision &&
          active() === true;
        if (
          !valid() ||
          !(bytes instanceof Uint8Array) ||
          !require('./shared-folder.cjs').shareable(title, bytes.length)
        )
          return false;
        const result = await edit({
          op: 'create',
          windowed: true,
          browser: true,
          id: root,
          revision,
          value: { title, [sharedOriginal]: { bytes: Buffer.from(bytes), valid } },
        });
        return !result.error && !!result.focus;
      },
      // One reviewed original, never a note, an old version or a folder.
      async visitOriginal(cruxId, reviewed, name, size, stream = false) {
        if (reviewed !== revision || visibleUntil !== undefined) return;
        const atlas = await projection();
        const item = await atlas.detail(cruxId);
        if (
          !item ||
          item.garden ||
          item.note ||
          item.version ||
          item.file !== 'original' ||
          item.title !== name ||
          item.size !== size ||
          !(await atlas.visibleOriginal(cruxId))
        )
          return;
        const expected = await db.fileContentHead(cruxId);
        if (!expected) return;
        const selection = { cruxId, expected, path: 'original' };
        if (stream) {
          const { entry } = await db.lookupFileContent(selection, store.visit);
          if (entry.size !== size || !(await atlas.visibleOriginal(cruxId)))
            return;
          const head = await db.fileContentHead(cruxId);
          if (revision !== reviewed || visibleUntil !== undefined ||
              head?.root !== expected.root || head.revision !== expected.revision)
            return;
          // Only immutable object I/O runs outside the owner queue.
          return {
            fingerprint: entry.fingerprint,
            verify: (check) => store.verify(entry, check),
            read: (start = 0, end = size - 1) => store.mediaRange(entry, start, end),
          };
        }
        const { bytes } = await db.readFileContent(selection, store.visit);
        if (
          !bytes ||
          bytes.length !== size ||
          !(await atlas.visibleOriginal(cruxId))
        )
          return;
        const head = await db.fileContentHead(cruxId);
        if (
          revision === reviewed &&
          head?.root === expected.root &&
          head?.revision === expected.revision
        )
          return bytes;
      },
      async readableOriginal(id, expected, describe) {
        if (!(await this.previewVisible(id, expected))) return;
        const atlas = await projection();
        const detail = await atlas.detail(id);
        if (!detail || detail.garden || detail.version || detail.note || detail.file !== 'original') return;
        const { title, size } = detail;
        if (!Number.isSafeInteger(size) || size < 1) return;
        if (officeKind(title) && size <= 8 * 1024 ** 2) {
          // Office documents expose only isolated text extraction. No macro,
          // attachment or embedded resource reaches the device.
          if (!describe) return;
          const text = await documentText(atlas, id, title, size, expected);
          if (typeof text === 'string' && await this.previewVisible(id, expected))
            return { kind: 'document', text };
          return;
        }
        const kind = mediaKind(title);
        const ext = path.extname(title).toLowerCase();
        const image = new Map([['.jpg', 'jpeg'], ['.jpeg', 'jpeg'], ['.png', 'png'], ['.webp', 'webp']]);
        if (!kind || (kind === 'pdf' && size > 64 * 1024 ** 2) ||
            (kind === 'image' && (!image.has(ext) || size > 32 * 1024 ** 2))) return;
        const source = await this.visitOriginal(id, expected, title, size, true);
        if (!source) return;
        const prefix = await store.mediaPrefix({ size, fingerprint: source.fingerprint });
        if (!prefix || !require('./media-original.cjs').accepts(title, prefix, size)) return;
        const mime = kind === 'pdf' ? 'application/pdf' : kind === 'image'
          ? 'image/' + image.get(ext) : require('./media-types.cjs').candidate(title);
        if (mime && await this.previewVisible(id, expected))
          return { kind, mime, size, read: source.read };
      },
      async previewVisible(cruxId, expected) {
        if (visibleUntil !== undefined || expected !== revision) return false;
        return (await projection()).visibleOriginal(cruxId);
      },
      async browserPreview(cruxId, expected, { document = false, phone = false } = {}) {
        // Reuse Atlas visibility, head checks and bounded reads. Never pass
        // the inspector itself, or let the HTTP client choose an operation.
        const { result } = await route(
          { v: 1, id: 1, op: 'atlasPreview', cruxId, revision: expected },
          true,
        );
        const detail = result.detail;
        if (!detail || result.revision !== expected || revision !== expected)
          return null;
        // Never add a new owner reader to the paired-device projection
        // implicitly. The phone gets only the two bounded preview shapes.
        if (phone) {
          if (document || !(await this.previewVisible(cruxId, expected))) return null;
          return textOrImagePreview(detail);
        }
        if (officeKind(detail.title) && detail.size > 0 &&
            detail.size <= 8 * 1024 ** 2 && visibleUntil === undefined) {
          const atlas = await projection();
          if (!(await atlas.visibleOriginal(cruxId))) return null;
          if (!document) return { document: true };
          try {
            const text = await documentText(
              atlas, cruxId, detail.title, detail.size, expected,
            );
            return visibleUntil === undefined ? { text } : null;
          } catch {
            return {};
          }
        }
        if (document) return null;
        // A preview only describes playable originals. Do not open a native
        // reader, send a path or load the entire movie on selection.
        const kind = mediaKind(detail.title);
        if ((kind === 'audio' || kind === 'video') && detail.size > 0 &&
            Number.isSafeInteger(detail.size) && visibleUntil === undefined) {
          const atlas = await projection();
          if (!(await atlas.visibleOriginal(cruxId))) return null;
          const head = await db.fileContentHead(cruxId);
          if (!head) return null;
          const { entry } = await db.lookupFileContent(
            { cruxId, expected: head, path: 'original' }, store.visit,
          );
          if (entry.size !== detail.size) return null;
          const mime = await require('./media-types.cjs').mediaType(
            detail.title, entry.size, undefined, store, entry.fingerprint,
          );
          const current = await db.fileContentHead(cruxId);
          if (current?.root !== head.root || current?.revision !== head.revision ||
              visibleUntil !== undefined || !(await atlas.visibleOriginal(cruxId)) ||
              revision !== expected) return null;
          return mime?.startsWith(kind + '/') ? { media: { kind, mime, size: entry.size } } : {};
        }
        return textOrImagePreview(detail);
      },
      async browserWrite(msg, ticket, action, device) {
        const entries =
          browserHistory?.ticket === ticket &&
          browserHistory?.device === device &&
          browserHistory?.revision === revision
            ? browserHistory.entries
            : new WeakMap();
        const reversing = msg.op === 'undo';
        const replay = reversing || msg.op === 'redo';
        const [from, to] = reversing ? [undo, redo] : [redo, undo];
        if (msg.revision !== revision || (replay && (pending || staged)))
          return null;
        const label = replay ? entries.get(from.at(-1)) : action;
        if (!label) return null;
        const previous = to.at(-1);
        const result = deliver(
          await request(replay ? { ...msg, id: root } : msg),
        );
        if (result.error || result.progress) return result;
        const entry = to.at(-1);
        if (entry?.length && entry !== previous) entries.set(entry, label);
        browserHistory = { ticket: randomUUID(), device, revision, entries };
        return {
          ...result,
          history: {
            ticket: browserHistory.ticket,
            undo: entries.get(undo.at(-1)),
            redo: entries.get(redo.at(-1)),
          },
        };
      },
      async browserContext(input) {
        if (!paged) return request({ op: 'read', browser: true });
        try {
          dropModel();
          const ids = [
            shell.ids.library,
            input.id,
            input.parent,
            input.to,
          ].filter((x) => typeof x === 'string' && x.length <= 128);
          const subset = await editContext(
            db,
            scope,
            root,
            ids.map((id) => ({ id })),
          );
          await refresh(true, subset);
          return answer(root);
        } finally {
          dropModel();
        }
      },
      request: async (...args) => deliver(await request(...args)),
      deliver,
      navigate,
      gyro,
      close: async () => {
        await Promise.all(
          [...libraries.values()].map((library) => library.stop()),
        );
        tagAccess.abort();
        rule.reset();
        try {
          try {
            checks.drive.forget();
            checks.dropbox.forget();
            await watch.close();
            if (staged?.cloud && !pending)
              await migration.discardDraft(db, dir, staged.job);
          } finally {
            await db.close();
          }
        } finally {
          store.close();
        }
      },
    };
  } catch (e) {
    store?.close();
    await db.close();
    throw e;
  }
}
async function serve(owner) {
  // Keep a single writer. A one-way pause may arrive before the current
  // request replies, even in the same input chunk as the migrate command.
  const lines = createInterface({ input: process.stdin });
  let transfer,
    failure,
    importing = false;
  let response = Promise.resolve();
  let quitAlerts = false;
  let requestedAt;
  const replyToNavigation = async (packet, task) => {
    const navigation = await task.catch(() => ({
      v: 1,
      id: packet.id,
      result: { status: 'error' },
    }));
    process.stdout.write(JSON.stringify({ navigation }) + '\n');
  };
  try {
    for await (const line of lines) {
      const msg = JSON.parse(line);
      // Display commands exist only on the private pipe. Keep them out
      // of the Files queue, including during a long migration.
      if (msg.tvGardens) {
        owner.tvGardens?.(msg.tvGardens);
        continue;
      }
      if (msg.visitLink) {
        owner.visitLink?.(msg.visitLink);
        continue;
      }
      if (msg.visitDisplay) {
        const visitDisplay = owner.visitDisplay?.(msg.visitDisplay);
        if (visitDisplay) process.stdout.write(JSON.stringify({ visitDisplay }) + '\n');
        continue;
      }
      // Only FileSession can request the final snapshot over its private pipe.
      // Do not act until EOF, after all in-flight work finishes.
      if (msg.op === 'quitAlerts') {
        quitAlerts = true;
        requestedAt = msg.requestedAt;
        continue;
      }
      // Chat has its own numbered replies. Do not hold the navigation or
      // Files writer queue while a local model is generating tokens.
      if (msg.chat && owner.chat) {
        const id = msg.chat.id;
        if (Number.isSafeInteger(id)) {
          const emit = (part) =>
            process.stdout.write(
              JSON.stringify({ chat: { id, ...part } }) + '\n',
            );
          void owner
            .chat(msg.chat, emit)
            .then((result) => emit({ ...result, done: true }));
        }
        continue;
      }
      // This best-effort update uses the owner's normal writer queue. It
      // never consumes a Files reply or blocks transfer controls on import.
      if (msg.op === 'mediaProgress') {
        // Home drains the queue before closing the database.
        void owner.request(msg).catch(() => {});
        continue;
      }
      if (msg.op === 'pause') {
        if (transfer && transfer.revision === msg.revision)
          transfer.control.abort();
        continue;
      }
      // A tagged reply can pass a waiting map or Files request only when
      // the owner explicitly admits this destination during preparation.
      if (msg.navigation && !importing) {
        const early = owner.openDuringBuild?.(msg.navigation);
        if (early) {
          await replyToNavigation(msg.navigation, early);
          continue;
        }
      }
      // Qt sends only one foreground Files command, separately from the
      // tagged import reply. Navigation already has its own request IDs.
      if (
        !importing ||
        !owner.concurrent ||
        !(
          msg.navigation ||
          msg.op === 'read' ||
          msg.op === 'edit' ||
          (msg.op === 'preview' && msg.contentOnly && msg.windowed)
        )
      )
        await response;
      if (failure) break;
      if (msg.navigation && owner.navigate) {
        const reply = replyToNavigation(
          msg.navigation,
          owner.navigate(msg.navigation),
        );
        if (importing || !owner.concurrent) await reply;
        else response = reply;
        continue;
      }
      if (msg.op === 'gyro') {
        process.stdout.write(
          JSON.stringify(await owner.gyro(msg.value, msg.revision)) + '\n',
        );
        continue;
      }
      if (importing && owner.concurrent) {
        const read = await owner.request(msg);
        process.stdout.write(JSON.stringify(read) + '\n');
        continue;
      }
      importing = msg.op === 'inspect' || msg.op === 'migrate';
      if (msg.op === 'migrate' || msg.op === 'checkCopies')
        transfer = { revision: msg.revision, control: new AbortController() };
      response = owner
        .request(msg, transfer?.control.signal, (rechecking) =>
          process.stdout.write(JSON.stringify({ rechecking }) + '\n'),
        )
        .then((reply) => {
          if (importing && msg.background) reply.importResult = msg.op;
          importing = false;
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
    const times = await owner.close(quitAlerts && !failure, requestedAt);
    if (quitAlerts && Array.isArray(times))
      process.stdout.write(JSON.stringify({ quitAlerts: times }) + '\n');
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
