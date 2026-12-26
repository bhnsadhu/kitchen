// @ts-check
// The stove: one burner per agent. The colour says which agent it is, white
// says it needs you, a low flame at the back is work left unfinished, and the
// dial fills one tick a minute.
import { h, agent, ago, reasonWord } from '../kit.js';
import { createStove, distanceFor, FIRES, Flame, FOV } from '../stove.js';

const MAX_FRONT = 6;
const MAX_BACK = 6;
const HOUR = 3_600_000;

/** In a narrow window the burners stack up, one row each, with the words beside them. */
const NARROW = 640;
const ROW = 80;
/** @param {number} w @param {number} h how many agents fit on a stage this big */
export const room = (w, h) => (w < NARROW ? { front: MAX_FRONT, all: Math.max(1, Math.floor((h - 44) / (ROW * 1.06))) } : { front: MAX_FRONT, all: MAX_FRONT + MAX_BACK });

/**
 * Where every burner stands and how close to look, so all of them fit.
 * @param {number} w @param {number} h stage size in pixels
 * @param {number} front @param {number} back how many burners in each row
 * @returns {{ rows: boolean, pitch: number, unit: number, x: number, y: number, front: number[][], back: number[][] }}
 *   x, y: where the point 0, 0 lands on the stage. front, back: x, z and radius of each burner.
 */
export function layout(w, h, front, back) {
  if (w < NARROW) {
    const pitch = (56 * Math.PI) / 180;
    const unit = 23;
    const step = ROW / unit / Math.sin(pitch);
    const n = front + back;
    const all = Array.from({ length: n }, (_, i) => [0, (i - (n - 1) / 2) * step, i < front ? 1 : 0.8]);
    return { rows: true, pitch, unit, x: 58, y: (h - 32) / 2, front: all.slice(0, front), back: all.slice(front) };
  }
  const pitch = (37 * Math.PI) / 180;
  const sin = Math.sin(pitch);
  const cos = Math.cos(pitch);
  /** @param {number} n @param {number} step @param {number} z @param {number} r */
  const row = (n, step, z, r) => Array.from({ length: n }, (_, i) => [(i - (n - 1) / 2) * step, z, r]);
  const fronts = row(front, 3.3, 0, 1);
  const backs = row(back, Math.min(3.3, 16 / Math.max(1, back - 1)), -4.8, 0.74);
  const top = Math.min(-1.3 * sin - 1.05 * cos, ...backs.map((p) => (p[1] - p[2] * 1.15) * sin - 0.35 * cos));
  const bottom = 1.42 * sin;
  const wide = 2 * Math.max(...[...fronts, ...backs].map((p) => Math.abs(p[0]) + p[2] * 1.6));
  const words = 92;
  const unit = Math.max(18, Math.min((w - 88) / wide, (h - words - 16) / (bottom - top), 160));
  return { rows: false, pitch, unit, x: w / 2, y: (h - (bottom - top) * unit - words) / 2 - top * unit, front: fronts, back: backs };
}

/** @param {any} card */
function burn(card) {
  if (card.state === 'needs-you') return { fire: FIRES.you, heat: 1.12, calm: 0.75 };
  return { fire: FIRES[card.tool] ?? FIRES.mock, heat: card.state === 'back-burner' ? 0.34 : 1, calm: 0 };
}
/** How much of the dial glows. @param {any} card */
function minutes(card) {
  if (card.state === 'back-burner') return 0;
  return Math.min(1, (Date.now() - (card.state === 'cooking' ? card.turnStartedAt ?? card.startedAt : card.updatedAt)) / HOUR);
}

