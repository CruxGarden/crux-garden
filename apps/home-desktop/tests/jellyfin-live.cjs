// Explicit Mac integration check, outside CI. Uses a throwaway profile, a
// read-only WebDAV volume and one disposable offline Jellyfin container.
// Preload the pinned image. No host ports, personal media or account required.
const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { setTimeout: wait } = require('node:timers/promises');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
const exec = promisify(execFile);
const image =
  'jellyfin/jellyfin@sha256:fea863d0cd9ec445985d9c75fc6ed64e38a1d2766cf0c250a33d553f4fc1b771';

async function eventually(check) {
  for (let i = 0; i < 60; i++) {
    const result = await check();
    if (result) return result;
    await wait(500);
  }
  throw Error('Timed out waiting for the library.');
}

async function connect(box) {
  let auth =
    'MediaBrowser Client="Home test", Device="Local", DeviceId="library-test", Version="1"';
  async function request(route, body, binary = false) {
    const args = [
      'exec',
      box,
      'curl',
      '-fsS',
      '-H',
      'Authorization: ' + auth,
      '-H',
      'Content-Type: application/json',
    ];
    if (body !== undefined) args.push('-X', 'POST', '-d', JSON.stringify(body));
    args.push('http://127.0.0.1:8096/' + route);
    // Do not include the password or session token in test diagnostics.
    const { stdout } = await exec('docker', args, {
      encoding: 'buffer',
      maxBuffer: 16 * 1024 * 1024,
      timeout: 15000,
    }).catch(() => {
      throw Error('Jellyfin request failed for ' + route.split('?')[0]);
    });
    return binary ? stdout : stdout.length ? JSON.parse(stdout) : null;
  }
  const password = randomBytes(18).toString('hex');
  await eventually(
    async () =>
      (await request('System/Info/Public').catch(() => null))?.Version,
  );
  await request('Startup/Configuration', {
    UICulture: 'en-US',
    MetadataCountryCode: 'US',
    PreferredMetadataLanguage: 'en',
  });
  await request('Startup/User');
  await request('Startup/User', { Name: 'test', Password: password });
  await request('Startup/RemoteAccess', {
    EnableRemoteAccess: false,
    EnableAutomaticPortMapping: false,
  });
  await request('Startup/Complete', {});
  const login = await request('Users/AuthenticateByName', {
    Username: 'test',
    Pw: password,
  });
  auth += ', Token="' + login.AccessToken + '"';
  for (const [name, type] of [
    ['Music', 'music'],
    ['Videos', 'homevideos'],
  ]) {
    const path = '/media/' + name;
    const params = new URLSearchParams({
      name,
      collectionType: type,
      paths: path,
      refreshLibrary: 'false',
    });
    await request('Library/VirtualFolders?' + params, {
      LibraryOptions: {
        PathInfos: [{ Path: path }],
        EnableRealtimeMonitor: false,
      },
    });
  }
  async function items(type, n) {
    return eventually(async () => {
      const { Items } = await request(
        'Items?Recursive=true&IncludeItemTypes=' + type,
      );
      return Items.length === n ? Items : null;
    });
  }
  return {
    async scan(n) {
      await request('Library/Refresh', {});
      const tracks = await items('Audio', n);
      console.log('Tracks after scan', n);
      return tracks;
    },
    video: async () => {
      const video = (await items('Video', 1))[0];
      await eventually(async () => {
        const { Items } = await request(
          'Items?Recursive=true&Ids=' + video.Id + '&Fields=MediaStreams',
        );
        const tracks = Items[0]?.MediaStreams?.filter(
          (s) => s.Type === 'Subtitle' && s.IsExternal,
        );
        return tracks?.length === 2;
      });
      console.log('Jellyfin detected both external subtitle tracks.');
      return video;
    },
    stream: (kind, item) =>
      request(kind + '/' + item.Id + '/stream?static=true', undefined, true),
  };
}

