import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp } from '../src/node/app.js';
import { createBoard, projectStore, resumeCommand } from '../src/node/board.js';

const ID = '11111111-2222-4333-8444-555555555555';

/** @param {import('node:test').TestContext} t @param {(home: string) => any[]} sessions */
async function setup(t, sessions) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'kitchen-board-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // Temp folders are hidden from the board, except inside Kitchen's own home.
  const home = join(dir, 'home');
  const repo = join(home, 'code', 'app');
  await mkdir(join(repo, 'src'), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: repo });
  /** @type {string[][]} */
  const launched = [];
  const found = sessions(home);
  const board = createBoard(openApp({ cwd: dir, env: { HOME: dir, PATH: process.env.PATH, KITCHEN_HOME: home } }), {
    scan: { claude: async () => ({ found: true, sessions: found }), codex: async () => ({ found: false, sessions: [] }) },
    launch: (cmd, args) => launched.push([cmd, ...args]),
  });
  return { dir, home, repo, board, launched, found };
}

/** @param {any} o */
const chat = (o) => ({
  tool: 'claude-code', sessionId: ID, title: 'Fix it', startDir: '', dir: '', app: 'vscode', startedAt: Date.now() - 9000, updatedAt: Date.now() - 5000, turnStartedAt: Date.now() - 8000,
  running: false, waitingOn: null, limit: null, interrupted: false, unfinished: false, lastText: 'Done.', lastPrompt: 'Fix', doing: '', firstPrompt: 'Fix', path: '/nope', ...o,
});

test('a chat in a subfolder shows under its project, with git state', async (t) => {
  const { board, repo, home } = await setup(t, (home) => [chat({ startDir: join(home, 'code/app'), dir: join(home, 'code/app/src'), lastText: 'Key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789 ok.' })]);
  await writeFile(join(repo, 'new.txt'), 'x');
  const s = await board.snapshot();
  assert.deepEqual([s.cards[0].project, s.cards[0].path, s.cards[0].state], ['app', repo, 'done']);
  assert.equal(s.cards[0].git?.branch, 'main');
  assert.equal(s.cards[0].git?.dirty, 1);
  assert.doesNotMatch(JSON.stringify(s), /sk-ant-api03/, 'secrets never reach the page');
  assert.equal(board.hasProject(repo), true);
  assert.equal(board.hasProject(home), false);
});

test('temp folders, old finished chats and Kitchen’s own relay chats stay off the board', async (t) => {
  const { board } = await setup(t, (home) => {
    const app = { startDir: join(home, 'code/app'), dir: join(home, 'code/app') };
    return [
      chat({ sessionId: 'a', startDir: '/tmp/x', dir: '/tmp/x' }),
      chat({ sessionId: 'b', ...app, updatedAt: Date.now() - 20 * 86_400_000 }),
      chat({ sessionId: 'c', ...app, firstPrompt: '# Kitchen relay: step 1 of 3 (plan)' }),
      chat({ sessionId: 'd', startDir: '/gone/away', dir: '/gone/away' }),
      chat({ sessionId: 'e', startDir: '/gone/away', dir: '/gone/away', unfinished: true }),
    ];
  });
  const s = await board.snapshot();
  assert.deepEqual(s.cards.map((c) => [c.id, c.folderGone]), [['claude-code:e', true]], 'unfinished work is kept even if its folder moved');
  assert.equal(s.hidden, 3);
});

test('a chat can be opened while the board is looking again', async (t) => {
  const { board, home, found, launched } = await setup(t, (home) => [chat({ startDir: join(home, 'code/app'), dir: join(home, 'code/app') })]);
  await board.snapshot();
  // A project it hasn't seen comes first, so this look has to wait for git.
  const other = join(home, 'code', 'other');
  await mkdir(other);
  execFileSync('git', ['init', '-q'], { cwd: other });
  found.unshift(chat({ sessionId: ID.replace('1', '9'), startDir: other, dir: other }));
  let looking = true;
  const look = board.snapshot().finally(() => (looking = false));
  while (looking) {
    await board.open(`claude-code:${ID}`);
    await new Promise((r) => setTimeout(r, 1));
  }
  assert.equal((await look).cards.length, 2);
  assert.ok(launched.length > 0);
});

test('git is only asked when someone sees the answer', async (t) => {
  const { board } = await setup(t, (home) => [chat({ startDir: join(home, 'code/app'), dir: join(home, 'code/app') })]);
  assert.equal((await board.snapshot({ git: false })).cards[0].git, null);
  assert.equal((await board.snapshot()).cards[0].git?.branch, 'main');
});

test('clear hides a card until the chat moves again, and undo brings it back', async (t) => {
  const { board, home, found } = await setup(t, (home) => [chat({ startDir: join(home, 'code/app'), dir: join(home, 'code/app') })]);
  const id = `claude-code:${ID}`;
  const count = async () => (await board.snapshot()).cards.length;
  assert.equal(await count(), 1);
  await board.clear(id);
  assert.equal(await count(), 0);
  assert.equal((await stat(join(home, 'cleared.json'))).mode & 0o777, 0o600);
  await board.restore(id);
  assert.equal(await count(), 1);
  await board.clear(id);
  found[0].updatedAt = Date.now() + 1000;
  assert.equal(await count(), 1);
  await assert.rejects(board.clear('../../etc'), /not a card/);
});

