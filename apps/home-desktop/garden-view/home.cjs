// Both transports share the same LocalGraphRuntime and revision sequence.
// Only the private Qt pipe accepts native file paths and migration commands.
const { createServer } = require('node:http');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { openFiles, serve } = require('./file-owner.cjs');

function snapshot({ rows, revision, focus }) {
  const items = [];
  for (const row of rows) {
    let ancestor = row;
    while (ancestor && !ancestor.trashed) ancestor = rows[ancestor.parent];
    if (ancestor) continue;
    const note = row.file === 'note.txt';
    items.push({
      id: row.id,
      parent: rows[row.parent]?.id ?? null,
      title: row.title,
      garden: row.garden,
      modifiable: row.modifiable === true,
      canCreate: row.canCreate === true,
      text: note ? row.description : undefined,
    });
  }
  return { revision, items, focus };
}

async function browserCommand(owner, input, tag) {
  if (!input && tag === '"' + owner.currentRevision() + '"') return [304];
  const state = await owner.request({ op: 'read' });
  if (!input) return [200, snapshot(state)];
  if (['move', 'trash', 'restore', 'rename'].includes(input.op)) {
    // Re-resolve both ends against this revision. Restore never takes a
    // destination, and cannot toggle a visible Crux back into Trash.
    const { op, id, parent, revision } = input;
    if (![id, parent, revision].every((x) => typeof x === 'string'))
      return [400];
    if (revision !== state.revision || state.migration) return [409];
    const { items } = snapshot(state);
    const row = state.rows.find((r) => r.id === id);
    if (
      !row?.modifiable ||
      row.trashed !== (op === 'restore') ||
      state.rows[row.parent]?.id !== parent ||
      !items.some((item) => item.id === parent)
    )
      return [404];
    let value;
    if (op === 'move') {
      if (
        input.to === parent ||
        !items.some((item) => item.id === input.to && item.canCreate)
      )
        return [400];
      value = input.to;
    }
    if (op === 'rename') {
      if (
        typeof input.title !== 'string' ||
        !input.title.trim() ||
        input.title.length > 120
      )
        return [400];
      value = { title: input.title };
    }
    const changed = await owner.request({
      op: op === 'restore' ? 'trash' : op,
      id,
      revision,
      expectedParent: parent,
      value,
    });
    return changed.error ? [422] : [200, snapshot(changed)];
  }
  if (
    !['create', 'edit'].includes(input.op) ||
    typeof input.id !== 'string' ||
    typeof input.text !== 'string' ||
    input.text.length > 12000
  )
    return [400];
  if (
    input.revision !== state.revision ||
    (state.migration && input.op !== 'edit')
  )
    return [409];
  const target = snapshot(state).items.find((i) => i.id === input.id);
  if (!target) return [404];
  let value = input.text;
  if (input.op === 'create') {
    if (
      !target.canCreate ||
      typeof input.title !== 'string' ||
      !input.title.trim() ||
      input.title.length > 120 ||
      typeof input.garden !== 'boolean' ||
      (input.garden && input.text)
    )
      return [400];
    value = {
      title: input.title,
      garden: input.garden,
      description: input.text,
    };
  } else if (target.text === undefined) return [400];
  const result = await owner.request({
    op: input.op,
    id: target.id,
    revision: state.revision,
    value,
  });
  return result.error ? [422] : [200, snapshot(result)];
}

