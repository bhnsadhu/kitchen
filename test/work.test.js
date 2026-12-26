// When agents were working, read from made-up logs. Nothing here reads your real chats.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as zlib from 'node:zlib';
import { claudeWork, codexWork } from '../src/node/sessions/work.js';
import { canReadZstd } from '../src/node/sessions/files.js';

const ID = '11111111-2222-4333-8444-555555555555';
const START = Date.parse('2026-12-26T01:00:00Z');
const MIN = 60_000;
/** @param {number} m minutes after the start */
const time = (m) => new Date(START + m * MIN).toISOString();
const lines = (/** @type {any[]} */ rows) => rows.map((r) => `${JSON.stringify(r)}\n`).join('');
/** Stretches as minutes after the start. @param {import('../src/core/heat.js').Work[]} works */
const minutes = (works) => works.map((w) => w.spans.map((s) => s.map((t) => (t - START) / MIN)));

/** @param {import('node:test').TestContext} t */
async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'kitchen-work-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const put = async (/** @type {string} */ path, /** @type {any[]} */ rows) => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), lines(rows));
    return join(dir, path);
  };
  const cache = new Map();
  /** @param {any} [o] */
  const look = (o = {}) => ({ env: { CLAUDE_CONFIG_DIR: dir, CODEX_HOME: dir }, since: 0, cache, ...o });
  return { dir, put, look, cache };
}

const says = (/** @type {number} */ m, /** @type {any} */ content, o = {}) => ({ type: 'user', cwd: '/work/app', timestamp: time(m), message: { content }, ...o });
const works = (/** @type {number} */ m, /** @type {string | null} */ stop, /** @type {any[]} */ content = [], o = {}) => ({ type: 'assistant', cwd: '/work/app', timestamp: time(m), message: { content, stop_reason: stop }, ...o });
const result = (/** @type {number} */ m, o = {}) => says(m, [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }], o);
const CLAUDE = `projects/-work-app/${ID}.jsonl`;

test('claude code: from your message to the end of its turn', async (t) => {
  const { put, look } = await folder(t);
  await put(CLAUDE, [says(0, 'Build it'), works(1, 'tool_use'), result(4), works(5, 'end_turn'), { type: 'system', timestamp: time(9) }, says(20, 'Now test it'), works(22, 'end_turn')]);
  const found = await claudeWork(look());
  assert.deepEqual(minutes(found), [[[0, 5], [20, 22]]]);
  assert.deepEqual(found[0].prompts, [START, START + 20 * MIN]);
  assert.equal(found[0].tool, 'claude-code');
});

test('claude code: waiting for your answer is not cooking', async (t) => {
  const { put, look } = await folder(t);
  const ask = works(2, 'tool_use', [{ type: 'tool_use', id: 'q', name: 'AskUserQuestion', input: {} }]);
  await put(CLAUDE, [says(0, 'Build it'), ask, result(8), works(9, 'end_turn')]);
  assert.deepEqual(minutes(await claudeWork(look())), [[[0, 2], [8, 9]]]);
});

test('claude code: a turn you stopped, a turn that hit the limit, and a night asleep', async (t) => {
  const { put, look } = await folder(t);
  await put(CLAUDE, [
    says(0, 'Build it'), works(1, 'tool_use'), says(3, [{ type: 'text', text: '[Request interrupted by user]' }]),
    says(10, 'Go on'), works(11, 'stop_sequence', [], { isApiErrorMessage: true }),
    says(20, 'Go on'), works(21, 'tool_use'), result(500), works(501, 'end_turn'),
  ]);
  assert.deepEqual(minutes(await claudeWork(look())), [[[0, 3], [10, 11], [20, 21], [500, 501]]]);
});

test('claude code: helpers keep the clock running but are not chats of their own', async (t) => {
  const { put, look } = await folder(t);
  await put(CLAUDE, [says(0, 'Build it'), works(1, 'tool_use'), result(24), works(25, 'end_turn')]);
  await put(`projects/-work-app/${ID}/subagents/agent-a.jsonl`, [says(1, 'Look around', { isSidechain: true }), works(8, 'tool_use', [], { isSidechain: true }), result(16, { isSidechain: true }), works(24, 'end_turn', [], { isSidechain: true })]);
  const found = await claudeWork(look());
  assert.equal(found.length, 1);
  assert.deepEqual(found[0].prompts, [START], 'what an agent tells its helper is not you typing');
  assert.deepEqual(minutes(found), [[[0, 1], [8, 25]]]);
});

