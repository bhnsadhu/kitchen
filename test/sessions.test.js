// Session readers against made-up logs. Nothing here reads your real chats.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as zlib from 'node:zlib';
import { claudeMessages, claudeSessions, describeTool, promptOf } from '../src/node/sessions/claude-code.js';
import { codexMessages, codexSessions } from '../src/node/sessions/codex.js';
import { canReadZstd, fewAtOnce, linesBack } from '../src/node/sessions/files.js';

const ID = '11111111-2222-4333-8444-555555555555';
const at = (/** @type {number} */ agoMs) => new Date(Date.now() - agoMs).toISOString();
const lines = (/** @type {any[]} */ rows) => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;

/** @param {import('node:test').TestContext} t */
async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'kitchen-sessions-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const user = (/** @type {any} */ content, /** @type {any} */ o = {}) => ({ type: 'user', cwd: '/work/app', entrypoint: 'claude-vscode', timestamp: at(50_000), message: { content }, ...o });
const reply = (/** @type {any[]} */ content, /** @type {string | null} */ stop, /** @type {any} */ o = {}) => ({ type: 'assistant', cwd: '/work/app', entrypoint: 'claude-vscode', timestamp: at(40_000), message: { content, stop_reason: stop }, ...o });
const text = (/** @type {string} */ t) => ({ type: 'text', text: t });

/** @param {string} dir @param {any[]} rows @param {{ status?: string, ageMs?: number }} [o] */
async function claudeOne(dir, rows, o = {}) {
  const folder = join(dir, 'projects', '-work-app');
  await mkdir(folder, { recursive: true });
  const path = join(folder, `${ID}.jsonl`);
  await writeFile(path, lines(rows));
  if (o.ageMs) await utimes(path, new Date(Date.now() - o.ageMs), new Date(Date.now() - o.ageMs));
  if (o.status) {
    await mkdir(join(dir, 'sessions'), { recursive: true });
    await writeFile(join(dir, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: ID, status: o.status }));
  }
  const r = await claudeSessions({ env: { CLAUDE_CONFIG_DIR: dir }, since: 0, cache: new Map() });
  return r.sessions[0];
}

test('claude code: a finished chat', async (t) => {
  const s = await claudeOne(await tempDir(t), [user('<ide_opened_file>a.js</ide_opened_file>Fix the bug'), { type: 'ai-title', aiTitle: 'Bug fix' }, reply([text('Fixed it.')], 'end_turn')], { status: 'idle' });
  assert.equal(s.sessionId, ID);
  assert.equal(s.title, 'Bug fix');
  assert.equal(s.firstPrompt, 'Fix the bug');
  assert.equal(s.lastText, 'Fixed it.');
  assert.equal(s.app, 'vscode');
  assert.equal(s.startDir, '/work/app');
  assert.deepEqual([s.running, s.unfinished, s.waitingOn, s.limit], [false, false, null, null]);
});

