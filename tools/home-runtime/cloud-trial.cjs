// Only a closed, packed Atlas trial can seed a cloud rehearsal.
// Never start the tested service against the source.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve, basename } = require('node:path');
function copyTrial(trial, dir) {
  assert.match(basename(trial), /^Garden-Trial-[A-Za-z0-9]+$/);
  assert.ok(fs.lstatSync(join(trial, 'Sources', 'Expeditions')).isDirectory());
  const base = join(trial, 'Home-v1');
  assert.ok(fs.lstatSync(base).isDirectory());
  assert.ok(!fs.existsSync(join(base, 'owner.lock')));
  assert.equal(fs.readdirSync(join(base, 'objects')).length, 0);
  for (const file of ['files.db', 'objects.db', 'files.version']) {
    const from = join(base, file);
    assert.ok(fs.lstatSync(from).isFile());
    assert.ok(!fs.existsSync(from + '-wal'));
    fs.copyFileSync(from, join(dir, file), fs.constants.COPYFILE_EXCL);
  }
}
module.exports = async function trial(run) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'cloud-rehearsal-'));
  try {
    copyTrial(resolve(process.argv[2]), dir);
    await run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
