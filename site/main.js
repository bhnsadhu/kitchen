// @ts-check
// The website: one stove, one camera. Each chapter of the page has a "spot"
// that says where on screen its burner belongs, and scrolling flies between
// them. The flames, the states and the hand-off are Kitchen's own code.
import { createStove, distanceFor, FIRES, Flame, FOV, Ring } from '/stove.js';
import { reasonWord } from '/kit.js';
import { classify, countStates } from '/core/board.js';
import { flamesOf, quarter, SHIFTS, shiftOf, SLOTS, span, spell, together } from '/core/heat.js';
import { DEFAULT_RELAY, runRelay } from '/core/relay.js';
import { createMockAdapter } from '/core/mock-adapter.js';

/** @typedef {import('../ui/stove.js').Burner} Burner */
/** @typedef {import('../ui/stove.js').Fire} Fire */

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const root = document.documentElement;
const still = matchMedia('(prefers-reduced-motion: reduce)');
const tall = matchMedia('(max-width: 899px) and (max-aspect-ratio: 5/4)');

// ── copy buttons ──────────────────────────────────────────────────────────────

for (const b of document.querySelectorAll('[data-copy]')) {
  const button = /** @type {HTMLButtonElement} */ (b);
  button.addEventListener('click', async () => {
    const text = button.dataset.copy ?? '';
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copied';
    } catch {
      // No clipboard access: select the command so one key press copies it.
      const code = button.parentElement?.querySelector('code');
      if (code) getSelection()?.selectAllChildren(code);
      button.textContent = 'Selected';
    }
    setTimeout(() => (button.textContent = 'Copy'), 1600);
  });
}

// ── an example stove ──────────────────────────────────────────────────────────

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const now = Date.now();
/** Facts about made-up chats, in the shape the real readers produce. @param {any} o */
const chat = (o) => ({ sessionId: o.name, title: '', startDir: '', dir: '', app: 'vscode', startedAt: now, turnStartedAt: now, running: false, waitingOn: null, limit: null, interrupted: false, unfinished: false, lastText: '', lastPrompt: '', doing: '', ...o, updatedAt: now - o.ago });
const CHATS = [
  chat({ name: 'api', tool: 'codex', ago: 0, turnStartedAt: now - 4 * MIN, running: true, doing: 'Running the tests' }),
  chat({ name: 'storefront', tool: 'claude-code', ago: 0, turnStartedAt: now - 38 * MIN, running: true, doing: 'Editing checkout.ts' }),
  chat({ name: 'mobile-app', tool: 'codex', ago: 0, turnStartedAt: now - 17 * MIN, running: true, doing: 'Writing the login screen' }),
  chat({ name: 'billing', tool: 'claude-code', ago: 2 * MIN, running: true, waitingOn: 'question' }),
  chat({ name: 'landing-page', tool: 'claude-code', ago: 2 * HOUR, limit: 'You’ve hit your limit' }),
  chat({ name: 'search', tool: 'codex', ago: DAY, interrupted: true }),
  chat({ name: 'docs', tool: 'claude-code', ago: 3 * DAY, lastText: 'Want me to publish it?' }),
  chat({ name: 'infra', tool: 'codex', ago: 8 * DAY, unfinished: true }),
];
const TIMES = /** @type {Record<string, string>} */ ({ 'landing-page': '2 hours ago', search: '1 day ago', docs: '3 days ago', infra: '8 days ago' });
const board = CHATS.map((c) => ({ ...c, ...classify(c, now) }));

const counts = countStates(board);
$('count').replaceChildren(Object.assign(document.createElement('strong'), { textContent: `${counts['needs-you']} needs you` }), `, ${counts.cooking} cooking, ${counts['back-burner']} on the back burner`);

