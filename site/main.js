// @ts-check
// The website. The writing, the board, the hand-off and the poster are
// Kitchen's own code, at work on chats and days that are made up.
import { facts, WHEN } from '/core/heat.js';
import { createMockAdapter } from '/core/mock-adapter.js';
import { DEFAULT_RELAY, runRelay } from '/core/relay.js';
import { agent } from '/core/words.js';
import { hold, write } from '/letters.js';
import { mountBoard } from '/looks/board.js';
import { createPoster, FILM, PAGE } from '/poster.js';
import { boardOf, chats, cook, HABITS, monthOf, stop, STORY } from '/made-up.js';

/** @typedef {import('./made-up.js').Chat} Chat */
/** @typedef {import('../src/core/heat.js').When} When */

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const still = matchMedia('(prefers-reduced-motion: reduce)');
const CLAUDE = agent('claude-code').color;
const CODEX = agent('codex').color;
/** Kitchen's own code, which is what the words are written with. @type {Promise<string>} */
const code = fetch('/core/relay.js').then((r) => (r.ok ? r.text() : ''), () => '');

/** Whether someone pressed Pause. */
let held = false;
const moves = () => !held && !still.matches && !document.hidden;
$('pause').hidden = still.matches;
$('pause').addEventListener('click', () => {
  held = !held;
  hold(held);
  document.documentElement.classList.toggle('is-held', held);
  $('pause').textContent = held ? 'Play' : 'Pause';
});

/** Which parts of the page someone is looking at. @type {Set<Element>} */
const seen = new Set();
/** @param {HTMLElement} el @param {number} part  how much of the window it has to fill, or of itself @param {(on: boolean) => void} [then] */
function watch(el, part, then) {
  const eye = new IntersectionObserver(([e]) => {
    const on = e.isIntersecting && (e.intersectionRatio >= part || e.intersectionRect.height >= innerHeight * part);
    if (on === seen.has(el)) return;
    if (on) seen.add(el);
    else seen.delete(el);
    then?.(on);
  }, { threshold: Array.from({ length: 21 }, (_, i) => i / 20) });
  eye.observe(el);
}

/** @type {ReturnType<typeof setTimeout> | undefined} */
let quiet;
/** @param {string} text */
function toast(text) {
  clearTimeout(quiet);
  $('toast').textContent = text;
  $('toast').classList.add('on');
  quiet = setTimeout(() => $('toast').classList.remove('on'), 2400);
}

/** The words give way where you touch them, and get written again. @param {HTMLElement} area @param {() => import('../ui/letters.js').Writing | null} writing @param {number} r */
function rubbed(area, writing, r) {
  /** @type {{ x: number, y: number } | null} */
  let from = null;
  area.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    writing()?.rub(e.clientX, e.clientY, r, from);
    from = { x: e.clientX, y: e.clientY };
  }, { passive: true });
  area.addEventListener('pointerleave', () => (from = null));
  area.addEventListener('pointerdown', (e) => e.pointerType !== 'mouse' && writing()?.rub(e.clientX, e.clientY, r * 1.2));
}

// ── the first screen ──────────────────────────────────────────────────────────

/** @type {import('../ui/letters.js').Writing | null} */
let where = null;
code.then((text) => (where = write($('where'), { text, tints: Array.from({ length: 16 }, (_, i) => (i % 2 ? CODEX : CLAUDE)), speed: 74, cell: 0.04, least: 6.5 })));
rubbed($('hero'), () => where, 34);

for (const button of /** @type {NodeListOf<HTMLButtonElement>} */ (document.querySelectorAll('.command [data-copy]')))
  button.addEventListener('click', async () => {
    button.textContent = (await copy(button.dataset.copy ?? '')) ? 'Copied' : 'Selected';
    if (button.textContent === 'Selected') getSelection()?.selectAllChildren(/** @type {Node} */ (button.previousElementSibling));
    setTimeout(() => (button.textContent = 'Copy'), 1800);
  });
/** @param {string} text */
const copy = (text) => navigator.clipboard?.writeText(text).then(() => true, () => false) ?? Promise.resolve(false);

// ── the board ─────────────────────────────────────────────────────────────────

const all = chats(Date.now());
const chatOf = (/** @type {string} */ id) => /** @type {Chat} */ (all.find((c) => c.sessionId === id));
$('board').replaceChildren();
const board = mountBoard($('board'), {
  open(card) {
    if (card.state !== 'needs-you') return toast('In Kitchen, this opens the chat.');
    ask(chatOf(card.id));
    $('turn').scrollIntoView();
  },
});
const refresh = () => {
  board.update(boardOf(all, Date.now()));
  // A row less, and everything below would jump.
  $('board').style.minHeight = `${Math.max(parseFloat($('board').style.minHeight) || 0, $('board').offsetHeight)}px`;
};
refresh();
let wide = innerWidth;
addEventListener('resize', () => {
  if (wide === innerWidth) return;
  wide = innerWidth;
  $('board').style.minHeight = '';
  refresh();
});
watch($('board'), 0.3);

