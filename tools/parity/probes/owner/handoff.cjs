// FileSession routes the two desktop actions to a private socket instead
// of the system browser. No profile, URL or credential enters the report.
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');

module.exports = async function launch(t) {
  const child = spawn(process.env.GARDEN_QT_OWNER_PROBE, ['--ai-off'], {
    env: { ...process.env, QT_QPA_PLATFORM: 'offscreen' },
    stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
  });
  const pipe = child.stdio[3];
  const lines = createInterface({ input: pipe });
  const closed = once(child, 'close');
  const read = async () => {
    const result = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(15000) }),
      closed.then(() => { throw Error('Desktop owner stopped early'); }),
    ]);
    return JSON.parse(result[0]);
  };
  try {
    const { url, devicesUrl } = await read();
    if (!/^http:\/\/127\.0\.0\.1:\d+\/#\w{64}$/.test(url) ||
        devicesUrl !== url.replace('#', '#devices:'))
      throw Error('Desktop browser action failed');
    t.diagnostic('QT_HANDOFF');
    return {
      url,
      devicesUrl,
      async navigate(packet) {
        const result = read();
        pipe.write(JSON.stringify(packet) + '\n');
        return result;
      },
      async close() {
        pipe.end();
        if ((await closed)[0] !== 0) throw Error('Desktop owner did not close cleanly');
      },
    };
  } catch (error) {
    pipe.end();
    await closed;
    throw error;
  }
};
