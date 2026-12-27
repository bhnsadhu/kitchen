// @ts-check
// Finds Codex chats on this computer. Read-only.
//
// Codex logs each chat to ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl
// (CODEX_HOME moves it) and compresses finished ones to .jsonl.zst. Turns are
// marked by task_started, task_complete and turn_aborted events. The format is
// not a documented contract, so unknown shapes are skipped.
// Checked against Codex 0.178 to 0.180 on 2026-12-26.
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { canReadZstd, fewAtOnce, linesBack, parseLines, readHead, readTail, stripContext, zstdFirstLine, zstdTail } from './files.js';

/** @typedef {import('../../core/board.js').Session} Session */
/** @typedef {import('./claude-code.js').Cached} Cached */

const FIRST_LINE = 2 * 1024 * 1024;
const TAIL = 1024 * 1024;
/** One long turn can write more than TAIL, so its start is looked for this far back. */
const FAR_TAIL = 24 * 1024 * 1024;
/** Codex writes often while it works. Silence for this long means it was closed. */
const QUIET_MS = 10 * 60_000;

/** @param {NodeJS.ProcessEnv} env */
export function codexDir(env) {
  return env.CODEX_HOME || join(env.HOME || homedir(), '.codex');
}

/** @param {any} item */
function itemText(item) {
  return (Array.isArray(item?.content) ? item.content : []).map((/** @type {any} */ c) => (typeof c?.text === 'string' ? c.text : '')).join('\n').trim();
}

/** @param {any} row @returns {{ from: 'you'|'agent', text: string } | null} */
function messageOf(row) {
  const p = row?.type === 'event_msg' ? row.payload : null;
  if (!p) return null;
  if (p.type === 'user_message') return { from: 'you', text: stripContext(String(p.message ?? '')) };
  if (p.type === 'agent_message') return { from: 'agent', text: String(p.message ?? '').trim() };
  if (p.type !== 'item_completed') return null;
  if (p.item?.type === 'UserMessage') return { from: 'you', text: stripContext(itemText(p.item)) };
  if (p.item?.type === 'AgentMessage') return { from: 'agent', text: itemText(p.item) };
  return null;
}

/** @param {any} item */
function describeItem(item) {
  if (item?.type === 'FileChange') {
    const files = Object.keys(item.changes ?? {});
    return files.length === 1 ? `Editing ${basename(files[0])}` : `Editing ${files.length} files`;
  }
  if (item?.type === 'CommandExecution') return 'Running a command';
  if (item?.type === 'WebSearch') return 'Searching the web';
  if (item?.type === 'SubAgentActivity') return 'Running a helper agent';
  if (item?.type === 'McpToolCall') return `Using ${String(item.server ?? 'a tool').replace(/_/g, ' ')}`;
  return '';
}

/** @typedef {ReturnType<typeof readTurns>} Turns */

/**
 * @param {any[]} rows  the end of a log, oldest first
 * @param {any} [before]  what an earlier read of the same log found. A turn's
 *   start is only written once, so a long turn pushes it out of reach.
 */
export function readTurns(rows, before) {
  let lastText = before?.lastText ?? '';
  let lastPrompt = before?.lastPrompt ?? '';
  let doing = before?.doing ?? '';
  let updatedAt = before?.updatedAt ?? 0;
  /** @type {number | null} */
  let turnStartedAt = before?.turnStartedAt ?? null;
  /** @type {string | null} */
  let limit = before?.limit ?? null;
  let interrupted = before?.interrupted ?? false;
  let unfinished = before?.unfinished ?? false;
  let sawEdge = before?.sawEdge ?? false;
  for (const row of rows) {
    const p = row.type === 'event_msg' ? row.payload : null;
    if (!p) continue;
    updatedAt = Math.max(updatedAt, Date.parse(row.timestamp) || 0);
    if (p.type === 'task_started' || p.type === 'task_complete' || p.type === 'turn_aborted') sawEdge = true;
    if (p.type === 'task_started') {
      turnStartedAt = Date.parse(row.timestamp) || turnStartedAt;
      unfinished = true;
      interrupted = false;
      limit = null;
      doing = '';
    } else if (p.type === 'task_complete') {
      unfinished = false;
      if (typeof p.last_agent_message === 'string' && p.last_agent_message) lastText = p.last_agent_message;
    } else if (p.type === 'turn_aborted') {
      unfinished = false;
      interrupted = true;
    } else if (p.type === 'error' && /usage limit/i.test(String(p.message ?? ''))) {
      limit = String(p.message);
    } else {
      const m = messageOf(row);
      if (m?.text && m.from === 'you') lastPrompt = m.text;
      else if (m?.text) lastText = doing = m.text;
      else if (p.type === 'item_completed') doing = describeItem(p.item) || doing;
    }
  }
  // Work with no start or end in sight is the middle of a turn, not a finished one.
  if (!sawEdge && doing) unfinished = true;
  return { lastText, lastPrompt, doing, updatedAt, turnStartedAt, limit, interrupted, unfinished, sawEdge };
}

