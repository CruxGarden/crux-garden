// Only mount the owner's loopback endpoint, in a fixed, private sibling
// directory. Keeping it outside Home avoids including it in profile backups.
const fs = require('node:fs/promises');
const { join } = require('node:path');
const exec = require('node:util').promisify(
  require('node:child_process').execFile,
);
const options = {
  timeout: 10000,
  env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
};

async function privateDirectory(path) {
  try {
    await fs.mkdir(path, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  const stat = await fs.lstat(path);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077)
    throw Error('Unavailable directory.');
}

const mountNames = new Map([
  ['jellyfin', 'Jellyfin'],
  ['kiwix', 'Kiwix'],
  ['retroarch', 'RetroArch'],
]);
async function mountLibrary(directory, url, app) {
  if (!mountNames.has(app)) throw Error('Unavailable application.');
  const parent = (await fs.realpath(directory)) + '-' + mountNames.get(app);
  await privateDirectory(parent);
  const path = join(parent, 'Media');
  await privateDirectory(path);
  if ((await fs.readdir(path)).length) throw Error('Folder in use.');
  await exec(
    '/sbin/mount_webdav',
    ['-S', '-o', 'rdonly,nobrowse', url, path],
    options,
  );
  const device = (await fs.stat(path)).dev;
  return {
    path,
    async active() {
      const stat = await fs.lstat(path);
      return (
        stat.isDirectory() &&
        stat.dev === device &&
        device !== (await fs.stat(parent)).dev
      );
    },
    async stop() {
      if (!(await this.active())) return;
      try {
        await exec('/sbin/umount', [path], options);
      } catch (error) {
        // Media scanners can retain the last open handle. Only disconnect our
        // own read-only volume, never another mount that took over the path.
        if (await this.active())
          await exec('/sbin/umount', ['-f', path], options);
      }
    },
  };
}
module.exports = { mountLibrary };
