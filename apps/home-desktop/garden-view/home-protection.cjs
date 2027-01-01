const { Worker } = require('node:worker_threads');
const { stat, realpath } = require('node:fs/promises');
const { join, relative, isAbsolute, sep } = require('node:path');
const { randomUUID } = require('node:crypto');
const { AccountError } = require('./home-account.cjs');

function inside(parent, child) {
  const p = relative(parent, child);
  return !isAbsolute(p) && p !== '..' && !p.startsWith('..' + sep);
}
function rejectUnless(
  ok,
  message = 'Check the backup settings and try again.',
) {
  if (!ok) throw new AccountError(message);
}
async function pick(directory, path) {
  const target = await realpath(path);
  const source = await realpath(directory);
  rejectUnless(!inside(source, target) && !inside(target, source));
  const info = await stat(target, { bigint: true });
  rejectUnless(info.isDirectory());
  return { target, dev: info.dev, ino: info.ino };
}
function protection({
  account,
  directory,
  runtime,
  ai,
  member = false,
  linked,
  now = Date.now,
  monotonic = () => performance.now(),
  setTimer = setTimeout,
}) {
  let drive,
    restoreDrive,
    revision = randomUUID(),
    running,
    result,
    schedule,
    closed = false;
  // The wall clock catches sleep on systems where timers pause. Keep
  // the elapsed deadline too so a clock rollback cannot defer a copy.
  function dueAt(entry, wall) {
    return Math.min(entry.next, wall + Math.ceil(entry.until - monotonic()));
  }
  function status() {
    return {
      ...(member
        ? { planAccess: !!ai && !!linked?.(), usingPlan: !!account.identity() }
        : { email: account.email() }),
      drive: !!drive,
      restoreFolder:
        restoreDrive && require('node:path').basename(restoreDrive.target),
      folder: drive && require('node:path').basename(drive.target),
      revision,
      ai,
      busy: !!running,
      operation: running?.op,
      progress: running?.progress,
      result,
      next: schedule && dueAt(schedule, now()),
      daily: schedule?.destination,
    };
  }
  async function checkedDrive(selected, recovery = false) {
    rejectUnless(selected, 'Choose a backup folder in Library first.');
    const current = await pick(directory, selected.target).catch(
      () => undefined,
    );
    rejectUnless(
      current &&
        selected === (recovery ? restoreDrive : drive) &&
        current.target === selected.target &&
        current.dev === selected.dev &&
        current.ino === selected.ino,
      'Reconnect the original drive or select a backup folder again.',
    );
    return selected.target;
  }
  function stopDaily() {
    // The timer may already have fired when the owner's stop arrives.
    // Let that transfer finish without renewing or retrying it.
    if (running) running.daily = false;
    if (schedule) clearTimeout(schedule.timer);
    schedule = undefined;
  }
  function cancel() {
    if (!running) return;
    running.controller.abort();
    running.worker?.postMessage({ cancel: true });
  }
  function arm(destination, passphrase, delay = 86400000) {
    stopDaily();
    const identity = account.identity();
    const entry = {
      destination,
      identity,
      passphrase,
      next: now() + delay,
      until: monotonic() + delay,
    };
    schedule = entry;
    function checkDue() {
      if (schedule !== entry || closed) return;
      const wall = now();
      const left = dueAt(entry, wall) - wall;
      if (left > 0) {
        entry.timer = setTimer(checkDue, Math.min(left, 60000));
        entry.timer.unref?.();
        return;
      }
      // Even after several missed days only one backup is due.
      schedule = undefined;
      if (
        destination === 'cloud' &&
        (!identity || identity !== account.identity())
      ) {
        result = { error: 'Sign in and restart daily backups.' };
        return;
      }
      if (running) {
        arm(destination, passphrase, 900000);
        return;
      }
      start({
        op: 'backup',
        daily: true,
        automatic: true,
        destination,
        passphrase,
      });
    }
    checkDue();
  }
  async function perform(
    job,
    { op, destination, passphrase, id, external, automatic },
  ) {
    let fault;
    const signal = job.controller.signal;
    try {
      const target =
        destination === 'drive' ? await checkedDrive(drive) : undefined;
      const output =
        op === 'restore' && external === true
          ? await checkedDrive(restoreDrive, true)
          : undefined;
      if (output && target)
        rejectUnless(
          !inside(join(target, 'Crux Garden Backups'), output),
          'Choose a restore folder outside the backup archive.',
        );
      const store = target ? null : account.remoteStore(signal);
      signal.throwIfAborted();
      const done = await new Promise((resolve, reject) => {
        const worker = (job.worker = new Worker(
          join(runtime, 'home-vault-worker.cjs'),
          {
            workerData: {
              op,
              passphrase,
              id,
              drive: target,
              sourceIdentity: target && drive,
              outputIdentity: output && restoreDrive,
              output,
              runtime,
              directory,
            },
          },
        ));
        worker.on('error', reject);
        worker.on('exit', () => reject(Error('Backup interrupted')));
        worker.on('message', async (msg) => {
          if (msg.progress) {
            job.progress = msg.progress;
            return;
          }
          if (msg.done) {
            if (msg.failed)
              reject(
                msg.full
                  ? new AccountError('There is not enough disk space.')
                  : Error('Backup failed'),
              );
            else resolve(msg.result);
            return;
          }
          try {
            signal.throwIfAborted();
            rejectUnless(
              store &&
                ['list', 'missing', 'get', 'put', 'commit'].includes(
                  msg.method,
                ),
            );
            if (msg.method === 'put') msg.args[1] = Buffer.from(msg.args[1]);
            const value = await store[msg.method](...msg.args);
            worker.postMessage({ seq: msg.seq, value });
          } catch (e) {
            fault = e;
            worker.postMessage({ seq: msg.seq, failed: true });
          }
        });
      });
      result = {
        ...done,
        op,
        destination,
        external: !!output,
        finished: now(),
      };
      if (job.daily && !closed && !signal.aborted) arm(destination, passphrase);
    } catch (e) {
      if (
        job.daily &&
        automatic &&
        !closed &&
        !signal.aborted &&
        (destination === 'drive' || account.identity())
      )
        arm(destination, passphrase, 3600000);
      const err = fault || e;
      result = {
        error: signal.aborted
          ? 'Stopped. Check saved copies before retrying.'
          : err instanceof AccountError
            ? err.message
            : op === 'restore'
              ? 'Could not restore. Check the recovery phrase, backup and free space.'
              : 'Backup incomplete. Check the recovery phrase, connection and disk space.',
      };
    } finally {
      running = undefined;
    }
  }
  function start(input) {
    rejectUnless(
      !closed && !running,
      'A backup or recovery is already in progress.',
    );
    const { op, passphrase, id, destination } = input;
    rejectUnless(['cloud', 'drive'].includes(destination));
    rejectUnless(
      destination === 'drive' ? drive : account.identity(),
      'Choose a backup folder or sign in.',
    );
    rejectUnless(
      typeof passphrase === 'string' &&
        Buffer.byteLength(passphrase) >= 12 &&
        Buffer.byteLength(passphrase) <= 1024,
      'Use a recovery phrase between 12 and 1,024 bytes.',
    );
    if (op === 'restore')
      rejectUnless(typeof id === 'string' && /^[a-f0-9]{64}$/.test(id));
    if (op === 'backup') stopDaily();
    const job = { op, daily: input.daily, controller: new AbortController() };
    result = undefined;
    running = job;
    job.task = perform(job, input);
  }
  return {
    async selectDrive(path, recovery = false) {
      rejectUnless(!closed && !running);
      const candidate = await pick(directory, path);
      rejectUnless(!closed && !running);
      if (recovery) restoreDrive = candidate;
      else drive = candidate;
      revision = randomUUID();
      if (!recovery && schedule?.destination === 'drive') stopDaily();
      result = undefined;
    },
    async command(input) {
      const { op, destination } = input;
      if (op === 'status') return status();
      if (member) {
        // The code holder may enable Included AI for the current session.
        // No customer data, cloud archives or payment controls follow it.
        const signIn =
          ['code', 'login', 'logout'].includes(op) && ai && linked?.();
        const local =
          ['list', 'backup', 'restore', 'syncNow'].includes(op) &&
          destination === 'drive';
        rejectUnless(signIn || local || op === 'stopDaily' || op === 'cancel');
      }
      rejectUnless(
        !closed && input.revision === revision,
        'Account or folder changed. Reopen Account.',
      );
      if (op === 'logout') {
        rejectUnless(!running, 'Stop the transfer before signing out.');
        if (schedule?.destination === 'cloud') stopDaily();
        account.signOut();
        revision = randomUUID();
        result = undefined;
      } else if (op === 'code' || op === 'login') {
        rejectUnless(!running, 'Finish the transfer before signing in.');
        await account.authenticate(input);
        if (op === 'login') {
          revision = randomUUID();
          result = undefined;
          if (schedule?.destination === 'cloud') stopDaily();
        }
      } else if (
        [
          'invoices',
          'plans',
          'syncPlan',
          'checkout',
          'portal',
          'resumeCheckout',
          'cancelCheckout',
        ].includes(op)
      ) {
        const identity = account.identity();
        rejectUnless(
          !running && identity,
          'Sign in and finish any transfer first.',
        );
        const data = await account.billing(input);
        rejectUnless(
          !closed &&
            identity === account.identity() &&
            input.revision === revision,
          'Account changed. Reopen Account to see plans.',
        );
        return { ...status(), ...data };
      } else if (op === 'usage') {
        const identity = account.identity();
        rejectUnless(identity, 'Sign in to see usage.');
        const [storage, aiUsage, subscription] = await Promise.allSettled([
          account.allowance(),
          account.usage(),
          account.subscription(),
        ]);
        rejectUnless(
          identity === account.identity() && input.revision === revision,
          'Account changed. Reopen Account to see usage.',
        );
        return {
          ...status(),
          usage: {
            cloud: storage.value,
            ai: aiUsage.value,
            subscription: subscription.value,
          },
        };
      } else if (op === 'list') {
        rejectUnless(!running);
        const store =
          destination === 'cloud'
            ? account.remoteStore()
            : await require('./home-backup.cjs').driveStore(
                await checkedDrive(drive),
              );
        const data = await store.list(input.cursor);
        rejectUnless(input.revision === revision);
        return { ...status(), ...data };
      } else if (op === 'backup' || op === 'restore') {
        rejectUnless(input.confirm === true);
        start({
          op,
          destination,
          daily: op === 'backup' && input.daily === true,
          external: input.external === true,
          passphrase: input.passphrase,
          id: input.id,
        });
      } else if (op === 'syncNow') {
        rejectUnless(
          schedule &&
            input.confirm === true &&
            destination === schedule.destination &&
            (destination === 'drive' ||
              schedule.identity === account.identity()),
        );
        start({
          op: 'backup',
          daily: true,
          automatic: true,
          passphrase: schedule.passphrase,
          destination,
        });
      } else if (op === 'stopDaily') stopDaily();
      else if (op === 'cancel') cancel();
      else throw new AccountError('Unknown Account action.');
      return status();
    },
    async close() {
      closed = true;
      stopDaily();
      cancel();
      account.signOut?.();
      await running?.task;
    },
  };
}
module.exports = { protection };
