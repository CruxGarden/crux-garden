import { useLayoutEffect, useRef, useState } from 'react';

import { VisitPicker } from './VisitPicker';

import {
  memoryThreshold,
  block as chunk,
  batch as highWater,
  windowBytes,
  canSaveDirect,
  openSink,
  sourceBlocks,
  sweepTransfers,
  type Source,
  type Sink,
} from './visitStream';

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
type Incoming = Offer & {
  chunks?: ArrayBuffer[];
  preparing?: boolean;
  finishing?: boolean;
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
  id: string;
  file: Source;
  controller: AbortController;
  blocks: ReturnType<typeof sourceBlocks>;
  acknowledged: number;
  offset: number;
  phase: 'waiting' | 'sending' | 'sent';
  reading: boolean;
};
type Row = {
  text: string;
  offerKey?: number;
  cancel?: () => void;
  accept?: (direct: boolean) => void;
  disk?: boolean;
  confirming?: boolean;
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
}: {
  download: Download;
  destination?: FileDestination;
}) {
  const [review, setReview] = useState<FileDestination>();
  const [status, setStatus] = useState<'ready' | 'saving' | 'saved' | 'failed'>(
    'ready',
  );
  const pending = useRef(false);
  const generation = useRef(0);
  const [check, setCheck] = useState<'idle' | 'checking' | 'changed'>('idle');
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
      <a href={download.url} download={download.file.name}>
        Download file
      </a>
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
      {status === 'saved' && <span role="status">Saved to Files.</span>}
      {status === 'failed' && (
        <span role="alert">
          Couldn’t confirm the save. Check Files before importing a downloaded
          copy.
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

// This channel is ordered and reliable. Only one accepted offer in each
// direction can own the binary messages between accept and finish.
export function PeerFiles({
  channel,
  token,
  destination,
  ended,
}: {
  channel: RTCDataChannel;
  token?: string;
  destination?: FileDestination;
  ended?: boolean;
}) {
  const choose = useRef<(file: Source) => void>(() => {});
  const [open, setOpen] = useState(false);
  const [picking, pick] = useState(false);
  const [out, showOut] = useState<Row>();
  const [received, showIn] = useState<Row>();
  const [download, showDownload] = useState<Download>();

  useLayoutEffect(() => {
    void sweepTransfers();
    let outgoing: Outgoing | undefined;
    let incoming: Incoming | undefined;
    // A completed download can coexist with one offer's metadata. Until
    // dismissal, the new offer can be declined but cannot receive bytes.
    let completed: Download | undefined;
    let offerNumber = 0;
    let sendTimer: number, receiveTimer: number;
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = highWater / 2;
    setOpen(channel.readyState === 'open');
    pick(false);
    showOut(undefined);
    showIn(undefined);
    showDownload(undefined);

    function endSend(text: string) {
      clearTimeout(sendTimer);
      stopSource();
      outgoing = undefined;
      showOut({ text });
    }
    function stopSource() {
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
      abortSink(incoming?.sink);
      clearTimeout(receiveTimer);
      incoming = undefined;
      showIn({ text });
    }
    function closed() {
      pick(false);
      setOpen(false);
      if (outgoing) endSend('File transfer interrupted.');
      if (incoming) endReceipt('File transfer interrupted.');
    }
    function control(
      type: string,
      id: string,
      file?: Source,
      written?: number,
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
            stream: file && file.size > memoryThreshold ? 1 : undefined,
          }),
        );
      } catch {
        closed();
      }
    }
    function cancelSend(item: Outgoing, text = 'Send cancelled.') {
      if (outgoing !== item) return;
      // Once finish is queued, the other Garden may already have the file.
      if (item.phase === 'sent') {
        endSend('Delivery unconfirmed.');
        return;
      }
      endSend(text);
      control('cancel', item.id);
    }
    function cancelReceipt(item: Incoming, text = 'Receipt cancelled.') {
      if (incoming !== item) return;
      endReceipt(text);
      control(item.chunks ? 'stop' : 'decline', item.id);
    }
    function sending(item: Outgoing, text: string) {
      showOut({
        text,
        confirming: item.phase === 'sent',
        cancel: () => cancelSend(item),
      });
    }
    choose.current = (file) => {
      if (outgoing || channel.readyState !== 'open') return;
      if (!valid(file.name, file.size)) {
        showOut({
          text: 'Rename the file before sending.',
        });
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
      control('offer', outgoing.id, file);
    };

    async function pump() {
      const item = outgoing;
      if (!item || item.phase !== 'sending' || item.reading) return;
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
          const { value: bytes } = await item.blocks.next();
          if (item !== outgoing) return;
          if (!bytes || bytes.byteLength !== end - item.offset) throw Error();
          channel.send(bytes);
          item.offset = end;
          if (end % highWater === 0)
            sending(
              item,
              'Sending ' +
                Math.floor((end / file.size) * 100) +
                '% · ' +
                file.name,
            );
          clearTimeout(sendTimer);
          sendTimer = window.setTimeout(
            () => cancelSend(item, 'Send timed out.'),
            60000,
          );
        }
        // Check EOF too. A failed final local verification must never
        // become a completed download even for an exact block multiple.
        if (!(await item.blocks.next()).done) throw Error();
        if (item !== outgoing) return;
        item.phase = 'sent';
        sending(item, 'Confirming delivery · ' + file.name);
        control('finish', item.id);
      } catch {
        cancelSend(item, 'Couldn’t send file.');
      } finally {
        item.reading = false;
      }
    }

    function receiving(item: Incoming) {
      clearTimeout(receiveTimer);
      receiveTimer = window.setTimeout(
        () => cancelReceipt(item, 'Receipt timed out.'),
        60000,
      );
      if (item.offset % highWater === 0)
        showIn({
          text:
            'Receiving ' +
            Math.floor((item.offset / Math.max(1, item.size)) * 100) +
            '% · ' +
            item.name,
          cancel: () => cancelReceipt(item),
        });
    }
    async function accept(offer: Incoming, direct: boolean) {
      if (completed || incoming !== offer || offer.chunks || offer.preparing)
        return;
      if (offer.size > memoryThreshold) {
        offer.preparing = true;
        showIn({
          text: direct
            ? 'Choose where to save…'
            : 'Preparing temporary storage…',
          cancel: () => cancelReceipt(offer),
        });
        try {
          const sink = await openSink(offer.name, direct, offer.size);
          if (incoming !== offer) return abortSink(sink);
          offer.sink = sink;
          offer.writing = Promise.resolve();
        } catch {
          cancelReceipt(
            offer,
            direct
              ? 'Save cancelled or unavailable.'
              : 'Temporary storage unavailable. Check free space or save directly to disk.',
          );
          return;
        }
      }
      offer.chunks = [];
      receiving(offer);
      control('accept', offer.id);
    }
    function flush(item: Incoming) {
      const sink = item.sink;
      if (!sink || !item.chunks?.length) return;
      const bytes = new Blob(item.chunks);
      item.chunks = [];
      item.writing = item
        .writing!.then(async () => {
          if (incoming !== item) return;
          await sink.writer.write(bytes);
          if (incoming !== item) return;
          item.written += bytes.size;
          control('written', item.id, undefined, item.written);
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
      item.finishing = true;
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
        if (incoming !== item) return;
        if (item.written !== item.size) throw Error();
        clearTimeout(receiveTimer);
        showIn({ text: 'Finishing save…' });
        await sink.writer.close();
        if (incoming !== item) return;
        if (!sink.temporary) {
          incoming = undefined;
          showIn({ text: 'Saved to disk · ' + item.name });
          control('received', item.id);
          return;
        }
        const stored = await sink.temporary.getFile();
        if (incoming !== item) return;
        if (stored.size !== item.size) throw Error();
        complete(
          item,
          new File([stored], item.name, { type: 'application/octet-stream' }),
        );
      } catch {
        cancelReceipt(item, 'Couldn’t prepare download. Check free space.');
      }
    }
    function message({ data }: MessageEvent) {
      const item = incoming;
      if (data instanceof ArrayBuffer) {
        if (!item?.chunks || item.finishing) return;
        if (
          item.sink &&
          item.offset + data.byteLength - item.written > windowBytes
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
        receiving(item);
        return;
      }
      if (typeof data !== 'string' || data.length > 1024) return;
      let packet: Partial<Offer> & {
        type?: string;
        stream?: number;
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
          completed?.id === id ||
          size === undefined ||
          (size > memoryThreshold && packet.stream !== 1) ||
          !valid(name, size)
        ) {
          control('decline', id);
          return;
        }
        const offer: Incoming = { id, name, size, offset: 0, written: 0 };
        incoming = offer;
        // Replace both buttons even if a cancellation and a new offer render
        // together. A held press belongs only to the offer the person saw.
        showIn({
          offerKey: ++offerNumber,
          text:
            name +
            ' · ' +
            size.toLocaleString() +
            ' bytes' +
            (size > memoryThreshold
              ? ' · Accept uses temporary browser storage.'
              : ''),
          disk: size > memoryThreshold && canSaveDirect(),
          accept: (direct) => void accept(offer, direct),
          cancel: () => cancelReceipt(offer, 'File declined.'),
        });
      } else if (type === 'cancel' && item?.id === id) {
        endReceipt('Sender cancelled.');
      } else if (type === 'finish' && item?.id === id && item.chunks) {
        if (!item.finishing) void finish(item);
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
        } else if (type === 'accept' && send.phase === 'waiting') {
          send.phase = 'sending';
          sending(send, 'Sending · ' + send.file.name);
          sendTimer = window.setTimeout(
            () => cancelSend(send, 'Send timed out.'),
            60000,
          );
          void pump();
        } else if (type === 'decline' && send.phase === 'waiting')
          endSend('File declined.');
        else if (type === 'stop') endSend('Recipient cancelled.');
        else if (type === 'received' && send.phase === 'sent')
          endSend('File delivered.');
      }
    }

    const opened = () => setOpen(true);
    channel.addEventListener('open', opened);
    channel.addEventListener('message', message);
    channel.addEventListener('bufferedamountlow', pump);
    channel.addEventListener('close', closed);
    channel.addEventListener('error', closed);
    return () => {
      channel.removeEventListener('open', opened);
      channel.removeEventListener('message', message);
      channel.removeEventListener('bufferedamountlow', pump);
      channel.removeEventListener('close', closed);
      channel.removeEventListener('error', closed);
      clearTimeout(sendTimer);
      clearTimeout(receiveTimer);
      stopSource();
      abortSink(incoming?.sink);
      if (completed) {
        URL.revokeObjectURL(completed.url);
        completed.discard?.();
      }
      if (incoming) control('stop', incoming.id);
      if (outgoing && outgoing.phase !== 'sent') control('cancel', outgoing.id);
      outgoing = incoming = undefined;
    };
  }, [channel]);

  if (ended && !download) return null;
  return (
    <div className="peer-files">
      {!ended && !picking && (
        <label>
          Send file
          <input
            type="file"
            aria-label="Send file"
            disabled={!open || !!out?.cancel}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              if (file) choose.current(file);
            }}
          />
        </label>
      )}
      {token &&
        open &&
        !ended &&
        !out?.cancel &&
        (picking ? (
          <VisitPicker
            token={token}
            valid={valid}
            close={() => pick(false)}
            offer={(file) => choose.current(file)}
          />
        ) : (
          <button type="button" onClick={() => pick(true)}>
            Choose from Files
          </button>
        ))}
      {!ended && !picking && out && (
        <div>
          <span role="status">{out.text}</span>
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
          <ReceivedFile download={download} destination={destination} />
        </div>
      )}
      {!ended && received && (
        <div key={received.offerKey}>
          <span role="status">
            {received.text}
            {received.accept &&
              download &&
              ' · Dismiss the previous file before accepting this one.'}
          </span>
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
