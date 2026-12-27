// @ts-check
// Big words written in small characters. An agent is a cursor that keeps typing
// them: what it just wrote glows in its colour, then cools down. The words stay
// in the page as ordinary text, so this only draws.

/** Seconds until a fresh character has cooled. */
const COOL = 1.7;
/** Steps from hot to cold. */
const LEVELS = 12;
/** Cells a cursor covers. */
const WIDE = 2;
/** A cell the words barely touch stays empty. */
const LEAST = 0.2;
/** Points per cell, each way, when the words are cut up. */
const FINE = 5;
/** How strongly the space behind a character is filled in. It's what makes the words easy to read. */
const BEHIND = 0.16;
/** Small words are only a few characters tall, so they need more of it. @param {number} coarse  height of a character next to the words */
export const behind = (coarse) => Math.min(0.62, Math.max(BEHIND, BEHIND + (coarse - 0.066) * 7));
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", monospace';

/** Numbers that look random but come out the same every time. @param {number} seed */
export function dice(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * x, y: the cell it's at. to: where this bit of writing ends. owed: characters
 * it should have typed by now. rest: seconds it still pauses. at: how far it is
 * in the text.
 * @typedef {{ speed: number, x: number, y: number, to: number, owed: number, rest: number, at: number }} Cursor
 */

/** A grid of characters in the shape of some words, and who writes them. Plain sums, no drawing. */
export class Letters {
  /**
   * @param {ArrayLike<number>} cover  how much of each cell the words cover, 0 to 1, row by row
   * @param {number} cols
   * @param {number} length  characters in the text they're written with
   * @param {number} [seed]
   */
  constructor(cover, cols, length, seed = 1) {
    const n = cover.length;
    this.cols = cols;
    this.rows = n / cols;
    this.length = length;
    this.roll = dice(seed);
    /** How bright each cell gets. 0 means it isn't part of a word. */
    this.ink = Float32Array.from(cover, (m) => (m < LEAST ? 0 : Math.min(1, 0.3 + m * 0.9)));
    /** 1 where a character has been written. */
    this.on = new Uint8Array(n);
    /** Which character of the text it is. */
    this.char = new Uint32Array(n);
    this.heat = new Float32Array(n);
    this.level = new Uint8Array(n);
    /** Which cursor wrote it. */
    this.by = new Uint8Array(n);
    /** 1 where a cursor is on its way. */
    this.taken = new Uint8Array(n);
    /** Cells still to write, per row and in all. */
    this.empty = new Int32Array(this.rows);
    for (let i = 0; i < n; i++) if (this.ink[i]) this.empty[Math.floor(i / cols)]++;
    this.holes = this.empty.reduce((a, b) => a + b, 0);
    /** @type {Set<number>} cells that are still warm */
    this.hot = new Set();
    /** @type {Set<number>} cells that look different since they were last drawn */
    this.changed = new Set();
    /** @type {Cursor[]} */
    this.cursors = [];
  }

  /** Put cursors to work, spread over the words. @param {number} count @param {number} speed  characters a second */
  add(count, speed) {
    for (let i = 0; i < count; i++) {
      const y = Math.floor(((i + 0.5) / count) * this.rows);
      this.cursors.push({ speed: speed * (0.8 + this.roll() * 0.4), x: Math.floor(this.roll() * this.cols), y, to: -1, owed: 0, rest: 0, at: Math.floor(this.roll() * this.length) });
    }
  }

  /** Nobody writes any more. What's hot still cools. */
  rest() {
    this.cursors = [];
    this.taken.fill(0);
  }

  /** Whatever is missing, written at once, and cold. */
  fill() {
    for (let i = 0; i < this.ink.length; i++) {
      if (!this.ink[i] || this.on[i]) continue;
      this.on[i] = 1;
      this.char[i] = (Math.floor(i / this.cols) * 977 + (i % this.cols)) % this.length;
      this.changed.add(i);
    }
    this.empty.fill(0);
    this.holes = 0;
  }

  /** @param {number} i */
  open(i) {
    return this.ink[i] > 0 && !this.on[i] && !this.taken[i];
  }

  /** The nearest gap to write in, or -1. @param {Cursor} c @param {number} lane  keeps cursors from all wanting the same one */
  gap(c, lane) {
    const { cols, rows } = this;
    let best = -1;
    let least = Infinity;
    for (const step of [3, 1]) {
      for (let y = 0; y < rows; y++) {
        const away = Math.abs(y - c.y) * 3;
        if (!this.empty[y] || away >= least) continue;
        for (let x = step === 3 ? lane % 3 : 0; x < cols; x += step) {
          const i = y * cols + x;
          if (!this.open(i)) continue;
          const far = away + Math.abs(x - c.x) * 0.35 + ((i * 31 + lane * 17) % 7);
          if (far < least) [least, best] = [far, i];
        }
      }
      if (best >= 0) break;
    }
    return best;
  }

  /** Give a cursor its next bit: a gap if there is one, else something to write over. @param {Cursor} c @param {number} lane */
  next(c, lane) {
    const { cols } = this;
    let i = this.holes ? this.gap(c, lane) : -1;
    const mends = i >= 0;
    for (let tries = 0; i < 0 && tries < 60; tries++) {
      const any = Math.floor(this.roll() * this.ink.length);
      if (this.ink[any] && !this.taken[any]) i = any;
    }
    if (i < 0) return false;
    c.y = Math.floor(i / cols);
    const line = c.y * cols;
    let from = i - line;
    if (mends) while (from > 0 && this.open(line + from - 1)) from--;
    const most = mends ? 46 : 8 + this.roll() * 24;
    let to = from;
    while (to + 1 < cols && to - from < most && (mends ? this.open(line + to + 1) : this.ink[line + to + 1] > 0 && !this.taken[line + to + 1])) to++;
    for (let x = from; x <= to; x++) this.taken[line + x] = 1;
    c.x = from;
    c.to = to;
    return true;
  }

  /** @param {number} dt  seconds @returns {boolean} whether anything is still going on */
  step(dt) {
    const { cols } = this;
    // The more there is to write, the faster they type.
    const rush = (this.holes * 2.3) / Math.max(1, this.cursors.length);
    this.cursors.forEach((c, lane) => {
      c.rest -= dt;
      if (c.rest > 0 && !this.holes) return;
      c.owed += (c.speed + rush) * dt * (0.55 + this.roll() * 0.9);
      while (c.owed >= 1) {
        if (c.x > c.to || c.to < 0) {
          if (!this.next(c, lane)) return void (c.owed = 0);
        }
        const i = c.y * cols + c.x;
        if (!this.on[i]) {
          this.on[i] = 1;
          this.empty[c.y]--;
          this.holes--;
        }
        this.char[i] = c.at++ % this.length;
        this.heat[i] = 1;
        this.by[i] = lane;
        this.taken[i] = 0;
        this.hot.add(i);
        c.x++;
        c.owed--;
        if (c.x > c.to && !this.holes) {
          // Done with this bit. Think for a moment.
          c.rest = 0.1 + this.roll() * 0.5;
          c.owed = 0;
          break;
        }
      }
    });
    for (const i of this.hot) {
      this.heat[i] = Math.max(0, this.heat[i] - dt / COOL);
      const level = Math.ceil(this.heat[i] * LEVELS);
      if (level !== this.level[i]) {
        this.level[i] = level;
        this.changed.add(i);
      }
      if (!level) this.hot.delete(i);
    }
    return this.cursors.length > 0 || this.hot.size > 0;
  }

  /** Rub out a round patch. All in cells. @param {number} cx @param {number} cy @param {number} rx @param {number} ry @returns {number} how much went */
  rub(cx, cy, rx, ry) {
    let gone = 0;
    for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(this.rows, cy + ry); y++)
      for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(this.cols, cx + rx); x++) {
        const i = y * this.cols + x;
        // A ragged edge, the same one every time.
        const reach = 0.8 + ((i * 37) % 10) / 40;
        if (!this.on[i] || Math.hypot((x + 0.5 - cx) / rx, (y + 0.5 - cy) / ry) > reach) continue;
        this.on[i] = 0;
        this.heat[i] = 0;
        this.level[i] = 0;
        this.hot.delete(i);
        this.changed.add(i);
        this.empty[y]++;
        this.holes++;
        gone++;
      }
    return gone;
  }
}

