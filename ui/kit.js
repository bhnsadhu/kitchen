// @ts-check
// Small shared pieces for every look.

/**
 * Make an element. Text is always text, so nothing from a chat can run here.
 * @param {string} tag @param {Record<string, any>} [props] @param {...(Node | string | null | undefined | false)} kids
 */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(.../** @type {(Node | string)[]} */ (kids.filter((x) => x !== null && x !== undefined && x !== false)));
  return el;
}

const AGENTS = /** @type {Record<string, { name: string, color: string }>} */ ({
  'claude-code': { name: 'Claude Code', color: '#ff9257' },
  codex: { name: 'Codex', color: '#6cacff' },
  gemini: { name: 'Gemini CLI', color: '#b39bff' },
  cursor: { name: 'Grok Build', color: '#6fe0b4' },
  mock: { name: 'Mock agent', color: '#8fdd80' },
});
/** @param {string | null} tool */
export const agent = (tool) => AGENTS[tool ?? ''] ?? { name: 'Kitchen', color: '#a8a8ab' };

const WORDS = /** @type {Record<string, string>} */ ({ 'needs-you': 'Needs you', cooking: 'Cooking', 'back-burner': 'Back burner', done: 'Done' });
/** @param {string} s */
export const stateWord = (s) => WORDS[s] ?? s;

const REASONS = /** @type {Record<string, string>} */ ({
  question: 'Asked you a question',
  plan: 'Wants you to approve its plan',
  approval: 'Waiting for your OK',
  limit: 'Ran out of usage',
  interrupted: 'You stopped it',
  stopped: 'Closed before it finished',
  failed: 'Hit an error',
  working: 'Working',
  finished: 'Finished',
});
/** @param {string} r */
export const reasonWord = (r) => REASONS[r] ?? '';

/** @param {number} at */
export function ago(at) {
  const s = Math.max(0, (Date.now() - at) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr`;
  const d = Math.floor(s / 86400);
  return d === 1 ? '1 day' : `${d} days`;
}

/** @param {any} git */
export function gitNote(git) {
  if (!git) return '';
  const bits = [];
  if (git.dirty) bits.push(`${git.dirty} file${git.dirty === 1 ? '' : 's'} not committed`);
  if (git.ahead) bits.push(`${git.ahead} commit${git.ahead === 1 ? '' : 's'} not pushed`);
  return bits.join(', ');
}

/** @param {string} method @param {string} path @param {unknown} [body] */
export async function api(method, path, body) {
  const res = await fetch(`/api/${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Kitchen did not answer. Is it still running in your terminal?'), { status: res.status, data });
  return data;
}
