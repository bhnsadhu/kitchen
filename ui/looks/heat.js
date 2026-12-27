// @ts-check
// When your agents cook: the poster itself, alive, next to the numbers behind
// it and the ways to share it.
import { clock, COOKS, facts, SLOTS, span, spell } from '/core/heat.js';
import { agent, api, h } from '../kit.js';
import { canRecord, clip, createPoster, fileName, PAGE, picture } from '../poster.js';

/** @typedef {import('../../src/core/heat.js').Heat} Heat */

const WINDOWS = { month: '30 days', week: '7 days', day: 'Today' };
/** Look again this often while it's open. */
const AGAIN_MS = 60_000;
/** Less than this isn't a pattern yet. */
const ENOUGH_MS = 60_000;
const FPS = 30;

/** @param {HTMLElement} root @param {{ toast: (text: string) => void }} actions */
export function mountHeat(root, { toast }) {
  const spotText = h('p', { class: 'sr', id: 'heat-keys' }, 'The arrow keys move from one half hour to the next.');
  const stage = h('div', { class: 'heat-stage' }, h('p', { class: 'dim' }, 'Reading your chats…'));
  const title = h('h2', {});
  const rows = h('dl', { class: 'heat-who' });
  const range = h('fieldset', { class: 'looks heat-range' }, h('legend', { class: 'sr' }, 'How far back'));
  const copy = /** @type {HTMLButtonElement} */ (h('button', { class: 'main', type: 'button' }, 'Copy picture'));
  const save = /** @type {HTMLButtonElement} */ (h('button', { class: 'plain', type: 'button' }, 'Save picture'));
  const film = /** @type {HTMLButtonElement} */ (h('button', { class: 'plain', type: 'button' }, 'Save clip'));
  const buttons = [copy, save, ...(canRecord() ? [film] : [])];
  const share = h('div', { class: 'heat-share' }, h('div', { class: 'heat-buttons' }, ...buttons), h('p', { class: 'dim' }, 'Made on this computer. Nothing is uploaded, and there are no project names on it.'));
  const page = h('div', { class: 'heat' }, stage, h('div', { class: 'heat-side' }, range, h('div', { class: 'heat-numbers', 'aria-live': 'polite' }, title, rows), share), spotText);
  root.append(page);

  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let window_ = localStorage.getItem('kitchen.window') ?? 'month';
  if (!(window_ in WINDOWS)) window_ = 'month';
  /** @type {any} */
  let data = null;
  /** @type {import('../poster.js').Poster | null} */
  let poster = null;
  /** @type {import('../poster.js').Spot | null} the half hour someone points at */
  let at = null;
  let asked = 0;
  let drawn = 0;
  let gone = false;
  let frame = 0;
  let last = 0;

  const now = () => /** @type {Heat} */ (data[window_]);
  const enough = () => data && now().total >= ENOUGH_MS;

  // ── the numbers ──
  const tell = () => {
    const heat = now();
    const spot = at && poster?.has(at) ? at : null;
    title.textContent = !spot || !poster ? span(heat.days).replace(/^./, (x) => x.toUpperCase()) : `${poster.dateOf(spot.day).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}, ${clock(spot.slot)}`;
    rows.replaceChildren(
      ...COOKS.map((tool) => {
        const minutes = spot ? heat.grid[tool]?.[spot.day]?.[spot.slot] ?? 0 : (heat.minutes[tool] ?? []).reduce((a, m) => a + m, 0);
        return h('div', { style: `--agent:${agent(tool).color}`, class: minutes >= 0.5 ? '' : 'is-none' }, h('dt', {}, agent(tool).name), h('dd', {}, minutes >= 0.5 ? spell(Math.round(minutes) * 60_000) : 'Nothing'));
      }),
    );
  };
  /** @param {import('../poster.js').Spot | null} next */
  const point = (next) => {
    if (next?.day === at?.day && next?.slot === at?.slot) return;
    at = next;
    tell();
    if (calm.matches) poster?.live(0, 0, at);
  };

  // ── the poster ──
  /** Real pixels per unit of the poster. */
  const scaleOf = () => Math.min(2, Math.max(0.5, Math.round(((stage.clientHeight / PAGE.h) * (devicePixelRatio || 1)) * 8) / 8));
  let scale = 0;
  const draw = async () => {
    const mine = ++drawn;
    const heat = now();
    for (const b of buttons) b.disabled = !enough();
    if (!enough()) {
      poster = null;
      stage.replaceChildren(h('div', { class: 'quiet' }, h('h2', {}, 'Nothing cooked'), h('p', {}, `${window_ === 'day' ? 'Not yet today' : `Not ${span(heat.days)}`}. Your chats in Claude Code and Codex show up here once they have worked for a minute.`)));
      return tell();
    }
    scale = scaleOf();
    const next = await createPoster(heat, { now: data.now, scale });
    if (mine !== drawn || gone) return;
    poster = next;
    const { canvas } = next;
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', [next.sentence, ...facts(heat, 'me').map((f) => `${f.value} ${f.label}.`)].join(' '));
    canvas.setAttribute('aria-describedby', 'heat-keys');
    canvas.addEventListener('pointermove', (e) => {
      const box = canvas.getBoundingClientRect();
      point(next.find((e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height));
    });
    canvas.addEventListener('pointerleave', () => point(null));
    canvas.addEventListener('blur', () => point(null));
    canvas.addEventListener('keydown', (e) => {
      const by = /** @type {Record<string, number[]>} */ ({ ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] })[e.key];
      if (e.key === 'Escape') return point(null);
      if (!by) return;
      e.preventDefault();
      const from = at ?? next.last();
      const to = at ? { day: from.day + by[0], slot: from.slot + by[1] } : from;
      if (to.slot < 0) [to.day, to.slot] = [to.day - 1, SLOTS - 1];
      if (to.slot >= SLOTS) [to.day, to.slot] = [to.day + 1, 0];
      if (next.has(to)) point(to);
    });
    const had = document.activeElement?.parentElement === stage;
    stage.replaceChildren(canvas);
    if (had) canvas.focus();
    next.live(0, 0, at);
    tell();
  };
  /** @param {number} t */
  const tick = (t) => {
    frame = requestAnimationFrame(tick);
    if (document.hidden || calm.matches || !poster || t - last < 1000 / (document.hasFocus() ? FPS : 12) - 4) return;
    const dt = Math.min(0.12, (t - last) / 1000);
    last = t;
    poster.live(dt, t / 1000, at);
  };
  frame = requestAnimationFrame(tick);
  let settle = 0;
  const size = new ResizeObserver(() => {
    clearTimeout(settle);
    settle = window.setTimeout(() => poster && scaleOf() !== scale && draw(), 200);
  });
  size.observe(stage);

  const load = async () => {
    asked = Date.now();
    try {
      const next = await api('GET', 'heat');
      if (gone) return;
      // The same numbers don't need a new poster.
      const same = data && JSON.stringify(data[window_]) === JSON.stringify(next[window_]) && Math.floor(data.now / 1_800_000) === Math.floor(next.now / 1_800_000);
      data = next;
      if (!same) await draw();
    } catch (e) {
      if (!data) stage.replaceChildren();
      toast(e instanceof Error ? e.message : String(e));
    }
  };

  for (const [id, label] of Object.entries(WINDOWS))
    range.append(h('label', {}, h('input', { type: 'radio', name: 'window', value: id, checked: id === window_, onchange: () => {
      window_ = id;
      at = null;
      localStorage.setItem('kitchen.window', id);
      if (data) draw().catch((e) => toast(e.message));
    } }), h('span', {}, label)));

  // ── sharing ──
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
    button.disabled = !enough();
    button.textContent = label;
  };
  copy.addEventListener('click', () => work(copy, 'Drawing it…', async () => {
    // Safari wants the promise itself, straight from the click.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': picture(now(), data.now) })]);
    return 'Copied. Paste it anywhere.';
  }));
  save.addEventListener('click', () => work(save, 'Drawing it…', async () => {
    download(await picture(now(), data.now), fileName(now(), 'png'));
    return 'Saved to your downloads.';
  }));
  film.addEventListener('click', () => work(film, 'Filming…', async () => {
    const heat = now();
    const blob = await clip(heat, (left) => (film.textContent = `Filming… ${left}`), data.now);
    download(blob, fileName(heat, blob.type.includes('mp4') ? 'mp4' : 'webm'));
    return 'Saved to your downloads.';
  }));

  load();
  const timer = setInterval(() => !document.hidden && Date.now() - asked > AGAIN_MS && load(), 5000);
  return {
    update() {},
    destroy() {
      gone = true;
      clearInterval(timer);
      clearTimeout(settle);
      cancelAnimationFrame(frame);
      size.disconnect();
      root.replaceChildren();
    },
  };
}
