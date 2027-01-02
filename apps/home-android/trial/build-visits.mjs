import { build } from 'esbuild';
import { copyFileSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { writeForest } from '../../home-scene/forest.mjs';
const out = process.argv[2];
writeForest(out);
await build({
  define: { __TV_PROBE__: 'true', __MOBILE_VISIT__: 'true' },
  external: ['/*.ttf', '/mark.png'],
  loader: { '.frag': 'text' },
  entryPoints: ['apps/home-web/src/tv-call.tsx'],
  bundle: true,
  jsx: 'automatic',
  minify: true,
  target: 'es2022',
  outfile: join(out, 'visit.js'),
});
if (/\/api\/|sessionStorage|localStorage|clipboard\.writeText/.test(readFileSync(join(out, 'visit.js'), 'utf8')))
  throw Error('Unexpected personal Home feature in the isolated visit bundle');
copyFileSync('packages/garden-ui/fonts/CormorantGaramond-Latin.woff2', join(out, 'title.ttf'));
copyFileSync('packages/garden-ui/fonts/CormorantGaramond-OFL.txt', join(out, 'CormorantGaramond-OFL.txt'));
copyFileSync('packages/garden-ui/fonts/Outfit-Regular.woff2', join(out, 'face.ttf'));
copyFileSync('packages/garden-ui/fonts/Outfit-OFL.txt', join(out, 'Outfit-OFL.txt'));
copyFileSync('apps/home-android/trial/visit-bridge.js', join(out, 'bridge.js'));
writeFileSync(join(out, 'visit.html'), `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Visit family</title>
<link rel="stylesheet" href="visit.css">
<script defer src="bridge.js"></script>
<script defer src="visit.js"></script>
</head>
<body><div id="visit"></div></body></html>`);