// ── drawing ───────────────────────────────────────────────────────────────────

/** @param {string} hex */
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Draws Letters on a canvas, only the cells that changed. */
export class Sheet {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.pen = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    /** @type {Letters | null} */
    this.letters = null;
    /** @type {Set<number>} cells with a cursor on top */
    this.under = new Set();
  }

  /**
   * Start on a clean sheet. w, h: a cell in real pixels. text: what they're written with.
   * fill: how strongly the space behind a character shows.
   * @param {Letters} letters @param {{ w: number, h: number, text: string, fill?: number }} o
   */
  lay(letters, { w, h, text, fill = BEHIND }) {
    this.letters = letters;
    this.w = w;
    this.h = h;
    this.text = text;
    this.fill = fill;
    this.under.clear();
    this.canvas.width = letters.cols * w;
    this.canvas.height = letters.rows * h;
    this.pen.font = `700 ${h * 0.98}px ${MONO}`;
    this.pen.textAlign = 'center';
    for (let i = 0; i < letters.on.length; i++) if (letters.on[i]) letters.changed.add(i);
  }

  /** ink: the colour they cool to, or null to keep the agent's own. tints: one per cursor. @param {string | null} ink @param {string[]} tints */
  dip(ink, tints) {
    /** @type {string[][]} */
    this.inks = tints.map((tint) => {
      const hot = rgb(tint);
      const cold = ink ? rgb(ink) : hot;
      return Array.from({ length: LEVELS + 1 }, (_, i) => `rgb(${cold.map((v, n) => Math.round(v + (hot[n] - v) * (i / LEVELS) ** 0.65)).join(' ')})`);
    });
    this.tints = tints;
  }

  /** @param {number} i */
  cell(i) {
    const { pen, w = 1, h = 1, text = ' ', fill = BEHIND, inks = [], letters } = this;
    if (!letters) return;
    const x = (i % letters.cols) * w;
    const y = Math.floor(i / letters.cols) * h;
    pen.clearRect(x, y, w, h);
    if (!letters.on[i]) return;
    pen.fillStyle = inks[letters.by[i] % inks.length][letters.level[i]];
    pen.globalAlpha = letters.ink[i] * fill;
    pen.fillRect(x, y, w, h);
    pen.globalAlpha = letters.ink[i];
    pen.fillText(text[letters.char[i]], x + w / 2, y + h * 0.78);
    pen.globalAlpha = 1;
  }

  draw() {
    const { letters, pen, w = 1, h = 1, tints = [] } = this;
    if (!letters) return;
    for (const i of this.under) letters.changed.add(i);
    for (const i of letters.changed) this.cell(i);
    letters.changed.clear();
    this.under.clear();
    letters.cursors.forEach((c, lane) => {
      if (c.to < 0) return;
      const x = Math.min(c.x, letters.cols - WIDE);
      for (let k = 0; k < WIDE; k++) this.under.add(c.y * letters.cols + x + k);
      pen.fillStyle = tints[lane % tints.length];
      pen.fillRect(x * w, c.y * h, w * WIDE, h);
    });
  }
}

