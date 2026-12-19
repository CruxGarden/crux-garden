import { useEffect, useRef, useState } from 'react';

type Devices = {
  hosts: string[];
  host?: string;
  active: boolean;
  pending: boolean;
  code?: string;
  devices: { id: string; name: string; edit: boolean; manage?: boolean }[];
};
export function Connections({ token }: { token: string }) {
  const panel = useRef<HTMLDialogElement>(null);
  const [state, set] = useState<Devices>();
  const [error, report] = useState('');
  const [busy, wait] = useState(false);
  const [name, label] = useState('My phone');
  const [host, choose] = useState('');
  const [manage, organize] = useState(false);
  const [edit, allow] = useState(false);
  useEffect(() => {
    if (!state?.pending || busy) return;
    const control = new AbortController();
    const timer = setInterval(async () => {
      try {
        const response = await fetch('/api/devices', {
          headers: { Authorization: 'Bearer ' + token },
          signal: control.signal,
        });
        if (!response.ok) return;
        const current: Devices = await response.json();
        if (!current.pending && !control.signal.aborted) set(current);
      } catch {
        /* Keep the invitation visible until reconnection or cancellation. */
      }
    }, 2000);
    return () => {
      clearInterval(timer);
      control.abort();
    };
  }, [state, busy, token]);
  async function request(body?: object) {
    wait(true);
    report('');
    try {
      const res = await fetch('/api/devices', {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) throw Error();
      const data: Devices = await res.json();
      set(data);
      choose(data.host || data.hosts[0] || '');
    } catch {
      report('Couldn’t update devices. Check your network and try again.');
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button
        className="devices"
        onClick={() => {
          panel.current?.showModal();
          void request();
        }}
      >
        Devices
      </button>
      <dialog
        ref={panel}
        className="connections"
        aria-label="Devices"
        onClose={() => set(undefined)}
      >
        <div className="actions">
          <h2>Paired devices</h2>
          <button onClick={() => panel.current?.close()}>Done</button>
        </div>
        {error && <p role="alert">{error}</p>}
        {state && (
          <fieldset disabled={busy}>
            {state.devices.map((d) => (
              <div key={d.id} className="actions">
                <span>
                  {d.name} ·{' '}
                  {d.manage ? 'Organize' : d.edit ? 'Edit' : 'Read only'}
                </span>
                <button onClick={() => request({ op: 'revoke', id: d.id })}>
                  Revoke
                </button>
              </div>
            ))}
            {state.host && !state.active && (
              <p>
                This address is unavailable. Disconnect all devices before
                changing networks.
              </p>
            )}
            {state.pending ? (
              <>
                {state.code ? (
                  <>
                    <p>
                      On your phone choose Connect to Home and paste this
                      private, single-use code within two minutes.
                    </p>
                    <textarea
                      aria-label="Pairing code"
                      readOnly
                      value={state.code}
                      onFocus={(e) => e.target.select()}
                    />
                    <button
                      onClick={async (e) => {
                        const btn = e.currentTarget;
                        try {
                          await navigator.clipboard.writeText(state.code!);
                          btn.textContent = 'Copied';
                        } catch {
                          report('Select the code to copy it manually.');
                        }
                      }}
                    >
                      Copy code
                    </button>
                  </>
                ) : (
                  <p>An invitation is pending.</p>
                )}{' '}
                <button onClick={() => request({ op: 'cancel' })}>
                  Cancel invitation
                </button>
              </>
            ) : host ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void request({ op: 'invite', name, host, edit, manage });
                  allow(false);
                  organize(false);
                }}
              >
                <p>
                  Pair your own phone on a trusted local network. It can read
                  your entire personal library while Home runs.
                </p>
                <label>
                  Device name
                  <input
                    required
                    maxLength={60}
                    value={name}
                    onChange={(e) => label(e.target.value)}
                  />
                </label>
                <label>
                  Network address
                  <select
                    value={host}
                    disabled={!!state.host}
                    onChange={(e) => choose(e.target.value)}
                  >
                    {state.hosts.map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={edit}
                    onChange={(e) => {
                      allow(e.target.checked);
                      organize(false);
                    }}
                  />{' '}
                  Allow new notes and folders, edits and tags
                </label>
                {edit && (
                  <label>
                    <input
                      type="checkbox"
                      checked={manage}
                      onChange={(e) => organize(e.target.checked)}
                    />{' '}
                    Allow rename, move, Trash and restore
                  </label>
                )}
                <button className="primary" type="submit">
                  Create pairing code
                </button>
              </form>
            ) : (
              <p>Join a private network to pair a phone.</p>
            )}
            {state.host && (
              <button
                onClick={() => {
                  if (confirm('Revoke all devices and stop sharing?'))
                    void request({ op: 'stop' });
                }}
              >
                Disconnect all
              </button>
            )}
          </fieldset>
        )}
      </dialog>
    </>
  );
}

