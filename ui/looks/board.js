// @ts-check
// The board. An agent is a cursor: while it works, it writes its project's name
// over and over in big letters. When it needs you, the name stops, turns solid
// and its whole row lights up. What's unfinished or done is listed below.
import { h, agent, ago, gitNote, reasonWord, stateWord } from '../kit.js';
import { fit, tall, write } from '../letters.js';

/** The names are set in this. The widths have to match the stylesheet. */
const WEIGHT = 700;
const TIGHT = -0.03;
const LEAD = 0.9;
/** A name is easy to read at this size, and hard to read below that one. In pixels. */
const READ = { good: 80, least: 60, lead: LEAD };
/** The cursor behind a name that's waiting: its height, and how much width it takes. */
const CARET = { up: 0.74, wide: 0.56 };
/** Half a blink. */
const BLINK_MS = 560;

const pen = document.createElement('canvas').getContext('2d');
/** @param {string} line */
function ruler(line) {
  if (!pen) throw new Error('This browser can’t measure text.');
  pen.font = `${WEIGHT} 100px "Mona Sans", system-ui, sans-serif`;
  return pen.measureText(line);
}
/** How wide a line is at size 1. @param {string} line */
const wide = (line) => ruler(line).width / 100 + line.length * TIGHT;

/** How far lines have to move so that what you see of them, tails and all, sits in the middle. At size 1. @param {string[]} lines @param {number} least  something else on the last line reaches this high */
function lift(lines, least) {
  const { fontBoundingBoxAscent: up, fontBoundingBoxDescent: down } = ruler('x');
  const base = (LEAD + (up - down) / 100) / 2;
  const high = Math.max(ruler(lines[0]).actualBoundingBoxAscent / 100, lines.length === 1 ? least : 0);
  const low = ruler(lines[lines.length - 1]).actualBoundingBoxDescent / 100;
  return (lines.length * LEAD - (base - high) - ((lines.length - 1) * LEAD + base + low)) / 2;
}

/** What it's busy with, or what it wants. @param {any} c */
const lineOf = (c) => (c.state === 'needs-you' && c.reason !== 'question' ? reasonWord(c.reason) : c.line || c.title);
/** @param {any} c */
const whenOf = (c) => ago(c.state === 'cooking' ? c.turnStartedAt ?? c.startedAt : c.updatedAt);
/** Where its chat opens. @param {any} c */
const goWord = (c) => (c.kind === 'task' ? 'Open' : c.app === 'vscode' ? 'Open in VS Code' : 'Open in Terminal');

/**
 * @typedef {object} Row
 * @property {any} card
 * @property {string} state
 * @property {HTMLElement} el
 * @property {HTMLElement} word
 * @property {HTMLElement} caret
 * @property {HTMLElement} line
 * @property {HTMLElement} who
 * @property {HTMLElement} title
 * @property {HTMLElement} time
 * @property {HTMLElement} go
 * @property {string} wants   what its height was worked out for
 * @property {string} fitted  what its size was worked out for
 * @property {import('../letters.js').Writing | null} writing
 */

/**
 * @param {HTMLElement} root
 * @param {{ open: (card: any) => void, go?: (card: any) => void }} actions  open: show the chat here. go: take me to it.
 */
