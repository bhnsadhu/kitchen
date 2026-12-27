// @ts-check
import { h, agent, ago, api, countWords, gitNote, reasonWord, stateWord } from './kit.js';
import { mountStove } from './looks/stove.js';
import { mountBoard } from './looks/board.js';
import { mountHeat } from './looks/heat.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const LOOKS = /** @type {Record<string, { name: string, mount: (root: HTMLElement, actions: any) => { update: (d: any) => void, destroy: () => void } }>} */ ({
  stove: { name: 'Stove', mount: mountStove },
  list: { name: 'List', mount: mountBoard },
  heat: { name: 'Heat', mount: mountHeat },
});
const CREWS = [
  { id: 'relay', name: 'Plan, build, review', steps: 'plan,build,review' },
  { id: 'claude', name: 'Claude Code only', steps: 'build:claude', needs: 'claude-code' },
  { id: 'codex', name: 'Codex only', steps: 'build:codex', needs: 'codex' },
  { id: 'ask', name: 'Just answer, no edits', steps: 'ask' },
];

/** @type {any} */
let data = null;
/** @type {any} */
let status = null;
/** @type {ReturnType<typeof mountStove> | null} */
let view = null;
let look = localStorage.getItem('kitchen.look') ?? 'stove';
if (!LOOKS[look]) look = 'stove';
/** @type {string | null} */
let openId = null;

// ── looks ─────────────────────────────────────────────────────────────────────

function showLook() {
  view?.destroy();
  document.body.dataset.look = look;
  view = LOOKS[look].mount($('view'), { open: showCard, list: () => pick('list'), toast });
  if (data) view.update(data);
}
/** @param {string} id */
function pick(id) {
  look = id;
  localStorage.setItem('kitchen.look', id);
  $('looks').elements[id].checked = true;
  showLook();
}
for (const [id, { name }] of Object.entries(LOOKS)) $('looks').append(h('label', {}, h('input', { type: 'radio', name: 'look', id, value: id, checked: id === look, onchange: () => pick(id) }), h('span', {}, name)));

// ── data ──────────────────────────────────────────────────────────────────────

/** @param {any} next */
function take(next) {
  data = next;
  const waiting = data.counts['needs-you'];
  $('counts').replaceChildren(...Object.entries(countWords(data.counts)).filter(([, words]) => words).map(([state, words]) => h('span', { 'data-state': state }, words)));
  document.title = waiting ? `(${waiting}) Kitchen` : 'Kitchen';
  view?.update(data);
  fillProjects();
  if (openId && !data.cards.some((/** @type {any} */ x) => x.id === openId)) $('sheet').close();
}

let toastTimer = 0;
/** @param {string} text @param {{ label: string, run: () => void }} [action] */
function toast(text, action) {
  clearTimeout(toastTimer);
  $('toast').replaceChildren(text, ...(action ? [h('button', { type: 'button', onclick: () => { $('toast').classList.remove('on'); action.run(); } }, action.label)] : []));
  $('toast').classList.add('on');
  toastTimer = window.setTimeout(() => $('toast').classList.remove('on'), 6000);
}
const oops = (/** @type {unknown} */ e) => toast(e instanceof Error ? e.message : String(e));

// ── one agent ─────────────────────────────────────────────────────────────────

