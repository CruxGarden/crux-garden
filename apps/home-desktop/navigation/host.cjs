// Private child process of a development Home build. No HTTP, renderer SQL,
// shared profile or code loaded from Garden content.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const [runtime, directory] = process.argv.slice(2);
const write = process.stdout.write.bind(process.stdout);
console.log = console.info = console.debug = console.error;
const { LocalGraphRuntime } = require(runtime);
const max = 256 * 1024;
function send(message) {
  const line = JSON.stringify({ v: 1, ...message }) + '\n';
  if (Buffer.byteLength(line) > max) throw Error('Response too large');
  write(line);
}

async function openProfile() {
  const marker = path.join(directory, 'home-demo-v1');
  const filename = path.join(directory, 'navigation.db');
  if (!fs.existsSync(marker)) {
    if (fs.readdirSync(directory).some((name) => name !== 'owner.lock'))
      throw Error('Use an empty Home demo directory');
    fs.writeFileSync(marker, 'Home demo v1', { flag: 'wx', mode: 0o600 });
  }
  if (
    fs.readFileSync(marker, 'utf8') !== 'Home demo v1' ||
    fs.lstatSync(directory).isSymbolicLink()
  )
    throw Error('Invalid profile');
  if (!fs.existsSync(filename)) {
    if (fs.existsSync(marker + '.ready')) throw Error('Missing Home database');
    const owner = await LocalGraphRuntime.create(filename);
    fs.writeFileSync(marker + '.ready', 'created');
    return owner;
  }
  if (!fs.lstatSync(filename).isFile()) throw Error('Invalid database');
  return LocalGraphRuntime.open(filename);
}

async function initialize(owner) {
  const root = (await owner.enterLocalGarden()).id;
  const settings = Object.fromEntries(
    (await owner.listSettings()).map((row) => [row.key, row.value]),
  );
  const scope = {
    authorId: settings['cruxgarden:local:authorId'],
    homeId: settings['cruxgarden:local:homeId'],
  };
  const key = 'home:demo:seed';
  let seed = settings[key] && JSON.parse(settings[key]);
  if (!seed) {
    // Arrange only the initial examples in the projection's global UUID order.
    const [films, music, shore, book] = Array.from({ length: 4 }, () =>
      randomUUID(),
    ).sort();
    seed = {
      version: 1,
      root,
      library: randomUUID(),
      apps: randomUUID(),
      films,
      music,
      shore,
      book,
      film: randomUUID(),
      count: 0,
    };
    await owner.putSetting(key, JSON.stringify(seed));
  }
  if (
    seed.root !== root ||
    seed.version !== 1 ||
    !seed.music ||
    !seed.shore ||
    !seed.book
  )
    throw Error('Unexpected demo version');
  const plan = [
    [seed.library, root, 'Library'],
    [seed.apps, root, 'Apps'],
    [seed.films, seed.library, 'Films'],
    [seed.film, seed.films, 'Across the Stillwater'],
    [seed.music, seed.library, 'Tidal Forms'],
    [seed.shore, seed.library, 'The Far Shore'],
    [seed.book, seed.library, 'The Glasshouse'],
  ];
  for (; seed.count < plan.length; ) {
    const [id, gardenId, title] = plan[seed.count];
    // The seed ID is durable before creation. Resume a commit interrupted
    // before the checkpoint, but never recreate a completed seed.
    if (!(await owner.get('SELECT id FROM cruxes WHERE id=?', [id]))) {
      const film = id === seed.film;
      await owner.createCrux({
        ...scope,
        id,
        gardenId,
        title,
        slug: id,
        kind: [seed.library, seed.apps, seed.films].includes(id)
          ? 'garden'
          : 'page',
        ...(film ? { meta: { home: { version: 1, view: 'film' } } } : {}),
      });
    }
    seed.count++;
    await owner.putSetting(key, JSON.stringify(seed));
  }
  return { seed, scope };
}

async function start() {
  const owner = await openProfile();
  try {
    const { seed, scope } = await initialize(owner);
    const read = (request) => owner.navigateGarden(request, scope);
    const shortcuts = [seed.root, seed.library, seed.apps];
    owner.onChange(() => send({ event: 'invalidate' }));
    send({ event: 'ready', shortcuts, film: seed.film, films: seed.films });
    async function dispatch(msg) {
      const { gardenId, cruxId, after } = msg;
      if (msg.op === 'open') {
        const result = await read({ gardenId, cruxId, after, limit: 4 });
        // Apply only built-in sample artwork, after the owner permits a read.
        if (result.status === 'ready') {
          const samples = [seed.film, seed.music, seed.shore, seed.book];
          for (const item of [result.item, ...result.items]) {
            item.sample = samples.indexOf(item.id);
            item.lake = item.id === seed.films;
          }
        }
        return result;
      }
      // Explicit development commands. No general write or file capability.
      const target = await read({ gardenId, limit: 0 });
      if (target.status !== 'ready' || target.item.id !== gardenId)
        throw Error('Missing Garden');
      if (
        msg.op === 'create' &&
        typeof msg.title === 'string' &&
        msg.title.trim() &&
        msg.title.length <= 80
      ) {
        const id = await owner.createCrux({
          ...scope,
          gardenId,
          slug: randomUUID(),
          title: msg.title.trim(),
          kind: 'garden',
        });
        return { id };
      }
      if (msg.op === 'moveFilm') {
        const film = await read({ cruxId: seed.film });
        if (film.status !== 'ready' || film.view !== 'film')
          throw Error('Unavailable');
        const parents = await owner.gardenParents(seed.film);
        if (parents.length !== 1 || parents[0].id !== film.garden.id)
          throw Error('Refresh placement');
        await owner.moveGardenMember({
          ...scope,
          gardenId,
          memberId: seed.film,
          expectedParents: [film.garden.id],
        });
        return { id: seed.film };
      }
      throw Error('Unsupported request');
    }
    let buffer = Buffer.alloc(0);
    for await (const chunk of process.stdin) {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        const end = buffer.indexOf(10);
        if (end > max || (end < 0 && buffer.length > max))
          throw Error('Line too large');
        if (end < 0) break;
        const msg = JSON.parse(buffer.subarray(0, end).toString());
        buffer = buffer.subarray(end + 1);
        if (msg.v !== 1 || !Number.isSafeInteger(msg.id))
          throw Error('Invalid request');
        try {
          send({ id: msg.id, result: await dispatch(msg) });
        } catch {
          send({ id: msg.id, result: { status: 'unavailable' } });
        }
      }
    }
  } finally {
    await owner.close();
  }
}
start().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
