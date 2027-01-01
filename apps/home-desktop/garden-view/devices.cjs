// The loopback browser owns invitations. Phones never receive the browser grant.
const fs = require('node:fs');
const { isDeepStrictEqual } = require('node:util');
const { garden, portable } = require('./portable-content.cjs');
const { readPortableContent } = require('./content-graph.cjs');
const os = require('node:os');
const https = require('node:https');
const { join } = require('node:path');
const {
  randomBytes,
  randomUUID,
  createHash,
  generateKeyPair,
  X509Certificate,
} = require('node:crypto');
const { promisify } = require('node:util');
const secret = () => randomBytes(32).toString('hex');
const digest = (value) => createHash('sha256').update(value).digest('hex');
function addresses() {
  return [
    ...new Set(
      Object.values(os.networkInterfaces())
        .flat()
        .filter(
          (a) =>
            a &&
            !a.internal &&
            a.family === 'IPv4' &&
            /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address),
        )
        .map((a) => a.address),
    ),
  ];
}
async function identity(host) {
  const forge = require('node-forge');
  const keys = await promisify(generateKeyPair)('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(keys.publicKey);
  cert.serialNumber = '01' + randomBytes(15).toString('hex');
  cert.validity.notBefore = new Date(Date.now() - 300000);
  cert.validity.notAfter = new Date(Date.now() + 365 * 86400000);
  const subject = [{ name: 'commonName', value: 'Crux Garden Home' }];
  cert.setSubject(subject);
  cert.setIssuer(subject);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 7, ip: host }] },
  ]);
  cert.sign(
    forge.pki.privateKeyFromPem(keys.privateKey),
    forge.md.sha256.create(),
  );
  return {
    key: keys.privateKey,
    cert: forge.pki.certificateToPem(cert),
    host,
    port: 0,
    devices: [],
  };
}
async function devices(
  directory,
  handle,
  { homeId, authorId, deviceParent },
  localOnly = false,
  devicesChanged = () => {},
  appliances,
  allowPersonalTools = false,
  profileName,
  unlocked = () => true,
) {
  // A new grant for the same device must not revive an old action review.
  const grants = new WeakMap();
  const file = join(directory, 'paired-devices.json');
  const hosts = () => (localOnly ? ['127.0.0.1'] : addresses());
  // Only the owner-visible label is content. Keep every grant and all
  // transport material outside the record and out of general discovery.
  function encode({ name, ...grant }) {
    return { ...grant, record: portable(deviceParent, 'paired-device', grant.id, { name }) };
  }
  function decode({ record, ...grant }) {
    const { id, value } = readPortableContent(garden(deviceParent), record, 'paired-device');
    const item = { ...grant, name: value.name };
    if (Object.hasOwn(grant, 'name') || id !== grant.id ||
        !isDeepStrictEqual(record, encode(item).record)) throw Error('Invalid paired device.');
    return item;
  }
  function store(next) {
    const data = JSON.stringify({ ...next, devices: next.devices.map(encode) });
    if (Buffer.byteLength(data) >= 65536) throw Error('Pairing limit reached.');
    const tmp = file + '.' + randomUUID();
    fs.writeFileSync(tmp, data, { flag: 'wx', mode: 0o600, flush: true });
    try { fs.renameSync(tmp, file); }
    finally { fs.rmSync(tmp, { force: true }); }
  }
  // A damaged pairing file must never keep the local library from opening.
  let state = null;
  let pairAgain = false;
  try {
    const stat = fs.lstatSync(file);
    if (stat.isFile() && stat.size < 65536) {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      // Never silently adopt the previous owner's devices after a restore.
      // Leave the file untouched until a new pairing is confirmed.
      if (
        !homeId ||
        !authorId ||
        saved.homeId !== homeId ||
        saved.authorId !== authorId
      ) {
        pairAgain = true;
      } else if (Array.isArray(saved.devices) && saved.devices.length <= 16) {
        const migrate = saved.devices.every(d => d && !Object.hasOwn(d, 'record'));
        if (!migrate) saved.devices = saved.devices.map(decode);
        if (
          saved.devices.length > 0 &&
          saved.devices.every(
            (d) =>
              d &&
              typeof d.id === 'string' && d.id.length > 0 &&
              typeof d.name === 'string' &&
              typeof d.edit === 'boolean' &&
              (d.manage === undefined || typeof d.manage === 'boolean') &&
              (d.fileImports === undefined || typeof d.fileImports === 'boolean') &&
              (d.people === undefined || typeof d.people === 'boolean') &&
              (d.shared === undefined || typeof d.shared === 'boolean') &&
              (d.gyroChat === undefined || typeof d.gyroChat === 'boolean') &&
              (d.offlineBooks === undefined || typeof d.offlineBooks === 'boolean') &&
              (d.buildApps === undefined || typeof d.buildApps === 'boolean') &&
              (d.noteVersions === undefined || typeof d.noteVersions === 'boolean') &&
              (d.originals === undefined || typeof d.originals === 'boolean') &&
              (d.previews === undefined || typeof d.previews === 'boolean') &&
              (d.calendar === undefined || typeof d.calendar === 'boolean') &&
              /^[a-f0-9]{64}$/.test(d.hash),
          ) &&
          new Set(saved.devices.map((d) => d.id)).size === saved.devices.length &&
          new Set(saved.devices.map((d) => d.hash)).size === saved.devices.length &&
          typeof saved.host === 'string' &&
          Number.isInteger(saved.port) &&
          saved.port > 0 &&
          saved.port <= 65535
        ) {
          if (migrate) store(saved);
          state = saved;
        }
      }
    }
  } catch {
    /* Missing or invalid grants leave mobile access off. */
  }
  let live, invite, expiry;
  function persist(next) {
    if (next) store(next);
    else fs.rmSync(file, { force: true });
    state = next;
    pairAgain = false;
    devicesChanged();
  }
  function stop() {
    appliances?.clear();
    clearTimeout(expiry);
    invite = null;
    const old = live;
    live = null;
    if (old) {
      old.close();
      old.closeAllConnections();
    }
  }
  async function start(config) {
    if (
      !hosts().includes(config.host) ||
      Date.parse(new X509Certificate(config.cert).validTo) <= Date.now()
    )
      throw Error('Address or certificate unavailable');
    const server = https.createServer(
      {
        key: config.key,
        cert: config.cert,
        minVersion: 'TLSv1.2',
        // A reviewed, pinned file stream may outlive an ordinary API request.
        requestTimeout: 15 * 60_000,
        headersTimeout: 10000,
      },
      (req, res) => {
        const timer = setTimeout(() => {
          if (!req.complete) req.destroy();
        }, 15000).unref();
        req.once('close', () => clearTimeout(timer));
        const deny = () => {
          res.writeHead(403);
          res.end();
        };
        const active = () => live === server && unlocked();
        if (
          !active() ||
          req.headers.origin !== undefined ||
          req.headers['sec-fetch-site'] ||
          !/^Bearer [a-f0-9]{64}$/.test(req.headers.authorization || '')
        )
          return deny();
        const credential = req.headers.authorization.slice(7);
        if (req.url === '/api/pair' && req.method === 'POST') {
          if (
            !invite ||
            Date.now() >= invite.until ||
            invite.code !== credential
          )
            return deny();
          const { name, edit, manage } = invite;
          const token = secret();
          const device = {
            id: randomUUID(),
            name,
            edit,
            manage,
            hash: digest(token),
          };
          try {
            persist({ ...state, devices: [...state.devices, device] });
          } catch {
            return deny();
          }
          clearTimeout(expiry);
          invite = null;
          res.writeHead(200, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
          });
          return res.end(JSON.stringify({ token, edit, manage, profileName }));
        }
        const hash = digest(credential);
        const device = state?.devices.find((d) => d.hash === hash);
        if (!device) return deny();
        if (req.url === '/api/drop' && req.method === 'POST' &&
            device.edit === true && device.fileImports === true) clearTimeout(timer);
        const allowed = () =>
          active() && state?.devices.some((d) => d.hash === hash);
        if (!grants.has(device)) grants.set(device, Symbol());
        handle(req, res, {
          grant: grants.get(device),
          edit: device.edit,
          manage: device.edit && device.manage === true,
          // Server-issued pairing identity, never supplied by the client.
          filesDevice: device.id,
          allowed,
          appliances: appliances?.lookup(device.id),
          // Replacing the grant invalidates pending reads even
          // if the same phone is granted access again immediately.
          importsAllowed: () =>
            active() && device.edit === true && device.fileImports === true &&
            state?.devices.includes(device),
          peopleAllowed: () => active() && allowPersonalTools && !!profileName &&
            device.people === true && state?.devices.includes(device),
          sharedAllowed: () => active() && allowPersonalTools && !!profileName &&
            device.shared === true && state?.devices.includes(device),
          gyroAllowed: () => active() && allowPersonalTools &&
            device.gyroChat === true && state?.devices.includes(device),
          booksAllowed: () => active() && allowPersonalTools &&
            device.offlineBooks === true && state?.devices.includes(device),
          builderAllowed: () =>
            active() &&
            device.edit === true &&
            allowPersonalTools && device.buildApps === true &&
            state?.devices.includes(device),
          versionsAllowed: () =>
            active() &&
            device.noteVersions === true &&
            state?.devices.includes(device),
          originalsAllowed: () =>
            active() && device.originals === true && state?.devices.includes(device),
          previewsAllowed: () =>
            active() &&
            device.previews === true &&
            state?.devices.includes(device),
          calendarAllowed: () =>
            active() &&
            device.calendar === true &&
            state?.devices.includes(device),
        }).catch(() => res.destroy());
      },
    );
    server.maxConnections = 16;
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, resolve);
    });
    live = server;
  }
  if (state) await start(state).catch(() => {}); // local Home must work away from this LAN
  async function manage(input) {
    if (!unlocked()) throw Error();
    let code;
    if (input?.op === 'invite') {
      if (
        !homeId ||
        !authorId ||
        !hosts().includes(input.host) ||
        typeof input.name !== 'string' ||
        !input.name.trim() ||
        input.name.length > 60 ||
        state?.devices.length >= 16 ||
        (state && state.host !== input.host)
      )
        throw Error();
      if (!live) {
        const config = state || {
          ...(await identity(input.host)),
          homeId,
          authorId,
        };
        await start(config);
        if (!unlocked()) {
          stop();
          throw Error();
        }
        state = config;
      }
      state.port = live.address().port;
      invite = {
        id: randomUUID(),
        name: input.name.trim(),
        code: secret(),
        edit: input.edit === true,
        manage: input.edit === true && input.manage === true,
        until: Date.now() + 120000,
      };
      clearTimeout(expiry);
      expiry = setTimeout(() => {
        invite = null;
        if (!state?.devices.length) {
          stop();
          state = null;
        }
      }, 120000).unref();
      code = [
        'CG1',
        state.host,
        state.port,
        digest(new X509Certificate(state.cert).raw),
        invite.code,
      ].join(':');
    } else if (input?.op === 'stop') {
      persist(null);
      stop();
    } else if (input?.op === 'appliances') {
      if (
        !appliances ||
        !live ||
        !state?.devices.some((d) => d.id === input.id)
      )
        throw Error();
      appliances.share(input);
    } else if (['calendar', 'originals', 'previews', 'noteVersions', 'fileImports', 'buildApps', 'people', 'shared', 'gyroChat', 'offlineBooks'].includes(input?.op)) {
      const device = state?.devices.find((d) => d.id === input.id);
      if (!device || typeof input.enabled !== 'boolean') throw Error();
      if (input.op === 'fileImports' && input.enabled && !device.edit) throw Error();
      if (['people', 'shared'].includes(input.op) && (!profileName || !allowPersonalTools)) throw Error();
      if (['gyroChat', 'offlineBooks'].includes(input.op) && !allowPersonalTools && input.enabled) throw Error();
      if (input.op === 'buildApps' && input.enabled && (!allowPersonalTools || !device.edit)) throw Error();
      if ((device[input.op] === true) !== input.enabled) {
        persist({
          ...state,
          devices: state.devices.map((d) =>
            d === device ? { ...d, [input.op]: input.enabled } : d,
          ),
        });
      }
    } else if (input?.op === 'revoke') {
      if (!state) throw Error();
      const remaining = state.devices.filter((d) => d.id !== input.id);
      if (remaining.length) {
        persist({ ...state, devices: remaining });
        appliances?.revoke(input.id);
      } else {
        persist(null);
        stop();
      }
    } else if (input?.op === 'cancel') {
      clearTimeout(expiry);
      invite = null;
      if (!state?.devices.length) {
        stop();
        state = null;
      }
    } else if (input) throw Error();
    return {
      hosts: hosts(),
      host: state?.host,
      active: !!live,
      pending: !!invite,
      invitationId: invite?.id,
      ...(pairAgain ? { pairAgain: true } : {}),
      code,
      devices:
        state?.devices.map(({ id, name, edit, manage, calendar, originals, previews, noteVersions, fileImports, buildApps, people, shared, gyroChat, offlineBooks }) => ({
          id,
          name,
          edit,
          manage,
          ...(edit && fileImports === true ? { fileImports: true } : {}),
          ...(allowPersonalTools && profileName ? { people: people === true, shared: shared === true } : {}),
          ...(allowPersonalTools ? { gyroChat: gyroChat === true, offlineBooks: offlineBooks === true } : {}),
          ...(allowPersonalTools && edit ? { buildApps: buildApps === true } : {}),
          ...(noteVersions === true ? { noteVersions: true } : {}),
          ...(originals === true ? { originals: true } : {}),
          ...(previews === true ? { previews: true } : {}),
          ...(calendar === true ? { calendar: true } : {}),
          ...appliances?.summary(id),
        })) || [],
    };
  }
  // The private desktop inspector can only describe existing grants.
  // Never pass its packet to manage(), contact a device or expose an invite.
  function inspect() {
    const devices = (state?.devices || []).map(({ name, edit, manage }) => ({
      name: name.slice(0, 60),
      access: edit ? (manage ? 'organize' : 'edit') : 'read',
    }));
    return { devices, pairAgain, sharing: devices.length > 0 && !!live };
  }
  return { manage, stop, inspect };
}
module.exports = { devices, addresses, identity };
