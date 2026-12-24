// Synthetic Home contacts only. The directory locates the endpoints. Each
// service checks every other endpoint itself, before and after code review.
import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  X509Certificate,
} from 'node:crypto';
import { once } from 'node:events';
import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { connect, createServer } from 'node:tls';
import forge from 'node-forge';
import { createContact } from './contacts.mjs';

const host = '127.0.0.1';
const tlsOptions = { minVersion: 'TLSv1.3', rejectUnauthorized: true };
export function identity(id) {
  const { publicKey, privateKey: key } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  });
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey);
  cert.serialNumber = '01' + randomBytes(15).toString('hex');
  cert.validity.notBefore = new Date(Date.now() - 60000);
  cert.validity.notAfter = new Date(Date.now() + 86400000);
  const subject = [{ name: 'commonName', value: 'Trial ' + id }];
  cert.setSubject(subject);
  cert.setIssuer(subject);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true },
    { name: 'extKeyUsage', serverAuth: true, clientAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 7, ip: host }] },
  ]);
  cert.sign(forge.pki.privateKeyFromPem(key), forge.md.sha256.create());
  return { key, cert: forge.pki.certificateToPem(cert) };
}

function pin(cert) {
  return new X509Certificate(cert).fingerprint256;
}

// Only the ring and restart fixtures supply private trial directories. Never
// store a call key, contact code, session credential or media permission.
function profile(id, directory) {
  const path = directory && join(directory, 'trial.json');
  const data =
    path && existsSync(path)
      ? JSON.parse(readFileSync(path, 'utf8'))
      : { id, tls: identity(id), known: {} };
  if (data.id !== id) throw Error('Unexpected test Home');
  function save(known, ringGroup = data.ringGroup) {
    if (path) {
      // An interrupted write must never block a new visit or a local
      // Forget. Only trial.json is authoritative after a restart.
      const pending = path + '.' + randomBytes(16).toString('hex') + '.new';
      try {
        writeFileSync(pending, JSON.stringify({ ...data, known, ringGroup }), {
          mode: 0o600,
          flag: 'wx',
          flush: true,
        });
        renameSync(pending, path);
      } catch (error) {
        if (error.code !== 'EEXIST') rmSync(pending, { force: true });
        throw error;
      }
    }
    data.known = known;
    data.ringGroup = ringGroup;
  }
  if (path && !existsSync(path)) save({});
  return { data, save };
}

// Ordinary connections only return a bounded public card. A separate TLS
// protocol can only end participation in the already reviewed visit.
const withdrawal = 'cg-visit-withdraw/1';
async function exchange(tls, peer, digest) {
  const socket = connect({
    ...tlsOptions,
    ...tls,
    host,
    port: peer.port,
    ca: peer.cert,
    ...(digest ? { ALPNProtocols: [withdrawal] } : {}),
  });
  const timeout = setTimeout(
    () => socket.destroy(Error('Contact timed out')),
    4000,
  );
  try {
    await once(socket, 'secureConnect');
    if (socket.getPeerCertificate().fingerprint256 !== peer.fingerprint)
      throw Error('Unknown contact');
    if (digest) {
      if (socket.alpnProtocol !== withdrawal) return false;
      socket.end(digest);
    }
    let bytes = 0;
    const parts = [];
    for await (const chunk of socket) {
      bytes += chunk.length;
      if (bytes > 1024) throw Error('Contact too large');
      parts.push(chunk);
    }
    if (digest) return Buffer.concat(parts).equals(Buffer.from('closed'));
    const card = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (card.id !== peer.id || typeof card.key !== 'string')
      throw Error('Unexpected contact');
    const signingKey = createPublicKey(card.key);
    if (
      signingKey.asymmetricKeyType !== 'ed25519' ||
      signingKey.export({ type: 'spki', format: 'pem' }) !== card.key
    )
      throw Error('Invalid call key');
    return card;
  } finally {
    clearTimeout(timeout);
    socket.destroy();
  }
}

