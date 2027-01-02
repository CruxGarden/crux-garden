// Both transports share the same LocalGraphRuntime and revision sequence.
// Only the private Qt pipe accepts native file paths and migration commands.
const { createServer } = require('node:http');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { symbolFor } = require('./home-graph.cjs');
const { openFiles, serve } = require('./file-owner.cjs');
const { visitHistory, maxVisitBytes } = require('./visit-history.cjs');

function snapshot({ rows, revision, focus, shelf }, paired = false) {
  const items = [];
  for (const row of rows) {
    let ancestor = row;
    while (ancestor && !ancestor.trashed) ancestor = rows[ancestor.parent];
    if (ancestor) continue;
    const note = row.file === 'note.txt';
    items.push({
      id: row.id,
      parent: rows[row.parent]?.id ?? null,
      title: row.title,
      symbol: symbolFor(row),
      garden: row.garden,
      modifiable: row.modifiable === true,
      canCreate: row.canCreate === true,
      ...(row.star && { star: true }),
      // Only native phone readers need this hint to offer a preview.
      ...(paired && row.file === 'original' && !row.garden && { original: true }),
      text: note ? row.description : undefined,
      tags: row.tags,
    });
  }
  return { revision, items, focus, shelf };
}

// A phone draws six neighbors at a time. Keep branch ordering and references
// authoritative even when links cross a folder boundary.
function compactAtlas({ nodes, edges, window, detail, revision, place }, paired) {
  const focus = window.focus;
  const current = nodes.find((n) => n.id === focus);
  const links = edges
    .filter((e) => !e.placement && (e.src === focus || e.dst === focus))
    .map((e) => (e.src === focus ? e.dst : e.src));
  const ids = [...new Set([current.parentId, ...links, ...window.ids])].filter(
    (id) => id && id !== focus,
  );
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const items = [focus, ...ids].flatMap((id) => {
    const row = byId.get(id);
    if (!row) return [];
    return [
      {
        id,
        title: row.title,
        parent: row.parentId,
        garden: row.garden,
        modifiable: false,
        canCreate: false,
        ...(paired && id === focus && detail.file === 'original' && !detail.version && { original: true }),
        symbol: symbolFor(row),
        linked: links.includes(id),
        ...(row.linkedAddress && { linkedAddress: row.linkedAddress }),
        tags: row.tags,
        openable: !row.version && (!row.role || row.role === 'library'),
      },
    ];
  });
  const {
    location,
    ancestors,
    created,
    updated,
    mimeType,
    modified,
    size,
    type,
    children,
    descendants,
    album,
    captured,
    tracks,
    role,
    note,
    version,
  } = detail;
  return {
    revision,
    ...(place && { place }),
    ...(paired && { supportsFavorites: true }),
    focus,
    items,
    detail: {
      location,
      // Keep the same nearest three folders as desktop without forwarding
      // the full inspector, notes or any future fields on a folder.
      ancestors: ancestors.slice(-3).map(({ id, title }) => ({ id, title })),
      created,
      updated,
      mimeType,
      modified,
      size,
      type,
      children,
      descendants,
      album,
      captured,
      tracks,
      role,
      note: !!note,
      version: !!version,
    },
    shelf: {
      start: window.start,
      total: window.total,
      ids: window.ids,
      limit: 24,
    },
  };
}

async function browserCommand(owner, input, tag, shelf, ticket, device) {
  if (!input && tag === '"' + owner.currentRevision() + '"') return [304];
  const windowed = !!shelf;
  async function selectedNote(reply) {
    const data = snapshot(reply, !!device);
    // A shelf read may focus the containing folder while the client reads
    // one of its notes. A write returns the edited item as the new focus.
    const selected = data.items.find((row) => row.id === ((!input && shelf?.id) || data.focus));
    if (windowed && selected?.text?.includes('/garden/'))
      Object.assign(selected, await owner.noteLinks(selected.text));
    return data;
  }
  async function write(msg) {
    const reply = ticket
      ? await owner.browserWrite(msg, ticket, input.op, device)
      : await owner.request(msg);
    if (!reply || reply.progress) return [409];
    if (reply.error) return [422];
    const data = await selectedNote(reply);
    if (ticket && reply.history) data.history = reply.history;
    return [200, data];
  }
  if (input?.op === 'undo' || input?.op === 'redo') {
    if (
      !ticket ||
      !windowed ||
      Object.keys(input).length !== 2 ||
      typeof input.revision !== 'string'
    )
      return [400];
    return write({
      op: input.op,
      revision: input.revision,
      windowed: true,
      browser: true,
    });
  }
  const state =
    input && windowed
      ? await owner.browserContext(input)
      : await owner.request({
          op: 'read',
          windowed,
          browser: windowed,
          shelf,
          revision: owner.currentRevision(),
        });
  if (state.progress) return [200, { progress: state.progress }];
  if (!input && shelf?.reveal && !state.shelf?.revealed) return [404];
  if (!input) return [200, await selectedNote(state)];
  if (['move', 'trash', 'restore', 'rename', 'syncTags', 'star'].includes(input.op)) {
    // Re-resolve both ends against this revision. Restore never takes a
    // destination, and cannot toggle a visible Crux back into Trash.
    const { op, id, parent, revision } = input;
    if (![id, parent, revision].every((x) => typeof x === 'string'))
      return [400];
    if (revision !== state.revision || state.migration) return [409];
    const { items } = snapshot(state);
    const row = state.rows.find((r) => r.id === id);
    if (
      !row?.modifiable ||
      row.trashed !== (op === 'restore') ||
      state.rows[row.parent]?.id !== parent ||
      !items.some((item) => item.id === parent)
    )
      return [404];
    let value;
    if (op === 'move') {
      if (
        input.to === parent ||
        !items.some((item) => item.id === input.to && item.canCreate)
      )
        return [400];
      value = input.to;
    }
    if (op === 'star') {
      if (!windowed || typeof input.favorite !== 'boolean') return [400];
      if (input.favorite === !!row.star) return [409];
    }
    if (op === 'syncTags') {
      if (typeof input.text !== 'string' || input.text.length > 32767)
        return [400];
      value = {
        labels: input.text
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      };
    }
    if (op === 'rename') {
      if (
        typeof input.title !== 'string' ||
        !input.title.trim() ||
        input.title.length > 120
      )
        return [400];
      value = { title: input.title };
    }
    return write({
      windowed,
      browser: windowed,
      op: op === 'restore' ? 'trash' : op,
      id,
      revision,
      expectedParent: parent,
      value,
    });
  }
  if (
    !['create', 'edit'].includes(input.op) ||
    typeof input.id !== 'string' ||
    typeof input.text !== 'string' ||
    input.text.length > 12000
  )
    return [400];
  if (
    input.revision !== state.revision ||
    (state.migration && input.op !== 'edit')
  )
    return [409];
  const target = snapshot(state).items.find((i) => i.id === input.id);
  if (!target) return [404];
  let value = input.text;
  if (input.op === 'create') {
    if (
      !target.canCreate ||
      typeof input.title !== 'string' ||
      !input.title.trim() ||
      input.title.length > 120 ||
      typeof input.garden !== 'boolean' ||
      (input.garden && input.text)
    )
      return [400];
    value = {
      title: input.title,
      garden: input.garden,
      description: input.text,
    };
  } else if (target.text === undefined) return [400];
  return write({
    windowed,
    browser: windowed,
    op: input.op,
    id: target.id,
    revision: state.revision,
    value,
  });
}

function serialQueue() {
  let tail = Promise.resolve();
  function run(task) {
    const reply = tail.then(task);
    tail = reply.catch(() => {});
    return reply;
  }
  return { run, idle: () => tail };
}

