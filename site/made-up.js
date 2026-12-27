// @ts-check
// What the website shows: chats and days nobody had, in the shape Kitchen reads
// them in. What it makes of them is worked out by its own code.
import { classify, countStates, sortCards } from '/core/board.js';
import { heat, lastDays } from '/core/heat.js';
import { dice } from '/letters.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// ── chats ─────────────────────────────────────────────────────────────────────

/**
 * asks: what it stops for. says: its question, when that's what it stops for.
 * answers: what you can say, and what it does then.
 * @typedef {{ waitingOn: 'question' | 'plan', says: string, answers: [string, string][] }} Ask
 * @typedef {import('../src/core/board.js').Session & { project: string, does: string[], ask?: Ask, git?: any }} Chat
 */

/** @param {number} now @param {any} o @returns {Chat} */
const chat = (now, o) => ({ sessionId: o.project, startDir: '', dir: '', app: 'vscode', running: false, waitingOn: null, limit: null, interrupted: false, unfinished: false, lastText: '', lastPrompt: '', doing: o.does?.[0] ?? '', does: [], startedAt: now - o.ago, turnStartedAt: now - o.ago, updatedAt: now - o.ago, ...o });

/** @param {number} now @returns {Chat[]} */
export const chats = (now) => [
  chat(now, {
    project: 'billing', tool: 'claude-code', title: 'Add refunds', ago: 2 * MIN, waitingOn: 'question', does: ['Editing refunds.ts', 'Writing the refund form', 'Running the tests', 'Reading receipt.tsx'],
    ask: { waitingOn: 'question', says: 'Should refunds go back to the card, or to store credit?', answers: [['The card', 'Sending refunds back to the card'], ['Store credit', 'Turning refunds into store credit']] },
  }),
  chat(now, { project: 'api', tool: 'codex', title: 'Rate limits', ago: 4 * MIN, running: true, does: ['Running the tests', 'Editing limiter.ts', 'Reading server.ts', 'Testing 1,000 requests'] }),
  chat(now, {
    project: 'mobile-app', tool: 'codex', title: 'Build the login screen', ago: 17 * MIN, running: true, does: ['Writing the login screen', 'Editing LoginScreen.tsx', 'Checking it on a small phone', 'Reading auth.ts'],
    ask: { waitingOn: 'question', says: 'Should people stay signed in for a week, or for a month?', answers: [['A week', 'Keeping people signed in for a week'], ['A month', 'Keeping people signed in for a month']] },
  }),
  chat(now, {
    project: 'storefront', tool: 'claude-code', title: 'Speed up checkout', ago: 38 * MIN, running: true, does: ['Editing checkout.ts', 'Timing the checkout page', 'Looking for slow queries', 'Reading cart.ts'],
    ask: { waitingOn: 'plan', says: 'The plan: load the cart once and keep it. Should I build it?', answers: [['Build it', 'Building the plan'], ['Keep planning', 'Working on a second plan']] },
  }),
  chat(now, { project: 'landing-page', tool: 'claude-code', title: 'Rebuild the pricing section', ago: 2 * HOUR, limit: 'You’ve hit your limit' }),
  chat(now, { project: 'search', tool: 'codex', title: 'Typo-tolerant results', ago: DAY, interrupted: true }),
  chat(now, { project: 'docs', tool: 'claude-code', title: 'Write the quick start', ago: 3 * DAY, lastText: 'Want me to publish it?' }),
  chat(now, { project: 'infra', tool: 'codex', title: 'Move the backups', ago: 5 * DAY, unfinished: true }),
  chat(now, { project: 'billing', sessionId: 'invoices', tool: 'claude-code', title: 'Invoice emails', ago: 3 * HOUR, lastText: 'Invoices go out as soon as they are paid.', git: { dirty: 0, ahead: 2 } }),
  chat(now, { project: 'design-system', tool: 'codex', title: 'Dark buttons', ago: 7 * HOUR, lastText: 'All buttons have a dark version now.', git: { dirty: 3, ahead: 0 } }),
];

