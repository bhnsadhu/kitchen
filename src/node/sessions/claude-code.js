// @ts-check
// Finds Claude Code chats on this computer. Read-only.
//
// Transcripts are JSONL files in ~/.claude/projects (CLAUDE_CONFIG_DIR moves
// it). Running sessions also write ~/.claude/sessions/<pid>.json with a busy or
// idle status. Where the files are is documented, what's in them isn't, so every
// field is optional here and an unknown shape means "don't show it", never a crash.
// Checked against Claude Code 2.1.358 on 2026-12-26.
import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { fewAtOnce, linesBack, parseLines, readHead, readTail, stripContext } from './files.js';

/** @typedef {import('../../core/board.js').Session} Session */
/** @typedef {{ size: number, mtimeMs: number, value: any }} Cached */

const HEAD = 256 * 1024;
const TAIL = 768 * 1024;
/** A long turn can write more than TAIL, so its start is looked for this far back. */
const FAR_TAIL = 24 * 1024 * 1024;
/** A chat's own log. Copies Claude Code set aside have more in their name, like "….orphaned-….jsonl". */
const CHAT = /^[\w-]+\.jsonl$/;

/** @param {NodeJS.ProcessEnv} env */
export function claudeDir(env) {
  return env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude');
}

/** @param {any} content @returns {string} */
function textOf(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
}

/**
 * The person's own words, or '' for tool results, commands and other noise.
 * @param {any} row
 */
export function promptOf(row) {
  if (row?.type !== 'user' || row.isMeta || row.isSidechain || row.isCompactSummary) return '';
  const c = row.message?.content;
  if (Array.isArray(c) && c.some((b) => b?.type === 'tool_result')) return '';
  const text = textOf(c);
  if (/^\s*<(command-|local-command|task-notification|bash-)/.test(text) || text.startsWith('This session is being continued')) return '';
  return stripContext(text);
}

/**
 * One plain line for a tool call: "Editing server.js".
 * @param {string} name @param {any} input
 */
export function describeTool(name, input) {
  const file = typeof input?.file_path === 'string' ? basename(input.file_path) : '';
  if (name === 'Bash') return typeof input?.description === 'string' && input.description ? input.description : 'Running a command';
  if (name === 'Read') return `Reading ${file || 'a file'}`;
  if (/^(Edit|MultiEdit|NotebookEdit)$/.test(name)) return `Editing ${file || 'a file'}`;
  if (name === 'Write') return `Writing ${file || 'a file'}`;
  if (/^(Grep|Glob)$/.test(name)) return 'Searching the code';
  if (name === 'WebSearch') return 'Searching the web';
  if (name === 'WebFetch') return 'Reading a web page';
  if (/^(Agent|Task)$/.test(name)) return 'Running a helper agent';
  if (name === 'AskUserQuestion') return typeof input?.questions?.[0]?.question === 'string' ? input.questions[0].question : 'Asking you a question';
  if (name === 'ExitPlanMode') return 'Waiting for you to approve its plan';
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return `Using ${[...new Set(mcp[1].replace(/^claude_ai_|^plugin_/, '').split(/[_-]+/).filter((w) => w !== 'mcp'))].join(' ')}`;
  return `Using ${name}`;
}

/**
 * @param {any[]} rows  the end of a transcript, oldest first
 * @param {any} [before]  what an earlier read of the same transcript found
 */
