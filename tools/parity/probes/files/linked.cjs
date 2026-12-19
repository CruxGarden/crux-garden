// Disposable, loopback-only Home fixture. The parent consumes the invitation
// through a private pipe. Never print its value in a test report.
const { join } = require('node:path');
const assert = require('node:assert/strict');
const { startHome } = require(join(process.argv[2], 'home.cjs'));

async function main() {
  const home = await startHome(process.argv[2], process.argv[3], {
    loopbackPairing: true,
  });
  try {
    const url = new URL(home.url);
    async function api(path, body) {
      const response = await fetch(url.origin + '/api/' + path, {
        headers: {
          Authorization: 'Bearer ' + url.hash.slice(1),
          'Content-Type': 'application/json',
        },
        method: body ? 'POST' : 'GET',
        body: body && JSON.stringify(body),
      });
      assert.equal(response.status, 200);
      return response.json();
    }
    const initial = await api('shelf');
    const id = initial.items[0].id;
    const note = await api('shelf', {
      op: 'create',
      id,
      garden: false,
      revision: initial.revision,
      title: 'Dewdrop',
      text: 'Golden',
    });
    const folder = await api('shelf', {
      op: 'create',
      id,
      garden: true,
      revision: note.revision,
      title: 'Observatory',
      text: '',
    });
    let revision = folder.revision;
    for (let i = 1; i <= 7; i++) {
      ({ revision } = await api('shelf', {
        op: 'create',
        id: folder.focus,
        garden: false,
        revision,
        title: 'Trail ' + i,
        text: 'Observation ' + i,
      }));
    }
    const invite = await api('devices', {
      op: 'invite',
      name: 'Trial',
      host: '127.0.0.1',
      edit: true,
      manage: true,
    });
    process.stdout.write('INVITE ' + invite.code + '\n');
    for await (const message of process.stdin) {
      if (message.toString().trim() === 'check') {
        const row = (await api('shelf')).items.find((i) => i.id === note.focus);
        assert.equal(row.parent, id);
        assert.equal(row.text.toLowerCase(), 'forestgolden');
        assert.deepEqual(row.tags, ['dawn']);
        return;
      }
      throw Error('Trial interrupted');
    }
  } finally {
    await home.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