async function startHome(
  runtime,
  directory,
  { progress, access, changed = () => {}, demo = false } = {},
) {
  const assets = new Map(
    Object.entries({
      '/': ['index.html', 'text/html; charset=utf-8'],
      '/home.js': ['home.js', 'text/javascript'],
      '/home.css': ['home.css', 'text/css'],
      '/mark.png': ['mark.png', 'image/png'],
      '/face.ttf': ['face.ttf', 'font/ttf'],
      '/title.ttf': ['title.ttf', 'font/ttf'],
    }).map(([route, [file, type]]) => [
      route,
      [readFileSync(join(runtime, 'web', file)), type],
    ]),
  );
  // Reads and note saves take turns between import operations. No concurrent
  // graph writes, nested owner transactions or unsynchronized TEMP-table use.
  let queue = null;
  async function service() {
    if (queue?.length) await queue.shift()();
  }
  const owner = await openFiles(
    runtime,
    directory,
    progress,
    access,
    demo,
    service,
  );
  let tail = Promise.resolve();
  function run(task) {
    const reply = tail.then(task);
    tail = reply.catch(() => {});
    return reply;
  }
  function betweenItems(task) {
    if (!queue) return run(task);
    if (queue.length >= 64)
      return Promise.reject(Error('Too many pending requests.'));
    return new Promise((resolve, reject) => {
      queue.push(async () => {
        try {
          resolve(await task());
        } catch (e) {
          reject(e);
        }
      });
    });
  }
  function request(msg, signal) {
    const task = () => owner.request(msg, signal);
    if (
      msg.op === 'read' ||
      msg.op === 'edit' ||
      (msg.op === 'preview' && msg.windowed && msg.contentOnly)
    )
      return betweenItems(task);
    if (queue)
      return Promise.resolve({ error: 'Finish the active import first.' });
    if (!['inspect', 'migrate'].includes(msg.op)) return run(task);
    queue = [];
    return run(async () => {
      try {
        return await task();
      } finally {
        const remaining = queue;
        queue = null;
        for (const read of remaining) await read();
      }
    });
  }
  const key = randomBytes(32).toString('hex');
  let origin;
  const server = createServer(
    { requestTimeout: 10000, headersTimeout: 10000 },
    async (req, res) => {
      function send(status, body = '', type = 'text/plain') {
        res.writeHead(status, {
          'Content-Type': type,
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
          'Content-Security-Policy':
            "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
          'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin',
        });
        res.end(body);
      }
      if (
        'http://' + req.headers.host !== origin ||
        (req.headers.origin !== undefined && req.headers.origin !== origin)
      )
        return send(403);
      if (req.method === 'GET' && assets.has(req.url))
        return send(200, ...assets.get(req.url));
      if (req.url !== '/api/files') return send(404);
      if (req.headers.authorization !== 'Bearer ' + key) return send(401);
      let input;
      if (req.method === 'POST') {
        if (req.headers['content-type'] !== 'application/json')
          return send(415);
        const chunks = [];
        let size = 0;
        try {
          for await (const chunk of req) {
            if ((size += chunk.length) > 81920) return send(413);
            chunks.push(chunk);
          }
          input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!input || typeof input !== 'object') return send(400);
        } catch {
          return send(400);
        }
      } else if (req.method !== 'GET') return send(405);
      try {
        if (input && queue && input.op !== 'edit') return send(409);
        const [status, data] = await (
          input && input.op !== 'edit' ? run : betweenItems
        )(async () => {
          const result = await browserCommand(
            owner,
            input,
            req.headers['if-none-match'],
          );
          // Even a rejected owner mutation advances its revision.
          if (input && [200, 422].includes(result[0])) changed();
          return result;
        });
        send(status, JSON.stringify(data), 'application/json');
      } catch {
        send(500);
      }
    },
  );
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    origin = 'http://127.0.0.1:' + server.address().port;
  } catch (e) {
    await owner.close();
    throw e;
  }
  return {
    url: origin + '/#' + key,
    request,
    concurrent: true,
    navigate: (packet) => {
      if (['hello', 'open', 'map', 'atlasPreview'].includes(packet.op))
        return betweenItems(() => owner.navigate(packet));
      if (queue)
        return Promise.resolve({
          v: 1,
          id: packet.id,
          result: { status: 'unavailable' },
        });
      return run(() => owner.navigate(packet));
    },
    gyro: (...args) => run(() => owner.gyro(...args)),
    async close() {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
      await tail;
      await owner.close();
    },
  };
}
module.exports = { startHome };
if (require.main === module) {
  console.log = console.info = console.debug = console.error;
  const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n');
  startHome(__dirname, process.argv[2], {
    progress: (done, total) => send({ done, total }),
    access: () => process.argv[3],
    demo: process.argv[4] === 'check',
    changed: () => send({ changed: true }),
  })
    .then((home) => {
      send({ web: home.url });
      return serve(home);
    })
    .catch(() => {
      process.exitCode = 1;
    });
}