/** One character of a word and where it stands: its left edge and its baseline. @typedef {{ char: string, x: number, y: number, font: string }} Mark */

/**
 * How much of each cell some words cover.
 * @param {Mark[]} marks  in real pixels @param {number} cols @param {number} rows @param {number} w @param {number} h  a cell in real pixels
 */
export function cut(marks, cols, rows, w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = cols * FINE;
  canvas.height = rows * FINE;
  const pen = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { willReadFrequently: true }));
  pen.scale(FINE / w, FINE / h);
  for (const { char, x, y, font } of marks) {
    pen.font = font;
    pen.fillText(char, x, y);
  }
  const { data } = pen.getImageData(0, 0, canvas.width, canvas.height);
  const cover = new Float32Array(cols * rows);
  for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) cover[Math.floor(y / FINE) * cols + Math.floor(x / FINE)] += data[(y * canvas.width + x) * 4 + 3] / 255 / (FINE * FINE);
  return cover;
}

/** Only characters that fit a cell, and enough of them. @param {string} text @param {string} [spare] */
export function letterText(text, spare = 'letthemcook') {
  const kept = text.replace(/[^\x21-\x7e]+/g, '');
  return kept.length >= 12 ? kept : `${kept}${spare}`;
}

/** Every character of an element, where the browser put it. @param {HTMLElement} el @param {DOMRect} box @param {number} dense @returns {Mark[]} */
function trace(el, box, dense) {
  /** @type {Mark[]} */
  const marks = [];
  const pen = /** @type {CanvasRenderingContext2D} */ (document.createElement('canvas').getContext('2d'));
  const range = document.createRange();
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const css = getComputedStyle(/** @type {HTMLElement} */ (node.parentElement));
    const font = `${css.fontWeight} ${parseFloat(css.fontSize) * dense}px ${css.fontFamily}`;
    pen.font = font;
    const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = pen.measureText('x');
    [...(node.textContent ?? '')].forEach((char, i) => {
      if (!char.trim()) return;
      range.setStart(/** @type {Node} */ (node), i);
      range.setEnd(/** @type {Node} */ (node), i + 1);
      const r = range.getClientRects()[0];
      if (r) marks.push({ char, x: (r.left - box.left) * dense, y: ((r.top + r.bottom) / 2 - box.top) * dense + (up - down) / 2, font });
    });
  }
  return marks;
}

