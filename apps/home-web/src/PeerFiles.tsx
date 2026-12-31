import { useLayoutEffect, useRef, useState } from 'react';
import { VisitPhoto } from './VisitPhoto';

import {
  canRecover,
  RecoveryChoiceError,
  validPrefix,
  prefixDigest,
  recoveryFile,
  keepPrefix,
} from './visitRecovery';
import { VisitPicker, prepareOriginal, type Original } from './VisitPicker';

import {
  memoryThreshold,
  block as chunk,
  batch as highWater,
  windowBytes,
  canSaveDirect,
  DestinationChangedError,
  openSink,
  savedFile,
  sourceBlocks,
  sweepTransfers,
  type Source,
  type Sink,
} from './visitStream';

declare const __MOBILE_VISIT__: boolean;
// Companion builds can only offer device-picked files. Drop the owner
// file API and its bearer-token client from their compiled payload.
const prepareSource =
  typeof __MOBILE_VISIT__ !== 'undefined' && __MOBILE_VISIT__
    ? undefined
    : prepareOriginal;
declare global {
  interface Window {
    saveVisitFile?: (name: string, file: Blob) => Promise<boolean>;
  }
}

// Show the same single, portable filename at both ends of the transfer.
function valid(name: unknown, size: number): name is string {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    name === name.trim() &&
    !/[<>:"/\\|?*\p{Cc}\p{Cf}\p{Cs}]/u.test(name) &&
    !/^(?:\.|(?:con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$))|\.$/i.test(
      name,
    ) &&
    new TextEncoder().encode(name).length <= 255 &&
    Number.isSafeInteger(size) &&
    size >= 0
  );
}

type Offer = { id: string; name: string; size: number };
const pauseTimeout = 15 * 60_000;
type Pause = { local: boolean; remote: boolean };
type Deadline = { wall: number; elapsed: number; checking: boolean };
function held(pause?: Pause) {
  return !!(pause?.local || pause?.remote);
}
function pauseLabel(pause: Pause | undefined, peer: string) {
  if (pause?.remote)
    return pause.local ? 'Paused by both' : 'Paused by ' + peer;
  return 'Paused by you';
}
type Recovery = 'new' | 'continue';
const unconfirmedDelivery =
  'Delivery unconfirmed. Check with the recipient before sending again.';
const destinationChanged =
  'Save stopped. The file changed on disk or is no longer available. Check it before trying again.';
type Incoming = Offer & {
  deadline?: Deadline;
  recovery?: boolean;
  initial?: number;
  verification?: (value: string) => void;
  pause?: Pause;
  credited: number;
  chunks?: ArrayBuffer[];
  controller?: AbortController;
  finishing?: 'draining' | Promise<File | undefined>;
  sink?: Sink;
  writing?: Promise<void>;
  written: number;
  offset: number;
};
type Download = {
  id: string;
  file: File;
  url: string;
  dismiss: () => void;
  discard?: () => void;
};
type Outgoing = {
  deadline?: Deadline;
  pause?: Pause;
  pending?: ArrayBuffer;
  id: string;
  file: Source;
  controller: AbortController;
  blocks: ReturnType<typeof sourceBlocks>;
  acknowledged: number;
  offset: number;
  phase: 'waiting' | 'checking' | 'checked' | 'sending' | 'sent';
  reading: boolean;
};
type Row = {
  text: string;
  offerKey?: number;
  retryProgress?: boolean;
  cancel?: () => void;
  accept?: (direct: boolean) => void;
  disk?: boolean;
  recover?: (mode: Recovery) => void;
  saveProgress?: () => void;
  confirming?: boolean;
  unconfirmed?: boolean;
  keepLocal?: boolean;
  paused?: boolean;
  toggle?: () => void;
};

export type FileDestination = {
  id: string;
  path: string;
  revision: string;
  prepare: () => Promise<string>;
  save: (file: File, revision: string) => Promise<void>;
};

