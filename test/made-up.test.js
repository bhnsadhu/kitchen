// The chats and days the website makes up. What it shows of them is worked out
// by Kitchen's own code, so they have to say what the page says they do.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { sentence } from '../src/core/heat.js';

// The page gets these from where the website serves them.
const at = (/** @type {string} */ path) => new URL(path, import.meta.url).href;
registerHooks({ resolve: (spec, context, next) => next(spec.startsWith('/core/') ? at(`../src${spec}`) : /^(\/|\.\/)letters\.js$/.test(spec) ? at('../ui/letters.js') : spec, context) });
const { boardOf, chats, HABITS, monthOf, STORY } = await import('../site/made-up.js');
const { FILM, fileName } = await import('../ui/poster.js');

const NOW = new Date(2026, 0, 15, 15, 40).getTime();
/** @param {any[]} all */
const states = (all) => Object.fromEntries(boardOf(all, NOW).cards.map((c) => [c.id, c.state]));

test('every example cooks when the page says it does, at any time of any day', () => {
  for (const [when, habit] of Object.entries(HABITS))
    for (let day = 0; day < 14; day++)
      for (const hour of [1, 9, 15, 22]) {
        const month = monthOf(habit, new Date(2026, 0, 15 + day, hour, 20).getTime());
        assert.deepEqual([month.when, month.days], [when, 30], `day ${day}, ${hour}:20`);
      }
});

test('the board opens with all four states on it', () => {
  const { counts, cards } = boardOf(chats(NOW), NOW);
  assert.deepEqual(counts, { 'needs-you': 1, cooking: 3, unfinished: 4, done: 2 });
  assert.equal(new Set(cards.map((c) => c.id)).size, cards.length);
  for (const c of cards.filter((x) => ['needs-you', 'cooking'].includes(x.state))) assert.ok(c.line, `${c.id} says what it does or wants`);
});

test('the story on the board always leaves someone cooking, and ends where it began', () => {
  const all = chats(NOW);
  const first = states(all);
  for (const [id, change] of STORY) {
    const before = states(all);
    change(/** @type {any} */ (all.find((c) => c.sessionId === id)), NOW);
    const after = states(all);
    assert.deepEqual(Object.keys(after).filter((k) => after[k] !== before[k]), [id], 'one thing at a time');
    const { counts } = boardOf(all, NOW);
    assert.ok(counts.cooking >= 2 && counts['needs-you'] <= 1, JSON.stringify(counts));
  }
  assert.deepEqual(states(all), first);
});

test('what agents ask can be answered, and then they get to work', () => {
  const asks = chats(NOW).filter((c) => c.ask);
  assert.ok(asks.length >= 2, 'the page has a next question');
  for (const { ask } of asks) {
    assert.match(/** @type {any} */ (ask).says, /\?$/);
    assert.equal(new Set(/** @type {any} */ (ask).answers.flat()).size, 4);
  }
});

test('a picture is named after what it says', () => {
  for (const [when, habit] of Object.entries(HABITS)) {
    const name = fileName(monthOf(habit, NOW), 'png');
    assert.match(name, /^my-agents-cook-[a-z-]+\.png$/);
    if (when !== 'always') assert.equal(name, `${sentence(/** @type {any} */ (when), 'My').slice(0, -1).toLowerCase().replaceAll(' ', '-')}.png`);
  }
});

test('the clip goes forward, and stays up long enough to read', () => {
  const steps = Object.values(FILM);
  assert.deepEqual(steps, [...steps].sort((a, b) => a - b));
  assert.ok(FILM.end - FILM.told >= 1.5);
});