// ── on a page ─────────────────────────────────────────────────────────────────

/** @type {MediaQueryList | { matches: boolean, addEventListener?: undefined, removeEventListener?: undefined }} */
const still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: true };

/** @typedef {ReturnType<typeof write>} Writing */
/** @type {Set<{ seen: boolean, busy: boolean, fps: number, tick: (dt: number) => void, finish: () => void }>} */
const all = new Set();
let waiting = false;
let held = false;
let last = 0;
/** One loop for every word on the page. It stops when none of them move or nobody sees them. */
function wake() {
  if (waiting || held || document.hidden) return;
  const busy = [...all].filter((w) => w.seen && w.busy);
  if (!busy.length) return void (last = 0);
  waiting = true;
  const fps = document.hasFocus() ? Math.max(...busy.map((w) => w.fps)) : 12;
  const go = () => requestAnimationFrame((t) => {
    waiting = false;
    const dt = last ? Math.min(0.12, (t - last) / 1000) : 1 / 60;
    last = t;
    for (const w of busy) w.tick(dt);
    wake();
  });
  if (fps >= 60) go();
  else setTimeout(go, 1000 / fps - 8);
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => {
  last = 0;
  wake();
});
/** Stop all the typing on the page, or go on with it. Words nobody has seen yet get finished first. @param {boolean} on */
export function hold(on) {
  held = on;
  last = 0;
  if (on) for (const w of all) w.finish();
  wake();
}