export function readTurns(rows, before) {
  let title = before?.title ?? '';
  let dir = before?.dir ?? '';
  let app = before?.app ?? '';
  let lastText = before?.lastText ?? '';
  let lastPrompt = before?.lastPrompt ?? '';
  let doing = '';
  let updatedAt = 0;
  /** @type {number | null} */
  let turnStartedAt = before?.turnStartedAt ?? null;
  /** @type {string | null} */
  let limit = null;
  let interrupted = false;
  let unfinished = false;
  /** @type {Map<string, { name: string, input: any }>} */
  const pending = new Map();
  for (const row of rows) {
    if (row.type === 'ai-title' && typeof row.aiTitle === 'string') title = row.aiTitle;
    if (row.isSidechain) continue;
    if (typeof row.cwd === 'string') dir = row.cwd;
    if (typeof row.entrypoint === 'string') app = row.entrypoint;
    if (row.type !== 'user' && row.type !== 'assistant') continue;
    const at = Date.parse(row.timestamp) || 0;
    const content = row.message?.content;
    if (row.type === 'user') {
      for (const b of Array.isArray(content) ? content : []) if (b?.type === 'tool_result') pending.delete(b.tool_use_id);
      const raw = textOf(content);
      if (raw.startsWith('[Request interrupted')) {
        interrupted = true;
        unfinished = false;
        pending.clear();
        updatedAt = Math.max(updatedAt, at);
        continue;
      }
      const prompt = promptOf(row);
      const isResult = Array.isArray(content) && content.some((b) => b?.type === 'tool_result');
      if (!prompt && !isResult) continue;
      if (prompt) {
        lastPrompt = prompt;
        turnStartedAt = at || turnStartedAt;
        doing = '';
      }
      limit = null;
      interrupted = false;
      unfinished = true;
    } else {
      const text = textOf(content).trim();
      if (row.isApiErrorMessage) {
        limit = row.error === 'rate_limit' || /hit your .*limit/i.test(text) ? text : null;
        unfinished = !limit;
        pending.clear();
        updatedAt = Math.max(updatedAt, at);
        continue;
      }
      if (text) {
        lastText = text;
        doing = text;
      }
      for (const b of Array.isArray(content) ? content : []) {
        if (b?.type !== 'tool_use') continue;
        pending.set(b.id, { name: String(b.name), input: b.input });
        doing = describeTool(String(b.name), b.input);
      }
      limit = null;
      interrupted = false;
      unfinished = !['end_turn', 'stop_sequence', 'max_tokens', 'refusal'].includes(row.message?.stop_reason);
    }
    updatedAt = Math.max(updatedAt, at);
  }
  const asks = [...pending.values()].map((t) => t.name);
  /** @type {Session['waitingOn']} */
  const waitingOn = asks.includes('AskUserQuestion') ? 'question' : asks.includes('ExitPlanMode') ? 'plan' : null;
  if (waitingOn) lastText = doing;
  return { title, dir, app, lastText, lastPrompt, doing, updatedAt, turnStartedAt, limit, interrupted, unfinished, waitingOn };
}

/** @param {string} path @param {number} size @param {{ size: number, value: any } | undefined} seen */
async function turnsOf(path, size, seen) {
  const text = await readTail(path, size, TAIL);
  const rows = parseLines(text);
  if (seen && size >= seen.size && size - seen.size < TAIL) return readTurns(rows, seen.value.turns);
  const near = readTurns(rows);
  if ((near.turnStartedAt && near.title) || size <= TAIL) return near;
  return readTurns(rows, await lookBack(path, size - Buffer.byteLength(text), near));
}

/**
 * What the end of a log didn't show, like when a long turn began: walks back
 * from there and stops once nothing is missing.
 * @param {string} path @param {number} end @param {ReturnType<typeof readTurns>} near
 */
async function lookBack(path, end, near) {
  const { title, lastText, lastPrompt, turnStartedAt } = near;
  const found = { title, lastText, lastPrompt, turnStartedAt };
  for await (const line of linesBack(path, end, FAR_TAIL)) {
    if (found.title && found.lastText && found.turnStartedAt) break;
    // Tool output is most of a long turn, and never what's missing.
    if (line.includes('"tool_result"')) continue;
    const one = readTurns(parseLines(line.toString()));
    found.title ||= one.title;
    if (!one.waitingOn) found.lastText ||= one.lastText;
    found.lastPrompt ||= one.lastPrompt;
    found.turnStartedAt ??= one.turnStartedAt;
  }
  return found;
}

/** @param {any} pid */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === 'EPERM';
  }
}

/** Sessions open right now: id → status. @param {string} dir */
async function liveStatus(dir) {
  /** @type {Map<string, string>} */
  const live = new Map();
  const names = await readdir(join(dir, 'sessions')).catch(() => /** @type {string[]} */ ([]));
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue;
    try {
      const s = JSON.parse(await readFile(join(dir, 'sessions', name), 'utf8'));
      if (typeof s.sessionId === 'string' && Number.isInteger(s.pid) && alive(s.pid)) live.set(s.sessionId, String(s.status ?? ''));
    } catch {
      // Being rewritten right now; the next look will catch it.
    }
  }
  return live;
}

