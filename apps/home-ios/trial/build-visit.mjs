// Bundle only the isolated call client, never the Home owner web app.
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

const root = resolve(process.argv[2]);
import { writeForest } from '../../home-scene/forest.mjs';
const target = process.argv[3];
writeForest(target);
const { build } = createRequire(join(root, 'package.json'))('esbuild');
const { outputFiles } = await build({
  absWorkingDir: root,
  define: { __TV_PROBE__: 'true', __MOBILE_VISIT__: 'true' },
  external: ['/*.ttf', '/mark.png'],
  loader: { '.frag': 'text' },
  entryPoints: ['apps/home-web/src/tv-call.tsx'],
  bundle: true,
  jsx: 'automatic',
  minify: true,
  target: 'safari17',
  write: false,
  outfile: 'visit.js',
});
const source = (type) =>
  outputFiles.find((file) => file.path.endsWith(type)).text;
const app = source('.js');
if (
  /\/api\/|sessionStorage|localStorage|clipboard\.writeText|<\/script/i.test(
    app,
  )
)
  throw Error('Unexpected content in the isolated visit bundle');
const fonts = join(root, 'packages/garden-ui/fonts');
copyFileSync(join(fonts, 'Outfit-OFL.txt'), join(target, 'Outfit-OFL.txt'));
const font = readFileSync(join(fonts, 'Outfit-Regular.woff2')).toString(
  'base64',
);
const css = source('.css')
  .replace('/face.ttf', 'data:font/woff2;base64,' + font)
  .replace('/title.ttf', 'data:,')
  .replace('/mark.png', 'data:,');
const script =
  readFileSync(new URL('./visit-bridge.js', import.meta.url), 'utf8') + app;
const hash = createHash('sha256').update(script).digest('base64');
writeFileSync(
  join(target, 'visit.html'),
  `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; img-src blob: data:; media-src blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Visit family</title><style>${css}</style>
</head><body><div id="visit"></div><script>${script}</script></body></html>`,
);
