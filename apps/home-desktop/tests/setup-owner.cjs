// Only the dedicated HOME_SETUP_CHECK build launches this test owner.
// Keep the miniature catalogue, transport and worker outside the install.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join, dirname } = require('node:path');
const { tmpdir } = require('node:os');
const { createHash } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const vm = require('node:vm');
const [, , bundle, profile, ...policy] = process.argv;
assert.deepEqual(policy, ['drafts', 'home', 'device:']);
assert.equal(process.env.CRUX_OS_SESSION, undefined);
assert.equal(dirname(fs.realpathSync(profile)), fs.realpathSync(tmpdir()));
const marker = join(profile, 'setup-check');
const trail = join(profile, 'setup-events');
const offline = fs.existsSync(trail);
if (offline) assert.match(fs.readFileSync(trail, 'utf8'), /^DD[RST]*$/);
else {
  assert.equal(fs.readFileSync(marker, 'utf8'), 'isolated');
  fs.unlinkSync(marker);
}
const { startHome, serve, launchPolicy } = require(bundle);
assert.equal(launchPolicy(policy).managedLocal, true);
const model = 'qwen2.5-0.5b';
const sample = Buffer.from('GGUF test bytes');
const mark = (event) => fs.appendFileSync(trail, event);
if (offline) mark('R');
const network = {
  get(url, { signal }, accept) {
    mark('D');
    assert(!offline);
    assert.equal(url.hostname, 'huggingface.co');
    const req = new EventEmitter();
    req.setTimeout = () => {};
    // First attempt stalls in the middle for Back. The next stalls just
    // after its final write for abrupt service loss before publication.
    const first = fs.statSync(trail).size === 1;
    const stream = new Readable({ read() {} });
    Object.assign(stream, { statusCode: 200, headers: {} });
    signal.addEventListener('abort', () => stream.destroy(signal.reason), {
      once: true,
    });
    stream.push(first ? sample.subarray(0, 4) : sample);
    queueMicrotask(() => accept(stream));
    return req;
  },
};
const weights = {};
const source = fs.readFileSync(
  join(__dirname, '../garden-view/gyro-weights.cjs'),
  'utf8',
);
vm.runInNewContext(source + '\nmodule.pins = catalog;', {
  module: weights,
  Buffer,
  process,
  URL,
  AbortSignal,
  require(id) {
    if (id === 'node:https') return network;
    if (id === 'node:fs/promises') {
      // Only the isolated device check sees this small simulated disk.
      const installed = join(profile, 'gyro-models', model + '-instruct-q4_k_m.gguf');
      return {
        ...fs.promises,
        statfs: async () => ({
          bavail: fs.existsSync(installed) ? 0n : 1000000n,
          bsize: 4096n,
        }),
      };
    }
    assert(['node:os', 'node:path', 'node:crypto'].includes(id));
    return require(id);
  },
});
Object.assign(weights.pins[0], {
  bytes: sample.length,
  sha256: createHash('sha256').update(sample).digest('hex'),
});
const managedLocal = {
  available: () => true,
  weights: weights.exports.createWeights(profile),
  createEngine: () => ({
    async start({ fd, model: id, signal }) {
      signal.throwIfAborted();
      assert.equal(id, model);
      const bytes = Buffer.alloc(sample.length);
      assert.equal(fs.readSync(fd, bytes, 0, bytes.length, 0), bytes.length);
      assert.deepEqual(bytes, sample);
      mark('S');
    },
    async streamChat({ onText }) {
      mark('T');
      onText('Iris');
      return 'Iris';
    },
    async close() {},
  }),
};
console.log = console.info = console.debug = console.error;
const send = (packet) => process.stdout.write(JSON.stringify(packet) + '\n');
startHome(dirname(bundle), profile, {
  managedLocal,
  access: () => 'drafts',
  expectedProfile: process.env.CRUX_HOME_EXPECTED_PROFILE,
  changed: () => send({ changed: true }),
  building: (atlasBuilding) => send({ atlasBuilding }),
}).then((home) => {
  send({ web: home.url, profile: home.profile });
  return serve(home);
});
