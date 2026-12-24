import { useLayoutEffect, useRef, useState } from 'react';

import { memoryThreshold, type Source } from './visitStream';

type Choice = {
  id: string;
  name: string;
  path: string;
  folder: boolean;
  size: number;
};
type Page = {
  folder: string;
  parent?: string;
  title: string;
  revision: string;
  items: Choice[];
  start: number;
  total: number;
  limit: number;
  notice?: string;
};
type Location = { folder: string; start: number; query: string };
const root = { folder: '', start: 0, query: '' };

// All browsing and review happen on this Home. Deliver only the reviewed
// original to the existing offer protocol. No peer chooses a local ID.
export function VisitPicker({
  token,
  offer,
  close,
  valid,
}: {
  token: string;
  offer: (file: Source) => void;
  close: () => void;
  valid: (name: string, size: number) => boolean;
}) {
  const [location, go] = useState<Location>(root);
  const [page, show] = useState<Page>();
  const [selected, review] = useState<Choice>();
  const [query, search] = useState('');
  const [reading, read] = useState(false);
  const [error, fail] = useState('');
  const pending = useRef<AbortController | undefined>(undefined);
  function request(body: object, signal: AbortSignal) {
    return fetch('/api/visit-file', {
      method: 'POST',
      signal,
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
  }
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let retry: number | undefined;
    show(undefined);
    fail('');
    review(undefined);
    search(location.query);
    async function list() {
      try {
        const response = await request({ op: 'list', ...location }, signal);
        if (signal.aborted) return;
        if (response.status === 202) {
          retry = window.setTimeout(list, 250);
          return;
        }
        if (response.status !== 200) throw Error();
        const result: Page = await response.json();
        if (!signal.aborted) show(result);
      } catch {
        if (!signal.aborted)
          fail('Couldn’t open Files. Try again on your personal Home.');
      }
    }
    void list();
    return () => {
      controller.abort();
      window.clearTimeout(retry);
      pending.current?.abort();
    };
  }, [token, location]);

  async function send() {
    if (!page || !selected || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    read(true);
    const { signal } = controller;
    const { id, name, size } = selected;
    try {
      const selection = { id, name, size, revision: page.revision };
      if (size > memoryThreshold) {
        const checked = await request({ op: 'prepare', ...selection }, signal);
        if (checked.status !== 200) throw Error();
        const { ticket } = await checked.json();
        if (signal.aborted || !ticket) throw Error();
        offer({
          name,
          size,
          async read(transfer) {
            const res = await request(
              { op: 'stream', ...selection, ticket },
              transfer,
            );
            if (
              res.status !== 200 ||
              !res.body ||
              res.headers.get('content-type') !== 'application/octet-stream'
            )
              throw Error();
            return res.body;
          },
        });
        close();
        return;
      }
      const response = await request({ op: 'read', ...selection }, signal);
      if (
        response.status !== 200 ||
        response.headers.get('content-type') !== 'application/octet-stream'
      )
        throw Error();
      const blob = await response.blob();
      if (blob.size !== size) throw Error();
      if (signal.aborted) return;
      offer(new File([blob], name));
      close();
    } catch {
      if (!signal.aborted) {
        fail(
          'Couldn’t confirm this file. Choose it again. Nothing was offered.',
        );
        review(undefined);
        read(false);
      }
    } finally {
      if (pending.current === controller) pending.current = undefined;
    }
  }
  function browse(folder: string, query = '', start = 0) {
    go({ folder, query, start });
  }
  return (
    <section className="visit-picker" aria-label="Choose from Files">
      <strong>{selected ? 'Review file' : 'Choose from Files'}</strong>
      {error ? (
        <>
          <p role="alert">{error}</p>
          <button type="button" onClick={() => go({ ...location })}>
            Reload Files
          </button>
        </>
      ) : !page ? (
        <p role="status">Finding files…</p>
      ) : selected ? (
        <>
          <small>
            <bdi>{selected.path}</bdi>
          </small>
          <p>
            Offer <bdi>{selected.name}</bdi> ({selected.size.toLocaleString()}{' '}
            bytes) to the other Garden? They’ll see the name and size. If they
            accept, they can keep a copy.
          </p>
          <button
            autoFocus
            type="button"
            onClick={() => (reading ? close() : review(undefined))}
          >
            Cancel offer
          </button>
          <button type="button" disabled={reading} onClick={send}>
            {reading ? 'Checking file…' : 'Offer file'}
          </button>
        </>
      ) : (
        <>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              browse(page.folder, query.trim());
            }}
          >
            <input
              aria-label="Find a file"
              placeholder="Find a file"
              maxLength={256}
              autoComplete="off"
              value={query}
              onChange={(event) => search(event.target.value)}
            />
            <button type="submit">Find</button>
          </form>
          {location.query ? (
            <button type="button" onClick={() => browse(page.folder)}>
              Clear search
            </button>
          ) : (
            page.parent && (
              <button type="button" onClick={() => browse(page.parent!)}>
                Up one folder
              </button>
            )
          )}
          <strong>
            <bdi>{location.query || page.title}</bdi>
          </strong>
          {page.notice && <p role="status">{page.notice}</p>}
          {page.items.length === 0 ? (
            <p>No files or folders on this page.</p>
          ) : (
            <div className="visit-choices">
              {page.items.map((item) => {
                const usable = item.folder || valid(item.name, item.size);
                return (
                  <button
                    type="button"
                    key={item.id}
                    disabled={!usable}
                    aria-label={
                      item.folder ? 'Open folder ' + item.name : item.name
                    }
                    onClick={() =>
                      item.folder ? browse(item.id) : review(item)
                    }
                  >
                    <bdi>{item.name}</bdi>
                    <small>
                      {item.folder ? (
                        'Folder'
                      ) : !usable ? (
                        'Can’t send'
                      ) : (
                        <bdi>{item.path}</bdi>
                      )}
                    </small>
                  </button>
                );
              })}
            </div>
          )}
          {page.start > 0 && (
            <button
              type="button"
              onClick={() =>
                browse(
                  page.folder,
                  location.query,
                  Math.max(0, page.start - page.limit),
                )
              }
            >
              Previous page
            </button>
          )}
          {page.start + page.limit < page.total && (
            <button
              type="button"
              onClick={() =>
                browse(page.folder, location.query, page.start + page.limit)
              }
            >
              Next page
            </button>
          )}
        </>
      )}
      {!selected && (
        <button type="button" onClick={close}>
          Close Files
        </button>
      )}
    </section>
  );
}
