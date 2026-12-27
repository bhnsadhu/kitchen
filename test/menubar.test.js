// The menu bar icon: what it says, how Kitchen feeds it, and what macOS draws.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countStates, sortCards } from '../src/core/board.js';
import { menuBar } from '../src/core/menubar.js';
import { hasMenuBar, openMenuBar } from '../src/node/menubar.js';

const NOW = Date.parse('2026-01-15T12:00:00Z');
const MIN = 60_000;
const script = new URL('../src/mac/menubar.js', import.meta.url);

/** @param {any} o @returns {any} */
const card = (o) => ({ id: `claude-code:${o.project}`, kind: 'chat', tool: 'claude-code', state: 'cooking', reason: 'working', line: 'Editing server.js', startedAt: NOW - 60 * MIN, turnStartedAt: NOW - 12 * MIN, updatedAt: NOW - 4 * MIN, ...o });
/** @param {any[]} cards */
const board = (...cards) => ({ counts: countStates(cards), cards: sortCards(cards) });
/** The menu as plain lines. @param {any[]} cards */
const lines = (...cards) => menuBar(board(...cards), NOW).rows.map((/** @type {any} */ r) => (r.gap ? '-' : r.head ? `# ${r.head}` : [r.id, r.title, r.note].filter(Boolean).join(' | ')));

test('the menu lists who needs you, then who is cooking', () => {
  const m = menuBar(board(card({ project: 'web' }), card({ project: 'api', tool: 'codex', state: 'needs-you', reason: 'question', line: 'Card, or store credit?' }), card({ project: 'old', state: 'unfinished' }), card({ project: 'gone', state: 'done' })), NOW);
  assert.deepEqual([m.lit, m.waiting, m.label], [1, 1, 'Kitchen: 1 needs you, 1 cooking']);
  assert.deepEqual(m.rows, [
    { head: 'Needs you' },
    { id: 'claude-code:api', title: 'api', note: 'Card, or store credit?', who: 'Codex', color: '#2ee6b6' },
    { head: 'Cooking' },
    { id: 'claude-code:web', title: 'web', note: 'Editing server.js, 12 min', who: 'Claude Code', color: '#ff8a4c' },
    { gap: true },
    { id: 'page', title: 'Open Kitchen', note: '1 unfinished' },
    { gap: true },
    { id: 'quit', title: 'Close Kitchen' },
  ]);
});

test('nothing cooking says so', () => {
  assert.deepEqual(lines(), ['# Nothing cooking', '-', 'page | Open Kitchen', '-', 'quit | Close Kitchen']);
  assert.equal(menuBar(board(), NOW).label, 'Kitchen: nothing cooking');
});

test('a plan or a permission says what it waits for, not the last thing the agent wrote', () => {
  const said = 'I changed three files. Next I would like to run the tests.';
  assert.deepEqual(lines(card({ project: 'a', state: 'needs-you', reason: 'plan', line: said }), card({ project: 'b', state: 'needs-you', reason: 'approval', line: said })).slice(1, 3), ['claude-code:a | a | Wants you to approve its plan', 'claude-code:b | b | Waiting for your OK']);
});

test('a busy day stays short: three bars, six rows, one line each', () => {
  const many = Array.from({ length: 9 }, (_, i) => card({ project: `p${i}`, line: 'Reading every file in the project to find out where it goes wrong' }));
  const m = menuBar(board(...many), NOW);
  assert.equal(m.lit, 3);
  const rows = lines(...many);
  assert.equal(rows.filter((r) => r.startsWith('claude-code:')).length, 6);
  assert.ok(rows.includes('page | 3 more'));
  assert.match(rows[1], /\| Reading every file in the project to find out where it goes…, 12 min$/);
});

test('closing says when it would stop a task', () => {
  const task = (/** @type {string} */ project) => card({ id: `task:${project}`, project, kind: 'task' });
  assert.equal(lines(task('a')).at(-1), 'quit | Close Kitchen and stop its task');
  assert.equal(lines(task('a'), task('b')).at(-1), 'quit | Close Kitchen and stop 2 tasks');
});

test('only a Mac with someone in front of it gets the icon', () => {
  assert.deepEqual([hasMenuBar({}, 'darwin'), hasMenuBar({ SSH_CONNECTION: '1.2.3.4 5 6 7' }, 'darwin'), hasMenuBar({}, 'linux'), hasMenuBar({}, 'win32')], [true, false, false, false]);
});

