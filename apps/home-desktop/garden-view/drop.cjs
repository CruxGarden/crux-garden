// The browser supplies bytes and relative names, never a native source URL.
const fs = require('node:fs/promises');
const { join, dirname } = require('node:path');
const { tmpdir } = require('node:os');
const { pathToFileURL } = require('node:url');
const { safeName } = require('../../../packages/migration-engine/src/files.ts');
async function receiveDrop(req, commit, visitSave = false, importsAllowed) {
  // A confirmed personal visit is one file streamed to a private directory.
  // Keep the batch budget unchanged for normal browser drops.
  const limit = visitSave ? Number.MAX_SAFE_INTEGER : 4 * 1024 ** 3;
  const size = Number(req.headers['content-length']);
  if (!Number.isSafeInteger(size) || size < 1 || size > limit + 65536)
    return 413;
  const root = await fs.mkdtemp(join(tmpdir(), 'home-drop-'));
  let header = Buffer.alloc(0),
    plan,
    index = 0,
    handle,
    remaining;
  try {
    for await (let chunk of req) {
      if (importsAllowed && !importsAllowed()) return 403;
      if (!plan) {
        const end = chunk.indexOf(10);
        header = Buffer.concat([
          header,
          end < 0 ? chunk : chunk.subarray(0, end),
        ]);
        if (header.length > 65535) return 413;
        if (end < 0) continue;
        plan = JSON.parse(header.toString('utf8'));
        if (
          !Array.isArray(plan.files) ||
          !plan.files.length ||
          plan.files.length > 500 ||
          (visitSave && plan.files.length !== 1) ||
          typeof plan.id !== 'string' ||
          typeof plan.revision !== 'string'
        )
          return 400;
        let total = 0;
        for (const file of plan.files) {
          if (
            typeof file.path !== 'string' ||
            ((visitSave || importsAllowed) && /[\\/]/.test(file.path)) ||
            safeName(file.path)
              .split('/')
              .some((x) => x.startsWith('.')) ||
            !Number.isSafeInteger(file.size) ||
            file.size < 0
          )
            return 400;
          total += file.size;
        }
        if (total > limit || total + header.length + 1 !== size) return 400;
        chunk = chunk.subarray(end + 1);
      }
      while (index < plan.files.length) {
        if (!handle) {
          const file = plan.files[index];
          const path = join(root, file.path);
          await fs.mkdir(dirname(path), { recursive: true, mode: 0o700 });
          handle = await fs.open(path, 'wx', 0o600);
          remaining = file.size;
        }
        const len = Math.min(chunk.length, remaining);
        if (len) await handle.writeFile(chunk.subarray(0, len));
        remaining -= len;
        chunk = chunk.subarray(len);
        if (remaining) break;
        await handle.close();
        handle = null;
        index++;
      }
      if (chunk.length) return 400;
    }
    if (!plan || index !== plan.files.length) return 400;
    return await commit(plan, pathToFileURL(root).href);
  } catch (e) {
    return e.code === 'ENOSPC' ? 507 : 400;
  } finally {
    await handle?.close();
    await fs.rm(root, { recursive: true, force: true });
  }
}
module.exports = { receiveDrop };
