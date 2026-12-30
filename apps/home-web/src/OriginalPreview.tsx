import { useLayoutEffect, useRef, useState } from 'react';
import { prepareOriginal } from './VisitPicker';
import { useHomeRead } from './useHomeRead';

type Preview = {
  document?: true;
  media?: { kind: 'audio' | 'video'; mime: string; size: number };
  image?: string;
  pixelWidth?: number;
  pixelHeight?: number;
  text?: string;
  truncated?: boolean;
};

export function OriginalPreview({
  item,
  token,
  revision,
}: {
  item: { id: string; title: string };
  token: string;
  revision: string;
}) {
  // Including both fields in the URL also clears the last response during
  // navigation or a refresh. Never put the local grant in an image URL.
  const url = '/api/preview?' + new URLSearchParams({ id: item.id, revision });
  const { data, recovery } = useHomeRead<Preview>(url, token);
  const [failed, setFailed] = useState<string>();
  if (recovery) return recovery;
  if (!data) return <p role="status">Loading preview…</p>;
  if (data.document) return <DocumentText key={url} token={token} url={url} />;
  if (data.media)
    return (
      <Playback
        key={url}
        media={data.media}
        item={item}
        token={token}
        revision={revision}
      />
    );
  if (/\.(?:jpe?g|png|webp|pdf)$/i.test(item.title))
    return (
      <FullReader
        key={url}
        token={token}
        url={url.replace('/api/preview?', '/api/original?')}
        title={item.title}
        preview={
          data.image && failed !== url ? (
            <img
              className="original-image"
              src={data.image}
              width={data.pixelWidth}
              height={data.pixelHeight}
              alt={item.title}
              decoding="async"
              onError={() => setFailed(url)}
            />
          ) : undefined
        }
      />
    );
  if (data.text === '') return <p>Empty file</p>;
  if (data.text !== undefined)
    return (
      <>
        <pre className="original-text" tabIndex={0} aria-label="File preview">
          {data.text}
        </pre>
        {data.truncated && <p>Preview only. Open the full file in Home.</p>}
      </>
    );
  return <p>Open this file in the desktop app.</p>;
}

function FullReader({
  token,
  url,
  title,
  preview,
}: {
  token: string;
  url: string;
  title: string;
  preview?: React.ReactNode;
}) {
  const [open, show] = useState(false);
  const [failed, fail] = useState(false);
  const [source, setSource] = useState<string>();
  const pdf = /\.pdf$/i.test(title);
  useLayoutEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    let link: string | undefined;
    async function read() {
      const response = await fetch(url, {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store',
        redirect: 'error',
        signal,
      });
      const mime = response.headers.get('content-type') || '';
      if (
        !response.ok ||
        !(pdf
          ? mime === 'application/pdf'
          : /^image\/(png|jpeg|webp)$/.test(mime))
      )
        throw Error();
      const bytes = await response.blob();
      signal.throwIfAborted();
      link = URL.createObjectURL(bytes);
      setSource(link);
    }
    void read().catch(() => {
      if (!signal.aborted) fail(true);
    });
    return () => {
      controller.abort();
      if (link) URL.revokeObjectURL(link);
    };
  }, [url, token, pdf, open]);
  if (!open)
    return (
      <>
        {preview}
        <button onClick={() => show(true)}>
          {pdf ? 'Load PDF' : 'View full photo'}
        </button>
      </>
    );
  return (
    <>
      {failed ? (
        <p role="alert">
          Couldn’t read this file. Try opening it in the desktop app.
        </p>
      ) : !source ? (
        <p role="status">Loading…</p>
      ) : pdf ? (
        <a href={source} target="_blank" rel="noopener noreferrer">
          Open PDF
        </a>
      ) : (
        <>
          <img
            className="original-image"
            src={source}
            alt={title}
            onError={() => fail(true)}
          />
          <a href={source} target="_blank" rel="noopener noreferrer">
            Zoom in a new tab
          </a>
        </>
      )}
      <button
        onClick={() => {
          show(false);
          fail(false);
          setSource(undefined);
        }}
      >
        {source || failed ? 'Close original' : 'Cancel'}
      </button>
    </>
  );
}

function DocumentText({ token, url }: { token: string; url: string }) {
  const [open, show] = useState(false);
  const { data, recovery } = useHomeRead<Preview>(
    open ? url + '&document=text' : undefined,
    token,
  );
  if (!open)
    return <button onClick={() => show(true)}>Read document text</button>;
  return (
    <>
      <button onClick={() => show(false)}>Close document</button>
      {recovery ??
        (!data ? (
          <p role="status">Reading document…</p>
        ) : data.text === undefined ? (
          <p role="alert">
            Couldn’t read this document. Open the original in its own app.
          </p>
        ) : (
          <pre
            className="original-text"
            tabIndex={0}
            aria-label="Document text"
          >
            {data.text}
          </pre>
        ))}
    </>
  );
}

