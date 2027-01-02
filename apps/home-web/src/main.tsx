import { changeRoute } from './routeMotion';
import { QuickStart, type GuideStep } from './QuickStart';
import { useHomeLocations } from './homeLocations';
import { GyroDrawer, type Mode } from './GyroDrawer';
import { GyroButton, GyroControl, type Editor } from './GyroButton';
import { ProfileButton, useProfile, presets } from './HomeProfile';
import { Shared } from './Shared';
import { ToolIcon } from './ToolIcon';
import { NoteEditor, LinkName, type Link } from './NoteLinks';
import { GardenVisit, Visit, type VisitLauncher } from './GardenVisit';
import { PersonalVisit } from './AskAgents';
import { OriginalPreview } from './OriginalPreview';
import { useWeather } from './Weather';
import { Account } from './Account';
import { Household } from './Household';
import { expiredMessage } from './useHomeRead';
import { AppEditing, useHomeNavigation } from './navigation';
import { PlasmaIcon, PlasmaFinishes } from './PlasmaIcon';
import { Plasma, surfaceStyle, lightingAt } from './Plasma';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LightingPicker, skyHour, type Lighting } from './GardenLighting';
import { Atlas, Destination, FolderTrail } from './Atlas';
import './home.css';
import './toolbars.css';
import './routeMotion.css';
import { Connections, Trash, dropped, upload } from './Connections';

type Item = {
  id: string;
  parent: string | null;
  title: string;
  garden: boolean;
  symbol?: string;
  text?: string;
  displayText?: string;
  links?: Link[];
  tags?: string[];
  modifiable: boolean;
  star?: boolean;
  canCreate: boolean;
};
type Replay = { op: 'undo' | 'redo'; revision: string };
const changeNames = {
  create: 'creation',
  rename: 'rename',
  edit: 'note edit',
  syncTags: 'tag change',
  star: 'favorite change',
  move: 'move',
  trash: 'move to Trash',
  restore: 'restore',
};
type Garden = {
  history?: { ticket: string; undo?: Draft['op']; redo?: Draft['op'] };
  progress?: unknown;
  shelf?: {
    ids: string[];
    reveal?: string;
    revealed?: string;
    total: number;
    start: number;
    limit: number;
    notice?: string;
  };
  items: Item[];
  revision: string;
  focus: string;
};
type Draft = {
  op: 'create' | 'edit' | 'rename' | 'move' | 'trash' | 'restore' | 'syncTags' | 'star';
  favorite?: boolean;
  parent?: string;
  to?: string;
  id: string;
  title: string;
  garden: boolean;
  text: string;
  revision: string;
};
// Consume the fixed desktop destination before the first render. Only the
// normal credential survives a reload. No action or grant is encoded here.
const returnToGroups = !location.hash && history.state?.returnToGroups === true;
const accountLink = /^#account:([0-9a-f]{64})$/.exec(location.hash);
const devicesLink = /^#devices:([0-9a-f]{64})$/.exec(location.hash);
type VisitBridge = {postMessage: (event: 'ready'|'close'|'browser') => void};
const bridge = (window as Window & {webkit?: {messageHandlers?: {visitPane?:VisitBridge}}})
  .webkit?.messageHandlers?.visitPane;
// An embedded Visit never restores a browser owner or mounts the workspace.
const pane = !!bridge || location.hash.startsWith('#visit-pane:') || history.state?.visitPane === true;
const visitLink =
  /^#visit:(?:([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}):)?([0-9a-f]{64})$/.exec(
    pane ? location.hash.replace(/^#visit-pane:/,'#visit:') : location.hash,
  );
const key = pane ? '' :
  visitLink?.[2] ||
  accountLink?.[1] ||
  devicesLink?.[1] ||
  (location.hash.startsWith('#visit:') ? '' : location.hash.slice(1)) ||
  sessionStorage.getItem('home') ||
  '';
history.replaceState(
  pane ? {visitPane:true} : location.hash || returnToGroups ? null : history.state,
  '',
  '/',
);
if (key) sessionStorage.setItem('home', key);

const root = createRoot(document.getElementById('home')!);
let watching = false;
function watchProfile(owner=key) {
  if (watching) return;
  watching = true;
  // An editor suspends shelf updates. Independently recheck the private
  // loopback session even while writing or returning from the page cache.
  const lifetime = new AbortController();
  const { signal } = lifetime;
  let missed = false;
  let pending = false;
  const conceal = () => { document.documentElement.hidden = true; };
  async function check() {
    if (pending || signal.aborted) return;
    pending = true;
    try {
      const response = await fetch('/api/session', {
        method: 'HEAD',
        headers: { Authorization: 'Bearer ' + owner },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
      });
      if (response.status === 204) {
        missed = false;
        document.documentElement.hidden = document.hidden;
        return;
      }
    } catch {
      // Keep a draft through a brief interruption, concealed until verified.
      conceal();
      if (!missed) {
        missed = true;
        return;
      }
    } finally {
      pending = false;
    }
    lifetime.abort();
    window.clearInterval(timer);
    if (sessionStorage.getItem('home') === owner) sessionStorage.removeItem('home');
    history.replaceState(pane ? {visitPane:true} : null, '', '/');
    root.render(<main style={surfaceStyle(lightingAt(localHour()), 'Clear')}>
      <p role="alert">{expiredMessage}</p>
    </main>);
    document.documentElement.hidden = false;
  }
  const timer = window.setInterval(check, 1500);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) conceal();
    else void check();
  }, { signal });
  window.addEventListener('pagehide', conceal, { signal });
  window.addEventListener('pageshow', check, { signal });
}

