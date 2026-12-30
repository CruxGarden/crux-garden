import { useEffect, useState } from 'react';

export const expiredMessage =
  'Open this page again from Files in Crux Garden Home.';

export const unavailableAddress = 'This Atlas address is unavailable on this Home.';

// This retry path only issues GETs. A save whose response was lost may
// already have committed, so writes always require an explicit action.
export function useHomeRead<T>(
  url: string | undefined,
  token: string,
  revision = '',
) {
  const [attempt, retry] = useState(0);
  const [response, set] = useState<{ url: string; data?: T; error?: string }>();
  useEffect(() => {
    if (!url) {
      set(undefined);
      return;
    }
    const controller = new AbortController();
    const signal = controller.signal;
    const reconnect = () => retry((n) => n + 1);
    async function read(path: string) {
      try {
        const res = await fetch(path, {
          headers: { Authorization: 'Bearer ' + token },
          signal,
        });
        if (signal.aborted) return;
        if (res.status === 401) {
          set({ url: path, error: expiredMessage });
          return;
        }
        if (res.status === 404 && path.startsWith('/api/atlas?') && path.includes('&address=')) {
          set({ url: path, error: unavailableAddress });
          return;
        }
        if (!res.ok) throw Error();
        const data: T = await res.json();
        // The owner can report a folder error in an otherwise valid response.
        if (
          !data ||
          typeof data !== 'object' ||
          ('error' in data && data.error)
        )
          throw Error();
        if (!signal.aborted) set({ url: path, data });
      } catch {
        if (signal.aborted) return;
        set({ url: path, error: 'Couldn’t load this view from Home.' });
        window.addEventListener('online', reconnect, { once: true, signal });
      }
    }
    void read(url);
    return () => controller.abort();
  }, [url, token, revision, attempt]);
  const result = response?.url === url ? response : undefined;
  const error = result?.error;
  return {
    data: result?.data,
    recovery: error && (
      <p role="alert">
        {error}{' '}
        {error !== expiredMessage && error !== unavailableAddress && (
          <button
            type="button"
            onClick={() => {
              set(undefined);
              retry((n) => n + 1);
            }}
          >
            Retry connection
          </button>
        )}
      </p>
    ),
  };
}
