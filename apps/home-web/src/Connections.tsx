import { headerLocation } from './homeLocations';
import { GyroButton } from './GyroButton';
import { ToolIcon } from './ToolIcon';
import { expiredMessage, useHomeRead } from './useHomeRead';
import { ApplianceReview } from './ApplianceReview';
import { useEffect, useRef, useState } from 'react';

type Devices = {
  hosts: string[];
  host?: string;
  active: boolean;
  pending: boolean;
  invitationId?: string;
  pairAgain?: boolean;
  code?: string;
  devices: {
    id: string;
    name: string;
    edit: boolean;
    manage?: boolean;
    calendar?: boolean;
    previews?: boolean;
    originals?: boolean;
    noteVersions?: boolean;
    fileImports?: boolean;
    gyroChat?: boolean;
    people?: boolean;
    shared?: boolean;
    offlineBooks?: boolean;
    buildApps?: boolean;
    appliances?: { ids: string[]; until: number };
  }[];
};
const grantNames = {
  calendar: 'Calendar', originals: 'original', previews: 'preview',
  noteVersions: 'note history', fileImports: 'import', buildApps: 'Builder',
  gyroChat: 'Gyro', offlineBooks: 'Wikipedia',
  people: 'local conversations', shared: 'Shared folder',
} as const;
type Grant = keyof typeof grantNames;
function isGrant(op: unknown): op is Grant {
  return typeof op === 'string' && Object.hasOwn(grantNames, op);
}

