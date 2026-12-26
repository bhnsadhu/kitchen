// @ts-check
// When each chat was working, from the same logs the board reads. Read-only,
// and only the times: nothing that was said is kept.
//
// A chat works from the moment you write until the agent ends its turn. Waiting
// for your answer doesn't count, and neither does silence longer than
// QUIET_MS. Helper agents keep their chat's clock running but don't add to it.
import { createReadStream } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import * as zlib from 'node:zlib';
import { Stopwatch, union } from '../../core/heat.js';
import { claudeDir, promptOf } from './claude-code.js';
import { codexDir } from './codex.js';
import { canReadZstd } from './files.js';

/** @typedef {import('../../core/heat.js').Work} Work */
/** One log, and how far it's been read. @typedef {{ size: number, done: number, dir: string, id: string, born: number, skip: boolean, watch: Stopwatch, prompts: number[] }} Log */
/** @typedef {{ env: NodeJS.ProcessEnv, since: number, cache: Map<string, Log>, skip?: (dir: string) => boolean }} Options */

const AT_ONCE = 8;
/** How Claude Code marks the end of a turn. */
const ENDED = new Set(['end_turn', 'stop_sequence', 'max_tokens', 'refusal']);
const ASKS = new Set(['AskUserQuestion', 'ExitPlanMode']);

/** @param {Log} log @param {Buffer} line */
function claudeLine(log, line) {
  if (!line.includes('"type":"assistant"') && !line.includes('"type":"user"')) return;
  const row = JSON.parse(line.toString('utf8'));
  const at = Date.parse(row.timestamp);
  if (!at) return;
  if (!log.dir && typeof row.cwd === 'string') log.dir = row.cwd;
  const content = Array.isArray(row.message?.content) ? row.message.content : [];
  if (row.type === 'user') {
    if (content.some((/** @type {any} */ b) => b?.type === 'tool_result')) return log.watch.start(at);
    const said = typeof row.message?.content === 'string' ? row.message.content : content.map((/** @type {any} */ b) => b?.text ?? '').join('');
    if (said.startsWith('[Request interrupted')) return log.watch.stop(at);
    if (!promptOf(row)) return log.watch.beat(at);
    log.prompts.push(at);
    log.watch.start(at);
  } else if (row.type === 'assistant') {
    log.watch.start(at);
    if (row.isApiErrorMessage || ENDED.has(row.message?.stop_reason) || content.some((/** @type {any} */ b) => b?.type === 'tool_use' && ASKS.has(b.name))) log.watch.stop(at);
  }
}

/** @param {Log} log @param {Buffer} line */
function codexLine(log, line) {
  // Every line starts with its time and type, so few need reading in full.
  const start = line.toString('utf8', 0, 320);
  const at = Date.parse(/"timestamp":"([^"]+)"/.exec(start)?.[1] ?? '');
  if (!at) return;
  if (start.includes('"type":"session_meta"')) {
    const p = JSON.parse(line.toString('utf8')).payload ?? {};
    if (log.id) return;
    // Helper agents have an object as their source; people's chats have a name.
    log.skip = typeof p.source !== 'string';
    log.id = String(p.id ?? p.session_id ?? '');
    log.dir = String(p.cwd ?? '');
    log.born = Date.parse(p.timestamp) || at;
    return;
  }
  if (log.skip || at < log.born) return;
  if (start.includes('"type":"task_started"')) {
    log.prompts.push(at);
    log.watch.start(at);
  } else if (start.includes('"type":"task_complete"') || start.includes('"type":"turn_aborted"')) log.watch.stop(at);
  else log.watch.beat(at);
}

/**
 * Read what was added to a log since last time.
 * @param {string} path @param {Map<string, Log>} cache @param {number} since @param {(log: Log, line: Buffer) => void} feed
 * @returns {Promise<Log | null>}
 */
