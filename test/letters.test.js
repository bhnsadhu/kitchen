// Big letters written in small characters. Drawing them needs a browser, but
// who writes what, and where a name breaks, are plain sums.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { behind, fit, Letters, letterText, tall } from '../ui/letters.js';

/** Which cells a word covers. # is all of it, + some, . nothing and , too little to count. @param {string[]} rows */
const cover = (...rows) => [...rows.join('')].map((c) => ({ '#': 1, '+': 0.5, ',': 0.1, '.': 0 })[c] ?? 0);
const K = cover('##..##', '##.##.', '####..', '##,##.', '##..#+');
const COLS = 6;
const run = (/** @type {Letters} */ l, /** @type {number} */ seconds) => {
  for (let t = 0; t < seconds; t += 1 / 60) l.step(1 / 60);
};
const written = (/** @type {Letters} */ l) => [...l.on].join('');
const all = K.map((c) => (c >= 0.2 ? 1 : 0)).join('');

test('all of a word gets written, and nothing around it', () => {
  const l = new Letters(K, COLS, 40);
  l.add(2, 30);
  assert.equal(l.holes, [...all].filter((c) => c === '1').length);
  run(l, 4);
  assert.equal(written(l), all);
  assert.equal(l.holes, 0);
  assert.ok(l.ink[29] < l.ink[0], 'a cell the word only touches is fainter');
  assert.ok(l.char.every((c) => c < 40), 'only characters the text has');
});

test('what you rub out gets written again', () => {
  const l = new Letters(K, COLS, 40);
  l.fill();
  assert.equal(written(l), all);
  const gone = l.rub(1, 2, 2, 2);
  assert.ok(gone > 0 && l.holes === gone && written(l) !== all);
  assert.equal(l.rub(90, 90, 2, 2), 0, 'missing the word changes nothing');
  l.add(1, 30);
  run(l, 4);
  assert.equal(written(l), all);
});

test('filling in the rest leaves what is written alone', () => {
  const l = new Letters(K, COLS, 40);
  l.add(1, 30);
  run(l, 0.1);
  const before = [...l.char].filter((_, i) => l.on[i]);
  assert.ok(before.length > 0 && l.holes > 0);
  const were = [...l.on];
  l.fill();
  assert.equal(written(l), all);
  assert.equal(l.holes, 0);
  assert.deepEqual([...l.char].filter((_, i) => were[i]), before);
});

test('a cursor leaves its colour behind, and it cools', () => {
  const l = new Letters(K, COLS, 40);
  l.add(3, 30);
  run(l, 1);
  assert.ok(l.hot.size > 0 && Math.max(...l.level) > 0);
  assert.ok(new Set(l.by).size > 1, 'more than one of them wrote it');
  assert.equal(l.step(1 / 60), true);
  l.rest();
  run(l, 3);
  assert.deepEqual([l.hot.size, Math.max(...l.level)], [0, 0]);
  assert.equal(l.step(1 / 60), false, 'nothing left to draw');
});

test('with nobody writing, nothing gets written', () => {
  const l = new Letters(K, COLS, 40);
  run(l, 2);
  assert.equal(written(l), '0'.repeat(30));
  const none = new Letters(cover('......'), COLS, 40);
  none.add(2, 30);
  run(none, 1);
  assert.equal(written(none), '000000', 'an empty word is no reason to hang');
});

test('the same start gives the same writing, so a clip always comes out the same', () => {
  const once = (/** @type {number} */ seed) => {
    const l = new Letters(K, COLS, 40, seed);
    l.add(2, 30);
    run(l, 0.4);
    return [...l.char, ...l.by].join(' ');
  };
  assert.equal(once(7), once(7));
  assert.notEqual(once(7), once(8));
});

test('words are written in characters that fit a cell', () => {
  assert.equal(letterText('const a = “b”;\n\tlet c = 1 + 2;'), 'consta=b;letc=1+2;');
  assert.equal(letterText('Hi 👋'), 'Hiletthemcook', 'too little to write with');
  assert.ok(letterText('').length >= 11);
  assert.ok(behind(0.2) > behind(0.05), 'coarse characters need more behind them');
});

/** Every letter as wide as 0.6 of its height. */
const measure = (/** @type {string} */ line) => line.length * 0.6;

test('a name breaks where people would break it, and only when that makes it bigger', () => {
  assert.deepEqual(fit('landing-page', 100, 100, measure).lines, ['landing-', 'page']);
  assert.deepEqual(fit('landing-page', 900, 100, measure).lines, ['landing-page']);
  assert.deepEqual(fit('myMobileApp', 100, 120, measure).lines, ['my', 'Mobile', 'App']);
  assert.deepEqual(fit('KITCHEN', 40, 400, measure).lines, ['KITCHEN'], 'a word stays whole');
  assert.deepEqual(fit('a b', 1, 400, measure).lines, ['a', 'b'], 'no space at the end of a line');
  for (const [w, h] of [[100, 100], [900, 100], [60, 300]]) {
    const { size, lines } = fit('landing-page', w, h, measure);
    assert.ok(Math.max(...lines.map(measure)) * size <= w + 1e-6 && lines.length * 0.9 * size <= h, `${w} by ${h}`);
  }
});

test('a row is only as tall as its name needs', () => {
  const o = { good: 80, least: 60 };
  assert.equal(Math.round(tall('api', 900, measure, o)), 88, 'one line of a good size');
  const two = tall('landing-page', 300, measure, o);
  assert.ok(two > 88, 'a narrow one needs a second line');
  const { size, lines } = fit('landing-page', 300, two, measure);
  assert.ok(lines.length === 2 && size > 60);
  assert.ok(tall('internationalization', 200, measure, o) < 88, 'no way to break it, so it gets smaller');
});
