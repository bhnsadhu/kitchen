// @ts-check
// Everything on the board: chats from every agent on this computer plus the
// tasks Kitchen is running, with each project's git state.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { classify, countStates, gist, sortCards } from '../core/board.js';
import { heat, lastDays } from '../core/heat.js';
import { redact } from '../core/redact.js';
import { claudeMessages, claudeSessions } from './sessions/claude-code.js';
import { codexMessages, codexSessions } from './sessions/codex.js';
import { claudeWork, codexWork } from './sessions/work.js';
import { openProject, PROJECT_DIR, slugify, writeAtomic } from './store.js';
import { UserError } from './errors.js';

/** @typedef {import('./app.js').App} App */
/** @typedef {import('../core/board.js').Session & { path: string, firstPrompt: string }} FoundSession */
/** @typedef {import('../core/relay.js').RunRecord} RunRecord */

const DAY = 24 * 3_600_000;
const LOOK_BACK_MS = 30 * DAY;
const DONE_FOR_MS = 14 * DAY;
const GIT_TTL_MS = 20_000;
/** Claude Code clears its logs after 30 days, so there's no looking further back. */
const HEAT_DAYS = 30;
const RELAY_MARK = '# Kitchen relay:';
/** A chat's or a task's id, like claude-code:1234. */
export const CARD_ID = /^[a-z-]+:[\w.-]+$/i;
/** What a task's agent is busy with, by role. @type {Record<string, string>} */
const DOING = { plan: 'Planning', build: 'Building', review: 'Reviewing', fix: 'Fixing', ask: 'Answering' };

