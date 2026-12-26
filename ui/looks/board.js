// @ts-check
// The plain look: four columns, one line of detail each.
import { h, agent, ago, gitNote, reasonWord, stateWord } from '../kit.js';

/** @param {HTMLElement} root @param {{ open: (card: any) => void }} actions */
export function mountBoard(root, actions) {
  const grid = h('div', { class: 'board' });
  root.append(grid);

  /** @param {any} c */
  const item = (c) =>
    h('li', {}, h('button', { class: 'item', 'data-id': c.id, style: `--agent:${agent(c.tool).color}`, onclick: () => actions.open(c) },
      h('span', { class: 'item-top' }, h('strong', {}, c.project), h('time', {}, ago(c.state === 'cooking' ? c.turnStartedAt ?? c.startedAt : c.updatedAt))),
      h('span', { class: 'item-title' }, c.title),
      c.state === 'done' ? null : h('span', { class: 'item-line' }, c.line),
      h('span', { class: 'item-foot' }, h('span', { class: 'item-agent' }, agent(c.tool).name), h('span', {}, gitNote(c.git) || (c.state === 'back-burner' ? reasonWord(c.reason) : '')))));

  return {
    /** @param {any} data */
    update(data) {
      const focused = /** @type {HTMLElement | null} */ (document.activeElement)?.dataset?.id;
      const empty = /** @type {Record<string, string>} */ ({ 'needs-you': 'Nobody is waiting on you.', cooking: 'Nothing cooking right now.', 'back-burner': 'Nothing left unfinished.', done: 'Nothing finished in the last two weeks.' });
      const scroll = [...grid.querySelectorAll('ul')].map((u) => u.scrollTop);
      grid.replaceChildren(
        ...['needs-you', 'cooking', 'back-burner', 'done'].map((state) => {
          const cards = data.cards.filter((/** @type {any} */ c) => c.state === state);
          return h('section', { 'data-state': state }, h('h2', {}, stateWord(state), h('span', {}, String(cards.length))), h('ul', {}, ...(cards.length ? cards.map(item) : [h('li', { class: 'item-none' }, empty[state])])));
        }),
      );
      grid.querySelectorAll('ul').forEach((u, i) => (u.scrollTop = scroll[i] ?? 0));
      if (focused) /** @type {HTMLElement | null} */ (grid.querySelector(`[data-id="${CSS.escape(focused)}"]`))?.focus();
    },
    destroy: () => root.replaceChildren(),
  };
}
