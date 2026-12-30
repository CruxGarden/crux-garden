import { Companion } from './Companion';
import { DestinationPicker, LinkName, type Target } from './NoteLinks';
import { AtlasAppEditor } from './AtlasAppEditor';
import { createPortal } from 'react-dom';
import { PlasmaIcon, type PlasmaItem } from './PlasmaIcon';
import { AtlasCollection } from './AtlasCollection';
import { NoteVersions } from './NoteVersions';
import { AppPlayer } from './AppPlayer';
import type { AppPage } from '../../home-desktop/garden-view/BuilderFormat.js';
import { OriginalPreview } from './OriginalPreview';
import type { Projection } from './navigation';
import { Neighborhood } from './Neighborhood';
import { Fragment, useRef, useState } from 'react';
import { unavailableAddress, useHomeRead } from './useHomeRead';

type Node = PlasmaItem & {
  id: string;
  title: string;
  parentId?: string;
  version?: boolean;
  note?: boolean;
};
type Branch = {
  canBuildApps?: boolean;
  revision?: string;
  place?: {
    address: string;
    exact?: boolean;
    home: string;
    library: string;
    apps: string;
    shortcuts: string[];
    graft?: string;
    app?: { pages: AppPage[]; pinned: boolean };
  };
  nodes: Node[];
  edges: { src: string; dst: string; placement: boolean }[];
  window: { focus: string; ids: string[]; total: number; start: number };
  detail: {
    id: string;
    title: string;
    location?: string;
    ancestors?: { id: string; title: string }[];
    file?: string;
    size?: number | null;
    type?: string | null;
    mimeType?: string | null;
    created?: string;
    updated?: string;
    modified?: number | null;
    children: number;
    items?: { title: string }[];
    tags: string[];
    album?: string | null;
    captured?: number | null;
    tracks?: number | null;
  };
};

function ItemDates({
  detail,
  version,
}: {
  detail: Branch['detail'];
  version?: boolean;
}) {
  // Home stores its own dates as UTC strings. Media dates are milliseconds.
  const dates = [
    ['Captured', detail.captured],
    ['Modified', detail.modified],
    [
      'Updated',
      !version && detail.updated !== detail.created ? detail.updated : null,
    ],
    [version ? 'Saved' : 'Created', detail.created],
  ] as const;
  const shown = new Set<string>();
  return dates.map(([label, value]) => {
    if (value == null) return null;
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return null;
    const text = date.toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    if (shown.has(text)) return null;
    shown.add(text);
    return (
      <Fragment key={label}>
        <dt>{label}</dt>
        <dd>
          <time dateTime={date.toISOString()}>{text}</time>
        </dd>
      </Fragment>
    );
  });
}

function FolderContents({ detail }: { detail: Branch['detail'] }) {
  // The owner supplies a sample of titles without child IDs or file bodies.
  const items = detail.items?.slice(0, 5);
  if (!items?.length) return detail.children.toLocaleString();
  const more = detail.children - items.length;
  return (
    <details>
      <summary>
        {detail.children.toLocaleString()}{' '}
        {detail.children === 1 ? 'item' : 'items'}
      </summary>
      <ul>
        {items.map((item, index) => (
          <li key={index}>{item.title}</li>
        ))}
      </ul>
      {more > 0 && <small>{more.toLocaleString()} more</small>}
    </details>
  );
}

export function FolderTrail({
  folders,
  browse,
}: {
  folders: { id: string; title: string }[];
  browse: (id: string) => void;
}) {
  return (
    <span className="folder-trail">
      {folders.map((folder, index) => (
        <span key={folder.id}>
          {index > 0 && ' › '}
          <button type="button" onClick={() => browse(folder.id)}>
            {folder.title}
          </button>
        </span>
      ))}
    </span>
  );
}

