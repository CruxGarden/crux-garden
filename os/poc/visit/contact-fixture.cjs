// Test-only broker and new Home profiles. Keep all private material in
// the temporary fixture and its anonymous child pipes.
const { randomBytes } = require('node:crypto');
const { join } = require('node:path');
const { mkdirSync } = require('node:fs');
const {
  tvGardens,
} = require('../../../apps/home-desktop/garden-view/tv-gardens.cjs');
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
  async function post(body) {
    const res = await fetch('http://127.0.0.1:' + port + '/v1/tv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw Error();
    return res.json();
  }
  const saved = mode === 'saved' || mode === 'saved-relay';
  const relayed = mode === 'temporary-relay' || mode === 'saved-relay';
  const temporary = mode === 'temporary' || relayed || saved;
  const names = temporary ? ['one', 'two', 'three'] : ['one', 'two'];
  const clients = names.map((name) => {
    const path = join(folder, name);
    mkdirSync(path, { mode: 0o700 });
    const state = {};
    const { action } = tvGardens(
      path,
      random(),
      (data) => Object.assign(state, data),
      post,
      Date.now,
      (fn) => setTimeout(fn, 200),
    );
    return {
      state,
      run: (op, fields = {}) => action({ action: op, ...fields }),
    };
  });
  async function until(check) {
    for (let i = 0; i < 120; ++i) {
      if (check()) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw Error();
  }
  for (const [i, c] of clients.entries()) {
    await c.run('init');
    await c.run('enable');
    await c.run('relay', {
      value: !temporary && (i === 0 || mode !== 'direct'),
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
  await a.run('call', { id: a.state.view.contacts[0].id });
  await until(() => b.state.view.state === 'incoming');
  await b.run('answer', {
    id: b.state.view.contactId,
    inviteId: b.state.view.inviteId,
  });
  await until(() => clients.every((c) => c.state.launch));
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
setTimeout(() => process.exit(1), 95000).unref();
