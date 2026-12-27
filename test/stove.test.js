// The parts of the stove that are plain sums. The drawing itself needs a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { cameraMatrix, distanceFor, FIRES, Flame, FOV, Ring, ROUND } from '../ui/stove.js';

// The page gets the core from /core/, where Kitchen serves it.
registerHooks({ resolve: (spec, context, next) => next(spec.startsWith('/core/') ? new URL(`../src${spec}`, import.meta.url).href : spec, context) });
const { layout, room } = await import('../ui/looks/stove.js');

const run = (/** @type {{ step: (dt: number) => void }} */ x, /** @type {number} */ seconds) => {
  for (let t = 0; t < seconds; t += 1 / 60) x.step(1 / 60);
};

test('a flame lights, burns and goes out', () => {
  const f = new Flame('api', FIRES.codex, { heat: 1 });
  run(f, 1);
  assert.deepEqual([f.b.lit, f.b.heat], [0, 0], 'nothing until it is lit');
  f.light();
  run(f, 3);
  assert.equal(f.b.lit, 1);
  assert.ok(f.b.heat > 0.99);
  f.out();
  run(f, 3);
  assert.deepEqual([f.b.lit, f.b.heat], [0, 0]);
});

test('a new colour runs round a lit ring, and simply replaces an unlit one', () => {
  const f = new Flame('api', FIRES.codex);
  f.turn(FIRES['claude-code']);
  assert.deepEqual([f.b.fire, f.b.next], [FIRES['claude-code'], undefined]);
  f.light();
  run(f, 2);
  f.turn(FIRES.you, { heat: 1.12, calm: 0.75 });
  assert.equal(f.fire, FIRES.you);
  assert.equal(f.b.fire, FIRES['claude-code'], 'the old colour stays until the new one has passed');
  run(f, 1.2);
  assert.deepEqual([f.b.fire, f.b.next], [FIRES.you, undefined]);
});

test('the heat dial catches at midnight and runs round the clock', () => {
  const ring = new Ring();
  const want = new Float32Array(96).fill(1);
  ring.show(want);
  assert.equal(ring.hand, 0);
  run(ring, ROUND / 2);
  assert.ok(ring.hand > 0.49 && ring.hand < 0.53);
  assert.ok(ring.heights[0] > 0.95 && ring.heights[95] === 0, 'midnight burns, 11:30 PM waits');
  run(ring, ROUND);
  assert.equal(ring.hand, 1);
  for (const h of ring.heights) assert.ok(Math.abs(h - 1) < 1e-6);
  ring.show(new Float32Array(96));
  run(ring, ROUND * 2);
  assert.ok(ring.heights.every((h) => h === 0));
});

test('a burner is as big on screen as asked, and sits where asked', () => {
  const [w, h, unit] = [1200, 800, 150];
  const { m } = cameraMatrix({ at: [3, 0, -2], dist: distanceFor(h, unit), pitch: Math.PI / 2, yaw: 0, fov: FOV, shift: [0.25, -0.5] }, w / h);
  const screen = (/** @type {number[]} */ p) => {
    const v = [0, 1, 3].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
    return [((v[0] / v[2] + 1) / 2) * w, ((1 - v[1] / v[2]) / 2) * h];
  };
  const near = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 0.01, `${a} is not ${b}`));
  near(screen([3, 0, -2]), [w * 0.625, h * 0.75]);
  near(screen([4, 0, -2]), [w * 0.625 + unit, h * 0.75]);
});

test('every burner fits on the stage, whatever its shape', () => {
  for (const [w, h] of [[1440, 780], [1024, 600], [700, 900], [2560, 1300]])
    for (const [front, back] of [[3, 0], [1, 6], [6, 6]]) {
      const p = layout(w, h, front, back);
      assert.deepEqual([p.front.length, p.back.length, p.rows], [front, back, false]);
      for (const [x, , r] of [...p.front, ...p.back]) assert.ok(p.x + (Math.abs(x) + r) * p.unit <= w, `${w}x${h} with ${front} and ${back}`);
    }
});

test('a narrow window stacks them, as many as there is room for', () => {
  const p = layout(400, 700, 3, 2);
  assert.equal(p.rows, true);
  assert.ok(p.front.every(([x]) => x === 0) && p.back[0][1] > p.front[2][1]);
  assert.ok(room(400, 700).all < room(400, 1100).all);
  assert.equal(room(400, 50).all, 1);
  assert.equal(room(1400, 800).all, 12);
});