/** Where each burner sits: a row to cook on and a row at the back. */
const PLACES = {
  wide: { api: [-6.5, 0, 1], storefront: [-3.25, 0, 1], 'mobile-app': [0, 0, 1], billing: [3.25, 0, 1], order: [6.5, 0, 1], 'landing-page': [-4.86, -4.7, 0.74], search: [-1.62, -4.7, 0.74], docs: [1.62, -4.7, 0.74], infra: [4.86, -4.7, 0.74] },
  tall: { 'mobile-app': [-1.7, 0, 1], billing: [1.7, 0, 1], api: [-1.7, -4.5, 1], storefront: [1.7, -4.5, 1], 'landing-page': [-2.55, -8.3, 0.5], search: [-0.85, -8.3, 0.5], docs: [0.85, -8.3, 0.5], infra: [2.55, -8.3, 0.5], order: [0, 5.2, 1] },
};
/** On a phone the back burners step out into two rows, so their names have room. */
const TWO_BY_TWO = { 'landing-page': [-1.55, -9.3, 0.9], search: [1.55, -9.3, 0.9], docs: [-1.55, -5.1, 0.9], infra: [1.55, -5.1, 0.9] };

const flames = new Map(
  board.map((c) => [c.name, new Flame(c.name, c.state === 'needs-you' ? FIRES.you : FIRES[c.tool], c.state === 'back-burner' ? { heat: 0.34 } : c.state === 'needs-you' ? { heat: 1.12, calm: 0.75 } : {})]),
);
/** Part of the dial that glows on the example stove, one tick a minute. */
const minutes = new Map(board.map((c) => [c.name, c.state === 'cooking' ? (now - c.turnStartedAt) / HOUR : c.state === 'needs-you' ? c.ago / HOUR : 0]));
const spare = new Flame('order', FIRES['claude-code']);
flames.set('order', spare);
const flame = (/** @type {string} */ name) => /** @type {Flame} */ (flames.get(name));

// ── names under the burners ───────────────────────────────────────────────────

const labels = $('labels');
const tags = board.map((c) => {
  const li = document.createElement('li');
  li.className = 'label';
  li.dataset.state = c.state;
  const say = (/** @type {string} */ text, cls = '') => Object.assign(document.createElement('span'), { textContent: text, className: cls });
  const name = Object.assign(document.createElement('strong'), { textContent: c.name });
  if (c.state === 'needs-you') li.append(Object.assign(document.createElement('a'), { href: '#you' }));
  const into = li.firstElementChild ?? li;
  if (c.state === 'cooking') into.append(name, say(c.doing));
  else if (c.state === 'needs-you') into.append(name, say('Needs you'));
  else into.append(name, say(TIMES[c.name].replace(' ago', ''), 'in-all'), say(reasonWord(c.reason), 'in-back'), say(TIMES[c.name], 'in-back'));
  labels.append(li);
  return { li, name: c.name, back: c.state === 'back-burner' };
});
{
  // The burner nobody is using yet.
  const li = document.createElement('li');
  li.className = 'label';
  li.dataset.state = 'free';
  const a = Object.assign(document.createElement('a'), { href: '#order' });
  a.append(Object.assign(document.createElement('strong'), { textContent: 'Free burner' }), Object.assign(document.createElement('span'), { textContent: 'Give it a task' }));
  li.append(a);
  labels.append(li);
  tags.push({ li, name: 'order', back: false });
}

// ── answering the one that needs you ──────────────────────────────────────────

let answered = false;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let askAgain;
const chatText = $('chat-text');
const chatDo = $('chat-do');
function needYou() {
  clearTimeout(askAgain);
  answered = false;
  flame('billing').turn(FIRES.you, { heat: 1.12, calm: 0.75 });
  chatText.textContent = 'Should refunds go back to the card, or to store credit?';
  chatDo.textContent = 'Open the chat';
  chatDo.disabled = false;
  $('bar-icon').classList.remove('calm');
}
chatDo.addEventListener('click', () => {
  if (answered) return;
  answered = true;
  flame('billing').turn(FIRES['claude-code']);
  chatText.textContent = 'You answered, so it’s back to building the refund form.';
  chatDo.textContent = 'Cooking';
  chatDo.disabled = true;
  $('bar-icon').classList.add('calm');
  askAgain = setTimeout(needYou, 7000);
  wake();
});

// ── a real relay with pretend agents ──────────────────────────────────────────

