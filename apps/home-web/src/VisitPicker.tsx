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

export type Original = Pick<Choice, 'id' | 'name' | 'size' | 'path'> & {
  revision: string;
};

function request(token: string, body: object, signal: AbortSignal) {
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

// Resolve only the original whose turn it is. The owner checks identity,
// visibility and the revision of the listing the sender actually reviewed.
export async function prepareOriginal(
  token: string,
  original: Omit<Original, 'path'>,
  signal: AbortSignal,
): Promise<Source> {
  const { id, name, size } = original;
  const selection = { id, name, size, revision: original.revision };
  if (size > memoryThreshold) {
    const checked = await request(
      token,
      { op: 'prepare', ...selection },
      signal,
    );
    if (checked.status !== 200) throw Error();
    const { ticket } = await checked.json();
    if (signal.aborted || !ticket) throw Error();
    return {
      name,
      size,
      async read(transfer) {
        const res = await request(
          token,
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
    };
  }
  const response = await request(token, { op: 'read', ...selection }, signal);
  if (
    response.status !== 200 ||
    response.headers.get('content-type') !== 'application/octet-stream'
  )
    throw Error();
  const blob = await response.blob();
  if (blob.size !== size) throw Error();
  signal.throwIfAborted();
  return new File([blob], name);
}

// All browsing and review happen on this Home. Deliver only the reviewed
// original to the existing offer protocol. No peer chooses a local ID.
export function VisitPicker({
  recipient,
  token,
  offer,
  reviewList,
  close,
  valid,
}: {
  recipient: string;
  token: string;
  offer: (file: Source) => void;
  reviewList: (files: Original[]) => void;
  close: () => void;
  valid: (name: string, size: number) => boolean;
}) {
  const [location, go] = useState<Location>(root);
  const [page, show] = useState<Page>();
  const [selected, review] = useState<Choice>();
  const [choices, collect] = useState<Original[]>();
  const [changed, warn] = useState(false);
  const [query, search] = useState('');
  const [reading, read] = useState(false);
  const [error, fail] = useState('');
  const pending = useRef<AbortController | undefined>(undefined);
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
        const response = await request(
          token,
          { op: 'list', ...location },
          signal,
        );
        if (signal.aborted) return;
        if (response.status === 202) {
          retry = window.setTimeout(list, 250);
          return;
        }
        if (response.status !== 200) throw Error();
        const result: Page = await response.json();
        if (signal.aborted) return;
        if (choices?.[0] && choices[0].revision !== result.revision) {
          collect([]);
          warn(true);
        }
        show(result);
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
    try {
      const file = await prepareOriginal(
        token,
        { ...selected, revision: page.revision },
        signal,
      );
      if (signal.aborted) return;
      offer(file);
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
  function choose(item: Choice, revision: string) {
    if (!choices) return review(item);
    warn(false);
    const { id, name, size, path } = item;
    collect(
      choices.some((entry) => entry.id === id)
        ? choices.filter((entry) => entry.id !== id)
        : [...choices, { id, name, size, path, revision }],
    );
  }
  function browse(folder: string, query = '', start = 0) {
    show(undefined);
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
            bytes) to <bdi>{recipient}</bdi>? They’ll see the name and size. If
            they accept, they can keep a copy.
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
          {choices ? (
            <>
              {changed && (
                <p role="alert">Files changed. Select your files again.</p>
              )}
              <button
                type="button"
                onClick={() => {
                  collect(undefined);
                  warn(false);
                }}
              >
                Cancel selection
              </button>
              <button
                type="button"
                disabled={!choices.length}
                onClick={() => reviewList(choices)}
              >
                Review {choices.length}{' '}
                {choices.length === 1 ? 'file' : 'files'}
              </button>
            </>
          ) : (
            <button type="button" onClick={() => collect([])}>
              Select several
            </button>
          )}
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
                const checked =
                  !item.folder &&
                  choices?.some((entry) => entry.id === item.id);
                const usable = item.folder || valid(item.name, item.size);
                return (
                  <button
                    type="button"
                    key={item.id}
                    disabled={!usable}
                    aria-pressed={item.folder ? undefined : checked}
                    aria-label={
                      item.folder ? 'Open folder ' + item.name : item.name
                    }
                    onClick={() =>
                      item.folder
                        ? browse(item.id)
                        : choose(item, page.revision)
                    }
                  >
                    <bdi>{item.name}</bdi>
                    <small>
                      {item.folder ? (
                        'Folder'
                      ) : !usable ? (
                        'Can’t send'
                      ) : (
                        <>
                          {checked && 'Selected · '}
                          <bdi>{item.path}</bdi>
                        </>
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