test('Kitchen sends the menu when it changes, and hears what was clicked', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'kitchen-menubar-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // Stands in for the Mac script: writes down each line, and clicks the first row it can.
  const fake = join(dir, 'fake.mjs');
  const log = join(dir, 'log');
  await writeFile(fake, `import { appendFileSync } from 'node:fs'; import { createInterface } from 'node:readline';
    createInterface({ input: process.stdin }).on('line', (l) => { appendFileSync(${JSON.stringify(log)}, l + '\\n'); console.log(JSON.parse(l).rows.find((r) => r.id).id); }).on('close', () => appendFileSync(${JSON.stringify(log)}, 'closed'));`);
  /** @type {(id: string) => void} */
  let clicked = () => {};
  const click = () => new Promise((r) => (clicked = r));
  const bar = openMenuBar({ pick: (id) => clicked(id), command: [process.execPath, [fake]] });
  const now = Date.now();
  const first = board(card({ project: 'café 🔥', turnStartedAt: now - 5 * MIN }));
  let next = click();
  bar.show(first);
  assert.equal(await next, 'claude-code:café 🔥');
  bar.show(structuredClone(first));
  next = click();
  bar.show(board(card({ project: 'web', turnStartedAt: now - 5 * MIN })));
  assert.equal(await next, 'claude-code:web');
  bar.close();
  bar.show(first);
  let written = '';
  while (!written.endsWith('closed')) {
    await new Promise((r) => setTimeout(r, 10));
    written = await readFile(log, 'utf8');
  }
  assert.equal(written.trim().split('\n').length, 3, 'two menus and the goodbye: the same board is not sent twice');
  assert.match(written, /caf\\u00e9 \\ud83d\\udd25/, 'plain ASCII on the wire');
});

test('a menu bar that fails never takes Kitchen with it', async () => {
  for (const command of /** @type {[string, string[]][]} */ ([['/no/such/program', []], [process.execPath, ['-e', 'process.exit(3)']]])) {
    const bar = openMenuBar({ pick: () => assert.fail('nothing was clicked'), command });
    for (let i = 0; i < 8; i++) {
      bar.show(board(card({ project: `p${i}` })));
      await new Promise((r) => setTimeout(r, 25));
    }
    bar.close();
  }
});

test('"Close Kitchen" ends the program, even with the page open', { skip: process.platform !== 'darwin' && 'needs a Mac', timeout: 10_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'kitchen-menubar-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // Stands in for the Mac script: clicks "Close Kitchen" once the file is there.
  const click = join(dir, 'click');
  const icon = [process.execPath, ['-e', `const t = setInterval(() => require('fs').existsSync(process.argv[1]) && (clearInterval(t), console.log('quit')), 20); process.stdin.resume().on('end', () => process.exit());`, click]];
  const from = (/** @type {string} */ path) => JSON.stringify(new URL(path, import.meta.url).href);
  const program = `import { openApp } from ${from('../src/node/app.js')}; import { startServer } from ${from('../src/node/server.js')};
    await startServer(openApp({ cwd: ${JSON.stringify(dir)} }), { port: 0, open: false, menuBar: true, icon: ${JSON.stringify(icon)} });`;
  // Its own empty log folders, so nothing here reads your real chats.
  const env = { ...process.env, SSH_CONNECTION: '', KITCHEN_HOME: join(dir, 'home'), CLAUDE_CONFIG_DIR: join(dir, 'claude'), CODEX_HOME: join(dir, 'codex') };
  const kitchen = spawn(process.execPath, ['--input-type=module', '-e', program], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => kitchen.kill('SIGKILL'));
  const exit = once(kitchen, 'exit');
  let said = '';
  kitchen.stdout.on('data', (d) => (said += d));
  while (!/\?t=\S+\s/.test(said)) await new Promise((r) => setTimeout(r, 10));
  const link = new URL(/** @type {RegExpMatchArray} */ (said.match(/http:\S+/))[0]);
  const page = await fetch(new URL('/api/events', link), { headers: { authorization: `Bearer ${link.searchParams.get('t')}` } });
  assert.equal(page.status, 200);
  await writeFile(click, '');
  assert.deepEqual(await exit, [0, null]);
  assert.match(await page.text(), /^event: hello$/m, 'the page heard the goodbye, not a dropped line');
});

