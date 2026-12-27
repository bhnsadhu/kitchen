// @ts-check
// Kitchen in the Mac menu bar, for as long as Kitchen runs. macOS draws it with
// its own osascript (src/mac/menubar.js). It gets what to show over a pipe and
// sends back what was clicked, so it never sees the page's address or token.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { menuBar } from '../core/menubar.js';

const SCRIPT = fileURLToPath(new URL('../mac/menubar.js', import.meta.url));
/** Times like "4 min" move even when nothing else does. */
const AGAIN_MS = 20_000;

/** Is there a menu bar, on a screen someone can see? @param {NodeJS.ProcessEnv} env */
export const hasMenuBar = (env, platform = process.platform) => platform === 'darwin' && !env.SSH_CONNECTION;

/**
 * @param {{ pick: (id: string) => void, command?: [string, string[]] }} o
 */
export function openMenuBar({ pick, command = ['/usr/bin/osascript', ['-l', 'JavaScript', SCRIPT]] }) {
  const child = spawn(command[0], command[1], { stdio: ['pipe', 'pipe', 'ignore'] });
  /** @type {Parameters<typeof menuBar>[0] | null} */
  let board = null;
  let sent = '';
  let open = true;
  const send = () => {
    if (!open || !board) return;
    // Plain ASCII, so a letter is never split between two reads.
    const line = JSON.stringify(menuBar(board, Date.now())).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
    if (line === sent) return;
    sent = line;
    child.stdin.write(`${line}\n`);
  };
  const again = setInterval(send, AGAIN_MS);
  again.unref();
  const gone = () => {
    open = false;
    clearInterval(again);
  };
  // Kitchen works the same without it, so a menu bar that fails just isn't there.
  child.on('error', gone);
  child.on('exit', gone);
  child.stdin.on('error', gone);
  createInterface({ input: child.stdout }).on('line', (id) => open && pick(id));
  return {
    /** @param {Parameters<typeof menuBar>[0]} next */
    show(next) {
      board = next;
      send();
    },
    close() {
      gone();
      child.stdin.end();
    },
  };
}
