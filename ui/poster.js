// @ts-check
// When your agents cook, as a poster: one sentence that they keep writing, and
// under it a block for every half hour of every day. The app and the website
// show it live, and it's also the picture and the clip people share. Both are
// made here in the browser: nothing is uploaded, and there are no project names
// on them.
import { blocks, COOKS, facts, quarter, SLOTS, spell, WHEN } from '/core/heat.js';
import { agent } from '/core/words.js';
import { behind, cut, Letters, letterText, Sheet } from './letters.js';

/** @typedef {import('../src/core/heat.js').Heat} Heat */
/** One half hour of one day. @typedef {{ day: number, slot: number }} Spot */
/** @typedef {Awaited<ReturnType<typeof createPoster>>} Poster */

/** The page, and the things on it. All sizes are in its own units. */
export const PAGE = { w: 1080, h: 1350, edge: 64 };
const HEAD = { top: 58, size: 176, lead: 0.86, tight: -0.032, weight: 660, cell: 0.046 };
const GRID = { left: 150, top: 588, right: PAGE.w - PAGE.edge, bottom: 1068, gap: 3 };
const SOFT = '#a1a1a6';
const EMPTY = '#17171a';
const COMMAND = 'npx github:bhnsadhu/kitchen';
/** Cursors for each agent. */
const EACH = 3;
/** Half a blink, in seconds. */
const BLINK = 0.56;
/** The simulation always takes steps this long, so a clip comes out the same on a slow computer. */
const STEP = 1 / 60;

/**
 * The clip, in seconds. It opens on the finished poster, so that's its
 * thumbnail and it loops without a jump. Then: select all, delete, and the
 * agents type it again.
 */
export const FILM = { select: 0.6, delete: 0.86, write: 1.12, grid: 1.7, told: 5, end: 7 };

const tintOf = (/** @type {string} */ tool) => agent(tool).color;

/** Kitchen's own code is what the sentence is written with. @type {Promise<string> | null} */
let source = null;
const code = () => (source ??= fetch('/core/heat.js').then((r) => (r.ok ? r.text() : ''), () => ''));

/**
 * @param {Heat} heat
 * @param {{ now?: number, scale?: number, seed?: number }} [o]  scale: real pixels per unit
 */
