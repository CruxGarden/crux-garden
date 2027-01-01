// Test-only broker and new Home profiles. Keep all private material in
// the temporary fixture and its anonymous child pipes.
const { randomBytes } = require('node:crypto');
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const {
  tvConnectServer,
} = require('../../../tools/home-runtime/tv-connect-server.cjs');

const [folder, mode] = process.argv.slice(2);
const random = () => randomBytes(32).toString('hex');
const service = tvConnectServer({
  key: randomBytes(32),
  relay: {
    grants: join(folder, 'grants'),
    address: 'turns:connect.crux.garden:5349',
  },
});
async function run() {
  const port = service.address().port;
  // Exercise the missing-receipt path through both kinds of native call.
  const remoteGroup = mode === 'remote-group' || mode === 'remote-group-relay';
  const remote = remoteGroup || mode === 'remote' || mode === 'remote-relay';
  const dropReceipt = remote || ['direct', 'saved-relay'].includes(mode);
  let rings = 0;
  let lookups = 0;
  async function post(body) {
    const res = await fetch('http://127.0.0.1:' + port + '/v1/tv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw Error();
    const reply = await res.json();
    if (body.action === 'ring' || body.action === 'ring-group') {
      rings++;
      if (dropReceipt) throw Error('Lost ring receipt');
    }
    if (body.action === 'find-ring') lookups++;
    return reply;
  }
  function checkRing() {
    if (rings !== 1 || lookups !== Number(dropReceipt)) throw Error();
  }
  const once =
    mode === 'fallback' || mode === 'preferred' || mode === 'both-blocked';
  const saved = remoteGroup || mode === 'saved' || mode === 'saved-relay';
  const relayed = mode === 'temporary-relay' || mode === 'saved-relay';
  const temporary = mode === 'temporary' || relayed || saved;
  const names = temporary ? ['one', 'two', 'three'] : ['one', 'two'];
  const clients = names.map((name) => {
    const path = join(folder, name);
    mkdirSync(path, { mode: 0o700 });
    const profile = random();
    const client = {
      restart() {
        // Packaged remotes start their own Home processes on a runner with
        // no source dependencies. Only in-process clients need this owner.
        const { tvGardens } = require('../../../apps/home-desktop/garden-view/tv-gardens.cjs');
        client.owner?.close();
        client.state = {};
        client.owner = tvGardens(
          path,
          profile,
          (data) => Object.assign(client.state, data),
          post,
          Date.now,
          (fn) => setTimeout(fn, 200),
        );
        return client.owner.action({ action: 'init' });
      },
      run: (op, fields = {}) =>
        client.owner.action({
          action: op,
          attempt: random().slice(0, 32),
          ...fields,
        }),
    };
    return client;
  });
  async function until(check) {
    for (let i = 0; i < 120; ++i) {
      if (check()) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error();
  }
  if (remote) {
    const { remoteMenus } = require('./remote-fixture.cjs');
    const exerciseRelay = mode === 'remote-relay' || mode === 'remote-group-relay';
    if (process.env.CG_TV_PACKAGED === '1') {
      if (mode !== 'remote-relay') throw Error();
      const { packagedPair } = require('./packaged-pair.cjs');
      await packagedPair(folder, post, (pair) =>
        remoteMenus(process.argv[4], pair, until, port, exerciseRelay));
    } else {
      await remoteMenus(process.argv[4], clients, until, port, exerciseRelay);
    }
    if (rings !== (remoteGroup ? 2 : exerciseRelay ? 5 : 4) || lookups !== rings) throw Error();
    process.stdout.write('complete\n');
    return;
  }
  for (const [i, c] of clients.entries()) {
    await c.restart();
    await c.run('enable');
    await c.run('relay', {
      value: !once && !temporary && (i === 0 || mode !== 'direct'),
    });
  }
  const [a, b] = clients;
  if (temporary) {
    await a.run(
      saved
        ? 'create-saved-trio'
        : relayed
          ? 'create-relay-trio'
          : 'create-trio',
    );
    for (const guest of clients.slice(1))
      await guest.run('join-trio', { code: a.state.view.code });
    await until(() =>
      clients.every(
        (c) =>
          c.state.view.state ===
          (saved ? 'saveTrioVerify' : relayed ? 'relayVerify' : 'trioVerify'),
      ),
    );
    for (const c of clients) {
      const { safety, contactId } = c.state.view;
      if (!safety || safety !== a.state.view.safety) throw Error();
      await c.run(
        saved ? 'save-trio' : relayed ? 'approve-relay-trio' : 'approve-trio',
        {
          id: contactId,
          safety,
        },
      );
    }
    if (saved) {
      await until(() => clients.every((c) => c.state.view.contacts[0]?.group));
      if (clients.some((c) => c.state.launch)) throw Error();
      for (const c of clients) await c.restart();
      // A guest initiates the return visit, independent of USB seat order.
      await b.run(relayed ? 'call-group-relay' : 'call-group', {
        id: b.state.view.contacts[0].id,
      });
      for (const guest of [a, clients[2]]) {
        await until(() => guest.state.view.state === 'incoming');
        const { inviteId, contactId, groupRelay } = guest.state.view;
        if (groupRelay !== relayed) throw Error();
        await guest.run(relayed ? 'answer-group-relay' : 'answer-group', {
          id: contactId,
          inviteId,
        });
      }
    }
    await until(() => clients.every((c) => c.state.launch?.trio));
    if (saved) checkRing();
    const calls = clients.map((c) => c.state.launch);
    process.stdout.write(JSON.stringify({ port, calls }) + '\n');
    return;
  }
  await a.run('create');
  await b.run('join', { code: a.state.view.code });
  await until(() => clients.every((c) => c.state.view.state === 'verify'));
  if (!a.state.view.safety || a.state.view.safety !== b.state.view.safety)
    throw Error();
  for (const c of clients)
    await c.run('confirm', {
      safety: c.state.view.safety,
      name: 'Fixture',
      avatar: 1,
    });
  await until(() => clients.every((c) => c.state.view.contacts.length === 1));
  for (const c of clients) await c.restart();
  await a.run(once ? 'call-fallback' : 'call', {
    id: a.state.view.contacts[0].id,
  });
  await until(() => b.state.view.state === 'incoming');
  if (once && (!b.state.view.relayOffered || b.state.view.relay)) throw Error();
  await b.run(once ? 'answer-fallback' : 'answer', {
    id: b.state.view.contactId,
    inviteId: b.state.view.inviteId,
  });
  await until(() => clients.every((c) => c.state.launch));
  checkRing();
  if (once && clients.some((c) => c.state.view.relay)) throw Error();
  const calls = clients.map((c) => c.state.launch);
  if (
    !calls[0].host ||
    calls[1].host ||
    calls.some((c) => !!c.profile.pass !== (mode !== 'direct'))
  )
    throw Error();
  process.stdout.write(JSON.stringify({ port, calls }) + '\n');
}
service.listen(0, '127.0.0.1', () =>
  run().catch(() => {
    console.error('Synthetic TV pairing failed');
    process.exit(1);
  }),
);
setTimeout(() => process.exit(1), mode === 'remote-relay' ? 240000 : mode.startsWith('remote') ? 180000 : 95000).unref();