function GroupPager({
  start,
  total,
  limit,
  page,
}: {
  start: number;
  total: number;
  limit: number;
  page: (index: number) => void;
}) {
  const [expanded, expand] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const last = Math.floor((total - 1) / 6) * 6;
  const range = `${start + 1}–${Math.min(start + 6, total)} of ${total}`;
  return (
    <div
      className="group-pager"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && expanded) {
          expand(false);
          trigger.current?.focus();
        }
      }}
    >
      <div className="actions">
        <button disabled={start === 0} onClick={() => page(start - 6)}>
          Previous
        </button>
        <button
          ref={trigger}
          aria-label="Jump to group"
          aria-description={range}
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <small>{range}</small> {expanded ? '⌃' : '⌄'}
        </button>
        <button disabled={start === last} onClick={() => page(start + 6)}>
          Next
        </button>
      </div>
      {expanded && (
        <div className="actions">
          {start > 0 && <button onClick={() => page(0)}>First group</button>}
          {start > limit && (
            <button onClick={() => page(start - limit)}>Back {limit}</button>
          )}
          {start + limit < last && (
            <button onClick={() => page(start + limit)}>Forward {limit}</button>
          )}
          {start < last && (
            <button onClick={() => page(last)}>Last group</button>
          )}
        </div>
      )}
    </div>
  );
}
function AtlasAddress({ path, token, revision, visit }: {
  path: string;
  token: string;
  revision: string;
  visit: (id: string, address: string) => void;
}) {
  const [message, report] = useState('');
  const [draft, change] = useState('');
  const query = draft.trim();
  // Only offer a local path for resolution. Home verifies placement and scope.
  const local = query.length <= 256 && /^\/garden\/[a-z0-9/?=&-]+$/.test(query);
  const { data, recovery } = useHomeRead<{ items: Target[] }>(
    local ? '/api/note-targets?' + new URLSearchParams({ query }) : undefined,
    token, revision,
  );
  const target = data?.items.find(item => item.path === query);
  async function copy() {
    try {
      // The owner provides a local Crux path. The browser URL can contain a session token.
      await navigator.clipboard.writeText(path);
      report('Address copied');
    } catch {
      report('Select the address above and copy it manually.');
    }
  }
  return (
    <>
      <code className="atlas-address">{path}</code>
      <button onClick={copy}>Copy address</button>
      {message && <span role="status">{message}</span>}
      <input
        aria-label="Open Atlas address" placeholder="Paste an Atlas address"
        autoComplete="off" autoCapitalize="none" spellCheck={false}
        value={draft} onChange={event => change(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && target && !event.nativeEvent.isComposing)
            visit(target.id, query);
        }}
      />
      {recovery}
      {target && (
        <button className="primary" onClick={() => visit(target.id, query)}>
          Open <LinkName item={target} />
        </button>
      )}
      {query && !local && <span role="status">Use a local address starting with /garden/.</span>}
      {data && !target && <span role="status">{unavailableAddress}</span>}
    </>
  );
}

type Props = {
  trail: HTMLElement | null;
  neighbors: HTMLElement | null;
  graph: Projection;
  project: (
    change: Partial<Projection>,
    follow?: boolean,
    front?: string,
  ) => void;
  back?: () => void;
  forward?: () => void;
  token: string;
  selected: string;
  browseMedia: (library: string, category: string) => void;
  tools: Record<string, { label: string; open: () => void }[]>;
  results?: {
    title: string;
    items: Node[];
    shelf?: { start: number; total: number; limit: number };
    page: (start: number, group: number) => void;
  };
  revision: string;
  open: (id: string) => void;
  showInFolder: (parent: string, address: string) => void;
  search: (tag: string) => void;
};

