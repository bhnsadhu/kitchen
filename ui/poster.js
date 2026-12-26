// @ts-check
// The picture and the clip people share. Both are made here in the browser:
// nothing is uploaded, and there are no project names on them.
import { facts, flamesOf, quarter, SHIFTS, SLOTS, spell, together } from '/core/heat.js';
import { createStove, distanceFor, FIRES, FOV, Ring, ROUND } from './stove.js';

/** @typedef {import('../src/core/heat.js').Heat} Heat */

const W = 1080;
const H = 1350;
/** The dial: its middle and its radius. */
const X = W / 2;
const Y = 552;
const R = 282;
const EDGE = 76;
/**
 * The clip opens on the finished picture, so that's its thumbnail and it loops
 * without a jump. Seconds until that fire is out and the next one catches,
 * until the name shows, and in all.
 */
const DARK = 0.7;
const NAMED = DARK + ROUND + 0.15;
const LENGTH = 7;
const WHERE = 'github.com/bhnsadhu/kitchen';
/** The logo, on a 48 by 50 grid that starts at 8, 6. */
const FLAMES = 'M32 9c4.4 8 5.4 13.5 5.4 18.5a5.4 5.4 0 0 1-10.8 0C26.6 22.5 27.6 17 32 9ZM19.5 17c4 6.2 4.8 10.4 4.6 14.2a4.7 4.7 0 0 1-9.3-.8c.2-4 1.7-8 4.7-13.4ZM44.5 17c-4 6.2-4.8 10.4-4.6 14.2a4.7 4.7 0 0 0 9.3-.8c-.2-4-1.7-8-4.7-13.4Z';

const smooth = (/** @type {number} */ x) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/** @param {Heat} heat */
async function easel(heat) {
  await Promise.all(['600 80px "Mona Sans"', '400 26px "Mona Sans"'].map((f) => document.fonts.load(f)));
  const fire = document.createElement('canvas');
  const stove = createStove(fire);
  if (!stove) throw new Error('This browser can’t draw the picture. It needs WebGL 2.');
  const canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const c = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const heights = flamesOf(heat.minutes);
  const sum = together(heat.minutes);
  const { name, agents } = SHIFTS[/** @type {import('../src/core/heat.js').Shift} */ (heat.shift)];
  const lines = facts(heat, 'me');

  /** @param {string} text @param {number} x @param {number} y @param {{ size: number, bold?: boolean, color?: string, align?: CanvasTextAlign, tight?: number }} o */
  const write = (text, x, y, { size, bold = false, color = '#fff', align = 'left', tight = -0.02 }) => {
    c.font = `${bold ? 600 : 400} ${size}px "Mona Sans"`;
    c.letterSpacing = `${size * tight}px`;
    c.textAlign = align;
    c.fillStyle = color;
    c.fillText(text, x, y);
  };

  return {
    canvas,
    destroy: () => stove.destroy(),
    /** One frame of the clip. The end of it is the picture. @param {number} t seconds */
    draw(t) {
      const ring = new Ring();
      const before = 1 - smooth(t / 0.45);
      if (t < DARK) ring.heights = heights.map((x) => x * before);
      else {
        ring.show(heights);
        ring.step(t - DARK);
      }
      stove.render({
        t: t + 2,
        size: [W, H],
        camera: { at: [0, 0, 0], dist: distanceFor(H, R), pitch: Math.PI / 2, yaw: 0, fov: FOV, shift: [0, 1 - (Y * 2) / H] },
        dial: { x: 0, z: 0, r: 1, heights: ring.heights, fires: [FIRES['claude-code'], FIRES.codex] },
      });
      c.globalAlpha = 1;
      c.drawImage(fire, 0, 0);

      c.textBaseline = 'middle';
      for (let i = 0; i < 4; i++) {
        const turn = (i / 4) * Math.PI * 2;
        write(quarter((i * SLOTS) / 4), X + Math.sin(turn) * R * 0.755, Y - Math.cos(turn) * R * 0.79, { size: 23, color: '#a8a8ab', align: 'center', tight: 0 });
      }
      c.textBaseline = 'alphabetic';

      // While the fire runs round, the hours add up. Then the name.
      const named = Math.max(before, smooth((t - NAMED - 0.2) / 0.45));
      if (t > DARK && t < NAMED + 0.25) {
        const hand = ring.hand * SLOTS;
        c.globalAlpha = Math.min(1 - smooth((t - NAMED) / 0.22), smooth((t - DARK) / 0.2));
        const upTo = sum.reduce((a, m, i) => a + m * Math.min(1, Math.max(0, hand - i)), 0);
        write(spell(hand >= SLOTS ? heat.total : upTo * 60_000), X, Y + 28, { size: 80, bold: true, align: 'center', tight: -0.045 });
      }
      c.globalAlpha = named;
      const up = (1 - named) * 14;
      const [first, second] = name.split(' ');
      // The longest word needs room between the hours.
      const big = first.length > 8 ? 74 : 94;
      write(`My coding agents ${agents}`, X, Y - 84 + up, { size: 27, color: '#a8a8ab', align: 'center', tight: -0.01 });
      write(first, X, Y + big * 0.12 + up, { size: big, bold: true, align: 'center', tight: -0.045 });
      write(second, X, Y + big * 1.045 + up, { size: big, bold: true, align: 'center', tight: -0.045 });

      const third = (W - EDGE * 2) / 3;
      lines.forEach(({ value, label }, i) => {
        c.globalAlpha = Math.max(before, smooth((t - NAMED - 0.25 - i * 0.12) / 0.5));
        write(value, EDGE + i * third, 1128, { size: 52, bold: true, tight: -0.035 });
        write(label, EDGE + i * third, 1168, { size: 24, color: '#a8a8ab', tight: -0.005 });
      });

      c.globalAlpha = 1;
      c.save();
      c.translate(EDGE, 1238);
      c.scale(0.96, 0.96);
      c.translate(-8, -6);
      c.fillStyle = c.strokeStyle = '#fff';
      c.fill(new Path2D(FLAMES));
      c.lineWidth = 5;
      c.beginPath();
      c.ellipse(32, 43, 21, 8.5, 0, 0, Math.PI * 2);
      c.stroke();
      c.restore();
      write('Kitchen', EDGE + 60, 1275, { size: 38, bold: true, tight: -0.03 });
      write(WHERE, W - EDGE, 1273, { size: 26, color: '#a8a8ab', align: 'right', tight: -0.005 });
    },
  };
}

