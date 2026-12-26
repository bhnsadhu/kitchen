// @ts-check
// Burners on black glass: one ring of flame per agent, drawn with raw WebGL2.
// The app and the website share this file. No libraries.
//
// Every flame is a thin curved ribbon that starts at a port on the ring, leans
// out and then rises. They only add light, so they need no sorting.

const JETS = 60;
/** The heat dial: a flame for each agent in every half hour of the day. */
const HOURS = 48;
const SEGMENTS = 18;
const MAX_BURNERS = 24;
const FLOATS = 24;
const TAU = Math.PI * 2;

/** @typedef {{ body: number[], core: number[] }} Fire  linear light, may go above 1 */
/**
 * @typedef {object} Burner
 * @property {number} x
 * @property {number} z
 * @property {number} r          radius of the ring
 * @property {number} heat       flame height: 0 is off, 1 is a full flame
 * @property {number} lit        how far the flame has run round the ring, 0 to 1
 * @property {number} [spark]    angle it was lit from
 * @property {Fire} fire
 * @property {Fire} [next]       colours that are taking over
 * @property {number} [sweep]    how far they have run round the ring, 0 to 1
 * @property {number} [calm]     0 flickers, 1 burns steady
 * @property {number} [mark]     brightness of the etched ring in the glass
 * @property {number} [power]    brightness of everything, 0 to 1
 * @property {number} [clock]    part of the dial that glows, clockwise from the top, 0 to 1. Leave out to light all of it
 */
/**
 * A whole day as one ring of fire, midnight at the top and clockwise from there.
 * @typedef {object} Dial
 * @property {number} x
 * @property {number} z
 * @property {number} r
 * @property {Float32Array} heights  two per half hour, one for each fire. 1 is a full flame, 0 is none.
 * @property {[Fire, Fire]} fires
 * @property {number} [power]    brightness of everything, 0 to 1
 * @property {number} [calm]
 * @property {number} [mark]     brightness of the etched ring in the glass
 */
/**
 * Where you look from. Pitch 90° is straight down.
 * @typedef {{ at: number[], dist: number, pitch: number, yaw: number, fov: number, shift: number[] }} Camera
 */

/** What each agent burns. */
export const FIRES = /** @type {Record<string, Fire>} */ ({
  'claude-code': { body: [1.0, 0.2, 0.025], core: [1.0, 0.62, 0.26] },
  codex: { body: [0.03, 0.2, 1.0], core: [0.34, 0.74, 1.0] },
  gemini: { body: [0.3, 0.1, 1.0], core: [0.8, 0.66, 1.0] },
  cursor: { body: [0.1, 0.62, 0.42], core: [0.62, 1.0, 0.84] },
  mock: { body: [0.12, 0.62, 0.14], core: [0.62, 1.0, 0.5] },
  you: { body: [0.6, 0.62, 0.68], core: [1.25, 1.25, 1.25] },
});

const LAYOUT = `
layout(location=1) in vec4 iPlace; layout(location=2) in vec4 iRun; layout(location=3) in vec3 iBody; layout(location=4) in vec3 iCore;
layout(location=5) in vec3 iBody2; layout(location=6) in vec3 iCore2; layout(location=7) in vec4 iMore;
const float TAU=6.2831853;
float around(float th){ return abs(mod(th-iRun.y+TAU*.5,TAU)-TAU*.5)/(TAU*.5); }`;

