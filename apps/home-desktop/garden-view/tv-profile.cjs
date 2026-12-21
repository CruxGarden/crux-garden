// The OS keeps the owner fingerprint above the whole Qt data tree. Moving
// that tree must not turn an update or a restart into a new installation.
const fs = require('node:fs');
const { isAbsolute, join } = require('node:path');
const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
const { firstMarker, finishLink } = require('./first-start.cjs');
const { syncDirectory } = require('./object-store.cjs');
const unavailable = () => {
  throw Error('Restore the original TV library before opening Home.');
};

function readIdentity(path) {
  let fd;
  try {
    fd = fs.openSync(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  try {
    const info = fs.fstatSync(fd);
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      info.uid !== process.getuid() ||
      info.size !== 64 ||
      (info.mode & 0o077)
    )
      unavailable();
    const value = fs.readFileSync(fd, 'utf8');
    if (!/^[0-9a-f]{64}$/.test(value)) unavailable();
    return value;
  } finally {
    fs.closeSync(fd);
  }
}

function tvProfile(home, directory, retry) {
  if (
    !isAbsolute(home) ||
    directory !== join(home, '.local', 'share', 'Crux Garden Home', 'Home-v1')
  )
    unavailable();
  const path = join(home, '.crux-home-profile');
  finishLink(path);
  const original = readIdentity(path);
  if (retry !== undefined && retry !== original) unavailable();
  return {
    expected: original,
    confirm(identity) {
      if (typeof identity !== 'string' || !/^[0-9a-f]{64}$/.test(identity))
        unavailable();
      if (original === undefined) {
        // First setup or first start after upgrading an unpinned image.
        // Never replace an existing record, even after a failed write.
        firstMarker(path, identity);
      } else {
        // The previous attempt may have failed to persist the directory.
        syncDirectory(home);
      }
      if (readIdentity(path) !== identity) unavailable();
    },
  };
}

module.exports = { tvProfile };