const mock = createMockAdapter();
const CREW = /** @type {any[]} */ ([
  { id: 'claude', provider: 'claude-code', label: 'Claude Code', billing: 'subscription', limits: [], allowPaid: false, enabled: true, options: { delayMs: 2300 } },
  { id: 'codex', provider: 'codex', label: 'Codex', billing: 'subscription', limits: [], allowPaid: false, enabled: true, options: { delayMs: 2300 } },
]);
const rows = /** @type {HTMLElement[]} */ ([...$('steps').children]);
let cooking = false;
let cooked = false;

/** @param {string} task */
async function cook(task) {
  if (cooking) return;
  cooking = cooked = true;
  $('ask-do').disabled = true;
  /** @type {any[]} */
  const ledger = [];
  const say = (/** @type {string} */ top, /** @type {string} */ under) => {
    const [a, b] = $('order-now').children;
    a.textContent = top;
    b.textContent = under;
  };
  await runRelay({
    task,
    steps: DEFAULT_RELAY,
    connections: CREW,
    adapters: { 'claude-code': mock, codex: mock },
    ledger: { entries: () => ledger, append: (e) => void ledger.push(e) },
    memory: [],
    skills: [],
    cwd: '/pretend/project',
    onEvent: ({ type, run, step }) => {
      if (type === 'run:start') {
        for (const r of rows) {
          r.dataset.now = 'waiting';
          /** @type {HTMLElement} */ (r.lastElementChild).textContent = 'Waiting';
        }
      }
      if (!step) return;
      const i = run.steps.indexOf(step);
      const [, who, note] = /** @type {HTMLElement[]} */ ([...rows[i].children]);
      const provider = step.provider ?? '';
      if (type === 'step:start') {
        rows[i].dataset.now = 'cooking';
        who.textContent = CREW.find((c) => c.provider === provider)?.label ?? '';
        who.className = provider === 'codex' ? 'blue' : 'orange';
        note.textContent = 'Working';
        say(who.textContent, { plan: 'Planning', build: 'Building', review: 'Reviewing' }[step.role] ?? 'Working');
        if (spare.on) spare.turn(FIRES[provider]);
        else {
          spare.b.fire = FIRES[provider];
          spare.b.next = undefined;
          spare.light();
        }
      }
      if (type === 'step:end') {
        rows[i].dataset.now = 'done';
        const done = /^- Done: (.+)$/m.exec(step.handoff?.summary ?? '')?.[1] ?? 'Finished.';
        note.textContent = done[0].toUpperCase() + done.slice(1);
      }
      wake();
    },
  });
  say('Order up', 'All three done');
  spare.out();
  wake();
  cooking = false;
  $('ask-do').disabled = false;
}
$('ask').addEventListener('submit', (/** @type {SubmitEvent} */ e) => {
  e.preventDefault();
  const task = $('task').value.trim();
  if (task) cook(task);
  else $('task').focus();
});

// ── five kitchens ─────────────────────────────────────────────────────────────

/**
 * A made-up month: humps through the day, roughened so no two half hours match.
 * @param {number[][]} humps  hour, width in hours, minutes at the top for Claude Code and for Codex
 * @param {number} n
 */
function month(humps, n) {
  /** @type {Record<string, number[]>} */
  const minutes = { 'claude-code': [], codex: [] };
  for (let i = 0; i < SLOTS; i++)
    Object.values(minutes).forEach((row, k) => {
      const m = humps.reduce((sum, [hour, wide, ...top]) => {
        const off = Math.abs(i / 2 - hour);
        return sum + top[k] * Math.exp(-(Math.min(off, 24 - off) ** 2) / (2 * wide * wide));
      }, 0);
      const rough = Math.abs(Math.sin(i * 12.9898 + k * 78.233 + n * 37.7) * 43758.5453) % 1;
      row.push(m * (0.55 + rough * 0.9) < 6 ? 0 : m * (0.55 + rough * 0.9));
    });
  const sum = together(minutes);
  const id = /** @type {import('../src/core/heat.js').Shift} */ (shiftOf(sum));
  return { id, shift: SHIFTS[id], sum, heights: flamesOf(minutes) };
}
const KITCHENS = [
  [[7.5, 1.6, 120, 60], [14, 2.2, 25, 40]],
  [[12.5, 1.7, 70, 130], [17, 2, 40, 12]],
  [[19, 1.7, 140, 80], [10.5, 1.8, 26, 34]],
  [[1.5, 1.9, 120, 150], [15.5, 2, 45, 60]],
  [[3, 3.4, 110, 90], [9, 3, 120, 100], [15, 3, 105, 135], [21, 3, 130, 110]],
].map(month);
const NIGHT = 3;
/** Seconds each one stays before the next. */
const STAY = 6.4;
const ring = new Ring();
const dial = $('dial');
const [dialCount, dialName, ...dialHours] = /** @type {HTMLElement[]} */ ([...dial.children]);
dialHours.forEach((el, i) => (el.textContent = quarter((i * SLOTS) / 4)));
let shown = -1;
let picked = false;

