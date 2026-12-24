'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { familyPass } = require('./family-pass.cjs');

const relay = 'turns:family.example.org:443';
const loopback = 'turn:127.0.0.1:3478?transport=tcp';
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const mode = (file) => fs.lstatSync(file).mode & 0o7777;

function fixture(t) {
  const root = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'family-pass-')),
  );
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const grants = path.join(root, 'grants');
  const output = path.join(root, 'home.family-relay');
  return { root, grants, output };
}

function cli(...args) {
  return spawnSync(
    process.execPath,
    [path.join(__dirname, 'family-pass.cjs'), ...args],
    { encoding: 'utf8', timeout: 5000 },
  );
}

test('a short family pass lasts ten minutes and can be revoked early', (t) => {
  const { grants, output } = fixture(t);
  const now = Math.floor(Date.now() / 1000);
  const id = familyPass(['issue-short', grants, loopback, output]);
  const expires = read(output).expires;
  assert.ok(
    expires >= now + 600 && expires <= Math.floor(Date.now() / 1000) + 600,
  );
  assert.equal(read(path.join(grants, id + '.json')).expires, expires);
  familyPass(['revoke', grants, id]);
  assert.deepEqual(fs.readdirSync(grants), []);
});

test('issue separate private passes and revoke just one Home by public ID', (t) => {
  const { grants, output } = fixture(t);
  const ids = [];
  for (const [action, days] of [
    ['issue', 1],
    ['issue-family', 90],
  ]) {
    const file = output + days;
    const before = Math.floor(Date.now() / 1000);
    const result = cli(action, grants, relay, file);
    const after = Math.floor(Date.now() / 1000);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, '');
    assert.ok(/^[a-f0-9]{32}\n$/.test(result.stdout));
    const user = result.stdout.trim();
    ids.push(user);
    const record = path.join(grants, user + '.json');
    assert.equal(mode(grants), 0o700);
    for (const name of [file, record]) {
      assert.equal(mode(name), 0o600);
      assert.ok(fs.lstatSync(name).isFile());
      assert.equal(fs.lstatSync(name).nlink, 1);
    }
    const grant = read(record);
    assert.deepEqual(Object.keys(grant).sort(), [
      'credential',
      'expires',
      'user',
    ]);
    assert.equal(grant.user, user);
    assert.ok(/^[a-f0-9]{64}$/.test(grant.credential));
    assert.ok(Number.isSafeInteger(grant.expires));
    assert.ok(grant.expires >= before + days * 86400);
    assert.ok(grant.expires <= after + days * 86400);
    const pass = read(file);
    assert.equal(pass.format, 'crux-family-relay-1');
    assert.equal(pass.address, relay);
    assert.equal(pass.user, user);
    assert.equal(pass.expires, grant.expires);
    assert.ok(pass.credential === grant.credential);
  }
  assert.notEqual(ids[0], ids[1]);
  assert.ok(read(output + 1).credential !== read(output + 90).credential);
  const revoked = cli('revoke', grants, ids[0]);
  assert.equal(revoked.status, 0);
  assert.equal(revoked.stdout + revoked.stderr, '');
  assert.deepEqual(fs.readdirSync(grants), [ids[1] + '.json']);
  assert.equal(cli('revoke', grants, ids[0]).status, 1);
  assert.ok(fs.existsSync(output + 1));
  assert.equal(cli('revoke', grants, ids[1]).status, 0);
  assert.deepEqual(fs.readdirSync(grants), []);
});

test('only dotted TLS hostnames and the exact TCP loopback fixture', (t) => {
  const { grants, output } = fixture(t);
  for (const address of [
    'turn:family.example.org:443',
    'turns:localhost:443',
    'turns:127.0.0.1:443',
    'turns:[::1]:443',
    'turns:family.example.org',
    'turns:family.example.org:0',
    'turns:family.example.org:65536',
    'turns:family.example.org:0443',
    'turns:family..org:443',
    'turns:-family.example.org:443',
    'turns:family-.example.org:443',
    'turns:' + 'a'.repeat(64) + '.org:443',
    'turns:' + 'family.'.repeat(40) + 'org:443',
    'turns:abc@family.example.org:443',
    relay + '?transport=udp',
    relay + '?transport=tcp',
    relay + '/path',
    relay + '\n',
    'turn:127.0.0.1:3478',
    'turn:127.0.0.1:3478?transport=udp',
    'turn:127.0.0.2:3478?transport=tcp',
    'turn:127.0.0.1:65536?transport=tcp',
  ]) {
    assert.throws(() => familyPass(['issue', grants, address, output]));
  }
  assert.ok(!fs.existsSync(output));
  familyPass(['issue', grants, loopback, output]);
  assert.equal(read(output).address, loopback);
  assert.equal(fs.readdirSync(grants).length, 1);
});

