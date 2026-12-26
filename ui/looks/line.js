// @ts-check
// The live kitchen. Light tells you the state: a flame means cooking, a lit
// lamp and a ringing bell mean an agent needs you, a covered pot on the back
// shelf is work you left unfinished, plates on the pass are done.
import { h, agent, ago, stateWord } from '../kit.js';
import { Boxes, createRenderer, rgb } from './gl.js';

const C = {
  tile: ['#1c4a41', '#1f5148', '#193f38', '#235a4f'].map(rgb),
  grout: rgb('#0c201c'),
  floorA: rgb('#22302d'),
  floorB: rgb('#141d1b'),
  steel: rgb('#8d9a97'),
  steelDark: rgb('#46524f'),
  iron: rgb('#1b1f1f'),
  copper: rgb('#c8703f'),
  brass: rgb('#e0a93a'),
  white: rgb('#ece7da'),
  paper: rgb('#f3ecd9'),
  face: rgb('#12201e'),
  lamp: rgb('#ffbf73'),
  herb: rgb('#6fae52'),
  tomato: rgb('#d8503a'),
  wood: rgb('#6d4a30'),
};
const MIN_STATIONS = 3;
const GAP = 2.15;
/** Cooks are drawn a bit larger than life, from the counter up. */
const COOK = 1.28;
const MAX_STATIONS = 6;
const MAX_POTS = 6;

/** Stable noise per index, so nothing jumps between frames. @param {number} n */
const rand = (n) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** @param {number} stations */
function room(stations) {
  const b = new Boxes(3000);
  const W = 15;
  b.add(0, -0.05, 0, W + 8, 0.1, 14, C.floorB);
  for (let x = -8; x < 8; x++) for (let z = -3; z < 5; z++) if ((x + z) % 2 === 0) b.add(x + 0.5, 0.005, z + 0.5, 0.98, 0.02, 0.98, C.floorA, { metal: 0.25 });
  b.add(0, 2.6, -3.3, W + 6, 5.6, 0.1, C.grout);
  for (let x = 0; x < 30; x++) for (let y = 0; y < 12; y++) b.add(-10.1 + x * 0.7 + (y % 2) * 0.35, 1.05 + y * 0.34, -3.22, 0.67, 0.31, 0.08, C.tile[Math.floor(rand(x * 31 + y) * 4)], { metal: 0.55 });
  // Back shelf with its own small burners.
  b.add(0, 2.22, -2.75, 9.4, 0.12, 0.8, C.steel, { metal: 0.8 });
  b.add(0, 2.1, -2.38, 9.4, 0.16, 0.05, C.steelDark, { metal: 0.6 });
  for (const x of [-4.4, -1.5, 1.5, 4.4]) b.add(x, 1.9, -2.95, 0.1, 0.55, 0.3, C.steelDark, { metal: 0.5 });
  // Lower back counter, with jars.
  b.add(0, 0.5, -2.6, 11, 1, 1, C.steelDark, { metal: 0.45 });
  b.add(0, 1.03, -2.6, 11.1, 0.07, 1.06, C.steel, { metal: 0.8 });
  for (let i = 0; i < 16; i++) {
    const x = -5.1 + i * 0.68;
    const tall = 0.22 + rand(i) * 0.3;
    b.add(x, 1.07 + tall / 2, -2.75, 0.24, tall, 0.24, [C.copper, C.white, C.herb, C.wood, C.tomato][Math.floor(rand(i + 9) * 5)], { metal: 0.3 });
  }
  // Hood.
  b.add(0, 4.75, -2.2, 11.5, 0.7, 1.9, C.steelDark, { metal: 0.7 });
  b.add(0, 4.36, -1.3, 11.5, 0.1, 0.1, C.steel, { metal: 0.9 });
  b.add(0, 4.38, -2, 10.6, 0.04, 0.16, C.lamp, { glow: 1.5 });
  // Hanging pans at the sides, out of the way of the pots.
  b.add(-6.3, 3.75, -2.7, 1.7, 0.05, 0.05, C.brass, { metal: 0.9 });
  b.add(6.3, 3.75, -2.7, 1.7, 0.05, 0.05, C.brass, { metal: 0.9 });
  for (let i = 0; i < 6; i++) {
    const x = (i < 3 ? -6.85 : 5.75) + (i % 3) * 0.55;
    const s = 0.4 - (i % 3) * 0.06;
    b.add(x, 3.5, -2.7, 0.05, 0.45, 0.04, C.iron);
    b.add(x, 3.27 - s / 2, -2.7, s, s, 0.12, C.copper, { metal: 0.95 });
  }
  // The stove line.
  const width = Math.max(9.6, stations * GAP + 0.6);
  b.add(0, 0.46, 0.15, width, 0.92, 1, C.steelDark, { metal: 0.5 });
  b.add(0, 0.95, 0.15, width + 0.1, 0.07, 1.06, C.iron, { metal: 0.6 });
  // The pass in front.
  b.add(0, 0.4, 1.75, width + 0.5, 0.8, 0.85, C.steelDark, { metal: 0.75 });
  b.add(0, 0.83, 1.75, width + 0.7, 0.07, 0.95, C.steel, { metal: 0.95 });
  return b;
}