test('claude code: a log that grows is picked up where it was left', async (t) => {
  const { put, look, cache } = await folder(t);
  const path = await put(CLAUDE, [says(0, 'Build it'), works(1, 'tool_use')]);
  assert.deepEqual(minutes(await claudeWork(look())), [[[0, 1]]]);
  const end = lines([works(4, 'end_turn')]);
  await appendFile(path, end.slice(0, 40));
  assert.deepEqual(minutes(await claudeWork(look())), [[[0, 1]]], 'half a line waits for the rest');
  const read = cache.get(path).done;
  await appendFile(path, end.slice(40));
  assert.deepEqual(minutes(await claudeWork(look())), [[[0, 4]]]);
  assert.ok(cache.get(path).done > read);
  await writeFile(path, lines([says(0, 'Hi')]));
  assert.deepEqual(minutes(await claudeWork(look())), [[[0, 0]]], 'a log that shrank is read again');
});

test('claude code: old logs, hidden folders and other files are left out', async (t) => {
  const { put, look } = await folder(t);
  await put(CLAUDE, [says(0, 'Build it'), works(1, 'end_turn')]);
  for (const other of ['notes.txt', `${ID}/tool-results/rows.jsonl`, 'connector-downloads/data.jsonl', `${ID}.orphaned-1-a.jsonl`]) await put(`projects/-work-app/${other}`, [says(5, 'Not a chat'), works(9, 'end_turn')]);
  assert.equal((await claudeWork(look({ since: Date.now() + MIN }))).length, 0);
  assert.equal((await claudeWork(look({ skip: (/** @type {string} */ dir) => dir === '/work/app' }))).length, 0);
  assert.deepEqual(minutes(await claudeWork(look())), [[[0, 1]]]);
  assert.deepEqual(await claudeWork({ env: { CLAUDE_CONFIG_DIR: '/nowhere' }, since: 0, cache: new Map() }), []);
});

const event = (/** @type {number} */ m, /** @type {any} */ payload) => ({ timestamp: time(m), type: 'event_msg', payload });
const meta = (o = {}) => ({ timestamp: time(0), type: 'session_meta', payload: { id: ID, cwd: '/work/app', source: 'vscode', timestamp: time(0), ...o } });
const CODEX = 'sessions/2026/12/26/rollout-a.jsonl';
const TURNS = [meta(), event(1, { type: 'task_started' }), event(3, { type: 'item_completed' }), event(6, { type: 'task_complete' }), event(30, { type: 'task_started' }), event(31, { type: 'turn_aborted' }), event(33, { type: 'token_count' })];

test('codex: a turn starts and ends where its log says so', async (t) => {
  const { put, look } = await folder(t);
  await put(CODEX, TURNS);
  const found = await codexWork(look());
  assert.deepEqual(minutes(found), [[[1, 6], [30, 31]]]);
  assert.deepEqual([found[0].tool, found[0].prompts.length], ['codex', 2]);
});

test('codex: helpers and the copied start of a forked chat do not count', async (t) => {
  const { put, look } = await folder(t);
  await put('sessions/2026/12/26/rollout-helper.jsonl', [meta({ id: 'helper', source: { subagent: {} } }), ...TURNS.slice(1)]);
  assert.deepEqual(await codexWork(look()), []);
  await put('sessions/2026/12/26/rollout-fork.jsonl', [meta({ id: 'fork', timestamp: time(20) }), ...TURNS.slice(1)]);
  assert.deepEqual(minutes(await codexWork(look())), [[[30, 31]]]);
});

test('codex: packed logs', { skip: !canReadZstd && 'needs Node 22.15' }, async (t) => {
  const { dir, put, look } = await folder(t);
  await rm(await put(CODEX, TURNS));
  await writeFile(join(dir, `${CODEX}.zst`), /** @type {any} */ (zlib).zstdCompressSync(Buffer.from(lines(TURNS))));
  assert.deepEqual(minutes(await codexWork(look())), [[[1, 6], [30, 31]]]);
  await writeFile(join(dir, `${CODEX}.zst`), Buffer.from('not packed at all'));
  assert.deepEqual(await codexWork(look()), [], 'a broken one is skipped');
});
