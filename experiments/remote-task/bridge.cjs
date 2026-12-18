// Test harness only. Peer and pairing come from the local Iroh test.
// The request never supplies a filesystem path, a device grant or a mutation.
const { fixture } = require('./fixture.cjs');
const { reader } = require('./reader.cjs');
const { createInterface } = require('node:readline');
console.log = console.info = console.debug = console.error;

async function run() {
  const paired = process.argv[2];
  const { owner, draft, rows, mutate, close } = await fixture();
  try {
    const view = reader(owner, (peer) =>
      peer === paired ? { member: rows[0].id, device: rows[1].id } : null,
    );
    const send = (value) => process.stdout.write(JSON.stringify(value) + '\n');
    send(draft);
    for await (const line of createInterface({ input: process.stdin })) {
      const [peer, request] = JSON.parse(line);
      // Only the test driver can issue this local action between exchanges.
      if (peer === null && request === 'move-out') {
        await mutate('move', draft, rows[6].id);
        send('moved');
      } else if (typeof request === 'string' && request.startsWith('read ')) {
        const result = await view(peer, { op: 'read', id: request.slice(5) });
        send(result ?? 'denied');
      } else send('denied');
    }
  } finally {
    await close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
