// @ts-check
// What the Mac menu bar icon shows. Pure logic: src/mac/menubar.js draws it.
import { agent, ago, countWords, reasonWord, stateWord } from './words.js';

/** The icon has three flames, one for each agent cooking. */
const FLAMES = 3;
const MAX_ROWS = 6;
const MAX_NOTE = 60;

/**
 * One row of the menu: a heading, a gap, or something to click. Clicking sends
 * back its id: a chat's, or one of `page` and `quit`.
 * @typedef {{ head: string } | { gap: true } | { id: string, title: string, note?: string, who?: string, color?: string }} MenuRow
 * @typedef {{ lit: number, waiting: number, label: string, rows: MenuRow[] }} MenuBar
 * @typedef {{ id: string, kind: string, tool: string, project: string, state: import('./board.js').BoardState, reason: string, line: string, startedAt: number, turnStartedAt: number | null }} Card
 */

/** @param {string} text */
const short = (text) => (text.length > MAX_NOTE ? `${text.slice(0, MAX_NOTE - 1).trimEnd()}…` : text);

/**
 * @param {{ counts: Record<import('./board.js').BoardState, number>, cards: Card[] }} board
 * @param {number} now
 * @returns {MenuBar}
 */
export function menuBar({ counts, cards }, now) {
  const words = countWords(counts);
  /** @type {MenuRow[]} */
  const rows = [];
  /** @param {import('./board.js').BoardState} state @param {(c: Card) => string} note */
  const list = (state, note) => {
    const found = cards.filter((c) => c.state === state);
    if (found.length === 0) return;
    rows.push({ head: stateWord(state) });
    for (const c of found.slice(0, MAX_ROWS)) rows.push({ id: c.id, title: short(c.project), note: note(c), who: agent(c.tool).name, color: agent(c.tool).color });
    if (found.length > MAX_ROWS) rows.push({ id: 'page', title: `${found.length - MAX_ROWS} more` });
  };
  // A question is worth reading here. Its plan or a permission needs the chat.
  list('needs-you', (c) => short((c.reason === 'question' && c.line) || reasonWord(c.reason)));
  list('cooking', (c) => `${short(c.line)}, ${ago(c.turnStartedAt ?? c.startedAt, now)}`);
  if (rows.length === 0) rows.push({ head: words.cooking });
  rows.push({ gap: true }, { id: 'page', title: 'Open Kitchen', note: words['back-burner'] || undefined }, { gap: true });

  const orders = cards.filter((c) => c.kind === 'order' && c.state === 'cooking').length;
  rows.push({ id: 'quit', title: orders ? `Close Kitchen and stop ${orders === 1 ? 'its order' : `${orders} orders`}` : 'Close Kitchen' });
  return {
    lit: Math.min(FLAMES, counts.cooking),
    waiting: counts['needs-you'],
    label: `Kitchen: ${[words['needs-you'], words.cooking.toLowerCase()].filter(Boolean).join(', ')}`,
    rows,
  };
}