async function files(
  draft?: Draft | Replay,
  revision?: string,
  params = '',
  ticket?: string,
  signal?: AbortSignal,
): Promise<Garden | null> {
  const response = await fetch('/api/shelf' + params, {
    signal,
    method: draft ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + key,
      ...(revision ? { 'If-None-Match': '"' + revision + '"' } : {}),
      ...(draft
        ? {
            'Content-Type': 'application/json',
            'X-Home-History': ticket ?? 'start',
          }
        : {}),
    },
    body: draft ? JSON.stringify(draft) : undefined,
  });
  if (response.headers.get('X-Home-Profile') === 'private') watchProfile();
  if (response.status === 304) return null;
  if (response.status === 404 && !draft)
    throw Error('That item is no longer available in this folder.');
  if (response.status === 409)
    throw Error(
      'Files changed or a migration is in progress. Copy your draft before reloading.',
    );
  if (response.status === 401 || (!draft && response.status === 403)) {
    if (sessionStorage.getItem('home') === key) sessionStorage.removeItem('home');
    throw Error(expiredMessage);
  }
  if (!response.ok)
    throw Error('Couldn’t complete that change. Check Files on the desktop.');
  return response.json();
}
const message = (e: unknown) =>
  e instanceof Error && !(e instanceof TypeError)
    ? e.message
    : 'Can’t reach Home. Check that the desktop app is running.';
function localHour() {
  const time = new Date();
  return time.getHours() + time.getMinutes() / 60 + time.getSeconds() / 3600;
}

function noteFilename(title: string) {
  // A shared title must never become a path, device name or other extension.
  const words = title
    .replace(/\.txt$/i, '')
    .replace(/[^\p{L}\p{M}\p{N}_-]+/gu, ' ');
  const stem = [...words.trim()].slice(0, 55).join('').trimEnd();
  return (
    (!stem || /^(con|prn|aux|nul|com[\d¹²³]|lpt[\d¹²³])$/i.test(stem)
      ? 'Note'
      : stem) + '.txt'
  );
}

