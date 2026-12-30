import { useState } from 'react';
import { useHomeRead } from './useHomeRead';

const icons = {
  home: 'M3 10L12 3L21 10V21H15V14H9V21H3Z',
  folder: 'M3 5H10L12 8H21V20H3Z',
  note: 'M5 3H19V16L14 21H5ZM14 21V16H19M9 8H15M9 12H15',
  app: 'M3 3H10V10H3ZM14 3H21V10H14ZM3 14H10V21H3ZM14 14H21V21H14Z',
  settings: 'M3 7H8M12 7H21M3 17H13M17 17H21M8 4H12V10H8ZM13 14H17V20H13Z',
  version: 'M3 4V10H9M3 10A9 9 0 1 1 5 18M12 7V12L15 14',
  file: 'M5 3H14L19 8V21H5ZM14 3V8H19',
  unavailable: 'M5 5L19 19M5 19L19 5',
};
export type Target = {
  id: string;
  kind: keyof typeof icons;
  path: string;
  title: string;
  location?: string;
  context?: { gateId?: string; graftId?: string };
};
export type Link = ({ unavailable: true } | (Target & { unavailable?: false })) & { raw: string };
type Results = { items: Target[]; more?: boolean; indexing?: boolean };

export function LinkName({ item }: { item: Target | Link }) {
  const live = 'unavailable' in item && item.unavailable ? undefined : item;
  return <span className="note-link">
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
      <path d={icons[live?.kind ?? 'unavailable']} />
    </svg>
    {live?.title ?? 'Unavailable link'}
  </span>;
}

export function NoteEditor({ text, links, edit, token, revision, focus }: {
  text: string; links: Link[]; edit: (text: string) => void; token: string;
  revision: string; focus: boolean;
}) {
  const [choosing, choose] = useState(false);
  const [added, remember] = useState<Link[]>([]);
  // Only fold a verified, trailing reference. Preserve the rest byte-for-byte.
  const rows: Link[] = [];
  let body = text;
  for (let i=0; i<64; i++) {
    const link = [...links, ...added].find(row => body.endsWith('\n' + row.raw) && row.raw.startsWith('[['));
    if (!link) break;
    rows.unshift(link);
    body = body.slice(0,-link.raw.length-1);
  }
  const footer = rows.map(item => '\n' + item.raw).join('');
  function add(item: Target) {
    const raw = '[[' + item.path + ']]';
    remember([...added, { ...item, raw }]);
    edit(text + '\n' + raw);
    choose(false);
  }
  return <>
    <label>Note<textarea autoFocus={focus} maxLength={12000-footer.length} value={body}
      onChange={e => edit(e.target.value+footer)} /></label>
    <div className="actions">
      {rows.map((item, index) => <button type="button" className="link-remove" key={index}
        aria-label={'Remove link to ' + (item.unavailable ? 'unavailable item' : item.title)}
        onClick={() => edit(body + rows.filter((_,i)=>i!==index).map(r=>'\n'+r.raw).join(''))}>
        <LinkName item={item}/> <span aria-hidden="true">×</span>
      </button>)}
      <button type="button" aria-expanded={choosing} onClick={() => choose(!choosing)}>
        {choosing ? 'Cancel link' : 'Add link'}
      </button>
    </div>
    {choosing && <DestinationPicker label="Choose a link" token={token} revision={revision}
      select={add}
      disabled={item => rows.length >= 64 || rows.some(r => !r.unavailable && r.path === item.path)
        || text.length + item.path.length + 5 > 12000} />}
  </>;
}

// The same bounded, authorized results support both visiting an item and
// attaching a reference. Each caller owns the effect of selecting a result.
export function DestinationPicker({ label, token, revision, select, disabled }: {
  label: string;
  token: string;
  revision: string;
  select: (item: Target) => void;
  disabled?: (item: Target) => boolean;
}) {
  const [draft, change] = useState('');
  const [request, search] = useState<{ query: string; start: number; attempt: number }>();
  const query = draft.trim();
  function find(start: number) {
    if (query) search(previous => ({ query, start, attempt: (previous?.attempt ?? 0) + 1 }));
  }
  const { data, recovery } = useHomeRead<Results>(
    request && '/api/note-targets?' + new URLSearchParams({
      query: request.query, start: String(request.start),
    }), token, revision + '/' + request?.attempt,
  );
  return <div role="region" aria-label={label} className="link-picker">
    <label>Find in Atlas or paste an address<input autoFocus autoComplete="off" autoCapitalize="none"
      spellCheck={false} value={draft} maxLength={256}
      onChange={event => { change(event.target.value); search(undefined); }}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          find(0);
        }
      }} /></label>
    <button type="button" disabled={!query} onClick={() => find(0)}>Find</button>
    {recovery}
    {data && request && <div className="actions link-results">
      {data.items.map(item => <button type="button" key={item.id}
        disabled={disabled?.(item)} onClick={() => select(item)}>
        <LinkName item={item} />{item.location && ' · ' + item.location}
      </button>)}
      {!data.items.length && <p role="status">{data.indexing ? 'Atlas is indexing. Try again shortly.' : 'No matching items.'}</p>}
      {request.start > 0 && <button type="button" onClick={() => find(request.start - 6)}>Previous</button>}
      {data.more && <button type="button" onClick={() => find(request.start + 6)}>Next</button>}
    </div>}
  </div>;
}