test('open sends the chat back to where it lives', async (t) => {
  const { board, repo, launched, found, home } = await setup(t, (home) => [chat({ startDir: join(home, 'code/app'), dir: join(home, 'code/app') })]);
  await board.snapshot();
  assert.equal((await board.open(`claude-code:${ID}`)).opened, 'vscode');
  assert.deepEqual(launched, [['open', '-a', 'Visual Studio Code', repo], ['open', `vscode://anthropic.claude-code/open?session=${ID}`]]);
  launched.length = 0;
  found[0].app = 'terminal';
  await board.snapshot();
  assert.equal((await board.open(`claude-code:${ID}`)).opened, 'terminal');
  const file = join(home, 'open', `${ID}.command`);
  assert.deepEqual(launched, [['open', file]]);
  assert.equal(await readFile(file, 'utf8'), `#!/bin/sh\ncd '${repo}' && claude --resume ${ID}\n`);
  await assert.rejects(board.open('claude-code:nope'), /no longer on the board/);
  await assert.rejects(board.detail(`claude-code:${ID}`), /can’t read/);
});

test('a chat id that is not an id never reaches a command', async (t) => {
  const { board, launched } = await setup(t, (home) => [chat({ sessionId: 'x; rm -rf', startDir: join(home, 'code/app'), dir: join(home, 'code/app'), app: 'terminal' })]);
  await board.snapshot();
  await assert.rejects(board.open('claude-code:x; rm -rf'), /does not recognise/);
  assert.equal(launched.length, 0);
  assert.equal(resumeCommand({ tool: 'codex', sessionId: ID, startDir: "/a/it's here" }), `cd '/a/it'\\''s here' && codex resume ${ID}`);
});

test('tasks leave a repo untouched unless it already uses Kitchen', async (t) => {
  const { home, repo } = await setup(t, () => []);
  await projectStore(home, repo).init();
  assert.equal(existsSync(join(repo, '.kitchen')), false);
  await mkdir(join(repo, '.kitchen'));
  assert.equal(projectStore(home, repo).base, join(repo, '.kitchen'));
});

test('a task says who is on it, and that nobody is until someone starts', async (t) => {
  const { dir, home, repo } = await setup(t, () => []);
  const step = (/** @type {string} */ role) => /** @type {any} */ ({ id: role, role, status: 'pending', provider: null, startedAt: null, finishedAt: null, output: '', error: null });
  const run = /** @type {any} */ ({ id: 'r1', task: 'Add a dark mode', cwd: repo, status: 'running', startedAt: new Date().toISOString(), finishedAt: null, steps: [step('plan'), step('build')] });
  const none = async () => ({ found: false, sessions: [] });
  const board = createBoard(openApp({ cwd: dir, env: { HOME: dir, PATH: process.env.PATH, KITCHEN_HOME: home } }), { scan: { claude: none, codex: none }, runs: () => [run] });
  const card = async () => { const [c] = (await board.snapshot()).cards; return [c.state, c.tool, c.line]; };
  assert.deepEqual(await card(), ['cooking', 'kitchen', 'Getting started']);
  Object.assign(run.steps[0], { status: 'running', provider: 'claude-code' });
  assert.deepEqual(await card(), ['cooking', 'claude-code', 'Planning']);
  run.steps[0].status = 'ok';
  assert.deepEqual(await card(), ['cooking', 'claude-code', 'Planning'], 'between two steps nothing jumps');
  Object.assign(run.steps[1], { status: 'running', provider: 'codex' });
  assert.deepEqual(await card(), ['cooking', 'codex', 'Building']);
});

test('the heat counts real chats, but not ones in temp folders', async (t) => {
  const { dir, board, repo } = await setup(t, () => []);
  const now = Date.now();
  const log = async (/** @type {string} */ id, /** @type {string} */ cwd, /** @type {number} */ from) => {
    await mkdir(join(dir, '.claude/projects/p'), { recursive: true });
    const row = (/** @type {string} */ type, /** @type {number} */ at, /** @type {any} */ message) => JSON.stringify({ type, cwd, timestamp: new Date(at).toISOString(), message });
    await writeFile(join(dir, '.claude/projects/p', `${id}.jsonl`), `${row('user', from, { content: 'Fix it' })}\n${row('assistant', from + 5 * 60_000, { content: [], stop_reason: 'end_turn' })}\n`);
  };
  await log('real', repo, now - 20 * 60_000);
  await log('test', '/tmp/x', now - 20 * 60_000);
  await log('older', repo, now - 3 * 86_400_000);
  const { week, month } = await board.heat();
  assert.deepEqual([week.total, week.chats], [10 * 60_000, 2]);
  assert.deepEqual(Object.keys(month.minutes), ['claude-code']);
  assert.ok(month.when);
});