/** @param {string} entrypoint */
function appName(entrypoint) {
  if (/vscode/.test(entrypoint)) return 'vscode';
  if (/desktop/.test(entrypoint)) return 'desktop';
  if (/^cli$/.test(entrypoint)) return 'terminal';
  return 'other';
}

/**
 * @param {{ env: NodeJS.ProcessEnv, since: number, cache: Map<string, Cached> }} o
 * @returns {Promise<{ found: boolean, sessions: (Session & { path: string, firstPrompt: string })[] }>}
 */
export async function claudeSessions({ env, since, cache }) {
  const dir = claudeDir(env);
  const root = join(dir, 'projects');
  const folders = await readdir(root, { withFileTypes: true }).catch(() => null);
  if (!folders) return { found: false, sessions: [] };
  const live = await liveStatus(dir);
  const paths = (
    await Promise.all(
      folders.filter((f) => f.isDirectory()).map(async (f) => (await readdir(join(root, f.name)).catch(() => [])).filter((n) => CHAT.test(n)).map((n) => join(root, f.name, n))),
    )
  ).flat();
  const sessions = await fewAtOnce(paths, async (path) => {
    const info = await stat(path).catch(() => null);
    if (!info || info.mtimeMs < since || info.size === 0) return null;
    let hit = cache.get(path);
    if (!hit || hit.size !== info.size || hit.mtimeMs !== info.mtimeMs) {
      // The start of a chat never changes, so it's read once.
      const head = hit?.value.head ?? headOf(parseLines(await readHead(path, HEAD)));
      hit = { size: info.size, mtimeMs: info.mtimeMs, value: { head, turns: await turnsOf(path, info.size, hit) } };
      cache.set(path, hit);
    }
    const { head, turns } = hit.value;
    if (!turns.updatedAt || turns.updatedAt < since) return null;
    const sessionId = basename(path, '.jsonl');
    const status = live.get(sessionId);
    // Without a live entry, a turn that moved in the last two minutes is still going.
    const running = status !== undefined ? status === 'busy' || /wait/.test(status) : turns.unfinished && Date.now() - info.mtimeMs < 120_000;
    return {
      tool: 'claude-code',
      sessionId,
      title: turns.title,
      startDir: head.dir || turns.dir,
      dir: turns.dir || head.dir,
      app: appName(turns.app || head.app),
      startedAt: head.startedAt || turns.updatedAt,
      updatedAt: running ? Math.max(turns.updatedAt, info.mtimeMs) : turns.updatedAt,
      turnStartedAt: turns.turnStartedAt,
      running,
      waitingOn: turns.waitingOn ?? (status && /wait/.test(status) ? /** @type {const} */ ('approval') : null),
      limit: turns.limit,
      interrupted: turns.interrupted,
      unfinished: turns.unfinished,
      lastText: turns.lastText,
      lastPrompt: turns.lastPrompt || head.firstPrompt,
      doing: turns.doing,
      firstPrompt: head.firstPrompt,
      path,
    };
  });
  return { found: true, sessions: sessions.filter((s) => s !== null) };
}

/** @param {any[]} rows */
function headOf(rows) {
  const first = rows.find((r) => typeof r.cwd === 'string');
  const prompt = rows.map(promptOf).find(Boolean) ?? '';
  return { dir: first?.cwd ?? '', app: first?.entrypoint ?? '', startedAt: Date.parse(first?.timestamp) || 0, firstPrompt: prompt };
}

/**
 * The last few messages, for the detail view.
 * @param {string} path @param {number} count
 */
export async function claudeMessages(path, count) {
  const rows = parseLines(await readTail(path, (await stat(path)).size, TAIL));
  const out = [];
  for (const row of rows) {
    if (row.isSidechain) continue;
    const text = row.type === 'assistant' ? textOf(row.message?.content).trim() : promptOf(row);
    if (text) out.push({ from: row.type === 'assistant' ? 'agent' : 'you', text, at: Date.parse(row.timestamp) || 0 });
  }
  return out.slice(-count);
}