function SaveNoteCopy({
  note,
  revision,
  expired,
}: {
  note: Item;
  revision: string;
  expired: () => void;
}) {
  const request = useRef<AbortController | null>(null);
  const [checking, check] = useState(false);
  const [error, fail] = useState('');
  // Keyed to the saved note and revision. Switching away, opening an
  // editor or receiving a newer snapshot cancels the outstanding read.
  useLayoutEffect(() => () => request.current?.abort(), []);

  async function download() {
    if (request.current || typeof note.text !== 'string') return;
    const controller = new AbortController();
    request.current = controller;
    check(true);
    fail('');
    try {
      // Request Files explicitly. The compact default shelf can focus a parent.
      const params = new URLSearchParams({
        view: 'files',
        id: note.id,
        start: '0',
        query: '',
      });
      const fresh = await files(
        undefined,
        undefined,
        '?' + params,
        undefined,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const matches = fresh?.items?.filter((i) => i.id === note.id);
      const item = matches?.length === 1 ? matches[0] : undefined;
      if (
        !fresh ||
        fresh.progress ||
        fresh.revision !== revision ||
        fresh.focus !== note.id ||
        !item ||
        item.garden ||
        item.title !== note.title ||
        item.text !== note.text
      ) {
        fail('Couldn’t verify this note. Refresh Files and try again.');
        return;
      }
      const link = document.createElement('a');
      link.download = noteFilename(item.title);
      link.href = URL.createObjectURL(
        new Blob([item.text], { type: 'text/plain;charset=utf-8' }),
      );
      try {
        link.click();
      } finally {
        // Give the browser time to start consuming the temporary URL.
        window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
    } catch (e) {
      if (controller.signal.aborted) return;
      if (message(e) === expiredMessage) expired();
      else
        fail(
          'Couldn’t save this copy. Check your connection to Home and try again.',
        );
    } finally {
      request.current = null;
      if (!controller.signal.aborted) check(false);
    }
  }

  return (
    <>
      <button type="button" disabled={checking} onClick={download}>
        <ToolIcon name="download" label={checking ? 'Checking note…' : 'Save a copy'} />
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function App() {
  const [gyro, talk] = useState<Mode>();
  const [scope, setScope] = useState<{ id: string; title: string; panel?: HTMLDialogElement }>();
  function globalChat(mode?: Mode) {
    setScope(undefined);
    talk(mode);
  }
  const [editor, setEditor] = useState<Editor>();
  const [shared, showShared] = useState(false);
  const [atlasItem, setAtlasItem] = useState<{id:string;title:string}>();
  function scopedChat(id:string,title:string,panel?:HTMLDialogElement) {
    if (scope?.id === id && scope.panel === panel) return globalChat();
    setScope({id,title,panel});
    talk('choose');
  }
  const launchVisit = useRef<VisitLauncher | null>(null);
  const [visitHost, setVisitHost] = useState<HTMLDivElement | null>(null);
  const [visiting, setVisiting] = useState(false);
  const launchHousehold = useRef<((area: 'agenda' | 'lights', ask?: boolean) => void) | null>(null);
  const lightingControl = useRef<HTMLDivElement>(null);
  const [visitDevices, setVisitDevices] = useState(!!devicesLink);
  const [over, drag] = useState(false);
  const [dropStatus, noteDrop] = useState('');
  const [uploading, setUploading] = useState(false);
  const pickerInput = useRef<HTMLInputElement>(null);
  const [reload, bump] = useState(0);
  const profileButton = useRef<HTMLButtonElement>(null);
  const [guiding, setGuiding] = useState(false);
  // Keep the saved item only for this live session. The profile persists
  // the step name alone. After unlocking, explicitly choose a note again.
  const [guideNote, rememberNote] = useState<string>();
  const [localMode, setMode] = useState<Lighting>('Local time');
  const preferences = useProfile(key,watching);
  const locations = useHomeLocations(key, watching);
  const {profile} = preferences;
  useEffect(() => {
    setGuiding(false);
    rememberNote(undefined);
  }, [profile?.id]);
  const mode = watching ? preferences.light ?? 'Local time' : localMode;
  const ready = !watching || !!profile;
  const sharedAllowed = ready && profile?.shared !== false;
  const aiAllowed = ready && profile?.ai !== false;
  const [trail, setTrail] = useState<HTMLElement | null>(null);
  const [neighbors, setNeighbors] = useState<HTMLDivElement | null>(null);
  const [snapshot, setGarden] = useState<Garden>();
  const [loadedFilter, setLoadedFilter] = useState('');
  const shownRow = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<Draft>();
  function edit(next?: Draft) {
    if (!!next === !!draft || saving) setDraft(next);
    else changeRoute(() => setDraft(next));
  }
  const [appEditing, setAppEditing] = useState(false);
  const [saving, save] = useState(false);
  const editing = !!draft;
  const holdingDraft = editing || appEditing;
  const {
    selected,
    atlas,
    start,
    query,
    select,
    search,
    browseMedia,
    setAtlas,
    followLink,
    reveal,
    showInFolder,
    page,
    graph,
    project,
    back,
    forward,
  } = useHomeNavigation(holdingDraft || saving);
  // Keep ongoing calls and other Home tools mounted while a folder resolves.
  // Only the matching owner response may supply file rows or a save destination.
  const [failedReveal, setFailedReveal] = useState<string>();
  const garden = snapshot?.shelf?.reveal === reveal && !(reveal && failedReveal === reveal)
    ? snapshot : undefined;
  const indicated = garden?.shelf?.revealed;
  useLayoutEffect(() => {
    if (!indicated) return;
    shownRow.current?.focus({ preventScroll: true });
    shownRow.current?.scrollIntoView({ block: 'center' });
  }, [indicated]);
  const [restore, setRestore] = useState<Draft>();
  const exploring = atlas && !editing && !!graph.focus;
  const [error, report] = useState('');
  const expired = error === expiredMessage;

  const { weather, picker } = useWeather(watching ? {
    weather: preferences.weather, busy: preferences.busy || !ready,
    save: name => void preferences.update({mood:{weather:name.toLowerCase()}}),
  } : undefined);
  const [hour, tick] = useState(localHour);
  const light = useMemo(() => lightingAt(skyHour(mode, hour)), [mode, hour]);
  useEffect(() => {
    if (mode !== 'Local time') return;
    const refresh = () => tick(localHour());
    const timer = setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [mode]);
  useEffect(() => {
    if (holdingDraft) {
      const guard = (event: BeforeUnloadEvent) => event.preventDefault();
      window.addEventListener('beforeunload', guard);
      return () => window.removeEventListener('beforeunload', guard);
    }
    if (saving || expired) return;
    let previous = '',
      retry: number | undefined;
    const params =
      '?' +
      new URLSearchParams({
        id: selected,
        ...(reveal && { view: 'files', reveal }),
        start: String(start),
        query,
      }).toString();
    let active = true,
      pending = false;
    async function refresh() {
      if (!active || pending || document.hidden) return;
      pending = true;
      try {
        const next = await files(undefined, previous || undefined, params);
        if (!active) return;
        if (next?.progress) {
          retry = window.setTimeout(refresh, 60);
          return;
        }
        if (reveal && next && (next.focus !== selected || next.shelf?.reveal !== reveal ||
            !next.shelf.revealed || !next.shelf.ids.includes(next.shelf.revealed)))
          throw Error('That item is no longer available in this folder.');
        setFailedReveal(undefined);
        report('');
        if (next) {
          previous = next.revision;
          setLoadedFilter(query);
          // Reads never issue a history ticket. Preserve it only for this
          // tab while paging through the very same Files revision.
          setGarden((old) =>
            old?.revision === next.revision
              ? { ...next, history: old.history }
              : next,
          );
        }
      } catch (e) {
        if (!active) return;
        if (reveal) {
          previous = '';
          setFailedReveal(reveal);
        }
        if (message(e) === expiredMessage) {
          setGarden(undefined);
          setRestore(undefined);
          active = false;
        }
        report(message(e));
      } finally {
        pending = false;
      }
    }
    const delay = window.setTimeout(refresh, query ? 145 : 0);
    const interval = setInterval(refresh, 2000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      active = false;
      window.clearTimeout(delay);
      window.clearTimeout(retry);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [holdingDraft, saving, selected, query, start, reload, expired, reveal]);
  const items = garden?.items ?? [];
  const current = items.find((i) => i.id === selected) ?? items[0];
  const folder = current?.garden
    ? current
    : items.find((i) => i.id === current?.parent);
  const item = atlas ? atlasItem : current && (!selected || current.id === selected) ? current : undefined;
  const contextTitle = editor ? editor.title : draft ? draft.title.trim() : item?.title;
  const contextId = editor ? editor.id : draft ? (draft.op === 'create' ? undefined : draft.id) : item?.id;
  const place = editor?.place ?? contextTitle;
  const atItem = contextId && place ? () => scopedChat(contextId,place,editor?.dialog) : undefined;
  // The active thread never moves to a different destination. Closing or
  // losing its panel closes its scoped view while retaining separate drafts.
  useLayoutEffect(() => {
    if (scope && (scope.panel !== editor?.dialog || (editor && editor.id !== scope.id)))
      globalChat();
  }, [scope, editor]);
  const openHere = !visiting && !!gyro && (!scope || !!editor && scope.panel === editor.dialog);
  function toggleConversations() {
    if (visiting) return visitHost?.querySelector('button')?.focus();
    if (openHere) return globalChat();
    if (editor?.area && atItem) return atItem();
    globalChat('choose');
  }
  const byId = new Map(items.map((i) => [i.id, i]));
  function ancestry(item: Item) {
    const parts = [];
    for (
      let cursor: Item | undefined = item;
      cursor;
      cursor = cursor.parent ? byId.get(cursor.parent) : undefined
    )
      parts.unshift(cursor);
    return parts;
  }
  const term = query.trim().toLowerCase();
  const favorites = /^is:favorite(?: |$)/i.test(query);
  const mediaTitle = favorites ? 'Favorites' : ['Photos', 'Music', 'Films', 'Books'].find(
    title => 'media:' + title.toLowerCase() === query.split(' ', 1)[0],
  );
  const mediaPrefix = favorites ? 'is:favorite ' : mediaTitle ? 'media:' + mediaTitle.toLowerCase() + ' ' : '';
  // A bounded page only represents the query Home used to select it. Never
  // attach its previous rows to the new tag while waiting for the owner.
  const filtering = (!!garden?.shelf || favorites) && loadedFilter !== query;
  const shelf = filtering ? undefined : garden?.shelf;
  const children = filtering ? [] : shelf
    ? shelf.ids.flatMap((id) => byId.get(id) ?? [])
    : items.filter((i) =>
        term
          ? i.parent &&
            (term.startsWith('#')
              ? term === '#'
                ? !!i.tags?.length
                : i.tags?.includes(term.slice(1))
              : i.title.toLowerCase().includes(term) ||
                i.text?.toLowerCase().includes(term))
          : i.parent === folder?.id,
      );
  const destinations =
    draft?.op === 'move'
      ? items.filter(
          (i) =>
            i.canCreate &&
            i.id !== draft.parent &&
            !ancestry(i).some((a) => a.id === draft.id),
        )
      : [];
  function manage(op: 'move' | 'rename' | 'trash' | 'syncTags') {
    if (!garden || !current?.modifiable || !current.parent) return;
    edit({
      op,
      id: current.id,
      parent: current.parent,
      title: current.title,
      garden: current.garden,
      text: op === 'syncTags' ? (current.tags ?? []).join(', ') : '',
      revision: garden.revision,
    });
  }
  const path: Item[] = [];
  for (let item = folder; item; item = items.find((i) => i.id === item?.parent))
    path.unshift(item);
  function create(gardenType: boolean) {
    if (!folder || !garden) return;
    edit({
      op: 'create',
      id: folder.id,
      revision: garden.revision,
      title: '',
      text: '',
      garden: gardenType,
    });
  }
  async function submit(command: Draft | Replay | undefined = draft) {
    if (!command || saving) return;
    save(true);
    try {
      const next = await files(command, undefined, '', garden?.history?.ticket);
      if (next) {
        setGarden(next);
        setLoadedFilter('');
        setRestore(
          command.op === 'trash'
            ? { ...command, op: 'restore', revision: next.revision }
            : undefined,
        );
        select(next.focus, false);
        if (guiding && profile?.webGuide === 'note' && command.op === 'create' && !command.garden) {
          rememberNote(next.focus);
          void preferences.update({webGuide:'find'});
        }
        report('');
        edit(undefined);
      }
    } catch (e) {
      if (command.op === 'undo' || command.op === 'redo') {
        // A lost reply can mean the owner already applied the change.
        // Refresh once and require another explicit edit before replay.
        setGarden((old) => old && { ...old, history: undefined });
        noteDrop(
          'Couldn’t confirm that change. Check Files before continuing.',
        );
      } else report(message(e));
    } finally {
      save(false);
    }
  }
  const guideHome = locations.home;
  const library = items[0];
  const inLibrary = !atlas && !term && !!library && current?.id === library.id;
  const guideAvailable = !!(profile && guideHome && library && !visiting && !gyro && !appEditing && !uploading);
  function chooseLighting() {
    const select = lightingControl.current?.querySelector('select');
    select?.focus();
    try { select?.showPicker?.(); } catch { /* Keyboard controls retain focus. */ }
  }
  async function advanceGuide(webGuide: GuideStep) {
    if (!guideHome || saving || holdingDraft) return;
    if (webGuide === 'done') followLink(guideHome);
    if (await preferences.update({webGuide})) {
      if (webGuide === 'done') rememberNote(undefined);
      setGuiding(webGuide !== 'done');
    }
  }
  function startGuide(replay: boolean) {
    if (replay) rememberNote(undefined);
    if (replay || !profile?.webGuide) void advanceGuide('welcome');
    else setGuiding(true);
  }
  const history = !atlas && !draft ? garden?.history : undefined;
  // Bind the shortcut in the same commit as its button. A fast Redo
  // immediately after Undo must see the new revision before the next paint.
  useLayoutEffect(() => {
    if (!history || !garden || saving || uploading) return;
    const revision = garden.revision;
    function shortcut(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        e.repeat ||
        e.altKey ||
        !(e.ctrlKey || e.metaKey)
      )
        return;
      const target = e.target;
      if (
        !(target instanceof HTMLElement) ||
        target.isContentEditable ||
        (target !== document.body && !target.closest('.panes')) ||
        target.closest('input,textarea,select,[role=textbox],dialog') ||
        document.querySelector('dialog[open]')
      )
        return;
      const key = e.key.toLowerCase();
      const op =
        key === 'z'
          ? e.shiftKey
            ? 'redo'
            : 'undo'
          : key === 'y' && e.ctrlKey && !e.shiftKey
            ? 'redo'
            : undefined;
      if (!op || !history?.[op]) return;
      e.preventDefault();
      void submit({ op, revision });
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });
  async function importFiles(prepare: () => ReturnType<typeof dropped>) {
    if (
      !folder?.canCreate ||
      !garden ||
      editing ||
      saving ||
      uploading ||
      atlas
    )
      return;
    setUploading(true);
    noteDrop('Preparing files…');
    try {
      const parts = await prepare();
      noteDrop('Importing into ' + folder.title + '…');
      if (
        await upload(key, folder.id, folder.title, garden.revision, parts)
      ) {
        noteDrop(
          'Imported ' +
            parts.length +
            (parts.length === 1 ? ' file' : ' files') +
            ' into ' +
            folder.title,
        );
        bump((n) => n + 1);
      } else noteDrop('');
    } catch (e) {
      noteDrop(message(e));
    } finally {
      setUploading(false);
    }
  }
  return (
    <GyroControl value={{
      locations,
      open: openHere,
      label: watching ? 'Conversations' : 'Gyro',
      toggle: toggleConversations,
      setEditor,
    }}>
    <main
      data-light={light.nearest}
      data-weather={weather}
      style={surfaceStyle(light, weather)}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          e.dataTransfer.dropEffect =
            folder?.canCreate && !editing && !saving && !uploading && !atlas
              ? 'copy'
              : 'none';
          drag(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null))
          drag(false);
      }}
      onDrop={async (e) => {
        e.preventDefault();
        drag(false);
        await importFiles(() => dropped(e.dataTransfer));
      }}
    >
      <PlasmaFinishes />
      <Plasma light={light.scene} weather={weather} still={profile?.mood?.still} soft={profile?.mood?.soft}
        slowGyro={profile?.mood?.slowGyro} pearl={profile?.mood?.pearl} />
      {over && (
        <div className="drop-hint">
          {folder?.canCreate && !editing && !atlas && !uploading
            ? 'Import into ' + folder.title
            : 'Open a writable folder in Files to import'}
        </div>
      )}
      {snapshot && ready && <>
        <GyroDrawer profile={profile} key={key} token={key} mode={visiting?'visit':gyro}
          choose={mode => visiting ? launchVisit.current?.('close') : mode ? talk(mode) : globalChat()}
          visitSlot={setVisitHost}
          atItem={atItem}
          all={() => globalChat('choose')}
          scope={scope} title={scope ? undefined : contextTitle} editor={editor?.dialog}
          visit={editor || holdingDraft || saving ? undefined : id => followLink(id)}
          connected={editor?.area === 'visits' ? undefined : contact => launchVisit.current?.('panel',contact)} />
        {sharedAllowed && shared && <Shared token={key} close={() => showShared(false)} />}
      </>}
      <div className="workspace-bar">
        {folder && current && garden && (
          <nav aria-label="Location" ref={setTrail}>
            <button
              disabled={editing || saving}
              aria-pressed={atlas}
              onClick={() => setAtlas(!atlas)}
            >
              <ToolIcon name="atlas" label="Atlas" />
            </button>
            {!exploring &&
              path.map((i) => (
                <button
                  key={i.id}
                  disabled={editing || saving}
                  onClick={() => select(i.id)}
                >
                  {i.title}
                </button>
              ))}
          </nav>
        )}
        <header>
          {snapshot && watching && <ProfileButton key={profile?.id} sky={light} condition={weather} paused={visiting || !!gyro} token={key} {...preferences} trigger={profileButton}
            guide={guideAvailable && !holdingDraft && !saving ? startGuide : undefined} />}
          <div ref={lightingControl} className="atmosphere">
            <div className="scene-picker">
              <ToolIcon name="lighting" label={mode} />
              <LightingPicker
                mode={mode} disabled={!ready || preferences.busy}
                onChange={(next) => {
                  // Commit the clock and mode together so Plasma never starts
                  // a transition to the hour when the last preset was chosen.
                  if (next === 'Local time') tick(localHour());
                  if (watching) void preferences.update({mood:{light:presets[next]}});
                  else setMode(next);
                }}
              />
            </div>
            <div className="scene-picker">
              <ToolIcon name="weather" label={weather} />
              {picker}
            </div>
          </div>
          {snapshot && ready && (
            <PersonalVisit.Provider value={watching && aiAllowed}>
            <GardenVisit
              profile={profile} launcher={launchVisit} host={visitHost} dock={setVisiting}
              token={key}
              initial={!!visitLink || returnToGroups}
              inviteId={visitLink?.[1]}
              groups={returnToGroups}
              destination={
                garden && folder?.canCreate && !editing && !saving && !uploading && !atlas
                  ? {
                      id: folder.id,
                      path: path.map((entry) => entry.title).join(' › '),
                      revision: garden.revision,
                      async prepare() {
                        // Polling pauses when hidden. Check the exact breadcrumb
                        // again before offering to save a received file.
                        const params = new URLSearchParams({
                          id: folder.id,
                          start: '0',
                          query: '',
                        });
                        const next = await files(
                          undefined,
                          garden.revision,
                          '?' + params,
                        );
                        if (!next) return garden.revision;
                        const fresh = new Map(
                          next.items?.map((item) => [item.id, item]),
                        );
                        if (
                          next.progress ||
                          !fresh.get(folder.id)?.canCreate ||
                          !path.every((entry) => {
                            const item = fresh.get(entry.id);
                            return (
                              item?.garden &&
                              item.parent === entry.parent &&
                              item.title === entry.title
                            );
                          })
                        ) {
                          bump((n) => n + 1);
                          throw Error('Folder changed');
                        }
                        return next.revision;
                      },
                      async save(file, revision) {
                        setUploading(true);
                        try {
                          await upload(
                            key,
                            folder.id,
                            folder.title,
                            revision,
                            [{ file, path: file.name }],
                            'confirmedVisit',
                          );
                          bump((n) => n + 1);
                        } finally {
                          setUploading(false);
                        }
                      },
                    }
                  : undefined
              }
            />
            </PersonalVisit.Provider>
          )}
          {snapshot && ready && <GyroButton />}
          {snapshot && ready && <Account cloud={!profile || profile.role === 'admin'} token={key} visit={!!accountLink} />}
          {snapshot && <Household token={key} launcher={launchHousehold} />}
          {snapshot && (
            <Connections
              token={key}
              visit={visitDevices}
              visited={() => setVisitDevices(false)}
            />
          )}
        </header>
      </div>
      {guideAvailable && guideHome && profile && library && (guiding ||
        (!visitLink && !accountLink && !devicesLink && !returnToGroups && !atlas && !editing)) && (
        <QuickStart profile={profile} busy={saving || preferences.busy} active={guiding}
          writing={holdingDraft} advance={advanceGuide} pause={() => {
            setGuiding(false);
            if (!profile.webGuide) void preferences.update({webGuide:'welcome'});
          }}
          devices={profile.role === 'admin' && locations.devices ? () => setVisitDevices(true) : undefined}
          personalize={() => profileButton.current?.click()} lighting={chooseLighting}
          library={inLibrary ? undefined : () => select(library.id, false)} readOnly={!library.canCreate}
          read={id => { select(id, false); void advanceGuide('talk'); }}
          create={inLibrary && library.canCreate ? () => create(false) : undefined}
          home={() => followLink(guideHome)} atHome={atlas && atlasItem?.id === guideHome}
          note={guideNote} remember={rememberNote}
          selectedNote={!atlas && current?.id === selected && !current.garden && current.text !== undefined ? selected : undefined}
          visit={followLink} atlasId={atlas ? atlasItem?.id : undefined} talk={atItem}
        />
      )}
      {preferences.error && <p className="notice" role="alert">{preferences.error}</p>}
      {dropStatus && (
        <p className="notice" role="status">
          {dropStatus}{' '}
          {!uploading && <button onClick={() => noteDrop('')}>Dismiss</button>}
        </p>
      )}
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {!garden && error && reveal && back && !expired && <button onClick={back}><ToolIcon name="back" label="Back" /></button>}
      {!garden && !error && <p role="status" data-route-pending="true">Opening Files…</p>}
      {folder && current && garden && (
        <>
          {!draft &&
            !saving &&
            restore &&
            restore.revision === garden.revision && (
              <div role="status" className="notice">
                Moved {restore.title} to Trash.{' '}
                <button onClick={() => edit(restore)}>Restore</button>
              </div>
            )}
          <div className="panes" data-route-surface=""
            data-route-pending={!!selected && !error && (garden.focus !== selected || loadedFilter !== query)}
            inert={saving && !editing}>
            <section aria-label="Files" hidden={!!draft}>
              <div className="actions file-tools">
                {!exploring && (
                  <>
                    {!atlas && back && <button onClick={back}><ToolIcon name="back" label="Back" /></button>}
                    {!atlas && forward && (
                      <button onClick={forward}><ToolIcon name="forward" label="Forward" /></button>
                    )}
                    <button className="primary" onClick={() => create(false)}>
                      <ToolIcon name="note" label="New note" />
                    </button>
                    <button onClick={() => create(true)}><ToolIcon name="folder" label="New folder" /></button>
                    {!atlas && !term && folder?.canCreate && (
                      <>
                        <input
                          hidden
                          key={folder.id + ':' + garden.revision}
                          ref={pickerInput}
                          type="file"
                          multiple
                          onChange={e => {
                            const files = Array.from(e.currentTarget.files ?? []);
                            e.currentTarget.value = '';
                            if (files.length)
                              void importFiles(async () => files.map(file => ({ file, path: file.name })));
                          }}
                        />
                        <button disabled={saving || uploading} onClick={() => pickerInput.current?.click()}>
                          <ToolIcon name="upload" label="Import files" />
                        </button>
                      </>
                    )}
                    {sharedAllowed && !atlas && folder.id === items[0]?.id &&
                      <button onClick={() => showShared(true)}>Shared</button>}
                    <Trash
                      token={key}
                      revision={garden.revision}
                      restore={(row, revision) =>
                        edit({
                          ...row,
                          op: 'restore',
                          text: '',
                          garden: false,
                          revision,
                        })
                      }
                    />
                    {(['undo', 'redo'] as const).map((op) => {
                      const action = history?.[op];
                      return action ? (
                        <button
                          key={op}
                          disabled={saving || uploading}
                          onClick={() =>
                            void submit({ op, revision: garden.revision })
                          }
                        >
                          <ToolIcon name={op} label={(op === 'undo' ? 'Undo ' : 'Redo ') + changeNames[action]} />
                        </button>
                      ) : null;
                    })}
                  </>
                )}
                {mediaTitle ? (
                  <>
                    <strong>{mediaTitle}</strong>
                    <button onClick={() => search('')}><ToolIcon name="close" label="Clear filter" /></button>
                  </>
                ) : (
                  <button onClick={() => search('is:favorite', true)}><ToolIcon name="favorites" label="Favorites" /></button>
                )}
              </div>
              <input
                type="search"
                aria-label={mediaTitle ? 'Search ' + mediaTitle : 'Search Files'}
                placeholder={mediaTitle ? 'Search ' + mediaTitle : 'Search Files'}
                value={query.slice(mediaPrefix.length)}
                maxLength={256 - mediaPrefix.length}
                onChange={e => search(mediaPrefix + e.target.value)}
              />
              {exploring ? (
                <div ref={setNeighbors} />
              ) : (
                <>
                  {shelf?.notice && <p>{shelf.notice}</p>}
                  {shelf && shelf.total > shelf.limit && (
                    <div className="actions">
                      <button
                        disabled={!shelf.start}
                        onClick={() => page(shelf.start - shelf.limit)}
                      >
                        Previous
                      </button>
                      <small>
                        {shelf.start + 1}–{shelf.start + shelf.ids.length} of{' '}
                        {shelf.total}
                      </small>
                      <button
                        disabled={shelf.start + shelf.limit >= shelf.total}
                        onClick={() => page(shelf.start + shelf.limit)}
                      >
                        Next
                      </button>
                    </div>
                  )}
                  {filtering && !error && <p role="status">Finding matches…</p>}
                  {!filtering && children.length === 0 && (
                    <p className="empty-folder">{term ? 'No results' : 'Empty folder'}</p>
                  )}
                  {children.map((i) => {
                    const folders = term ? ancestry(i).slice(0, -1) : [];
                    const title = (
                      <button
                        key={i.id}
                        className={term ? 'match-title' : 'row'}
                        aria-label={
                          term
                            ? [i.title, ...folders.map((a) => a.title)].join(
                                ' › ',
                              )
                            : undefined
                        }
                        ref={indicated === i.id ? shownRow : undefined}
                        aria-current={(indicated ?? current.id) === i.id}
                        onClick={() => select(i.id)}
                      >
                        <PlasmaIcon item={i} />
                        <span>{i.title}</span>
                      </button>
                    );
                    return term ? (
                      <div className="row match" key={i.id}>
                        {title}
                        <FolderTrail
                          folders={folders}
                          browse={(id) => select(id)}
                        />
                      </div>
                    ) : (
                      title
                    );
                  })}
                </>
              )}
            </section>
            <article>
              {atlas && !draft ? (
                <AppEditing value={setAppEditing}>
                <Atlas
                  contextItem={setAtlasItem}
                  conversationScope={scope?.id}
                  conversations={scopedChat}
                  shared={sharedAllowed ? () => showShared(true) : undefined}
                  key={JSON.stringify([
                    current.id,
                    term,
                    start,
                    graph.focus,
                    graph.address,
                    graph.group,
                  ])}
                  results={
                    term
                      ? { title: mediaTitle ?? term, items: children, shelf, page }
                      : undefined
                  }
                  token={key!}
                  revision={garden.revision}
                  selected={current.id}
                  library={items[0]!.id}
                  browseMedia={browseMedia}
                  tools={{
                    gyro: aiAllowed ? [
                      { label: 'Talk to Gyro', open: () => globalChat('agent') },
                      { label: 'Ask about a timer', open: () => launchHousehold.current?.('agenda', true) },
                      { label: 'Ask about Smart Home', open: () => launchHousehold.current?.('lights', true) },
                    ] : [],
                    calendar: [{ label: 'Open Calendar', open: () => launchHousehold.current?.('agenda') }],
                    smartHome: [{ label: 'Open Smart Home', open: () => launchHousehold.current?.('lights') }],
                    visit: [{ label: 'Visit family', open: () => launchVisit.current?.() }],
                    settings: [
                      { label: 'Manage devices', open: () => setVisitDevices(true) },
                      ...(guideAvailable ? [{ label: 'Profile settings', open: () => profileButton.current?.click() }] : []),
                    ],
                    mood: [{ label: 'Choose lighting', open: chooseLighting }],
                  }}
                  trail={exploring ? trail : null}
                  neighbors={exploring ? neighbors : null}
                  graph={graph}
                  project={project}
                  back={back}
                  forward={forward}
                  showInFolder={showInFolder}
                  open={(id) => select(id, false)}
                  search={(tag) => search(tag, true)}
                />
                </AppEditing>
              ) : (
                <>
                  {!draft && current.modifiable && (
                    <div className="actions item-tools">
                      <button onClick={() => manage('rename')}><ToolIcon name="rename" label="Rename" /></button>
                      <button onClick={() => manage('syncTags')}><ToolIcon name="tags" label="Tags" /></button>
                      <button
                        aria-pressed={!!current.star}
                        onClick={() => void submit({
                          op: 'star', favorite: !current.star, parent: current.parent ?? undefined,
                          id: current.id, title: current.title, garden: current.garden,
                          text: '', revision: garden.revision,
                        })}
                      >
                        <ToolIcon name="favorites" label={current.star ? 'Unfavorite' : 'Favorite'} />
                      </button>
                      <button onClick={() => manage('move')}><ToolIcon name="move" label="Move" /></button>
                      <button onClick={() => manage('trash')}>
                        <ToolIcon name="trash" label="Move to Trash" />
                      </button>
                    </div>
                  )}
                  {draft ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void submit();
                      }}
                    >
                      <h1>
                        {draft.op !== 'create'
                          ? draft.title
                          : draft.garden
                            ? 'New folder'
                            : 'New note'}
                      </h1>
                      <div inert={saving}>
                      {draft.op === 'move' && shelf && items[0] && (
                        <Destination
                          token={key!}
                          root={items[0].id}
                          exclude={draft.id}
                          parent={draft.parent}
                          choose={(to) => edit({ ...draft, to })}
                        />
                      )}
                      {draft.op === 'move' && !shelf && (
                        <label>
                          Destination
                          <select
                            required
                            value={draft.to || ''}
                            onChange={(e) =>
                              edit({ ...draft, to: e.target.value })
                            }
                          >
                            <option value="">
                              {destinations.length
                                ? 'Choose a folder'
                                : 'No other folders'}
                            </option>
                            {destinations.map((d) => (
                              <option key={d.id} value={d.id}>
                                {ancestry(d)
                                  .map((a) => a.title)
                                  .join(' › ')}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      {draft.op === 'trash' && (
                        <p>
                          Move this{' '}
                          {draft.garden ? 'folder and its contents' : 'item'} to
                          Trash?
                        </p>
                      )}
                      {draft.op === 'restore' && (
                        <p>Restore to the original folder?</p>
                      )}
                      {draft.op === 'syncTags' && (
                        <label>
                          Tags, separated by commas
                          <input
                            autoFocus
                            maxLength={32767}
                            pattern="([ ]*#?[a-zA-Z0-9\-]{1,50}[ ]*,)*[ ]*#?[a-zA-Z0-9\-]{1,50}[ ]*"
                            value={draft.text}
                            onChange={(e) =>
                              edit({ ...draft, text: e.target.value })
                            }
                          />
                        </label>
                      )}
                      {(draft.op === 'create' || draft.op === 'rename') && (
                        <label>
                          Name
                          <input
                            autoFocus
                            required
                            maxLength={120}
                            value={draft.title}
                            onChange={(e) =>
                              edit({ ...draft, title: e.target.value })
                            }
                          />
                        </label>
                      )}
                      {(draft.op === 'edit' ||
                        (draft.op === 'create' && !draft.garden)) && (
                        <NoteEditor text={draft.text} focus={draft.op === 'edit'}
                          links={draft.op === 'edit' ? (current.links ?? []) : []}
                          token={key!} revision={garden.revision}
                          edit={text=>edit({...draft,text})}/>
                      )}
                      </div>
                      <div className="actions">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            edit(undefined);
                            report('');
                          }}
                        >
                          Cancel
                        </button>
                        <button
                          className="primary"
                          disabled={
                            saving ||
                            !draft.title.trim() ||
                            (draft.op === 'move' && !draft.to)
                          }
                        >
                          {saving
                            ? 'Saving…'
                            : draft.op === 'trash'
                              ? 'Confirm trash'
                              : draft.op === 'restore'
                                ? 'Confirm restore'
                                : draft.op === 'move'
                                  ? 'Move here'
                                  : 'Save'}
                        </button>
                      </div>
                    </form>
                  ) : current.garden ? (
                    <div className="center">
                      <div className="presence" aria-hidden="true" />
                      <h1>{current.title}</h1>
                      {current.tags?.map((tag) => (
                        <button
                          key={tag}
                          onClick={() => {
                            search('#' + tag, true);
                          }}
                        >
                          #{tag}
                        </button>
                      ))}
                      {!term && !!children.length && (
                        <p>{(shelf?.total ?? children.length) + (children.length === 1 ? ' item' : ' items')}</p>
                      )}
                    </div>
                  ) : (
                    <>
                      <h1>{current.title}</h1>
                      {current.tags?.map((tag) => (
                        <button
                          key={tag}
                          onClick={() => {
                            search('#' + tag, true);
                          }}
                        >
                          #{tag}
                        </button>
                      ))}
                      {current.text !== undefined ? (
                        <>
                          <p className="note">{current.displayText ?? (current.text || 'Empty note')}</p>
                          {current.links && <div className="actions" role="group" aria-label="Note links">
                            {current.links.map(link=><button key={link.raw} disabled={link.unavailable}
                              onClick={() => {
                                if (link.unavailable) return;
                                if (link.kind === 'note' && !link.context) select(link.id, false);
                                else followLink(link.id, link.context ? link.path : undefined);
                              }}>
                              <LinkName item={link}/>
                            </button>)}
                          </div>}
                          <div className="actions">
                            <button
                              className="primary"
                              onClick={() =>
                                edit({
                                  op: 'edit',
                                  id: current.id,
                                  revision: garden.revision,
                                  title: current.title,
                                  garden: false,
                                  text: current.text ?? '',
                                })
                              }
                            >
                              <ToolIcon name="note" label="Edit note" />
                            </button>
                            {!saving && !uploading && (
                              <SaveNoteCopy
                                key={JSON.stringify([
                                  current.id,
                                  garden.revision,
                                ])}
                                note={current}
                                revision={garden.revision}
                                expired={() => {
                                  setGarden(undefined);
                                  setRestore(undefined);
                                  report(expiredMessage);
                                }}
                              />
                            )}
                          </div>
                        </>
                      ) : (
                        <OriginalPreview
                          item={current}
                          token={key}
                          revision={garden.revision}
                        />
                      )}
                    </>
                  )}
                </>
              )}
            </article>
          </div>
        </>
      )}
    </main>
    </GyroControl>
  );
}
function VisitPane() {
  const [ended, finish] = useState(false);
  const [personal,enable] = useState<boolean>();
  const preferences = useProfile(visitLink?.[2] ?? '', personal === true && !ended);
  const sent=useRef(false);
  useEffect(()=>{bridge?.postMessage('ready')},[]);
  useEffect(()=>{
    if (!visitLink || ended) return;
    const owner=visitLink[2];
    const controller=new AbortController();
    void fetch('/api/session', {
      method:'HEAD', cache:'no-store', redirect:'error',
      headers:{Authorization:'Bearer '+owner},
      signal:AbortSignal.any([controller.signal,AbortSignal.timeout(3500)]),
    }).then(response=>{
      if(response.status===204 && !controller.signal.aborted) {
        watchProfile(owner);
        enable(true);
      } else if (!controller.signal.aborted) enable(false);
    }).catch(()=>{ if (!controller.signal.aborted) enable(false); });
    return ()=>controller.abort();
  },[ended]);
  function leave(action:'close'|'browser') {
    if(sent.current)return;
    sent.current=true;
    finish(true);
    bridge?.postMessage(action);
  }
  const hour = skyHour(preferences.light ?? 'Local time', localHour());
  return <main className="visit-pane" style={surfaceStyle(lightingAt(hour), preferences.weather ?? 'Clear')}>
    {visitLink && !ended ?
      !personal || !preferences.profile ?
        <>
          <p role="status">{personal === false ? 'Unlock your profile and reopen Visit.' : preferences.error || 'Opening Visit…'}</p>
          <button onClick={()=>leave('close')}>Close</button>
        </> :
      <PersonalVisit.Provider value={preferences.profile.ai}>
        <Visit profile={preferences.profile} token={visitLink[2]} inviteId={visitLink[1]} leave={()=>leave('close')}
          browser={bridge?()=>leave('browser'):undefined}/>
      </PersonalVisit.Provider> :
      <p role="status">Open Visit from Home.</p>}
  </main>;
}
root.render(pane ? <VisitPane/> : <App />);
