// Packs admin-dashboard/ into mobile/console-dist/ for deployment.
//
// The console runs unpacked everywhere else. It is packed here for two reasons:
// - The host refuses a visitor after about 110 requests in a few seconds, and
//   counts everyone behind one address together. Unpacked, a visit is 37
//   requests, so three people on the same Wi-Fi could lock each other out.
// - The host lets browsers keep a script for an hour. A name taken from the
//   content means a page never runs with a script from an earlier deploy.
//
//   node build-console.mjs

import { build } from 'esbuild';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FROM = join(ROOT, 'admin-dashboard');
const TO = join(ROOT, 'mobile', 'console-dist');

const options = { absWorkingDir: FROM, bundle: true, outdir: TO, entryNames: '[name]-[hash]', metafile: true, charset: 'utf8', logLevel: 'warning' };
/** The built name of the file that `entry` became. */
const builtName = (result, entry) =>
  basename(Object.entries(result.metafile.outputs).find(([, o]) => o.entryPoint === entry)[0]);

await rm(TO, { recursive: true, force: true }); // only ever holds what this script made
await mkdir(TO, { recursive: true });

// The demo becomes a file of its own, so only its visitors download it.
const scripts = await build({
  ...options, entryPoints: ['app.js'], format: 'esm', target: 'es2022', splitting: true, chunkNames: '[name]-[hash]', external: ['https://*'],
});

const LINK = /<link rel="stylesheet" href="(css\/[\w-]+\.css)">\n?/g;
const SCRIPT = '<script type="module" src="app.js"></script>';

for (const page of ['index.html', 'confirmed.html']) {
  let html = (await readFile(join(FROM, page), 'utf8')).replaceAll('\r\n', '\n');
  const sheets = [...html.matchAll(LINK)].map((m) => m[1]);
  if (sheets.length === 0) throw new Error(`${page} names no stylesheet from css/`);

  // One stylesheet per page, its parts in the order the page lists them.
  const name = page.replace('.html', '');
  const css = await build({
    ...options, entryNames: `${name}-[hash]`, stdin: { contents: sheets.map((s) => `@import "./${s}";`).join('\n'), resolveDir: FROM, loader: 'css', sourcefile: `${name}.css` },
  });
  const [built] = Object.keys(css.metafile.outputs);
  let first = true;
  html = html.replace(LINK, () => {
    if (!first) return '';
    first = false;
    return `<link rel="stylesheet" href="${basename(built)}">\n`;
  });

  if (page === 'index.html') {
    if (!html.includes(SCRIPT)) throw new Error('index.html does not load app.js as expected');
    html = html.replace(SCRIPT, `<script type="module" src="${builtName(scripts, 'app.js')}"></script>`);
  }
  await writeFile(join(TO, page), html);
}

// The project's address and public key: per machine, so never in git.
await copyFile(join(FROM, 'config.js'), join(TO, 'config.js')).catch(() => {
  throw new Error('admin-dashboard/config.js is missing. Copy config.example.js and fill it in.');
});

console.log(`Packed into ${TO}`);