/** @param {number} i */
function light(i) {
  shown = i;
  const { id, shift, sum, heights } = KITCHENS[i];
  dial.dataset.shift = id;
  const [agents, name, total] = dialName.children;
  agents.textContent = `Your agents ${shift.agents}`;
  name.replaceChildren(...shift.name.split(' ').flatMap((word, n) => (n ? [document.createElement('br'), word] : [word])));
  total.textContent = `${spell(sum.reduce((a, b) => a + b, 0) * 60_000)} ${span(30)}`;
  /** @type {HTMLInputElement} */ ($('kinds').querySelectorAll('input')[i]).checked = true;
  ring.show(heights);
  // Without the stove there's no fire to wait for.
  if (!stove) dial.classList.add('is-named');
}
KITCHENS.forEach(({ shift }, i) => {
  const label = document.createElement('label');
  const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'kind', value: String(i) });
  input.addEventListener('change', () => {
    picked = true;
    light(i);
    wake();
  });
  label.append(input, Object.assign(document.createElement('span'), { textContent: shift.name }));
  $('kinds').append(label);
});
/** Runs while its chapter is on screen. @param {number} dt */
function turnDial(dt) {
  if (shown < 0) light(NIGHT);
  else if (!picked && !still.matches && ring.t > STAY) light((shown + 1) % KITCHENS.length);
  ring.step(dt);
  const done = ring.hand >= 1;
  dial.classList.toggle('is-named', done);
  if (!done) dialCount.textContent = spell(KITCHENS[shown].sum.reduce((a, m, i) => a + m * Math.min(1, Math.max(0, ring.hand * SLOTS - i)), 0) * 60_000);
}

// ── the camera ────────────────────────────────────────────────────────────────

const RAD = Math.PI / 180;
/**
 * @typedef {{ x: number, z: number, unit: number, sx: number, sy: number, pitch: number, yaw: number, power: Record<string, number>, rest: number, dial?: number, heat?: number, places?: Record<string, number[]> }} Pose
 *   unit: pixels per stove unit. sx, sy: where on screen the target sits.
 *   power: brightness per burner; rest: brightness of the others; heat: brightness of the heat dial;
 *   dial: 1 shows the minutes each agent has been at it, 0 lights the whole dial;
 *   places: burners that stand somewhere else in this chapter.
 */

/** @type {{ el: HTMLElement, name: string, pin: HTMLElement | null, spot: HTMLElement | null, words: HTMLElement[], top: number, height: number, pose: Pose }[]} */
const chapters = [...document.querySelectorAll('[data-pose]')].map((el) => ({
  el: /** @type {HTMLElement} */ (el),
  name: /** @type {HTMLElement} */ (el).dataset.pose ?? '',
  pin: el.querySelector('.pin'),
  spot: el.querySelector('[data-spot]'),
  words: /** @type {HTMLElement[]} */ ([...el.querySelectorAll('.hero-say, .hero-do, .pin > .say, .chat, .order-now, .dial')]),
  top: 0,
  height: 0,
  pose: /** @type {any} */ (null),
}));
const canvas = $('stove');
/** The heat dial stands on its own, off to the side. */
const HEAT = [16, 6];
let vw = 0;
let vh = 0;
let hold = 0;
/** Where each burner stands: x, z and radius. @type {Record<string, number[]>} */
let homes = PLACES.wide;

