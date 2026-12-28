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
  if (data.image && failed !== url)
    return (
      <img
        className="original-image"
        src={data.image}
        width={data.pixelWidth}
        height={data.pixelHeight}
        alt={item.title}
        decoding="async"
        onError={() => setFailed(url)}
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
        size > 128 * 1024 ** 2 ||
        !mime.startsWith(media.kind + '/')
      )
        throw Error();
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
      player?.pause();
      player?.removeAttribute('src');
      player?.load();
      if (url) URL.revokeObjectURL(url);
    };
  }, [loading, item.id, item.title, token, revision, media]);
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
            onError={() => {
              if (source) {
                setSource(undefined);
                fail(true);
                load(false);
              }
            }}
          />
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