// The local owner page has one session for its lifetime. Keep only a position
// in memory, never a URL, credential or media bytes. A new revision starts fresh.
const positions = new Map<string, number>();

function rememberPosition(key: string, player: HTMLMediaElement) {
  if (player.error || !Number.isFinite(player.duration) || player.seeking) return;
  positions.delete(key);
  const seconds = player.currentTime;
  if (!player.ended && seconds > 0 && seconds < player.duration) {
    positions.set(key, seconds);
    if (positions.size > 32) positions.delete(positions.keys().next().value!);
  }
}

// The same authenticated, revision-bound read is used by the owner's
// file picker. No bearer URL, permanent copy, auto-play or peer connection.
function Playback({
  item,
  token,
  revision,
  media,
}: {
  item: { id: string; title: string };
  token: string;
  revision: string;
  media: NonNullable<Preview['media']>;
}) {
  const [loading, load] = useState(false);
  const [failed, fail] = useState(false);
  const [source, setSource] = useState<string>();
  const element = useRef<HTMLVideoElement>(null);
  const positionKey = JSON.stringify([item.id, revision]);
  const [resumed, setResumed] = useState(false);
  useLayoutEffect(() => {
    if (!loading) return;
    const controller = new AbortController();
    const { signal } = controller;
    let url: string | undefined;
    const player = element.current;
    async function prepare() {
      const { size, mime } = media;
      if (
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        !mime.startsWith(media.kind + '/')
      )
        throw Error();
      if (size > 16 * 1024 ** 2) {
        const response = await fetch(
          '/api/original?' + new URLSearchParams({ id: item.id, revision }),
          {
            method: 'POST',
            headers: { Authorization: 'Bearer ' + token },
            cache: 'no-store',
            redirect: 'error',
            signal,
          },
        );
        if (!response.ok) throw Error();
        const { path } = await response.json();
        if (
          typeof path !== 'string' ||
          !/^\/api\/playing\/[a-f0-9]{48}$/.test(path)
        )
          throw Error();
        signal.throwIfAborted();
        url = path;
        setSource(url);
        return;
      }
      const file = await prepareOriginal(
        token,
        { id: item.id, name: item.title, size, revision },
        signal,
      );
      const bytes =
        file instanceof File
          ? file
          : await new Response(await file.read(signal)).blob();
      signal.throwIfAborted();
      if (bytes.size !== size) throw Error();
      url = URL.createObjectURL(bytes.slice(0, size, mime));
      setSource(url);
    }
    void prepare().catch(() => {
      if (!signal.aborted) {
        fail(true);
        load(false);
      }
    });
    return () => {
      controller.abort();
      if (player && url) rememberPosition(positionKey, player);
      player?.pause();
      player?.removeAttribute('src');
      player?.load();
      if (url?.startsWith('/api/playing/'))
        void fetch(url, { method: 'DELETE', keepalive: true }).catch(() => {});
      else if (url) URL.revokeObjectURL(url);
    };
  }, [loading, item.id, item.title, token, revision, media, positionKey]);
  const Player = media.kind;
  return (
    <>
      {failed && (
        <p role="alert">
          Couldn’t play this file. Try again or open it in the desktop app.
        </p>
      )}
      {!loading ? (
        <button
          onClick={() => {
            fail(false);
            setResumed(false);
            load(true);
          }}
        >
          Load {media.kind}
        </button>
      ) : (
        <>
          {!source && <p role="status">Loading {media.kind}…</p>}
          <Player
            className="original-media"
            ref={element}
            aria-label={item.title}
            hidden={!source}
            controls
            src={source}
            onLoadedMetadata={({ currentTarget: player }) => {
              const seconds = positions.get(positionKey);
              if (seconds && player.paused && seconds < player.duration) {
                player.currentTime = seconds;
                setResumed(true);
              }
            }}
            onEnded={() => {
              positions.delete(positionKey);
              setResumed(false);
            }}
            onError={() => {
              if (source) {
                setSource(undefined);
                fail(true);
                load(false);
              }
            }}
          />
          {resumed && (
            <button
              onClick={() => {
                positions.delete(positionKey);
                if (element.current) element.current.currentTime = 0;
                setResumed(false);
              }}
            >
              Start over
            </button>
          )}
          <button
            onClick={() => {
              setSource(undefined);
              load(false);
            }}
          >
            {source ? 'Close player' : 'Cancel'}
          </button>
        </>
      )}
    </>
  );
}
