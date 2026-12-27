import { EventEmitter, once } from 'node:events';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { createContact } from './contacts.mjs';
import { Standby } from './standby.mjs';
import { startTrial } from './server.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { openTrial } from './trial.mjs';

test(
  'a forwarded invitation cannot admit another contact or consume the invited seat',
  { timeout: 30000 },
  async (t) => {
    const trial = await openTrial();
    t.after(() => trial.close());
    const invitation = trial.invite('Rowan');
    const other = await trial.participant('Fern', invitation);
    const status = other.getByRole('status');
    await other.waitForFunction(() =>
      ['Ready', 'Invitation closed'].includes(
        document.querySelector('[role=status]').textContent,
      ),
    );
    assert.equal(await status.innerText(), 'Invitation closed');
    assert.equal(await other.locator('video,button').count(), 0);
    assert.equal(trial.room.members.size, 0);
    const right = await trial.participant('Rowan', invitation);
    await right.getByRole('button', { name: 'Audio only' }).click();
    await right.getByText(/^Connected/).waitFor();
    assert.deepEqual([...trial.room.members.keys()], ['Rowan']);
    assert.deepEqual(trial.errors, []);
  },
);

test(
  'an approved standby ticket still needs its contact and a fresh challenge from that gateway',
  { timeout: 15000 },
  async (t) => {
    const backup = new Standby();
    const primary = createServer().listen(0, '127.0.0.1');
    t.after(() => primary.close());
    await once(primary, 'listening');
    const channel = new EventEmitter();
    const claim = backup.follow(channel, primary.address().port);
    backup.origin = 'http://127.0.0.1:' + primary.address().port;
    const server = await startTrial({ standby: backup });
    t.after(async () => {
      backup.close();
      await server.close();
    });
    const url = server.origin.replace('http:', 'ws:') + '/room';
    const guest = createContact('Fern');
    const wrong = createContact('Fern');
    const msg = { id: 'Fern', ticket: randomBytes(32).toString('base64url') };
    backup.checkpoint({
      epoch: 5,
      roster: [
        {
          ...msg,
          pin: guest.pin,
          video: false,
          allowDirect: true,
          allowed: [],
        },
        {
          id: 'Rowan',
          pin: createContact('Rowan').pin,
          ticket: randomBytes(32).toString('base64url'),
          video: false,
          allowDirect: true,
          allowed: [],
        },
      ],
    });
    async function denied(prove) {
      const ws = new WebSocket(url, { origin: backup.origin });
      const [challenge] = await once(ws, 'message');
      const proof = prove(JSON.parse(challenge).nonce);
      const closed = once(ws, 'close');
      ws.send(JSON.stringify({ ...msg, proof }));
      assert.equal((await closed)[0], 4003);
      assert.equal(server.room.members.size, 0);
      return proof;
    }
    // Even the right contact cannot turn a partition into a transfer.
    const previous = await denied((nonce) => guest.prove(url, nonce, msg));
    primary.close();
    channel.emit('disconnect');
    assert.equal(await claim, true);
    await denied(() => previous);
    await denied((nonce) => wrong.prove(url, nonce, msg));
    await denied((nonce) => guest.prove(backup.origin, nonce, msg));
    await denied((nonce) =>
      guest.prove(url, nonce, { id: 'Fern', resume: msg.ticket }),
    );
  },
);