function measure() {
  vw = canvas.clientWidth;
  vh = canvas.clientHeight;
  hold = chapters[0].pin?.offsetHeight ?? innerHeight;
  const places = tall.matches ? PLACES.tall : PLACES.wide;
  homes = /** @type {any} */ (places);
  const at = (/** @type {string} */ name) => /** @type {any} */ (places)[name];
  for (const c of chapters) {
    c.top = c.el.offsetTop;
    c.height = c.el.offsetHeight;
    const s = { w: 0, h: 0, x: vw / 2, y: vh / 2 };
    if (c.spot && c.pin) {
      const a = c.spot.getBoundingClientRect();
      const b = c.pin.getBoundingClientRect();
      s.w = a.width;
      s.h = a.height;
      s.x = a.left - b.left + a.width / 2;
      s.y = a.top - b.top + a.height / 2;
    }
    const w = !tall.matches;
    c.pose = /** @type {Record<string, () => Pose>} */ ({
      hero: () => ({ x: at('mobile-app')[0], z: 0, unit: s.w / 2, sx: s.x, sy: s.y, pitch: (w ? 57 : 82) * RAD, yaw: 0, power: { 'mobile-app': 1 }, rest: 0 }),
      all: () => ({ x: 0, z: w ? -1.9 : -3.25, unit: w ? Math.min(s.w / 16.6, s.h / 7.2) : Math.min(s.w / 6.5, s.h / 9.2), sx: s.x, sy: s.y, pitch: (w ? 37 : 50) * RAD, yaw: 0, power: { order: w ? 1 : 0 }, rest: 1, dial: 1 }),
      you: () => ({ x: at('billing')[0], z: 0, unit: s.w / 2, sx: s.x, sy: s.y, pitch: 50 * RAD, yaw: (w ? -15 : 0) * RAD, power: { billing: 1 }, rest: 0, dial: 1 }),
      back: () => ({ x: 0, z: w ? at('search')[1] : -6.7, unit: w ? Math.min(s.w / 11.4, vh * 0.15) : Math.min(s.w / 5.6, s.h / 7.4), sx: s.x, sy: s.y, pitch: 44 * RAD, ...(w ? {} : { places: TWO_BY_TWO }), yaw: 0, power: { 'landing-page': 1.15, search: 1.15, docs: 1.15, infra: 1.15 }, rest: 0, dial: 1 }),
      order: () => ({ x: at('order')[0], z: at('order')[1], unit: s.w / 2, sx: s.x, sy: s.y, pitch: 52 * RAD, yaw: (w ? 13 : 0) * RAD, power: { order: 1 }, rest: 0 }),
      dark: () => ({ x: at('order')[0], z: at('order')[1], unit: 150, sx: vw / 2, sy: vh / 2, pitch: 70 * RAD, yaw: 0, power: {}, rest: 0 }),
      // Straight down, so every hour gets the same say. Flames reach out to 1.74 times the ring.
      heat: () => ({ x: HEAT[0], z: HEAT[1], unit: s.w / 2 / 1.74, sx: s.x, sy: s.y, pitch: 90 * RAD, yaw: 0, power: {}, rest: 0, heat: 1 }),
    })[c.name]();
  }
}

const ramp = (/** @type {number} */ from, /** @type {number} */ to, /** @type {number} */ p) => {
  const x = Math.min(1, Math.max(0, (p - from) / (to - from)));
  return x * x * (3 - 2 * x);
};
const ease = (/** @type {number} */ p) => p * p * p * (p * (6 * p - 15) + 10);
/** How much of the way to the next chapter it takes for a chapter's words to go. */
const CLEAR = 0.18;
const mix = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ p) => a + (b - a) * p;

/** How far a chapter has moved up the screen: pinned ones stand still, tall ones scroll. @param {typeof chapters[number]} c @param {boolean} last */
function slid(c, last) {
  const y = Math.max(0, scrollY - c.top);
  const pinned = c.height - (c.pin?.offsetHeight ?? c.height);
  return (last ? y : Math.min(y, Math.max(0, c.height - hold))) - Math.min(y, pinned);
}