export function Atlas({
  trail,
  neighbors,
  graph,
  project,
  back,
  forward,
  token,
  selected,
  tools,
  browseMedia,
  revision,
  open,
  showInFolder,
  search,
  results,
}: Props) {
  const { spatial, group: requested } = graph;
  const [playing, play] = useState(false);
  const [refresh, refreshBranch] = useState(0);
  const [address, showAddress] = useState(false);
  const [finding, showFinder] = useState(false);
  function visitDestination(id: string, path: string) {
    showAddress(false);
    showFinder(false);
    play(false);
    project({ focus: id, address: path, graft: undefined, group: 0, front: undefined, view: 'Meta' }, true);
  }
  const focus = graph.focus ?? selected;
  const setSpatial = (spatial: boolean) => project({ spatial });
  // A filter is a temporary center. Clicking through follows the real
  // relationships and Back returns to this search without moving any files.
  const matches = !graph.focus ? results : undefined;
  const offset = matches?.shelf?.start ?? 0;
  const params = new URLSearchParams({ id: focus, start: String(requested) });
  params.set('place', '1');
  if (graph.address) params.set('address', graph.address);
  else if (graph.graft) params.set('graft', graph.graft);
  const { data: branch, recovery } = useHomeRead<Branch>(
    matches ? undefined : '/api/atlas?' + params,
    token,
    revision + "/" + refresh,
  );
  if (graph.address && (recovery || (branch && !branch.place?.exact))) {
    return <div className="atlas" role="region" aria-label="Atlas">
      {recovery || <p role="alert">{unavailableAddress}</p>}
      {back && <button onClick={back}>Back</button>}
      {forward && <button onClick={forward}>Forward</button>}
    </div>;
  }
  if (recovery) return recovery;
  const source: Branch | undefined = matches
    ? {
        nodes: [
          { id: 'search', title: matches.title, garden: true, role: 'search' },
          ...matches.items,
        ],
        edges: [],
        window: {
          focus: 'search',
          ids: matches.items.map((item) => item.id),
          start: offset,
          total: matches.shelf?.total ?? matches.items.length,
        },
        detail: {
          id: 'search',
          title: matches.title,
          children: matches.shelf?.total ?? matches.items.length,
          tags: [],
        },
      }
    : branch;
  if (!source) return <p role="status">Opening Atlas…</p>;
  const { nodes, edges, window: range, detail } = source;
  const item = nodes.find((n) => n.id === range.focus);
  if (!item || !detail || detail.id !== item.id)
    return <p>Selection unavailable.</p>;
  const place = source.place;
  // Dispatch only a built-in role resolved by Home. A note title or link
  // can select a location but never launches a tool on its own.
  const role = place && item.role;
  const actions = role && Object.hasOwn(tools, role) ? tools[role] ?? [] : [];
  const views: Projection['view'][] =
    item.garden && !matches
      ? ['Graph', 'Orbit', 'Browse', 'Meta']
      : ['Graph', 'Meta'];
  const view = views.includes(graph.view) ? graph.view : 'Meta';
  const meta = view === 'Meta';
  const collection = view === 'Browse' || view === 'Orbit';
  const parent = nodes.find((n) => n.id === item.parentId);
  const go = (id: string, saved = false) => {
    if (id === item.id) return;
    const graft = place?.shortcuts.includes(id) ? place.apps : undefined;
    const destination = nodes.find((n) => n.id === id);
    const versionVisit =
      saved || destination?.version || (item.version && id === item.parentId);
    const next =
      versionVisit || (collection && !destination?.garden)
        ? 'Meta'
        : collection
          ? view
          : 'Graph';
    project(
      { focus: id, graft, address: undefined, group: 0, front: undefined, view: next },
      true,
      collection && group.includes(id) ? id : undefined,
    );
  };
  const linked = edges
    .filter((e) => !e.placement && (e.src === item.id || e.dst === item.id))
    .map((e) => (e.src === item.id ? e.dst : e.src));
  const context = [...new Set([item.parentId, ...linked])].filter(
    (id): id is string => !!id && id !== item.id,
  );
  const extra = context.filter((id) => !range.ids.includes(id));
  // Another client may have removed the last page while we were away.
  const start = offset + requested < range.total ? offset + requested : offset;
  // Store the group within the Files page so browser Back can restore both.
  // Ordinary Atlas branches already accept an absolute connection offset.
  const page = (position: number) => {
    if (matches?.shelf) {
      const base = position - (position % matches.shelf.limit);
      if (base !== offset) {
        matches.page(base, position - base);
        return;
      }
    }
    project({ group: position - offset, front: undefined });
  };
  const group = range.ids.slice(
    Math.max(0, start - range.start),
    Math.max(0, start - range.start) + 6,
  );
  const near = [...new Set([...extra.slice(0, 2), ...group])].flatMap((id) =>
    nodes.filter((n) => n.id === id),
  );
  const location = detail.location;
  // The owner response drives both panes and the trail. Never leave the
  // previous folder's edit controls visible while exploring another Crux.
  const showVersions =
    meta && item.note && !item.version && detail.children > 0;
  const choices = near.filter(
    (n) =>
      n.id !== parent?.id &&
      !(showVersions && n.version && n.parentId === item.id),
  );
  const entries = group.flatMap((id) => nodes.filter((n) => n.id === id));
  const versions = entries.filter((n) => n.version && n.parentId === item.id);
  const front = entries.find((n) => n.id === graph.front) ?? entries[0];
  return (
    <div className="atlas" data-view={view} role="region" aria-label="Atlas">
      <div className="actions">
        {back && <button onClick={back}>Back</button>}
        {forward && <button onClick={forward}>Forward</button>}
        <div className="switch" role="group" aria-label="Atlas view">
          {views.map((v) => (
            <button
              key={v}
              aria-pressed={v === view}
              onClick={() => project({ view: v })}
            >
              {v}
            </button>
          ))}
        </div>
        <button type="button" aria-expanded={finding}
          onClick={() => { showAddress(false); showFinder(!finding); }}>
          {finding ? 'Cancel search' : 'Find in Atlas'}
        </button>
      </div>
      {finding && <DestinationPicker label="Find in Atlas" token={token} revision={revision}
        select={item => visitDestination(item.id, item.path)} />}
      {place && (
        <div className="actions" role="group" aria-label="Places">
          <button
            disabled={place.home === item.id}
            onClick={() => go(place.home)}
          >
            Home
          </button>
          <button
            disabled={place.library === item.id}
            onClick={() => go(place.library)}
          >
            Library
          </button>
          <button
            disabled={place.apps === item.id}
            onClick={() => go(place.apps)}
          >
            {place.graft ? 'Via Apps' : 'Apps'}
          </button>
          <button aria-expanded={address} onClick={() => { showFinder(false); showAddress(!address); }}>
            Address
          </button>
          {address && (
            <AtlasAddress key={place.address} path={place.address} token={token} revision={revision}
              visit={visitDestination} />
          )}
        </div>
      )}
      {!!place?.shortcuts.length && (
        <div className="actions" role="group" aria-label="Added to Apps">
          {nodes
            .filter((n) => place.shortcuts.includes(n.id))
            .map((n) => (
              <button key={n.id} onClick={() => go(n.id)}>
                {n.title}
              </button>
            ))}
        </div>
      )}
      {trail &&
        createPortal(
          <>
            {parent && (
              <button
                onClick={() => go(parent.id)}
                aria-label={'Up to ' + parent.title}
              >
                {parent.title}
              </button>
            )}
            <button aria-current="page" disabled>
              {item.title}
            </button>
          </>,
          trail,
        )}
      {neighbors &&
        createPortal(
          <>
            {parent && (
              <button className="row" onClick={() => go(parent.id)}>
                ↑ {parent.title}
              </button>
            )}
            {choices.map((n) => (
              <button
                key={n.id}
                className="row"
                aria-current={view === 'Orbit' && n.id === front?.id}
                onClick={() => go(n.id)}
              >
                <PlasmaIcon item={n} />
                {n.title}
                {n.version && <small>Version</small>}
              </button>
            ))}
          </>,
          neighbors,
        )}
      <div className="atlas-title">
        <h1>{item.title}</h1>
        {place && role && ['photos', 'music', 'films', 'books'].includes(role) && (
          <button className="primary" onClick={() => browseMedia(place.library, role)}>
            Browse in Library
          </button>
        )}
        {place && role === 'migrate' && (
          <button className="primary" onClick={() => open(place.library)}>Open Library to import</button>
        )}
        {actions.map(tool => (
          <button key={tool.label} className="primary" onClick={tool.open}>{tool.label}</button>
        ))}
        {item.version && parent && (
          <button onClick={() => go(parent.id)}>View current</button>
        )}
        {place?.app && (
          <button className="primary" onClick={() => play(!playing)}>
            {playing ? 'Close app' : 'Run app'}
          </button>
        )}
        {place && !item.role && !item.version && !item.garden && item.parentId && (
          <button onClick={() => showInFolder(item.parentId!, place.address)}>
            Show in folder
          </button>
        )}
        {(!item.role || item.role === 'library') && !item.version && (
          <button className="primary" onClick={() => open(item.id)}>
            Open in Files
          </button>
        )}
      </div>
      {role === 'migrate' && <p>Choose a folder in Library, then select Import files. For cloud accounts, open Migrate on your Home computer.</p>}
      {(role === 'gyro' || role === 'books') && !matches && (
        <Companion key={item.id} books={role === 'books'} token={token} visit={id => go(id,true)} />
      )}
      {role === 'games' && <p>Launch installed games on your Home computer.</p>}
      {branch?.canBuildApps && branch.revision && place && !matches && !playing &&
        (place.app || item.role === "builder" || item.id === place.apps || item.id === place.library) && (
          <AtlasAppEditor key={item.id} token={token} revision={branch.revision}
            app={place.app ? { id: item.id, title: item.title, pinned: place.app.pinned } : undefined}
            changed={(action, id) => {
              if (action === 'create') go(id, true);
              else if (action === 'removeFromApps' && place.graft) project({ graft: undefined, address: undefined });
              else refreshBranch(value => value + 1);
            }} />
      )}
      {meta && branch?.revision && (item.note || (item.version && parent)) && (
        <NoteVersions key={item.id + branch.revision}
          token={token} revision={branch.revision}
          note={item.version ? parent!.id : item.id}
          snapshot={item.version ? item.id : undefined}
          visit={(id) => go(id, true)} />
      )}
      {place?.app && playing && (
        <AppPlayer
          key={JSON.stringify(place.app.pages)}
          pages={place.app.pages}
        />
      )}
      {meta && !matches && detail.file === 'original' && (
        <OriginalPreview item={item} token={token} revision={revision} />
      )}
      {meta ? (
        <dl className="facts" key={'facts:' + item.id}>
          <dt>Kind</dt>
          <dd>
            {matches
              ? 'Search results'
              : item.version
                ? 'Saved version'
                : item.garden
                  ? 'Folder'
                  : place?.app
                    ? 'App'
                    : item.note
                      ? 'Note'
                      : detail.type || 'App'}
          </dd>
          {location && (
            <>
              <dt>Location</dt>
              <dd>
                {detail.ancestors?.length ? (
                  <FolderTrail folders={detail.ancestors} browse={go} />
                ) : (
                  location
                )}
              </dd>
            </>
          )}
          {item.garden && (
            <>
              <dt>Contents</dt>
              <dd>
                <FolderContents detail={detail} />
              </dd>
            </>
          )}
          {detail.mimeType && (
            <>
              <dt>Media type</dt>
              <dd>{detail.mimeType}</dd>
            </>
          )}
          {detail.size != null && (
            <>
              <dt>Size</dt>
              <dd>{detail.size.toLocaleString()} bytes</dd>
            </>
          )}
          {detail.album && (
            <>
              <dt>Album</dt>
              <dd>{detail.album}</dd>
            </>
          )}
          {!item.role && <ItemDates detail={detail} version={item.version} />}
          {detail.tracks != null && (
            <>
              <dt>Tracks</dt>
              <dd>{detail.tracks}</dd>
            </>
          )}
          {detail.tags.length > 0 && (
            <>
              <dt>Tags</dt>
              <dd>
                {detail.tags.map((tag) => (
                  <button key={tag} onClick={() => search('#' + tag)}>
                    #{tag}
                  </button>
                ))}
              </dd>
            </>
          )}
        </dl>
      ) : (
        <>
          {collection ? (
            <AtlasCollection
              entries={entries}
              graph={graph}
              project={project}
              go={go}
            />
          ) : (
            <Neighborhood
              key={JSON.stringify([item.id, start, matches?.title])}
              item={item}
              near={near}
              go={go}
              inspect={() => project({ view: 'Meta' })}
              spatial={spatial}
              setSpatial={setSpatial}
            />
          )}
          {range.total > 6 && (
            <GroupPager
              start={start}
              total={range.total}
              limit={matches?.shelf?.limit ?? 24}
              page={page}
            />
          )}
        </>
      )}
      {showVersions && (
        <>
          <div role="group" aria-label="Versions">
            <h2>Versions</h2>
            {versions.map((version) => (
              <button
                className="row"
                key={version.id}
                onClick={() => go(version.id)}
              >
                {version.title}
              </button>
            ))}
            {versions.length === 0 && (
              <button onClick={() => page(0)}>Show versions</button>
            )}
          </div>
          {versions.length > 0 && detail.children > 6 && (
            <GroupPager
              start={start}
              total={detail.children}
              limit={24}
              page={page}
            />
          )}
        </>
      )}
    </div>
  );
}