async function startHome(
  runtime,
  directory,
  {
    progress,
    access,
    changed = () => {},
    devicesChanged,
    calendarChanged,
    demo = false,
    device = false,
    expectedProfile,
    person,
    tvHome,
    meetingFile,
    forwarderBinary,
    serviceFile,
    secondServiceFile,
    offerDisplay,
    offerLink,
    offerGardens,
    loopbackPairing = false,
    scheduleFolderCheck = setInterval,
    localInference,
    readKiwix,
    managedLocal,
    personalOpenAI,
    account,
    building,
    dropboxClient,
    dropboxSignIn,
    driveClient,
    driveSignIn,
    oneDriveSignIn,
  } = {},
) {
  const assets = new Map(
    Object.entries({
      '/': ['index.html', 'text/html; charset=utf-8'],
      '/home.js': ['home.js', 'text/javascript'],
      '/home.css': ['home.css', 'text/css'],
      '/mark.png': ['mark.png', 'image/png'],
      '/face.ttf': ['face.ttf', 'font/ttf'],
      '/title.ttf': ['title.ttf', 'font/ttf'],
    }).map(([route, [file, type]]) => [
      route,
      [readFileSync(join(runtime, 'web', file)), type],
    ]),
  );
  // Reads and note saves take turns between import operations. No concurrent
  // graph writes, nested owner transactions or unsynchronized TEMP-table use.
  let queue = null;
  let automatic = false;
  async function service() {
    if (queue?.length) await queue.shift()();
  }
  const deviceDropbox = !!dropboxSignIn?.device;
  const {
    deviceDropboxSession,
    dropboxSession,
  } = require('./cloud-signin.cjs');
  const connection =
    dropboxSignIn && !demo
      ? (deviceDropbox ? deviceDropboxSession : dropboxSession)(
          dropboxSignIn,
          changed,
        )
      : undefined;
  let lastPrompt, qr;
  const driveConnection = driveSignIn
    ? require('./cloud-signin.cjs').driveSession(driveSignIn, changed)
    : undefined;
  const oneDriveConnection =
    oneDriveSignIn && !demo
      ? require('./onedrive-signin.cjs').oneDriveSession(
          oneDriveSignIn,
          changed,
        )
      : undefined;
  // A claimed library cannot fall back to an unprofiled service if the
  // launcher omits its private profile credentials.
  if (!person && require('./people.cjs').requiresUnlock(directory))
    throw Error('Unlock your profile.');
  let closing = false;
  function unlocked() {
    try {
      return !closing && (!person || person.active());
    } catch {
      // A missing or unavailable profile index cannot authorize a request.
      return false;
    }
  }
  if (person && (!unlocked() || (expectedProfile && person.expected && expectedProfile !== person.expected)))
    throw Error('Unlock your profile.');
  expectedProfile ??= person?.expected;
  const rights = person?.profile();
  const supervised = rights?.role === 'child';
  if (rights && !rights.ai) {
    access = () => 'off';
    localInference = managedLocal = personalOpenAI = undefined;
  }
  // A paired device learns its own display preferences, never other names
  // or an administrator list without the separate Conversations grant.
  function pairedSettings() {
    const {id,role,homeName,mood,ai,external,shared,homeChat} = person.profile();
    return {id,role,homeName,mood,ai,external,shared,homeChat};
  }
  const tv = tvHome === undefined || person?.original === false
    ? undefined
    : require('./tv-profile.cjs').tvProfile(tvHome, directory, expectedProfile);
  const owner = await openFiles(
    runtime,
    directory,
    progress,
    access,
    demo,
    service,
    dropboxClient,
    connection,
    driveClient,
    driveConnection,
    (active) => {
      building?.(active);
      if (!active) scheduleIndex();
    },
    tv ? tv.expected : expectedProfile,
    undefined,
    oneDriveConnection,
  );
  // Confirm the saved identity before publishing either transport or
  // allowing the first Home page to count towards OS update health.
  try {
    tv?.confirm(owner.profile);
    person?.confirm(owner.profile,owner.homeIdentity);
  } catch (error) {
    await owner.close();
    throw error;
  }
  // Device grants live outside SQLite. Serialize their changes independently
  // so revocation can overtake a slow inspection, search or import. The last
  // permission check in send() must see that change before any data leaves.
  const storage = serialQueue();
  const run = storage.run;
  // Backups work independently of the AI policy. Only an explicitly
  // cloud-enabled personal desktop can hand the session to Gyro.
  const personal = !demo && !device && owner.profile;
  const projects = !supervised && personal && !tv
    ? require('./builder-visit.cjs').projectVisits(owner, changed) : null;
  const jam = !supervised && personal && !tv ? require('./builder-jam.cjs').createJam() : null;
  const forwarder = !supervised && personal && !tv
    ? require('../../../tools/home-runtime/visit-forwarder.cjs').createForwarder(forwarderBinary)
    : undefined;
  const roomService = !supervised && personal && !tv
    ? require('../../../tools/home-runtime/visit-service.cjs').createService(serviceFile ?? (secondServiceFile !== undefined ? null : undefined))
    : undefined;
  // A managed setup must explicitly opt in to both addresses.
  const secondService = !supervised && personal && !tv
    ? require('../../../tools/home-runtime/visit-service.cjs').createService(
        secondServiceFile ?? (serviceFile !== undefined ? null : undefined))
    : undefined;
  const displays = !supervised && personal && !tv && require('./visit-display.cjs').visitDisplays(offerDisplay, loopbackPairing);
  // Only the installed TV's private child pipe can operate a shared remote.
  // It never creates personal contacts, a viewer URL or a LAN listener.
  const remote = !demo && !supervised && (tv || (tvHome && person?.original === false)) && device && offerDisplay && offerLink
    ? require('./visit-lan.cjs').television(offerLink, offerDisplay, loopbackPairing)
    : undefined;
  const gardens = remote && offerGardens
    ? require('./tv-gardens.cjs').tvGardens(tv ? tvHome : directory, owner.profile, offerGardens)
    : undefined;
  const contacts = personal && !tv && require('./visit-contacts.cjs').visitContacts(
    directory, owner.profile, require('./visit-meeting.cjs').familyMeeting(meetingFile), displays, supervised, person?.visitContacts,
  );
  if (displays) {
    assets.set('/visit-display', [readFileSync(join(runtime, 'web', 'display.html')), 'text/html; charset=utf-8']);
    assets.set('/display.js', [readFileSync(join(runtime, 'web', 'display.js')), 'text/javascript']);
  }
  if (personal) account ??= require('./home-account.cjs').homeAccount(undefined, Date.now, person?.bindAccount);
  const vault = personal && require('./home-protection.cjs').protection({
    account, directory, runtime, ai: !!personalOpenAI,
    member: !!rights && rights.role !== 'admin',
    linked: person?.linked,
  });
  const chat = require('./gyro-chat.cjs').chatSession(
    owner.conversations,
    () => !!owner.conversations && ['search', 'drafts'].includes(access?.()),
    run,
    localInference,
    owner.tagSource,
    owner.gyroFiles,
    owner.imports,
    !demo && owner.profile && personalOpenAI,
    !demo && owner.profile && managedLocal,
    personal && personalOpenAI && account,
  );
  const originals = require('./original-reader.cjs').originalReader(owner, betweenItems);
  const gyro = require('./gyro-companion.cjs');
  const companion = gyro.withLocations(gyro.companion({ chat, owner, run, changed }),
    { person, owner, run, chat, areaAllowed });
  const offline = require('./offline-reader.cjs').reader(readKiwix);
  const grants = serialQueue();
  function betweenItems(task) {
    if (!queue) return run(task);
    if (queue.length >= 64)
      return Promise.reject(Error('Too many pending requests.'));
    return new Promise((resolve, reject) => {
      queue.push(async () => {
        try {
          resolve(await task());
        } catch (e) {
          reject(e);
        }
      });
    });
  }
  function request(msg, signal, rechecking) {
    const task = async () => {
      const reply = await owner.request(msg, signal, rechecking);
      if (!msg.browser && reply.rows && owner.profile) {
        const saved = owner.imports.rule.summary();
        if (saved) reply.oneDriveRule = saved;
      }
      // The short-lived code is only for the private native command pipe.
      // HTTP, paired clients, topic history and callbacks never receive it.
      if (
        !msg.browser &&
        reply.oneDriveState === 'waiting' &&
        (msg.op === 'read' || msg.op === 'connectOneDrive')
      )
        reply.oneDrivePrompt = oneDriveConnection?.prompt;
      if (
        deviceDropbox &&
        connection &&
        !msg.browser &&
        reply.rows &&
        owner.profile
      ) {
        reply.dropboxDevice = true;
        const prompt = connection.prompt;
        if (prompt !== lastPrompt) {
          lastPrompt = prompt;
          qr =
            prompt &&
            require('../../../tools/home-runtime/signin-qr.cjs')(
              prompt.authorizationUrl,
            );
        }
        if (
          prompt &&
          ['read', 'connectDropbox', 'submitDropbox'].includes(msg.op)
        )
          reply.dropboxPrompt = {
            attempt: prompt.attempt,
            expiresAt: prompt.expiresAt,
            qr,
          };
      }
      scheduleIndex();
      return reply;
    };
    if (
      msg.op === 'read' ||
      (automatic &&
        !msg.browser &&
        msg.op === 'watchAuto' &&
        msg.value?.enable === false) ||
      msg.op === 'edit' ||
      msg.op === 'mediaProgress' ||
      (msg.op === 'preview' && msg.windowed && msg.contentOnly)
    )
      return betweenItems(task);
    if (queue)
      return Promise.resolve({ error: 'Finish the active import first.' });
    if (!['inspect', 'migrate', 'checkCopies'].includes(msg.op))
      return run(task);
    // A queued read can outlive the grant used to build the import reply.
    return importTask(task).then(owner.deliver);
  }
  function importTask(task) {
    queue = [];
    return run(async () => {
      try {
        return await task();
      } finally {
        const remaining = queue;
        queue = null;
        for (const read of remaining) await read();
      }
    });
  }
  // Only the browser can delegate selected appliances. Qt credentials stay
  // private, and neither Calendar nor Files grants any physical controls.
  const lights = !demo && owner.profile && require('./smart-lights.cjs').createLights();
  const browserLights = lights && require('./smart-lights.cjs').createLights({ requireReview: true });
  // One signal per committed change, with no schedule data. Only a local
  // authenticated browser can subscribe. Readers always recheck the owner.
  const calendarListeners = new Set();
  function wakeCalendar() {
    for (const listener of calendarListeners)
      if (!listener.destroyed && !listener.writableNeedDrain) listener.write('\n');
  }
  async function household(area, value, transport = lights, calendarAllowed, scope, includeReminders = false) {
    if (!lights || !value || typeof value.op !== 'string')
      return { error: 'Open your Home profile first.' };
    try {
      if (area === 'agenda') {
        // Qt already receives its own snapshot. Web and paired writes
        // prompt a fresh read over the private process pipe, without titles.
        const result = await betweenItems(() => owner.agenda.run(
          value, calendarAllowed, () => {
            wakeCalendar();
            if (transport === browserLights) calendarChanged?.();
          },
        ));
        if (value.op === 'tick') {
          const deadline = ({ id, at, due }) => ({ id, at, due });
          const timers = result.items.filter(item => item.timerSeconds).map(deadline);
          // Only Qt and the opted-in local tab need reminder deadlines.
          // Background reads never include titles or history.
          const reminders = transport === lights || includeReminders ? result.items
            .filter(item => item.kind === 'reminder' && !item.timerSeconds).map(deadline) : [];
          return { count: result.due.length,
            ...(timers.length ? { timerAt: timers[0].at, timers } : {}),
            ...(reminders.length ? { reminders } : {}) };
        }
        return result;
      }
      if (area === 'lights') return await transport.run(value, scope);
    } catch (error) {
      return { error: error?.safeMessage || (area === 'lights'
        ? 'Check the Home Assistant address, access token and connection.'
        : 'Could not update the schedule. Please try again.') };
    }
    return { error: 'Unsupported action.' };
  }
  // A message alone cannot invoke an agent. Membership is resolved
  // by the owner and cannot be selected by a paired or connected device.
  let shared;
  // Supervised profiles can revisit their own local messages. Contact
  // approval and group permissions remain separate from this history.
  const personalClient = phone => !!personal && !tv && !phone;
  // A location is an identity, never a capability. Evaluate the same live
  // restrictions for discovery and for a conversation at a private panel.
  function areaAllowed(area, phone) {
    if (area === 'agenda') return !phone || phone.calendarAllowed();
    if (area === 'lights') return !phone || !!phone.appliances?.allowed();
    if (area === 'shared') return !!rights?.shared && (!phone || phone.sharedAllowed());
    if (area === 'people') return !!person && (!phone || phone.peopleAllowed());
    if (area === 'offline') return !phone || phone.booksAllowed();
    if (area === 'devices' || area === 'account') return !phone;
    if (area === 'visits') return personalClient(phone);
    return true;
  }
  function locations() {
    return owner.location.directory?.(area => areaAllowed(area)) ?? {};
  }
  async function localPeople(area, value, allowed, gyroAllowed, source, phone) {
    const valid = () => !!person?.active() && (!allowed || allowed());
    const unavailable = {error:'Unlock your profile.'};
    if (!valid() || !value || Array.isArray(value)) return unavailable;
    if (area === 'scopedGyro' && !rights.ai) return {error:'AI is off.'};
    if (area === 'scopedGyro' && !allowed && ['list','topic','send'].includes(value.op))
      return companion(value, undefined, valid);
    if (area === 'people') {
      if (['preferences','profile','manage','addProfile','approveContact'].includes(value.op)) {
        if (value.op==='approveContact') {
          if (source?.id !== 'browser' || !supervised || !contacts) return unavailable;
          const [status, result] = await contacts({op:'list'});
          if (status!==200 || !result.items.some(item=>item.id===value.contact) || !valid())
            return {error:'Choose a saved person.'};
        }
        return person.settings(value);
      }
      if (value.op==='agents' || value.op==='ask') {
        const access=()=>rights.ai && valid() && (!gyroAllowed || gyroAllowed());
        if (value.op==='agents') return {agents:access() ? chat.agents() : []};
        return person.ask(value,chat,access);
      }
      const {scope}=value;
      if (scope===undefined && value.op!=='list') return person.chat(value,undefined,source);
      if (scope!==undefined && (typeof scope!=='string' || !scope || scope.length>128))
        return {error:'Choose a location in Atlas.'};
      try {
        return await betweenItems(async () => {
          if (!valid()) return unavailable;
          const ids=scope===undefined ? person.locations(value.page) : [scope];
          const titles=ids.length ? await owner.conversationTitles(ids, area => areaAllowed(area, phone)) : new Map();
          return valid() ? person.chat(value,titles,source) : unavailable;
        });
      } catch {
        return {error:'Choose a location in Atlas.'};
      }
    }
    if (area !== 'shared' || !rights.shared) return unavailable;
    shared ??= require('./shared-folder.cjs').openSharedFolder({runtime,directory:person.shared});
    try {
      const folder = await shared;
      if (!allowed && ['originals', 'shareFile', 'copyFile'].includes(value.op)) {
        if (uploading || queue) return {error:'Finish the current transfer first.'};
        const transfer = require('./shared-transfer.cjs').sharedTransfer;
        const result = await run(() => transfer({owner,folder,input:value,person:person.me,valid}));
        if (result.ok && value.op === 'copyFile') changed();
        return result;
      }
      return valid() ? await folder.run(value,person.me,valid) : unavailable;
    } catch {
      return {error:'Shared is unavailable.'};
    }
  }
  const key = randomBytes(32).toString('hex');
  let origin;
  let uploading = false;
  async function handle(req, res, phone) {
    const path = req.url.split('?')[0];
    const calendar = phone && path === '/api/agenda';
    const controls = phone && path === '/api/lights';
    const original = path === '/api/original';
    const preview = phone && path === '/api/preview';
    const versions = path === '/api/note-version';
    const gyroRequest = path === '/api/gyro';
    const booksRequest = path === '/api/offline';
    const localApp = path === '/api/atlas-app';
    const phoneDrop = phone && req.url === '/api/drop' && req.method === 'POST';
    const localArea = path === '/api/people' ? 'people' : path === '/api/shared' ? 'shared' : '';
    const allowed = localArea === 'people' ? phone?.peopleAllowed
      : localArea === 'shared' ? phone?.sharedAllowed
      : gyroRequest ? phone?.gyroAllowed
      : booksRequest ? phone?.booksAllowed
      : phoneDrop ? phone.importsAllowed
      : localApp ? phone?.builderAllowed
      : versions ? phone?.versionsAllowed
      : original ? phone?.originalsAllowed
      : preview ? phone.previewsAllowed
      : controls ? () => phone.allowed() && phone.appliances?.allowed()
      : calendar ? phone.calendarAllowed : phone?.allowed;
    const permitted = () => phone ? allowed() : unlocked();
    function send(status, body = '', type = 'text/plain') {
      // A grant may have changed while the owner was resolving a shelf,
      // Trash page or graph. Recheck immediately before writing any bytes.
      if (!permitted()) {
        status = 403;
        body = '';
      }
      // Resolve only the authenticated operation. The header carries an
      // opaque location, never a token, member list or ability to open it.
      const area = path.startsWith('/api/') ? path.slice(5) : '';
      const location = status === 200 && area && areaAllowed(area, phone)
        ? owner.location(area) : undefined;
      res.writeHead(status, {
        ...(location && { 'X-Home-Location': location }),
        'Content-Type': type,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy':
          "default-src 'self'; img-src 'self' data:" +
          (!phone && req.url === '/' && status === 200 ? ' blob:' : '') +
          "; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'" +
          (!phone && req.url === '/' && status === 200 ? "; media-src 'self' blob:" : '') +
          (!phone && req.url === '/' && status === 200 && (roomService?.url || secondService?.url)
            ? "; connect-src 'self' " + [roomService.url, secondService.url].filter(Boolean).join(' ') : ''),
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      res.end(body);
    }
    if (
      !phone &&
      ('http://' + req.headers.host !== origin ||
        (req.headers.origin !== undefined && req.headers.origin !== origin))
    )
      return send(403);
    if (!unlocked()) return send(403);
    if ((gyroRequest && rights && !rights.ai) || (localArea==='shared' && rights && !rights.shared)) return send(403);
    if (supervised && (path.startsWith('/visit-control/') ||
        ['/api/visit-service','/api/visit-forwarder','/api/visit-file'].includes(path) ||
        req.headers['x-garden-visit'] !== undefined)) return send(403);
    if (localArea) {
      if (!person || !personal || tv || (phone ? !allowed?.() : req.headers.origin !== origin)) return send(403);
      if (req.method !== 'POST' || req.url !== path) return send(400);
    }
    if (!phone && path.startsWith('/api/playing/')) return originals.play(req, res, send);
    // Never dispatch display credentials to the owner or device API.
    if (!phone && displays && path.startsWith('/visit-control/')) {
      if (req.method !== 'POST' || req.url !== path || req.headers.origin !== origin ||
          req.headers['transfer-encoding'] || Number(req.headers['content-length']) !== 0)
        return send(403);
      const result = displays.viewer(path.slice('/visit-control/'.length), req.headers.authorization);
      return result ? send(200, JSON.stringify(result), 'application/json') : send(403);
    }
    if (!phone && path === '/visit-display')
      res.setHeader('Permissions-Policy', 'camera=(), microphone=(), display-capture=()');
    // Load synthetic tracks only when requested. Keep the phone API and
    // the guest/TV route allowlists separate from owner browser assets.
    if (!phone && personal && !tv && req.method === 'GET' &&
        /^\/forest\/(air|water|leaves|rain|wildlife)\.wav$/.test(req.url)) {
      const file = join(runtime, 'web', req.url.slice('/forest/'.length));
      return send(200, await require('node:fs/promises').readFile(file), 'audio/wav');
    }
    if (!phone && req.method === 'GET' && assets.has(req.url))
      return send(200, ...assets.get(req.url));
    if (phone) {
      const read =
        req.method === 'GET' &&
        (path === '/api/atlas' || path === '/api/note-targets' ||
          (phone.manage && ['/api/trash', '/api/destinations'].includes(path)));
      const previewRead = (preview || original) && (req.method === 'GET' || req.method === 'HEAD');
      const householdPost = (calendar || controls) && req.method === 'POST';
      if (!allowed() || (path !== '/api/shelf' && !phoneDrop && !read && !previewRead && !householdPost && !versions && !localApp && !gyroRequest && !booksRequest && !localArea))
        return send(403);
    }
    if (
      ![
        '/api/agenda',
        '/api/agenda/changes',
        '/api/lights',
        '/api/devices',
        '/api/account',
        '/api/jam',
        '/api/builder-project',
        '/api/atlas-app',
        '/api/gyro',
        '/api/people',
        '/api/shared',
        '/api/offline',
        '/api/visits',
        '/api/visit-contacts',
        '/api/visit-forwarder',
        '/api/visit-service',
        '/api/visit-file',
        '/api/drop',
        '/api/files',
        '/api/preview',
        '/api/original',
        '/api/shelf',
        '/api/session',
        '/api/locations',
        '/api/atlas',
        '/api/note-targets',
        '/api/note-version',
        '/api/destinations',
        '/api/trash',
      ].includes(path)
    )
      return send(404);
    if (!phone && req.headers.authorization !== 'Bearer ' + key)
      return send(401);
    if (path === '/api/locations') {
      if (phone) return send(403);
      if (req.method !== 'GET' || req.url !== path) return send(405);
      return send(200, JSON.stringify({ locations: locations() }), 'application/json');
    }
    if (path === '/api/session') {
      if (!person || phone) return send(403);
      return send(req.method === 'HEAD' && req.url === path ? 204 : 405);
    }
    if (person && !phone && path === '/api/shelf') res.setHeader('X-Home-Profile', 'private');
    if (path === '/api/agenda/changes') {
      if (phone || !lights) return send(403);
      if (req.method !== 'GET') return send(405);
      if (calendarListeners.size >= 2) return send(429);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      });
      calendarListeners.add(res);
      res.once('close', () => calendarListeners.delete(res));
      // First read after subscribing also covers changes during reconnect.
      res.write('\n');
      return;
    }
    if (path === '/api/drop') {
      if (
        req.method !== 'POST' ||
        req.headers['content-type'] !== 'application/octet-stream'
      )
        return send(415);
      if (phone && req.headers['x-garden-visit'] !== undefined) return send(403);
      const visitSave = req.headers['x-garden-visit'] === 'single';
      if (visitSave && (phone || !personal || tv)) return send(403);
      if (uploading || queue) return send(409);
      uploading = true;
      try {
        const status = await require('./drop.cjs').receiveDrop(
          req,
          async ({ id, revision }, url) => {
            if (queue) return 409;
            return importTask(async () => {
              if (!permitted()) return 403;
              if (owner.currentRevision() !== revision) return 409;
              const state = await owner.browserContext({ id });
              if (
                state.migration ||
                !snapshot(state).items.some((i) => i.id === id && i.canCreate)
              )
                return 409;
              if (!permitted()) return 403;
              const args = { id, windowed: true, browser: true };
              const inspect = await owner.request({
                ...args,
                op: 'inspect',
                revision,
                value: { urls: [url], folder: visitSave ? 'visit-upload' : 'upload' },
              });
              changed();
              if (inspect.error || !inspect.migration) return 422;
              try {
                // After this point Home owns the confirmed copy. Never lock
                // the permission queue for the duration of a large import.
                if (!permitted()) return 403;
                const copied = await owner.request({
                  ...args,
                  op: 'migrate',
                  revision: inspect.revision,
                });
                if (!copied.error && !copied.migration) return 201;
                return 422;
              } finally {
                if ((await owner.browserContext({ id })).migration)
                  await owner.request({
                    ...args,
                    op: 'cancel',
                    revision: owner.currentRevision(),
                  });
                changed();
              }
            });
          },
          visitSave,
          phone?.importsAllowed,
        );
        return send(status);
      } catch {
        return send(500);
      } finally {
        uploading = false;
      }
    }
    const params = new URLSearchParams(req.url.split('?')[1]);
    const id = params.get('id') || undefined;
    const start = Number(params.get('start') || 0);
    const query = params.get('query') || '';
    if (
      (id && id.length > 128) ||
      query.length > 256 ||
      !Number.isSafeInteger(start) ||
      start < 0
    )
      return send(400);
    const favorites = /^is:favorite(?: |$)/i.test(query);
    const reveal = params.get('reveal');
    if (reveal !== null && (
      path !== '/api/shelf' || req.method !== 'GET' || !id ||
      params.get('view') !== 'files' || start || query ||
      req.url.lastIndexOf('?') !== path.length ||
      [...params.keys()].some(key => !['id', 'view', 'start', 'query', 'reveal'].includes(key) ||
        params.getAll(key).length !== 1) ||
      !reveal.startsWith('/garden/') || reveal.length > 256
    )) return send(400);
    if (path === '/api/note-targets') {
      if (req.method !== 'GET') return send(405);
      if (!query.trim() || start > 10000000) return send(400);
      try {
        const result = await betweenItems(() =>
          phone && !phone.allowed() ? null : owner.request({
            op: 'noteTargets', query, start, revision: owner.currentRevision(), browser: true,
          }));
        if (!result || (phone && !phone.allowed())) return send(403);
        if (!result.targets) return send(409);
        return send(200, JSON.stringify(result.targets), 'application/json');
      } catch {
        return send(500);
      }
    }
    if (original) return originals.handle(req, res, send, phone, origin);
    if (path === '/api/preview') {
      if (phone && params.has('document')) return send(403);
      if (req.method !== 'GET' && !(phone && req.method === 'HEAD')) return send(405);
      const revision = params.get('revision');
      const document = params.get('document') === 'text';
      if (!id || !revision || revision.length > 128 || params.size !== (document ? 3 : 2))
        return send(400);
      try {
        if (phone && req.method === 'HEAD') {
          const visible = await betweenItems(() => owner.previewVisible(id, revision));
          if (revision !== owner.currentRevision()) return send(409);
          return send(visible ? 204 : 404);
        }
        const data = await betweenItems(() =>
          owner.browserPreview(id, revision, { document, phone: !!phone }),
        );
        if (revision !== owner.currentRevision()) return send(409);
        if (!data) return send(404);
        return send(200, JSON.stringify(data), 'application/json');
      } catch {
        return send(500);
      }
    }
    if (path === '/api/trash') {
      if (req.method !== 'GET') return send(405);
      try {
        const data = await betweenItems(async () => {
          if (phone && !phone.allowed()) return;
          const { rows, revision, shelf } = await owner.request({
            op: 'read',
            windowed: true,
            browser: true,
            revision: owner.currentRevision(),
            shelf: { trash: true, project: true, start },
          });
          // Return only recoverable titles and placements. Hidden note bodies stay private.
          const items = rows
            .filter(
              (r) =>
                r.trashed &&
                r.modifiable &&
                rows[r.parent] &&
                !rows[r.parent].trashed,
            )
            .map((r) => ({
              id: r.id,
              parent: rows[r.parent].id,
              title: r.title,
            }));
          return { items, revision, shelf };
        });
        return data
          ? send(200, JSON.stringify(data), 'application/json')
          : send(403);
      } catch {
        return send(500);
      }
    }
    if (path === '/api/atlas' || path === '/api/destinations') {
      if (req.method !== 'GET') return send(405);
      const address = params.get('address');
      const place = path === '/api/atlas' && params.get('place') === '1';
      const graft = params.get('graft');
      const compact = path === '/api/atlas' && params.get('compact') === '1';
      const webBuilder = personal && !tv && !phone && !compact;
      // A pasted path is one encoded field. The short Apps form needs the
      // selected Crux and a single Graft. Never discard extra dimensions.
      if (params.has('gate') || params.has('growth') ||
          ((address !== null || graft !== null) && !place) ||
          (path === '/api/atlas' && params.getAll('place').length > 1) ||
          (place && (
            req.url.lastIndexOf('?') !== path.length ||
            [...params.keys()].some(key => !['id', 'start', 'place', 'address', 'graft', 'compact', 'query'].includes(key) ||
              params.getAll(key).length > 1) ||
            (address !== null && (!address.startsWith('/garden/') || address.length > 256)) ||
            (graft !== null && (address !== null || !id || !graft || graft.length > 128))
          ))) return send(400);
      try {
        const result = await betweenItems(() =>
          phone && !phone.allowed()
            ? null
            : path === '/api/atlas'
              ? owner.atlasPage(id, start, place ? { graft, address, allowRepair: webBuilder } : undefined)
              : owner.request({
                  op: 'folders',
                  id,
                  start,
                  windowed: true,
                  revision: owner.currentRevision(),
                  exclude: [params.get('exclude')].filter(Boolean),
                }),
        );
        if (!result || (phone && !phone.allowed())) return send(403);
        if (result.unavailable || (place && !result.place)) return send(404);
        const data = compact ? compactAtlas(result, !!phone) : result;
        if (person && phone) data.profileSettings = pairedSettings();
        if (data.place && (webBuilder || (personal && !tv && phone && compact &&
            phone.builderAllowed() && (data.focus === data.place.library ||
              data.detail.role === 'builder' || data.place.app))))
          data.canBuildApps = true;
        if (phone && compact && phone.versionsAllowed() && (data.detail.note || data.detail.version))
          data.noteVersions = phone.edit ? 'edit' : 'read';
        return send(
          200,
          JSON.stringify(data),
          'application/json',
        );
      } catch {
        return send(500);
      }
    }
    const jamming = path === '/api/jam';
    if (localApp || gyroRequest || booksRequest) {
      if (!personal || tv || (!phone && req.headers.origin !== origin)) return send(403);
      if (req.method !== 'POST') return send(405);
      if (req.url !== path) return send(400);
    }
    const keepProject = path === '/api/builder-project';
    if ((jamming || keepProject) && (supervised || !personal || tv || req.headers.origin !== origin)) return send(403);
    const visits = path === '/api/visits';
    const visitFile = path === '/api/visit-file';
    const visitContact = path === '/api/visit-contacts';
    const visitForwarder = path === '/api/visit-forwarder';
    const visitService = path === '/api/visit-service';
    if (keepProject || jamming || visits || visitFile || visitContact || visitForwarder || visitService) {
      if (!personalClient(phone)) return send(403);
      if (req.method !== 'POST') return send(405);
      if (req.url !== path) return send(400);
    }
    let input;
    if (req.method === 'POST') {
      if (req.headers['content-type'] !== 'application/json') return send(415);
      const chunks = [];
      let size = 0;
      try {
        for await (const chunk of req) {
          if ((size += chunk.length) > (jamming ? 1024 : visits ? maxVisitBytes : 81920)) return send(413);
          chunks.push(chunk);
        }
        // A slow request may have started before the owner locked Home.
        if (!permitted()) return send(403);
        input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!input || typeof input !== 'object') return send(400);
      } catch {
        return send(400);
      }
    } else if (req.method !== 'GET') return send(405);
    try {
      if (localArea) {
        if (Array.isArray(input)) return send(400);
        const valid = () => !res.destroyed && !!person?.active() && (!phone || allowed());
        if (!valid() || (phone && localArea === 'shared' && !phone.edit && !['list','open'].includes(input.op)))
          return send(403);
        const visitRequest=localArea==='people' && input.op==='askVisit';
        if (phone && (['manage','approveContact','addProfile'].includes(input.op) ||
            (input.op==='preferences' && (!phone.edit || Object.hasOwn(input,'webGuide') ||
              Object.hasOwn(input,'desktopGuide'))))) return send(403);
        if (visitRequest && (phone || !personal || supervised)) return send(403);
        const result = visitRequest ? await person.askVisit(input,chat,valid)
          : await localPeople(localArea, input, valid, phone?.gyroAllowed,
            phone ? {id:phone.grant,valid:phone.peopleAllowed} : {id:'browser',valid:()=>true}, phone);
        if (!valid()) return send(403);
        if (phone && result?.profile) {
          delete result.profile.desktopGuide;
          delete result.profile.webGuide;
        }
        return send(200, JSON.stringify(result), 'application/json');
      }
      if (gyroRequest || booksRequest) {
        if (Array.isArray(input)) return send(400);
        const valid = () => !res.destroyed && permitted();
        if (!valid()) return send(403);
        const result = gyroRequest
          ? await companion(input, phone, valid)
          : await offline(input, phone?.grant || 'browser', valid);
        return send(200, JSON.stringify(result), 'application/json');
      }
      if (versions) {
        if (req.method !== 'POST') return send(405);
        if (req.url !== path || Array.isArray(input)) return send(400);
        const { op, cruxId, revision, title, snapshotId } = input;
        const mark = op === 'mark';
        const writing = op !== 'version';
        if (phone && writing && !phone.edit) return send(403);
        if (!['version', 'mark', 'restoreVersion'].includes(op) ||
            Object.keys(input).length !== 4 ||
            ![cruxId, revision, mark ? title : snapshotId].every(value =>
              typeof value === 'string' && value.trim() && value.length <= 128) ||
            (mark && (title.trim().length > 120 || /[\u0000-\u001f]/.test(title))))
          return send(400);
        if (writing && (uploading || queue)) return send(409);
        const apply = async () => {
          if (!permitted()) return;
          const { result } = await owner.navigate({
            v: 1, id: 0, op, cruxId, revision, ...(mark ? { title } : { snapshotId }),
          });
          if (!result || result.status === 'unavailable') return;
          if (writing) {
            changed();
            return result;
          }
          // Resolve labels at review time. A restore always uses the original
          // immutable snapshot, never this display text or a client draft.
          const display = async text => (await owner.noteLinks(text, true)).displayText ?? text;
          const identical = result.text === result.current;
          const text = await display(result.text);
          const current = identical ? text : await display(result.current);
          return { text, current, identical };
        };
        // Take the owner queue before the grant queue, as for Files writes.
        const submit = writing ? run : betweenItems;
        const reply = await submit(phone && writing ? () => grants.run(apply) : apply);
        if (!reply) return send(409);
        return send(200, JSON.stringify(reply), 'application/json');
      }
      if (localApp) {
        // Paired authoring has a separate grant. The same closed format is
        // parsed by Home for preview and save. No client supplies a command.
        const { action, revision, id, title, body } = input;
        if (action === 'preview') {
          if (Object.keys(input).length !== 3 || typeof body !== 'string' ||
              typeof revision !== 'string' || !revision || revision.length > 128) return send(400);
          if (revision !== owner.currentRevision()) return send(409);
          if (!require('./builder-projects.cjs').validSource('app', body)) return send(422);
          const { pages } = require('./BuilderFormat.js').appPages(body);
          return send(200, JSON.stringify({ pages }), 'application/json');
        }
        const create = action === 'create', save = action === 'save';
        if (!['create', 'read', 'save', 'addToApps', 'removeFromApps'].includes(action) ||
            typeof revision !== 'string' || !revision || revision.length > 128 ||
            Object.keys(input).length !== (create || save ? 4 : 3) ||
            (!create && (typeof id !== 'string' || !id || id.length > 128)) ||
            ((create || save) && typeof body !== 'string') ||
            (create && typeof title !== 'string')) return send(400);
        if (uploading || queue) return send(409);
        const apply = async () => {
          if (!permitted() || revision !== owner.currentRevision()) return;
          const invoke = async value => (await owner.navigate({
            v: 1, id: 0, op: 'builder', value, revision,
          })).result?.project;
          let project;
          if (!create) {
            project = await invoke({ action: 'read', id });
            if (project?.kind !== 'app' || project.fromConnect) return;
            if (action === 'read') return { id, title: project.title, body: project.body };
          }
          if (save || create) {
            const name = create ? title : project.title;
            const { validTitle, validSource } = require('./builder-projects.cjs');
            if (!validTitle(name) || !validSource('app', body)) return { invalid: true };
            // Construct a local command. Connect's provenance flag stays on
            // copies received from visitors and is never accepted from the UI.
            project = await invoke({ action: 'save', kind: 'app', title: name, body,
              ...(save && { id }) });
          } else project = await invoke({ action, id });
          if (!project) return;
          changed();
          return { id: project.id, pinned: project.pinned };
        };
        // Order matches shelf and version writes. Recheck the original grant
        // under the lock. A revoked read is discarded by send() above.
        const result = await run(phone && action !== 'read' ? () => grants.run(apply) : apply);
        if (!result) return send(409);
        if (result.invalid) return send(422);
        return send(200, JSON.stringify(result), 'application/json');
      }
      if (keepProject) {
        if (['claim', 'update', 'release'].includes(input.action)) {
          if (input.action !== 'release' && (uploading || queue)) return send(409);
          const { status, result } = await run(() => projects.web(input));
          return result ? send(status, JSON.stringify(result), 'application/json') : send(status);
        }
        const value = require('./builder-projects.cjs').confirmedProject(input);
        if (!value) return send(400);
        if (uploading || queue) return send(409);
        const reply = await run(() => owner.navigate({
          v: 1, id: 0, op: 'builder', value, revision: owner.currentRevision(),
        }));
        const project = reply.result?.project;
        if (!project) return send(409);
        changed();
        const { id, parentId } = project;
        return send(200, JSON.stringify({ id, parentId }), 'application/json');
      }
      if (jamming) {
        const response = jam.web(input);
        return response ? send(200, JSON.stringify(response), 'application/json') : send(400);
      }
      if (path === '/api/agenda' || path === '/api/lights') {
        if (!lights || (phone && !allowed())) return send(403);
        if (controls && !phone.appliances.permits(input)) return send(403);
        if (req.method !== 'POST') return send(405);
        // A phone can never silence a local chime, even with Calendar.
        if (calendar && input.op === 'chime') return send(403);
        if (calendar && !['list', 'dueCount', 'add', 'timer', 'reviewTimer'].includes(input.op) &&
            !Number.isSafeInteger(input.occurrence)) return send(400);
        const alerts = !phone && path === '/api/agenda' && input.op === 'tick' && input.alerts === true;
        if (alerts) delete input.alerts;
        const result = await household(path.slice(5), input, browserLights, allowed,
          controls ? phone.appliances : undefined, alerts);
        return send(result.error ? 400 : 200,JSON.stringify(result),'application/json');
      }
      if (visitService) {
        if (!roomService || phone) return send(403);
        if (res.destroyed) return;
        const disconnected = new AbortController();
        res.once('close', () => {
          if (!res.writableFinished) disconnected.abort();
        });
        const destination = input.alternate === true ? secondService : roomService;
        if (input.alternate === true) delete input.alternate;
        const [status, result] = await destination.handle(input, disconnected.signal);
        if (res.destroyed) return;
        return send(status, JSON.stringify(result), 'application/json');
      }
      if (visitForwarder) {
        // Never accept paths, service addresses or credentials from a caller.
        if (!forwarder || phone) return send(403);
        const fields = Object.keys(input).length;
        if (input.op === 'status' && fields === 1)
          return send(200, JSON.stringify({ configured: forwarder.configured }), 'application/json');
        if (input.op !== 'check' || input.approved !== true || fields !== 2)
          return send(400);
        if (res.destroyed) return;
        const disconnected = new AbortController();
        res.once('close', () => disconnected.abort());
        const passed = await forwarder.check(disconnected.signal);
        if (res.destroyed) return;
        return send(200, JSON.stringify({ passed }), 'application/json');
      }
      if (visitContact) {
        if (!contacts || phone) return send(403);
        const disconnected = new AbortController();
        res.once('close', () => disconnected.abort());
        if (res.destroyed) return;
        // A new public card may be exchanged offline. Only a local admin
        // can authorize it to authenticate a live one-to-one connection.
        if (supervised && !['list','offer','cancel','save','forget'].includes(input.op) &&
            (!['seal','open','prove','check','exchange','ring'].includes(input.op) ||
             !person.approved(input.id))) return send(403);
        const [status, result] = await contacts(input, disconnected.signal);
        if (!unlocked()) return send(403);
        if (supervised && status===200 && input.op==='list') {
          result.items = result.items.map(item=>({...item, approved:person.approved(item.id)}));
        }
        if (res.destroyed) return;
        return send(status, JSON.stringify(result), 'application/json');
      }
      if (visitFile) {
        if (queue || uploading) return send(409);
        const result = await run(() =>
          require('./visit-files.cjs').visitFile(owner, input),
        );
        if (result[2] === 'stream')
          return require('./visit-files.cjs').deliverVisit(owner, input, result[1], res, send);
        return send(...result);
      }
      if (visits) {
        const [status, result] = visitHistory(directory, owner.profile, input);
        return send(status, JSON.stringify(result), 'application/json');
      }
      if (path === '/api/account') {
        if (phone || !vault) return send(403);
        if (rights && rights.role!=='admin') {
          const planSession = !!personalOpenAI && person.linked() &&
            ['code','login','logout'].includes(input?.op);
          if (!planSession && (!['status','list','backup','restore','syncNow','stopDaily','cancel'].includes(input?.op)
              || input.destination==='cloud')) return send(403);
        }
        if (req.method !== 'POST') return send(405);
        try {
          const data = await vault.command(input);
          return send(200, JSON.stringify(data), 'application/json');
        } catch (error) {
          const message = error instanceof require('./home-account.cjs').AccountError
            ? error.message : 'Could not complete this action. Check the connection or backup folder.';
          return send(400, JSON.stringify({error:message}), 'application/json');
        }
      }
      if (path === '/api/devices') {
        try {
          return send(
            200,
            JSON.stringify(await grants.run(() => pairing.manage(input))),
            'application/json',
          );
        } catch {
          return send(400);
        }
      }
      const ticket =
        input &&
        path === '/api/shelf' &&
        (!phone || (phone.manage && phone.filesDevice))
          ? req.headers['x-home-history']
          : undefined;
      if (
        phone &&
        input &&
        (!phone.edit ||
          !(
            ['create', 'edit', 'syncTags', 'star'].includes(input.op) ||
            (phone.manage &&
              ['rename', 'move', 'trash', 'restore'].includes(input.op)) ||
            (ticket && ['undo', 'redo'].includes(input.op))
          ))
      )
        return send(403);
      if (input && queue && input.op !== 'edit') return send(409);
      const apply = async () => {
        if (!permitted()) return [403];
        const result = await browserCommand(
          owner,
          input,
          req.headers['if-none-match'],
          path === '/api/shelf'
            ? {
                id, start,
                query: favorites ? query.slice('is:favorite'.length).trim() : query,
                favorites,
                project: favorites || params.get('view') === 'files',
                ...(reveal && { reveal }),
              }
            : undefined,
          ticket,
          phone?.filesDevice,
        );
        // Even a rejected owner mutation advances its revision.
        if (input && [200, 422].includes(result[0])) changed();
        return result;
      };
      // Acquire the grant queue only once the file owner is ready. Revoking
      // while a write waits denies it, and a committed change is never
      // partially applied. The response still checks access before sending.
      const submit = input && input.op !== 'edit' ? run : betweenItems;
      const [status, data] = await submit(
        phone && input ? () => grants.run(apply) : apply,
      );
      if (phone && !phone.allowed()) return send(403);
      if (person && phone && status === 200 && data?.items) data.profileSettings = pairedSettings();
      if (phone && status === 200 && data?.items) data.supportsFavorites = true;
      if (phone?.importsAllowed() && status === 200 && data?.items) data.canImport = true;
      send(status, JSON.stringify(data), 'application/json');
    } catch {
      send(500);
    }
  }
  const pairing = await require('./devices.cjs').devices(
    directory,
    handle,
    owner.pairingScope,
    loopbackPairing,
    devicesChanged,
    browserLights?.appliances,
    !!personal && !tv,
    person?.me.name,
    unlocked,
  );
  const server = createServer(
    { requestTimeout: 300000, headersTimeout: 10000 },
    (req, res) => handle(req, res).catch(() => res.destroy()),
  );
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    origin = 'http://127.0.0.1:' + server.address().port;
    if (!device && !demo && owner.profile) await owner.startLibraries(run);
  } catch (e) {
    pairing.stop();
    server.close();
    await owner.close();
    throw e;
  }
  // Yield to interaction between bounded FTS inserts. Only the owner ever
  // writes SQLite, so importing, closing and navigation keep their order.
  let closedIndex = false;
  let wake;
  function scheduleIndex() {
    if (closedIndex || wake) return;
    wake = setTimeout(async () => {
      try {
        if (!queue && !uploading && !(await run(() => owner.indexSlice()))) {
          wake = undefined;
          return;
        }
      } catch {
        // A title search retries the same atomic slice on demand.
        wake = undefined;
        return;
      }
      wake = undefined;
      scheduleIndex();
    }, 12);
    wake.unref();
  }
  scheduleIndex();
  const checkChanges = async () => {
    if (closedIndex || queue || uploading) return;
    try {
      const updated = await owner.pollChanges(async (copy) => {
        // A manual operation may have acquired the queue during the scan.
        if (closedIndex || queue || uploading) return false;
        return importTask(async () => {
          if (closedIndex || uploading) return false;
          automatic = true;
          try {
            return await copy();
          } finally {
            automatic = false;
          }
        });
      });
      if (updated && !closedIndex) {
        scheduleIndex();
        changed();
      }
    } catch {
      // Keep the owner and its recovery controls available on disk failure.
      if (!closedIndex) changed();
    }
  };
  const timer = scheduleFolderCheck(checkChanges, 15 * 60 * 1000);
  timer.unref?.();
  void checkChanges();
  return {
    profile: owner.profile,
    url: origin + '/#' + key,
    visitDisplay: displays && offerDisplay ? displays.control : remote?.control,
    visitLink: remote?.link,
    tvGardens: gardens?.action,
    request,
    concurrent: true,
    openDuringBuild: owner.openDuringBuild,
    navigate: (packet) => {
      // These are actions of existing installation-owned Cruxes. No file,
      // web request or AI response can register an executable or URL.
      // Companion requests use string IDs outside Atlas's numeric series.
      // Return only an active owner-managed mount, never its private URL.
      if (packet.v === 1 && !packet.browser && vault &&
          ((packet.op === 'backupFolder' && packet.id === 'backup-folder') ||
           (packet.op === 'restoreFolder' && packet.id === 'restore-folder'))) {
        const reply = ok => ({v:1, id:packet.id, result:{ok}});
        return vault.selectDrive(packet.path, packet.op === 'restoreFolder').then(()=>reply(true),()=>reply(false));
      }
      if (packet.op === 'household' && packet.v === 1 && !packet.browser &&
          typeof packet.id === 'string' && /^household-[0-9]{1,12}$/.test(packet.id)) {
        const service = ['people','shared','scopedGyro'].includes(packet.area) ? localPeople : household;
        return service(packet.area, packet.value).then(result => ({
          v:1,id:packet.id,result,
          ...(!result?.error && unlocked() && areaAllowed(packet.area) && { location: owner.location(packet.area) }),
        }));
      }
      if (packet.op === 'mountedLibrary')
        return betweenItems(async () => {
          const { id, app } = packet;
          const reply = { v: 1, id, result: {} };
          if (
            process.platform !== 'darwin' ||
            device ||
            demo ||
            !owner.profile ||
            packet.browser ||
            packet.v !== 1 ||
            typeof id !== 'string' ||
            id.length > 64 ||
            !['kiwix', 'retroarch'].includes(app) ||
            !id.startsWith(app + '-')
          )
            return reply;
          const revision = owner.currentRevision();
          const status = await owner.request({
            op: 'mediaLibrary',
            windowed: true,
            revision,
            value: { app, action: 'status' },
          });
          const path = status.mediaLibrary?.path;
          if (path && owner.currentRevision() === revision)
            reply.result = { path, revision };
          return reply;
        });
      if (packet.op === 'jam') {
        const result = jam && packet.v === 1 && !packet.browser && Number.isSafeInteger(packet.id)
          ? jam.native(packet.value) : null;
        return Promise.resolve({ v: 1, id: packet.id, result: result || { active: false, ended: true } });
      }
      if (packet.op === 'hello')
        return betweenItems(async () => {
          const reply = await owner.navigate(packet);
          if (reply.event !== 'ready') return reply;
          reply.locations = locations();
          reply.offlineWikipedia = true;
          const games = ['gog', 'gogLibrary', 'heroic', 'steam', 'retroarch'];
          if (device) {
            const encode = require('../../../tools/home-runtime/signin-qr.cjs');
            reply.gameCodes = {
              gog: encode('https://www.gog.com/en/'),
              gogLibrary: encode('https://www.gog.com/account'),
            };
          }
          reply.companions = {
            games,
            films: ['jellyfin'],
            music: ['jellyfin'],
            ...(!device && { books: ['kiwix'] }),
          };
          return reply;
        });
      if (packet.op === 'atlasDevices')
        return betweenItems(async () => {
          const reply = await owner.navigate(packet);
          // Read the current grants only after checking the Settings identity.
          if (reply.result?.revision)
            Object.assign(reply.result, pairing.inspect());
          return reply;
        });
      const early = owner.openDuringBuild(packet);
      if (early) return early;
      if (
        ['open', 'map', 'atlasPreview', 'endPrivateAtlas'].includes(
          packet.op,
        ) ||
        (packet.op === 'atlasSaved' &&
          packet.saved === undefined &&
          packet.collection?.action === undefined)
      )
        return betweenItems(() => owner.navigate(packet));
      if (queue)
        return Promise.resolve({
          v: 1,
          id: packet.id,
          result: { status: 'unavailable' },
        });
      if (packet.op === 'builder')
        return run(async () => {
          if (packet.value?.action === 'invite') {
            const result = projects ? await projects.invite(packet)
              : { error: 'Invite from a personal desktop Home.' };
            return { v: 1, id: packet.id, result };
          }
          const reply = await owner.navigate(packet);
          if ((packet.value?.action === 'save' && reply.result?.project) || reply.result?.linksChanged) changed();
          return reply;
        });
      return run(() => owner.navigate(packet));
    },
    async chat(packet, emit) {
      const result = await chat.handle(packet, emit);
      if (
        (result.organization && result.revision) ||
        result.savedFile ||
        result.fileChanged === true
      )
        changed();
      return result;
    },
    gyro: (line, revision) =>
      run(() => {
        if (typeof line !== 'string' || !line.startsWith('reply:'))
          return owner.gyro(line, revision);
        const note = chat.takeDraft(line);
        if (!note)
          return { error: 'Reopen your conversation and choose Save again.' };
        const draft = owner.gyro('create note ' + note.name, revision);
        return draft.action === 'draft'
          ? { ...draft, description: note.text }
          : draft;
      }),
    async close(quitAlerts = false, requestedAt) {
      closing = true;
      closedIndex = true;
      if (shared) await shared.then(folder => folder.close(), () => {});
      projects?.close();
      jam?.close();
      gardens?.close();
      remote?.close();
      displays?.close?.();
      if (forwarder) await forwarder.close();
      if (roomService) await roomService.close();
      if (secondService) await secondService.close();
      if (vault) await vault.close();
      if (lights) await Promise.all([lights, browserLights].map(client=>client.run({op:'disconnect'})));
      clearTimeout(wake);
      clearInterval(timer);
      connection?.disconnect();
      driveConnection?.disconnect();
      oneDriveConnection?.disconnect();
      dropboxClient?.close?.();
      driveClient?.close?.();
      pairing.stop();
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
      await grants.idle();
      pairing.stop();
      await chat.close();
      await storage.idle();
      try {
        // Only a clean, opted-in desktop shutdown may export anonymous
        // deadlines. Drain every write and revoke access before the snapshot.
        if (quitAlerts !== true || device || demo || !owner.agenda) return;
        return await owner.agenda.quitDeadlines(requestedAt);
      } finally {
        await owner.close();
      }
    },
  };
}
// FileSession always supplies the device marker, even on an unregistered TV.
// A misplaced optional argument must never opt a TV into a desktop account.
function launchPolicy([access, role, dropbox = '', drive, oneDrive, cloud]) {
  const home = role === 'home';
  const device = dropbox.startsWith('device:');
  const ai = home && ['drafts', 'search'].includes(access);
  return {
    device,
    managedLocal: ai && device,
    personalOpenAI:
      ai &&
      (device
        ? cloud === 'device-openai' && { device: true }
        : cloud === 'personal-openai'),
    desktopDrive: home && !device && drive === 'drive',
    oneDriveId: home && oneDrive,
    dropboxId: home && (device ? dropbox.slice('device:'.length) : dropbox),
  };
}
module.exports = {
  startHome,
  serve,
  launchPolicy,
  homeAccount: require('./home-account.cjs').homeAccount,
  connectDrive: require('./drive-transport.cjs').connectDrive,
  connectDropbox: require('./dropbox-transport.cjs').connectDropbox,
};
if (require.main === module && process.argv[2] === '--profiles') {
  // Only read credentials from the private pipe, never argv or logs.
  const index = require('./people.cjs').openPeople(process.argv[3]);
  try {
    const input = readFileSync(0,'utf8');
    if (input.length > 2048) throw Error();
    process.stdout.write(JSON.stringify(index.control(JSON.parse(input))));
  } catch {
    process.exitCode = 1;
  } finally {
    index.close();
  }
} else if (require.main === module) {
  console.log = console.info = console.debug = console.error;
  const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
  const policy = launchPolicy(process.argv.slice(3));
  const location = process.env.CRUX_PEOPLE_ROOT;
  const ticket = process.env.CRUX_PEOPLE_TICKET;
  delete process.env.CRUX_PEOPLE_ROOT;
  delete process.env.CRUX_PEOPLE_TICKET;
  const index = location && require('./people.cjs').openPeople(location);
  const person = index?.session(process.argv[2],ticket);
  if (person) process.once('exit', () => index.close());
  const { device, dropboxId: clientId } = policy;
  startHome(__dirname, process.argv[2], {
    person,
    meetingFile: process.env.CRUX_FAMILY_MEETING_FILE,
    forwarderBinary: process.env.CRUX_HOME_LIVEKIT_SERVER,
    serviceFile: process.env.CRUX_HOME_CALL_SERVICE_FILE,
    secondServiceFile: process.env.CRUX_HOME_SECOND_CALL_SERVICE_FILE,
    offerDisplay: (visitDisplay) => send({ visitDisplay }),
    offerLink: (visitLink) => send({ visitLink }),
    offerGardens: (tvGardens) => send({ tvGardens }),
    progress: (done, total) => send({ done, total }),
    building: (atlasBuilding) => send({ atlasBuilding }),
    access: () => process.argv[3],
    // Independent of optional cloud registrations and billing policy.
    managedLocal: policy.managedLocal
      ? {
          weights: require('./gyro-weights.cjs').createWeights(process.argv[2]),
          createEngine: require('./gyro-engine.cjs').createEngine,
          available: () =>
            process.platform === 'linux' &&
            require('node:fs').existsSync('/usr/bin/llama-server'),
        }
      : undefined,
    personalOpenAI: policy.personalOpenAI,
    oneDriveSignIn: policy.oneDriveId
      ? { clientId: policy.oneDriveId }
      : undefined,
    driveSignIn: policy.desktopDrive
      ? require('./cloud-signin.cjs').desktopDrive(
          process.env.CRUX_GOOGLE_DESKTOP_CLIENT_FILE,
          (authorizeDrive) => send({ authorizeDrive }),
        )
      : undefined,
    dropboxSignIn: clientId
      ? device
        ? { clientId, device }
        : {
            clientId,
            open: (authorizeDropbox) => send({ authorizeDropbox }),
          }
      : undefined,
    device,
    demo: process.argv[4] === 'check',
    tvHome: device && process.env.CRUX_OS_SESSION === '1'
      ? require('node:os').homedir()
      : undefined,
    expectedProfile: process.env.CRUX_HOME_EXPECTED_PROFILE,
    changed: () => send({ changed: true }),
    calendarChanged: () => send({ calendarChanged: true }),
    devicesChanged: () =>
      send({ navigation: { v: 1, event: 'devicesChanged' } }),
  })
    .then((home) => {
      send({ web: home.url, profile: home.profile });
      return serve(home);
    })
    .catch(() => {
      process.exitCode = 1;
    });
}