/** @param {HTMLElement} root @param {{ open: (card: any) => void, list: () => void }} actions */
export function mountStove(root, actions) {
  const canvas = h('canvas', { class: 'stove-canvas', 'aria-hidden': 'true' });
  const tags = h('ul', { class: 'stove-tags', 'aria-label': 'Agents on the stove' });
  const quiet = h('div', { class: 'stove-quiet', hidden: true }, h('h2', {}, 'Nothing cooking'), h('p', {}, 'Start a chat in Claude Code or Codex and it lights up here. Or give them a task below.'));
  const more = h('button', { class: 'stove-more', hidden: true, onclick: actions.list });
  const stage = h('div', { class: 'stove' }, canvas, tags, quiet, more);
  root.append(stage);

  /** @type {ReturnType<typeof createStove>} */
  let stove = null;
  try {
    stove = createStove(/** @type {HTMLCanvasElement} */ (canvas));
  } catch (e) {
    console.warn('Kitchen: the stove could not start.', e);
  }
  if (!stove) stage.classList.add('no-stove');

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  /** @typedef {{ id: string, card: any, flame: Flame, to: number[], el: HTMLElement, button: HTMLElement, back: boolean, born: number, gone: boolean, width: number }} Pot */
  /** @type {Map<string, Pot>} */
  const pots = new Map();
  /** Who stands on which front burner. @type {(string | null)[]} */
  let slots = [];
  /** @type {Flame[]} the rings nobody is using */
  const spare = Array.from({ length: MAX_FRONT }, (_, i) => new Flame(`spare ${i}`, FIRES.codex));
  let plan = layout(1000, 600, 3, 0);
  let backs = 0;
  let frame = 0;
  let last = performance.now();
  let time = 0;
  let dirty = true;
  let hover = '';
  const draft = { x: 0, z: 0, power: 0, px: 0, py: 0 };

  const measure = () => {
    const w = stage.clientWidth;
    const tall = stage.clientHeight;
    if (!w || !tall) return;
    plan = layout(w, tall, slots.length, backs);
    stage.classList.toggle('in-rows', plan.rows);
    slots.forEach((id, i) => {
      const [x, z, r] = plan.front[i];
      Object.assign(spare[i].b, { x, z, r });
      const pot = id && pots.get(id);
      if (pot) pot.to = plan.front[i];
    });
    let n = 0;
    for (const pot of pots.values()) {
      pot.width = pot.el.offsetWidth;
      if (pot.back && !pot.gone) pot.to = plan.back[n++] ?? pot.to;
    }
    dirty = true;
  };
  /** @type {any} */
  let latest = null;
  let full = 0;
  const size = new ResizeObserver(() => {
    // A window that changed shape may have room for more, or fewer.
    if (latest && (room(stage.clientWidth, stage.clientHeight).all !== full || plan.rows !== stage.clientWidth < NARROW)) view.update(latest);
    else measure();
  });
  size.observe(stage);

  /** @param {number} now */
  const tick = (now) => {
    frame = requestAnimationFrame(tick);
    if (document.hidden || !stove) return;
    const burning = [...pots.values()].some((p) => !p.gone || p.flame.b.heat > 0);
    // Someone may leave this open all day: rest when nothing moves, and slow down in the background.
    if (!dirty && (calm.matches || !burning)) return;
    if (now - last < (document.hasFocus() ? 30 : 64)) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    dirty = false;
    draw(calm.matches ? 10 : dt, now);
  };

  /** @param {number} dt @param {number} now */
  const draw = (dt, now) => {
    if (!stove) return;
    time = calm.matches ? 2 : time + dt;
    /** @type {import('../stove.js').Burner[]} */
    const burners = [];
    const glide = Math.min(1, dt * 6);
    slots.forEach((id, i) => {
      const b = spare[i].b;
      const free = !id || !pots.has(id);
      b.power = (b.power ?? 0) + ((free ? 1 : 0) - (b.power ?? 0)) * glide;
      if (b.power > 0.01) burners.push(b);
    });
    for (const [id, pot] of pots) {
      const { b } = pot.flame;
      if (!pot.gone && now >= pot.born) pot.flame.light();
      b.x += (pot.to[0] - b.x) * glide;
      b.z += (pot.to[1] - b.z) * glide;
      b.r += (pot.to[2] - b.r) * glide;
      b.clock = minutes(pot.card);
      pot.flame.step(dt);
      if (pot.gone && b.heat === 0) {
        pots.delete(id);
        continue;
      }
      if (Math.abs(pot.to[0] - b.x) + Math.abs(pot.to[1] - b.z) > 0.002) dirty = true;
      burners.push(hover === id ? { ...b, heat: b.heat * 1.12 } : b);
    }
    const tall = stage.clientHeight;
    const across = stage.clientWidth;
    draft.power *= Math.exp(-dt * 2.6);
    stove.render({
      t: time,
      camera: { at: [0, 0, 0], dist: distanceFor(tall, plan.unit), pitch: plan.pitch, yaw: 0, fov: FOV, shift: [(plan.x - across / 2) / (across / 2), (tall / 2 - plan.y) / (tall / 2)] },
      burners,
      draft: [draft.x, draft.z, 0.9, draft.power],
    });
    const under = stove.ground(draft.px, draft.py);
    if (under) [draft.x, draft.z] = under;
    for (const pot of pots.values()) {
      const { x, z, r } = pot.flame.b;
      const at = stove.project(plan.rows ? [x + 1, 0, z] : [x, 0, z + r * (pot.back ? 1.3 : 1.42)]);
      if (!plan.rows) at.x = Math.min(across - pot.width / 2 - 14, Math.max(pot.width / 2 + 14, at.x));
      pot.el.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) ${plan.rows ? 'translate(18px, -50%)' : 'translate(-50%, 8px)'}`;
    }
  };
  frame = requestAnimationFrame(tick);

  /** The agent whose ring is under the pointer. @param {PointerEvent | MouseEvent} e */
  const under = (e) => {
    const box = canvas.getBoundingClientRect();
    const at = stove?.ground(e.clientX - box.left, e.clientY - box.top);
    if (!at) return null;
    for (const pot of pots.values()) if (!pot.gone && Math.hypot(at[0] - pot.flame.b.x, at[1] - pot.flame.b.z) < pot.flame.b.r * 1.2) return pot;
    return null;
  };
  stage.addEventListener('pointermove', (e) => {
    const box = canvas.getBoundingClientRect();
    draft.px = e.clientX - box.left;
    draft.py = e.clientY - box.top;
    if (!calm.matches) draft.power = Math.min(1.1, draft.power + Math.hypot(e.movementX, e.movementY) * 0.009);
    hover = under(e)?.id ?? '';
    canvas.style.cursor = hover ? 'pointer' : '';
  });
  stage.addEventListener('pointerleave', () => (hover = ''));
  canvas.addEventListener('click', (e) => {
    const pot = under(e);
    if (pot) actions.open(pot.card);
  });

  /** @param {Pot} pot */
  const write = (pot) => {
    const c = pot.card;
    const line = c.state === 'back-burner' ? reasonWord(c.reason) || c.line : c.line || (c.state === 'needs-you' ? reasonWord(c.reason) : c.title);
    pot.button.dataset.state = c.state;
    pot.button.setAttribute('aria-label', `${c.project}, ${agent(c.tool).name}. ${c.state === 'needs-you' ? 'Needs you. ' : ''}${line}`);
    pot.button.replaceChildren(h('strong', {}, c.project), h('span', { class: 'tag-line' }, line), ...(c.state === 'back-burner' ? [h('span', {}, `${ago(c.updatedAt)} ago`)] : []));
  };

  const view = {
    /** @param {any} data */
    update(data) {
      latest = data;
      const fits = room(stage.clientWidth, stage.clientHeight);
      const active = data.cards.filter((/** @type {any} */ c) => c.state === 'needs-you' || c.state === 'cooking');
      const shown = active.slice(0, Math.min(fits.front, fits.all));
      const waiting = data.cards.filter((/** @type {any} */ c) => c.state === 'back-burner');
      const behind = waiting.slice(0, Math.min(MAX_BACK, fits.all - shown.length));
      full = fits.all;

      // Keep each agent on its burner; only newcomers take a free one.
      const here = new Set(shown.map((/** @type {any} */ c) => c.id));
      const next = slots.map((id) => (id && here.has(id) ? id : null));
      const want = Math.max(stage.clientWidth < NARROW ? 0 : 3, shown.length);
      while (next.length < want) next.push(null);
      for (const c of shown) if (!next.includes(c.id)) next[next.indexOf(null)] = c.id;
      while (next.length > want && next.includes(null)) next.splice(next.lastIndexOf(null), 1);
      slots = next;
      backs = behind.length;

      const seen = new Set();
      [...shown, ...behind].forEach((card, i) => {
        seen.add(card.id);
        const { fire, ...how } = burn(card);
        let pot = pots.get(card.id);
        if (!pot) {
          const button = h('button', { class: 'tag', type: 'button', onclick: () => actions.open(pots.get(card.id)?.card ?? card), onpointerenter: () => (hover = card.id) });
          const el = h('li', {}, button);
          tags.append(el);
          pot = { id: card.id, card, flame: new Flame(card.id, fire, how), to: [0, 0, 1], el, button, back: false, born: performance.now() + 120 + i * 90, gone: false, width: 0 };
          pots.set(card.id, pot);
        }
        pot.card = card;
        pot.gone = false;
        pot.back = card.state === 'back-burner';
        pot.el.classList.remove('is-gone');
        pot.flame.turn(fire, how);
        write(pot);
      });
      for (const pot of pots.values()) {
        if (seen.has(pot.id) || pot.gone) continue;
        pot.gone = true;
        pot.flame.out();
        pot.el.remove();
      }
      const fresh = [...pots.values()].filter((p) => p.flame.b.lit === 0);
      measure();
      // New ones appear in place; the rest glide to theirs.
      for (const p of fresh) [p.flame.b.x, p.flame.b.z, p.flame.b.r] = p.to;

      quiet.hidden = shown.length + behind.length > 0;
      const rest = active.length - shown.length + waiting.length - behind.length;
      more.hidden = rest === 0;
      more.textContent = `${rest} more in the list`;
      dirty = true;
    },
    destroy() {
      cancelAnimationFrame(frame);
      size.disconnect();
      stove?.destroy();
      root.replaceChildren();
    },
  };
  return view;
}