/** One of them says what it does next. */
let turn = 0;
setInterval(() => {
  if (!moves() || !seen.has($('board'))) return;
  const busy = all.filter((c) => c.running && !c.waitingOn);
  const c = busy[turn++ % busy.length];
  if (!c) return;
  c.doing = c.does[(c.does.indexOf(c.doing) + 1) % c.does.length];
  refresh();
}, 1500);
/** And now and then something happens. */
let page = 0;
setInterval(() => {
  if (!moves() || !seen.has($('board')) || seen.has($('turn'))) return;
  const [id, change] = STORY[page++ % STORY.length];
  change(chatOf(id), Date.now());
  refresh();
}, 7000);

// ── your turn ─────────────────────────────────────────────────────────────────

const askers = all.filter((c) => c.ask);
/** @type {import('../ui/letters.js').Writing | null} */
let word = null;
/** Who's asking, or null while they cook. @type {Chat | null} */
let asker = null;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let again;
const spell = (/** @type {string[]} */ words) => words.flatMap((w, i) => [i ? ' ' : '', Object.assign(document.createElement('b'), { textContent: w })]);

/** @param {Chat} c */
function ask(c) {
  if (!c.ask) return;
  clearTimeout(again);
  asker = c;
  if (!c.waitingOn) stop(c, Date.now());
  refresh();
  word?.destroy();
  word = null;
  $('turn').classList.add('is-yours');
  $('in-bar').dataset.lit = 2;
  $('turn-word').replaceChildren(...spell(['Your', 'turn']), Object.assign(document.createElement('i'), { className: 'caret' }));
  $('ask-who').replaceChildren(Object.assign(document.createElement('strong'), { textContent: c.project }), agent(c.tool).name);
  $('ask-text').textContent = c.ask.says;
  $('ask-answers').replaceChildren(
    ...c.ask.answers.map(([says, does]) => {
      const button = Object.assign(document.createElement('button'), { type: 'button', textContent: says });
      button.addEventListener('click', () => answer(c, does));
      return button;
    }),
  );
}
/** You said what you want, so it goes on. @param {Chat} c @param {string} does */
async function answer(c, does) {
  asker = null;
  cook(c, Date.now(), does);
  c.does = [does, ...c.does.filter((d) => d !== does)].slice(0, 5);
  refresh();
  $('turn').classList.remove('is-yours');
  $('in-bar').dataset.lit = 3;
  $('turn-word').replaceChildren(...spell(['Let it', 'cook']));
  $('ask-text').textContent = `${does}.`;
  $('ask-answers').replaceChildren();
  const text = await code;
  if (asker) return;
  const { color } = agent(c.tool);
  word?.destroy();
  word = write($('turn-word'), { text, tints: [color, color, color], speed: 80, cell: 0.034, least: 6.5 });
  again = setTimeout(next, 9000);
}
/** The next one asks, once somebody is there to see it. */
function next() {
  if (!seen.has($('turn')) || held) return void (again = setTimeout(next, 1500));
  const last = askers.findIndex((c) => c.running && !c.waitingOn && c.turnStartedAt === Math.max(...askers.map((x) => x.turnStartedAt ?? 0)));
  ask(askers[(last + 1) % askers.length]);
}
ask(askers[0]);
watch($('turn'), 0.45);
rubbed($('turn'), () => word, 34);

// ── a real hand-off between pretend agents ────────────────────────────────────

const mock = createMockAdapter();
const CREW = /** @type {any[]} */ (['claude-code', 'codex'].map((id) => ({ id, provider: id, label: agent(id).name, billing: 'subscription', limits: [], allowPaid: false, enabled: true, options: { delayMs: 2300 } })));
const steps = /** @type {HTMLElement[]} */ ([...$('steps').children]);
/** @type {Map<HTMLElement, import('../ui/letters.js').Writing>} */
const written = new Map();
let cooking = false;
let cooked = false;

/** @param {string} task */
async function relay(task) {
  if (cooking) return;
  cooking = cooked = true;
  $('give-do').disabled = true;
  const text = `${task} ${await code}`;
  /** @type {any[]} */
  const ledger = [];
  await runRelay({
    task,
    steps: DEFAULT_RELAY,
    connections: CREW,
    adapters: { 'claude-code': mock, codex: mock },
    ledger: { entries: () => ledger, append: (e) => void ledger.push(e) },
    memory: [],
    skills: [],
    cwd: '/pretend/project',
    onEvent({ type, run, step }) {
      if (type === 'run:start')
        for (const li of steps) {
          const [name, who, note] = /** @type {HTMLElement[]} */ ([...li.children]);
          written.get(li)?.destroy();
          li.dataset.now = 'waiting';
          /** @type {HTMLElement} */ (name.firstElementChild).style.visibility = 'hidden';
          who.textContent = 'Waiting';
          note.textContent = '';
        }
      if (!step) return;
      const li = steps[run.steps.indexOf(step)];
      const [name, who, note] = /** @type {HTMLElement[]} */ ([...li.children]);
      if (type === 'step:start') {
        const { name: called, color } = agent(step.provider);
        li.dataset.now = 'cooking';
        li.style.setProperty('--agent', color);
        /** @type {HTMLElement} */ (name.firstElementChild).style.visibility = '';
        who.textContent = called;
        note.textContent = { plan: 'Planning', build: 'Building', review: 'Reviewing' }[step.role] ?? 'Working';
        written.set(li, write(/** @type {HTMLElement} */ (name.firstElementChild), { text, tints: [color], ink: null, speed: 60, cell: 0.05, least: 6 }));
      }
      if (type === 'step:end') {
        li.dataset.now = 'done';
        written.get(li)?.rest();
        const done = /^- Done: (.+)$/m.exec(step.handoff?.summary ?? '')?.[1] ?? 'finished.';
        note.textContent = done[0].toUpperCase() + done.slice(1);
      }
    },
  });
  cooking = false;
  $('give-do').disabled = false;
}
$('give').addEventListener('submit', (/** @type {SubmitEvent} */ e) => {
  e.preventDefault();
  const task = $('task').value.trim();
  if (task) relay(task);
  else $('task').focus();
});
watch($('steps'), 0.35, (on) => on && !cooked && moves() && relay($('task').value.trim() || 'Add dark mode'));

