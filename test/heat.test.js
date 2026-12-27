import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blocks, clock, facts, heat, lastDays, quarter, QUIET_MS, sentence, SLOTS, spell, Stopwatch, together, union, WHEN, whenOf } from '../src/core/heat.js';
import { renderHeat } from '../src/core/report.js';
import { palette } from '../src/node/term.js';

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Midnight of an ordinary day, by this computer's clock. */
const DAY = new Date(2026, 0, 15).getTime();
const at = (/** @type {number} */ h, m = 0) => DAY + h * HOUR + m * MIN;
const today = lastDays(at(12), 1);
/** @param {number[][]} spans @param {number[]} [prompts] */
const chat = (spans, prompts = [], tool = 'claude-code') => ({ tool, spans, prompts });
/** Minutes in every half hour, from a list of [hour, minutes]. @param {number[][]} list */
const day = (list) => list.reduce((row, [h, m]) => ((row[h * 2] += m), row), new Array(SLOTS).fill(0));
const plain = (/** @type {string} */ s) => s.replace(/\s/g, ' ');

test('the clock runs from the first sign of work to the last', () => {
  const w = new Stopwatch();
  w.beat(at(0));
  w.start(at(1));
  w.beat(at(1, 5));
  w.beat(at(1, 4));
  w.stop(at(1, 9));
  w.beat(at(1, 12));
  w.start(at(2));
  w.stop(at(2, 1));
  assert.deepEqual(w.spans, [[at(1), at(1, 9)], [at(2), at(2, 1)]]);
});

test('a long silence is not work', () => {
  const w = new Stopwatch();
  w.start(at(1));
  w.beat(at(1, 10));
  w.beat(at(1, 10) + QUIET_MS + 1);
  w.beat(at(1, 25));
  assert.deepEqual(w.spans, [[at(1), at(1, 10)], [at(1, 20) + 1, at(1, 25)]]);
});

test('stretches that touch become one', () => {
  assert.deepEqual(union([[5, 9], [0, 3], [3, 4], [6, 7], [20, 21]]), [[0, 4], [5, 9], [20, 21]]);
});

test('minutes land in the half hour they happened in', () => {
  const h = heat([chat([[at(0, 50), at(1, 10)]])], today);
  assert.equal(h.minutes['claude-code'][1], 10);
  assert.equal(h.minutes['claude-code'][2], 10);
  assert.equal(h.total, 20 * MIN);
  assert.equal(h.chats, 1);
});

test('only what happened inside the days asked for counts', () => {
  const h = heat([chat([[at(-1), at(0, 30)], [at(23, 30), at(26)]]), chat([[at(-9), at(-8)]])], today);
  assert.equal(h.total, 60 * MIN);
  assert.equal(h.chats, 1);
  assert.equal(together(h.minutes).reduce((a, b) => a + b), 60);
});

test('every day keeps its own half hours, the oldest day first', () => {
  const h = heat([chat([[at(-23), at(-22, 30)], [at(23, 45), at(24)]]), chat([[at(1), at(1, 10)]], [], 'codex')], lastDays(at(12), 2));
  assert.deepEqual(Object.keys(h.grid).sort(), ['claude-code', 'codex']);
  assert.deepEqual([h.grid['claude-code'].length, h.grid['claude-code'][0].length], [2, SLOTS]);
  assert.deepEqual([h.grid['claude-code'][0][2], h.grid['claude-code'][1][47], h.grid.codex[1][2]], [30, 15, 10]);
  for (const [tool, days] of Object.entries(h.grid)) assert.deepEqual(days[0].map((m, i) => m + days[1][i]), h.minutes[tool], tool);
});

test('agents side by side both count, and so does how many there were', () => {
  const h = heat([chat([[at(1), at(2)]]), chat([[at(1, 30), at(2, 30)]], [], 'codex'), chat([[at(2, 30), at(3)]], [], 'codex')], today);
  assert.equal(h.total, 2.5 * HOUR);
  assert.equal(h.most, 2, 'one starting as another ends is not both at once');
  assert.deepEqual(Object.keys(h.minutes).sort(), ['claude-code', 'codex']);
});

test('a forked chat does not count its copied part twice', () => {
  const h = heat([chat([[at(1), at(2)], [at(3), at(4)]]), chat([[at(1), at(2)], [at(3), at(5)], [at(6), at(7)]])], today);
  assert.equal(h.total, 4 * HOUR);
  assert.equal(h.most, 1);
});

test('time alone is broken by anything you write', () => {
  const works = [chat([[at(1), at(3)]], [at(1)]), chat([[at(2), at(5)]], [at(2)], 'codex')];
  assert.equal(heat(works, today).alone, 3 * HOUR);
  assert.equal(heat([...works, chat([], [at(4)])], today).alone, 2 * HOUR);
});

test('nothing cooked is nothing, not a part of the day', () => {
  const h = heat([], today);
  assert.deepEqual([h.total, h.most, h.alone, h.chats, h.peak, h.when], [0, 0, 0, 0, -1, null]);
  assert.ok(blocks(h).flat().every(({ light }) => light === 0));
});

test('days are whole, in a row, and end tonight', () => {
  const days = lastDays(at(12), 30);
  assert.equal(days.length, 30);
  assert.equal(days[29].from, DAY);
  days.slice(1).forEach((d, i) => assert.equal(d.from, days[i].to));
});

