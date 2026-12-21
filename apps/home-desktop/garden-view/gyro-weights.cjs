// Public Apache-2.0 Qwen GGUF files. Check the Git LFS pointer at each
// repository revision for the SHA-256 of the actual file (not the Xet hash).
const fs = require('node:fs/promises');
const https = require('node:https');
const os = require('node:os');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const catalog = [
  {
    id: 'qwen2.5-0.5b',
    name: 'Qwen2.5 0.5B Instruct',
    repo: 'Qwen2.5-0.5B-Instruct-GGUF',
    revision: '9217f5db79a29953eb74d5343926648285ec7e67',
    bytes: 491400032,
    sha256: '74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db',
  },
  {
    id: 'qwen2.5-1.5b',
    name: 'Qwen2.5 1.5B Instruct',
    repo: 'Qwen2.5-1.5B-Instruct-GGUF',
    revision: '91cad51170dc346986eccefdc2dd33a9da36ead9',
    bytes: 1117320736,
    sha256: '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e',
  },
];
const filename = (entry) => entry.id + '-instruct-q4_k_m.gguf';
const reserve = 256 * 1024 ** 2;
const hosts = new Set([
  'huggingface.co',
  'cas-bridge.xethub.hf.co',
  'cas-server.xethub.hf.co',
  'cas-server.xethub-eu.hf.co',
  'transfer.xethub.hf.co',
  'transfer.xethub-eu.hf.co',
  'us.aws.cdn.hf.co',
  'us.gcp.cdn.hf.co',
  'cdn-lfs-us-1.hf.co',
  'cdn-lfs-eu-1.hf.co',
]);
class WeightError extends Error {}
function check(ok, message = 'Check the local model folder and try again.') {
  if (!ok) throw new WeightError(message);
}

async function fetchModel(entry, signal) {
  let url = new URL(
    'https://huggingface.co/Qwen/' +
      entry.repo +
      '/resolve/' +
      entry.revision +
      '/' +
      filename(entry),
  );
  for (let redirects = 0; redirects <= 4; redirects++) {
    check(
      url.protocol === 'https:' &&
        hosts.has(url.hostname) &&
        !url.port &&
        !url.username &&
        !url.password &&
        !url.hash,
      'Unexpected model download address.',
    );
    const response = await new Promise((resolve, reject) => {
      const req = https.get(
        url,
        {
          agent: false,
          rejectUnauthorized: true,
          signal,
          headers: { 'Accept-Encoding': 'identity' },
        },
        resolve,
      );
      req.on('error', reject);
      req.setTimeout(30000, () => req.destroy(Error('Timeout')));
    });
    const { statusCode, headers } = response;
    if (statusCode === 200) return response;
    response.destroy();
    check(
      [301, 302, 303, 307, 308].includes(statusCode) && headers.location,
      'Model download unavailable. Try again later.',
    );
    url = new URL(headers.location, url);
  }
  throw new WeightError('Too many model download redirects.');
}

function progress(stage, total, signal, callback) {
  let last = -Infinity;
  return (bytes) => {
    if (bytes === total || bytes - last >= 1024 ** 2) {
      last = bytes;
      callback?.({ stage, bytes, total });
    }
    signal.throwIfAborted();
  };
}

async function transfer(handle, entry, signal, callback) {
  const report = progress('download', entry.bytes, signal, callback);
  let bytes = 0;
  report(bytes);
  const response = await fetchModel(entry, signal);
  try {
    const length = response.headers['content-length'];
    const encoding = response.headers['content-encoding'];
    check(
      (length === undefined || length === String(entry.bytes)) &&
        (!encoding || encoding === 'identity'),
      'Unexpected model download format or size.',
    );
    for await (const chunk of response) {
      signal.throwIfAborted();
      bytes += chunk.length;
      check(bytes <= entry.bytes, 'Model download exceeded its expected size.');
      await handle.writeFile(chunk);
      report(bytes);
    }
    check(
      bytes === entry.bytes && response.complete,
      'Incomplete model download.',
    );
    await handle.sync();
  } finally {
    response.destroy();
  }
}