export function Connections({
  token,
  visit,
  visited,
}: {
  token: string;
  visit: boolean;
  visited: () => void;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const [state, set] = useState<Devices>();
  const [place, locate] = useState<string | null>();
  const polling = useRef<AbortController | null>(null);
  const [error, report] = useState('');
  const [busy, wait] = useState(false);
  const [name, label] = useState('My phone');
  const [host, choose] = useState('');
  const [manage, organize] = useState(false);
  const [edit, allow] = useState(false);
  const [review, setReview] = useState<{
    id: string;
    area: Grant | 'appliances';
  }>();
  function open() {
    if (!panel.current || panel.current.open) return;
    panel.current.showModal();
    void request();
  }
  useEffect(() => {
    if (visit) {
      visited();
      open();
    }
  }, [visit]);
  useEffect(() => {
    if (!state || busy) return;
    // Another owner tab can revoke Calendar or a whole device even when
    // nothing is due to expire. Returning to this tab must recheck access.
    const until = Math.min(
      ...state.devices.map((d) => d.appliances?.until ?? Infinity),
    );
    const control = new AbortController();
    polling.current = control;
    let reading = false;
    async function refresh() {
      if (reading || document.hidden || !panel.current?.open) return;
      reading = true;
      try {
        const response = await fetch('/api/devices', {
          headers: { Authorization: 'Bearer ' + token },
          signal: AbortSignal.any([control.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) throw Error();
        const current: Devices = await response.json();
        if (control.signal.aborted || !panel.current?.open) return;
        // The invitation code is returned only to the tab that requested it.
        if (
          current.invitationId &&
          current.invitationId === state?.invitationId
        )
          current.code = state.code;
        if (JSON.stringify(current.devices) !== JSON.stringify(state?.devices))
          setReview(undefined);
        locate(headerLocation(response));
        set(current);
      } catch {
        if (control.signal.aborted || !panel.current?.open) return;
        setReview(undefined);
        set(undefined);
        report('Couldn’t check device access. Reconnect to review it.');
      } finally {
        reading = false;
      }
    }
    const timer = setInterval(
      refresh,
      state.pending
        ? 2000
        : Math.max(1000, Math.min(15000, until - Date.now())),
    );
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      control.abort();
    };
  }, [state, busy, token]);
  async function request(body?: { op: string; [key: string]: unknown }) {
    polling.current?.abort();
    wait(true);
    report('');
    setReview(undefined);
    try {
      const res = await fetch('/api/devices', {
        method: body ? 'POST' : 'GET',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw Error();
      const data: Devices = await res.json();
      if (!panel.current?.open) return;
      if (body && isGrant(body.op)) {
        const device = data.devices.find((d) => d.id === body.id);
        if (!device || (device[body.op] === true) !== body.enabled)
          throw Error();
      } else if (body?.op === 'appliances') {
        const device = data.devices.find((d) => d.id === body.id);
        const actual = device?.appliances?.ids ?? [];
        if (
          !device ||
          !Array.isArray(body.ids) ||
          body.ids.length !== actual.length ||
          !body.ids.every((id) => actual.includes(id))
        )
          throw Error();
      }
      locate(headerLocation(res));
      set(data);
      choose(data.host || data.hosts[0] || '');
    } catch {
      if (body && (isGrant(body.op) || body.op === 'appliances')) {
        // Read back the current grant after an uncertain save. Never replay it.
        set(undefined);
        report(body.op === 'appliances'
          ? 'Couldn’t confirm appliance access. Reconnect and review the current selection.'
          : 'Couldn’t confirm ' + grantNames[body.op] + ' access. Reconnect to check.');
      } else {
        report('Couldn’t update devices. Check your network and try again.');
      }
    } finally {
      wait(false);
    }
  }
  return (
    <>
      <button className="devices" disabled={busy} onClick={open}>
        <ToolIcon name="devices" label="Devices" />
      </button>
      <dialog
        ref={panel}
        className="connections household"
        aria-label="Devices"
        onClose={() => {
          polling.current?.abort();
          set(undefined);
          setReview(undefined);
        }}
      >
        <div className="actions">
          <h2>Paired devices</h2>
          {state && <GyroButton title="Devices" area="devices" location={place} />}
          <button onClick={() => panel.current?.close()}>Done</button>
        </div>
        {error && (
          <p role="alert">
            {error}{' '}
            {!state && (
              <button type="button" onClick={() => void request()}>
                Retry connection
              </button>
            )}
          </p>
        )}
        {state && (
          <fieldset disabled={busy}>
            {state.pairAgain && !state.pending && (
              <p role="status">
                Home couldn’t verify the saved pairings for this profile. Pair
                each phone again to restore access.
              </p>
            )}
            {state.devices.map((d) => {
              const duplicate = state.devices.some(
                (other) => other.id !== d.id && other.name === d.name,
              );
              const name = duplicate
                ? d.name + ' · ' + d.id.slice(0, 8)
                : d.name;
              const offersBuilder = d.edit && d.buildApps !== undefined;
              return (
                <section
                  key={d.id}
                  aria-label={name}
                  style={{ maxHeight: 'none' }}
                >
                  <strong>{name}</strong>
                  <p role="status">
                    Files ·{' '}
                    {d.manage ? 'Organize' : d.edit ? 'Edit' : 'Read only'}
                    <br />
                    Originals · {d.originals ? 'Shared' : 'Private'}
                    <br />
                    Previews · {d.previews ? 'Shared' : 'Private'}
                    <br />
                    {d.edit && <>File imports · {d.fileImports ? 'Allowed' : 'Off'}<br /></>}
                    {d.gyroChat !== undefined && <>Gyro · {d.gyroChat ? 'Allowed' : 'Off'}<br /></>}
                    {d.people !== undefined && <>Local conversations · {d.people ? 'Allowed' : 'Off'}<br /></>}
                    {d.shared !== undefined && <>Shared folder · {d.shared ? d.edit ? 'Edit' : 'Read only' : 'Off'}<br /></>}
                    {d.offlineBooks !== undefined && <>Wikipedia · {d.offlineBooks ? 'Allowed' : 'Off'}<br /></>}
                    {offersBuilder && <>Builder · {d.buildApps ? 'Allowed' : 'Off'}<br /></>}
                    Note versions · {d.noteVersions ? 'Shared' : 'Private'}
                    <br />
                    Calendar · {d.calendar ? 'Shared' : 'Private'}
                    <br />
                    Appliances ·{' '}
                    {d.appliances
                      ? 'Shared until ' +
                        new Date(d.appliances.until).toLocaleTimeString([], {
                          hour: 'numeric',
                          minute: '2-digit',
                        })
                      : 'Private'}
                  </p>
                  {d.appliances && (
                    <details>
                      <summary>
                        Shared appliances ({d.appliances.ids.length})
                      </summary>
                      <ul>
                        {d.appliances.ids.map((id) => (
                          <li key={id}>{id}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {review?.id === d.id &&
                  review.area === 'appliances' &&
                  !d.appliances ? (
                    <ApplianceReview
                      token={token}
                      name={name}
                      approve={(ids, revision) =>
                        void request({
                          op: 'appliances',
                          id: d.id,
                          ids,
                          revision,
                        })
                      }
                      cancel={() => setReview(undefined)}
                    />
                  ) : review?.id === d.id &&
                    review.area === 'fileImports' && d.edit && !d.fileImports ? (
                    <>
                      <p>
                        Allow anyone using {name} to add files to writable Library folders?
                        Imports use storage on this Home. This does not allow downloading originals.
                      </p>
                      <button className="primary" onClick={() =>
                        request({ op: 'fileImports', id: d.id, enabled: true })
                      }>Allow imports</button>{' '}
                      <button onClick={() => setReview(undefined)}>Cancel</button>
                    </>
                  ) : review?.id === d.id &&
                    review.area === 'people' && d.people === false ? (
                    <>
                      <p>Allow anyone using {name} to read your local conversations and send messages as you, including in the Home group?</p>
                      <button className="primary" onClick={() =>
                        request({ op: 'people', id: d.id, enabled: true })
                      }>Allow local conversations</button>{' '}
                      <button onClick={() => setReview(undefined)}>Cancel</button>
                    </>
                  ) : review?.id === d.id &&
                    review.area === 'shared' && d.shared === false ? (
                    <>
                      <p>Allow anyone using {name} to read the Shared folder on this Home?
                        {d.edit ? ' They can also create folders and write notes for everyone here.' : ' This phone has read-only access.'}</p>
                      <button className="primary" onClick={() =>
                        request({ op: 'shared', id: d.id, enabled: true })
                      }>Allow Shared folder</button>{' '}
                      <button onClick={() => setReview(undefined)}>Cancel</button>
                    </>
                  ) : review?.id === d.id &&
                    review.area === 'gyroChat' && d.gyroChat === false ? (
                    <>
                      <p>Allow anyone using {name} to read and continue all your personal Gyro conversations and use the active model, including paid cloud requests? Organize permission also lets this device approve Library changes through Gyro.</p>
                      <button className="primary" onClick={() =>
                        request({ op: 'gyroChat', id: d.id, enabled: true })
                      }>Allow Gyro</button>{' '}
                      <button onClick={() => setReview(undefined)}>Cancel</button>
                    </>
                  ) : review?.id === d.id &&
                    review.area === 'offlineBooks' && d.offlineBooks === false ? (
                    <>
                      <p>Allow anyone using {name} to search and read the Wikipedia editions installed on Home?</p>
                      <button className="primary" onClick={() =>
                        request({ op: 'offlineBooks', id: d.id, enabled: true })
                      }>Allow Wikipedia</button>{' '}
                      <button onClick={() => setReview(undefined)}>Cancel</button>
                    </>
                  ) : review?.id === d.id &&
                    review.area === 'buildApps' && offersBuilder && !d.buildApps ? (
                    <>
                      <p>
                        Allow anyone using {name} to read and edit your personal
                        app projects, create new ones and add or remove shortcuts
                        in Apps? Changes affect this Home.
                      </p>
                      <button className="primary" onClick={() =>
                        request({ op: 'buildApps', id: d.id, enabled: true })
                      }>Allow Builder</button>{' '}
                      <button onClick={() => setReview(undefined)}>Cancel</button>
                    </>
                  ) : review?.id === d.id &&
                    review.area === 'noteVersions' && !d.noteVersions ? (
                    <>
                      <p>
                        Share all saved note versions with {name}? Earlier text can
                        include material you’ve removed. Anyone using this phone
                        can read and copy it.{d.edit && ' They can also save versions and restore earlier text.'}
                      </p>
                      <button className="primary" onClick={() =>
                        request({ op: 'noteVersions', id: d.id, enabled: true })
                      }>Allow note versions</button>{' '}
                      <button onClick={() => setReview(undefined)}>Cancel</button>
                    </>
                  ) : review?.id === d.id &&
                    review.area === 'originals' && !d.originals ? (
                    <>
                      <p>
                        Allow {name} to read full photos, PDFs, audio, video and
                        extracted document text throughout your Library? Anyone
                        using this phone could keep copies, including embedded
                        location data. Stopping access won’t erase copies.
                      </p>
                      <button className="primary" onClick={() =>
                        request({ op: 'originals', id: d.id, enabled: true })
                      }>Allow originals</button>{' '}
                      <button onClick={() => setReview(undefined)}>Cancel</button>
                    </>
                  ) : review?.id === d.id &&
                    review.area === 'previews' &&
                    !d.previews ? (
                    <>
                      <p>
                        Allow {name} to read text excerpts and view small PNG
                        and JPEG images from Files? Anyone using this phone can
                        see them and keep a copy. You can stop sharing at any
                        time.
                      </p>
                      <button
                        className="primary"
                        onClick={() =>
                          request({ op: 'previews', id: d.id, enabled: true })
                        }
                      >
                        Allow previews
                      </button>{' '}
                      <button onClick={() => setReview(undefined)}>
                        Cancel
                      </button>
                    </>
                  ) : review?.id === d.id &&
                    review.area === 'calendar' &&
                    !d.calendar ? (
                    <>
                      <p>
                        Allow {name} to view and change all Calendar entries and
                        view their history? This gives no control over
                        appliances.
                      </p>
                      <button
                        className="primary"
                        onClick={() =>
                          request({ op: 'calendar', id: d.id, enabled: true })
                        }
                      >
                        Allow Calendar
                      </button>{' '}
                      <button onClick={() => setReview(undefined)}>
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      {d.edit && (d.fileImports ? (
                        <button onClick={() =>
                          request({ op: 'fileImports', id: d.id, enabled: false })
                        }>Turn off imports</button>
                      ) : (
                        <button onClick={() => setReview({ id: d.id, area: 'fileImports' })}>
                          Enable imports
                        </button>
                      ))}
                      {d.gyroChat !== undefined && (d.gyroChat ? (
                        <button onClick={() => request({ op: 'gyroChat', id: d.id, enabled: false })}>Turn off Gyro</button>
                      ) : (
                        <button onClick={() => setReview({ id: d.id, area: 'gyroChat' })}>Share Gyro</button>
                      ))}
                      {d.people !== undefined && (d.people ? (
                        <button onClick={() => request({ op: 'people', id: d.id, enabled: false })}>Turn off local conversations</button>
                      ) : (
                        <button onClick={() => setReview({ id: d.id, area: 'people' })}>Share local conversations</button>
                      ))}
                      {d.shared !== undefined && (d.shared ? (
                        <button onClick={() => request({ op: 'shared', id: d.id, enabled: false })}>Turn off Shared folder</button>
                      ) : (
                        <button onClick={() => setReview({ id: d.id, area: 'shared' })}>Enable Shared folder</button>
                      ))}
                      {d.offlineBooks !== undefined && (d.offlineBooks ? (
                        <button onClick={() => request({ op: 'offlineBooks', id: d.id, enabled: false })}>Turn off Wikipedia</button>
                      ) : (
                        <button onClick={() => setReview({ id: d.id, area: 'offlineBooks' })}>Share Wikipedia</button>
                      ))}
                      {offersBuilder && (d.buildApps ? (
                        <button onClick={() =>
                          request({ op: 'buildApps', id: d.id, enabled: false })
                        }>Turn off Builder</button>
                      ) : (
                        <button onClick={() => setReview({ id: d.id, area: 'buildApps' })}>
                          Share Builder
                        </button>
                      ))}
                      {d.noteVersions ? (
                        <button onClick={() =>
                          request({ op: 'noteVersions', id: d.id, enabled: false })
                        }>Stop sharing note versions</button>
                      ) : (
                        <button onClick={() => setReview({ id: d.id, area: 'noteVersions' })}>
                          Share note versions
                        </button>
                      )}
                      {d.originals ? (
                        <button onClick={() =>
                          request({ op: 'originals', id: d.id, enabled: false })
                        }>Stop sharing originals</button>
                      ) : (
                        <button onClick={() => setReview({ id: d.id, area: 'originals' })}>
                          Share originals
                        </button>
                      )}{' '}
                      {d.previews ? (
                        <button
                          className="primary"
                          onClick={() =>
                            request({
                              op: 'previews',
                              id: d.id,
                              enabled: false,
                            })
                          }
                        >
                          Stop sharing previews
                        </button>
                      ) : (
                        <button
                          className="primary"
                          onClick={() =>
                            setReview({ id: d.id, area: 'previews' })
                          }
                        >
                          Share previews
                        </button>
                      )}{' '}
                      {d.calendar ? (
                        <button
                          className="primary"
                          onClick={() =>
                            request({
                              op: 'calendar',
                              id: d.id,
                              enabled: false,
                            })
                          }
                        >
                          Stop sharing Calendar
                        </button>
                      ) : (
                        <button
                          className="primary"
                          onClick={() =>
                            setReview({ id: d.id, area: 'calendar' })
                          }
                        >
                          Share Calendar
                        </button>
                      )}{' '}
                      {d.appliances ? (
                        <button
                          className="primary"
                          onClick={() =>
                            request({ op: 'appliances', id: d.id, ids: [] })
                          }
                        >
                          Stop sharing appliances
                        </button>
                      ) : (
                        <button
                          className="primary"
                          onClick={() =>
                            setReview({ id: d.id, area: 'appliances' })
                          }
                        >
                          Share appliances
                        </button>
                      )}{' '}
                      <button
                        onClick={() => request({ op: 'revoke', id: d.id })}
                      >
                        Revoke device
                      </button>
                    </>
                  )}
                </section>
              );
            })}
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
                  Allow new notes and folders, edits and tags, and changes to Favorites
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
const unreadableDrop =
  'Nothing imported. Check that all files and folders are readable, then drop them again.';
const hiddenDrop =
  'Nothing imported. Remove hidden items from the selection or review the folder in desktop import.';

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
    if (entry.name.startsWith('.')) throw Error(hiddenDrop);
    if (entry.isFile) {
      const file = await new Promise<File>((ok, fail) =>
        (entry as FileSystemFileEntry).file(ok, () =>
          fail(Error(unreadableDrop)),
        ),
      );
      append(file, prefix + file.name);
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const children = await new Promise<FileSystemEntry[]>((ok, fail) =>
          reader.readEntries(ok, () => fail(Error(unreadableDrop))),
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
    else throw Error(unreadableDrop);
  }
  return parts;
}
export async function upload(
  token: string,
  id: string,
  title: string,
  revision: string,
  parts: Part[],
  source: 'drop' | 'confirmedVisit' = 'drop',
) {
  if (parts.length > 500) throw Error('Use desktop import for more than 500 files.');
  const files = parts.map(({ path, file }) => ({ path, size: file.size }));
  const head = JSON.stringify({ id, revision, files }) + '\n';
  if (!files.length)
    throw Error('No files to import. Empty folders are skipped.');
  if (
    new Blob([head]).size > 65536 ||
    (source === 'confirmedVisit'
      ? files.length !== 1
      : files.reduce((s, f) => s + f.size, 0) > 4 * 1024 ** 3)
  )
    throw Error('Use desktop import to review large selections.');
  if (files.some(({ path }) => path.startsWith('.'))) throw Error(hiddenDrop);
  // A file and a folder cannot share the same relative path in staging.
  const names = new Set(files.map((file) => file.path));
  const conflict = files.some(({ path }) => {
    for (let i = 0; i < path.length; i++)
      if (path[i] === '/' && names.has(path.slice(0, i))) return true;
    return false;
  });
  if (names.size !== files.length || conflict)
    throw Error(
      'Nothing imported. Two items share a name in the same folder. Rename one or drop them separately.',
    );
  if (
    source === 'drop' &&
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
      ...(source === 'confirmedVisit' ? { 'X-Garden-Visit': 'single' } : {}),
    },
    body: new Blob([head, ...parts.map((p) => p.file)]),
  }).catch(() => {
    throw Error(
      'Home could not confirm the import. Check Files before importing these items again.',
    );
  });
  if (res.status === 401) throw Error(expiredMessage);
  if (res.status === 400)
    throw Error(
      'Check for unsupported or duplicate names, then try desktop import.',
    );
  if (res.status === 507)
    throw Error(
      'Home needs more storage. Free some space and check Files before retrying.',
    );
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
  const { data, recovery } = useHomeRead<TrashPage>(
    offset === undefined ? undefined : '/api/trash?start=' + offset,
    token,
    revision,
  );
  return (
    <>
      <button
        onClick={() => {
          page(0);
          dialog.current?.showModal();
        }}
      >
        <ToolIcon name="trash" label="Trash" />
      </button>
      <dialog
        ref={dialog}
        className="connections"
        aria-label="Trash"
        onClose={() => {
          page(undefined);
        }}
      >
        <div className="actions">
          <h2>Trash</h2>
          <button onClick={() => dialog.current?.close()}>Done</button>
        </div>
        {recovery ? (
          recovery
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