const FLAME_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 a; // port number, 0..1 up the flame, side
${LAYOUT}
uniform mat4 view; uniform vec3 eye; uniform float t; uniform float mirror; uniform vec4 draft; uniform sampler2D day;
out vec3 q; out vec3 body; out vec3 core; out float gain;
float sq(float x){ return x*x; } // pow() of a negative number is not a number, and one bad pixel blackens the glow
float flick(float j,float k){ return sin(k*5.3+j*1.93)*.45+sin(k*8.9+j*4.37)*.33+sin(k*14.1+j*7.91)*.22; }
void main(){
  float s=a.y, R=iPlace.z, seed=iMore.x*17.+a.x, loose=1.-iMore.y;
#ifdef DAY
  // Two flames share a half hour, one per agent, each with its own height.
  float lane=mod(a.x,2.), h=texelFetch(day,ivec2(int(a.x*.5),0),0)[int(lane)];
  float th=(floor(a.x*.5)+.26+lane*.48)/${HOURS}.*TAU-TAU*.25;
  float on=smoothstep(0.,.05,h), rush=h, took=lane, thin=mix(.6,.98,smoothstep(.1,1.,h));
  vec2 lean=vec2(1.04,-.1), rise=vec2(.2,.34); float belly=.8+.2*sin(min(s/.5,1.)*1.5708);
#else
  float th=(a.x+.5)/${JETS}.*TAU, away=around(th), front=iRun.x*1.25-away;
  float on=smoothstep(0.,.2,front);
  float rush=1.+.95*exp(-sq((front-.14)/.13))*(1.-smoothstep(.86,1.,iRun.x));
  float took=smoothstep(0.,.1,iRun.z*1.12-away), thin=1.;
  vec2 lean=vec2(.98,-.36), rise=vec2(.26,.92); float belly=mix(.7,1.,smoothstep(0.,.3,s));
#endif
  float swell=sin(th*3.+t*1.5+iMore.x)*.55+sin(th*5.-t*1.05+iMore.x*2.3)*.45;
  float len=R*iPlace.w*on*rush*(.5+loose*(.085*flick(seed,t)+.075*swell));
  vec3 O=vec3(cos(th),0.,sin(th)), U=vec3(0.,1.,0.), A=vec3(-O.z,0.,O.x);
  float sway=loose*.2*flick(seed+31.,t*.72);
  vec3 p=vec3(iPlace.x,.004,iPlace.y)+O*R+O*len*(lean.x*s+lean.y*s*s)+U*len*(rise.x*s+rise.y*s*s)+A*len*sway*s*s;
  vec3 d=O*(lean.x+2.*lean.y*s)+U*(rise.x+2.*rise.y*s)+A*2.*sway*s;
  vec2 g=p.xz-draft.xy; float near=draft.w*exp(-dot(g,g)/(draft.z*draft.z));
  vec3 push=vec3(g.x,0.,g.y)/max(length(g),.001)*near*s*s*len*1.1; p+=push; d+=push*2.;
  p.y*=mirror; d.y*=mirror;
  float w=R*.066*thin*(.72+.34*min(iPlace.w,1.4))*belly*pow(1.-s,.6)*sqrt(on);
  // Face the viewer. Seen end-on a flame has no direction of its own, so borrow the ring's.
  vec3 toEye=normalize(eye-p), base=cross(normalize(O*.62+U*.78*mirror),toEye); base*=dot(base,A)<0.?-1.:1.; base=normalize(base+A*.3);
  vec3 across=cross(normalize(d),toEye); float turned=length(across); across*=(dot(across,base)<0.?-1.:1.)/max(turned,1e-4);
  vec3 side=normalize(mix(base,across,smoothstep(.12,.5,turned)));
  // Where the ribbon folds over itself its edge would show as a crease, so it fades out first.
  float open=smoothstep(.3,.95,abs(dot(side,across)));
  p+=side*a.z*w;
  body=mix(iBody,iBody2,took); core=mix(iCore,iCore2,took);
  float flat_=1.-abs(normalize(eye-vec3(iPlace.x,0.,iPlace.y)).y);
  gain=on*iMore.z*mix(1.,smoothstep(.02,.62,turned)*open,smoothstep(.12,.4,s))*(mirror>0.?1.:(.05+.5*flat_*flat_)*(1.-.45*s));
  // The side travels with the width, so it stays straight across a ribbon that narrows.
  w=max(w,1e-5); q=vec3(s,a.z*w,w); gl_Position=view*vec4(p,1.);
}`;

const FLAME_FRAG = `#version 300 es
precision highp float;
in vec3 q; in vec3 body; in vec3 core; in float gain; out vec4 o;
float sq(float x){ return x*x; }
void main(){
  // Clamped: at the very edge these can land a hair outside 0 to 1.
  float s=clamp(q.x,0.,1.), u=min(abs(q.y)/q.z,1.), v=1.-u*u;
  // The pale outer flame, a touch brighter along its edge, thinning to nothing.
  float outer=(pow(v,1.6)*.8+exp(-sq((u-.52)/.24))*.2)*pow(1.-s,1.5)*smoothstep(0.,.05,s);
  // The hot cone at the port.
  float k=min(s/.56,1.), w=.1+.42*pow(1.-k,.8);
  float cone=exp(-sq(u/w)*1.5)*pow(1.-k,1.15)*v;
  o=vec4((body*outer*1.35+core*cone*1.75+core*v*v*pow(1.-s,9.)*.5)*gain,1.);
}`;

const GLASS_VERT = `#version 300 es
precision highp float;
layout(location=0) in vec3 a;
${LAYOUT}
uniform mat4 view; out vec2 p; flat out vec4 run; flat out vec4 more; flat out float heat;
flat out vec3 body; flat out vec3 core; flat out vec3 body2; flat out vec3 core2;
void main(){ vec2 c=vec2(a.x>0.5&&a.x<2.5?1.:-1., a.x>1.5?1.:-1.); p=c*3.4; run=iRun; more=iMore; heat=iPlace.w;
  body=iBody; core=iCore; body2=iBody2; core2=iCore2;
  gl_Position=view*vec4(iPlace.x+p.x*iPlace.z,0.,iPlace.y+p.y*iPlace.z,1.); }`;

const GLASS_FRAG = `#version 300 es
precision highp float;
in vec2 p; flat in vec4 run; flat in vec4 more; flat in float heat; flat in vec3 body; flat in vec3 core; flat in vec3 body2; flat in vec3 core2;
uniform float t; uniform float yaw; uniform sampler2D day; out vec4 o; const float TAU=6.2831853;
float band(float x,float w,float px){ return 1.-smoothstep(w,w+px,abs(x)); }
void main(){
  float r=length(p), th=atan(p.y,p.x), px=length(vec2(dFdx(r),dFdy(r)))+1e-5;
  float dial=th+yaw; // the top of the dial is always the far side, wherever you look from
  float turn=fract((dial+TAU*.25)/TAU);
#ifdef DAY
  const float COUNT=${HOURS}.;
  vec2 hot=texture(day,vec2(turn,.5)).rg;
  float on=smoothstep(0.,.12,hot.r+hot.g);
  vec3 B=body*hot.r+body2*hot.g, C=(core*hot.r+core2*hot.g)/max(.2,hot.r+hot.g);
#else
  const float COUNT=${JETS}.;
  float away=abs(mod(th-run.y+TAU*.5,TAU)-TAU*.5)/(TAU*.5);
  float on=smoothstep(0.,.2,run.x*1.25-away), took=smoothstep(0.,.1,run.z*1.12-away);
  vec3 B=mix(body,body2,took), C=mix(core,core2,took);
#endif
  float breathe=1.+.05*sin(t*3.1+more.x*5.)*(1.-more.y);
  // Light the flame throws on the glass.
#ifdef DAY
  // Each half hour lights its neighbours too, and the middle stays dark for the numbers.
  vec2 near=vec2(0.); for(int i=-4;i<=4;i++){ float k=float(i); near+=texture(day,vec2(turn+k*.9/COUNT,.5)).rg*exp(-k*k*.14)*.21; }
  vec3 c=(body*near.r+body2*near.g)*breathe*more.z*(r<1.02?exp((r-1.02)*17.):exp((1.02-r)*4.6))*.075*smoothstep(3.2,1.6,r);
#else
  vec3 c=B*heat*on*breathe*more.z*(exp(-abs(r-1.06)*6.5)*.2+exp(-abs(r-1.15)*2.6)*.018)*smoothstep(3.2,1.6,r);
#endif
  // The etched dial: a fine rim and one tick per port. Lit ports glow, and the minutes
  // that have passed glow brightest. On a small ring those are drawn bolder, to stay readable.
  float tick=floor(turn*COUNT)+.5, told=run.w<0.?1.:step(tick,run.w*COUNT);
  float bold=told*step(.5,on), tall=mix(.022,max(.022,6.5*px),bold);
  float cell=(fract(turn*COUNT)-.5)/COUNT*TAU*r;
  float ticks=band(cell,mix(.0042,max(.0042,.85*px),bold),px)*band(r-.925,tall,px);
  ticks=mix(ticks,band(r-.925,tall,px)*.12,smoothstep(.012,.05,px));
  float rim=band(r-.985,.0016,px)*min(1.,.0032/px+.35);
  c+=vec3(1.)*(ticks*.2+rim*.16)*more.w*more.z*(1.-on*.55);
  c+=C*ticks*on*mix(min(heat,1.)*.1,.8,told)*more.z;
  o=vec4(c,1.);
}`;

const QUAD = `#version 300 es
out vec2 uv; void main(){ uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(uv*2.-1.,0.,1.); }`;
const DOWN = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D t; uniform vec2 px; out vec4 o;
void main(){ vec3 c=texture(t,uv).rgb*4.; for(int i=0;i<4;i++){ vec2 d=vec2(i<2?-1.:1.,(i&1)==0?-1.:1.); c+=texture(t,uv+d*px).rgb; } o=vec4(c/8.,1.); }`;
const UP = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D t; uniform vec2 px; uniform float k; out vec4 o;
void main(){ vec3 c=texture(t,uv+px*vec2(-2.,0.)).rgb+texture(t,uv+px*vec2(2.,0.)).rgb+texture(t,uv+px*vec2(0.,-2.)).rgb+texture(t,uv+px*vec2(0.,2.)).rgb;
  c+=2.*(texture(t,uv+px*vec2(-1.,1.)).rgb+texture(t,uv+px*vec2(1.,1.)).rgb+texture(t,uv+px*vec2(1.,-1.)).rgb+texture(t,uv+px*vec2(-1.,-1.)).rgb); o=vec4(c/12.*k,1.); }`;
const FINAL = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D t; uniform sampler2D g; uniform float bloom; uniform float light; out vec4 o;
float h(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }
void main(){ vec3 c=(texture(t,uv).rgb+texture(g,uv).rgb*bloom)*light;
  // Let the faintest glow fall to real black.
  float l=max(c.r,max(c.g,c.b)); c*=l/(l+.02);
  c=1.-exp(-c*1.6); c=pow(c,vec3(1./2.2));
  // Dither, or dark glows show bands.
  c+=(h(gl_FragCoord.xy)+h(gl_FragCoord.xy+17.3)-1.)/255.; o=vec4(c,1.); }`;

