// A revision-scoped index of already authorized identities. No file contents,
// paths, SQL cursors or hidden descendants cross the map transport.
const pageSize = 24;
const contextBudget = 144;

function indexMap({ nodes, edges }) {
  const entries = new Map(
    nodes.map((node) => [
      node.id,
      {
        node,
        name: node.title.toLowerCase(),
        children: [],
        extras: [],
        size: 1,
      },
    ]),
  );
  const root = nodes[0].id;
  for (const item of entries.values()) {
    const parent = entries.get(item.node.parentId);
    if (parent) parent.children.push(item);
  }
  const order = [entries.get(root)];
  for (let i = 0; i < order.length; i++) {
    for (const child of order[i].children) order.push(child);
  }
  if (order.length !== nodes.length) throw Error('Disconnected Garden');
  for (let i = order.length - 1; i > 0; i--) {
    const item = order[i];
    entries.get(item.node.parentId).size += item.size;
  }
  for (const e of edges) {
    if (e.placement || e.type === 'growth') continue;
    entries.get(e.src).extras.push(e);
    entries.get(e.dst).extras.push(e);
  }
  const row = (item) => ({ ...item.node, descendants: item.size - 1 });
  function page(items, offset) {
    const start =
      Number.isSafeInteger(offset) && offset >= 0 && offset < items.length
        ? offset
        : 0;
    return {
      start,
      total: items.length,
      items: items.slice(start, start + pageSize),
    };
  }
  function search(text, offset) {
    const q = text.trim().toLowerCase();
    const hits = page(q ? order.filter((e) => e.name.includes(q)) : [], offset);
    return {
      ...hits,
      query: text,
      items: hits.items.map(({ node }) => {
        const path = [];
        for (
          let p = entries.get(node.parentId);
          p && path.length < 2;
          p = entries.get(p.node.parentId)
        )
          path.unshift(p.node.title);
        return {
          id: node.id,
          title: node.title,
          group: path.join(' › ') || 'Home',
        };
      }),
    };
  }
  function branch(id, offset) {
    const focus = entries.get(id) || entries.get(root);
    const selected = new Map();
    function include(entry) {
      const chain = [];
      for (
        let e = entry;
        e && !selected.has(e.node.id);
        e = entries.get(e.node.parentId)
      )
        chain.push(e);
      for (const e of chain.reverse()) selected.set(e.node.id, e);
    }
    include(focus);
    const others = new Set(focus.children);
    for (const edge of focus.extras)
      others.add(entries.get(edge.src === id ? edge.dst : edge.src));
    others.delete(entries.get(focus.node.parentId));
    const slice = page([...others], offset);

    // Preserve a stable overview across pages when the siblings fit. Otherwise
    // the selected page has priority over the surrounding branches.
    const visible =
      others.size + selected.size <= contextBudget ? others : slice.items;
    for (const e of visible) include(e);
    // Breadth first, in rounds so the first big folder cannot swallow the view.
    const nearby =
      focus.children.length > pageSize
        ? []
        : focus.children.filter((e) => selected.has(e.node.id));
    for (let i = 0; selected.size < contextBudget; i++) {
      let added = false;
      for (const child of nearby) {
        if (selected.size >= contextBudget) break;
        if (child.children[i]) {
          include(child.children[i]);
          added = true;
        }
      }
      if (!added) break;
    }
    const parent = entries.get(focus.node.parentId);
    if (parent && parent.children.length <= 12)
      for (const sibling of parent.children) {
        if (selected.size >= contextBudget) break;
        include(sibling);
      }
    const links = new Set(),
      result = [];
    const shown = [];
    for (const entry of selected.values()) {
      const { node } = entry;
      const folded = entry.children.reduce(
        (n, c) => n + (selected.has(c.node.id) ? 0 : c.size),
        0,
      );
      shown.push({ ...row(entry), folded });
      if (node.parentId)
        result.push({
          src: node.parentId,
          dst: node.id,
          type: node.version ? 'growth' : 'garden',
          placement: !node.version,
        });
      for (const e of entry.extras)
        if (selected.has(e.src) && selected.has(e.dst)) links.add(e);
    }
    return {
      nodes: shown,
      edges: result.concat([...links]),
      window: {
        focus: focus.node.id,
        count: entries.size,
        start: slice.start,
        total: slice.total,
        ids: slice.items.map((e) => e.node.id),
      },
    };
  }
  return { branch, search };
}
module.exports = { indexMap };