/** Which two chapters the page is between, and how far. */
function where() {
  const y = scrollY;
  for (let i = chapters.length - 1; i > 0; i--) {
    const c = chapters[i];
    if (y >= c.top) return { a: i, b: i, p: 0 };
    const from = Math.max(chapters[i - 1].top, chapters[i - 1].top + chapters[i - 1].height - hold);
    if (y > from) return { a: i - 1, b: i, p: Math.min(1, (y - from) / Math.max(1, c.top - from)) };
  }
  return { a: 0, b: 0, p: 0 };
}

// ── every frame ───────────────────────────────────────────────────────────────

/** @type {ReturnType<typeof createStove>} */
let stove = null;
try {
  stove = createStove(canvas);
} catch (e) {
  console.warn('Kitchen: the stove could not start.', e);
}

let last = performance.now();
let time = 0;
let running = false;
let slow = 0;
let scale = 2;
const draft = { x: 0, z: 0, power: 0, px: 0, py: 0 };

/** @param {number} t */
function frame(t) {
  running = false;
  const dt = Math.min(0.05, (t - last) / 1000);
  if (t - last > 26 && t - last < 120) slow++;
  else slow = Math.max(0, slow - 1);
  if (slow > 40 && scale > 1) {
    scale = Math.max(1, scale - 0.5);
    stove?.setScale(scale);
    slow = 0;
  }
  last = t;
  draw(still.matches ? 5 : dt);
  if (!still.matches && !document.hidden) wake();
}
function wake() {
  if (running || !stove) return;
  running = true;
  requestAnimationFrame(frame);
}

