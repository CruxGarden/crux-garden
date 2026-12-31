import { useLayoutEffect, useRef, useState } from 'react';
import { AccessDenied, localError, localHome } from './LocalHome';
import { ToolIcon } from './ToolIcon';
import { raster } from './VisitPhoto';

const formats = [
  'image/jpeg',
  'image/png',
  'audio/mpeg',
  'audio/wav',
  'audio/mp4',
  'audio/webm',
  'video/webm',
  'video/mp4',
  'video/quicktime',
];
const maxBytes = 16 * 1024 * 1024;
const chunk = 48 * 1024;
export type Media = { mime: string; bytes: number };
export type Upload = Media & { file: File; upload: string; offset: number };

function kind({ mime, bytes }: Media) {
  if (!formats.includes(mime) || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > maxBytes)
    return;
  return mime.startsWith('image/') ? 'photo' : mime.startsWith('audio/') ? 'audio' : 'video';
}

export function AttachMedia({
  value,
  choose,
}: {
  value?: Upload;
  choose: (value?: Upload, error?: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  if (value)
    return (
      <div>
        <bdi>{value.file.name}</bdi>{' '}
        <button type="button" onClick={() => choose()}>
          <ToolIcon name="close" label="Remove attachment" />
        </button>
      </div>
    );
  return (
    <>
      <input
        ref={input}
        type="file"
        hidden
        aria-label="Choose media"
        accept={formats.join(',')}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          const mime = file.type
            .replace(/^audio\/x-wav$/, 'audio/wav')
            .replace(/^audio\/x-m4a$/, 'audio/mp4');
          const media = { mime, bytes: file.size };
          if (!kind(media))
            return choose(undefined, 'Choose a photo, audio or video file up to 16 MiB.');
          choose({ ...media, file, upload: crypto.randomUUID(), offset: 0 });
        }}
      />
      <button type="button" onClick={() => input.current?.click()}>
        <ToolIcon name="upload" label="Attach media" />
      </button>
    </>
  );
}

// Advance only after acknowledgement. A retry reuses the same UUID and
// resends the first unacknowledged chunk without exposing the local name.
export async function uploadMedia(
  token: string,
  item: Upload,
  signal: AbortSignal,
  progress: (value: number) => void,
) {
  const { file, mime, bytes, upload } = item;
  while (item.offset < bytes) {
    const offset = item.offset;
    const end = Math.min(offset + chunk, bytes);
    const raw = new Uint8Array(await file.slice(offset, end).arrayBuffer());
    signal.throwIfAborted();
    const data = btoa(String.fromCharCode(...raw));
    const result = await localHome<{ offset: number }>(
      token,
      'people',
      { op: 'upload', upload, mime, bytes, offset, data },
      signal,
    );
    signal.throwIfAborted();
    if (result.offset !== end) throw Error('Attachment incomplete. Try again.');
    item.offset = end;
    progress(Math.floor((100 * end) / bytes));
  }
}

export function ChatMedia({
  token,
  message,
  media,
  locked,
}: {
  token: string;
  message: string;
  media: Media;
  locked: () => void;
}) {
  const type = kind(media);
  const [percent, progress] = useState<number>();
  const [error, report] = useState('');
  const [url, show] = useState<string>();
  const active = useRef<AbortController | undefined>(undefined);
  const source = useRef<string | undefined>(undefined);
  const player = useRef<HTMLMediaElement | null>(null);
  function release() {
    active.current?.abort();
    active.current = undefined;
    // Detaching a media element or revoking a URL alone can still leave
    // buffered playback running after closing a private conversation.
    const element = player.current;
    if (element) {
      element.pause();
      element.removeAttribute('src');
      element.load();
    }
    if (source.current) URL.revokeObjectURL(source.current);
    source.current = undefined;
  }
  useLayoutEffect(() => release, []);
  function close() {
    release();
    show(undefined);
    progress(undefined);
  }
  async function open() {
    if (!type || active.current || url) return;
    const controller = (active.current = new AbortController());
    const { signal } = controller;
    report('');
    progress(0);
    try {
      const { bytes, mime } = media;
      const buffer = new Uint8Array(bytes);
      let offset = 0;
      while (offset < bytes) {
        const reply = await localHome<{ offset: number; data: string }>(
          token,
          'people',
          { op: 'download', message, offset },
          signal,
        );
        signal.throwIfAborted();
        const raw = atob(reply.data);
        if (
          !raw.length ||
          raw.length > chunk ||
          reply.offset !== offset + raw.length ||
          reply.offset > bytes
        )
          throw Error('Attachment incomplete. Try again.');
        for (let i = 0; i < raw.length; i++) buffer[offset + i] = raw.charCodeAt(i);
        offset = reply.offset;
        progress(Math.floor((100 * offset) / bytes));
      }
      if (type === 'photo' && raster(new DataView(buffer.buffer)) !== mime)
        throw Error('Photo preview unavailable.');
      source.current = URL.createObjectURL(new Blob([buffer], { type: mime }));
      show(source.current);
    } catch (reason) {
      if (signal.aborted) return;
      if (reason instanceof AccessDenied) return locked();
      report(localError(reason));
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        progress(undefined);
      }
    }
  }
  if (!type) return <small>Attachment unavailable.</small>;
  function failed() {
    if (!source.current) return;
    close();
    report('Cannot open this file in this browser.');
  }
  return (
    <div className="chat-media">
      {url ? (
        <>
          <button type="button" onClick={close}>
            Close {type}
          </button>
          {type === 'photo' ? (
            <img alt="Photo" src={url} onError={failed} />
          ) : type === 'audio' ? (
            <audio
              ref={(el) => {
                player.current = el;
              }}
              controls
              preload="none"
              src={url}
              onError={failed}
            />
          ) : (
            <video
              ref={(el) => {
                player.current = el;
              }}
              controls
              playsInline
              preload="none"
              src={url}
              onError={failed}
            />
          )}
        </>
      ) : percent !== undefined ? (
        <button type="button" onClick={close}>
          Cancel · {percent}%
        </button>
      ) : (
        <button type="button" onClick={open}>
          Open {type}
        </button>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
