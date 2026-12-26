// @ts-check
// The heat dial: which half hours of the day your agents cook in, and what
// kind of kitchen that makes yours.
import { facts, flamesOf, quarter, SHIFTS, SLOTS, span, spell, together } from '/core/heat.js';
import { h, api } from '../kit.js';
import { canRecord, clip, picture } from '../poster.js';
import { createStove, distanceFor, FIRES, FOV, Ring } from '../stove.js';

const WINDOWS = { month: '30 days', week: '7 days', day: 'Today' };
/** Look again this often while it's open. */
const AGAIN_MS = 60_000;
/** Less than this isn't a shape yet. */
const ENOUGH_MS = 60_000;

/** @param {HTMLElement} root @param {{ toast: (text: string) => void }} actions */
export function mountHeat(root, { toast }) {
  const canvas = /** @type {HTMLCanvasElement} */ (h('canvas', { 'aria-hidden': 'true' }));
  const count = h('p', { class: 'heat-count', 'aria-hidden': 'true' });
  const name = h('div', { class: 'heat-name' });
  const middle = h('div', { class: 'heat-middle' }, count, name);
  const hours = Array.from({ length: 4 }, (_, i) => h('span', { class: 'heat-hour', 'aria-hidden': 'true' }, quarter((i * SLOTS) / 4)));
  const told = h('dl', { class: 'heat-facts' });
  const range = h('fieldset', { class: 'looks heat-range' }, h('legend', { class: 'sr' }, 'How far back'));
  const copy = /** @type {HTMLButtonElement} */ (h('button', { class: 'main', type: 'button' }, 'Copy picture'));
  const save = /** @type {HTMLButtonElement} */ (h('button', { type: 'button' }, 'Save picture'));
  const film = /** @type {HTMLButtonElement} */ (h('button', { type: 'button' }, 'Save clip'));
  const share = h('div', { class: 'heat-share' }, ...(canRecord() ? [film] : []), save, copy);
  const stage = h('div', { class: 'heat' }, canvas, middle, ...hours, told, h('div', { class: 'heat-bar' }, range, share));
  root.append(stage);

  /** @type {ReturnType<typeof createStove>} */
  let stove = null;
  try {
    stove = createStove(canvas);
  } catch (e) {
    console.warn('Kitchen: the heat dial could not start.', e);
  }
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const ring = new Ring();
  let window_ = localStorage.getItem('kitchen.window') ?? 'month';
  if (!(window_ in WINDOWS)) window_ = 'month';
  /** @type {any} */
  let data = null;
  let asked = 0;
  let frame = 0;
  let last = performance.now();
  let time = 0;
  let gone = false;
  let place = { r: 200, x: 0, y: 0 };
  /** @type {number[]} minutes per half hour, for the numbers that count up */
  let sum = new Array(SLOTS).fill(0);
  const draft = { x: 0, z: 0, power: 0, px: 0, py: 0 };

  const now = () => /** @type {import('../../src/core/heat.js').Heat} */ (data[window_]);
  const enough = () => data && now().total >= ENOUGH_MS;

  const measure = () => {
    const w = stage.clientWidth;
    const below = stage.clientHeight - told.offsetTop;
    const tall = stage.clientHeight - below;
    const r = Math.max(60, Math.min((w - 24) / 2 / 1.72, (tall - 8) / 2 / 1.72));
    place = { r, x: w / 2, y: tall / 2 };
    stage.style.setProperty('--r', `${r}px`);
    // A small dial has room for two of its four hours.
    stage.classList.toggle('is-small', r < 140);
    middle.style.top = `${place.y}px`;
    hours.forEach((el, i) => {
      const turn = (i / 4) * Math.PI * 2;
      el.style.transform = `translate(${place.x + Math.sin(turn) * r * 0.73}px, ${place.y - Math.cos(turn) * r * 0.79}px) translate(-50%, -50%)`;
    });
    if (calm.matches) draw(0);
  };
  const size = new ResizeObserver(measure);
  size.observe(stage);

  /** @param {number} dt */
  const draw = (dt) => {
    time += dt;
    ring.step(calm.matches ? 60 : dt);
    const done = ring.hand >= 1;
    stage.classList.toggle('is-named', done);
    if (enough() && !done) count.textContent = spell(sum.reduce((a, m, i) => a + m * Math.min(1, Math.max(0, ring.hand * SLOTS - i)), 0) * 60_000);
    if (!stove) return;
    const w = stage.clientWidth;
    const tall = stage.clientHeight;
    draft.power *= Math.exp(-dt * 2.6);
    stove.render({
      t: calm.matches ? 2 : time,
      camera: { at: [0, 0, 0], dist: distanceFor(tall, place.r), pitch: Math.PI / 2, yaw: 0, fov: FOV, shift: [(place.x - w / 2) / (w / 2), (tall / 2 - place.y) / (tall / 2)] },
      dial: { x: 0, z: 0, r: 1, heights: ring.heights, fires: [FIRES['claude-code'], FIRES.codex], calm: calm.matches ? 1 : 0 },
      draft: [draft.x, draft.z, 0.6, draft.power],
    });
    const under = stove.ground(draft.px, draft.py);
    if (under) [draft.x, draft.z] = under;
  };
  /** @param {number} t */
  const tick = (t) => {
    frame = requestAnimationFrame(tick);
    if (document.hidden || calm.matches) return;
    // Full speed while the fire runs round, then as slow as the stove.
    if (ring.hand >= 1 && t - last < (document.hasFocus() ? 30 : 64)) return;
    const dt = Math.min(0.1, (t - last) / 1000);
    last = t;
    draw(dt);
  };
  frame = requestAnimationFrame(tick);
  stage.addEventListener('pointermove', (e) => {
    const box = canvas.getBoundingClientRect();
    draft.px = e.clientX - box.left;
    draft.py = e.clientY - box.top;
    draft.power = Math.min(1.1, draft.power + Math.hypot(e.movementX, e.movementY) * 0.009);
  });

  /** @param {boolean} again  the same dial with newer numbers doesn't start over */
  const show = (again) => {
    const heat = now();
    const ok = enough();
    for (const b of [copy, save, film]) b.disabled = !ok;
    name.dataset.shift = (ok && heat.shift) || '';
    if (ok) {
      const { name: words, agents } = SHIFTS[/** @type {import('../../src/core/heat.js').Shift} */ (heat.shift)];
      name.replaceChildren(h('p', {}, `Your agents ${agents}`), h('h2', {}, ...words.split(' ').flatMap((x, i) => (i ? [h('br'), x] : [x]))));
      told.replaceChildren(...facts(heat, 'you').map(({ value, label }) => h('div', {}, h('dt', {}, label), h('dd', {}, value))));
    } else {
      name.replaceChildren(h('h2', { class: 'heat-none' }, 'Nothing cooked', h('br'), window_ === 'day' ? 'yet today' : span(heat.days)));
      told.replaceChildren();
    }
    sum = together(heat.minutes);
    const heights = flamesOf(ok ? heat.minutes : {});
    if (again && ring.hand >= 1) {
      ring.to.set(heights);
      ring.from.set(heights);
    } else if (!again) ring.show(heights);
    measure();
  };

  const load = async () => {
    asked = Date.now();
    try {
      const next = await api('GET', 'heat');
      if (gone) return;
      const again = data !== null;
      data = next;
      show(again);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  for (const [id, label] of Object.entries(WINDOWS))
    range.append(h('label', {}, h('input', { type: 'radio', name: 'window', value: id, checked: id === window_, onchange: () => {
      window_ = id;
      localStorage.setItem('kitchen.window', id);
      if (data) show(false);
    } }), h('span', {}, label)));

  const file = (/** @type {string} */ kind) => `kitchen-${SHIFTS[/** @type {import('../../src/core/heat.js').Shift} */ (now().shift)].name.toLowerCase().replaceAll(' ', '-')}.${kind}`;
  const download = (/** @type {Blob} */ blob, /** @type {string} */ as) => {
    const url = URL.createObjectURL(blob);
    /** @type {HTMLAnchorElement} */ (h('a', { href: url, download: as })).click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };
  /** @param {HTMLButtonElement} button @param {string} busy @param {() => Promise<string>} job */
  const work = async (button, busy, job) => {
    const label = button.textContent;
    button.disabled = true;
    button.textContent = busy;
    try {
      toast(await job());
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
    }
    button.disabled = false;
    button.textContent = label;
  };
  copy.addEventListener('click', () => work(copy, 'Drawing it…', async () => {
    // Safari wants the promise itself, straight from the click.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture(now()) })]);
    return 'Copied. Paste it anywhere.';
  }));
  save.addEventListener('click', () => work(save, 'Drawing it…', async () => {
    download(await picture(now()), file('png'));
    return 'Saved to your downloads.';
  }));
  film.addEventListener('click', () => work(film, 'Filming…', async () => {
    const blob = await clip(now(), (share) => (film.textContent = `Filming… ${Math.max(0, Math.ceil((1 - share) * 7))}`));
    download(blob, file(blob.type.includes('mp4') ? 'mp4' : 'webm'));
    return 'Saved to your downloads.';
  }));

  load();
  const timer = setInterval(() => !document.hidden && Date.now() - asked > AGAIN_MS && load(), 5000);
  return {
    update() {},
    destroy() {
      gone = true;
      clearInterval(timer);
      cancelAnimationFrame(frame);
      size.disconnect();
      stove?.destroy();
      root.replaceChildren();
    },
  };
}
