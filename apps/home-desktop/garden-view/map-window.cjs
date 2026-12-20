// A revision-scoped index of already authorized identities. No file contents,
// paths, SQL cursors or hidden descendants cross the map transport.
const pageSize = 24;
const contextBudget = 144;

// A tag graph can span several rail pages. Only an explicit Atlas request
// can widen a search. Keep the selected rail page in the same stable batch.
function searchRange(q, start, topic) {
  if (topic === true && q.startsWith('#') && q.length > 1)
    return { base: start - (start % contextBudget), size: contextBudget };
  return { base: start, size: pageSize };
}

// A visit can suggest the focused identity and its two neighbors, in order.
// Only an identity already in the requested, authorized result set can win.
function visitAnchors(values) {
  return Array.isArray(values)
    ? values
        .slice(0, 3)
        .filter((v) => typeof v === 'string' && v.length && v.length <= 128)
    : [];
}
function pageOf(position) {
  return position - (position % pageSize);
}
function seek(offset, anchors, locate) {
  for (const id of visitAnchors(anchors)) {
    const index = locate(id);
    if (index >= 0) return pageOf(index);
  }
  return offset;
}

function indexMap({ nodes, edges }) {
  const entries = new Map();
  for (const node of nodes) {
    entries.set(node.id, {
      node,
      name: node.title.toLowerCase(),
      children: [],
      extras: [],
      size: 1,
    });
  }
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
  // A Graft to an existing child or parent is still drawn, but must not
  // duplicate a row in the rail. Only linked entries need a separate list.
  for (const item of order) {
    if (!item.extras.length) continue;
    const peers = new Set();
    for (const { src, dst } of item.extras) {
      const peer = entries.get(src === item.node.id ? dst : src);
      if (
        peer.node.id !== item.node.parentId &&
        peer.node.parentId !== item.node.id
      )
        peers.add(peer);
    }
    item.peers = [...peers];
  }
  const startOf = (offset, total) =>
    Number.isSafeInteger(offset) && offset >= 0 && offset < total ? offset : 0;
  // This index lives for one authorized revision. Retain a position per page
  // for just the active query, never a second array of all matching rows.
  let previous;
  function tagIndex(offset, anchors) {
    const counts = new Map();
    for (const { node } of order)
      for (const label of new Set(node.tags || []))
        counts.set(label, (counts.get(label) || 0) + 1);
    const labels = [...counts.keys()].sort();
    const total = counts.size,
      start = seek(startOf(offset, total), anchors, (key) =>
        key.startsWith('#') ? labels.indexOf(key.slice(1)) : -1,
      );
    const items = labels
      .slice(start, start + pageSize)
      .map((label) => ({ label, uses: counts.get(label) }));
    return { start, total, items };
  }
  function search(text, offset, topic, anchors) {
    const q = text.trim().toLowerCase();
    const matches = (entry) =>
      q.startsWith('#')
        ? entry.node.tags?.includes(q.slice(1))
        : entry.name.includes(q);
    if (previous?.q !== q) {
      const starts = [];
      let total = 0;
      if (q) {
        for (let i = 0; i < order.length; i++) {
          if (!matches(order[i])) continue;
          if (total % pageSize === 0) starts.push(i);
          total++;
        }
      }
      previous = { q, total, starts };
    }
    const { total, starts } = previous;
    const start = seek(startOf(offset, total), anchors, (id) => {
      const entry = entries.get(id);
      if (!entry || !matches(entry)) return -1;
      // Page starts are indices into the same traversal order. Avoid
      // retaining a second copy of all the results for a return journey.
      const at = order.indexOf(entry);
      return starts.findLastIndex((index) => index <= at) * pageSize;
    });
    const { base, size } = searchRange(q, start, topic);
    const items = [];
    const limit = Math.min(size, total - base);
    let skip = base % pageSize;
    for (
      let i = starts[Math.floor(base / pageSize)] ?? order.length;
      i < order.length && items.length < limit;
      i++
    ) {
      if (!matches(order[i])) continue;
      if (skip > 0) skip--;
      else items.push(order[i]);
    }
    return {
      total,
      start,
      query: text,
      ...(q ? { matchFields: [q.startsWith('#') ? 'tag' : 'title'] } : {}),
      ...(size > pageSize ? { base } : {}),
      items: items.map(({ node }) => {
        const path = [];
        for (
          let p = entries.get(node.parentId);
          p && path.length < 2;
          p = entries.get(p.node.parentId)
        )
          path.unshift(p.node.title);
        return {
          id: node.id,
          ...(size > pageSize ? { garden: !!node.garden } : {}),
          title: node.title,
          group: path.join(' › ') || 'Home',
        };
      }),
    };
  }
  function branch(id, offset, anchors) {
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
    // Seek directly into the children followed by any cross-branch links.
    const parent = entries.get(focus.node.parentId);
    const peers = focus.peers ?? [];
    const total = focus.children.length + peers.length;
    const start = seek(startOf(offset, total), anchors, (key) => {
      const entry = entries.get(key);
      const peer = peers.indexOf(entry);
      return peer < 0
        ? focus.children.indexOf(entry)
        : focus.children.length + peer;
    });
    const items = focus.children.slice(start, start + pageSize);
    if (items.length < pageSize && peers.length) {
      const from = Math.max(0, start - focus.children.length);
      items.push(...peers.slice(from, from + pageSize - items.length));
    }

    // Preserve a stable overview across pages when the siblings fit. Otherwise
    // the selected page has priority over the surrounding branches.
    if (total + selected.size <= contextBudget) {
      for (const child of focus.children) include(child);
      for (const peer of peers) include(peer);
    } else {
      for (const item of items) include(item);
    }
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
    if (parent && parent.children.length <= 12)
      for (const sibling of parent.children) {
        if (selected.size >= contextBudget) break;
        include(sibling);
      }
    const links = new Set(),
      result = [];
    // Subtract visible subtrees instead of walking each hidden child.
    const shown = [];
    const shownById = new Map();
    for (const entry of selected.values()) {
      const { node } = entry;
      const record = {
        ...node,
        descendants: entry.size - 1,
        folded: entry.size - 1,
      };
      shown.push(record);
      shownById.set(node.id, record);
      // include() always adds the ancestor chain before the child.
      if (node.parentId) shownById.get(node.parentId).folded -= entry.size;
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
        start,
        total,
        ids: items.map((e) => e.node.id),
      },
    };
  }
  return { branch, search, tagIndex };
}
module.exports = { indexMap, searchRange, visitAnchors, pageOf };
