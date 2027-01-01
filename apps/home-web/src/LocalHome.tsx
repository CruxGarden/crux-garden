import { headerLocation } from './homeLocations';
import {ToolIcon} from './ToolIcon';
// Use the owner session only. People and Shared have independent phone grants.
export async function localHome<T>(
  token: string,
  area: 'people' | 'shared',
  body: object,
  signal: AbortSignal,
  locate?: (id?:string | null) => void,
) {
  const response = await fetch('/api/' + area, {
    method: 'POST',
    cache: 'no-store',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.any([
      signal,
      AbortSignal.timeout(
        area === 'people' && 'op' in body && (body.op === 'ask' || body.op === 'askVisit')
          ? 120000
          : 15000,
      ),
    ]),
  });
  if (response.status === 401 || response.status === 403)
    throw new AccessDenied('Reopen Home to check access.');
  const reply: T & { error?: string } = await response.json();
  if (reply.error) throw new Error(reply.error);
  if (!response.ok) throw new Error('Check your connection to Home.');
  if (!signal.aborted) locate?.(headerLocation(response));
  return reply;
}

export class AccessDenied extends Error {}

export function localError(error: unknown) {
  return error instanceof Error && error.name === 'Error'
    ? error.message
    : 'Check your connection to Home.';
}

// Copy only the displayed title to an editable draft, never the owner's ID,
// address or file contents. A change to an agent draft needs fresh consent.
export function IncludeTitle({
  title,
  compact,
  text,
  edit,
}: {
  title?: string;
  compact?: boolean;
  text: string;
  edit: (next: string) => void;
}) {
  if (!title) return null;
  const next = text ? text + '\n' + title : title;
  return (
    <button type="button" className={compact ? undefined : 'conversation-place'} aria-description={title}
      disabled={next.length > 2000} onClick={() => edit(next)}>
      <ToolIcon name={compact ? 'atlas' : 'add'} label="Include title"/>
      {!compact && <span aria-hidden="true" title={title}>Viewing <bdi>{title}</bdi></span>}
    </button>
  );
}
