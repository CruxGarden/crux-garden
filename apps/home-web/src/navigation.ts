import { changeRoute } from './routeMotion';
import { createContext, useLayoutEffect, useRef, useState } from 'react';

export const AppEditing = createContext<(editing: boolean) => void>(() => {});

export type Projection = {
  focus?: string;
  graft?: string;
  address?: string;
  group: number;
  view: 'Graph' | 'Meta' | 'Browse' | 'Orbit';
  front?: string;
  list?: boolean;
  spatial: boolean;
};

// Work from Home's canonical local address. A change to one dimension
// must not erase the others or use the browser's authenticated URL.
export function changeDimension(
  address: string,
  dimension: 'growth' | 'graft',
  value?: string,
) {
  const [path = '', query] = address.split('?');
  const fields = new URLSearchParams(query);
  if (value) fields.set(dimension, value);
  else fields.delete(dimension);
  return fields.size ? path + '?' + fields : path;
}

type AtlasItem = { id: string; parentId?: string; version?: boolean };

// Versions share their original's path. A newly marked version may not be
// in the current page yet. Home validates the new address and ID together.
export function versionAddress(
  address: string,
  current: AtlasItem,
  destination: AtlasItem,
) {
  if (current.version && current.parentId === destination.id)
    return changeDimension(address, 'growth');
  if (destination.version && destination.parentId === current.id)
    return changeDimension(address, 'growth', destination.id);
}

export function matchesVisit(
  visit: Projection,
  place?: { exact?: boolean; apps: string; graft?: string },
) {
  if (visit.address) return place?.exact === true;
  if (visit.graft) return place?.apps === visit.graft && place.graft === visit.graft;
  return true;
}

type Visit = {
  selected: string;
  reveal?: string;
  start: number;
  query: string;
  atlas: boolean;
  graph: Projection;
  previous?: string;
  next?: string;
};

function initial(): Visit {
  return {
    selected: history.state?.item ?? '',
    start: 0,
    query: '',
    atlas: false,
    graph: { group: 0, view: 'Graph', spatial: true },
  };
}

// Keep search terms, graph navigation and filters local to this document.
// Browser history stores only a location key and the Files ID for reload.
// Returning always fetches current data and permissions from Home.
export function useHomeNavigation(holdingDraft = false) {
  const cache = useRef(new Map<string, Visit>());
  const [current, show] = useState(initial);
  // Back/Forward moves the browser entry before popstate fires. Keep an
  // open editor mounted until Save or Cancel, then follow the last request.
  const deferred = useRef(false);
  useLayoutEffect(() => {
    const origin = history.state?.visit;
    function restore(event?: PopStateEvent) {
      if (holdingDraft) {
        deferred.current = history.state?.visit !== origin;
        return;
      }
      deferred.current = false;
      const next = cache.current.get(history.state?.visit) ?? initial();
      if (event) changeRoute(() => show(next));
      else show(next);
    }
    if (deferred.current) restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [holdingDraft]);
  function remember(visit: string, entry: Visit) {
    const places = cache.current;
    places.delete(visit);
    places.set(visit, entry);
    if (places.size > 50) places.delete(places.keys().next().value!);
  }
  function navigate(next: Visit, follow = false, front?: string) {
    // A save response must not overwrite the destination or truncate Forward.
    if (deferred.current) return;
    let visit = history.state?.visit ?? crypto.randomUUID();
    if (follow) {
      // A fresh branch replaces Forward. Only link entries created by this tab.
      const destination = crypto.randomUUID();
      const origin = current.graph;
      const returnTo = front ? { ...origin, front } : origin;
      remember(visit, { ...current, graph: returnTo, next: destination });
      history.replaceState({ item: current.selected, visit }, '', '/');
      next = { ...next, previous: visit, next: undefined };
      visit = destination;
      history.pushState({ item: next.selected, visit }, '', '/');
    } else if (!history.state?.visit || history.state.item !== next.selected) {
      history.replaceState({ item: next.selected, visit }, '', '/');
    }
    remember(visit, next);
    // A continuous interaction (typing or spinning Orbit) owns its own
    // motion. Only discrete changes of destination, page or view transition.
    const route = follow || next.atlas !== current.atlas ||
      next.selected !== current.selected || next.start !== current.start ||
      next.graph.view !== current.graph.view || next.graph.group !== current.graph.group ||
      next.graph.list !== current.graph.list || next.graph.spatial !== current.graph.spatial;
    if (route && !holdingDraft) changeRoute(() => show(next));
    else show(next);
  }
  const graph: Projection = {
    group: 0,
    view: 'Graph',
    spatial: current.graph.spatial,
  };
  // A reveal belongs to one folder visit. Retain it in Back/Forward history
  // and drop it whenever the user navigates, searches or changes page.
  const cleared = { ...current, reveal: undefined };
  function select(id: string, atlas = current.atlas) {
    navigate(
      { ...cleared, selected: id, start: 0, query: '', atlas, graph },
      current.selected !== id ||
        current.query !== '' ||
        current.atlas !== atlas ||
        !!current.graph.focus,
    );
  }
  return {
    ...current,
    select,
    showInFolder: (parent: string, reveal: string) =>
      navigate({ ...current, selected: parent, start: 0, query: '', atlas: false, graph, reveal }, true),
    followLink: (focus: string, address?: string) =>
      navigate({ ...cleared, query: '', start: 0, atlas: true,
        graph: { ...graph, focus, address, view: 'Meta' } }, true),
    setAtlas: (atlas: boolean) => navigate({ ...cleared, atlas }),
    page: (start: number, group = 0) =>
      navigate({ ...cleared, start, graph: { ...graph, group } }),
    browseMedia: (library: string, category: string) =>
      navigate({ ...cleared, selected: library, atlas: false, query: 'media:' + category,
        start: 0, graph }, true),
    search: (query: string, follow = false) =>
      navigate({ ...cleared, query, start: 0, graph }, follow),
    project: (change: Partial<Projection>, follow = false, front?: string) =>
      navigate(
        { ...current, graph: { ...current.graph, ...change } },
        follow,
        front,
      ),
    back:
      current.previous && cache.current.has(current.previous)
        ? () => history.back()
        : undefined,
    forward:
      current.next && cache.current.has(current.next)
        ? () => history.forward()
        : undefined,
  };
}