async function stat(file) {
  try {
    return await fs.lstat(file, { bigint: true });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}
const privateOwner = (info) =>
  !process.getuid ||
  (info.uid === BigInt(process.getuid()) && !(info.mode & 0o077n));
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;
const unchanged = (a, b) =>
  same(a, b) &&
  a.ctimeNs === b.ctimeNs &&
  a.mtimeNs === b.mtimeNs &&
  a.size === b.size &&
  a.mode === b.mode &&
  a.uid === b.uid &&
  a.nlink === b.nlink;
// The native owner holds the profile lock. Its only staging names use
// randomUUID() v4. Never sweep the profile or follow a link after a crash.
const staging =
  /^\.[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.part$/;
async function interrupted(root, info, signal, saved, cleanup) {
  let reclaimable = 0;
  for await (const entry of await fs.opendir(root)) {
    signal?.throwIfAborted();
    if (!entry.isFile() || !staging.test(entry.name)) continue;
    const file = path.join(root, entry.name);
    const leftover = await stat(file);
    if (leftover?.isFile() && leftover.nlink === 1n && privateOwner(leftover)) {
      // A crash after the last write may have left a complete download.
      // Size cannot tell a good download from a damaged one. Never reclaim
      // another candidate just because the first was seen earlier.
      const match = catalog.find(
        (item) => BigInt(item.bytes) === leftover.size,
      );
      if (match) {
        if (!saved.has(match.id)) saved.set(match.id, []);
        if (cleanup) saved.get(match.id).push({ file, info: leftover });
        continue;
      }
      if (cleanup) {
        check(same(info, await stat(root)));
        check(unchanged(leftover, await regular(file)));
        signal.throwIfAborted();
        await fs.unlink(file);
      } else {
        // The menu only estimates recoverable space. After owner approval,
        // remove the interrupted parts and require actual free space.
        reclaimable += Math.min(
          Number(leftover.size),
          Number(leftover.blocks) * 512,
        );
      }
    }
  }
  return reclaimable;
}
async function regular(file) {
  const info = await stat(file);
  check(!info || (info.isFile() && info.nlink === 1n && privateOwner(info)));
  return info;
}

// Persist both the model name and a newly created gyro-models directory.
// An earlier rename may have succeeded even if its directory flush failed.
async function syncDirectory(directory, expected) {
  if (process.platform === 'win32') return;
  const { O_RDONLY, O_DIRECTORY, O_NOFOLLOW } = fs.constants;
  const handle = await fs.open(directory, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
  try {
    if (expected) {
      const opened = await handle.stat({ bigint: true });
      check(same(expected, opened) && privateOwner(opened));
    }
    await handle.sync();
  } finally {
    await handle.close();
  }
}

// A matching size is only a hint for the menu. Reopen without following a
// link and hash the bytes on disk every time, including after downloading.
async function verified(file, info, entry, signal, callback, accept, mismatch) {
  if (!info || info.size !== BigInt(entry.bytes)) return false;
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const handle = await fs.open(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    check(unchanged(info, await handle.stat({ bigint: true })));
    const report = progress('verify', entry.bytes, signal, callback);
    const hash = createHash('sha256');
    const buffer = Buffer.allocUnsafe(1024 ** 2);
    let bytes = 0;
    report(bytes);
    while (bytes < entry.bytes) {
      const { bytesRead } = await handle.read(
        buffer,
        0,
        Math.min(buffer.length, entry.bytes - bytes),
        bytes,
      );
      check(bytesRead > 0);
      hash.update(buffer.subarray(0, bytesRead));
      bytes += bytesRead;
      report(bytes);
    }
    check(unchanged(info, await regular(file)));
    signal.throwIfAborted();
    const digest = hash.digest('hex');
    if (digest !== entry.sha256) {
      mismatch?.(digest);
      return false;
    }
    await accept(handle);
    return true;
  } finally {
    await handle.close();
  }
}

function createWeights(directory) {
  const damaged = new Map();
  let repairs = new Map();
  function matches(proof, root, info, file) {
    return (
      proof &&
      proof.root === root &&
      same(proof.info, info) &&
      unchanged(proof.file, file)
    );
  }
  let busy = false;
  async function location(create, signal, cleanup = false) {
    check(typeof directory === 'string' && path.isAbsolute(directory));
    check((await stat(path.resolve(directory)))?.isDirectory());
    const root = path.join(await fs.realpath(directory), 'gyro-models');
    if (create) {
      try {
        await fs.mkdir(root, { mode: 0o700 });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
    }
    const info = await stat(root);
    check(!info || (info.isDirectory() && privateOwner(info)));
    const saved = new Map();
    const reclaimable = info
      ? await interrupted(root, info, signal, saved, cleanup)
      : 0;
    const disk = await fs.statfs(info ? root : directory, { bigint: true });
    const freeBytes = Number(disk.bavail * disk.bsize);
    return { root, info, freeBytes, reclaimable, saved };
  }

  async function inspect() {
    const choices = new Map();
    repairs = choices;
    check(!busy, 'A model is already being prepared.');
    try {
      const { root, info, freeBytes, reclaimable, saved } =
        await location(false);
      const models = [];
      for (const entry of catalog) {
        const { id, name, bytes } = entry;
        const file = info && (await regular(path.join(root, filename(entry))));
        const proof = damaged.get(id);
        const failed = matches(proof, root, info, file);
        const installed = file?.size === BigInt(bytes) && !failed;
        const canInstall = freeBytes + reclaimable >= bytes + reserve;
        const repair =
          failed && !saved.has(id) && !canInstall ? randomUUID() : undefined;
        if (repair) choices.set(repair, proof);
        models.push({
          id,
          name,
          bytes,
          installed,
          recoverable: !installed && saved.has(id),
          canInstall,
          ...(repair && { repair }),
        });
      }
      return { models, freeBytes, ramBytes: os.totalmem() };
    } catch {
      throw new WeightError('Cannot check local model storage.');
    }
  }

  async function prepare({ model, download, signal, onProgress, onVerified }) {
    check(!busy, 'A model is already being prepared.');
    repairs = new Map();
    const entry = catalog.find((item) => item.id === model);
    check(entry, 'Choose a supported local model.');
    busy = true;
    try {
      const timeout = AbortSignal.timeout(60 * 60 * 1000);
      const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
      stop.throwIfAborted();
      const { root, info, freeBytes, saved } = await location(
        download === true,
        stop,
        true,
      );
      const file = path.join(root, filename(entry));
      const previous = info && (await regular(file));
      // The process gets the same open, read-only descriptor we hashed.
      // No second path lookup to choose the worker's input.
      async function use(handle, expected = previous) {
        await syncDirectory(root, info);
        await syncDirectory(path.dirname(root));
        check(same(info, await stat(root)));
        check(unchanged(expected, await regular(file)));
        stop.throwIfAborted();
        damaged.delete(model);
        try {
          await onVerified?.(handle.fd);
        } catch {
          throw new WeightError(
            'The model was verified but could not start. Check available memory and try again.',
          );
        }
      }
      damaged.delete(model);
      let failedDigest;
      if (
        await verified(
          file,
          previous,
          entry,
          stop,
          onProgress,
          use,
          (digest) => {
            failedDigest = digest;
          },
        )
      )
        return file;
      if (failedDigest)
        damaged.set(model, {
          root,
          info,
          file: previous,
          digest: failedDigest,
        });
      async function promote(temp, staged, recovered = false) {
        return verified(
          temp,
          staged,
          entry,
          stop,
          onProgress,
          async (handle) => {
            // An interrupted download may have missed transfer's final sync.
            if (recovered && process.platform !== 'win32') await handle.sync();
            check(same(info, await stat(root)));
            const target = await regular(file);
            check(previous ? unchanged(previous, target) : !target);
            check(unchanged(staged, await regular(temp)));
            stop.throwIfAborted();
            await fs.rename(temp, file);
            // Rename can advance ctime. Check the published identity and data.
            const published = await regular(file);
            check(
              same(staged, published) &&
                published.size === staged.size &&
                published.mtimeNs === staged.mtimeNs,
            );
            await use(handle, published);
          },
        );
      }
      const candidates = saved.get(model);
      for (const candidate of candidates ?? []) {
        if (await promote(candidate.file, candidate.info, true)) return file;
        // A failed digest retires only that part. Cancellation leaves it for retry.
        check(
          same(info, await stat(root)) &&
            unchanged(candidate.info, await regular(candidate.file)),
        );
        stop.throwIfAborted();
        await fs.unlink(candidate.file);
      }
      if (candidates) {
        throw new WeightError(
          'The saved download failed verification. Review the download again.',
        );
      }
      check(
        download === true,
        previous
          ? 'The local model failed verification. Choose Retry to review your options.'
          : 'Download this model before starting it.',
      );
      check(
        freeBytes >= entry.bytes + reserve,
        'Free up space before downloading this model.',
      );
      const temp = path.join(root, '.' + randomUUID() + '.part');
      check(same(info, await stat(root)));
      stop.throwIfAborted();
      const handle = await fs.open(temp, 'wx', 0o600);
      let staged;
      try {
        try {
          staged = await handle.stat({ bigint: true });
          await transfer(handle, entry, stop, onProgress);
          staged = await handle.stat({ bigint: true });
        } finally {
          await handle.close();
        }
        check(
          await promote(temp, staged),
          'The downloaded model failed verification.',
        );
        return file;
      } finally {
        if (same(info, await stat(root)) && same(staged, await stat(temp)))
          await fs.unlink(temp);
      }
    } catch (error) {
      if (signal?.aborted) throw new WeightError('Model preparation canceled.');
      if (error instanceof WeightError) throw error;
      throw new WeightError(
        'Could not prepare the model. Check your connection and storage.',
      );
    } finally {
      busy = false;
    }
  }
  async function removeDamaged({
    model,
    repair,
    signal,
    onProgress,
    beforeRemove,
  }) {
    check(!busy, 'A model is already being prepared.');
    const proof = repairs.get(repair);
    repairs = new Map();
    const entry = catalog.find((item) => item.id === model);
    check(
      entry &&
        proof &&
        proof === damaged.get(model) &&
        typeof beforeRemove === 'function',
      'Review local model storage again.',
    );
    busy = true;
    try {
      const stop = signal ?? AbortSignal.timeout(60 * 60 * 1000);
      stop.throwIfAborted();
      const file = path.join(proof.root, filename(entry));
      // Read-only inventory. Never clear interrupted transfers on this path.
      async function recheck() {
        const { root, info, freeBytes, reclaimable, saved } = await location(
          false,
          stop,
        );
        check(
          !saved.has(model) && freeBytes + reclaimable < entry.bytes + reserve,
        );
        check(root === proof.root && same(info, proof.info));
        const current = await stat(root);
        check(current?.isDirectory() && privateOwner(current));
        check(matches(proof, root, current, await regular(file)));
        stop.throwIfAborted();
      }
      await recheck();
      let failedDigest;
      await verified(
        file,
        proof.file,
        entry,
        stop,
        onProgress,
        () => {},
        (digest) => {
          failedDigest = digest;
        },
      );
      // A valid or changed digest supersedes the earlier failure even on a
      // filesystem that did not report a metadata change.
      if (failedDigest !== proof.digest) {
        damaged.delete(model);
        throw new WeightError('The model changed. Review it again.');
      }
      await recheck();
      check(beforeRemove() === undefined);
      stop.throwIfAborted();
      await fs.unlink(file);
      damaged.delete(model);
      await syncDirectory(proof.root, proof.info);
    } catch (error) {
      if (signal?.aborted) throw new WeightError('Model removal canceled.');
      if (error instanceof WeightError) throw error;
      throw new WeightError(
        'Could not confirm removal. Check local model storage again.',
      );
    } finally {
      busy = false;
    }
  }
  return { inspect, prepare, removeDamaged };
}

module.exports = { createWeights, WeightError };