test('reject unsafe folders, redirected paths, nested output and overwrites', (t) => {
  const { root, grants, output } = fixture(t);
  const issue = (dir, file) => familyPass(['issue', dir, relay, file]);
  fs.mkdirSync(grants, { mode: 0o700 });
  const shared = path.join(root, 'shared');
  fs.mkdirSync(shared);
  fs.chmodSync(shared, 0o750);
  const alias = path.join(root, 'alias');
  fs.symlinkSync(root, alias);
  for (const [dir, file] of [
    ['grants', output],
    [grants, 'pass'],
    [shared, output],
    [grants, path.join(shared, 'pass')],
    [grants, path.join(grants, 'pass')],
    [grants, path.join(alias, 'pass')],
    [path.join(alias, 'grants'), output],
    [grants, grants + '/../pass'],
  ]) {
    assert.throws(() => issue(dir, file));
  }
  const old = path.join(root, 'old');
  fs.writeFileSync(old, 'keep', { mode: 0o600 });
  fs.symlinkSync(old, output);
  assert.throws(() => issue(grants, output));
  assert.throws(() => issue(grants, old));
  assert.equal(fs.readFileSync(old, 'utf8'), 'keep');
  assert.ok(fs.lstatSync(output).isSymbolicLink());
  fs.unlinkSync(output);
  fs.symlinkSync(old + '.absent', output);
  assert.throws(() => issue(grants, output));
  assert.ok(!fs.existsSync(old + '.absent'));
  assert.deepEqual(fs.readdirSync(grants), []);
});

test('revoke refuses traversal, aliases and exposed or multiply linked grants', (t) => {
  const { grants, output } = fixture(t);
  const user = familyPass(['issue', grants, relay, output]);
  const file = path.join(grants, user + '.json');
  const revoke = () => familyPass(['revoke', grants, user]);
  for (const id of ['../home', user + '.json', 'A'.repeat(32), user + '\n'])
    assert.throws(() => familyPass(['revoke', grants, id]));
  fs.chmodSync(grants, 0o755);
  assert.throws(revoke);
  fs.chmodSync(grants, 0o700);
  fs.chmodSync(file, 0o640);
  assert.throws(revoke);
  fs.chmodSync(file, 0o600);
  fs.linkSync(file, output + '.extra');
  assert.throws(revoke);
  fs.unlinkSync(file);
  fs.symlinkSync(output, file);
  assert.throws(revoke);
  assert.ok(fs.lstatSync(file).isSymbolicLink());
  assert.ok(fs.existsSync(output));
});

test('rollback both files if the relay record fails to flush', (t) => {
  const { grants, output } = fixture(t);
  const flush = fs.fsyncSync;
  let count = 0;
  t.mock.method(fs, 'fsyncSync', (fd) => {
    if (++count === 2) throw Error('fixture write failure');
    flush(fd);
  });
  assert.throws(() => familyPass(['issue', grants, relay, output]));
  assert.equal(count, 2);
  assert.ok(!fs.existsSync(output));
  assert.deepEqual(fs.readdirSync(grants), []);
});

test('a grant ID collision preserves the original and removes the new pass', (t) => {
  const { grants, output } = fixture(t);
  const open = fs.openSync;
  let original;
  t.mock.method(fs, 'openSync', (file, ...args) => {
    if (!original && path.dirname(file) === grants) {
      original = file;
      fs.writeFileSync(file, 'keep', { flag: 'wx', mode: 0o600 });
    }
    return open(file, ...args);
  });
  assert.throws(() => familyPass(['issue-family', grants, relay, output]));
  assert.ok(!fs.existsSync(output));
  assert.equal(fs.readFileSync(original, 'utf8'), 'keep');
});

test('failure never prints arguments, credentials or private paths', (t) => {
  const { root, grants, output } = fixture(t);
  const secret = 'private-credential-fixture';
  const failure = cli(
    'issue',
    grants,
    'turns:' + secret + '@relay.test:443',
    output,
  );
  assert.equal(failure.status, 1);
  assert.equal(failure.stdout, '');
  assert.ok(failure.stderr && !failure.stderr.includes(secret));
  assert.ok(!failure.stderr.includes(root));
  assert.ok(!fs.existsSync(output));
});