test('a day when the clocks change still adds up', () => {
  const zone = process.env.TZ;
  process.env.TZ = 'America/Chicago';
  try {
    const [d] = lastDays(Date.parse('2026-11-01T18:00:00Z'), 1);
    assert.equal(d.to - d.from, 25 * HOUR);
    const h = heat([chat([[d.from, d.to]])], [d]);
    assert.equal(h.total, 25 * HOUR);
    assert.ok(h.minutes['claude-code'].every((m) => m > 31 && m < 32));
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  }
});

test('the busiest part of the day is when they cook', () => {
  assert.equal(whenOf(day([[8, 60], [20, 10]])), 'morning');
  assert.equal(whenOf(day([[13, 60], [20, 10]])), 'afternoon');
  assert.equal(whenOf(day([[19, 60], [8, 10]])), 'evening');
  assert.equal(whenOf(day([[23, 30], [2, 30], [13, 40]])), 'night', 'both sides of midnight are one night');
  assert.equal(whenOf(day([[8, 30], [13, 30], [19, 30], [2, 30]])), 'always');
  assert.equal(whenOf(day([])), null);
});

test('the four parts cover the day once', () => {
  const { always, ...parts } = WHEN;
  assert.deepEqual([always.from, always.to], [0, SLOTS]);
  for (let slot = 0; slot < SLOTS; slot++) assert.equal(Object.values(parts).filter(({ from, to }) => (from < to ? slot >= from && slot < to : slot >= from || slot < to)).length, 1, clock(slot, 'en-US'));
});

test('it all comes down to one sentence', () => {
  const all = /** @type {(keyof typeof WHEN)[]} */ (Object.keys(WHEN));
  assert.deepEqual(all.map((when) => sentence(when, 'Your')), ['Your agents cook in the morning.', 'Your agents cook in the afternoon.', 'Your agents cook in the evening.', 'Your agents cook at night.', 'Your agents never stop cooking.']);
  assert.equal(sentence('night', 'My'), 'My agents cook at night.');
});

test('the busiest half hour is the brightest block, and a few seconds are none at all', () => {
  const h = heat([chat([[at(1), at(1, 30)], [at(2), at(2, 5)], [at(3), at(3) + 20_000]]), chat([[at(1), at(1, 10)]], [], 'codex')], today);
  const [row] = blocks(h);
  assert.equal(row.length, SLOTS);
  assert.deepEqual([row[2].light, row[2].share], [1, 0.75], 'three quarters of it was Claude Code');
  assert.ok(row[4].light > 0.3 && row[4].light < 1);
  assert.deepEqual([row[6].light, row[0].light], [0, 0]);
});

test('times read the way people write them', () => {
  assert.deepEqual([0, 59 * MIN, HOUR, 31 * HOUR + 12 * MIN].map(spell), ['0m', '59m', '1h', '31h 12m']);
  assert.deepEqual([99 * HOUR + 59 * MIN, 100 * HOUR, 226 * HOUR + 31 * MIN].map(spell), ['99h 59m', '100h', '226h']);
  assert.deepEqual([0, 3, 24, 47].map((s) => plain(clock(s, 'en-US'))), ['12 AM', '1:30 AM', '12 PM', '11:30 PM']);
  assert.equal(clock(27, 'en-GB'), '13:30');
  assert.deepEqual([0, 12, 24, 36].map((s) => plain(quarter(s, 'en-US'))), ['12 AM', '6 AM', 'Noon', '6 PM']);
  assert.equal(quarter(24, 'en-GB'), '12:00');
});

test('what gets told: time alone matters when nothing cooked side by side', () => {
  const one = heat([chat([[at(1), at(2)]], [at(1)])], today);
  assert.deepEqual(facts(one, 'me', 'en-US').map((f) => `${plain(f.value)} ${f.label}`), ['1h cooked today', '1 AM the busiest half hour', '1h without me typing']);
  const two = heat([chat([[at(1), at(2)]]), chat([[at(1), at(2)]], [], 'codex')], lastDays(at(12), 7));
  assert.deepEqual(facts(two, 'you')[2], { value: '2', label: 'cooking at the same time' });
  assert.equal(facts(two, 'you')[0].label, 'cooked in 7 days');
});

test('the text version draws the same day', () => {
  const h = heat([chat([[at(1), at(2)]]), chat([[at(1, 30), at(2)]], [], 'codex'), chat([[at(12), at(12, 10)]], [], 'codex')], today);
  const lines = renderHeat(h, palette(false), { rows: 2, locale: 'en-US' }).split('\n').map(plain);
  assert.equal(lines[0], 'Your agents cook at night.');
  assert.equal(lines[2], '  ▁█');
  assert.equal(lines[3], `  ██${' '.repeat(20)}▄`);
  assert.equal(lines[4], '12 AM       6 AM        Noon        6 PM');
  assert.match(lines[6], /^1h 40m +cooked today$/);
  const colour = renderHeat(h, palette(true), { rows: 2, locale: 'en-US' });
  assert.match(colour, /\x1b\[38;5;209m█/, 'Claude Code is orange');
  assert.match(colour, /\x1b\[38;5;43m/, 'Codex is mint');
  assert.match(renderHeat(heat([], today), palette(false)), /^Nothing cooked today\./);
});