/** @param {Heat} heat @returns {Promise<Blob>} */
export async function picture(heat) {
  const e = await easel(heat);
  try {
    e.draw(LENGTH);
    return await new Promise((done, fail) => e.canvas.toBlob((b) => (b ? done(b) : fail(new Error('The picture could not be made.'))), 'image/png'));
  } finally {
    e.destroy();
  }
}

/** The kinds of video a browser may be able to write, best first. MP4 plays everywhere. */
const KINDS = ['video/mp4;codecs=avc1.640033', 'video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
export const canRecord = () => typeof MediaRecorder === 'function' && 'captureStream' in HTMLCanvasElement.prototype && KINDS.some((k) => MediaRecorder.isTypeSupported(k));

/** @param {Heat} heat @param {(share: number) => void} progress @returns {Promise<Blob>} */
export async function clip(heat, progress) {
  const e = await easel(heat);
  const mimeType = KINDS.find((k) => MediaRecorder.isTypeSupported(k));
  e.draw(0);
  // Chat apps take files up to 10 MB, so it stays under that.
  const recorder = new MediaRecorder(e.canvas.captureStream(60), { mimeType, videoBitsPerSecond: 6_500_000 });
  /** @type {Blob[]} */
  const parts = [];
  recorder.ondataavailable = (x) => void parts.push(x.data);
  try {
    await new Promise((done, fail) => {
      recorder.onstop = done;
      recorder.onerror = () => fail(new Error('The clip could not be recorded.'));
      recorder.start();
      const start = performance.now();
      const next = () => {
        const t = (performance.now() - start) / 1000;
        if (document.hidden) return fail(new Error('Recording stopped because you left this tab. Try again and stay here for 7 seconds.'));
        e.draw(Math.min(t, LENGTH));
        progress(Math.min(1, t / LENGTH));
        if (t < LENGTH + 0.1) requestAnimationFrame(next);
        else recorder.stop();
      };
      requestAnimationFrame(next);
    });
  } finally {
    if (recorder.state !== 'inactive') recorder.stop();
    e.destroy();
  }
  return new Blob(parts, { type: mimeType?.split(';')[0] });
}