// ── when they cook ────────────────────────────────────────────────────────────

/** Seconds a finished poster stays before the next one. */
const STAY = 5;
const names = /** @type {When[]} */ (Object.keys(HABITS));
/** @type {import('../ui/poster.js').Poster | null} */
let poster = null;
/** The one that takes its place. @type {Promise<import('../ui/poster.js').Poster> | null} */
let coming = null;
let film = FILM.end;
let stays = 0;
let picked = false;
const scaleOf = () => Math.min(1.6, Math.max(0.4, Math.round($('poster').clientWidth * devicePixelRatio) / PAGE.w));

/** @param {When} when */
async function make(when) {
  const now = Date.now();
  const month = monthOf(HABITS[when], now);
  const made = await createPoster(month, { now, scale: scaleOf() });
  made.canvas.setAttribute('role', 'img');
  made.canvas.setAttribute('aria-label', `An example. ${made.sentence} ${facts(month, 'me').map((f) => `${f.value} ${f.label}.`).join(' ')}`);
  return made;
}
/** @param {import('../ui/poster.js').Poster} made */
const hang = (made) => {
  poster = made;
  $('poster').replaceChildren(made.canvas);
};
/** @param {When} when */
function change(when) {
  /** @type {HTMLInputElement} */ ($('habits').querySelector(`[value=${when}]`)).checked = true;
  coming = make(when);
  if (!moves() || !poster) return void coming.then((made) => {
    coming = null;
    made.live(0, 0);
    film = FILM.end;
    hang(made);
  });
  // What's there gets selected and deleted, and the next one is typed in its place.
  film = Math.min(film >= FILM.end ? FILM.select : film, FILM.select);
}

let last = 0;
/** Runs while the poster is on screen. @param {number} t */
function tick(t) {
  if (seen.has($('poster'))) requestAnimationFrame(tick);
  if (!poster || !moves() || t - last < 1000 / (document.hasFocus() ? 40 : 12) - 4) return;
  const dt = Math.min(0.12, (t - last) / 1000);
  last = t;
  if (film >= FILM.end) {
    poster.live(dt, t / 1000);
    stays += dt;
    if (stays > STAY && !picked) change(names[(names.indexOf(/** @type {When} */ (poster.heat.when)) + 1) % names.length]);
    return;
  }
  stays = 0;
  film += dt;
  if (film < FILM.write || !coming) return poster.film(film);
  // Deleted. Hold on to the empty page until the next one is there.
  film = FILM.write;
  const mine = coming;
  mine.then((made) => {
    if (mine !== coming) return;
    coming = null;
    made.film(film);
    hang(made);
  });
}

$('habits').hidden = false;
$('habits').append(document.createElement('div'));
for (const when of names) {
  const label = document.createElement('label');
  const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'habit', value: when });
  input.addEventListener('change', () => {
    picked = true;
    change(when);
  });
  label.append(input, WHEN[when].name);
  $('habits').lastElementChild.append(label);
}
watch($('poster'), 0.2, (on) => {
  if (!on) return;
  if (!poster && !coming) change(names[0]);
  requestAnimationFrame(tick);
});

// ── the end ───────────────────────────────────────────────────────────────────

/** @type {import('../ui/letters.js').Writing | null} */
let running = null;
$('run').addEventListener('click', async () => {
  if (running) return;
  if (!(await copy($('run').dataset.copy))) return void getSelection()?.selectAllChildren($('run-word'));
  const says = $('run-say').textContent;
  $('run-say').textContent = 'Copied. Now paste it in your terminal.';
  $('run').classList.add('is-copied');
  running = write($('run-word'), { text: await code, tints: [CLAUDE, CODEX, CLAUDE, CODEX], speed: 60, cell: 0.05, least: 6 });
  setTimeout(() => {
    running?.destroy();
    running = null;
    $('run').classList.remove('is-copied');
    $('run-say').textContent = says;
  }, 7000);
});
