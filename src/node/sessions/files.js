// @ts-check
// Reading long chat logs without loading them: the first lines, and the end.
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import * as zlib from 'node:zlib';

/** Node 22.15 and later can read the compressed logs Codex keeps. */
export const canReadZstd = typeof (/** @type {any} */ (zlib).createZstdDecompress) === 'function';

/** @param {string} path @param {number} size @param {number} max */
export async function readTail(path, size, max) {
  const start = Math.max(0, size - max);
  const file = await open(path, 'r');
  try {
    const buf = Buffer.alloc(size - start);
    const { bytesRead } = await file.read(buf, 0, buf.length, start);
    const text = buf.toString('utf8', 0, bytesRead);
    return start > 0 ? text.slice(text.indexOf('\n') + 1) : text;
  } finally {
    await file.close();
  }
}

/** @param {string} path @param {number} max */
export async function readHead(path, max) {
  const file = await open(path, 'r');
  try {
    const buf = Buffer.alloc(max);
    const { bytesRead } = await file.read(buf, 0, max, 0);
    return buf.toString('utf8', 0, bytesRead);
  } finally {
    await file.close();
  }
}

const PIECE = 256 * 1024;

/**
 * The lines before `end`, nearest first, read a piece at a time so a huge log
 * stays cheap.
 * @param {string} path
 * @param {number} end   where a line starts
 * @param {number} max   how far back to go, in bytes
 * @returns {AsyncGenerator<Buffer>}
 */
export async function* linesBack(path, end, max) {
  const stop = Math.max(0, end - max);
  const file = await open(path, 'r');
  /** The end of a line that starts further back. @type {Buffer[]} */
  let rest = [];
  try {
    for (let at = end; at > stop; ) {
      const size = Math.min(PIECE, at - stop);
      at -= size;
      const buf = Buffer.alloc(size);
      await file.read(buf, 0, size, at);
      let to = size;
      for (let nl = buf.lastIndexOf(10); nl >= 0; nl = to > 0 ? buf.lastIndexOf(10, to - 1) : -1) {
        yield Buffer.concat([buf.subarray(nl + 1, to), ...rest]);
        rest = [];
        to = nl;
      }
      rest.unshift(buf.subarray(0, to));
    }
    // Nothing comes before the first line of the file.
    if (stop === 0) yield Buffer.concat(rest);
  } finally {
    await file.close();
  }
}

/**
 * Do something with each item, a few at a time. Opening every log at once
 * would hold them all in memory.
 * @template T, R
 * @param {T[]} items
 * @param {(item: T) => Promise<R>} work
 * @returns {Promise<R[]>}
 */
export async function fewAtOnce(items, work) {
  /** @type {R[]} */
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return out;
}

/** @param {string} path */
function decompressed(path) {
  const source = createReadStream(path);
  const out = source.pipe(/** @type {any} */ (zlib).createZstdDecompress());
  source.on('error', (e) => out.destroy(e));
  return { out, stop: () => { source.destroy(); out.destroy(); } };
}

/** First line of a .zst log. @param {string} path @param {number} max */
export async function zstdFirstLine(path, max) {
  const { out, stop } = decompressed(path);
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of out) {
      const nl = chunk.indexOf(10);
      chunks.push(nl >= 0 ? chunk.subarray(0, nl) : chunk);
      size += chunk.length;
      if (nl >= 0 || size > max) break;
    }
  } finally {
    stop();
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** The last `max` bytes of a .zst log, streamed so a huge one stays cheap. @param {string} path @param {number} max */
export async function zstdTail(path, max) {
  const { out, stop } = decompressed(path);
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  let dropped = false;
  try {
    for await (const chunk of out) {
      chunks.push(chunk);
      size += chunk.length;
      while (size - chunks[0].length > max) {
        size -= chunks[0].length;
        chunks.shift();
        dropped = true;
      }
    }
  } finally {
    stop();
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return dropped ? text.slice(text.indexOf('\n') + 1) : text;
}

/** @param {string} text @returns {any[]} */
export function parseLines(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      // A line cut off by the read window, or still being written.
    }
  }
  return rows;
}

/**
 * What the person typed, without the context blocks editors add around it.
 * @param {string} text
 */
export function stripContext(text) {
  return text.replace(/<([a-z][\w-]*)(?:\s[^>]*)?>[\s\S]*?<\/\1>/gi, ' ').replace(/[ \t]+/g, ' ').trim();
}
