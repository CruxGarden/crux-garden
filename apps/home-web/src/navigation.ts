import { useEffect, useRef, useState } from 'react';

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
export function useHomeNavigation() {
  const cache = useRef(new Map<string, Visit>());
  const [current, show] = useState(initial);
  useEffect(() => {
    function restore() {
      show(cache.current.get(history.state?.visit) ?? initial());
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  function remember(visit: string, entry: Visit) {
    const places = cache.current;
    places.delete(visit);
    places.set(visit, entry);
    if (places.size > 50) places.delete(places.keys().next().value!);
  }
  function navigate(next: Visit, follow = false, front?: string) {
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
    show(next);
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
