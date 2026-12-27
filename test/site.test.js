import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile, mkdtemp, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSite } from '../scripts/build-site.mjs';

const read = (/** @type {string} */ p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8');

const BLOCKED_BOTS = [
  'GPTBot', 'meta-externalagent', 'meta-webindexer', 'FacebookBot', 'CCBot',
  'ClaudeBot', 'anthropic-ai', 'Bytespider', 'Amazonbot', 'Applebot-Extended',
  'Google-Extended', 'cohere-ai', 'Diffbot', 'ImagesiftBot', 'omgili',
];

test('robots.txt blocks AI training crawlers by name and query-string URLs for everyone', async () => {
  const robots = await read('site/robots.txt');
  const [blocked, rest] = robots.split('User-agent: *');
  for (const bot of BLOCKED_BOTS) assert.match(blocked, new RegExp(`^User-agent: ${bot}$`, 'm'), bot);
  assert.match(blocked, /^Disallow: \/$/m);
  assert.match(rest, /^Disallow: \/\*\?$/m);
  assert.match(rest, /^Sitemap: https:\/\/kitchen\.bhanusadhu\.com\/sitemap\.xml$/m);
});

test('llms.txt only mentions commands kitchen really has', async () => {
  const llms = await read('site/llms.txt');
  const cli = await read('src/cli.js');
  const commands = new Set([...cli.matchAll(/case '([a-z-]+)':/g)].map((m) => m[1]));
  const used = [...llms.matchAll(/`kitchen ([a-z-]+)/g)].map((m) => m[1]);
  assert.ok(used.length >= 5);
  for (const c of used) assert.ok(commands.has(c), `llms.txt mentions "kitchen ${c}"`);
});

test('the site build ships the browser core and a sitemap', async () => {
  const out = await mkdtemp(join(tmpdir(), 'kitchen-site-'));
  try {
    const { pages } = await buildSite(join(out, 'dist'));
    assert.ok(pages.includes(''));
    const files = await readdir(join(out, 'dist'));
    for (const f of ['robots.txt', 'llms.txt', 'sitemap.xml', 'core']) assert.ok(files.includes(f), f);
    const core = await readdir(join(out, 'dist', 'core'));
    assert.ok(core.includes('relay.js') && core.includes('mock-adapter.js'));
    const sitemap = await readFile(join(out, 'dist', 'sitemap.xml'), 'utf8');
    assert.match(sitemap, /<loc>https:\/\/kitchen\.bhanusadhu\.com\/<\/loc>/);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

test('vercel.json sends security headers and builds without dependencies', async () => {
  const cfg = JSON.parse(await read('vercel.json'));
  assert.equal(cfg.buildCommand, 'node scripts/build-site.mjs');
  const all = cfg.headers.find((/** @type {any} */ h) => h.source === '/(.*)').headers.map((/** @type {any} */ h) => h.key);
  for (const k of ['Content-Security-Policy', 'X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy']) assert.ok(all.includes(k), k);
});

test('every file the page asks for is in the build', async () => {
  const out = await mkdtemp(join(tmpdir(), 'kitchen-site-'));
  try {
    await buildSite(out);
    const html = await readFile(join(out, 'index.html'), 'utf8');
    const wanted = new Set([...html.matchAll(/(?:href|src)="(\/[^"#]+)"/g)].map((m) => m[1]));
    for (const path of [...wanted].filter((p) => p.endsWith('.css'))) for (const m of (await readFile(join(out, path), 'utf8')).matchAll(/url\('(\/[^']+)'\)/g)) wanted.add(m[1]);
    for (const m of html.matchAll(/https:\/\/kitchen\.bhanusadhu\.com(\/[\w./-]+)"/g)) wanted.add(m[1]);
    // Scripts bring in more scripts.
    for (const path of wanted) {
      if (!path.endsWith('.js')) continue;
      const src = await readFile(join(out, path), 'utf8');
      for (const m of src.matchAll(/^\s*(?:import|export)\s[^'"]*?from\s+'([^']+)'/gm)) wanted.add(new URL(m[1], `http://x${path}`).pathname);
    }
    for (const path of ['/letters.js', '/looks/board.js', '/board.css', '/poster.js', '/made-up.js', '/core/heat.js', '/core/relay.js', '/fonts/mona-sans.woff2', '/poster.png', '/og.jpg']) assert.ok(wanted.has(path), `${path} is not in ${[...wanted].join(' ')}`);
    for (const path of wanted) await assert.doesNotReject(access(join(out, path)), path);
    // Links inside the page lead somewhere.
    for (const m of html.matchAll(/href="#([\w-]+)"/g)) assert.match(html, new RegExp(`id="${m[1]}"`), m[1]);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});