export async function contactLink(
  id,
  gateways,
  directory,
  onWithdraw = () => {},
  mode,
) {
  const { data, save } = profile(id, directory);
  const home = createContact(id);
  let peers,
    reviewed,
    rang = false,
    withdrawn = false,
    confirmed = false,
    ready = false,
    closed = false;
  const server = createServer(
    {
      ...tlsOptions,
      ...data.tls,
      requestCert: true,
      ALPNProtocols: [withdrawal],
      ca: [],
      handshakeTimeout: 4000,
    },
    (socket) => {
      socket.on('error', () => socket.destroy());
      if (
        closed ||
        !peers?.some(
          (p) =>
            p.id !== id &&
            p.fingerprint === socket.getPeerCertificate().fingerprint256,
        )
      )
        return socket.destroy();
      if (socket.alpnProtocol === withdrawal) {
        // The organizer is the first identity in the ordered review.
        // An old visit has a different digest even with remembered contacts.
        if (
          !ready ||
          peers[0].fingerprint !== socket.getPeerCertificate().fingerprint256
        )
          return socket.destroy();
        const expected = Buffer.from(reviewed.digest);
        let offset = 0;
        const deadline = setTimeout(() => socket.destroy(), 1600);
        socket.once('close', () => clearTimeout(deadline));
        socket.on('data', (chunk) => {
          if (!expected.subarray(offset, offset + chunk.length).equals(chunk))
            return socket.destroy();
          offset += chunk.length;
        });
        socket.on('end', () => {
          if (!ready || closed || offset !== expected.length)
            return socket.destroy();
          withdrawn = true;
          confirmed = ready = false;
          socket.end('closed');
          onWithdraw();
        });
        return;
      }
      socket.end(JSON.stringify(card()));
    },
  );
  server.maxConnections = 16;
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  server.listen(0, host);
  await once(server, 'listening');
  const address = { id, cert: data.tls.cert, port: server.address().port };
  function card() {
    return {
      id,
      key: home.pin,
      approval: confirmed ? reviewed.digest : null,
      // Only the saved organizer can announce this specific fresh review.
      calling: rang && id === peers[0].id ? reviewed.digest : undefined,
    };
  }
  function configure(contacts) {
    if (closed || peers || contacts.length < 2 || contacts.length > 8)
      throw Error('Invalid directory');
    const entries = contacts.map(({ id, cert, port }) => ({
      id,
      cert,
      port,
      fingerprint: pin(cert),
    }));
    if (
      new Set(entries.map((p) => p.fingerprint)).size !== entries.length ||
      new Set(entries.map((p) => p.id)).size !== entries.length ||
      !entries.some(
        (p) =>
          p.id === id && p.cert === address.cert && p.port === address.port,
      ) ||
      entries.some(
        (p) =>
          !/^[A-Za-z]{1,32}$/.test(p.id) ||
          !Number.isInteger(p.port) ||
          p.port <= 0 ||
          p.port > 65535 ||
          (Object.hasOwn(data.known, p.id) &&
            data.known[p.id] !== p.fingerprint),
      )
    )
      throw Error('Contact changed');
    // A remembered identity alone grants no permission to interrupt a TV.
    // The whole group including organizer order must have been saved here.
    if (
      mode === 'ring' &&
      (!Array.isArray(data.ringGroup) ||
        data.ringGroup.length !== entries.length ||
        entries.some(
          (p, i) =>
            data.ringGroup[i] !== p.id ||
            (p.id !== id && data.known[p.id] !== p.fingerprint),
        ))
    )
      throw Error('Contact group unavailable');
    server.setSecureContext({
      ...tlsOptions,
      ...data.tls,
      ca: entries.filter((p) => p.id !== id).map((p) => p.cert),
    });
    peers = entries;
  }
  async function collect() {
    if (closed || !peers) throw Error('Contact unavailable');
    const cards = await Promise.all(
      peers.map((p) => (p.id === id ? card() : exchange(data.tls, p))),
    );
    if (closed || new Set(cards.map((c) => c.key)).size !== peers.length)
      throw Error('Contact unavailable');
    const roster = cards.map((c) => [c.id, c.key]);
    const digest = createHash('sha256')
      .update(
        JSON.stringify([
          'Visit family v2',
          mode ?? 'visit',
          gateways,
          peers.map((p) => p.fingerprint),
          roster,
        ]),
      )
      .digest();
    return {
      cards,
      roster,
      digest: digest.toString('hex'),
      code: String(digest.readUInt32BE() % 1_000_000_000)
        .padStart(9, '0')
        .match(/.../g)
        .join(' '),
    };
  }
  async function review() {
    if (reviewed) throw Error('Already reviewed');
    reviewed = await collect();
    return { roster: reviewed.roster, code: reviewed.code };
  }
  function mayRing() {
    return (
      mode === 'ring' &&
      reviewed &&
      !closed &&
      !withdrawn &&
      !confirmed &&
      !rang
    );
  }
  function ring() {
    if (!mayRing() || id !== peers[0].id) return false;
    rang = true;
    return true;
  }
  async function receiveRing() {
    if (!mayRing() || id === peers[0].id) return false;
    // The coordinator only wakes this process. Fetch the request from the
    // caller via the pinned mutual TLS connection, independently on each Home.
    const caller = await exchange(data.tls, peers[0]).catch(() => null);
    if (
      !mayRing() ||
      caller?.calling !== reviewed.digest ||
      caller.key !== reviewed.roster[0][1]
    )
      return false;
    rang = true;
    return true;
  }
  function confirm(code) {
    if (mode === 'ring' && !rang) return false;
    if (closed || withdrawn || !reviewed || confirmed || code !== reviewed.code)
      return false;
    confirmed = true;
    return true;
  }
  async function seal() {
    if (!confirmed || ready || closed) throw Error('Missing confirmation');
    const { cards, digest } = await collect();
    if (
      !confirmed ||
      closed ||
      digest !== reviewed.digest ||
      cards.some((c) => c.approval !== digest)
    )
      throw Error('Group approval incomplete');
    ready = true;
    return true;
  }
  async function withdraw(target) {
    if (closed || !ready || id !== peers[0].id || target === id) return false;
    const peer = peers.find((p) => p.id === target);
    return peer
      ? exchange(data.tls, peer, reviewed.digest).catch(() => false)
      : false;
  }
  function remember() {
    if (!ready || closed) throw Error('Unapproved contact');
    // A new invitation never replaces contacts outside this visit.
    const known = { ...data.known };
    for (const peer of peers)
      if (peer.id !== id) known[peer.id] = peer.fingerprint;
    save(known, mode === 'save' ? peers.map((p) => p.id) : data.ringGroup);
    return true;
  }
  function prove(url, nonce, request) {
    return mode !== 'save' &&
      ready &&
      !closed &&
      gateways.some((g) => (g.url ?? g) === url)
      ? home.prove(url, nonce, request)
      : null;
  }
  function close() {
    if (closed) return;
    closed = true;
    for (const socket of sockets) socket.destroy();
    return new Promise((resolve) => server.close(resolve));
  }
  function stopRinging() {
    if (mode !== 'ring' || closed || !reviewed) return false;
    // Keep pinned identities. Only this Home's permission to ring changes.
    save(data.known, null);
    withdrawn = true;
    rang = confirmed = ready = false;
    return true;
  }
  function forget() {
    confirmed = ready = false;
    const known = { ...data.known };
    for (const peer of peers ?? []) delete known[peer.id];
    // Forget also removes the permission for this group to ring.
    save(known, null);
    return close();
  }
  return {
    address,
    configure,
    review,
    ring,
    receiveRing,
    stopRinging,
    confirm,
    seal,
    remember,
    withdraw,
    prove,
    forget,
    close,
  };
}
