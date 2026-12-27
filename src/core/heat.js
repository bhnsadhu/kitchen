// @ts-check
// When your agents cook: every half hour of the last day, week or month, how
// much of it was spent working. From that comes one sentence about them.

/** Silence longer than this isn't counted. The computer slept, or the chat was left hanging. */
export const QUIET_MS = 10 * 60_000;
/** Half hours in a day, from midnight. */
export const SLOTS = 48;

/**
 * One chat: when it was working, and when you wrote in it.
 * @typedef {{ tool: string, spans: number[][], prompts: number[] }} Work
 */
/** A day by the computer's own clock. @typedef {{ from: number, to: number }} Day */
/** @typedef {'morning' | 'afternoon' | 'evening' | 'night' | 'always'} When */
/**
 * @typedef {object} Heat
 * @property {number} days
 * @property {Record<string, number[]>} minutes  per agent, minutes cooked in each half hour of the day, all days added up. Two chats at once count twice.
 * @property {Record<string, number[][]>} grid  the same minutes day by day, oldest day first
 * @property {number} total  all of it, in ms
 * @property {number} most   most chats cooking at the same moment
 * @property {number} alone  longest stretch something cooked without you typing, in ms
 * @property {number} chats  how many chats cooked at all
 * @property {number} peak   the busiest half hour of the day, 0 to 47. -1 when nothing cooked.
 * @property {When | null} when
 */

/** Follows one chat's log and keeps the stretches it was working. */
export class Stopwatch {
  constructor() {
    /** @type {number[][]} */
    this.spans = [];
    this.running = false;
  }
  /** @param {number} at */
  start(at) {
    if (this.running) return this.beat(at);
    this.running = true;
    this.spans.push([at, at]);
  }
  /** A sign of life. Means nothing unless it's working. @param {number} at */
  beat(at) {
    const last = this.spans[this.spans.length - 1];
    if (!this.running || at < last[1]) return;
    if (at - last[1] > QUIET_MS) this.spans.push([at, at]);
    else last[1] = at;
  }
  /** Finished, or waiting for you. @param {number} at */
  stop(at) {
    this.beat(at);
    this.running = false;
  }
}