async function main() {
  assert.equal(process.platform, 'darwin');
  const runtime = resolve(process.env.HOME_RUNTIME);
  const { startHome } = require(join(runtime, 'home.cjs'));
  const dir = await fs.mkdtemp(join(tmpdir(), 'crux-library-'));
  const profile = join(dir, 'store');
  await fs.mkdir(profile);
  let home, state, mount, box;
  async function start() {
    home = await startHome(runtime, profile);
    state = await home.request({ op: 'read', windowed: true });
  }
  async function send(op, value, id = state.rows[0].id) {
    const result = await home.request({
      op,
      value,
      id,
      revision: state.revision,
      windowed: true,
    });
    assert.ifError(result.error);
    if (result.rows) state = result;
    return result.mediaLibrary;
  }
  async function add(name, video = false) {
    const path = join(dir, name);
    const media = video
      ? [
          'testsrc2=size=384x216:rate=24',
          '-t',
          '40',
          '-pix_fmt',
          'yuv420p',
          '-vcodec',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '37',
          '-movflags',
          '+faststart',
        ]
      : ['sine=frequency=400:duration=2'];
    await exec('ffmpeg', [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      ...media,
      path,
    ]);
    const data = await fs.readFile(path);
    await send('inspect', { urls: [pathToFileURL(path).href], folder: false });
    await send('migrate');
    await fs.unlink(path);
    return data;
  }
  try {
    await start();
    const audio = await add('Leaves & waves.wav');
    const video = await add('Reflection.mp4', true);
    const tracks = {
      'Reflection.en.srt':
        '1\n00:00:01,000 --> 00:00:03,000\nA quiet stream.\n',
      'Reflection.fr.vtt':
        'WEBVTT\n\n00:01.000 --> 00:03.000\nUn ruisseau paisible.\n',
    };
    const urls = [];
    for (const [name, text] of Object.entries(tracks)) {
      const path = join(dir, name);
      await fs.writeFile(path, text);
      urls.push(pathToFileURL(path).href);
    }
    await send('inspect', { urls, folder: false });
    await send('migrate');
    for (const url of urls) await fs.unlink(new URL(url));
    const app = 'jellyfin';
    await send('mediaLibrary', {
      app,
      action: 'share',
      folders: ['Music', 'Videos', 'Subtitles'],
      consent: 'current-and-future',
    });
    mount = (await send('mediaLibrary', { app, action: 'mount' })).path;
    assert.ok(mount);
    await home.close();
    home = undefined;
    await start();
    await eventually(
      async () =>
        (await send('mediaLibrary', { app, action: 'status' })).path === mount,
    );
    const mountedVideos = join(mount, 'Videos');
    const mountedNames = await fs.readdir(mountedVideos);
    const stem = mountedNames.find((f) => f.endsWith('.mp4')).slice(0, -4);
    for (const [name, text] of Object.entries(tracks)) {
      assert.equal(
        await fs.readFile(
          join(mountedVideos, stem + name.slice('Reflection'.length)),
          'utf8',
        ),
        text,
      );
    }
    box = (
      await exec('docker', [
        'run',
        '--pull=never',
        '--rm',
        '-d',
        '--network',
        'none',
        '--mount',
        'type=bind,source=' + mount + ',target=/media,readonly',
        image,
      ])
    ).stdout.trim();
    const server = await connect(box);
    const [track] = await server.scan(1);
    assert.ok((await server.stream('Audio', track)).equals(audio));
    await add('New track.wav');
    await server.scan(2);
    const movie = await server.video();
    assert.ok((await server.stream('Videos', movie)).equals(video));
    const id = state.rows.find((row) => row.title === 'New track.wav').id;
    await send('trash', true, id);
    await server.scan(1);
    await send('trash', false, id);
    await server.scan(2);
    const second = await send('mediaLibrary', {
      app: 'player',
      action: 'share',
      folders: ['Videos'],
      consent: 'current-and-future',
    });
    const folder = join(mount, 'Videos');
    const handle = await fs.open(
      join(
        folder,
        (await fs.readdir(folder)).find((s) => s.endsWith('.mp4')),
      ),
      'r',
    );
    try {
      assert.equal(
        (await handle.read(Buffer.alloc(4096), 0, 4096, 0)).bytesRead,
        4096,
      );
      await send('mediaLibrary', { action: 'revoke', app });
      await assert.rejects(handle.read(Buffer.alloc(4096), 0, 4096, 65536));
      await assert.rejects(server.stream('Videos', movie));
    } finally {
      await handle.close().catch(() => {});
    }
    // Revoking Jellyfin must leave a separate player able to seek.
    const files = await fetch(second.url + 'Videos/', {
      method: 'PROPFIND',
      headers: { Depth: '1' },
    });
    const listing = await files.text();
    assert.doesNotMatch(listing, /[.](srt|vtt)</i);
    const path = listing.match(/<D:href>([^<]+[.]mp4)<[/]D:href>/)?.[1];
    assert.ok(path);
    const stream = new URL(path, second.url);
    assert.ok(stream.href.startsWith(second.url));
    await exec('ffmpeg', [
      '-v',
      'error',
      '-xerror',
      '-ss',
      '30',
      '-i',
      stream.href,
      '-frames:v',
      '12',
      '-f',
      'null',
      '-',
    ]).catch(() => {
      throw Error('Independent playback failed');
    });
    await send('mediaLibrary', { app: 'player', action: 'revoke' });
    console.log('Independent FFmpeg seek and decode passed.');
    console.log(
      'Reopen, WAV and MP4 bytes, rescan, Trash, restore and revocation passed.',
    );
  } finally {
    try {
      if (box) await exec('docker', ['rm', '-f', box]);
    } finally {
      await home?.close();
      if (mount && (await fs.stat(mount)).dev !== (await fs.stat(dir)).dev)
        throw Error('Temporary media volume still mounted.');
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
