import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askedYou, classify, countStates, gist, QUESTION_TTL_MS, sortCards } from '../src/core/board.js';

const NOW = Date.parse('2026-12-26T12:00:00Z');

/** @param {Partial<import('../src/core/board.js').Session>} o */
const session = (o) => ({
  tool: 'codex', sessionId: 'x', title: '', startDir: '/p', dir: '/p', app: 'vscode', startedAt: NOW - 60_000, updatedAt: NOW - 60_000, turnStartedAt: NOW - 60_000,
  running: false, waitingOn: null, limit: null, interrupted: false, unfinished: false, lastText: 'All done.', lastPrompt: '', doing: '', ...o,
});

test('a reply that hands something back counts as a question', () => {
  for (const t of ['Which one do you want?', 'I set it up.\n\nWant me to push it?', 'Pick a look?**', 'Run the installer.\n\nTell me when it finishes.', 'Let me know which one you like.'])
    assert.equal(askedYou(t), true, t);
});

test('polite endings and old questions do not count', () => {
  for (const t of [
    'Done. Everything passes.',
    'If anything looks off, let me know what you see.',
    'Why did it fail? The cache was stale.\n\nI cleared it.\n\nAll tests pass now.',
    'Fixed the search box.\n\n```js\nconst a = b ? c : d; // ok?\n```\n\nPushed.',
    '',
  ])
    assert.equal(askedYou(t), false, t);
});

test('each kind of chat lands in one state', () => {
  /** @type {[Partial<import('../src/core/board.js').Session>, string, string][]} */
  const cases = [
    [{ running: true, unfinished: true }, 'cooking', 'working'],
    [{ running: true, waitingOn: 'question' }, 'needs-you', 'question'],
    [{ running: true, waitingOn: 'approval' }, 'needs-you', 'approval'],
    [{ waitingOn: 'plan', unfinished: true }, 'needs-you', 'plan'],
    [{ limit: 'You hit your limit' }, 'back-burner', 'limit'],
    [{ interrupted: true }, 'back-burner', 'interrupted'],
    [{ unfinished: true }, 'back-burner', 'stopped'],
    [{ lastText: 'Ship it?' }, 'needs-you', 'question'],
    [{ lastText: 'Ship it?', updatedAt: NOW - QUESTION_TTL_MS - 1 }, 'back-burner', 'question'],
    [{ waitingOn: 'plan', updatedAt: NOW - QUESTION_TTL_MS - 1 }, 'back-burner', 'plan'],
    [{}, 'done', 'finished'],
  ];
  for (const [o, state, reason] of cases) assert.deepEqual(classify(session(o), NOW), { state, reason }, JSON.stringify(o));
});

test('gist picks one readable line', () => {
  const md = '## Fixed **two** bugs\n\n- `a.js` handles empty input\n\nSee [the docs](https://example.com). Want the rest?';
  assert.equal(gist(md), 'Fixed two bugs');
  assert.equal(gist(md, { end: true }), 'See the docs. Want the rest?');
  assert.equal(gist('x'.repeat(50), { max: 10 }), `${'x'.repeat(9)}…`);
});

test('most urgent first, newest first inside a state', () => {
  const cards = /** @type {any[]} */ ([{ id: 1, state: 'done', updatedAt: 9 }, { id: 2, state: 'cooking', updatedAt: 1 }, { id: 3, state: 'needs-you', updatedAt: 1 }, { id: 4, state: 'cooking', updatedAt: 5 }]);
  assert.deepEqual(sortCards(cards).map((c) => c.id), [3, 4, 2, 1]);
  assert.deepEqual(countStates(cards), { 'needs-you': 1, cooking: 2, 'back-burner': 0, done: 1 });
});