const norm = (/** @type {number[]} */ v) => {
  const l = Math.hypot(...v) || 1;
  return v.map((x) => x / l);
};
const cross = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** One burner, and how its flame gets from one state to the next. */
export class Flame {
  /** @param {string} name @param {Fire} fire @param {{ heat?: number, calm?: number }} [o] */
  constructor(name, fire, { heat = 1, calm = 0 } = {}) {
    this.name = name;
    this.heat = heat;
    this.calm = calm;
    this.on = false;
    /** @type {Burner & { lit: number, heat: number, calm: number, sweep: number }} */
    this.b = { x: 0, z: 0, r: 1, heat: 0, lit: 0, spark: [...name].reduce((n, c) => n + c.charCodeAt(0), 0) * 1.7, fire, sweep: 0, calm, power: 1 };
  }
  /** The colour it burns, or is turning to. */
  get fire() {
    return this.b.next ?? this.b.fire;
  }
  light() {
    this.on = true;
  }
  out() {
    this.on = false;
  }
  /** Turn it up or down, and let another colour run round the ring. @param {Fire} fire @param {{ heat?: number, calm?: number }} [o] */
  turn(fire, { heat = 1, calm = 0 } = {}) {
    this.heat = heat;
    this.calm = calm;
    if (fire === this.fire) return;
    // Nothing is burning yet, so there is nothing to sweep over.
    if (this.b.lit === 0) {
      this.b.fire = fire;
      return;
    }
    this.b.fire = this.fire;
    this.b.next = fire;
    this.b.sweep = 0;
  }
  /** @param {number} dt seconds */
  step(dt) {
    const b = this.b;
    if (this.on) b.lit = Math.min(1, b.lit + dt / 1.05);
    b.heat += ((this.on ? this.heat : 0) - b.heat) * Math.min(1, dt * (this.on ? 7 : 4.5));
    if (!this.on && b.heat < 0.012) b.lit = b.heat = 0;
    b.calm += (this.calm - b.calm) * Math.min(1, dt * 3);
    if (b.next) {
      b.sweep = Math.min(1, b.sweep + dt / 0.95);
      if (b.sweep === 1) {
        b.fire = b.next;
        b.next = undefined;
      }
    }
  }
}

