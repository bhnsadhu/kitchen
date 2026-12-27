// @ts-check
// The words and colours Kitchen uses for agents, on the page and in the menu bar.

/** Chosen to be told apart by colour-blind people too, on black. */
const AGENTS = /** @type {Record<string, { name: string, color: string }>} */ ({
  'claude-code': { name: 'Claude Code', color: '#ff8a4c' },
  codex: { name: 'Codex', color: '#2ee6b6' },
  gemini: { name: 'Gemini CLI', color: '#6f8bff' },
  cursor: { name: 'Grok Build', color: '#f4ff61' },
  mock: { name: 'Mock agent', color: '#9a9aa2' },
});
/** @param {string | null} tool */
export const agent = (tool) => AGENTS[tool ?? ''] ?? { name: 'Kitchen', color: '#9a9aa2' };

const WORDS = /** @type {Record<string, string>} */ ({ 'needs-you': 'Needs you', cooking: 'Cooking', unfinished: 'Unfinished', done: 'Done' });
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

/** @param {number} at @param {number} [now] */
export function ago(at, now = Date.now()) {
  const s = Math.max(0, (now - at) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr`;
  const d = Math.floor(s / 86400);
  return d === 1 ? '1 day' : `${d} days`;
}

/**
 * The board in a few words: "1 needs you", "2 cooking".
 * @param {Record<import('./board.js').BoardState, number>} counts
 */
export function countWords(counts) {
  const waiting = counts['needs-you'];
  return {
    'needs-you': waiting ? `${waiting} need${waiting === 1 ? 's' : ''} you` : '',
    cooking: counts.cooking ? `${counts.cooking} cooking` : 'Nothing cooking',
    unfinished: counts.unfinished ? `${counts.unfinished} unfinished` : '',
  };
}