/** @param {number} dt */
function draw(dt) {
  if (!stove) return;
  time = still.matches ? 2 : time + dt;
  const { a, b, p } = where();
  const from = chapters[a].pose;
  const to = chapters[b].pose;
  // The questions are a plain page. The burner before them scrolls off with its own words, and
  // the heat dial after them comes up with its own, so the camera has nothing to fly between.
  const leaves = a !== b && chapters[b].name === 'dark';
  const rises = a !== b && chapters[b].name === 'heat';
  const k = leaves ? 0 : rises ? 1 : still.matches ? Math.round(p) : ease(p);

  // Light each burner the first time it comes into view.
  if (time > 0.25) flame('mobile-app').light();
  if (a > 0 || p > 0.25) board.forEach((c, i) => (a > 0 || p > 0.25 + i * 0.07) && flame(c.name).light());
  if (chapters[a].name === 'order' && a === b && !cooked && !still.matches) cook($('task').value.trim() || 'Add dark mode');

  // Words step aside while the camera moves, so no sentence sits on a flame. Ones that belong
  // above their burners wait until they've scrolled past them.
  const flies = a !== b && !leaves && !rises && !still.matches;
  chapters.forEach((c, i) => {
    if (c.name === 'dark') return;
    const late = c.name === 'all' || tall.matches ? 0.12 : 0;
    const seen = !flies ? Number(still.matches || i === a || i === b) : i === a ? 1 - ramp(0, CLEAR, p) : i === b ? ramp(0.76 + late, 0.96 + late / 4, p) : 0;
    for (const w of c.words) if (w.style.opacity !== String(seen)) w.style.opacity = String(seen);
  });

  const told = mix(from.dial ?? 0, to.dial ?? 0, k);
  const heat = mix(from.heat ?? 0, to.heat ?? 0, k);
  // The fire starts to run round once most of the dial is in view.
  if (heat && (!rises || p > 0.6)) turnDial(dt);
  let bright = heat;
  const burners = [];
  for (const f of flames.values()) {
    f.step(dt);
    const p0 = from.places?.[f.name] ?? homes[f.name];
    const p1 = to.places?.[f.name] ?? homes[f.name];
    f.b.x = mix(p0[0], p1[0], k);
    f.b.z = mix(p0[1], p1[1], k);
    f.b.r = mix(p0[2], p1[2], k);
    f.b.power = mix(from.power[f.name] ?? from.rest, to.power[f.name] ?? to.rest, k);
    f.b.clock = mix(1, minutes.get(f.name) ?? 1, told);
    bright = Math.max(bright, f.b.power);
    if (f.b.power > 0.004) burners.push(f.b);
  }
  canvas.style.visibility = bright > 0.004 ? 'visible' : 'hidden';

  const unit = Math.exp(mix(Math.log(from.unit), Math.log(to.unit), k));
  const sx = mix(from.sx, to.sx, k);
  // A burner sets off with its words, and the camera takes over once they're gone.
  const along = flies ? Math.min(p, CLEAR) * hold : 0;
  const sy = rises ? to.sy + chapters[b].top - scrollY : mix(from.sy - along - slid(chapters[a], leaves || a === chapters.length - 1), to.sy, k);
  draft.power *= Math.exp(-dt * 2.6);
  if (bright > 0.004) {
    stove.render({
      t: time,
      camera: { at: [mix(from.x, to.x, k), 0, mix(from.z, to.z, k)], dist: distanceFor(vh, unit), pitch: mix(from.pitch, to.pitch, k), yaw: mix(from.yaw, to.yaw, k), fov: FOV, shift: [(sx - vw / 2) / (vw / 2), (vh / 2 - sy) / (vh / 2)] },
      burners,
      dial: heat > 0.004 ? { x: HEAT[0], z: HEAT[1], r: 1, heights: ring.heights, fires: [FIRES['claude-code'], FIRES.codex], power: heat, calm: still.matches ? 1 : 0 } : null,
      draft: [draft.x, draft.z, 0.9, draft.power],
    });
    const g = stove.ground(draft.px, draft.py);
    if (g) [draft.x, draft.z] = g;
  }

  // Names follow their burners.
  const shown = (/** @type {string} */ name) => (chapters[a].name === name ? 1 - k : 0) + (chapters[b].name === name ? k : 0);
  const stay = (/** @type {string} */ name) => (a === b ? Number(chapters[a].name === name) : shown(name));
  const inAll = stay('all');
  const inBack = stay('back');
  const mode = inBack > inAll ? 'back' : 'all';
  if (labels.dataset.at !== mode) labels.dataset.at = mode;
  for (const { li, name, back } of tags) {
    const o = mode === 'back' ? (back ? inBack : 0) : inAll;
    const seen = Math.max(0, o * 2.4 - 1.4);
    li.style.visibility = seen > 0.01 ? 'visible' : 'hidden';
    if (seen <= 0.01) continue;
    const { x, z, r } = flame(name).b;
    const at = stove.project([x, 0, z + r * (back ? 1.28 : 1.42)]);
    li.style.opacity = String(seen);
    li.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) translate(-50%, 10px)`;
  }
}

addEventListener('pointermove', (e) => {
  // Move your hand over the stove and the flames lean away.
  draft.power = Math.min(1.1, draft.power + Math.hypot(e.movementX, e.movementY) * 0.011);
  draft.px = e.clientX;
  draft.py = e.clientY;
}, { passive: true });

if (stove) {
  root.classList.add('lit');
  measure();
  new ResizeObserver(() => {
    measure();
    if (!running) frame(performance.now());
  }).observe(document.body);
  document.fonts?.ready.then(measure);
  addEventListener('scroll', wake, { passive: true });
  // Tabbing to a control brings its whole chapter up, not just the control.
  document.addEventListener('focusin', (e) => {
    const el = /** @type {HTMLElement} */ (e.target);
    const c = chapters.find((x) => x.name !== 'dark' && x.el.contains(el));
    if (!c || !el.matches(':focus-visible')) return;
    const end = c.top + Math.max(0, c.height - hold);
    if (scrollY < c.top - 1 || scrollY > end + 1) scrollTo({ top: c.top });
  });
  document.addEventListener('visibilitychange', () => {
    last = performance.now();
    wake();
  });
  // The stove rebuilds itself when the graphics come back. If they don't, the page goes on without.
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let lost;
  canvas.addEventListener('webglcontextlost', () => (lost = setTimeout(plain, 4000)));
  canvas.addEventListener('webglcontextrestored', () => clearTimeout(lost));
  frame(performance.now());
} else plain();

/** The page without fire: every word in its place, and rings drawn by the stylesheet. */
function plain() {
  stove = null;
  root.classList.remove('lit');
  for (const c of chapters) for (const w of c.words) w.style.opacity = '';
  for (const { li } of tags) li.removeAttribute('style');
  light(shown < 0 ? NIGHT : shown);
}
