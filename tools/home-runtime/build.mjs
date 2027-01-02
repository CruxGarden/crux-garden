// Built once on the source runner. CMake installs the target's native addon.
import { writeForest } from '../../apps/home-scene/forest.mjs';
import { build } from 'esbuild';
import { writeReaderSamples } from './reader-samples.mjs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  rmSync,
  cpSync,
  readFileSync,
  realpathSync,
  readdirSync,
  existsSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
const kit = resolve(process.argv[2]);
const out = join(kit, 'runtime');
const web = join(out, 'web');
const modules = join(import.meta.dirname, 'node_modules');
const api = join(modules, '@cruxgarden/local-api');
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const provenance = readJson(join(api, 'provenance.json'));
if (provenance.sourceRevision !== 'e87d11bc89b38d5231ece236154d48337e9c7dce')
  throw Error('Unexpected local API revision');
mkdirSync(web, { recursive: true });
await writeReaderSamples(kit);
cpSync(join(api, 'provenance.json'), join(out, 'provenance.json'));
const common = {
  platform: 'node',
  target: 'node22',
  bundle: true,
  keepNames: true,
  metafile: true,
};
// Temporary Home extension to the pinned local API. Patch private copies
// only, retaining the package's imports and original dependency provenance.
const patches = [
  'membership-target.patch',
  'read-head.patch',
  'batch-trash.patch',
  'stream-import.patch',
  'dropbox-page.patch',
].map((name) => join(import.meta.dirname, name));
const scratch = mkdtempSync(join(tmpdir(), 'home-runtime-'));
const overrides = new Map();
try {
  for (const name of [
    'garden-membership.repository.js',
    'file-content.repository.js',
    'file-content.service.js',
    'graph-runtime.js',
    'file-manifest.js',
    'crux-lifecycle.repository.js',
    'crux-lifecycle.service.js',
  ]) {
    // esbuild resolves linked packages before calling the loader. Match
    // its source identity even when node_modules is outside the checkout.
    const file = realpathSync(join(api, 'dist/src/local', name));
    if (
      createHash('sha256').update(readFileSync(file)).digest('hex') !==
      provenance.files['src/local/' + name]
    )
      throw Error('Local API source changed: ' + name);
    cpSync(file, join(scratch, name));
    overrides.set(file, join(scratch, name));
  }
  for (const patch of patches)
    execFileSync('git', ['apply', '--no-index', patch], { cwd: scratch });
  for (const [file, copy] of overrides)
    overrides.set(file, readFileSync(copy, 'utf8'));
  for (const patch of patches) cpSync(patch, join(out, basename(patch)));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
const unapplied = new Set(overrides.keys());
const backend = await build({
  plugins: [
    {
      name: 'home-local-api',
      setup(builder) {
        builder.onLoad(
          {
            filter:
              /((crux-lifecycle|file-content)\.(repository|service)|garden-membership\.repository|graph-runtime|file-manifest)\.js$/,
          },
          ({ path }) => {
            const file = realpathSync(path);
            if (!overrides.has(file)) return;
            unapplied.delete(file);
            return { contents: overrides.get(file), loader: 'js' };
          },
        );
      },
    },
  ],
  ...common,
  entryPoints: [join(api, 'dist/src/local/index.js')],
  outfile: join(out, 'index.js'),
  external: [
    'better-sqlite3',
    '@nestjs/microservices',
    '@nestjs/platform-express',
    '@nestjs/websockets',
    'class-transformer',
    'mariadb',
    'mysql',
    'mysql2',
    'oracledb',
    'sqlite3',
    'tedious',
  ],
});
if (unapplied.size)
  throw Error(
    'Home API patches missing from bundle: ' +
      [...unapplied].map((file) => basename(file)).join(', '),
  );
const service = await build({
  ...common,
  nodePaths: [modules],
  entryPoints: [
    'apps/home-desktop/garden-view/home.cjs',
    'apps/home-desktop/garden-view/atlas-worker.cjs',
    'apps/home-desktop/garden-view/office-worker.cjs',
    'apps/home-desktop/garden-view/home-vault-worker.cjs',
  ],
  outdir: out,
  outExtension: { '.js': '.cjs' },
  external: ['better-sqlite3'],
});
const sqlite = 'node_modules/better-sqlite3';
for (const name of ['lib', 'prebuilds', 'LICENSE', 'package.json'])
  cpSync(join(import.meta.dirname, sqlite, name), join(out, sqlite, name), {
    recursive: true,
  });
const client = await build({
  external: ['/*.ttf', '/mark.png'],
  loader: { '.frag': 'text' },
  entryPoints: {
    home: 'apps/home-web/src/main.tsx',
    display: 'apps/home-web/src/visit-display.tsx',
  },
  bundle: true,
  metafile: true,
  jsx: 'automatic',
  minify: true,
  target: 'es2022',
  outdir: web,
});
if (
  /\/api\/|sessionStorage|localStorage|getUserMedia|RTCPeerConnection/.test(
    readFileSync(join(web, 'display.js'), 'utf8'),
  )
)
  throw Error('Unexpected owner or media capability in the visit display');
writeFileSync(join(web, 'display.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Visit</title><link rel="stylesheet" href="/home.css">
<script defer src="/display.js"></script></head>
<body><main class="call-screen"></main><div id="display"></div></body></html>`);
writeForest(web);
cpSync('apps/home-web/index.html', join(web, 'index.html'));
cpSync(join(kit, 'tv/mark.png'), join(web, 'mark.png'));
const fonts = join(kit, 'plasma-src/plasma-native/qml/fonts');
cpSync(join(fonts, 'Outfit-Regular.ttf'), join(web, 'face.ttf'));
cpSync(join(fonts, 'CormorantGaramond-Latin.ttf'), join(web, 'title.ttf'));
const packages = new Set([api, join(modules, 'better-sqlite3')]);
for (const meta of [backend.metafile, service.metafile, client.metafile]) {
  for (const file of Object.keys(meta.inputs)) {
    let dir = dirname(resolve(file));
    while (
      dir !== dirname(dir) &&
      basename(dirname(dir)) !== 'node_modules' &&
      !basename(dirname(dir)).startsWith('@')
    )
      dir = dirname(dir);
    if (existsSync(join(dir, 'package.json'))) packages.add(dir);
  }
}
// The published LiveKit browser module already bundles dependencies.
// esbuild sees just the module. Its upstream source map records the exact
// releases that were folded into it, even when npm resolves newer versions.
const embedded = new Map();
const browserMap = readJson(
  'node_modules/livekit-client/dist/livekit-client.esm.mjs.map',
);
for (const source of browserMap.sources) {
  if (!source.includes('node_modules/')) continue;
  const match = source.match(
    /\/\.pnpm\/((?:@[\w-]+\+)?[\w-]+)@(\d+\.\d+\.\d+)\/node_modules\//,
  );
  if (!match) throw Error('Review the LiveKit browser source map');
  const dir = resolve('node_modules', match[1].replace('+', '/'));
  if (embedded.has(dir) && embedded.get(dir) !== match[2])
    throw Error('Multiple embedded versions of ' + match[1]);
  embedded.set(dir, match[2]);
  packages.add(dir);
}
if (embedded.size !== 9) throw Error('Review embedded LiveKit dependencies');
// These MIT license files were compared byte-for-byte with the original
// npm tarballs. Fail on a change instead of attributing a different release.
const identical = new Map([
  [
    'jose@6.2.17',
    '8078b0829d6c3e9ecde2f003e1966e4cad3efc6e7a640efbab0313cc166b1af1',
  ],
  [
    'sdp@3.2.2',
    '798e82590af6a84bfbde3d6bb0fb9162c519edf16122404fea00acefdc55cbd9',
  ],
]);
const notices = new Set();
for (const dir of packages) {
  const { name, version, license } = readJson(join(dir, 'package.json'));
  const files = readdirSync(dir).filter((f) =>
    /^(licen[cs]e|notice|copying)([.-]|$)/i.test(f),
  );
  const texts = files.map((file) => readFileSync(join(dir, file), 'utf8'));
  if (
    !texts.length &&
    name === '@bufbuild/protobuf' &&
    version === '1.10.1' &&
    license === '(Apache-2.0 AND BSD-3-Clause)'
  ) {
    // This release ships both notices in source headers only. Include the
    // complete Apache terms alongside Buf's notice and Google's BSD terms.
    const notice = (file) =>
      readFileSync(join(dir, 'dist/esm', file), 'utf8')
        .match(/^(?:\/\/[^\n]*\n)+/)?.[0]
        .replace(/^\/\/ ?/gm, '');
    const buf = notice('index.js');
    const google = notice('google/varint.js');
    const apache = readFileSync(
      join(modules, 'livekit-server-sdk', 'LICENSE'),
      'utf8',
    );
    if (
      !buf?.includes('Buf Technologies') ||
      !google?.includes('Copyright 2008 Google') ||
      !google.includes('EVEN IF ADVISED') ||
      !apache.includes('END OF TERMS AND CONDITIONS')
    )
      throw Error('Missing protobuf runtime notices');
    texts.push(buf, apache, google);
  }
  if (!texts.length && ['pg-types', 'pgpass', 'isarray'].includes(name)) {
    const readme = readFileSync(join(dir, 'README.md'), 'utf8');
    const start = readme.search(/^## License/im);
    if (start === -1) throw Error('Missing license in ' + name);
    texts.push(readme.slice(start));
  }
  if (!texts.length && name === 'format-link-header' && license === 'MIT') {
    // The npm artifact only declares the MIT identifier and author.
    const mit = readFileSync('LICENSE', 'utf8');
    texts.push(
      'Author: Jonathan Samines\n' +
        mit.slice(mit.indexOf('Permission is hereby')),
    );
  }
  if (!texts.length) throw Error('Missing third party notices: ' + name);
  const shipped = embedded.get(dir) ?? version;
  if (
    shipped !== version &&
    (license !== 'MIT' ||
      createHash('sha256').update(texts.join('\n')).digest('hex') !==
        identical.get(name + '@' + shipped))
  )
    throw Error('Review the embedded notice for ' + name);
  notices.add(
    [name + ' ' + shipped + ' (' + license + ')', ...texts].join('\n'),
  );
}
writeFileSync(
  join(out, 'ThirdPartyNotices.txt'),
  [...notices].sort().join('\n\n'),
);