/** It works again, from now on. @param {Chat} c @param {number} now @param {string} [doing] */
export const cook = (c, now, doing = c.does[0]) => void Object.assign(c, { running: true, waitingOn: null, lastText: '', doing, turnStartedAt: now, updatedAt: now });
/** It stops and asks you something. @param {Chat} c @param {number} now */
export const stop = (c, now) => void (c.ask && Object.assign(c, { running: true, waitingOn: c.ask.waitingOn, updatedAt: now }));
/** It's done. @param {Chat} c @param {number} now */
export const finish = (c, now) => void Object.assign(c, { running: false, waitingOn: null, lastText: 'All tests pass.', updatedAt: now });

/** What happens on the board while someone watches, one thing at a time. The end leads back to the start. @type {[string, (c: Chat, now: number) => void][]} */
export const STORY = [
  ['billing', cook],
  ['storefront', stop],
  ['api', finish],
  ['storefront', cook],
  ['mobile-app', stop],
  ['api', cook],
  ['mobile-app', cook],
  ['billing', stop],
];

/** The board, the way Kitchen makes it. @param {Chat[]} all @param {number} now */
export function boardOf(all, now) {
  const cards = sortCards(
    all.map((c) => {
      const { state, reason } = classify(c, now);
      return { id: c.sessionId, kind: 'chat', tool: c.tool, title: c.title, project: c.project, state, reason, line: state === 'cooking' ? c.doing : reason === 'question' ? c.ask?.says ?? '' : '', startedAt: c.startedAt, turnStartedAt: c.turnStartedAt, updatedAt: state === 'cooking' ? c.turnStartedAt ?? c.startedAt : c.updatedAt, app: c.app, git: c.git ?? null };
    }),
  );
  return { cards, counts: countStates(cards), projects: [] };
}

// ── days ──────────────────────────────────────────────────────────────────────

/**
 * hours: when they tend to start. wide: how far they stray from that, in hours.
 * busy: chats on a normal day. mix: Claude Code's part of them.
 * @typedef {{ seed: number, hours: number[], wide: number, busy: number, mix: number }} Habit
 */

/** Somebody's month for every part of the day. @type {Record<import('../src/core/heat.js').When, Habit>} */
export const HABITS = {
  night: { seed: 3, hours: [22, 23, 24, 25, 26, 21, 14], wide: 2.2, busy: 9, mix: 0.62 },
  morning: { seed: 5, hours: [6, 7, 8, 9, 7, 8, 15], wide: 1.6, busy: 8, mix: 0.4 },
  afternoon: { seed: 11, hours: [12, 13, 14, 15, 13, 14, 9], wide: 1.8, busy: 10, mix: 0.7 },
  evening: { seed: 8, hours: [17, 18, 19, 20, 19, 18, 11], wide: 1.7, busy: 8, mix: 0.5 },
  always: { seed: 21, hours: [1, 4, 7, 10, 13, 16, 19, 22], wide: 3, busy: 22, mix: 0.55 },
};

/** @param {Habit} habit @param {number} now @param {number} [days] */
export function monthOf({ seed, hours, wide, busy, mix }, now, days = 30) {
  const roll = dice(seed);
  const rows = lastDays(now, days + 1);
  /** @type {import('../src/core/heat.js').Work[]} */
  const works = [];
  for (const { from: midnight } of rows) {
    const count = Math.round(busy * (0.4 + roll() * 1.1) * ([0, 6].includes(new Date(midnight).getDay()) ? 0.7 : 1));
    for (let i = 0; i < count; i++) {
      const hour = hours[Math.floor(roll() * hours.length)] + (roll() + roll() - 1) * wide;
      const from = midnight + hour * HOUR;
      const to = Math.min(now, from + (0.15 + roll() ** 2 * 2.4) * HOUR);
      const tool = roll() < mix ? 'claude-code' : 'codex';
      if (to > from) works.push({ tool, spans: [[from, to]], prompts: [from] });
    }
  }
  return heat(works, rows.slice(1));
}
