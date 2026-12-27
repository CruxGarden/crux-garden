/// <reference lib="dom.asynciterable" />

// This is a switch between storage strategies, never a file-size ceiling.
export const memoryThreshold = 16 * 1024 * 1024;
export const block = 16 * 1024;
export const batch = 256 * 1024;
export const windowBytes = 4 * batch;

export type Source =
  | File
  | {
      name: string;
      size: number;
      read: (signal: AbortSignal) => Promise<ReadableStream<Uint8Array>>;
    };

// Reframe a Home response into the exact same ordered blocks as a local file.
// Do not read ahead while the recipient or data channel is backpressured.
export async function* sourceBlocks(file: Source, signal: AbortSignal) {
  if (!('read' in file) && file.size <= memoryThreshold) {
    for (let start = 0; start < file.size; start += block) {
      signal.throwIfAborted();
      yield await file.slice(start, start + block).arrayBuffer();
    }
    return;
  }
  const reader = (
    'read' in file ? await file.read(signal) : file.stream()
  ).getReader();
  let pending = new Uint8Array(block);
  let used = 0;
  let total = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > file.size) throw Error();
      for (let i = 0; i < value.length;) {
        const count = Math.min(block - used, value.length - i);
        pending.set(value.subarray(i, i + count), used);
        used += count;
        i += count;
        if (used === block) {
          yield pending.buffer;
          pending = new Uint8Array(block);
          used = 0;
        }
      }
    }
    if (total !== file.size) throw Error();
    if (used) yield pending.slice(0, used).buffer;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

type Picker = (options: {
  suggestedName: string;
}) => Promise<FileSystemFileHandle>;
const picker = () =>
  (window as Window & { showSaveFilePicker?: Picker }).showSaveFilePicker;
export const canSaveDirect = () => typeof picker() === 'function';

export type Sink = {
  writer: FileSystemWritableFileStream;
  // No file handle or path crosses the peer link.
  handle: FileSystemFileHandle;
  temporary?: boolean;
  unchanged?: () => Promise<boolean>;
  discard: () => void;
};

export class DestinationChangedError extends Error {}

// Keep the chosen destination stable across both direct saves and resumes.
// Browsers can ignore exclusive mode. Check the version again after opening
// the writer and immediately before committing a full file or checkpoint.
export async function openDiskWriter(
  handle: FileSystemFileHandle,
  original: File,
  resume: boolean,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const { size, lastModified } = original;
  const options = { keepExistingData: resume, mode: 'exclusive' };
  const writer = await handle.createWritable(options);
  try {
    signal.throwIfAborted();
    const sameVersion = (file: File) =>
      file.size === size && file.lastModified === lastModified;
    const snapshot = await handle.getFile();
    signal.throwIfAborted();
    if (!sameVersion(snapshot)) throw new DestinationChangedError();
    if (resume) await writer.seek(snapshot.size);
    const sink: Sink = {
      handle,
      writer,
      unchanged: () => handle.getFile().then(sameVersion, () => false),
      discard: () => {},
    };
    return { sink, snapshot };
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}

// A close can succeed just as the drive disappears or a second writer
// replaces the file. Check its size without loading the contents into memory.
export async function savedFile(sink: Sink, size: number) {
  try {
    const file = await sink.handle.getFile();
    if (file.size === size) return file;
  } catch {
    // The destination is no longer readable. Do not confirm delivery.
  }
}

const folder = 'garden-visit-transfers-v1';
const keyPattern = /^part-[a-f0-9-]{36}$/;
const lockKey = (id: string) => folder + '/' + id;
export async function sweepTransfers() {
  try {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(folder);
    for await (const id of dir.keys()) {
      if (keyPattern.test(id)) {
        await navigator.locks.request(
          lockKey(id),
          { ifAvailable: true },
          async (lock) => {
            if (lock) await dir.removeEntry(id).catch(() => {});
          },
        );
      }
    }
  } catch {
    // No previous temporary transfers, or storage is disabled.
  }
}

// Keep a per-file lock through download and Save to Files, so another tab
// can clear abandoned transfers without deleting this one.
export async function openSink(
  name: string,
  direct: boolean,
  size: number,
  signal: AbortSignal,
): Promise<Sink> {
  if (direct) {
    const handle = await picker()!.call(window, { suggestedName: name });
    signal.throwIfAborted();
    const original = await handle.getFile();
    return (await openDiskWriter(handle, original, false, signal)).sink;
  }
  const estimate = await navigator.storage.estimate?.().catch(() => undefined);
  if (
    estimate?.quota !== undefined &&
    estimate.quota - (estimate.usage ?? 0) < size
  )
    throw Error('Insufficient browser storage');
  const root = await navigator.storage.getDirectory();
  signal.throwIfAborted();
  const dir = await root.getDirectoryHandle(folder, { create: true });
  const id = 'part-' + crypto.randomUUID();
  return new Promise<Sink>((resolve, reject) => {
    navigator.locks
      .request(lockKey(id), async () => {
        try {
          signal.throwIfAborted();
          const handle = await dir.getFileHandle(id, { create: true });
          const writer = await handle.createWritable();
          await new Promise<void>((discard) =>
            resolve({ writer, handle, temporary: true, discard }),
          );
        } finally {
          await dir.removeEntry(id).catch(() => {});
        }
      })
      .catch(reject);
  });
}