/** @param {string} path @param {number} size @param {{ size: number, value: any } | undefined} seen */
async function turnsOf(path, size, seen) {
  const zst = path.endsWith('.zst');
  const text = zst ? await zstdTail(path, TAIL) : await readTail(path, size, TAIL);
  const rows = parseLines(text);
  const before = seen?.value.turns;
  if (before && size >= seen.size && size - seen.size < TAIL) return readTurns(rows, before);
  const near = readTurns(rows);
  if (near.sawEdge || size <= TAIL) return near;
  // A compressed log can only be read from the start.
  if (zst) return readTurns(parseLines(await zstdTail(path, FAR_TAIL)));
  return readTurns(rows, await lookBack(path, size - Buffer.byteLength(text), near));
}

/**
 * Walks back from the end of a log to where its turn started or ended.
 * @param {string} path @param {number} end @param {Turns} near
 */
async function lookBack(path, end, near) {
  let { lastText, lastPrompt, doing } = near;
  for await (const line of linesBack(path, end, FAR_TAIL)) {
    if (!line.includes('"event_msg"')) continue;
    const one = readTurns(parseLines(line.toString()));
    lastText ||= one.lastText;
    lastPrompt ||= one.lastPrompt;
    doing ||= one.doing;
    if (one.sawEdge) return { ...one, lastText, lastPrompt, doing };
  }
  return { lastText, lastPrompt, doing };
}

/** Chat names Codex gave: id → name. @param {string} dir */
async function threadNames(dir) {
  const names = new Map();
  const text = await readFile(join(dir, 'session_index.jsonl'), 'utf8').catch(() => '');
  for (const row of parseLines(text)) if (typeof row.id === 'string' && typeof row.thread_name === 'string') names.set(row.id, row.thread_name);
  return names;
}

/** @param {string} path @param {number} size */
async function metaOf(path, size) {
  const text = path.endsWith('.zst') ? await zstdFirstLine(path, FIRST_LINE) : (await readHead(path, Math.min(size, FIRST_LINE))).split('\n', 1)[0];
  const row = parseLines(text)[0];
  const p = row?.type === 'session_meta' ? row.payload : null;
  // Helper agents have an object as their source; people's chats have a name.
  if (!p || typeof p.source !== 'string') return null;
  return { id: String(p.id ?? p.session_id), dir: String(p.cwd ?? ''), source: p.source, startedAt: Date.parse(p.timestamp) || 0 };
}

/**
 * @param {{ env: NodeJS.ProcessEnv, since: number, cache: Map<string, Cached> }} o
 * @returns {Promise<{ found: boolean, sessions: (Session & { path: string, firstPrompt: string })[] }>}
 */
export async function codexSessions({ env, since, cache }) {
  const dir = codexDir(env);
  const root = join(dir, 'sessions');
  const names = await readdir(root, { recursive: true }).catch(() => null);
  if (!names) return { found: false, sessions: [] };
  const titles = await threadNames(dir);
  const files = names.filter((n) => n.endsWith('.jsonl') || (canReadZstd && n.endsWith('.jsonl.zst')));
  const read = await fewAtOnce(files, async (name) => {
    const path = join(root, name);
    const info = await stat(path).catch(() => null);
    if (!info || info.mtimeMs < since || info.size === 0) return null;
    let hit = cache.get(path);
    if (!hit || hit.size !== info.size || hit.mtimeMs !== info.mtimeMs) {
      try {
        const meta = hit ? hit.value.meta : await metaOf(path, info.size);
        const turns = meta ? await turnsOf(path, info.size, hit) : null;
        hit = { size: info.size, mtimeMs: info.mtimeMs, value: { meta, turns } };
      } catch {
        // Compressed or moved while we read it; the next look will catch it.
        return null;
      }
      cache.set(path, hit);
    }
    const { meta, turns } = hit.value;
    if (!meta || !turns.updatedAt || turns.updatedAt < since) return null;
    const running = turns.unfinished && Date.now() - info.mtimeMs < QUIET_MS;
    return {
      tool: 'codex',
      sessionId: meta.id,
      title: titles.get(meta.id) ?? '',
      startDir: meta.dir,
      dir: meta.dir,
      app: meta.source === 'vscode' ? 'vscode' : meta.source === 'cli' ? 'terminal' : 'other',
      startedAt: meta.startedAt || turns.updatedAt,
      updatedAt: turns.updatedAt,
      turnStartedAt: turns.turnStartedAt,
      running,
      waitingOn: null,
      limit: turns.limit,
      interrupted: turns.interrupted,
      unfinished: turns.unfinished,
      lastText: turns.lastText,
      lastPrompt: turns.lastPrompt,
      doing: turns.doing,
      firstPrompt: turns.lastPrompt,
      path,
    };
  });
  /** @type {Map<string, any>} */
  const byId = new Map();
  for (const s of read) if (s && (byId.get(s.sessionId)?.updatedAt ?? 0) <= s.updatedAt) byId.set(s.sessionId, s);
  return { found: true, sessions: [...byId.values()] };
}

/** @param {string} path @param {number} count */
export async function codexMessages(path, count) {
  const text = path.endsWith('.zst') ? await zstdTail(path, TAIL) : await readTail(path, (await stat(path)).size, TAIL);
  const out = [];
  for (const row of parseLines(text)) {
    const m = messageOf(row);
    if (m?.text) out.push({ ...m, at: Date.parse(row.timestamp) || 0 });
  }
  return out.slice(-count);
}