/** @param {any} card */
async function showCard(card) {
  openId = card.id;
  const sheet = $('sheet');
  const isOrder = card.kind === 'order';
  const body = h('div', { class: 'sheet-body' }, h('p', { class: 'dim' }, 'Loading…'));
  const actions = h('div', { class: 'sheet-actions' });
  sheet.style.setProperty('--agent', agent(card.tool).color);
  sheet.replaceChildren(
    h('div', { class: 'sheet-head' },
      h('div', {}, h('h2', { id: 'sheet-title' }, card.title), h('p', {}, `${card.project}, ${agent(card.tool).name}`)),
      h('button', { class: 'x', 'aria-label': 'Close', onclick: () => sheet.close() }, 'Close')),
    h('p', { class: 'sheet-state', 'data-state': card.state }, h('strong', {}, stateWord(card.state)), ` ${card.state === 'cooking' ? `for ${ago(card.turnStartedAt ?? card.startedAt)}` : `${reasonWord(card.reason)}, ${ago(card.updatedAt)}${card.updatedAt > Date.now() - 60000 ? '' : ' ago'}`}`),
    gitNote(card.git) ? h('p', { class: 'sheet-git' }, `${gitNote(card.git)} on ${card.git.branch}`) : '',
    card.folderGone ? h('p', { class: 'sheet-git' }, `Its folder was moved or renamed (${card.path}), so the chat may not reopen.`) : '',
    body,
    actions,
  );
  if (!sheet.open) sheet.showModal();
  const clear = h('button', { class: 'quiet', onclick: async () => {
    try {
      await api('POST', `board/${encodeURIComponent(card.id)}/clear`);
      sheet.close();
      take(await api('GET', 'board'));
      toast(`Cleared ${card.project}.`, { label: 'Undo', run: async () => { await api('POST', `board/${encodeURIComponent(card.id)}/restore`).catch(oops); take(await api('GET', 'board')); } });
    } catch (e) { oops(e); }
  } }, 'Clear from board');
  try {
    if (isOrder) {
      const id = card.id.slice(6);
      if (card.state === 'cooking') actions.append(h('button', { class: 'main', onclick: () => api('POST', `runs/${id}/cancel`).then(() => { sheet.close(); toast('Stopping. Changes it already made stay in the folder.'); }, oops) }, 'Stop'));
      else actions.append(clear);
      body.replaceChildren(h('ol', { class: 'steps' }, ...card.steps.map((/** @type {any} */ s) => h('li', { 'data-status': s.status }, h('strong', {}, s.role), h('span', {}, s.tool ? agent(s.tool).name : 'Not started')))), h('p', { class: 'msg' }, card.line));
      return;
    }
    const d = await api('GET', `board/${encodeURIComponent(card.id)}`);
    if (openId !== card.id) return;
    const opens = { vscode: 'Open in VS Code', terminal: 'Open in Terminal' };
    actions.append(
      h('button', { class: 'main', onclick: async () => {
        try {
          const r = await api('POST', `board/${encodeURIComponent(card.id)}/open`);
          if (!r.opened) { await navigator.clipboard.writeText(r.command); toast('Copied the command that reopens this chat. Paste it in a terminal.'); } else sheet.close();
        } catch (e) { oops(e); }
      } }, opens[/** @type {'vscode'} */ (d.app)] ?? opens.terminal),
      h('button', { onclick: () => navigator.clipboard.writeText(d.command).then(() => toast('Copied. Paste it in a terminal to reopen this chat.'), oops) }, 'Copy command'),
      ...(card.state === 'cooking' ? [] : [clear]),
    );
    body.replaceChildren(...(d.messages.length ? d.messages.map((/** @type {any} */ m) => h('div', { class: 'msg', 'data-from': m.from }, h('b', {}, m.from === 'you' ? 'You' : agent(card.tool).name), h('p', {}, m.text))) : [h('p', { class: 'dim' }, 'No messages yet.')]));
    body.scrollTop = body.scrollHeight;
  } catch (e) {
    body.replaceChildren(h('p', { class: 'dim' }, e instanceof Error ? e.message : String(e)));
  }
}
$('sheet').addEventListener('close', () => (openId = null));
$('sheet').addEventListener('click', (/** @type {MouseEvent} */ e) => e.target === $('sheet') && $('sheet').close());

// ── orders ────────────────────────────────────────────────────────────────────

const task = /** @type {HTMLTextAreaElement} */ (h('textarea', { id: 'task', name: 'task', rows: 1, placeholder: 'What should they cook?', 'aria-label': 'Task for your agents', maxlength: 20000 }));
const project = /** @type {HTMLSelectElement} */ (h('select', { id: 'project', name: 'project', 'aria-label': 'Project' }));
const crew = /** @type {HTMLSelectElement} */ (h('select', { id: 'crew', name: 'crew', 'aria-label': 'Who works on it' }));
const send = /** @type {HTMLButtonElement} */ (h('button', { class: 'main', type: 'submit' }, 'Start cooking'));
const hint = h('div', { class: 'order-hint' });
$('order').append(hint, h('div', { class: 'order-box' }, task, h('div', { class: 'order-row' }, project, crew, send)));
task.addEventListener('input', () => {
  task.style.height = 'auto';
  task.style.height = `${Math.min(task.scrollHeight, 160)}px`;
});
task.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('order').requestSubmit();
  }
});