function ReceivedFile({
  download,
  destination,
  onSavingProgress,
}: {
  download: Download;
  destination?: FileDestination;
  onSavingProgress?: (pending: boolean) => void;
}) {
  const [review, setReview] = useState<FileDestination>();
  const [status, setStatus] = useState<'ready' | 'saving' | 'saved' | 'failed'>(
    'ready',
  );
  const pending = useRef(false);
  const generation = useRef(0);
  const [check, setCheck] = useState<'idle' | 'checking' | 'changed'>('idle');
  useLayoutEffect(() => {
    if (status !== 'saving' || !onSavingProgress) return;
    onSavingProgress(true);
    return () => onSavingProgress(false);
  }, [status, onSavingProgress]);
  // A refresh can change both the folder and its access during a visit.
  // Drop the old approval surface instead of silently retargeting a press.
  useLayoutEffect(() => {
    setReview((old) =>
      old &&
      destination &&
      old.id === destination.id &&
      old.path === destination.path &&
      old.revision === destination.revision
        ? old
        : undefined,
    );
    setCheck('idle');
    return () => {
      generation.current++;
    };
  }, [destination?.id, destination?.path, destination?.revision]);

  async function prepare() {
    if (!destination || check === 'checking') return;
    const request = ++generation.current;
    setCheck('checking');
    try {
      const revision = await destination.prepare();
      if (generation.current !== request) return;
      setReview({ ...destination, revision });
      setCheck('idle');
    } catch {
      if (generation.current === request) setCheck('changed');
    }
  }

  async function saveToDevice() {
    if (!window.saveVisitFile || pending.current) return;
    pending.current = true;
    setStatus('saving');
    try {
      const { file } = download;
      setStatus(
        (await window.saveVisitFile(file.name, file)) ? 'saved' : 'ready',
      );
    } catch {
      setStatus('failed');
    } finally {
      pending.current = false;
    }
  }
  const deviceSave =
    typeof __MOBILE_VISIT__ !== 'undefined' &&
    __MOBILE_VISIT__ &&
    window.saveVisitFile;
  async function save() {
    if (!review || pending.current || status !== 'ready') return;
    pending.current = true;
    setStatus('saving');
    try {
      await review.save(download.file, review.revision);
      setStatus('saved');
    } catch {
      setStatus('failed');
    }
  }

  return (
    <>
      {(typeof __MOBILE_VISIT__ === 'undefined' || !__MOBILE_VISIT__) && <VisitPhoto file={download.file} />}
      {deviceSave ? (
        <button
          type="button"
          onClick={saveToDevice}
          disabled={status === 'saving'}
        >
          Download file
        </button>
      ) : (
        <a href={download.url} download={download.file.name}>
          Download file
        </a>
      )}
      {status === 'ready' &&
        destination &&
        (review ? (
          <>
            <span>
              Save <bdi>{download.file.name}</bdi> in <bdi>{review.path}</bdi>?
              Devices and apps with access to this folder may see it.
            </span>
            <button type="button" onClick={() => setReview(undefined)}>
              Cancel save
            </button>
            <button type="button" onClick={save}>
              Save file
            </button>
          </>
        ) : (
          <>
            {check === 'changed' && (
              <span role="alert">
                Check the folder in Files before trying again.
              </span>
            )}
            <button
              type="button"
              disabled={check === 'checking'}
              onClick={prepare}
            >
              {check === 'checking' ? 'Checking folder…' : 'Save to Files'}
            </button>
          </>
        ))}
      {status === 'saving' && <span role="status">Saving…</span>}
      {status === 'saved' && (
        <span role="status">
          {deviceSave ? 'Saved to device.' : 'Saved to Files.'}
        </span>
      )}
      {status === 'failed' && (
        <span role="alert">
          {deviceSave
            ? 'Couldn’t save to the device. Try again.'
            : 'Couldn’t confirm the save. Check Files before importing a downloaded copy.'}
        </span>
      )}
      <button
        type="button"
        disabled={status === 'saving'}
        onClick={download.dismiss}
      >
        Dismiss
      </button>
    </>
  );
}

type SelectedFile = File | Original;

// Only the sender sees this list. Keep local references and Home metadata.
// No file contents are read during review or shared as a manifest.
function ReviewFiles({
  recipient,
  files,
  close,
  offer,
}: {
  recipient: string;
  files: SelectedFile[];
  close: () => void;
  offer: (files: SelectedFile[]) => void;
}) {
  const [selected, select] = useState(files);
  const [start, page] = useState(0);
  const count = selected.length;
  const limit = 10;
  const invalid = selected.find((file) => !valid(file.name, file.size));
  function remove(index: number) {
    if (count === 1) return close();
    select(selected.filter((_, i) => i !== index));
    if (start && start === count - 1) page(start - limit);
  }
  return (
    <section className="visit-picker" aria-label="Review files">
      <strong>
        Share with <bdi>{recipient}</bdi>?
      </strong>
      <p>
        They’ll see each name and size and can keep a copy. Only share files you
        meant to send.{' '}
        {count > 1 && 'A decline or interruption stops the list.'}
      </p>
      {invalid && (
        <p role="alert">
          Remove <bdi>{invalid.name}</bdi> and rename it before sharing.
        </p>
      )}
      <div className="visit-choices">
        {selected.slice(start, start + limit).map((file, index) => (
          <button
            key={start + index}
            type="button"
            aria-label={'Remove ' + file.name}
            onClick={() => remove(start + index)}
          >
            <bdi>{file.name}</bdi>
            {'revision' in file && (
              <small>
                <bdi>{file.path}</bdi>
              </small>
            )}
            <small>{file.size.toLocaleString()} bytes · Remove</small>
          </button>
        ))}
      </div>
      {start > 0 && (
        <button type="button" onClick={() => page(start - limit)}>
          Previous files
        </button>
      )}
      {start + limit < count && (
        <button type="button" onClick={() => page(start + limit)}>
          More files
        </button>
      )}
      <button type="button" onClick={close}>
        Cancel selection
      </button>
      <button
        type="button"
        disabled={!!invalid}
        onClick={() => offer(selected)}
      >
        Offer {count} {count === 1 ? 'file' : 'files'}
      </button>
    </section>
  );
}

