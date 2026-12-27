// Standalone operator tool. No Home profile, relay connection or credentials
// on the command line. The only successful output is a public revocation ID.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

function check(condition) {
  if (!condition) throw Error('Invalid family relay pass request.');
}

function validRelay(address) {
  if (typeof address !== 'string') return false;
  const local = /^turn:127\.0\.0\.1:([1-9]\d{0,4})\?transport=tcp$/.exec(
    address,
  );
  if (local) return Number(local[1]) <= 65535;
  const tls = /^turns:([a-zA-Z0-9.-]{1,253}):([1-9]\d{0,4})$/.exec(address);
  if (!tls || Number(tls[2]) > 65535) return false;
  const labels = tls[1].split('.');
  return (
    labels.length > 1 &&
    /^[a-zA-Z]/.test(labels.at(-1)) &&
    labels.every((label) => /^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(label))
  );
}

function absolute(input) {
  check(typeof input === 'string' && path.resolve(input) === input);
  // macOS exposes its temporary directories through these system aliases.
  if (process.platform === 'darwin' && /^\/(?:var|tmp)(?:\/|$)/.test(input))
    return '/private' + input;
  return input;
}

function privateFolder(dir) {
  const info = fs.lstatSync(dir);
  check(
    info.isDirectory() &&
      info.uid === process.geteuid() &&
      (info.mode & 0o7777) === 0o700 &&
      fs.realpathSync.native(dir) === dir,
  );
}

function privateFile(info) {
  check(
    info.isFile() &&
      info.nlink === 1 &&
      info.uid === process.geteuid() &&
      (info.mode & 0o7777) === 0o600,
  );
}

function create(file, record, created) {
  // Exclusive creation also refuses dangling symlinks. Never truncate,
  // chmod or clean up an existing file, even on a grant ID collision.
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    const info = fs.fstatSync(fd);
    created.push({ file, info });
    privateFile(info);
    fs.writeFileSync(fd, JSON.stringify(record) + '\n');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function familyPass(args) {
  const [action, folder, value, destination] = args;
  const grants = absolute(folder);
  if (action === 'revoke') {
    check(
      args.length === 3 &&
        typeof value === 'string' &&
        /^[0-9a-f]{32}$/.test(value),
    );
    privateFolder(grants);
    const file = path.join(grants, value + '.json');
    privateFile(fs.lstatSync(file));
    fs.unlinkSync(file);
    return;
  }
  check(
    ['issue', 'issue-family', 'issue-short'].includes(action) &&
      args.length === 4 &&
      validRelay(value),
  );
  const output = absolute(destination);
  check(output !== grants && !output.startsWith(grants + path.sep));
  privateFolder(path.dirname(output));
  if (!fs.lstatSync(grants, { throwIfNoEntry: false })) {
    privateFolder(path.dirname(grants));
    fs.mkdirSync(grants, { mode: 0o700 });
  }
  privateFolder(grants);

  const seconds =
    action === 'issue-short'
      ? 600
      : (action === 'issue-family' ? 90 : 1) * 86400;
  const grant = {
    user: randomBytes(16).toString('hex'),
    credential: randomBytes(32).toString('hex'),
    expires: Math.floor(Date.now() / 1000) + seconds,
  };
  const created = [];
  try {
    // Finish the owner's copy before the relay can accept the grant.
    create(
      output,
      { format: 'crux-family-relay-1', address: value, ...grant },
      created,
    );
    create(path.join(grants, grant.user + '.json'), grant, created);
    return grant.user;
  } catch (error) {
    for (const { file, info } of created.reverse()) {
      const current = fs.lstatSync(file, { throwIfNoEntry: false });
      if (current?.dev === info.dev && current.ino === info.ino)
        fs.unlinkSync(file);
    }
    throw error;
  }
}

module.exports = { familyPass };
if (require.main === module) {
  try {
    const id = familyPass(process.argv.slice(2));
    if (id) console.log(id);
  } catch {
    // Never echo an argument, private path, grant contents or filesystem error.
    console.error(
      'Could not change the family relay pass. Use absolute paths and private folders (0700).\n' +
        '  issue-short <grant folder> turns:hostname:port <new pass file>   (10 minutes)\n' +
        '  issue <grant folder> turns:hostname:port <new pass file>         (24 hours)\n' +
        '  issue-family <grant folder> turns:hostname:port <new pass file>  (90 days)\n' +
        '  revoke <grant folder> <grant ID>\n' +
        'Choose a new pass filename outside the grant folder.',
    );
    process.exitCode = 1;
  }
}