test('claude code: busy, then what it is doing', async (t) => {
  const s = await claudeOne(await tempDir(t), [user('Go'), reply([{ type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/work/app/server.js' } }], 'tool_use')], { status: 'busy' });
  assert.equal(s.running, true);
  assert.equal(s.doing, 'Editing server.js');
});

test('claude code: an unanswered question waits on you, an answered one does not', async (t) => {
  const ask = reply([{ type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Which colour?' }] } }], 'tool_use');
  const waiting = await claudeOne(await tempDir(t), [user('Go'), ask], { status: 'busy' });
  assert.equal(waiting.waitingOn, 'question');
  assert.equal(waiting.lastText, 'Which colour?');
  const answered = await claudeOne(await tempDir(t), [user('Go'), ask, user([{ type: 'tool_result', tool_use_id: 'q1', content: 'Blue' }]), reply([text('Blue it is.')], 'end_turn')], { status: 'idle' });
  assert.equal(answered.waitingOn, null);
});

test('claude code: usage limit, interrupted, and closed mid-turn', async (t) => {
  const limited = await claudeOne(await tempDir(t), [user('Go'), reply([text("You've hit your limit")], 'stop_sequence', { isApiErrorMessage: true, error: 'rate_limit' })], { status: 'idle' });
  assert.equal(limited.limit, "You've hit your limit");
  const stopped = await claudeOne(await tempDir(t), [user('Go'), reply([text('Working')], null), user([text('[Request interrupted by user]')])], { status: 'idle' });
  assert.equal(stopped.interrupted, true);
  const closed = await claudeOne(await tempDir(t), [user('Go'), reply([text('Working')], 'tool_use')], { ageMs: 10 * 60_000 });
  assert.deepEqual([closed.running, closed.unfinished], [false, true]);
});

test('claude code: helper agents, commands and broken lines are not your words', async (t) => {
  assert.equal(promptOf(user('hi', { isSidechain: true })), '');
  assert.equal(promptOf(user('<command-name>/clear</command-name>')), '');
  assert.equal(promptOf(user('hi', { isMeta: true })), '');
  const dir = await tempDir(t);
  await claudeOne(dir, [user('Real words'), reply([text('Reply')], 'end_turn')]);
  const path = join(dir, 'projects', '-work-app', `${ID}.jsonl`);
  await writeFile(path, `${lines([user('Real words'), reply([text('Side')], 'end_turn', { isSidechain: true }), reply([text('Reply')], 'end_turn')])}{"type":"assis`);
  assert.deepEqual((await claudeMessages(path, 5)).map((m) => [m.from, m.text]), [['you', 'Real words'], ['agent', 'Reply']]);
});

test('claude code: a copy it set aside is not another chat', async (t) => {
  const dir = await tempDir(t);
  const rows = [user('Fix the bug'), reply([text('Fixed it.')], 'end_turn')];
  await claudeOne(dir, rows);
  await writeFile(join(dir, 'projects', '-work-app', `${ID}.orphaned-1766700000-ab12.jsonl`), lines(rows));
  const { sessions } = await claudeSessions({ env: { CLAUDE_CONFIG_DIR: dir }, since: 0, cache: new Map() });
  assert.deepEqual(sessions.map((s) => s.sessionId), [ID]);
});

test('claude code: a turn longer than the end of its log still shows when it began', async (t) => {
  const dir = await tempDir(t);
  const noise = [reply([{ type: 'tool_use', id: 'n', name: 'Read', input: { file_path: '/work/app/big.js' } }], 'tool_use'), user([{ type: 'tool_result', tool_use_id: 'n', content: 'x'.repeat(60_000) }])];
  const began = user('Now the long one', { timestamp: at(45 * 60_000) });
  const s = await claudeOne(dir, [user('First'), { type: 'ai-title', aiTitle: 'Long haul' }, reply([text('Done.')], 'end_turn'), began, reply([text('Starting with the big file.')], null), ...Array(30).fill(noise).flat()], { status: 'busy' });
  assert.deepEqual([s.title, s.lastPrompt, s.lastText, s.doing], ['Long haul', 'Now the long one', 'Starting with the big file.', 'Reading big.js']);
  assert.equal(s.turnStartedAt, Date.parse(began.timestamp));
});

test('a log reads backwards line by line, however its lines fall', async (t) => {
  const path = join(await tempDir(t), 'log');
  // Longer than one piece, and with letters that take more than one byte.
  const rows = ['first', 'é'.repeat(200_000), '', 'short', '🔥'.repeat(90_000), 'last'];
  const body = `${rows.join('\n')}\n`;
  await writeFile(path, body);
  const read = async (/** @type {number} */ end, max = 1e9) => {
    const out = [];
    for await (const line of linesBack(path, end, max)) out.push(line.toString());
    return out;
  };
  const size = Buffer.byteLength(body);
  assert.deepEqual(await read(size), ['', ...rows.toReversed()]);
  assert.deepEqual(await read(Buffer.byteLength('first\n')), ['', 'first']);
  assert.deepEqual(await read(size, 12), ['', 'last'], 'a line it only sees the end of is left out');
});

test('a few at a time means a few, in order', async () => {
  let now = 0;
  let most = 0;
  const out = await fewAtOnce([...Array(20).keys()], async (i) => {
    most = Math.max(most, ++now);
    await new Promise((r) => setTimeout(r, i % 3));
    now--;
    return i * 2;
  });
  assert.deepEqual(out, [...Array(20).keys()].map((i) => i * 2));
  assert.equal(most, 4);
  assert.deepEqual(await fewAtOnce([], async () => 1), []);
});

test('claude code: no install means not found, not an error', async (t) => {
  assert.deepEqual(await claudeSessions({ env: { CLAUDE_CONFIG_DIR: join(await tempDir(t), 'none') }, since: 0, cache: new Map() }), { found: false, sessions: [] });
});

test('tool calls read as plain words', () => {
  assert.equal(describeTool('Bash', { description: 'Run the tests' }), 'Run the tests');
  assert.equal(describeTool('Bash', {}), 'Running a command');
  assert.equal(describeTool('mcp__plugin_chrome-devtools-mcp_chrome-devtools__click', {}), 'Using chrome devtools');
});

const event = (/** @type {any} */ payload, agoMs = 30_000) => ({ type: 'event_msg', timestamp: at(agoMs), payload });
const meta = (/** @type {any} */ source = 'vscode') => ({ type: 'session_meta', timestamp: at(90_000), payload: { id: ID, cwd: '/work/app', source, timestamp: at(90_000) } });
const said = (/** @type {string} */ t) => event({ type: 'item_completed', item: { type: 'AgentMessage', content: [{ type: 'Text', text: t }] } });
const asked = event({ type: 'user_message', message: 'Build it' });
const start = event({ type: 'task_started' }, 60_000);

/** @param {string} dir @param {any[]} rows @param {{ name?: string, zst?: boolean }} [o] */
async function writeCodex(dir, rows, o = {}) {
  const folder = join(dir, 'sessions', '2026', '12', '26');
  await mkdir(folder, { recursive: true });
  const path = join(folder, `${o.name ?? `rollout-${ID}`}.jsonl${o.zst ? '.zst' : ''}`);
  await writeFile(path, o.zst ? /** @type {any} */ (zlib).zstdCompressSync(Buffer.from(lines(rows))) : lines(rows));
  return path;
}
const codexScan = (/** @type {string} */ dir, cache = new Map()) => codexSessions({ env: { CODEX_HOME: dir }, since: 0, cache });

test('codex: working, finished, stopped and out of usage', async (t) => {
  /** @type {[any[], any][]} */
  const cases = [
    [[start, asked, said('On it')], { running: true, unfinished: true, interrupted: false, doing: 'On it' }],
    [[start, asked, said('On it'), event({ type: 'task_complete', last_agent_message: 'Built.' })], { running: false, unfinished: false, lastText: 'Built.' }],
    [[start, asked, event({ type: 'turn_aborted', reason: 'interrupted' })], { running: false, interrupted: true }],
    [[start, asked, event({ type: 'error', message: "You've hit your usage limit." }), event({ type: 'task_complete' })], { running: false, limit: "You've hit your usage limit." }],
  ];
  for (const [rows, want] of cases) {
    const dir = await tempDir(t);
    await writeCodex(dir, [meta(), ...rows]);
    const [s] = (await codexScan(dir)).sessions;
    for (const [k, v] of Object.entries(want)) assert.equal(/** @type {any} */ (s)[k], v, `${k} in ${JSON.stringify(want)}`);
  }
});

test('codex: helper agents are not separate chats, and names come from its index', async (t) => {
  const dir = await tempDir(t);
  await writeCodex(dir, [meta(), start, asked, said('Hi')]);
  await writeCodex(dir, [{ ...meta({ subagent: {} }) }, start, said('Helping')], { name: 'rollout-helper' });
  await writeFile(join(dir, 'session_index.jsonl'), lines([{ id: ID, thread_name: 'Build the thing' }]));
  const { sessions } = await codexScan(dir);
  assert.deepEqual(sessions.map((s) => s.title), ['Build the thing']);
});

test('codex: a turn too long to see the start of is still going', async (t) => {
  const dir = await tempDir(t);
  const noise = event({ type: 'item_completed', item: { type: 'CommandExecution', output: 'x'.repeat(60_000) } });
  await writeCodex(dir, [meta(), start, asked, ...Array(25).fill(noise)]);
  const cache = new Map();
  const [first] = (await codexScan(dir, cache)).sessions;
  assert.deepEqual([first.running, first.doing], [true, 'Running a command']);
  assert.equal(first.turnStartedAt, Date.parse(start.timestamp), 'looks further back for when it began');
  await writeCodex(dir, [meta(), start, asked, ...Array(30).fill(noise)]);
  const [again] = (await codexScan(dir, cache)).sessions;
  assert.equal(again.turnStartedAt, Date.parse(start.timestamp), 'and remembers it as the log grows');
  await writeCodex(dir, [meta(), start, asked, ...Array(30).fill(noise), event({ type: 'task_complete', last_agent_message: 'Built.' })]);
  assert.equal((await codexScan(dir, cache)).sessions[0].running, false);
});

test('codex: compressed logs', { skip: !canReadZstd && 'needs Node 22.15' }, async (t) => {
  const dir = await tempDir(t);
  const path = await writeCodex(dir, [meta('cli'), start, asked, event({ type: 'task_complete', last_agent_message: 'Built.' })], { zst: true });
  const [s] = (await codexScan(dir)).sessions;
  assert.deepEqual([s.app, s.lastText, s.path], ['terminal', 'Built.', path]);
  assert.deepEqual((await codexMessages(path, 5)).map((m) => m.text), ['Build it']);
});
