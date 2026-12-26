// @ts-check
// Order tickets on a steel rail. One rail per state.
import { h, agent, ago, gitNote, reasonWord, stateWord } from '../kit.js';

/** @param {HTMLElement} root @param {{ open: (card: any) => void }} actions */
export function mountTickets(root, actions) {
  const wall = h('div', { class: 'wall' });
  root.append(wall);
  let seen = new Set();

  /** @param {any} c @param {boolean} fresh @param {number} i */
  const ticket = (c, fresh, i) =>
    h('li', { class: `ticket${fresh ? ' is-new' : ''}`, 'data-state': c.state, style: `--agent:${agent(c.tool).color};--tilt:${(((i * 7) % 5) - 2) * 0.45}deg` },
      h('button', { 'data-id': c.id, onclick: () => actions.open(c) },
        h('span', { class: 'ticket-head' }, h('span', {}, agent(c.tool).name), h('time', {}, ago(c.state === 'cooking' ? c.turnStartedAt ?? c.startedAt : c.updatedAt))),
        h('strong', {}, c.project),
        h('span', { class: 'ticket-title' }, c.title),
        c.steps
          ? h('span', { class: 'ticket-steps' }, ...c.steps.map((/** @type {any} */ s) => h('span', { 'data-status': s.status }, `${s.status === 'ok' ? 'x' : s.status === 'running' ? '>' : ' '} ${s.role}`)))
          : h('span', { class: 'ticket-line' }, c.state === 'done' ? '' : c.line),
        c.state === 'cooking' ? null : h('span', { class: 'stamp' }, c.state === 'done' ? 'Done' : c.state === 'needs-you' ? 'Needs you' : reasonWord(c.reason)),
        gitNote(c.git) ? h('span', { class: 'ticket-git' }, gitNote(c.git)) : null));

  return {
    /** @param {any} data */
    update(data) {
      const focused = /** @type {HTMLElement | null} */ (document.activeElement)?.dataset?.id;
      const scroll = new Map([...wall.querySelectorAll('.rail')].map((r) => [/** @type {HTMLElement} */ (r).dataset.state, r.querySelector('ul')?.scrollLeft ?? 0]));
      const first = seen.size === 0;
      wall.replaceChildren(
        ...['needs-you', 'cooking', 'back-burner', 'done'].flatMap((state) => {
          const cards = data.cards.filter((/** @type {any} */ c) => c.state === state);
          if (!cards.length && state !== 'cooking') return [];
          return [
            h('section', { class: 'rail', 'data-state': state },
              h('h2', {}, stateWord(state), h('span', {}, String(cards.length))),
              cards.length ? h('ul', {}, ...cards.map((/** @type {any} */ c, /** @type {number} */ i) => ticket(c, !first && !seen.has(c.id + c.state), i))) : h('p', { class: 'rail-empty' }, 'Nothing cooking. Send an order below, or start a chat in Claude Code or Codex.')),
          ];
        }),
      );
      for (const r of wall.querySelectorAll('.rail')) {
        const ul = r.querySelector('ul');
        if (ul) ul.scrollLeft = scroll.get(/** @type {HTMLElement} */ (r).dataset.state) ?? 0;
      }
      seen = new Set(data.cards.map((/** @type {any} */ c) => c.id + c.state));
      if (focused) /** @type {HTMLElement | null} */ (wall.querySelector(`[data-id="${CSS.escape(focused)}"]`))?.focus();
    },
    destroy: () => root.replaceChildren(),
  };
}