// This channel is ordered and reliable. Only one accepted offer in each
// direction can own the binary messages between accept and finish.
export function PeerFiles({
  recipient = 'the other device',
  channel,
  token,
  destination,
  ended,
  onSavingProgress,
  onKeepLocal,
}: {
  recipient?: string;
  channel: RTCDataChannel;
  token?: string;
  destination?: FileDestination;
  ended?: boolean;
  onSavingProgress?: (pending: boolean) => void;
  onKeepLocal?: (keep: boolean) => void;
}) {
  const choose = useRef<(file: Source | SelectedFile[]) => void>(() => {});
  const [selection, review] = useState<SelectedFile[]>();
  const [owner, bind] = useState(channel);
  const closeSession = useRef<() => void>(() => {});
  const [open, setOpen] = useState(false);
  const [picking, pick] = useState(false);
  const [out, showOut] = useState<Row>();
  const [received, showIn] = useState<Row>();
  const [checkpoint, reportCheckpoint] = useState('');
  const [download, showDownload] = useState<Download>();
  // Stopping a private link must not dismiss a completed download or
  // unmount a receiver that still needs to checkpoint its local file.
  const keepLocal = !!download || !!received?.keepLocal || !!out?.confirming;
  useLayoutEffect(() => {
    onKeepLocal?.(keepLocal);
  }, [keepLocal, onKeepLocal]);

  useLayoutEffect(() => {
    void sweepTransfers();
    let mounted = true;
    let savingProgress = false;
    reportCheckpoint('');
    let live = true;
    let preparing: AbortController | undefined;
    let batch: { files: SelectedFile[]; index: number } | undefined;
    let outgoing: Outgoing | undefined;
    let incoming: Incoming | undefined;
    // A completed download can coexist with one offer's metadata. Until
    // dismissal, the new offer can be declined but cannot receive bytes.
    let completed: Download | undefined;
    let offerNumber = 0;
    let sendTimer: number, receiveTimer: number;
    bind(channel);
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = highWater / 2;
    review(undefined);
    setOpen(channel.readyState === 'open');
    pick(false);
    showOut(undefined);
    showIn(undefined);
    showDownload(undefined);

    function endSend(text: string, status?: 'delivered' | 'unconfirmed') {
      clearTimeout(sendTimer);
      stopSource();
      outgoing = undefined;
      if (batch) {
        const delivered = status === 'delivered';
        const total = batch.files.length;
        if (delivered) batch.index++;
        const next = batch.files[batch.index];
        if (delivered && next && live && channel.readyState === 'open') {
          resolveFile(next);
          return;
        }
        text =
          batch.index +
          ' of ' +
          total +
          ' delivered.' +
          (batch.index === total
            ? ''
            : ' ' + (delivered ? 'Sharing ended.' : text));
        batch = undefined;
      }
      showOut({ text, unconfirmed: status === 'unconfirmed' });
    }
    function stopSource() {
      preparing?.abort();
      preparing = undefined;
      outgoing?.controller.abort();
      void outgoing?.blocks.return(undefined).catch(() => {});
    }
    function abortSink(sink?: Sink) {
      if (sink)
        void sink.writer
          .abort()
          .catch(() => {})
          .finally(sink.discard);
    }
    function endReceipt(text: string) {
      incoming?.controller?.abort();
      abortSink(incoming?.sink);
      clearTimeout(receiveTimer);
      incoming = undefined;
      showIn({ text });
    }
    function pendingSave(label: string, result: Promise<string>) {
      savingProgress = true;
      if (mounted) {
        onSavingProgress?.(true);
        reportCheckpoint(label);
        showIn(undefined);
      }
      function settled(text: string) {
        savingProgress = false;
        if (mounted) {
          onSavingProgress?.(false);
          reportCheckpoint(text);
        }
      }
      void result.then(settled, () =>
        settled(
          'Couldn’t confirm the save. Check the file on disk before trying again.',
        ),
      );
    }
    function interruptReceipt() {
      const item = incoming;
      if (!item) return;
      // Once close() starts, the browser may already have committed the
      // entire file. Finish verifying it locally without replying to a
      // disconnected peer or showing a private filename after the visit.
      if (
        item.finishing &&
        item.finishing !== 'draining' &&
        !item.sink?.temporary
      ) {
        incoming = undefined;
        pendingSave(
          'Finishing save… Keep this window open.',
          item.finishing.then((file) =>
            file
              ? 'Saved to disk. The sender may not know.'
              : destinationChanged,
          ),
        );
        return;
      }
      // The sender can finish while the final disk writes are still pending.
      // Keep confirmed batches until close() takes ownership of the commit.
      if (!item.recovery || !item.sink || !item.chunks)
        return endReceipt('File transfer interrupted.');
      item.controller?.abort();
      clearTimeout(receiveTimer);
      incoming = undefined;
      // Freeze credit immediately. Queued writes now stop, and only fully
      // committed batches before the interruption count toward recovery.
      pendingSave(
        'Saving progress… Keep this window open.',
        keepPrefix(item.sink, item.size, item.written, item.initial ?? 0).then(
          (n) =>
            n === 'changed'
              ? destinationChanged
              : n
                ? 'Saved ' +
                  n.toLocaleString() +
                  ' bytes. Ask for the same file again and choose Continue from disk.'
                : 'No new progress saved. Check the file on disk before trying again.',
        ),
      );
    }
    function closed() {
      live = false;
      review(undefined);
      pick(false);
      setOpen(false);
      if (outgoing?.phase === 'sent')
        endSend(unconfirmedDelivery, 'unconfirmed');
      else if (outgoing || preparing) endSend('File transfer interrupted.');
      interruptReceipt();
    }
    function control(
      type: string,
      id: string,
      {
        file,
        written,
        pause,
        digest,
        interrupted,
      }: {
        file?: Source;
        written?: number;
        pause?: number;
        digest?: string;
        interrupted?: true;
      } = {},
    ) {
      try {
        if (channel.readyState !== 'open') throw Error();
        channel.send(
          JSON.stringify({
            type,
            id,
            name: file?.name,
            size: file?.size,
            written,
            pause: file && file.size > memoryThreshold ? 1 : pause,
            stream: file && file.size > memoryThreshold ? 1 : undefined,
            recovery:
              file && file.size > memoryThreshold && crypto.subtle
                ? 1
                : undefined,
            digest,
            interrupted,
          }),
        );
      } catch {
        closed();
      }
    }
    function cancelSend(
      item: Outgoing,
      text = 'Send cancelled.',
      interrupted?: true,
    ) {
      if (outgoing !== item) return;
      // Once finish is queued, the other Garden may already have the file.
      if (item.phase === 'sent') {
        endSend(unconfirmedDelivery, 'unconfirmed');
        return;
      }
      endSend(text);
      control('cancel', item.id, { interrupted });
    }
    function cancelReceipt(item: Incoming, text = 'Receipt cancelled.') {
      if (incoming !== item) return;
      endReceipt(text);
      control(item.chunks ? 'stop' : 'decline', item.id);
    }
    function timeoutTransfer(item: Incoming | Outgoing) {
      if (item.deadline?.checking) {
        const reason = 'Progress check timed out.';
        return 'file' in item
          ? cancelSend(item, reason)
          : cancelReceipt(item, reason);
      }
      if ('file' in item) return cancelSend(item, 'Send timed out.', true);
      if (incoming !== item) return;
      if (!item.recovery) return cancelReceipt(item, 'Receipt timed out.');
      interruptReceipt();
      control('stop', item.id, { interrupted: true });
    }
    // On wake, queued controls or data may run before an overdue timer.
    // Wall time covers sleep and elapsed time covers a clock set back.
    function expireTransfer(item: Incoming | Outgoing) {
      const limit = item.deadline;
      if (
        !limit ||
        (Date.now() < limit.wall && performance.now() < limit.elapsed)
      )
        return false;
      timeoutTransfer(item);
      return true;
    }
    function armTransfer(item: Incoming | Outgoing, checking = false) {
      const delay = checking || held(item.pause) ? pauseTimeout : 60_000;
      item.deadline = {
        checking,
        wall: Date.now() + delay,
        elapsed: performance.now() + delay,
      };
      const sendingFile = 'file' in item;
      clearTimeout(sendingFile ? sendTimer : receiveTimer);
      const timer = window.setTimeout(() => timeoutTransfer(item), delay);
      if (sendingFile) sendTimer = timer;
      else receiveTimer = timer;
    }
    // Both peers must resume their own hold. A pause is scoped to this
    // direction of this live channel. It never grants a new transfer.
    function changePause(
      item: Incoming | Outgoing,
      local: boolean,
      value: boolean,
    ) {
      const pause = item.pause;
      const key = local ? 'local' : 'remote';
      if (!pause || pause[key] === value) return;
      const wasHeld = held(pause);
      const sendingFile = 'file' in item;
      if (sendingFile) {
        if (
          item !== outgoing ||
          item.phase !== 'sending' ||
          item.offset === item.file.size
        )
          return;
      } else if (
        item !== incoming ||
        !item.chunks ||
        item.finishing ||
        (local && value && item.size - item.credited <= windowBytes)
      )
        return;
      if (expireTransfer(item)) return;
      pause[key] = value;
      if (local)
        control(
          (value ? 'pause-' : 'resume-') + (sendingFile ? 'send' : 'receipt'),
          item.id,
        );
      // Start a single bounded pause interval. Duplicate or crossed
      // requests must not extend the lifetime of a partial download.
      if (item !== (sendingFile ? outgoing : incoming)) return;
      if (!wasHeld || !held(pause)) armTransfer(item);
      if (sendingFile) {
        sending(item);
        if (!held(pause)) void pump();
      } else {
        if (!held(pause)) credit(item);
        if (item === incoming) showReceipt(item);
      }
    }
    function sending(item: Outgoing, text?: string) {
      const { pause } = item;
      const local = !!pause?.local;
      showOut({
        text:
          (batch
            ? 'File ' + (batch.index + 1) + ' of ' + batch.files.length + ' · '
            : '') +
          (text ??
            (held(pause) ? pauseLabel(pause, 'recipient') : 'Sending') +
              ' ' +
              Math.floor((item.offset / Math.max(item.file.size, 1)) * 100) +
              '% · ' +
              item.file.name),
        paused: local,
        toggle:
          pause && item.phase === 'sending' && item.offset < item.file.size
            ? () => changePause(item, true, !local)
            : undefined,
        confirming: item.phase === 'sent',
        cancel: () => cancelSend(item),
      });
    }
    choose.current = (source) => {
      if (
        !mounted ||
        !live ||
        outgoing ||
        preparing ||
        channel.readyState !== 'open'
      )
        return;
      if (Array.isArray(source)) {
        if (!source[0]) return;
        review(undefined);
        batch = { files: source, index: 0 };
        resolveFile(source[0]);
      } else begin(source);
    };
    function resolveFile(file: SelectedFile) {
      if (!('revision' in file)) return begin(file);
      if (!prepareSource || !token || !batch)
        return endSend('Choose the files again.');
      const controller = new AbortController();
      preparing = controller;
      showOut({
        text:
          'Checking file ' +
          (batch.index + 1) +
          ' of ' +
          batch.files.length +
          ' · ' +
          file.name,
        cancel: () => {
          if (controller === preparing) endSend('Send cancelled.');
        },
      });
      void prepareSource(token, file, controller.signal).then(
        (ready) => {
          if (controller !== preparing) return;
          preparing = undefined;
          if (!live || !mounted || channel.readyState !== 'open')
            return endSend('Sharing ended.');
          begin(ready);
        },
        () => {
          if (controller === preparing)
            endSend(
              'Couldn’t verify the next file. Review Files and choose again.',
            );
        },
      );
    }
    function begin(file: Source) {
      if (!valid(file.name, file.size)) {
        endSend('Rename the file before sending.');
        return;
      }
      const controller = new AbortController();
      outgoing = {
        controller,
        blocks: sourceBlocks(file, controller.signal),
        acknowledged: 0,
        id: crypto.randomUUID(),
        file,
        offset: 0,
        phase: 'waiting',
        reading: false,
      };
      sending(outgoing, 'Waiting for acceptance · ' + file.name);
      control('offer', outgoing.id, { file });
    }

    async function pump() {
      const item = outgoing;
      if (
        !item ||
        item.phase !== 'sending' ||
        item.reading ||
        held(item.pause) ||
        expireTransfer(item)
      )
        return;
      item.reading = true;
      const { file } = item;
      try {
        while (item.offset < file.size) {
          if (channel.bufferedAmount >= highWater) return;
          if (
            file.size > memoryThreshold &&
            item.offset - item.acknowledged >= windowBytes
          )
            return;
          const end = Math.min(file.size, item.offset + chunk);
          const bytes = item.pending ?? (await item.blocks.next()).value;
          if (item !== outgoing || expireTransfer(item)) return;
          if (!bytes || bytes.byteLength !== end - item.offset) throw Error();
          // A pause may have arrived during the asynchronous read.
          if (held(item.pause)) {
            item.pending = bytes;
            return;
          }
          item.pending = undefined;
          channel.send(bytes);
          item.offset = end;
          if (end % highWater === 0 || end === file.size) sending(item);
          armTransfer(item);
        }
        // Check EOF too. A failed final local verification must never
        // become a completed download even for an exact block multiple.
        if (!(await item.blocks.next()).done) throw Error();
        if (item !== outgoing || expireTransfer(item)) return;
        item.phase = 'sent';
        sending(item, 'Confirming delivery · ' + file.name);
        control('finish', item.id);
      } catch {
        cancelSend(item, 'Couldn’t send file.');
      } finally {
        item.reading = false;
      }
    }

    function showReceipt(item: Incoming) {
      const { pause } = item;
      const local = !!pause?.local;
      showIn({
        keepLocal: !!item.recovery,
        text:
          (held(pause) ? pauseLabel(pause, 'sender') : 'Receiving') +
          ' ' +
          Math.floor((item.offset / Math.max(1, item.size)) * 100) +
          '% · ' +
          item.name,
        // Already credited bytes may arrive after the click. Do not
        // offer to pause a final window that can already be in flight.
        toggle:
          pause && (local || item.size - item.credited > windowBytes)
            ? () => changePause(item, true, !local)
            : undefined,
        paused: local,
        saveProgress:
          item.recovery &&
          item.written > (item.initial ?? 0) &&
          item.size - item.credited > windowBytes
            ? () => {
                if (
                  incoming !== item ||
                  item.finishing ||
                  item.size - item.credited <= windowBytes
                )
                  return;
                interruptReceipt();
                control('stop', item.id, { interrupted: true });
              }
            : undefined,
        cancel: () => cancelReceipt(item),
      });
    }
    function credit(item: Incoming) {
      while (
        incoming === item &&
        !held(item.pause) &&
        item.written - item.credited >= highWater
      ) {
        item.credited += highWater;
        control('written', item.id, { written: item.credited });
      }
    }
    async function checkSaved(item: Outgoing, count: number) {
      item.phase = 'checking';
      sending(item, 'Checking saved progress…');
      // Keep the same deadline until the other side accepts this prefix.
      armTransfer(item, true);
      try {
        const digest = await prefixDigest(
          item.blocks,
          count,
          item.controller.signal,
        );
        if (item !== outgoing || expireTransfer(item)) return;
        item.offset = item.acknowledged = count;
        item.phase = 'checked';
        control('prefix', item.id, { written: count, digest });
      } catch {
        cancelSend(item, 'Couldn’t check the original file.');
      }
    }
    function presentOffer(
      offer: Incoming,
      recoverable: boolean,
      retryNotice = '',
    ) {
      const { name, size } = offer;
      // Replace both buttons even if a cancellation and a new offer render
      // together. A held press belongs only to the offer the person saw.
      showIn({
        offerKey: ++offerNumber,
        retryProgress: !!retryNotice,
        text:
          name +
          ' · ' +
          size.toLocaleString() +
          ' bytes' +
          (size > memoryThreshold
            ? ' · Accept uses temporary browser storage.'
            : '') +
          (retryNotice ? ' · ' + retryNotice : ''),
        disk: size > memoryThreshold && canSaveDirect(),
        recover:
          size > memoryThreshold && recoverable && canRecover()
            ? (mode) => void accept(offer, true, mode)
            : undefined,
        accept: (direct) => void accept(offer, direct),
        cancel: () => cancelReceipt(offer, 'File declined.'),
      });
    }
    async function accept(
      offer: Incoming,
      direct: boolean,
      recover?: Recovery,
    ) {
      if (completed || incoming !== offer || offer.chunks || offer.controller)
        return;
      if (offer.size > memoryThreshold) {
        offer.controller = new AbortController();
        const signal = offer.controller.signal;
        offer.recovery = !!recover;
        showIn({
          text: direct
            ? 'Choose where to save…'
            : 'Preparing temporary storage…',
          cancel: () => cancelReceipt(offer),
        });
        try {
          if (recover) {
            const { snapshot, sink } = await recoveryFile(
              offer.name,
              offer.size,
              recover === 'continue',
              signal,
            );
            if (incoming !== offer) return abortSink(sink);
            offer.sink = sink;
            if (snapshot.size) {
              offer.initial = snapshot.size;
              showIn({
                text: 'Checking saved progress…',
                cancel: () => cancelReceipt(offer),
              });
              armTransfer(offer, true);
              const proof = new Promise<string>((resolve, reject) => {
                signal.addEventListener('abort', () => reject(Error()), {
                  once: true,
                });
                offer.verification = resolve;
              });
              const blocks = sourceBlocks(snapshot, signal);
              const local = prefixDigest(blocks, snapshot.size, signal).finally(
                () => blocks.return(undefined),
              );
              control('check', offer.id, { written: snapshot.size });
              const [expected, actual] = await Promise.all([proof, local]);
              if (incoming !== offer || expireTransfer(offer)) return;
              if (actual !== expected)
                return cancelReceipt(
                  offer,
                  'The saved part differs from the original. Choose the matching file or start again.',
                );
              offer.offset = offer.written = offer.credited = snapshot.size;
            }
          } else {
            const sink = await openSink(offer.name, direct, offer.size, signal);
            if (incoming !== offer) return abortSink(sink);
            offer.sink = sink;
          }
          offer.writing = Promise.resolve();
        } catch (error) {
          // A dismissed picker or unusable local size leaves the decision
          // open. Writer failures and mismatched saved bytes end the offer.
          if (incoming !== offer) return;
          if (error instanceof DestinationChangedError)
            return cancelReceipt(offer, destinationChanged);
          if (recover && error instanceof RecoveryChoiceError) {
            offer.controller.abort();
            offer.controller = undefined;
            offer.recovery = false;
            presentOffer(offer, true, error.message);
            return;
          }
          cancelReceipt(
            offer,
            recover === 'new'
              ? 'Choose a new, empty file for recovery.'
              : recover
                ? 'Choose the unfinished file saved by Home. Check write permission and free space.'
                : direct
                  ? 'Save cancelled or unavailable.'
                  : 'Temporary storage unavailable. Check free space or save directly to disk.',
          );
          return;
        }
      }
      offer.chunks = [];
      armTransfer(offer);
      showReceipt(offer);
      control('accept', offer.id, {
        written: offer.initial,
        pause: offer.pause ? 1 : undefined,
      });
    }
    function flush(item: Incoming) {
      const sink = item.sink;
      if (!sink || !item.chunks?.length) return;
      const bytes = new Blob(item.chunks);
      item.chunks = [];
      item.writing = item
        .writing!.then(async () => {
          if (incoming !== item || expireTransfer(item)) return;
          await sink.writer.write(bytes);
          if (incoming !== item || expireTransfer(item)) return;
          const firstProgress =
            item.recovery && item.written === (item.initial ?? 0);
          item.written += bytes.size;
          const couldPause = item.size - item.credited > windowBytes;
          credit(item);
          if (
            incoming === item &&
            (firstProgress ||
              (couldPause && item.size - item.credited <= windowBytes))
          )
            showReceipt(item);
        })
        .catch(() =>
          cancelReceipt(item, 'Couldn’t write file. Check free space.'),
        );
    }
    function complete(item: Incoming, file: File) {
      const url = URL.createObjectURL(file);
      clearTimeout(receiveTimer);
      item.chunks = undefined;
      incoming = undefined;
      showIn(undefined);
      completed = {
        id: item.id,
        file,
        url,
        discard: item.sink?.discard,
        dismiss() {
          if (completed?.url !== url) return;
          URL.revokeObjectURL(url);
          item.sink?.discard();
          completed = undefined;
          showDownload(undefined);
        },
      };
      showDownload(completed);
      control('received', item.id);
    }
    async function finish(item: Incoming) {
      if (item.offset !== item.size)
        return cancelReceipt(item, 'Incomplete file.');
      item.finishing = 'draining';
      try {
        const sink = item.sink;
        if (!sink)
          return complete(
            item,
            new File(item.chunks!, item.name, {
              type: 'application/octet-stream',
            }),
          );
        flush(item);
        await item.writing;
        if (incoming !== item || expireTransfer(item)) return;
        if (item.written !== item.size) throw Error();
        if (sink.unchanged) {
          const current = await sink.unchanged();
          if (incoming !== item) return;
          if (!current) return cancelReceipt(item, destinationChanged);
          if (expireTransfer(item)) return;
        }
        clearTimeout(receiveTimer);
        showIn({ text: 'Finishing save…', keepLocal: !sink.temporary });
        item.finishing = sink.writer
          .close()
          .then(() => savedFile(sink, item.size));
        const stored = await item.finishing;
        if (incoming !== item) return;
        if (!sink.temporary) {
          if (!stored) return cancelReceipt(item, destinationChanged);
          incoming = undefined;
          showIn({ text: 'Saved to disk · ' + item.name });
          control('received', item.id);
          return;
        }
        if (!stored) throw Error();
        complete(
          item,
          new File([stored], item.name, { type: 'application/octet-stream' }),
        );
      } catch {
        cancelReceipt(item, 'Couldn’t prepare download. Check free space.');
      }
    }
    function message({ data }: MessageEvent) {
      if (!live) return;
      const item = incoming;
      if (data instanceof ArrayBuffer) {
        if (!item?.chunks || item.finishing || expireTransfer(item)) return;
        if (
          item.sink &&
          (item.pause?.remote ||
            item.offset + data.byteLength - item.credited > windowBytes)
        )
          return cancelReceipt(item, 'File arrived too quickly.');
        if (
          !data.byteLength ||
          data.byteLength !== Math.min(chunk, item.size - item.offset)
        ) {
          cancelReceipt(item, 'File size mismatch.');
          return;
        }
        item.chunks.push(data);
        item.offset += data.byteLength;
        if (item.offset % highWater === 0) flush(item);
        if (!held(item.pause)) armTransfer(item);
        if (item.offset % highWater === 0) showReceipt(item);
        return;
      }
      if (typeof data !== 'string' || data.length > 1024) return;
      let packet: Partial<Offer> & {
        type?: string;
        stream?: number;
        recovery?: number;
        digest?: string;
        interrupted?: boolean;
        pause?: number;
        written?: number;
      };
      try {
        packet = JSON.parse(data);
      } catch {
        return;
      }
      if (typeof packet?.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(packet.id))
        return;
      const { type, id, name, size } = packet;
      if (type === 'offer') {
        if (
          incoming ||
          savingProgress ||
          completed?.id === id ||
          size === undefined ||
          (size > memoryThreshold && packet.stream !== 1) ||
          !valid(name, size)
        ) {
          control('decline', id);
          return;
        }
        const offer: Incoming = {
          id,
          name,
          size,
          offset: 0,
          written: 0,
          credited: 0,
          pause:
            size > memoryThreshold && packet.pause === 1
              ? { local: false, remote: false }
              : undefined,
        };
        reportCheckpoint('');
        incoming = offer;
        presentOffer(offer, packet.recovery === 1);
      } else if (
        type === 'prefix' &&
        item?.id === id &&
        item.verification &&
        packet.written === item.initial &&
        typeof packet.digest === 'string' &&
        /^[a-f0-9]{64}$/.test(packet.digest)
      ) {
        item.verification(packet.digest);
        item.verification = undefined;
      } else if (
        (type === 'pause-send' || type === 'resume-send') &&
        item?.id === id
      ) {
        changePause(item, false, type === 'pause-send');
      } else if (type === 'cancel' && item?.id === id) {
        if (packet.interrupted === true && item.recovery) interruptReceipt();
        else endReceipt('Sender cancelled.');
      } else if (type === 'finish' && item?.id === id && item.chunks) {
        if (!item.finishing && !expireTransfer(item)) void finish(item);
      } else if (outgoing?.id === id) {
        const send = outgoing;
        if (
          type === 'written' &&
          send.file.size > memoryThreshold &&
          send.phase === 'sending'
        ) {
          const n = packet.written;
          if (
            n === undefined ||
            n !== send.acknowledged + highWater ||
            n > send.offset
          )
            return;
          send.acknowledged = n;
          void pump();
        } else if (type === 'pause-receipt' || type === 'resume-receipt') {
          changePause(send, false, type === 'pause-receipt');
        } else if (
          type === 'check' &&
          send.phase === 'waiting' &&
          send.file.size > memoryThreshold &&
          validPrefix(packet.written, send.file.size)
        ) {
          void checkSaved(send, packet.written);
        } else if (
          type === 'accept' &&
          ((send.phase === 'waiting' && packet.written === undefined) ||
            (send.phase === 'checked' && packet.written === send.offset))
        ) {
          if (expireTransfer(send)) return;
          send.phase = 'sending';
          if (send.file.size > memoryThreshold && packet.pause === 1)
            send.pause = { local: false, remote: false };
          sending(send, 'Sending · ' + send.file.name);
          armTransfer(send);
          void pump();
        } else if (
          type === 'decline' &&
          ['waiting', 'checking', 'checked'].includes(send.phase)
        )
          endSend('File declined.');
        else if (type === 'stop')
          endSend(
            packet.interrupted === true
              ? 'Recipient stopped. Offer the file again to continue.'
              : 'Recipient cancelled.',
          );
        else if (type === 'received' && send.phase === 'sent')
          endSend('File delivered.', 'delivered');
      }
    }

    closeSession.current = closed;
    const opened = () => live && setOpen(true);
    channel.addEventListener('open', opened);
    channel.addEventListener('message', message);
    channel.addEventListener('bufferedamountlow', pump);
    channel.addEventListener('close', closed);
    channel.addEventListener('error', closed);
    return () => {
      mounted = false;
      channel.removeEventListener('open', opened);
      channel.removeEventListener('message', message);
      channel.removeEventListener('bufferedamountlow', pump);
      channel.removeEventListener('close', closed);
      channel.removeEventListener('error', closed);
      clearTimeout(sendTimer);
      clearTimeout(receiveTimer);
      stopSource();
      const receiving = incoming?.id;
      interruptReceipt();
      if (completed) {
        URL.revokeObjectURL(completed.url);
        completed.discard?.();
      }
      if (receiving) control('stop', receiving);
      if (outgoing && outgoing.phase !== 'sent')
        control('cancel', outgoing.id, { interrupted: true });
      outgoing = incoming = undefined;
    };
  }, [channel, token, onSavingProgress]);

  useLayoutEffect(() => {
    if (ended) closeSession.current();
  }, [channel, token, ended]);

  // Unmount even an open native chooser before switching to another peer.
  if (
    channel !== owner ||
    (ended && !download && !checkpoint && !out?.unconfirmed)
  )
    return null;
  return (
    <div className="peer-files">
      {checkpoint && <p role="status">{checkpoint}</p>}
      {ended && out?.unconfirmed && <p role="status">{unconfirmedDelivery}</p>}
      {!ended && selection && (
        <ReviewFiles
          recipient={recipient}
          files={selection}
          close={() => review(undefined)}
          offer={(files) => {
            if (files.length === 1 && files[0] && !('revision' in files[0])) {
              review(undefined);
              choose.current(files[0]);
            } else choose.current(files);
          }}
        />
      )}
      {!ended && !picking && !selection && (
        <label>
          Send file
          {(typeof __MOBILE_VISIT__ === 'undefined' || !__MOBILE_VISIT__) && (
            <small> · Select one or more</small>
          )}
          <input
            type="file"
            multiple={
              typeof __MOBILE_VISIT__ === 'undefined' || !__MOBILE_VISIT__
            }
            aria-label="Send file"
            disabled={!open || !!out?.cancel}
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = '';
              // Selecting a local file never discloses its metadata.
              if (files.length) review(files);
            }}
          />
        </label>
      )}
      {(typeof __MOBILE_VISIT__ === 'undefined' || !__MOBILE_VISIT__) &&
        token &&
        !selection &&
        open &&
        !ended &&
        !out?.cancel &&
        (picking ? (
          <VisitPicker
            recipient={recipient}
            token={token}
            valid={valid}
            close={() => pick(false)}
            offer={choose.current}
            reviewList={(files) => {
              pick(false);
              review(files);
            }}
          />
        ) : (
          <button type="button" onClick={() => pick(true)}>
            Choose from Files
          </button>
        ))}
      {!ended && !picking && !selection && out && (
        <div>
          <span role="status">{out.text}</span>
          {out.toggle && (
            <button type="button" onClick={out.toggle}>
              {out.paused ? 'Resume send' : 'Pause send'}
            </button>
          )}
          {out.cancel && (
            <button type="button" onClick={out.cancel}>
              {out.confirming ? 'Stop waiting' : 'Cancel send'}
            </button>
          )}
        </div>
      )}
      {download && (
        <div key={download.url}>
          <span role="status">{download.file.name}</span>
          <ReceivedFile
            download={download}
            destination={destination}
            onSavingProgress={onSavingProgress}
          />
        </div>
      )}
      {!ended && received && (
        <div key={received.offerKey}>
          <span role="status">
            {received.text}
            {received.accept &&
              download &&
              ' · Save or download the previous file, then choose Dismiss to accept this one.'}
          </span>
          {received.recover && received.accept && (
            <details open={received.retryProgress}>
              <summary>Keep progress if disconnected</summary>
              <p>
                Save to a new file. If the visit drops, leave the unfinished
                file on disk and ask the sender to offer the original again.
                Continue shares the saved length with the sender and checks the
                saved bytes before adding more. Only open the file after
                completion.
              </p>
              <button
                type="button"
                disabled={!!download}
                onClick={() => received.recover?.('new')}
              >
                Save with recovery
              </button>
              <button
                type="button"
                disabled={!!download}
                onClick={() => received.recover?.('continue')}
              >
                Continue from disk
              </button>
            </details>
          )}
          {received.disk && received.accept && (
            <button
              type="button"
              disabled={!!download}
              onClick={() => received.accept?.(true)}
            >
              Save directly to disk
            </button>
          )}
          {received.accept && (
            <button
              type="button"
              disabled={!!download}
              onClick={() => received.accept?.(false)}
            >
              Accept file
            </button>
          )}
          {received.toggle && (
            <button type="button" onClick={received.toggle}>
              {received.paused ? 'Resume receipt' : 'Pause receipt'}
            </button>
          )}
          {received.saveProgress && (
            <button type="button" onClick={received.saveProgress}>
              Save progress and stop
            </button>
          )}
          {received.cancel && (
            <button type="button" onClick={received.cancel}>
              {received.accept ? 'Decline file' : 'Cancel receipt'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
