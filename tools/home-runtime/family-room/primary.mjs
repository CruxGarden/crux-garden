// Ephemeral Birch gateway. The outer test harness owns the LiveKit process
// so it can clean up even when this process is killed without warning.
import { startTrial, names } from './server.mjs';
process.once('disconnect', () => process.exit(0));
process.once('message', async ({ contacts, url, host }) => {
  const primary = await startTrial({
    contacts,
    backup: { url, checkpoint: (snapshot) => process.send({ snapshot }) },
    launch: async () => ({
      ...host,
      closed: new Promise(() => {}),
      stop: () => {},
    }),
  });
  const invites = Object.fromEntries(
    names.map((name) => [name, primary.invite(name)]),
  );
  process.send({ origin: primary.origin, invites });
});