/** Seconds the fire takes to run round the heat dial, and one flame to rise. */
export const ROUND = 2.6;
const RISE = 0.75;

/** The heat dial's flames. A new shape catches at midnight and runs round the clock. */
export class Ring {
  constructor() {
    this.heights = new Float32Array(HOURS * 2);
    this.from = new Float32Array(HOURS * 2);
    this.to = new Float32Array(HOURS * 2);
    this.t = Infinity;
  }
  /** Where the fire has got to, 0 to 1 round the clock. */
  get hand() {
    return Math.min(1, this.t / ROUND);
  }
  /** @param {ArrayLike<number>} heights */
  show(heights) {
    this.from.set(this.heights);
    this.to.set(heights);
    this.t = 0;
  }
  /** @param {number} dt seconds */
  step(dt) {
    this.t += dt;
    for (let i = 0; i < this.heights.length; i++) {
      const x = Math.min(1, Math.max(0, (this.t - (Math.floor(i / 2) / HOURS) * ROUND) / RISE)) - 1;
      // It shoots up a little too far, then settles.
      this.heights[i] = Math.max(0, this.from[i] + (this.to[i] - this.from[i]) * (1 + 3.4 * x ** 3 + 2.4 * x ** 2));
    }
  }
}

/** The angle Kitchen looks through, and pixels to distance: a burner of radius 1 is this many pixels. */
export const FOV = (20 * Math.PI) / 180;
/** @param {number} height of the canvas in pixels @param {number} unit pixels per burner radius */
export const distanceFor = (height, unit) => height / 2 / Math.tan(FOV / 2) / unit;