type Directory = {
  id: string;
  title: string;
  parent: string | null;
  items: Node[];
  start: number;
  total: number;
};
export function Destination({
  token,
  root,
  exclude,
  parent,
  choose,
}: {
  token: string;
  root: string;
  exclude: string;
  parent?: string;
  choose: (id: string) => void;
}) {
  const [at, set] = useState({ id: root, start: 0 });
  const params = new URLSearchParams({
    id: at.id,
    start: String(at.start),
    exclude,
  });
  const { data, recovery } = useHomeRead<{ directory: Directory }>(
    '/api/destinations?' + params,
    token,
  );
  if (recovery) return recovery;
  const dir = data?.directory;
  if (!dir) return <p>Finding folders…</p>;
  function navigate(id: string, start = 0) {
    choose('');
    set({ id, start });
  }
  return (
    <fieldset>
      <legend>Destination</legend>
      {dir.parent && (
        <button type="button" onClick={() => navigate(dir.parent!)}>
          Up
        </button>
      )}
      <label>
        <input
          required
          type="radio"
          name="to"
          disabled={dir.id === parent}
          onChange={() => choose(dir.id)}
        />
        {dir.title}
      </label>
      {dir.items.map((i) => (
        <button key={i.id} type="button" onClick={() => navigate(i.id)}>
          {i.title}
        </button>
      ))}
      {dir.start > 0 && (
        <button type="button" onClick={() => navigate(dir.id, dir.start - 24)}>
          Previous
        </button>
      )}
      {dir.start + dir.items.length < dir.total && (
        <button type="button" onClick={() => navigate(dir.id, dir.start + 24)}>
          Next
        </button>
      )}
    </fieldset>
  );
}
