// @ts-check
// Small shared pieces for every look.

/**
 * Make an element. Text is always text, so nothing from a chat can run here.
 * @param {string} tag @param {Record<string, any>} [props] @param {...(Node | string | null | undefined | false)} kids
 */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  el.append(.../** @type {(Node | string)[]} */ (kids.filter((x) => x !== null && x !== undefined && x !== false)));
  return el;
}

export { agent, ago, countWords, reasonWord, stateWord } from '/core/words.js';

/** @param {any} git */
export function gitNote(git) {
  if (!git) return '';
  const bits = [];
  if (git.dirty) bits.push(`${git.dirty} file${git.dirty === 1 ? '' : 's'} not committed`);
  if (git.ahead) bits.push(`${git.ahead} commit${git.ahead === 1 ? '' : 's'} not pushed`);
  return bits.join(', ');
}

/** @param {string} method @param {string} path @param {unknown} [body] */
export async function api(method, path, body) {
  const res = await fetch(`/api/${path}`, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'Kitchen did not answer. Is it still running in your terminal?'), { status: res.status, data });
  return data;
}