/** Overlapping stretches as one. @param {number[][]} spans */
export function union(spans) {
  /** @type {number[][]} */
  const out = [];
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/**
 * A forked chat starts with a copy of the first one's log. Nobody writes twice
 * in the same millisecond, so stretches with one start are one stretch.
 * @param {Work[]} works
 */
function withoutCopies(works) {
  /** @type {Map<string, number[]>} */
  const longest = new Map();
  for (const w of works)
    for (const s of w.spans) {
      const key = `${w.tool} ${s[0]}`;
      if (s[1] > (longest.get(key)?.[1] ?? -1)) longest.set(key, s);
    }
  const keep = new Set(longest.values());
  return works.map((w) => ({ ...w, spans: w.spans.filter((s) => keep.has(s)) }));
}

/** The last few days, today included, oldest first. @param {number} now @param {number} count @returns {Day[]} */
export function lastDays(now, count) {
  const d = new Date(now);
  const midnight = (/** @type {number} */ back) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
  return Array.from({ length: count }, (_, i) => ({ from: midnight(count - 1 - i), to: midnight(count - 2 - i) }));
}

/** @param {Work[]} works @param {Day[]} days  in a row, oldest first @returns {Heat} */
export function heat(works, days) {
  const from = days[0].from;
  const to = days[days.length - 1].to;
  /** @type {Record<string, number[][]>} */
  const grid = {};
  /** @type {number[][]} */
  const edges = [];
  /** @type {number[][]} */
  const all = [];
  let total = 0;
  let chats = 0;
  for (const w of withoutCopies(works)) {
    const spans = w.spans.map(([a, b]) => [Math.max(a, from), Math.min(b, to)]).filter(([a, b]) => b > a);
    if (!spans.length) continue;
    chats++;
    const rows = (grid[w.tool] ??= days.map(() => new Array(SLOTS).fill(0)));
    for (const [a, b] of spans) {
      total += b - a;
      edges.push([a, 1], [b, -1]);
      all.push([a, b]);
      for (const [d, day] of days.entries()) {
        if (day.to <= a || day.from >= b) continue;
        const row = rows[d];
        // On the day the clocks change, a slot is a little longer or shorter.
        const step = (day.to - day.from) / SLOTS;
        for (let i = Math.max(0, Math.floor((a - day.from) / step)); i < SLOTS && day.from + i * step < b; i++) row[i] += Math.max(0, Math.min(b, day.from + (i + 1) * step) - Math.max(a, day.from + i * step)) / 60_000;
      }
    }
  }
  let now = 0;
  let most = 0;
  // One that ends as another starts isn't two at once.
  for (const [, d] of edges.sort((x, y) => x[0] - y[0] || x[1] - y[1])) most = Math.max(most, (now += d));
  const prompts = works.flatMap((w) => w.prompts).sort((a, b) => a - b);
  let alone = 0;
  for (const [a, b] of union(all)) {
    let since = a;
    for (const p of prompts) {
      if (p <= since) continue;
      if (p >= b) break;
      alone = Math.max(alone, p - since);
      since = p;
    }
    alone = Math.max(alone, b - since);
  }
  const round = (/** @type {number} */ m) => Math.round(m * 10) / 10;
  const minutes = Object.fromEntries(Object.entries(grid).map(([tool, rows]) => [tool, Array.from({ length: SLOTS }, (_, i) => round(rows.reduce((sum, row) => sum + row[i], 0)))]));
  for (const row of Object.values(grid).flat()) row.forEach((m, i) => (row[i] = round(m)));
  const sum = together(minutes);
  return { days: days.length, minutes, grid, total, most, alone, chats, peak: total ? sum.indexOf(Math.max(...sum)) : -1, when: whenOf(sum) };
}

/** All agents added up. @param {Record<string, number[]>} minutes */
export function together(minutes) {
  const sum = new Array(SLOTS).fill(0);
  for (const row of Object.values(minutes)) row.forEach((m, i) => (sum[i] += m));
  return sum;
}

/** Each part of the day, by the half hour it starts, and how the sentence about it goes: "My agents cook at night." */
export const WHEN = /** @type {Record<When, { name: string, says: [string, string], from: number, to: number }>} */ ({
  morning: { name: 'Morning', says: ['cook in the', 'morning'], from: 10, to: 24 },
  afternoon: { name: 'Afternoon', says: ['cook in the', 'afternoon'], from: 24, to: 34 },
  evening: { name: 'Evening', says: ['cook in the', 'evening'], from: 34, to: 44 },
  night: { name: 'Night', says: ['cook', 'at night'], from: 44, to: 10 },
  always: { name: 'Nonstop', says: ['never stop', 'cooking'], from: 0, to: 48 },
});

/**
 * The part of the day that cooks the most. When every part does its share,
 * they never stop.
 * @param {number[]} sum  minutes per half hour @returns {When | null}
 */
export function whenOf(sum) {
  const total = sum.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const parts = /** @type {[When, number][]} */ (
    /** @type {When[]} */ (['morning', 'afternoon', 'evening', 'night']).map((name) => {
      const { from, to } = WHEN[name];
      return [name, sum.reduce((a, m, i) => a + ((from < to ? i >= from && i < to : i >= from || i < to) ? m : 0), 0)];
    })
  );
  if (parts.every(([, m]) => m >= total * 0.15)) return 'always';
  return parts.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
}

/** "Your agents cook at night." @param {When} when @param {'Your' | 'My'} whose */
export const sentence = (when, whose) => `${whose} agents ${WHEN[when].says.join(' ')}.`;

/** The agents whose chats can be read. */
export const COOKS = ['claude-code', 'codex'];

/**
 * One block for every half hour of every day. light: 0 for nothing, else 0.3
 * to 1, the busiest one sets the scale. share: Claude Code's part of it.
 * @param {Heat} heat @returns {{ light: number, share: number }[][]}
 */
export function blocks(heat) {
  const [claude, codex] = COOKS.map((tool) => heat.grid[tool] ?? []);
  const both = Array.from({ length: heat.days }, (_, d) => Array.from({ length: SLOTS }, (_, i) => [claude[d]?.[i] ?? 0, codex[d]?.[i] ?? 0]));
  const busiest = Math.max(1, ...both.flat().map(([a, b]) => a + b));
  return both.map((row) => row.map(([a, b]) => ({ light: a + b >= 0.5 ? 0.3 + 0.7 * ((a + b) / busiest) ** 0.5 : 0, share: a + b ? a / (a + b) : 0 })));
}

/** "31h 12m". Past a hundred hours nobody counts the minutes. @param {number} ms */
export function spell(ms) {
  const m = Math.floor(ms / 60_000);
  const h = Math.floor(m / 60);
  return h ? `${h}h${m % 60 && h < 100 ? ` ${m % 60}m` : ''}` : `${m}m`;
}

/** The time a half hour starts, the way the reader's country writes it: "1 AM", "13:30". @param {number} slot @param {string} [locale] */
export function clock(slot, locale) {
  const at = new Date(2026, 0, 1, Math.floor(slot / 2), slot % 2 ? 30 : 0);
  const twelve = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hour12;
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', ...(slot % 2 || !twelve ? { minute: '2-digit' } : {}) }).format(at);
}

/** Names for the four quarters of the day. @param {number} slot @param {string} [locale] */
export const quarter = (slot, locale) => (slot === SLOTS / 2 && /m/i.test(clock(slot, locale)) ? 'Noon' : clock(slot, locale));

/** @param {number} days */
export const span = (days) => (days === 1 ? 'today' : `in ${days} days`);

/** What's worth telling about it, the total first. @param {Heat} heat @param {'you' | 'me'} who @param {string} [locale] */
export const facts = (heat, who, locale) => [
  { value: spell(heat.total), label: `cooked ${span(heat.days)}` },
  { value: clock(heat.peak, locale), label: 'the busiest half hour' },
  heat.most > 1 ? { value: String(heat.most), label: 'cooking at the same time' } : { value: spell(heat.alone), label: `without ${who} typing` },
];