async function follow(path, cache, since, feed) {
  const info = await stat(path).catch(() => null);
  if (!info || info.mtimeMs < since) return null;
  let log = cache.get(path);
  if (log?.size === info.size) return log;
  const packed = path.endsWith('.zst');
  // A log that shrank was rewritten, and a packed one can't be picked up halfway.
  if (!log || packed || info.size < log.size) log = { size: 0, done: 0, dir: '', id: '', born: 0, skip: false, watch: new Stopwatch(), prompts: [] };
  const file = createReadStream(path, packed ? {} : { start: log.done, end: info.size - 1 });
  const source = packed ? file.pipe(/** @type {any} */ (zlib).createZstdDecompress()) : file;
  if (packed) file.on('error', (e) => source.destroy(e));
  /** @type {Buffer} */
  let rest = Buffer.alloc(0);
  try {
    for await (const chunk of source) {
      const data = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      let from = 0;
      for (let nl = data.indexOf(10); nl >= 0; nl = data.indexOf(10, from)) {
        try {
          feed(log, data.subarray(from, nl));
        } catch {
          // Not a line we know how to read.
        }
        from = nl + 1;
      }
      log.done += from;
      rest = data.subarray(from);
    }
  } catch {
    // Moved or still being packed; the next look will catch it.
    cache.delete(path);
    return null;
  }
  log.size = info.size;
  cache.set(path, log);
  return log;
}

/** @template T, R @param {T[]} list @param {(x: T) => Promise<R>} work @returns {Promise<R[]>} */
async function some(list, work) {
  /** @type {R[]} */
  const out = [];
  for (let i = 0; i < list.length; i += AT_ONCE) out.push(...(await Promise.all(list.slice(i, i + AT_ONCE).map(work))));
  return out;
}

/** @param {string} tool @param {{ id: string, log: Log }[]} logs @param {Options['skip']} skip @returns {Work[]} */
function chats(tool, logs, skip) {
  /** @type {Map<string, Log[]>} */
  const byId = new Map();
  for (const { id, log } of logs) byId.set(id, [...(byId.get(id) ?? []), log]);
  return [...byId.values()]
    .filter((list) => !list.some((l) => l.skip) && !skip?.(list.find((l) => l.dir)?.dir ?? ''))
    .map((list) => ({ tool, spans: list.length > 1 ? union(list.flatMap((l) => l.watch.spans)) : list[0].watch.spans, prompts: list.flatMap((l) => l.prompts) }));
}

/** @param {Options} o @returns {Promise<Work[]>} */
export async function claudeWork({ env, since, cache, skip }) {
  const root = join(claudeDir(env), 'projects');
  const names = await readdir(root, { recursive: true }).catch(() => /** @type {string[]} */ ([]));
  // project/<chat>.jsonl, and project/<chat>/subagents/….jsonl for its helpers.
  // Tool output, downloads and copies that were set aside live there too.
  const found = names.flatMap((name) => {
    const id = /^[^/]+\/([\w-]+)(?:\/subagents\/.+)?\.jsonl$/.exec(name)?.[1];
    return id ? [{ id, path: join(root, name) }] : [];
  });
  const logs = await some(found, async ({ id, path }) => ({ id, log: await follow(path, cache, since, claudeLine) }));
  return chats('claude-code', logs.flatMap(({ id, log }) => (log ? [{ id, log }] : [])), skip);
}

/** @param {Options} o @returns {Promise<Work[]>} */
export async function codexWork({ env, since, cache, skip }) {
  const root = join(codexDir(env), 'sessions');
  const names = await readdir(root, { recursive: true }).catch(() => /** @type {string[]} */ ([]));
  const found = names.filter((n) => n.endsWith('.jsonl') || (canReadZstd && n.endsWith('.jsonl.zst'))).map((n) => join(root, n));
  const logs = await some(found, (path) => follow(path, cache, since, codexLine));
  return chats('codex', logs.flatMap((log) => (log?.id ? [{ id: log.id, log }] : [])), skip);
}
