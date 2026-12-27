// Isolated TV entry points. The device uses only the call UI.
import { build } from 'esbuild';
import { copyFileSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
const [kit, out, mode] = process.argv.slice(2);
if (mode !== undefined && mode !== '--tv-call') throw Error('Unknown TV build');
const calls = mode === '--tv-call';
await build({
  define: { __TV_PROBE__: 'true', __MOBILE_VISIT__: 'false' },
  external: ['/*.ttf', '/mark.png'],
  loader: { '.frag': 'text' },
  entryPoints: [
    calls ? 'apps/home-web/src/tv-call.tsx' : 'apps/home-web/src/visit-tv.tsx',
  ],
  bundle: true,
  jsx: 'automatic',
  minify: true,
  target: 'es2022',
  outfile: join(out, 'visit.js'),
});
copyFileSync(join(kit, 'runtime/web/face.ttf'), join(out, 'face.ttf'));
writeFileSync(
  join(out, 'visit.html'),
  `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Visit family</title>
<link rel="stylesheet" href="visit.css">
<script defer src="visit.js"></script>
</head>
<body><div id="visit"></div></body>
</html>`,
);

if (
  /\/api\/|sessionStorage|localStorage|createObjectURL|clipboard\.writeText/.test(
    readFileSync(join(out, 'visit.js'), 'utf8'),
  )
)
  throw Error('Unexpected personal Home feature in the isolated TV bundle');