export async function createPoster(heat, { now = Date.now(), scale = 1, seed = 7 } = {}) {
  if (!heat.when) throw new Error('Nothing cooked, so there is nothing to draw.');
  const text = letterText(await code());
  await Promise.all([`${HEAD.weight} 80px "Mona Sans"`, '700 56px "Mona Sans"', '400 24px "Mona Sans"'].map((f) => document.fonts.load(f)));
  const page = () => Object.assign(document.createElement('canvas'), { width: Math.round(PAGE.w * scale), height: Math.round(PAGE.h * scale) });
  const canvas = page();
  const front = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  /** Everything but the sentence and what blinks. It only changes in the clip. */
  const back = page();
  const c = /** @type {CanvasRenderingContext2D} */ (back.getContext('2d'));
  c.scale(scale, scale);

  const cooks = COOKS.filter((tool) => heat.minutes[tool]?.some((m) => m > 0));
  const tints = Array.from({ length: cooks.length * EACH }, (_, i) => tintOf(cooks[i % cooks.length]));
  const told = facts(heat, 'me');
  const wall = blocks(heat);
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  /** Today ends here. The rest of the row isn't written yet. */
  const here = Math.min(SLOTS - 1, Math.max(0, Math.floor((now - midnight.getTime()) / 1_800_000)));
  const cellW = (GRID.right - GRID.left + GRID.gap) / SLOTS;
  const cellH = (GRID.bottom - GRID.top + GRID.gap) / heat.days;

  // ── the sentence ──
  const says = ['My agents', ...WHEN[heat.when].says];
  says[says.length - 1] += '.';
  const face = (/** @type {number} */ size) => `${HEAD.weight} ${size}px "Mona Sans"`;
  c.font = face(100);
  /** How wide a part of a line is at size 1. @param {string} line */
  const long = (line) => c.measureText(line).width / 100 + line.length * HEAD.tight;
  const longs = says.map(long);
  const size = Math.min(HEAD.size, (PAGE.w - PAGE.edge * 2) / Math.max(...longs));
  const w = Math.max(3, Math.round(size * HEAD.cell * 0.6 * scale));
  const h = Math.max(5, Math.round(size * HEAD.cell * 1.02 * scale));
  const tallest = HEAD.size * HEAD.lead * says.length;
  const cols = Math.ceil((PAGE.w * scale) / w);
  const rows = Math.ceil(((HEAD.top + tallest + HEAD.size * 0.2) * scale) / h);
  const marks = says.flatMap((line, i) => {
    // Shorter letters stay on the bottom line of taller ones.
    const base = (HEAD.top + tallest - (says.length - 1 - i) * size * HEAD.lead - HEAD.size * 0.13) * scale;
    return [...line].map((char, k) => ({ char, x: (PAGE.edge - size * 0.06 + long(line.slice(0, k)) * size) * scale, y: base, font: face(size * scale) }));
  });
  const cover = cut(marks, cols, rows, w, h);
  const sheet = new Sheet(document.createElement('canvas'));
  sheet.dip('#ffffff', tints);
  const speed = 46;
  let letters = new Letters(cover, cols, text.length, seed);
  let owed = 0;
  /** @param {boolean} written */
  const begin = (written) => {
    letters = new Letters(cover, cols, text.length, seed);
    if (written) letters.fill();
    letters.add(tints.length, speed);
    owed = 0;
    sheet.lay(letters, { w, h, text, fill: behind(h / (size * scale)) });
    // It's never shown without a trace of who writes it.
    if (written) for (let t = 0; t < 2.4; t += STEP) letters.step(STEP);
  };
  /** @param {number} dt  seconds */
  const step = (dt) => {
    owed += dt;
    for (; owed >= STEP; owed -= STEP) letters.step(STEP);
  };

  // ── drawing ──
  /** @param {string} words @param {number} x @param {number} y @param {{ size: number, weight?: number, color?: string, align?: CanvasTextAlign, tight?: number, face?: string }} o */
  const write = (words, x, y, { size: s, weight = 400, color = SOFT, align = 'left', tight = -0.01, face: f = '"Mona Sans"' }) => {
    c.font = `${weight} ${s}px ${f}`;
    c.letterSpacing = `${s * tight}px`;
    c.textAlign = align;
    c.fillStyle = color;
    c.fillText(words, x, y);
    return c.measureText(words).width;
  };
  /** Whole pixels, so blocks have sharp edges. @param {number} x @param {number} y @param {number} right @param {number} bottom @param {CanvasRenderingContext2D} [on] */
  const box = (x, y, right, bottom, on = c) => {
    const at = [x, y, right, bottom].map((v) => Math.round(v * scale) / scale);
    on.fillRect(at[0], at[1], at[2] - at[0], at[3] - at[1]);
  };
  /** @param {number} day @param {number} slot */
  const spot = (day, slot) => {
    const x = GRID.left + slot * cellW;
    const y = GRID.top + day * cellH;
    return /** @type {const} */ ([x, y, x + cellW - GRID.gap, y + cellH - GRID.gap]);
  };
  const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const weekdays = new Intl.DateTimeFormat(undefined, { weekday: 'short' });
  /** @param {number} day  the last one is today */
  const dateOf = (day) => new Date(midnight.getFullYear(), midnight.getMonth(), midnight.getDate() - (heat.days - 1 - day));
  /** @param {number} day */
  const dayWord = (day) => {
    const back = heat.days - 1 - day;
    if (!back) return 'Today';
    if (heat.days <= 7) return weekdays.format(dateOf(day));
    return back % 7 ? '' : dates.format(dateOf(day));
  };

  /** How far row `day` is written, 0 to 48, when `share` of the wall is. Agents take turns, so there are as many rows on the go as agents. @param {number} day @param {number} share */
  const reach = (day, share) => {
    const lanes = Math.min(cooks.length, heat.days);
    const turns = Math.ceil(heat.days / lanes);
    return Math.max(0, Math.min(SLOTS, (share * turns - Math.floor(day / lanes)) * SLOTS));
  };

  /** @param {number} share  how much of the wall is written @param {boolean[]} shown  which facts are */
  const under = (share, shown) => {
    c.fillStyle = '#000';
    c.fillRect(0, 0, PAGE.w, PAGE.h);
    c.textBaseline = 'alphabetic';

    // Who's who
    let x = GRID.left;
    for (const tool of cooks) {
      c.fillStyle = tintOf(tool);
      box(x, GRID.top - 41, x + 12, GRID.top - 19);
      x += 22 + write(agent(tool).name, x + 22, GRID.top - 22, { size: 24, color: '#fff' }) + 30;
    }

    // The wall
    const [claude, codex] = COOKS.map(tintOf);
    for (let day = 0; day < heat.days; day++) {
      const today = day === heat.days - 1;
      const upTo = reach(day, share);
      const word = dayWord(day);
      if (word && upTo > 0) write(word, PAGE.edge, GRID.top + day * cellH + Math.min(cellH - GRID.gap, 24) / 2 + 7, { size: 20, color: today ? '#fff' : SOFT });
      for (let slot = 0; slot < SLOTS; slot++) {
        if (slot >= upTo || (today && slot > here)) break;
        const { light, share: part } = wall[day][slot];
        const [left, top, right, bottom] = spot(day, slot);
        if (!light) {
          c.fillStyle = EMPTY;
          box(left, top, right, bottom);
          continue;
        }
        c.globalAlpha = light;
        const split = left + (right - left) * part;
        c.fillStyle = claude;
        if (part > 0) box(left, top, split, bottom);
        c.fillStyle = codex;
        if (part < 1) box(split, top, right, bottom);
        c.globalAlpha = 1;
      }
      // Whoever writes this row
      if (upTo > 0 && upTo < SLOTS && !(today && upTo > here)) {
        c.fillStyle = tintOf(cooks[day % cooks.length]);
        box(...spot(day, Math.floor(upTo)));
      }
    }
    if (share > 0) for (let i = 0; i < 4; i++) write(quarter((i * SLOTS) / 4), GRID.left + ((i * SLOTS) / 4) * cellW, GRID.bottom + 33, { size: 20 });

    // What's worth telling
    const third = (PAGE.w - PAGE.edge * 2) / 3;
    const done = share >= 1 ? 1 : wallShare(share);
    told.forEach(({ value, label }, i) => {
      if (!shown[i]) return;
      write(i === 0 && done < 1 ? spell(heat.total * done) : value, PAGE.edge + i * third, 1186, { size: 54, weight: 700, color: '#fff', tight: -0.035 });
      write(label, PAGE.edge + i * third, 1220, { size: 23 });
    });

    // The mark, and how to get it
    c.save();
    c.translate(PAGE.edge - 3, 1262);
    c.scale(1.5, 1.5);
    c.fillStyle = c.strokeStyle = '#fff';
    c.fill(new Path2D('M3 2h5.6v20H3z'));
    c.lineWidth = 5.4;
    c.stroke(new Path2D('m21 3.2-9 8.8 9 8.8'));
    c.restore();
    write('Kitchen', PAGE.edge + 43, 1292, { size: 36, weight: 600, color: '#fff', tight: -0.025 });
    write(COMMAND, PAGE.w - PAGE.edge, 1290, { size: 23, align: 'right', tight: 0, face: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' });
  };

  let kept = '';
  /**
   * @param {object} o
   * @param {number} [o.share]    how much of the wall is written
   * @param {boolean[]} [o.shown] which facts are
   * @param {boolean} [o.lit]     whether the cursor that waits at the end of today can be seen
   * @param {Spot | null} [o.at]  a half hour to point out
   */
  const paint = ({ share = 1, shown = [true, true, true], lit = true, at = null } = {}) => {
    const key = `${share} ${shown}`;
    if (key !== kept) under(share, shown);
    kept = key;
    sheet.draw();
    front.setTransform(1, 0, 0, 1, 0, 0);
    front.drawImage(back, 0, 0);
    front.drawImage(sheet.canvas, 0, 0);
    front.setTransform(scale, 0, 0, scale, 0, 0);
    front.fillStyle = '#fff';
    if (lit && share >= 1) box(...spot(heat.days - 1, here), front);
    if (!at) return;
    const [left, top, right, bottom] = spot(at.day, at.slot);
    box(left - 3, top - 3, right + 3, bottom + 3, front);
  };

  /** How much of all the work is in the part that's written. @param {number} share */
  function wallShare(share) {
    let part = 0;
    let whole = 0;
    wall.forEach((row, day) => {
      const upTo = reach(day, share);
      COOKS.forEach((tool) => heat.grid[tool]?.[day]?.forEach((m, slot) => {
        whole += m;
        part += m * Math.min(1, Math.max(0, upTo - slot));
      }));
    });
    return whole ? part / whole : 0;
  }

  begin(true);
  let stage = '';
  let filmed = 0;
  return {
    canvas,
    heat,
    sentence: says.join(' '),
    /** The finished poster, alive. @param {number} dt  seconds since the last time @param {number} t  seconds, for the blink @param {Spot | null} [at] */
    live(dt, t, at = null) {
      step(dt);
      paint({ lit: t % (BLINK * 2) < BLINK, at });
    },
    /** One moment of the clip. Only goes forward. @param {number} t  seconds */
    film(t) {
      const is = t < FILM.select ? 'done' : t < FILM.delete ? 'selected' : t < FILM.write ? 'gone' : 'writing';
      if (is !== stage) {
        if (is === 'done' || is === 'writing') begin(is === 'done');
        filmed = is === 'writing' ? FILM.write : 0;
      }
      stage = is;
      if (is === 'done' || is === 'writing') {
        step(t - filmed);
        filmed = t;
      }
      if (is === 'done') return paint();
      if (is === 'selected') {
        paint();
        // The way any editor shows what's selected
        front.globalCompositeOperation = 'difference';
        front.fillStyle = '#fff';
        longs.forEach((wide, i) => box(PAGE.edge - 12, HEAD.top + tallest - (says.length - i) * size * HEAD.lead + 10, PAGE.edge + wide * size + 14, HEAD.top + tallest - (says.length - 1 - i) * size * HEAD.lead + 10, front));
        box(PAGE.edge - 12, GRID.top - 52, GRID.right + 12, 1236, front);
        front.globalCompositeOperation = 'source-over';
        return;
      }
      if (is === 'gone') {
        // All of it. Only the mark stays, and one cursor that waits.
        paint({ share: 0, shown: [], lit: false });
        front.fillStyle = '#000';
        front.fillRect(0, 0, PAGE.w, 1240);
        front.fillStyle = '#fff';
        const top = HEAD.top + tallest - says.length * size * HEAD.lead;
        return box(PAGE.edge, top + size * 0.02, PAGE.edge + size * 0.42, top + size * 0.76, front);
      }
      const share = Math.min(1, Math.max(0, (t - FILM.grid) / (FILM.told - FILM.grid)));
      paint({ share, shown: [t >= FILM.grid, t >= FILM.told + 0.1, t >= FILM.told + 0.3] });
    },
    /** The half hour at a place on the canvas, or null. x, y: 0 to 1. @param {number} x @param {number} y @returns {Spot | null} */
    find(x, y) {
      const slot = Math.floor((x * PAGE.w - GRID.left + GRID.gap / 2) / cellW);
      const day = Math.floor((y * PAGE.h - GRID.top + GRID.gap / 2) / cellH);
      return this.has({ day, slot }) ? { day, slot } : null;
    },
    /** Whether that half hour has happened. @param {Spot} s */
    has: ({ day, slot }) => day >= 0 && day < heat.days && slot >= 0 && slot < SLOTS && !(day === heat.days - 1 && slot > here),
    /** The last half hour there is. @returns {Spot} */
    last: () => ({ day: heat.days - 1, slot: here }),
    dateOf,
  };
}

/** @param {Heat} heat @param {number} [now] @returns {Promise<Blob>} */
export async function picture(heat, now) {
  const poster = await createPoster(heat, { now });
  poster.film(0);
  return new Promise((done, fail) => poster.canvas.toBlob((b) => (b ? done(b) : fail(new Error('The picture could not be made.'))), 'image/png'));
}

/** The kinds of video a browser may be able to write, best first. MP4 plays everywhere. */
const KINDS = ['video/mp4;codecs=avc1.640033', 'video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
export const canRecord = () => typeof MediaRecorder === 'function' && 'captureStream' in HTMLCanvasElement.prototype && KINDS.some((k) => MediaRecorder.isTypeSupported(k));

/** @param {Heat} heat @param {(left: number) => void} progress  whole seconds left @param {number} [now] @returns {Promise<Blob>} */
export async function clip(heat, progress, now) {
  const poster = await createPoster(heat, { now });
  const mimeType = KINDS.find((k) => MediaRecorder.isTypeSupported(k));
  poster.film(0);
  // Chat apps take files up to 10 MB, so it stays under that.
  const recorder = new MediaRecorder(poster.canvas.captureStream(60), { mimeType, videoBitsPerSecond: 9_500_000 });
  /** @type {Blob[]} */
  const parts = [];
  recorder.ondataavailable = (x) => void parts.push(x.data);
  try {
    await new Promise((done, fail) => {
      recorder.onstop = done;
      recorder.onerror = () => fail(new Error('The clip could not be recorded.'));
      recorder.start();
      const start = performance.now();
      const next = () => {
        const t = (performance.now() - start) / 1000;
        if (document.hidden) return fail(new Error(`Recording stopped because you left this tab. Try again and stay here for ${FILM.end} seconds.`));
        poster.film(Math.min(t, FILM.end));
        progress(Math.max(0, Math.ceil(FILM.end - t)));
        if (t < FILM.end + 0.1) requestAnimationFrame(next);
        else recorder.stop();
      };
      requestAnimationFrame(next);
    });
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
  }
  return new Blob(parts, { type: mimeType?.split(';')[0] });
}

/** What it's called in your downloads. @param {Heat} heat @param {string} kind */
export const fileName = (heat, kind) => `my-agents-cook-${{ always: 'nonstop', night: 'at-night', morning: 'in-the-morning', afternoon: 'in-the-afternoon', evening: 'in-the-evening' }[heat.when ?? 'always']}.${kind}`;