let projectKey = '';
function fillProjects() {
  const key = data.projects.map((/** @type {any} */ p) => p.path).join('\n');
  if (key === projectKey) return;
  projectKey = key;
  const keep = project.value;
  const group = (/** @type {string} */ label, /** @type {any[]} */ list) => (list.length ? h('optgroup', { label }, ...list.map((p) => h('option', { value: p.path }, p.name))) : null);
  project.replaceChildren(...[group('Recent', data.projects.filter((/** @type {any} */ p) => p.recent)), group('Other projects', data.projects.filter((/** @type {any} */ p) => !p.recent))].filter((x) => x !== null));
  if (keep) project.value = keep;
}

async function loadStatus() {
  status = await api('GET', 'status');
  const have = new Set(status.connections.map((/** @type {any} */ r) => r.connection.provider));
  const keep = crew.value;
  crew.replaceChildren(...CREWS.filter((x) => !x.needs || have.has(x.needs)).map((x) => h('option', { value: x.id }, x.name)));
  if (keep) crew.value = keep;
  hint.replaceChildren();
  const found = status.detected.filter((/** @type {any} */ d) => d.provider !== 'mock');
  const none = status.connections.length === 0;
  send.disabled = none;
  if (none || found.length) {
    hint.append(h('span', {}, !none ? 'Also on this computer:' : found.length ? 'To send orders, connect an agent. It uses the plan you’re already signed in to.' : 'To send orders, install Claude Code or Codex and sign in.'));
    for (const d of found)
      hint.append(h('button', { type: 'button', onclick: async (/** @type {any} */ e) => {
        e.target.disabled = true;
        try {
          const r = await api('POST', 'agents', { name: d.alias });
          toast(r.ready ? `${agent(d.provider).name} is connected.` : `${agent(d.provider).name} is connected but not ready: ${r.reasons.join(', ')}`);
        } catch (err) { oops(err); }
        await loadStatus().catch(oops);
      } }, `Connect ${agent(d.provider).name}`));
  }
}

$('order').addEventListener('submit', async (/** @type {SubmitEvent} */ e) => {
  e.preventDefault();
  const text = task.value.trim();
  if (!text) return task.focus();
  if (send.disabled) return;
  const steps = CREWS.find((x) => x.id === crew.value)?.steps;
  const where = project.selectedOptions[0]?.textContent ?? 'this project';
  if (steps !== 'ask' && !(await confirmEdits(where))) return;
  send.disabled = true;
  try {
    await api('POST', 'runs', { task: text, project: project.value, steps, confirmEdits: true });
    task.value = '';
    task.style.height = 'auto';
    toast(`Cooking in ${where}.`);
    take(await api('GET', 'board'));
  } catch (err) {
    oops(err);
  } finally {
    send.disabled = false;
  }
});

/** @param {string} where @returns {Promise<boolean>} */
function confirmEdits(where) {
  return new Promise((done) => {
    const sheet = $('sheet');
    let yes = false;
    sheet.replaceChildren(
      h('h2', { id: 'sheet-title' }, `Let agents edit ${where}?`),
      h('p', { class: 'dim' }, `They’ll change files in ${project.value}. Commit your own work first if you want to be able to undo theirs.`),
      h('div', { class: 'sheet-actions' }, h('button', { class: 'main', onclick: () => { yes = true; sheet.close(); } }, 'Start cooking'), h('button', { class: 'quiet', onclick: () => sheet.close() }, 'Not yet')),
    );
    sheet.addEventListener('close', () => done(yes), { once: true });
    sheet.showModal();
  });
}

// ── go ────────────────────────────────────────────────────────────────────────

showLook();
api('GET', 'board').then((d) => {
  take(d);
  // The menu bar opens the page on one chat: /#claude-code:1234
  const id = decodeURIComponent(location.hash.slice(1));
  if (!id) return;
  history.replaceState(null, '', '/');
  const card = d.cards.find((/** @type {any} */ c) => c.id === id);
  if (card) showCard(card);
  else toast('That chat is no longer on the board.');
}).catch(oops);
loadStatus().catch(oops);
const events = new EventSource('/api/events');
events.addEventListener('board', (e) => take(JSON.parse(e.data)));
events.addEventListener('run:end', (e) => {
  const run = JSON.parse(e.data).run;
  toast(run.status === 'completed' ? 'Order up. Your agents finished.' : `The order stopped: ${run.status}.`);
});
events.addEventListener('run:error', (e) => toast(JSON.parse(e.data).message));
events.addEventListener('error', () => document.body.classList.add('offline'));
events.addEventListener('open', () => document.body.classList.remove('offline'));
// Times like "4 min" move even when nothing else does.
setInterval(() => data && !document.hidden && view?.update(data), 30_000);
