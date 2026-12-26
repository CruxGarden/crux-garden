import {
  batch,
  block,
  savedFile,
  sourceBlocks,
  type Sink,
} from './visitStream';

// Ask the browser to start in the last recovery folder. The same constant
// covers all contacts. Home never saves a path, file handle or permission.
const pickerId = 'home-visit-recovery';
// Only a local choice before opening a writer or requesting the prefix
// check can be retried. Never pass browser error details to the UI.
export class RecoveryChoiceError extends Error {}

type OpenPicker = (options: { id: string }) => Promise<FileSystemFileHandle[]>;
type SavePicker = (options: {
  id: string;
  suggestedName: string;
}) => Promise<FileSystemFileHandle>;
const browser = () =>
  window as Window & {
    showOpenFilePicker?: OpenPicker;
    showSaveFilePicker?: SavePicker;
  };

export function canRecover() {
  return !!(
    browser().showSaveFilePicker &&
    browser().showOpenFilePicker &&
    crypto.subtle
  );
}

export function validPrefix(count: unknown, size: number): count is number {
  return (
    typeof count === 'number' &&
    Number.isSafeInteger(count) &&
    count > 0 &&
    count < size &&
    count % batch === 0
  );
}

// SHA-256 of the previous 32-byte digest (initially zeros) followed by
// up to 1 MiB. Read every saved byte, with the original bounded reader
// left exactly at the start of the missing suffix on the sending side.
export async function prefixDigest(
  blocks: ReturnType<typeof sourceBlocks>,
  count: number,
  signal: AbortSignal,
) {
  const bytes = new Uint8Array(32 + 1024 * 1024);
  let used = 32;
  for (let at = 0; at < count; at += block) {
    signal.throwIfAborted();
    const data = (await blocks.next()).value;
    if (!data || data.byteLength !== block) throw Error();
    bytes.set(new Uint8Array(data), used);
    used += block;
    if (used === bytes.length || at + block === count) {
      const hash = await crypto.subtle.digest(
        'SHA-256',
        bytes.subarray(0, used),
      );
      bytes.set(new Uint8Array(hash));
      used = 32;
    }
  }
  signal.throwIfAborted();
  return Array.from(bytes.subarray(0, 32), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}

// Never keep a handle between visits. The user must explicitly pick the
// unfinished file again. Only commit a verified append or a fresh empty file.
export async function recoveryFile(
  name: string,
  size: number,
  resume: boolean,
  signal: AbortSignal,
) {
  let handle: FileSystemFileHandle | undefined;
  try {
    handle = resume
      ? (await browser().showOpenFilePicker!({ id: pickerId }))[0]
      : await browser().showSaveFilePicker!({
          id: pickerId,
          suggestedName: name,
        });
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof DOMException && error.name === 'AbortError')
      throw new RecoveryChoiceError(
        'No file chosen. Try again or decline this offer.',
      );
    throw error;
  }
  signal.throwIfAborted();
  if (!handle) throw Error();
  let original: File;
  try {
    original = await handle.getFile();
  } catch (error) {
    signal.throwIfAborted();
    if (resume && error instanceof DOMException && error.name === 'NotFoundError')
      throw new RecoveryChoiceError(
        'The selected file is no longer available. Choose another unfinished file.',
      );
    throw error;
  }
  if (resume && !validPrefix(original.size, size))
    throw new RecoveryChoiceError(
      'Choose another unfinished file. The selected file has no usable progress.',
    );
  if (!resume && original.size !== 0) throw Error();
  signal.throwIfAborted();
  const options = { keepExistingData: resume, mode: 'exclusive' };
  const writer = await handle.createWritable(options);
  try {
    signal.throwIfAborted();
    const sameVersion = (file: File) =>
      file.size === original.size &&
      file.lastModified === original.lastModified;
    const snapshot = await handle.getFile();
    if (!sameVersion(snapshot)) throw Error();
    if (resume) await writer.seek(snapshot.size);
    const sink: Sink = {
      handle,
      writer,
      // A long pause gives other writers time to replace the destination.
      // Keep requesting exclusive access, but also recheck before close().
      unchanged: () => handle.getFile().then(sameVersion, () => false),
      discard: () => {},
    };
    return { sink, snapshot };
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}

// A dropped visit may commit a prefix, never an unconfirmed full file.
// An explicit Cancel still aborts the writer and preserves the prior version.
export async function keepPrefix(
  sink: Sink,
  size: number,
  written: number,
  initial: number,
): Promise<number | 'changed' | undefined> {
  const end = Math.floor(Math.min(written, size - 1) / batch) * batch;
  if (end <= initial) {
    await sink.writer.abort().catch(() => {});
    return;
  }
  try {
    await sink.writer.truncate(end);
    if (sink.unchanged && !(await sink.unchanged())) {
      await sink.writer.abort().catch(() => {});
      return 'changed';
    }
    await sink.writer.close();
    return (await savedFile(sink, end)) ? end : 'changed';
  } catch {
    await sink.writer.abort().catch(() => {});
  }
}
