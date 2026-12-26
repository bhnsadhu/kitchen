// @ts-check
// What the kitchen board shows: turns raw chat facts into one of four states.
// Pure logic, no Node imports, so the website can run it too.

/** @typedef {'needs-you'|'cooking'|'back-burner'|'done'} BoardState */

/**
 * What a session reader found out about one chat. Facts only, no judgement.
 * @typedef {object} Session
 * @property {string} tool            provider id, e.g. claude-code
 * @property {string} sessionId
 * @property {string} title
 * @property {string} startDir        folder the chat was opened in
 * @property {string} dir             folder it worked in last
 * @property {string} app             vscode | terminal | desktop | other
 * @property {number} startedAt       ms
 * @property {number} updatedAt       ms, last message
 * @property {number | null} turnStartedAt  ms, when the current or last turn began
 * @property {boolean} running        a turn is in progress right now
 * @property {'question'|'plan'|'approval'|null} waitingOn  stopped mid-turn for the person
 * @property {string | null} limit    the usage-limit message that ended the last turn
 * @property {boolean} interrupted    the person stopped the last turn
 * @property {boolean} unfinished     the last turn never finished
 * @property {string} lastText        the agent's last words
 * @property {string} lastPrompt      the person's last words
 * @property {string} doing           what it's doing right now
 */

export const STATES = /** @type {BoardState[]} */ (['needs-you', 'cooking', 'back-burner', 'done']);

/** A question nobody answered for this long moves to the back burner. */
export const QUESTION_TTL_MS = 24 * 3_600_000;

/**
 * Does this reply end by handing something back to the person? Looks only at
 * the last two paragraphs, because questions earlier on are usually answered.
 * @param {string} text
 */
export function askedYou(text) {
  const plain = text.replace(/```[\s\S]*?```/g, ' ').replace(/`[^`]*`/g, 'x').trim();
  const paragraphs = plain.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const last = paragraphs.at(-1) ?? '';
  if (/\?["')*_\s]*$/.test(last)) return true;
  const tail = paragraphs.slice(-2).join('\n');
  // "If anything looks off, tell me" is an offer. "Tell me when it's done" is a request.
  return tail
    .split(/(?<=[.!?])\s+|\n/)
    .some((s) => !/^\W*(if|whenever|when you want|just)\b/i.test(s) && /\b(tell me|let me know|say) (when|which|what|once|whether|how)\b/i.test(s) && !/,?\s+(if|should) (you|anything|something)\b/i.test(s));
}

/**
 * @param {Session} s
 * @param {number} now
 * @returns {{ state: BoardState, reason: string }}
 */
export function classify(s, now) {
  if (s.waitingOn && (s.running || now - s.updatedAt < QUESTION_TTL_MS)) return { state: 'needs-you', reason: s.waitingOn };
  if (s.running) return { state: 'cooking', reason: 'working' };
  if (s.limit) return { state: 'back-burner', reason: 'limit' };
  if (s.interrupted) return { state: 'back-burner', reason: 'interrupted' };
  if (s.unfinished || s.waitingOn) return { state: 'back-burner', reason: s.waitingOn ?? 'stopped' };
  if (askedYou(s.lastText)) return { state: now - s.updatedAt < QUESTION_TTL_MS ? 'needs-you' : 'back-burner', reason: 'question' };
  return { state: 'done', reason: 'finished' };
}

/**
 * The part of a reply worth reading at a glance: the closing question when
 * there is one, else the opening line. Markdown marks are dropped.
 * @param {string} text
 * @param {{ max?: number, end?: boolean }} [o]
 */
export function gist(text, { max = 180, end = false } = {}) {
  const paragraphs = text
    .replace(/```[\s\S]*?```/g, ' ')
    .split(/\n\s*\n/)
    .map(plainText)
    .filter(Boolean);
  const line = (end ? paragraphs.at(-1) : paragraphs[0]) ?? '';
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

/** @param {string} md */
export function plainText(md) {
  return md
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(?:#{1,6}|[-*+]|\d+\.|>)\s+/gm, '')
    .replace(/(\*\*|__|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Most urgent first; inside a state, newest first.
 * @template {{ state: BoardState, updatedAt: number }} T
 * @param {T[]} cards
 * @returns {T[]}
 */
export function sortCards(cards) {
  return [...cards].sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state) || b.updatedAt - a.updatedAt);
}

/** @param {{ state: BoardState }[]} cards */
export function countStates(cards) {
  const counts = { 'needs-you': 0, cooking: 0, 'back-burner': 0, done: 0 };
  for (const c of cards) counts[c.state] += 1;
  return counts;
}
