import { useState } from 'react';
import { useHomeRead } from './useHomeRead';

type Preview = {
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