type Part = { file: File; path: string };
export async function dropped(data: DataTransfer) {
  const parts: Part[] = [];
  const roots = Array.from(data.items)
    .filter((i) => i.kind === 'file')
    .map((i) => ({ entry: i.webkitGetAsEntry?.(), file: i.getAsFile() }));
  const append = (file: File, path: string) => {
    if (parts.length >= 500)
      throw Error('Use desktop import for more than 500 files.');
    parts.push({ file, path });
  };
  async function walk(entry: FileSystemEntry, prefix = ''): Promise<void> {
    if (entry.name.startsWith('.'))
      throw Error(
        'Hidden items cannot be imported here. Use desktop import to review this folder.',
      );
    if (entry.isFile) {
      const file = await new Promise<File>((ok, fail) =>
        (entry as FileSystemFileEntry).file(ok, fail),
      );
      append(file, prefix + file.name);
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const children = await new Promise<FileSystemEntry[]>((ok, fail) =>
          reader.readEntries(ok, fail),
        );
        if (!children.length) break;
        for (const next of children)
          await walk(next, prefix + entry.name + '/');
      }
    } else throw Error('Drop regular files or folders.');
  }
  if (!roots.length) for (const f of Array.from(data.files)) append(f, f.name);
  for (const root of roots) {
    if (root.entry?.isDirectory) await walk(root.entry);
    else if (root.file) append(root.file, root.file.name);
    else throw Error('Could not read this item.');
  }
  return parts;
}
export async function upload(
  token: string,
  id: string,
  title: string,
  revision: string,
  parts: Part[],
) {
  const files = parts.map(({ path, file }) => ({ path, size: file.size }));
  const head = JSON.stringify({ id, revision, files }) + '\n';
  if (!files.length) throw Error('No files to import.');
  if (
    files.some((f) => f.path.startsWith('.')) ||
    new Blob([head]).size > 65536 ||
    files.reduce((s, f) => s + f.size, 0) > 4 * 1024 ** 3
  )
    throw Error('Use desktop import to review large or hidden selections.');
  if (
    !confirm(
      'Import ' +
        parts.length +
        ' ' +
        (parts.length === 1 ? 'file' : 'files') +
        ' into ' +
        title +
        '? Empty folders are skipped.',
    )
  )
    return false;
  const res = await fetch('/api/drop', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/octet-stream',
    },
    body: new Blob([head, ...parts.map((p) => p.file)]),
  });
  if (!res.ok)
    throw Error(
      res.status === 409
        ? 'Files changed. Check the destination and drop again.'
        : 'Import incomplete. Check Files before retrying or use desktop import.',
    );
  return true;
}

type Removed = { id: string; parent: string; title: string };
type TrashPage = {
  revision: string;
  items: Removed[];
  shelf: { start: number; total: number; limit: number };
};

export function Trash({
  token,
  revision,
  restore,
}: {
  token: string;
  revision: string;
  restore: (item: Removed, revision: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [offset, page] = useState<number>();
  const [data, show] = useState<TrashPage>();
  const [error, fail] = useState(false);
  useEffect(() => {
    if (offset === undefined) return;
    const controller = new AbortController();
    show(undefined);
    fail(false);
    fetch('/api/trash?start=' + offset, {
      headers: { Authorization: 'Bearer ' + token },
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) throw Error();
        return response.json();
      })
      .then((value) => {
        if (!controller.signal.aborted) show(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      });
    return () => controller.abort();
  }, [offset, revision, token]);
  return (
    <>
      <button
        onClick={() => {
          page(0);
          dialog.current?.showModal();
        }}
      >
        Trash
      </button>
      <dialog
        ref={dialog}
        className="connections"
        aria-label="Trash"
        onClose={() => {
          page(undefined);
          show(undefined);
        }}
      >
        <div className="actions">
          <h2>Trash</h2>
          <button onClick={() => dialog.current?.close()}>Done</button>
        </div>
        {error ? (
          <p role="alert">Reopen Trash to reconnect to Home.</p>
        ) : !data ? (
          <p>Opening Trash…</p>
        ) : (
          <>
            {data.shelf.total === 0 && <p>Trash is empty.</p>}
            {data.items.map((item) => (
              <div key={item.id} className="actions">
                <span>{item.title}</span>
                <button
                  onClick={() => {
                    dialog.current?.close();
                    restore(item, data.revision);
                  }}
                >
                  Restore
                </button>
              </div>
            ))}
            {data.shelf.start > 0 && (
              <button
                onClick={() =>
                  page(Math.max(0, data.shelf.start - data.shelf.limit))
                }
              >
                Previous
              </button>
            )}
            {data.shelf.start + data.shelf.limit < data.shelf.total && (
              <button onClick={() => page(data.shelf.start + data.shelf.limit)}>
                Next
              </button>
            )}
          </>
        )}
      </dialog>
    </>
  );
}