test('the website shows the icon the Mac script draws', async () => {
  const [page, mac] = await Promise.all([readFile(new URL('../site/index.html', import.meta.url), 'utf8'), readFile(script, 'utf8')]);
  const icon = /** @type {RegExpMatchArray} */ (page.match(/id="in-bar"[\s\S]*?<\/svg>/))[0];
  const paths = [...icon.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(paths.length, 4, 'three bars and the chevron');
  for (const d of paths) assert.ok(mac.includes(`'${d}'`), d);
});

test('the mark is the same K everywhere', async () => {
  const [icon, ...rest] = await Promise.all(['ui/icon.svg', 'ui/index.html', 'site/index.html', 'ui/poster.js'].map((p) => readFile(new URL(`../${p}`, import.meta.url), 'utf8')));
  const paths = [...icon.matchAll(/ d="([^"]+)"/g)].map((m) => m[1]).slice(1);
  assert.equal(paths.length, 2, 'a cursor and a chevron, after the black behind them');
  for (const file of rest) for (const d of paths) assert.ok(file.includes(d), d);
});

test('the Mac script quits when Kitchen does', { skip: process.platform !== 'darwin' && 'needs a Mac', timeout: 10_000 }, async () => {
  // Nothing was sent, so nothing shows.
  const mac = spawn('/usr/bin/osascript', ['-l', 'JavaScript', fileURLToPath(script)], { stdio: ['pipe', 'ignore', 'inherit'] });
  mac.stdin.end();
  assert.deepEqual(await once(mac, 'exit'), [0, null]);
});

test('macOS builds the icon and the menu', { skip: process.platform !== 'darwin' && 'needs a Mac' }, async () => {
  const menu = menuBar(board(card({ project: 'café' }), card({ project: 'api', state: 'needs-you', reason: 'plan' })), NOW);
  // The script's own functions, with a run() that reports instead of showing anything.
  const probe = `${await readFile(script, 'utf8')}
    function run([json]) {
      $.NSApplication.sharedApplication;
      const m = JSON.parse(json);
      const menu = $.NSMenu.alloc.init;
      fill(menu, m.rows, null);
      const rows = [];
      for (let i = 0; i < menu.numberOfItems; i++) {
        const it = menu.itemAtIndex(i);
        rows.push(it.isSeparatorItem ? '-' : [it.title.js, it.image.isNil() ? '' : it.toolTip.js, it.isEnabled ? it.representedObject.js : 'heading'].filter(Boolean).join(' | '));
      }
      const sizes = [[0, 0], [3, 0], [1, 2], [3, 12]].map(([lit, waiting]) => { const i = icon(lit, waiting); return [i.size.width, i.size.height, i.isTemplate]; });
      // How solid each bar, the first one first, the chevron and the gap between two bars are, with 0 to 3 lit.
      const see = (image, spots) => { const px = image.representations.objectAtIndex(0); return spots.map(([x, y]) => +px.colorAtXY(x, y).alphaComponent.toFixed(1)); };
      const solid = [0, 1, 2, 3].map((lit) => see(icon(lit, 0), [[23, 8], [13, 18], [3, 18], [34, 18], [18, 18]]));
      // The number is cut out of a solid block.
      const block = icon(1, 1).representations.objectAtIndex(0);
      let [full, holes] = [0, 0];
      for (let x = 54; x < 82; x++) for (let y = 4; y < 32; y++) block.colorAtXY(x, y).alphaComponent > 0.9 ? full++ : holes++;
      return JSON.stringify({ rows, sizes, solid, full, holes });
    }`;
  const got = JSON.parse(execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', probe, JSON.stringify(menu)], { encoding: 'utf8' }));
  const plain = got.rows.map((/** @type {string} */ r) => r.replace(/: .*? \|/, ' |'));
  assert.deepEqual(plain, ['Needs you | heading', 'api | Claude Code | claude-code:api', 'Cooking | heading', 'café | Claude Code | claude-code:café', '-', 'Open Kitchen | page', '-', 'Close Kitchen | quit']);
  assert.deepEqual(got.solid, [[0.3, 0.3, 0.3, 1, 0], [1, 0.3, 0.3, 1, 0], [1, 1, 0.3, 1, 0], [1, 1, 1, 1, 0]], 'a bar lights for each agent');
  assert.ok(got.holes > 50 && got.full > got.holes * 3, `${got.full} solid, ${got.holes} not`);
  const widths = got.sizes.map((/** @type {any[]} */ s) => s[0]);
  assert.deepEqual(got.sizes.map((/** @type {any[]} */ s) => s.slice(1)), Array(4).fill([18, true]));
  assert.ok(widths[0] === widths[1] && widths[1] < widths[2] && widths[2] < widths[3], widths.join(' '));
});