/** @param {HTMLElement} root @param {{ open: (card: any) => void }} actions */
export function mountLine(root, actions) {
  const canvas = h('canvas', { class: 'line-canvas', 'aria-hidden': 'true' });
  const labels = h('div', { class: 'line-labels' });
  const stage = h('div', { class: 'line-stage' }, canvas, labels);
  const list = h('aside', { class: 'line-list', 'aria-label': 'All agents' });
  root.append(h('div', { class: 'line' }, stage, list));
  const gfx = createRenderer(canvas);
  if (!gfx) stage.replaceChildren(h('p', { class: 'line-nogl' }, 'This browser can’t draw the 3D kitchen. Everything is in the list, or try Tickets.'));

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const boxes = new Boxes(3000);
  const haze = new Boxes(600);
  /** @type {any[]} */
  let stations = [];
  /** @type {any[]} */
  let pots = [];
  let done = 0;
  let slots = 0;
  /** @type {{ el: HTMLElement, at: number[] }[]} */
  let tags = [];
  let frame = 0;
  let last = 0;
  /** How far each heat lamp is down, 0 to 1. @type {number[]} */
  const drop = [];
  const look = { x: 0, y: 0, tx: 0, ty: 0 };
  const onMove = (/** @type {PointerEvent} */ e) => {
    const r = canvas.getBoundingClientRect();
    look.tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
    look.ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
  };
  stage.addEventListener('pointermove', onMove);
  stage.addEventListener('pointerleave', () => (look.tx = look.ty = 0));

  const stationX = (/** @type {number} */ i) => (i - (slots - 1) / 2) * GAP;
  const potX = (/** @type {number} */ i, /** @type {number} */ n) => (i - (n - 1) / 2) * Math.min(1.75, 8.6 / Math.max(n, 1));

  /** @param {number} i @param {any} s @param {number} t */
  const cook = (i, s, t) => {
    const x = stationX(i);
    const a = agent(s.tool);
    const color = rgb(a.color);
    const calling = s.state === 'needs-you';
    const p = t * 2 + i * 1.7;
    const bob = Math.abs(Math.sin(p * 1.3)) * 0.035;
    const y = bob;
    const z = -0.85;
    /** @type {Boxes['add']} */
    const b = (px, py, pz, sx, sy, sz, c, o) => boxes.add(x + (px - x) * COOK, 0.75 + (py - 0.75) * COOK, z + (pz - z) * COOK, sx * COOK, sy * COOK, sz * COOK, c, o);
    b(x, 1.02 + y, z, 0.66, 0.86, 0.42, C.white);
    b(x, 0.98 + y, z + 0.23, 0.46, 0.76, 0.04, color);
    b(x, 1.36 + y, z + 0.215, 0.3, 0.05, 0.05, color);
    for (const [dx, dy] of [[-0.12, 1.4], [0.12, 1.4]]) b(x + dx, dy + y, z + 0.24, 0.045, 0.045, 0.03, C.brass, { metal: 0.9 });
    // Head: a dark screen with two lit eyes.
    const tilt = Math.sin(p * 0.65) * 0.12;
    const hy = 1.72 + y * 1.4;
    b(x, hy, z, 0.56, 0.46, 0.46, C.steel, { yaw: tilt, metal: 0.6 });
    const fx = Math.sin(tilt);
    const fz = Math.cos(tilt);
    b(x + fx * 0.215, hy, z + fz * 0.215, 0.48, 0.36, 0.06, C.face, { yaw: tilt, metal: 0.9 });
    const blink = !calm.matches && Math.sin(t * 0.9 + i * 2.3) > 0.985 ? 0.02 : 0.1;
    for (const side of [-0.11, 0.11]) b(x + fx * 0.25 + side * fz, hy + 0.01, z + fz * 0.25 - side * fx, 0.075, blink, 0.02, color, { yaw: tilt, glow: 2.2 });
    // Chef's hat.
    b(x, hy + 0.28, z, 0.5, 0.12, 0.42, C.white, { yaw: tilt });
    b(x, hy + 0.45, z, 0.62, 0.24, 0.54, C.white, { yaw: tilt });
    b(x + 0.03, hy + 0.61, z, 0.46, 0.1, 0.4, C.white, { yaw: tilt });
    // Arms.
    const stir = Math.sin(p * 2.2);
    b(x - 0.4, 1.22 + y, z + 0.14, 0.15, 0.16, 0.46, C.white, { pitch: 0.35 });
    b(x - 0.38, 1.13 + y, z + 0.42, 0.13, 0.13, 0.14, C.steel, { metal: 0.6 });
    if (calling) {
      const wave = calm.matches ? 0.15 : Math.sin(t * 7) * 0.28;
      b(x + 0.42, 1.55 + y, z + 0.02, 0.15, 0.56, 0.16, C.white, { roll: -0.2 + wave * 0.6 });
      b(x + 0.47 - wave * 0.3, 1.9 + y, z + 0.02, 0.15, 0.15, 0.15, C.steel, { metal: 0.6 });
    } else {
      b(x + 0.4, 1.22 + y, z + 0.16, 0.15, 0.16, 0.48, C.white, { pitch: 0.35 + stir * 0.12 });
      b(x + 0.36, 1.13 + y, z + 0.46 + stir * 0.05, 0.13, 0.13, 0.14, C.steel, { metal: 0.6 });
    }
  };
  const b = (/** @type {Parameters<Boxes['add']>} */ ...args) => boxes.add(...args);

  /** @param {number} t */
  const build = (t) => {
    boxes.reset();
    haze.reset();
    /** @type {{ pos: number[], reach: number, color: number[] }[]} */
    const lights = [
      { pos: [-3.2, 4, -1.6], reach: 7, color: [5, 3.2, 1.7] },
      { pos: [3.2, 4, -1.6], reach: 7, color: [5, 3.2, 1.7] },
    ];
    for (let i = 0; i < slots; i++) {
      const x = stationX(i);
      const s = stations[i];
      // Burner grate.
      b(x, 1.0, 0.15, 0.74, 0.03, 0.05, C.steelDark, { metal: 0.7 });
      b(x, 1.0, 0.15, 0.05, 0.03, 0.74, C.steelDark, { metal: 0.7 });
      // Heat lamp over the pass.
      const lit = s?.state === 'needs-you';
      // It drops down when that cook needs you and goes back up after.
      drop[i] = (drop[i] ?? 0) + ((lit ? 1 : 0) - (drop[i] ?? 0)) * (calm.matches ? 1 : 0.09);
      const ly = 4.75 - drop[i] * 1.3;
      if (drop[i] > 0.01) {
        b(x, ly + 0.9, 0.45, 0.03, 1.6, 0.03, C.iron);
        b(x, ly + 0.16, 0.45, 0.24, 0.14, 0.24, C.copper, { metal: 0.9 });
        b(x, ly, 0.45, 0.46, 0.18, 0.46, C.copper, { metal: 0.9 });
        b(x, ly - 0.1, 0.45, 0.32, 0.04, 0.32, C.lamp, { glow: 5 * drop[i] });
      }
      if (!s) continue;
      cook(i, s, t);
      const color = rgb(agent(s.tool).color);
      if (s.state === 'cooking') {
        const toss = Math.max(0, Math.sin(t * 1.7 + i * 2.1));
        const lift = calm.matches ? 0 : toss ** 6 * 0.14;
        b(x, 1.2 + lift, 0.15, 0.62, 0.05, 0.62, C.iron, { metal: 0.8 });
        for (const [dx, dz, sx, sz] of [[0.31, 0, 0.05, 0.66], [-0.31, 0, 0.05, 0.66], [0, 0.31, 0.66, 0.05], [0, -0.31, 0.66, 0.05]]) b(x + dx, 1.25 + lift, 0.15 + dz, sx, 0.13, sz, C.iron, { metal: 0.8 });
        b(x + 0.34, 1.26 + lift, -0.24, 0.08, 0.06, 0.5, C.wood, { yaw: 0.2 });
        for (let k = 0; k < 7; k++) {
          const hop = calm.matches ? 0 : toss ** 4 * (0.25 + rand(k + i * 7) * 0.55);
          b(x - 0.2 + rand(k * 3 + i) * 0.4, 1.27 + lift + hop, 0.15 - 0.2 + rand(k * 5 + i) * 0.4, 0.1, 0.1, 0.1, [C.herb, C.tomato, C.brass, C.white][k % 4], { yaw: rand(k) * 3 + hop * 4, pitch: hop * 5 });
        }
        for (let k = 0; k < 14; k++) {
          const ang = (k / 14) * Math.PI * 2;
          const f = 0.6 + 0.4 * Math.sin(t * (9 + rand(k) * 6) + k * 2.4 + i);
          const tall = 0.07 + 0.13 * f;
          b(x + Math.cos(ang) * 0.25, 1.01 + tall / 2, 0.15 + Math.sin(ang) * 0.25, 0.055, tall, 0.055, color, { yaw: ang, glow: 1.1 + f * 1.1 });
        }
        const flick = 1 + Math.sin(t * 11 + i) * 0.12;
        lights.push({ pos: [x, 1.25, 0.6], reach: 3.4, color: color.map((v) => v * v * 2.3 * flick) });
        for (let k = 0; k < 7; k++) {
          const life = (t * 0.32 + rand(k + i * 11)) % 1;
          const size = 0.06 + life * 0.17;
          haze.add(x + Math.sin(life * 5 + k) * 0.12, 1.45 + life * 1.5, 0.1, size, size, size, [0.2, 0.2, 0.2], { glow: 0.5 * (1 - life), yaw: life * 3 });
        }
      }
      if (lit) {
        const ring = calm.matches ? 0 : Math.sin(t * 26) * 0.05 * Math.max(0, Math.sin(t * 2.2));
        b(x, 0.89, 1.6, 0.36, 0.05, 0.36, C.iron);
        b(x + ring, 0.98, 1.6, 0.3, 0.13, 0.3, C.brass, { metal: 1, glow: 0.35, roll: ring * 2 });
        b(x + ring, 1.06, 1.6, 0.18, 0.06, 0.18, C.brass, { metal: 1, glow: 0.35 });
        b(x + ring, 1.12, 1.6, 0.06, 0.08, 0.06, C.brass, { metal: 1 });
        lights.push({ pos: [x, ly - 0.15, 1.1], reach: 4.4, color: [4.6 * drop[i], 2.9 * drop[i], 1.4 * drop[i]] });
      }
    }
    pots.forEach((s, i) => {
      const x = potX(i, pots.length);
      const z = -2.7;
      const color = rgb(agent(s.tool).color);
      b(x, 2.47, z, 0.56, 0.36, 0.5, C.copper, { metal: 0.9 });
      b(x, 2.67, z, 0.6, 0.05, 0.54, C.steel, { metal: 0.9 });
      b(x, 2.73, z, 0.12, 0.08, 0.12, C.iron);
      for (const side of [-0.35, 0.35]) b(x + side, 2.52, z, 0.14, 0.06, 0.16, C.iron);
      // A low pilot light in the agent's colour.
      for (let k = -2; k <= 2; k++) b(x + k * 0.09, 2.295, z + 0.27, 0.04, 0.035, 0.03, color, { glow: 1.5 + Math.sin(t * 2 + k + i) * 0.4 });
      const life = (t * 0.12 + rand(i)) % 1;
      haze.add(x + 0.1, 2.8 + life * 0.5, z, 0.08 + life * 0.1, 0.08 + life * 0.1, 0.08, [0.2, 0.2, 0.2], { glow: 0.25 * (1 - life) });
    });
    // Finished plates, stacked at the end of the pass.
    const end = Math.max(9.6, slots * GAP + 0.6) / 2 - 0.75;
    for (let i = 0; i < Math.min(done, 10); i++) b(end, 0.89 + i * 0.055, 1.75, 0.56 - (i % 2) * 0.03, 0.04, 0.56 - (i % 2) * 0.03, C.white, { yaw: rand(i) * 0.3, metal: 0.4 });
    return lights;
  };

  /** @param {number} now */
  const tick = (now) => {
    frame = requestAnimationFrame(tick);
    if (document.hidden || !gfx) return;
    const busy = stations.some(Boolean);
    const gap = calm.matches ? 500 : busy ? 32 : 100;
    if (now - last < gap) return;
    last = now;
    paint(now);
  };
  const paint = (/** @type {number} */ now) => {
    if (!gfx || !canvas.clientWidth) return;
    const t = calm.matches ? 1 : now / 1000;
    look.x += (look.tx - look.x) * 0.06;
    look.y += (look.ty - look.y) * 0.06;
    const drift = calm.matches ? 0 : Math.sin(t * 0.12) * 0.25;
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    const wide = Math.max(9.3, slots * GAP + 1);
    // Step back until the whole line fits, whatever shape the window is.
    const fov = 0.56;
    const back = Math.max(8.6, wide / 2 / Math.tan(fov / 2) / aspect + 1.2);
    gfx.render({
      eye: [look.x * 0.7 + drift, 3.9 + back * 0.05 - look.y * 0.35, back],
      at: [look.x * 0.12, 1.98, -0.6],
      fov,
      boxes,
      haze,
      lights: build(t),
      sun: stations.some(Boolean) ? [0.5, 0.52, 0.55] : [0.26, 0.29, 0.33],
      sky: [0.1, 0.13, 0.14],
      ground: [0.05, 0.045, 0.04],
    });
    for (const tag of tags) {
      const p = gfx.project(tag.at);
      tag.el.style.transform = `translate(-50%, 0) translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
    }
  };
  frame = requestAnimationFrame(tick);

  /** @param {any} c @param {string} place */
  const tag = (c, place) =>
    h('button', { class: `tag tag-${place}`, 'data-state': c.state, style: `--agent:${agent(c.tool).color}`, onclick: () => actions.open(c) },
      h('strong', {}, c.project),
      h('span', {}, place === 'pot' ? ago(c.updatedAt) : c.state === 'needs-you' ? 'Needs you' : c.steps ? c.line : agent(c.tool).name));

  /** @param {any} c */
  const row = (c) =>
    h('li', {}, h('button', { class: 'row', style: `--agent:${agent(c.tool).color}`, onclick: () => actions.open(c) },
      h('span', { class: 'row-top' }, h('strong', {}, c.project), h('time', {}, ago(c.state === 'cooking' ? c.turnStartedAt ?? c.startedAt : c.updatedAt))),
      h('span', { class: 'row-line' }, c.state === 'done' ? c.title : c.line || c.title)));

  return {
    /** @param {any} data */
    update(data) {
      const active = data.cards.filter((/** @type {any} */ c) => c.state === 'needs-you' || c.state === 'cooking');
      const burner = data.cards.filter((/** @type {any} */ c) => c.state === 'back-burner');
      // Keep each cook where they stand; only newcomers take an empty station.
      const byId = new Map(active.map((/** @type {any} */ c) => [c.id, c]));
      const next = stations.map((s) => (s && byId.has(s.id) ? byId.get(s.id) : null));
      const placed = new Set(next.filter(Boolean).map((s) => s.id));
      const wanted = Math.min(MAX_STATIONS, Math.max(MIN_STATIONS, active.length));
      while (next.length < wanted) next.push(null);
      const order = [...next.keys()].sort((a, z) => Math.abs(a - (next.length - 1) / 2) - Math.abs(z - (next.length - 1) / 2));
      for (const c of active) {
        if (placed.has(c.id)) continue;
        const free = order.find((i) => !next[i]);
        if (free === undefined) break;
        next[free] = c;
      }
      while (next.length > wanted && !next.at(-1)) next.pop();
      if (next.length !== slots) {
        slots = next.length;
        gfx?.setStill(room(slots));
      }
      stations = next;
      pots = burner.slice(0, MAX_POTS);
      done = data.counts.done;
      const focused = labels.contains(document.activeElement) ? /** @type {HTMLElement} */ (document.activeElement).dataset.id : null;
      tags = [
        ...stations.flatMap((s, i) => (s ? [{ el: tag(s, 'cook'), at: [stationX(i), 0.7, 2.2], id: s.id }] : [])),
        ...pots.map((s, i) => ({ el: tag(s, 'pot'), at: [potX(i, pots.length), 3.62, -2.7], id: s.id })),
      ].map(({ el, at, id }) => {
        el.dataset.id = id;
        return { el, at };
      });
      labels.replaceChildren(...tags.map((x) => x.el));
      if (active.length === 0) labels.append(h('p', { class: 'line-quiet' }, 'Nothing cooking. Send an order below, or start a chat in Claude Code or Codex and it shows up here.'));
      if (focused) /** @type {HTMLElement | null} */ (labels.querySelector(`[data-id="${CSS.escape(focused)}"]`))?.focus();
      list.replaceChildren(
        ...['needs-you', 'cooking', 'back-burner', 'done'].flatMap((state) => {
          const cards = data.cards.filter((/** @type {any} */ c) => c.state === state);
          return cards.length ? [h('section', { 'data-state': state }, h('h2', {}, stateWord(state), h('span', {}, String(cards.length))), h('ul', {}, ...cards.map(row)))] : [];
        }),
      );
    },
    destroy() {
      cancelAnimationFrame(frame);
      gfx?.destroy();
      root.replaceChildren();
    },
  };
}