/** @param {Camera} c @param {number} aspect */
export function cameraMatrix(c, aspect) {
  const sp = Math.sin(c.pitch), cp = Math.cos(c.pitch), sy = Math.sin(c.yaw), cy = Math.cos(c.yaw);
  const back = [cp * sy, sp, cp * cy];
  const eye = c.at.map((v, i) => v + back[i] * c.dist);
  const up = [-sp * sy, cp, -sp * cy];
  const x = norm(cross(up, back));
  const y = cross(back, x);
  const f = 1 / Math.tan(c.fov / 2);
  const near = 0.1, far = 200;
  const v = [x[0], y[0], back[0], 0, x[1], y[1], back[1], 0, x[2], y[2], back[2], 0, -dot(x, eye), -dot(y, eye), -dot(back, eye), 1];
  // The shift slides the picture without changing its perspective.
  const p = [f / aspect, 0, 0, 0, 0, f, 0, 0, -c.shift[0], -c.shift[1], (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
  const m = new Array(16).fill(0);
  for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) for (let k = 0; k < 4; k++) m[col * 4 + row] += p[k * 4 + row] * v[col * 4 + k];
  return { m, eye, x, y, back, f, aspect, shift: c.shift };
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{ maxScale?: number }} [options]
 */
export function createStove(canvas, { maxScale = 2 } = {}) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const limit = { scale: maxScale };
  let made = make(gl, canvas, limit);
  // A computer that slept or a phone that was put away can lose its graphics and get
  // them back. Everything made with them is gone by then, so it's made again.
  canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', () => (made = make(gl, canvas, limit)));
  return {
    /** Lower this when a computer can't keep up. @param {number} s */
    setScale: (s) => (limit.scale = s),
    /** @param {Scene} scene */
    render: (scene) => made.render(scene),
    /** A point on the stove to CSS pixels inside the canvas. @param {number[]} p */
    project: (p) => made.project(p),
    /** The point on the glass under a pixel, as [x, z]. @param {number} px @param {number} py */
    ground: (px, py) => made.ground(px, py),
    destroy() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

/**
 * @typedef {{ t: number, camera: Camera, burners?: Burner[], dial?: Dial | null, draft?: number[], light?: number, bloom?: number, size?: [number, number] }} Scene
 *   size: pixels to draw, for a canvas that isn't on the page
 */

/** The shaders, the shapes and everything else that lives on the graphics card. @param {WebGL2RenderingContext} gl @param {HTMLCanvasElement} canvas @param {{ scale: number }} limit */
function make(gl, canvas, limit) {
  const hdr = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));

  /** @param {string} v @param {string} f */
  const program = (v, f) => {
    const p = gl.createProgram();
    for (const [type, src] of /** @type {[number, string][]} */ ([[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]])) {
      const s = /** @type {WebGLShader} */ (gl.createShader(type));
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    /** @type {Map<string, WebGLUniformLocation | null>} */
    const seen = new Map();
    return { p, u: (/** @type {string} */ name) => {
      if (!seen.has(name)) seen.set(name, gl.getUniformLocation(p, name));
      return seen.get(name) ?? null;
    } };
  };
  /** The same shader with the heat dial's parts switched on. @param {string} src */
  const day = (src) => src.replace('\n', '\n#define DAY\n');
  const flame = program(FLAME_VERT, FLAME_FRAG);
  const glass = program(GLASS_VERT, GLASS_FRAG);
  /** @type {{ flame: ReturnType<typeof program>, glass: ReturnType<typeof program>, flames: any, plate: any, buf: WebGLBuffer | null, tex: WebGLTexture | null } | null} */
  let dialParts = null;
  const down = program(QUAD, DOWN);
  const up = program(QUAD, UP);
  const final = program(QUAD, FINAL);

  /** @param {number} jets @returns {[Float32Array, Uint16Array]} */
  const ribbons = (jets) => {
    const verts = [];
    const index = [];
    for (let j = 0; j < jets; j++)
      for (let i = 0; i <= SEGMENTS; i++) {
        const at = verts.length / 3;
        const up = 1 - (1 - i / SEGMENTS) ** 1.6; // closer together at the tip, where it curves most
        verts.push(j, up, -1, j, up, 1);
        if (i < SEGMENTS) index.push(at, at + 1, at + 2, at + 1, at + 3, at + 2);
      }
    return [new Float32Array(verts), new Uint16Array(index)];
  };
  /** @type {[Float32Array, Uint16Array]} */
  const PLATE = [new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0, 3, 0, 0]), new Uint16Array([0, 1, 2, 0, 2, 3])];
  const instances = new Float32Array(MAX_BURNERS * FLOATS);
  const instanceBuf = gl.createBuffer();
  /** @param {[Float32Array, Uint16Array]} shape @param {WebGLBuffer | null} from */
  const mesh = ([data, order], from) => {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, order, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, from);
    let off = 0;
    [4, 4, 3, 3, 3, 3, 4].forEach((size, i) => {
      gl.enableVertexAttribArray(i + 1);
      gl.vertexAttribPointer(i + 1, size, gl.FLOAT, false, FLOATS * 4, off);
      gl.vertexAttribDivisor(i + 1, 1);
      off += size * 4;
    });
    gl.bindVertexArray(null);
    return { vao, n: order.length };
  };
  const flames = mesh(ribbons(JETS), instanceBuf);
  const plates = mesh(PLATE, instanceBuf);
  const empty = gl.createVertexArray();
  /** Most people see the stove first, so the heat dial is only made when it's needed. */
  const makeDial = () => {
    const buf = gl.createBuffer();
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG16F, HOURS, 1);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { flame: program(day(FLAME_VERT), FLAME_FRAG), glass: program(GLASS_VERT, day(GLASS_FRAG)), flames: mesh(ribbons(HOURS * 2), buf), plate: mesh(PLATE, buf), buf, tex };
  };

  const format = hdr ? gl.RGBA16F : gl.RGBA8;
  /** @param {number} w @param {number} h */
  const target = (w, h) => {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb, w, h };
  };
  /** @type {ReturnType<typeof target>[]} */
  let chain = [];
  /** @param {number} w @param {number} h */
  const resize = (w, h) => {
    for (const x of chain) {
      gl.deleteTexture(x.tex);
      gl.deleteFramebuffer(x.fb);
    }
    chain = [target(w, h)];
    for (let i = 1; i <= 6 && Math.min(w, h) >> i > 3; i++) chain.push(target(Math.max(1, w >> i), Math.max(1, h >> i)));
  };
  /** @param {ReturnType<typeof target> | null} to */
  const bind = (to) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.fb : null);
    gl.viewport(0, 0, to ? to.w : canvas.width, to ? to.h : canvas.height);
  };
  /** @param {number} unit @param {WebGLTexture} tex */
  const texture = (unit, tex) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  };

  /** @type {ReturnType<typeof cameraMatrix> | null} */
  let view = null;
  let size = [0, 0];

  return {
    /** @param {Scene} scene */
    render({ t, camera, burners = [], dial = null, draft = [0, 0, 1, 0], light = 1, bloom = 0.04, size: fixed }) {
      const dpr = Math.min(window.devicePixelRatio || 1, limit.scale);
      const w = fixed?.[0] ?? Math.max(2, Math.round(canvas.clientWidth * dpr));
      const h = fixed?.[1] ?? Math.max(2, Math.round(canvas.clientHeight * dpr));
      if (size[0] !== w || size[1] !== h) {
        canvas.width = w;
        canvas.height = h;
        size = [w, h];
        resize(w, h);
      }
      view = cameraMatrix(camera, w / h);
      const n = Math.min(burners.length, MAX_BURNERS);
      for (let i = 0; i < n; i++) {
        const b = burners[i];
        const next = b.next ?? b.fire;
        instances.set([b.x, b.z, b.r, b.heat, b.lit, b.spark ?? 0, b.next ? b.sweep ?? 0 : 0, b.clock ?? -1, ...b.fire.body, ...b.fire.core, ...next.body, ...next.core, i, b.calm ?? 0, b.power ?? 1, b.mark ?? 1], i * FLOATS);
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, instanceBuf);
      gl.bufferData(gl.ARRAY_BUFFER, instances.subarray(0, n * FLOATS), gl.DYNAMIC_DRAW);

      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      bind(chain[0]);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const { m, eye } = view;
      /** @param {ReturnType<typeof program>} on @param {ReturnType<typeof program>} above @param {ReturnType<typeof mesh>} plate @param {ReturnType<typeof mesh>} fire @param {number} count */
      const paint = (on, above, plate, fire, count) => {
        gl.useProgram(on.p);
        gl.uniformMatrix4fv(on.u('view'), false, m);
        gl.uniform1f(on.u('t'), t);
        gl.uniform1f(on.u('yaw'), camera.yaw);
        gl.bindVertexArray(plate.vao);
        gl.drawElementsInstanced(gl.TRIANGLES, plate.n, gl.UNSIGNED_SHORT, 0, count);
        gl.useProgram(above.p);
        gl.uniformMatrix4fv(above.u('view'), false, m);
        gl.uniform3fv(above.u('eye'), eye);
        gl.uniform1f(above.u('t'), t);
        gl.uniform4fv(above.u('draft'), draft);
        gl.bindVertexArray(fire.vao);
        for (const mirror of [-1, 1]) {
          gl.uniform1f(above.u('mirror'), mirror);
          gl.drawElementsInstanced(gl.TRIANGLES, fire.n, gl.UNSIGNED_SHORT, 0, count);
        }
      };
      if (n) paint(glass, flame, plates, flames, n);
      if (dial) {
        const d = (dialParts ??= makeDial());
        const [a, b] = dial.fires;
        texture(0, /** @type {WebGLTexture} */ (d.tex));
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, HOURS, 1, gl.RG, gl.FLOAT, dial.heights);
        gl.bindBuffer(gl.ARRAY_BUFFER, d.buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([dial.x, dial.z, dial.r, 1, 1, 0, 0, -1, ...a.body, ...a.core, ...b.body, ...b.core, 0, dial.calm ?? 0, dial.power ?? 1, dial.mark ?? 1]), gl.DYNAMIC_DRAW);
        paint(d.glass, d.flame, d.plate, d.flames, 1);
      }

      gl.bindVertexArray(empty);
      gl.disable(gl.BLEND);
      gl.useProgram(down.p);
      for (let i = 1; i < chain.length; i++) {
        bind(chain[i]);
        texture(0, chain[i - 1].tex);
        gl.uniform2f(down.u('px'), 1 / chain[i - 1].w, 1 / chain[i - 1].h);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.enable(gl.BLEND);
      gl.useProgram(up.p);
      for (let i = chain.length - 1; i > 1; i--) {
        bind(chain[i - 1]);
        texture(0, chain[i].tex);
        gl.uniform2f(up.u('px'), 1 / chain[i].w, 1 / chain[i].h);
        gl.uniform1f(up.u('k'), 0.7);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.disable(gl.BLEND);
      gl.useProgram(final.p);
      bind(null);
      texture(0, chain[0].tex);
      texture(1, (chain[1] ?? chain[0]).tex);
      gl.uniform1i(final.u('t'), 0);
      gl.uniform1i(final.u('g'), 1);
      gl.uniform1f(final.u('bloom'), bloom);
      gl.uniform1f(final.u('light'), light);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    /** @param {number[]} p */
    project(p) {
      const m = view?.m ?? [];
      const v = [0, 1, 3].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
      return { x: ((v[0] / v[2] + 1) / 2) * canvas.clientWidth, y: ((1 - v[1] / v[2]) / 2) * canvas.clientHeight };
    },
    /** @param {number} px @param {number} py */
    ground(px, py) {
      if (!view) return null;
      const { eye, x, y, back, f, aspect, shift } = view;
      const a = (((px / canvas.clientWidth) * 2 - 1 - shift[0]) * aspect) / f;
      const b = (1 - (py / canvas.clientHeight) * 2 - shift[1]) / f;
      const dir = [0, 1, 2].map((i) => x[i] * a + y[i] * b - back[i]);
      if (dir[1] > -0.001) return null;
      const t = -eye[1] / dir[1];
      return [eye[0] + dir[0] * t, eye[2] + dir[2] * t];
    },
  };
}

export { TAU };