/** @param {string} path */
function real(path) {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** @param {string} text @param {number} max */
const clean = (text, max) => gist(redact(text).text, { max });

/**
 * Where Kitchen keeps its own records for a project. A project that has a
 * .kitchen folder uses it; any other keeps its repo untouched and the records
 * go under ~/.kitchen/projects.
 * @param {string} home @param {string} root
 */
export function projectStore(home, root) {
  if (existsSync(join(root, PROJECT_DIR)) && real(join(root, PROJECT_DIR)) !== real(home)) return openProject(root);
  const key = createHash('sha256').update(root).digest('hex').slice(0, 8);
  return openProject(root, { base: join(home, 'projects', `${slugify(basename(root))}-${key}`) });
}

/** @param {string} cwd @returns {Promise<{ branch: string, dirty: number, ahead: number } | null>} */
function gitState(cwd) {
  return new Promise((done) => {
    execFile('git', ['status', '--porcelain=v2', '--branch'], { cwd, timeout: 5000, maxBuffer: 4_000_000, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } }, (err, out) => {
      if (err) return done(null);
      const lines = out.split('\n');
      const branch = lines.find((l) => l.startsWith('# branch.head '))?.slice(14) ?? '';
      const ahead = Number(/^# branch\.ab \+(\d+)/m.exec(out)?.[1] ?? 0);
      done({ branch, ahead, dirty: lines.filter((l) => l && !l.startsWith('#')).length });
    });
  });
}

/** @param {string} s */
const shellQuote = (s) => `'${s.replace(/'/g, `'\\''`)}'`;

/** @param {{ tool: string, sessionId: string, startDir: string }} s */
export function resumeCommand(s) {
  const run = s.tool === 'claude-code' ? `claude --resume ${s.sessionId}` : `codex resume ${s.sessionId}`;
  return `cd ${shellQuote(s.startDir)} && ${run}`;
}

/**
 * @param {App} app
 * @param {{ runs?: () => RunRecord[], scan?: { claude: typeof claudeSessions, codex: typeof codexSessions }, launch?: (cmd: string, args: string[]) => void }} [o]
 */
export function createBoard(app, o = {}) {
  const home = app.home.home;
  const scan = o.scan ?? { claude: claudeSessions, codex: codexSessions };
  const launch =
    o.launch ??
    ((cmd, args) => {
      const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
      child.on('error', () => {});
      child.unref();
    });
  /** @type {Map<string, any>} */
  const cache = new Map();
  /** @type {Parameters<typeof claudeWork>[0]['cache']} */
  const watched = new Map();
  /** @type {Map<string, { at: number, value: ReturnType<typeof gitState> }>} */
  const gitStates = new Map();
  /** @type {Map<string, FoundSession>} */
  let known = new Map();
  /** @type {Set<string>} */
  let projectPaths = new Set();
  const clearedFile = join(home, 'cleared.json');
  const temp = [tmpdir(), '/tmp', '/private/tmp', '/var/folders', '/private/var/folders'].map(real);
  const userHome = real(app.env.HOME || homedir());

  /** @param {string} dir */
  const isTemp = (dir) => temp.some((t) => dir === t || dir.startsWith(`${t}/`)) && !dir.startsWith(`${real(home)}/`);

  /** @param {string} dir */
  const rootOf = (dir) => {
    let at = dir;
    for (;;) {
      if (existsSync(join(at, '.git'))) return at;
      const up = dirname(at);
      if (up === at || at === userHome) return dir;
      at = up;
    }
  };

  /** @param {string} root */
  const gitOf = (root) => {
    const hit = gitStates.get(root);
    if (hit && Date.now() - hit.at < GIT_TTL_MS) return hit.value;
    const value = gitState(root);
    gitStates.set(root, { at: Date.now(), value });
    return value;
  };

  /** @returns {Promise<Record<string, number>>} */
  const loadCleared = async () => {
    try {
      return JSON.parse(await readFile(clearedFile, 'utf8'));
    } catch {
      return {};
    }
  };

  /** Past tasks, newest first, from every project Kitchen has run in. */
  const savedRuns = async () => {
    const base = join(home, 'projects');
    const names = await readdir(base).catch(() => /** @type {string[]} */ ([]));
    const stores = names.map((n) => openProject('', { base: join(base, n) }));
    for (const p of new Set([...projectPaths, ...(app.root ? [app.root] : [])])) if (existsSync(join(p, PROJECT_DIR))) stores.push(projectStore(home, p));
    const lists = await Promise.all(
      stores.map(async (s) => Promise.all((await s.listRunIds()).slice(0, 5).map((id) => s.loadRun(id).catch(() => null)))),
    );
    return lists.flat().filter((r) => r !== null);
  };

  /** @param {RunRecord} run @param {boolean} active */
  const runCard = (run, active) => {
    const step = run.steps.find((s) => s.status === 'running') ?? [...run.steps].reverse().find((s) => s.status !== 'pending' && s.status !== 'skipped') ?? run.steps[0];
    const at = Date.parse(run.finishedAt ?? step?.startedAt ?? run.startedAt) || 0;
    const ok = run.status === 'completed';
    const failed = run.steps.find((s) => s.error)?.error?.message;
    return {
      id: `task:${run.id}`,
      kind: 'task',
      tool: step?.provider ?? 'kitchen',
      title: clean(run.task, 90),
      project: basename(run.cwd),
      path: run.cwd,
      state: /** @type {import('../core/board.js').BoardState} */ (active ? 'cooking' : ok ? 'done' : 'unfinished'),
      reason: active ? 'working' : ok ? 'finished' : run.status === 'cancelled' ? 'interrupted' : run.status === 'running' ? 'stopped' : 'failed',
      line: active ? (step?.status === 'pending' ? 'Getting started' : DOING[step?.role ?? ''] ?? 'Working') : ok ? clean(run.steps.at(-1)?.output ?? '', 180) : failed ? clean(failed, 180) : 'Stopped before it finished.',
      steps: run.steps.map((s) => ({ role: s.role, tool: s.provider, status: s.status })),
      startedAt: Date.parse(run.startedAt) || at,
      turnStartedAt: Date.parse(run.startedAt) || at,
      updatedAt: at,
      app: 'kitchen',
      folderGone: false,
      git: /** @type {Awaited<ReturnType<typeof gitState>>} */ (null),
    };
  };

  /** @param {{ git?: boolean }} [o]  without git is quicker, for when nobody sees it */
  async function snapshot({ git = true } = {}) {
    const now = Date.now();
    const since = now - LOOK_BACK_MS;
    const [claude, codex, cleared] = await Promise.all([
      scan.claude({ env: app.env, since, cache }),
      scan.codex({ env: app.env, since, cache }),
      loadCleared(),
    ]);
    /** @type {typeof known} */
    const next = new Map();
    const cards = [];
    let hidden = 0;
    /** @type {Map<string, number>} */
    const roots = new Map();
    for (const s of [...claude.sessions, ...codex.sessions]) {
      // Kitchen's own relay steps show up as tasks, not as separate chats.
      if (s.firstPrompt.startsWith(RELAY_MARK) || !s.startDir) continue;
      const dir = real(s.dir || s.startDir);
      if (isTemp(dir)) {
        hidden++;
        continue;
      }
      const { state, reason } = classify(s, now);
      const gone = !existsSync(dir);
      if (state === 'done' && (gone || now - s.updatedAt > DONE_FOR_MS)) {
        hidden++;
        continue;
      }
      const root = gone ? dir : rootOf(dir);
      if (!gone && root !== userHome) roots.set(root, Math.max(roots.get(root) ?? 0, s.updatedAt));
      const id = `${s.tool}:${s.sessionId}`;
      next.set(id, s);
      if ((cleared[id] ?? 0) >= s.updatedAt && state !== 'cooking') continue;
      const line = state === 'cooking' ? s.doing || 'Getting started' : reason === 'limit' ? s.limit ?? '' : s.lastText;
      cards.push({
        id,
        kind: 'chat',
        tool: s.tool,
        title: s.title || clean(s.firstPrompt, 60) || 'Untitled chat',
        project: root === userHome ? 'Home folder' : basename(root),
        path: root,
        state,
        reason,
        line: reason === 'question' ? gist(redact(line).text, { max: 220, end: true }) : clean(line, 180),
        steps: null,
        startedAt: s.startedAt,
        turnStartedAt: s.turnStartedAt,
        // While it runs this would change every second and tell nobody anything.
        updatedAt: state === 'cooking' ? s.turnStartedAt ?? s.startedAt : s.updatedAt,
        app: s.app,
        folderGone: gone,
        git: !git || gone || root === userHome ? null : await gitOf(root),
      });
    }
    const live = o.runs?.() ?? [];
    const liveIds = new Set(live.map((r) => r.id));
    for (const r of live) cards.push(runCard(r, true));
    for (const r of await savedRuns()) {
      if (liveIds.has(r.id)) continue;
      const card = runCard(r, false);
      if (now - card.updatedAt > DONE_FOR_MS || (cleared[card.id] ?? 0) >= card.updatedAt) continue;
      cards.push(card);
    }
    const projects = await projectList(roots);
    projectPaths = new Set(projects.map((p) => p.path));
    // Only now: a click during a look still finds its chat.
    known = next;
    const sorted = sortCards(cards);
    return { counts: countStates(sorted), cards: sorted, projects, hidden, sources: { claude: claude.found, codex: codex.found } };
  }

  /**
   * Projects you can send work to: ones agents worked in lately, then the git
   * folders sitting next to them.
   * @param {Map<string, number>} roots
   */
  async function projectList(roots) {
    if (app.root) roots.set(real(app.root), roots.get(real(app.root)) ?? 0);
    const recent = [...roots].sort((a, b) => b[1] - a[1]).map(([path]) => path);
    const beside = [];
    for (const parent of new Set(recent.map((p) => dirname(p)))) {
      if (parent === userHome || parent === '/') continue;
      for (const d of await readdir(parent, { withFileTypes: true }).catch(() => [])) {
        const path = join(parent, d.name);
        if (d.isDirectory() && !roots.has(path) && existsSync(join(path, '.git'))) beside.push(path);
      }
    }
    return [...recent.map((path) => ({ path, name: basename(path), recent: true })), ...beside.sort().map((path) => ({ path, name: basename(path), recent: false }))];
  }

  /** @param {string} id */
  const find = (id) => {
    const s = known.get(id);
    if (!s) throw new UserError('That chat is no longer on the board.');
    return s;
  };

  return {
    snapshot,

    /** When agents cook: today, this week and the last 30 days. */
    async heat() {
      const now = Date.now();
      const days = lastDays(now, HEAT_DAYS);
      const o = { env: app.env, since: days[0].from, cache: watched, skip: (/** @type {string} */ dir) => Boolean(dir) && isTemp(real(dir)) };
      const works = (await Promise.all([claudeWork(o), codexWork(o)])).flat();
      return { now, day: heat(works, days.slice(-1)), week: heat(works, days.slice(-7)), month: heat(works, days) };
    },

    /** Only folders the board already knows can get work. @param {string} path */
    hasProject: (path) => projectPaths.has(path),

    /** @param {string} id */
    async detail(id) {
      const s = find(id);
      const messages = await (s.tool === 'claude-code' ? claudeMessages(s.path, 6) : codexMessages(s.path, 6)).catch(() => {
        throw new UserError('Kitchen can’t read this chat’s log. It may have been deleted.');
      });
      return {
        id,
        command: resumeCommand(s),
        app: s.app,
        messages: messages.map((m) => {
          const text = redact(m.text).text;
          return { ...m, text: text.length > 1600 ? `${text.slice(0, 1600).trimEnd()}…` : text };
        }),
      };
    },

    /**
     * Reopen a chat where it lives: VS Code for chats started there, else a
     * terminal running the agent's own resume command.
     * @param {string} id
     */
    async open(id) {
      const s = find(id);
      if (!/^[0-9a-f-]{36}$/i.test(s.sessionId)) throw new UserError('This chat has an id Kitchen does not recognise.');
      const command = resumeCommand(s);
      if (process.platform !== 'darwin' && !o.launch) return { opened: null, command };
      if (s.app === 'vscode') {
        const inFolder = existsSync(s.startDir) && real(s.startDir) !== userHome;
        if (inFolder) {
          launch('open', ['-a', 'Visual Studio Code', s.startDir]);
          // The link goes to whichever window is in front, so let this one get there.
          await new Promise((r) => setTimeout(r, o.launch ? 0 : 900));
        }
        launch('open', [s.tool === 'claude-code' ? `vscode://anthropic.claude-code/open?session=${s.sessionId}` : `vscode://openai.chatgpt/local/${s.sessionId}`]);
        return { opened: 'vscode', command };
      }
      if (!existsSync(s.startDir)) throw new UserError(`The folder this chat was in is gone: ${s.startDir}`);
      const file = join(home, 'open', `${s.sessionId}.command`);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, `#!/bin/sh\n${command}\n`, { mode: 0o700 });
      await chmod(file, 0o700);
      launch('open', [file]);
      return { opened: 'terminal', command };
    },

    /** Take a card off the board. It comes back if the chat gets a new message. @param {string} id */
    async clear(id) {
      if (!CARD_ID.test(id)) throw new UserError('That is not a card on the board.');
      const cleared = await loadCleared();
      const cutoff = Date.now() - LOOK_BACK_MS;
      const kept = Object.fromEntries(Object.entries(cleared).filter(([, at]) => at > cutoff));
      await writeAtomic(clearedFile, `${JSON.stringify({ ...kept, [id]: Date.now() }, null, 2)}\n`, 0o600);
      return { cleared: id };
    },

    /** @param {string} id */
    async restore(id) {
      const cleared = await loadCleared();
      delete cleared[id];
      await writeAtomic(clearedFile, `${JSON.stringify(cleared, null, 2)}\n`, 0o600);
      return { restored: id };
    },
  };
}