export function mountBoard(root, actions) {
  const rows = h('ol', { class: 'rows', 'aria-label': 'Agents at work' });
  const quiet = h('div', { class: 'quiet', hidden: true }, h('h2', {}, 'Nothing cooking'), h('p', {}, 'Start a chat in Claude Code or Codex and it shows up here. Or give them a task below.'));
  const lists = h('div', { class: 'lists' });
  const board = h('div', { class: 'board' }, rows, quiet, lists);
  root.append(board);

  /** @type {Map<string, Row>} */
  const live = new Map();
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const blink = setInterval(() => !document.hidden && !calm.matches && board.classList.toggle('is-blinking'), BLINK_MS);

  /** @param {any} card @returns {Row} */
  const make = (card) => {
    /** @type {Row} */
    const row = { card, state: '', wants: '', fitted: '', writing: null, el: h('li', { class: 'row', 'data-id': card.id }), word: h('strong', { class: 'word' }), caret: h('i', { class: 'caret' }), line: h('span', { class: 'row-line' }), who: h('span', { class: 'row-agent' }), title: h('span', { class: 'row-title' }), time: h('span', { class: 'row-time' }), go: h('button', { class: 'row-go', type: 'button' }) };
    const needs = h('span', { class: 'sr row-needs' }, 'Needs you: ');
    row.el.append(
      h('button', { class: 'row-open', type: 'button', onclick: () => actions.open(row.card) }, needs, h('span', { class: 'row-name' }, row.word), h('span', { class: 'row-say' }, row.line, h('span', { class: 'row-who' }, row.who, row.title, row.time))),
      row.go,
    );
    row.go.addEventListener('click', () => (actions.go ?? actions.open)(row.card));
    // The words give way under the pointer, and the agent writes them again.
    /** @type {{ x: number, y: number } | null} */
    let from = null;
    row.el.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      row.writing?.rub(e.clientX, e.clientY, 15, from);
      from = { x: e.clientX, y: e.clientY };
    });
    row.el.addEventListener('pointerleave', () => (from = null));
    return row;
  };

  /** As big as its row lets it be. @param {Row} row */
  const size = (row) => {
    const name = /** @type {HTMLElement} */ (row.word.parentElement);
    const { project } = row.card;
    const needs = row.state === 'needs-you';
    const measure = (/** @type {string} */ line) => wide(line) + (needs ? CARET.wide : 0.04);
    const w = name.clientWidth;
    if (!w) return;
    const wants = [w, project, needs].join(' ');
    if (wants !== row.wants) {
      row.wants = wants;
      row.el.style.setProperty('--tall', `${Math.ceil(tall(project, w, measure, READ))}px`);
    }
    const key = `${wants} ${name.clientHeight}`;
    if (!name.clientHeight || key === row.fitted) return;
    row.fitted = key;
    const best = fit(project, w, name.clientHeight, measure, LEAD);
    row.word.style.fontSize = `${Math.floor(best.size)}px`;
    row.word.style.top = `${lift(best.lines, needs ? CARET.up : 0).toFixed(3)}em`;
    const canvas = row.word.querySelector('canvas');
    row.word.replaceChildren(...best.lines.flatMap((line, i) => (i ? [h('br'), line] : [line])), ...(needs ? [row.caret] : []), ...(canvas ? [canvas] : []));
  };

  /** @param {Row} row @param {any} card */
  const fill = (row, card) => {
    row.card = card;
    const { color, name } = agent(card.tool);
    const line = lineOf(card);
    if (row.state !== card.state) {
      row.state = card.state;
      row.el.dataset.state = card.state;
      row.writing?.destroy();
      row.writing = null;
      row.fitted = '';
    }
    row.el.style.setProperty('--agent', color);
    row.line.textContent = line;
    row.who.textContent = name;
    row.title.textContent = card.title === line ? '' : card.title;
    row.time.textContent = whenOf(card);
    row.go.textContent = goWord(card);
    row.go.setAttribute('aria-label', `${goWord(card)}: ${card.project}`);
    size(row);
    // What an agent says it's doing is what it writes with.
    const text = `${card.title} ${line} `;
    if (card.state !== 'cooking') return;
    if (row.writing) row.writing.say(text);
    else row.writing = write(row.word, { text, tints: [color], speed: 46, fps: 24, cell: 0.05, least: devicePixelRatio > 1 ? 5 : 6 });
  };

  const fitAll = () => live.forEach(size);
  const resized = new ResizeObserver(fitAll);
  resized.observe(rows);
  document.fonts.load(`${WEIGHT} 100px "Mona Sans"`).then(() => {
    for (const row of live.values()) row.wants = row.fitted = '';
    fitAll();
  }, () => {});

  /** @param {any} c */
  const item = (c) =>
    h('li', {}, h('button', { class: 'item', type: 'button', 'data-id': c.id, 'data-state': c.state, style: `--agent:${agent(c.tool).color}`, onclick: () => actions.open(c) },
      h('i', { class: 'item-cursor' }),
      h('span', { class: 'item-what' }, h('strong', {}, c.project), ' ', c.title),
      h('span', { class: 'item-note' }, c.state === 'unfinished' ? reasonWord(c.reason) : gitNote(c.git)),
      h('span', { class: 'item-time' }, h('span', { class: 'sr' }, `${agent(c.tool).name}, `), whenOf(c))));

  return {
    /** @param {any} data */
    update(data) {
      const active = data.cards.filter((/** @type {any} */ c) => c.state === 'needs-you' || c.state === 'cooking');
      const before = new Map([...live].map(([id, row]) => [id, row.el.offsetTop]));
      const keep = new Set(active.map((/** @type {any} */ c) => c.id));
      for (const [id, row] of live) {
        if (keep.has(id)) continue;
        row.writing?.destroy();
        row.el.remove();
        live.delete(id);
      }
      board.style.setProperty('--rows', String(active.length));
      board.classList.toggle('has-lists', active.length < data.cards.length);
      const els = active.map((/** @type {any} */ card) => {
        const row = live.get(card.id) ?? make(card);
        live.set(card.id, row);
        return row.el;
      });
      if (els.some((/** @type {HTMLElement} */ el, /** @type {number} */ i) => rows.children[i] !== el)) {
        const focused = /** @type {HTMLElement | null} */ (document.activeElement);
        rows.append(...els);
        if (focused && rows.contains(focused)) focused.focus();
      }
      for (const card of active) fill(/** @type {Row} */ (live.get(card.id)), card);
      quiet.hidden = active.length > 0;

      const focused = lists.contains(document.activeElement) ? /** @type {HTMLElement} */ (document.activeElement).dataset.id : null;
      lists.replaceChildren(
        ...['unfinished', 'done'].flatMap((state) => {
          const cards = data.cards.filter((/** @type {any} */ c) => c.state === state);
          return cards.length ? [h('section', {}, h('h2', {}, stateWord(state), ' ', h('span', {}, String(cards.length))), h('ul', {}, ...cards.map(item)))] : [];
        }),
      );
      if (focused) /** @type {HTMLElement | null} */ (lists.querySelector(`[data-id="${CSS.escape(focused)}"]`))?.focus();

      // Rows that moved slide to where they are now, so you see what changed.
      if (calm.matches) return;
      for (const [id, row] of live) {
        const was = before.get(id);
        const by = was === undefined ? 0 : was - row.el.offsetTop;
        if (by) row.el.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      }
    },
    destroy() {
      clearInterval(blink);
      resized.disconnect();
      for (const row of live.values()) row.writing?.destroy();
      root.replaceChildren();
    },
  };
}