/**
 * Write an element's words in characters. The words turn see-through and a
 * canvas on top draws them. The element has to be positioned, and its text
 * can change: call `again()` after that.
 * @param {HTMLElement} el
 * @param {object} o
 * @param {string} o.text     what they're written with
 * @param {string[]} o.tints  a colour for each cursor
 * @param {string | null} [o.ink]  the colour they cool to. null keeps each agent's own.
 * @param {number} [o.speed]  characters a second, per cursor
 * @param {number} [o.fps]
 * @param {number} [o.cell]   size of a character next to the words. Smaller is finer.
 * @param {number} [o.least]  but never smaller than this many pixels
 */
export function write(el, { text, tints, ink = '#ffffff', speed = 40, fps = 60, cell = 0.046, least = 7.5 }) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.className = 'letters';
  const sheet = new Sheet(canvas);
  let source = letterText(text);
  /** @type {Letters | null} */
  let letters = null;
  let box = { x: 0, y: 0, w: 1, h: 1 };
  let gone = false;
  let shape = '';
  sheet.dip(ink, tints);

  /** Cut the words up again. @param {boolean} fresh  write them from nothing */
  const lay = (fresh) => {
    if (gone || !el.isConnected) return;
    const at = el.getBoundingClientRect();
    if (!at.width || !at.height) return;
    const dense = Math.min(3, devicePixelRatio || 1);
    const size = parseFloat(getComputedStyle(el).fontSize);
    const type = Math.max(least, Math.min(15, size * cell));
    const w = Math.max(3, Math.round(type * 0.6 * dense));
    const h = Math.max(5, Math.round(type * 1.02 * dense));
    // Room for tails and tall letters that reach out of their lines.
    const more = { x: Math.ceil((size * 0.08 * dense) / w), y: Math.ceil((size * 0.22 * dense) / h) };
    const cols = Math.ceil((at.width * dense) / w) + more.x * 2;
    const rows = Math.ceil((at.height * dense) / h) + more.y * 2;
    const left = at.left - (more.x * w) / dense;
    const top = at.top - (more.y * h) / dense;
    const now = [cols, rows, w, h, el.textContent].join(' ');
    if (!fresh && now === shape) return;
    shape = now;
    const before = letters;
    letters = new Letters(cut(trace(el, new DOMRect(left, top), dense), cols, rows, w, h), cols, source.length, cols + rows);
    if (still.matches) letters.fill();
    else {
      letters.add(tints.length, speed);
      // Nobody types while it's paused. And when only the window changed size, nobody wants to see it all typed again.
      if (held || (before && !fresh && before.holes < before.on.length * 0.02)) letters.fill();
    }
    box = { x: left - at.left, y: top - at.top, w: (cols * w) / dense, h: (rows * h) / dense };
    Object.assign(canvas.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px` });
    sheet.lay(letters, { w, h, text: source, fill: behind(h / (size * dense)) });
    sheet.draw();
    me.busy = !still.matches;
    wake();
  };

  const me = {
    seen: false,
    busy: false,
    fps,
    el,
    /** @param {number} dt */
    tick(dt) {
      if (!letters) return;
      me.busy = letters.step(dt);
      sheet.draw();
    },
    finish() {
      letters?.fill();
      sheet.draw();
    },
    /** New words, new text or new colours. Writes them from nothing. @param {{ text?: string, tints?: string[], ink?: string | null }} [o] */
    again(o = {}) {
      if (o.text !== undefined) source = letterText(o.text);
      if (o.tints) tints = o.tints;
      if (o.ink !== undefined) ink = o.ink;
      sheet.dip(ink, tints);
      lay(true);
    },
    /** What they write from now on. @param {string} next */
    say(next) {
      const to = letterText(next);
      if (to === source) return;
      if (!letters) return void (source = to);
      // Characters already there keep their place in a text that's as long.
      source = to.length >= source.length ? to : to.repeat(Math.ceil(source.length / to.length));
      letters.length = to.length;
      sheet.text = source;
    },
    /** Stop typing. What's hot still cools. */
    rest() {
      letters?.rest();
      wake();
    },
    /** Rub out what's under the pointer, all the way from where it was. @param {number} x @param {number} y  in the window @param {number} r @param {{ x: number, y: number } | null} [from] */
    rub(x, y, r, from) {
      if (!letters || still.matches) return 0;
      const at = canvas.getBoundingClientRect();
      const [w, h] = [box.w / letters.cols, box.h / letters.rows];
      const steps = from ? Math.min(60, Math.ceil(Math.hypot(x - from.x, y - from.y) / (r * 0.45))) || 1 : 1;
      let n = 0;
      for (let i = 1; i <= steps; i++) {
        const px = from ? from.x + ((x - from.x) * i) / steps : x;
        const py = from ? from.y + ((y - from.y) * i) / steps : y;
        n += letters.rub((px - at.left) / w, (py - at.top) / h, r / w, r / h);
      }
      if (n) me.busy = true;
      wake();
      return n;
    },
    destroy() {
      gone = true;
      all.delete(me);
      seen.disconnect();
      size.disconnect();
      still.removeEventListener?.('change', calm);
      canvas.remove();
      el.classList.remove('is-written');
    },
  };
  const calm = () => lay(true);
  const seen = new IntersectionObserver(([e]) => {
    me.seen = e.isIntersecting;
    wake();
  });
  const size = new ResizeObserver(() => lay(false));
  el.classList.add('is-written');
  el.append(canvas);
  all.add(me);
  still.addEventListener?.('change', calm);
  document.fonts.load(`800 100px ${getComputedStyle(el).fontFamily}`, el.textContent || 'a').catch(() => {}).finally(() => {
    if (gone) return;
    lay(true);
    size.observe(el);
    seen.observe(el);
  });
  return me;
}

/** Where a name may break: after a hyphen, dot, underscore or space, and before a capital. */
const PARTS = /(?<=[-_. ])(?=[^-_. ])|(?<=[a-z0-9])(?=[A-Z])/;

/**
 * A name on a number of lines, as even as it goes.
 * @param {string[]} parts @param {number} count @param {(line: string) => number} measure @returns {string[]}
 */
function even(parts, count, measure) {
  if (count === 1) return [parts.join('')];
  let best = /** @type {string[]} */ ([]);
  let least = Infinity;
  for (let i = 1; i <= parts.length - count + 1; i++) {
    const lines = [parts.slice(0, i).join('').trimEnd(), ...even(parts.slice(i), count - 1, measure)];
    const wide = Math.max(...lines.map(measure));
    if (wide < least) [least, best] = [wide, lines];
  }
  return best;
}

/** Room above and below the lines, next to the size of the letters. */
const AIR = 0.2;

/**
 * The biggest a name can be in a box, on up to three lines.
 * @param {string} name @param {number} w @param {number} h
 * @param {(line: string) => number} measure  how wide a line is at size 1
 * @param {number} [lead]  line height
 */
export function fit(name, w, h, measure, lead = 0.9) {
  const parts = name.split(PARTS);
  let best = { size: 0, lines: [name] };
  for (let count = 1; count <= Math.min(3, parts.length); count++) {
    const lines = even(parts, count, measure);
    const size = Math.min(h / (count * lead + AIR), w / Math.max(...lines.map(measure)));
    // Another line has to earn it.
    if (size > best.size * 1.15) best = { size, lines };
  }
  return best;
}

/**
 * How tall a box has to be for a name to be read in it: letters of a good size
 * if they fit the width, on as few lines as that takes.
 * @param {string} name @param {number} w @param {(line: string) => number} measure @param {{ good: number, least: number, lead?: number }} o
 */
export function tall(name, w, measure, { good, least, lead = 0.9 }) {
  const parts = name.split(PARTS);
  let best = { size: 0, count: 1 };
  for (let count = 1; count <= Math.min(3, parts.length); count++) {
    const size = Math.min(good, w / Math.max(...even(parts, count, measure).map(measure)));
    if (size > best.size) best = { size, count };
    if (size >= least) break;
  }
  return best.size * (best.count * lead + AIR);
}
