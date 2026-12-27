// Ephemeral Birch gateway. The outer test harness owns the LiveKit process
// so it can clean up even when this process is killed without warning.
import { startTrial, names } from './server.mjs';
process.once('disconnect', () => process.exit(0));
process.once('message', async ({ contacts, url, host, secure }) => {
  const primary = await startTrial({
    contacts,
    secure,
    backup: {
      url,
      checkpoint: (snapshot) => process.send({ snapshot }),
      retire: () => {
        void primary.close({ transfer: true }).then(() => process.exit(0));
      },
    },
    launch: async () => ({
      ...host,
      closed: new Promise(() => {}),
      stop: () => {},
    }),
  });
  function invitations() {
    return Object.fromEntries(
      names
        .filter((name) => Object.hasOwn(contacts, name))
        .map((name) => [name, primary.invite(name)]),
    );
  }
  process.on('message', ({ revoke, roster }) => {
    if (revoke) primary.revoke(revoke);
    if (roster) {
      primary.authorize(roster);
      process.send({ approved: invitations() });
    }
  });
  process.send({
    origin: primary.origin,
    gateway: primary.gateway,
    invites: invitations(),
  });
});
