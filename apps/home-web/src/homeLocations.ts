import { useEffect, useState } from 'react';

export type PanelArea =
  | 'people'
  | 'shared'
  | 'devices'
  | 'account'
  | 'agenda'
  | 'lights'
  | 'offline'
  | 'visits'
  | 'atlas-app';
export type Locations = Partial<Record<PanelArea | 'home', string>>;
const panels: PanelArea[] = [
  'people',
  'shared',
  'devices',
  'account',
  'agenda',
  'lights',
  'offline',
  'visits',
  'atlas-app',
];
const uuid = '[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}';
const homePath = new RegExp('^/garden/(' + uuid + ')$');
const panelPath = new RegExp('^/garden/' + uuid + '/crux/(' + uuid + ')$');

// A panel is always a specific Crux. Never use its parent, a contextual
// link, a browser URL or the selected file behind a modal as its identity.
function panelId(path: unknown) {
  return typeof path === 'string' ? panelPath.exec(path)?.[1] : undefined;
}

// Absence permits an owner lookup. A malformed reply or denial must not.
export function headerLocation(response: Response) {
  const path = response.headers.get('X-Home-Location');
  return path === null ? undefined : (panelId(path) ?? null);
}

export function useHomeLocations(token: string, owner: boolean) {
  const [places, publish] = useState<Locations>({});
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    void (async () => {
      const response = await fetch('/api/locations', {
        headers: { Authorization: 'Bearer ' + token },
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(10000),
        ]),
      });
      if (!response.ok) return;
      const { locations } = await response.json();
      const next: Locations = {};
      if (typeof locations?.home === 'string')
        next.home = homePath.exec(locations.home)?.[1];
      for (const area of panels) {
        const id = panelId(locations?.[area]);
        if (id) next[area] = id;
      }
      if (!controller.signal.aborted) publish(next);
    })().catch(() => {
      /* A successful panel response can still supply its own location. */
    });
    return () => controller.abort();
  }, [token, owner]);
  return places;
}
