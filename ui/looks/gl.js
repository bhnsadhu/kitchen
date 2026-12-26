// @ts-check
// A small WebGL2 renderer for one thing: lots of lit boxes, with shadows,
// point lights and a soft glow. No libraries.

const FLOATS = 14; // pos3 size3 yaw pitch color3 emissive metal roll

const LIGHTS = 16;

const VERT = `#version 300 es
layout(location=0) in vec3 p; layout(location=1) in vec3 n;
layout(location=2) in vec3 iPos; layout(location=3) in vec3 iSize; layout(location=4) in vec2 iRot;
layout(location=5) in vec3 iColor; layout(location=6) in vec3 iMat;
uniform mat4 view; uniform mat4 sun;
out vec3 w; out vec3 nn; out vec3 local; out vec3 size; out vec3 color; out vec2 mat; out vec4 shade;
vec3 turn(vec3 v){
  float r=iMat.z; v.xy=vec2(v.x*cos(r)-v.y*sin(r), v.x*sin(r)+v.y*cos(r));
  float a=iRot.y; v.yz=vec2(v.y*cos(a)-v.z*sin(a), v.y*sin(a)+v.z*cos(a));
  float b=iRot.x; v.xz=vec2(v.x*cos(b)+v.z*sin(b), -v.x*sin(b)+v.z*cos(b)); return v; }
void main(){ local=p; size=iSize; color=iColor; mat=iMat.xy;
  w=turn(p*iSize)+iPos; nn=turn(n); shade=sun*vec4(w+nn*0.02,1.); gl_Position=view*vec4(w,1.); }`;

const FRAG = `#version 300 es
precision highp float; precision highp sampler2DShadow;
in vec3 w; in vec3 nn; in vec3 local; in vec3 size; in vec3 color; in vec2 mat; in vec4 shade;
uniform vec3 eye; uniform vec3 sunDir; uniform vec3 sunColor; uniform vec3 sky; uniform vec3 ground;
uniform vec4 lp[${LIGHTS}]; uniform vec3 lc[${LIGHTS}]; uniform int count; uniform sampler2DShadow shadows;
out vec4 o;
float lit(){ vec3 s=shade.xyz/shade.w*.5+.5; if(s.x<0.||s.x>1.||s.y<0.||s.y>1.) return 1.; float t=0.; vec2 px=1./vec2(textureSize(shadows,0));
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) t+=texture(shadows,vec3(s.xy+vec2(x,y)*px*1.4,s.z-.0012)); return t/9.; }
void main(){
  vec3 N=normalize(nn), V=normalize(eye-w);
  vec3 c=color*color; float shin=mix(12.,70.,mat.y), spec=mix(.05,.75,mat.y);
  vec3 a=mix(ground,sky,N.y*.5+.5)*c;
  float s=lit(); vec3 H=normalize(sunDir+V);
  a+=c*sunColor*max(dot(N,sunDir),0.)*s + sunColor*pow(max(dot(N,H),0.),shin)*spec*s*.6;
  for(int i=0;i<count;i++){ vec3 L=lp[i].xyz-w; float d=length(L); L/=d; float f=clamp(1.-pow(d/lp[i].w,2.),0.,1.); f=f*f/(1.+d*d*1.4);
    a+=c*lc[i]*max(dot(N,L)*.85+.15,0.)*f + lc[i]*pow(max(dot(N,normalize(L+V)),0.),shin)*spec*f*.5; }
  // A thin bright edge, as if every block had a tiny bevel.
  vec3 e=(.5-abs(local))*size;
  vec3 q=abs(local); float edge; 
  if(q.x>.499) edge=min(e.y,e.z); else if(q.y>.499) edge=min(e.x,e.z); else edge=min(e.x,e.y);
  a*=1.+.35*(1.-smoothstep(.0,.022,edge));
  a+=c*mat.x;
  float fog=smoothstep(9.,19.,length(eye-w)); a=mix(a,vec3(.006,.013,.012),fog);
  o=vec4(a,1.); }`;

const SHADOW_FRAG = `#version 300 es
precision mediump float; void main(){}`;

const QUAD = `#version 300 es
out vec2 uv; void main(){ uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2); gl_Position=vec4(uv*2.-1.,0.,1.); }`;
const BRIGHT = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D t; out vec4 o;
void main(){ vec3 c=texture(t,uv).rgb; float l=max(c.r,max(c.g,c.b)); o=vec4(c*smoothstep(.75,1.7,l),1.); }`;
const BLUR = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D t; uniform vec2 d; out vec4 o;
void main(){ vec2 p=d/vec2(textureSize(t,0)); vec3 c=texture(t,uv).rgb*.227;
  c+=(texture(t,uv+p*1.385).rgb+texture(t,uv-p*1.385).rgb)*.316; c+=(texture(t,uv+p*3.231).rgb+texture(t,uv-p*3.231).rgb)*.0703; o=vec4(c,1.); }`;
const FINAL = `#version 300 es
precision highp float; in vec2 uv; uniform sampler2D t; uniform sampler2D g; uniform sampler2D g2; out vec4 o;
vec3 film(vec3 x){ return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
void main(){ vec3 c=texture(t,uv).rgb+texture(g,uv).rgb*.55+texture(g2,uv).rgb*.6;
  float v=length((uv-.5)*vec2(1.,.85)); c*=1.-.55*smoothstep(.35,.85,v);
  c=pow(film(c*1.15),vec3(1./2.2)); c+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/200.; o=vec4(c,1.); }`;

/** @typedef {{ pos: number[], size: number[], color: number[], glow?: number, metal?: number, yaw?: number, pitch?: number, roll?: number }} Box */

/** Collects boxes into one buffer. */
export class Boxes {
  constructor(max = 4096) {
    this.data = new Float32Array(max * FLOATS);
    this.n = 0;
  }
  reset() {
    this.n = 0;
    return this;
  }
  /** @param {number} x @param {number} y @param {number} z @param {number} sx @param {number} sy @param {number} sz @param {number[]} color @param {{ glow?: number, metal?: number, yaw?: number, pitch?: number, roll?: number }} [o] */
  add(x, y, z, sx, sy, sz, color, o = {}) {
    const i = this.n * FLOATS;
    if (i + FLOATS > this.data.length) return this;
    this.data.set([x, y, z, sx, sy, sz, o.yaw ?? 0, o.pitch ?? 0, color[0], color[1], color[2], o.glow ?? 0, o.metal ?? 0, o.roll ?? 0], i);
    this.n++;
    return this;
  }
}

/** @param {string} hex */
export function rgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

const sub = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (/** @type {number[]} */ a) => {
  const l = Math.hypot(...a) || 1;
  return a.map((x) => x / l);
};
const cross = (/** @type {number[]} */ a, /** @type {number[]} */ b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** @param {number[]} a @param {number[]} b */
function mul(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
/** @param {number[]} eye @param {number[]} at */
function lookAt(eye, at) {
  const z = norm(sub(eye, at));
  const x = norm(cross([0, 1, 0], z));
  const y = cross(z, x);
  return [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
}
/** @param {number} fov @param {number} aspect */
function perspective(fov, aspect, near = 0.5, far = 40) {
  const f = 1 / Math.tan(fov / 2);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
}
/** @param {number} r @param {number} t */
function ortho(r, t, near = 0.1, far = 30) {
  return [1 / r, 0, 0, 0, 0, 1 / t, 0, 0, 0, 0, -2 / (far - near), 0, 0, 0, -(far + near) / (far - near), 1];
}

/** @param {HTMLCanvasElement} canvas */
export function createRenderer(canvas) {
  const context = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'low-power' });
  if (!context) return null;
  const gl = context;
  const hdr = Boolean(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));

  /** @param {string} v @param {string} f */
  const program = (v, f) => {
    const p = gl.createProgram();
    for (const [type, src] of /** @type {[number, string][]} */ ([[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]])) {
      const s = /** @type {WebGLShader} */ (gl.createShader(type));
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    /** @type {Map<string, WebGLUniformLocation | null>} */
    const cache = new Map();
    return { p, u: (/** @type {string} */ name) => {
      if (!cache.has(name)) cache.set(name, gl.getUniformLocation(p, name));
      return cache.get(name) ?? null;
    } };
  };
  const main = program(VERT, FRAG);
  const depth = program(VERT, SHADOW_FRAG);
  const bright = program(QUAD, BRIGHT);
  const blur = program(QUAD, BLUR);
  const final = program(QUAD, FINAL);

  const faces = [];
  for (const [n, u, v] of [[[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]], [[0, 1, 0], [0, 0, 1], [1, 0, 0]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]], [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [0, 1, 0], [1, 0, 0]]])
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) faces.push(...n.map((x, i) => (x + u[i] * a + v[i] * b) / 2), ...n);
  const cube = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, cube);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(faces), gl.STATIC_DRAW);

  const makeSet = () => {
    const vao = gl.createVertexArray();
    const buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, cube);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    [[2, 3, 0], [3, 3, 3], [4, 2, 6], [5, 3, 8], [6, 3, 11]].forEach(([loc, size, off]) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, FLOATS * 4, off * 4);
      gl.vertexAttribDivisor(loc, 1);
    });
    gl.bindVertexArray(null);
    return { vao, buf, n: 0, version: -1 };
  };
  const still = makeSet();
  const moving = makeSet();
  const haze = makeSet();
  const empty = gl.createVertexArray();

  const SHADOW = 2048;
  const shadowTex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, shadowTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, SHADOW, SHADOW, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  const shadowFb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowTex, 0);
  gl.drawBuffers([gl.NONE]);

  const format = hdr ? gl.RGBA16F : gl.RGBA8;
  const texTarget = (/** @type {number} */ w, /** @type {number} */ h) => {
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
  /** @type {any} */
  let t = null;
  const resize = (/** @type {number} */ w, /** @type {number} */ h) => {
    if (t) {
      for (const x of [t.scene, t.a, t.b, t.c, t.d]) {
        gl.deleteTexture(x.tex);
        gl.deleteFramebuffer(x.fb);
      }
      gl.deleteRenderbuffer(t.color);
      gl.deleteRenderbuffer(t.depth);
      gl.deleteFramebuffer(t.ms);
    }
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    const color = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, w, h);
    const depthBuf = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthBuf);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
    const ms = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, ms);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthBuf);
    const q = (/** @type {number} */ n) => /** @type {const} */ ([Math.max(1, Math.round(w / n)), Math.max(1, Math.round(h / n))]);
    t = { w, h, color, depth: depthBuf, ms, scene: texTarget(w, h), a: texTarget(...q(4)), b: texTarget(...q(4)), c: texTarget(...q(12)), d: texTarget(...q(12)) };
  };

  const upload = (/** @type {ReturnType<typeof makeSet>} */ set, /** @type {Boxes} */ boxes) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, set.buf);
    gl.bufferData(gl.ARRAY_BUFFER, boxes.data.subarray(0, boxes.n * FLOATS), gl.DYNAMIC_DRAW);
    set.n = boxes.n;
  };
  const draw = (/** @type {ReturnType<typeof makeSet>} */ set) => {
    if (!set.n) return;
    gl.bindVertexArray(set.vao);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 36, set.n);
  };
  const pass = (/** @type {ReturnType<typeof program>} */ prog, /** @type {any} */ to, /** @type {WebGLTexture[]} */ textures) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to ? to.fb : null);
    gl.viewport(0, 0, to ? to.w : t.w, to ? to.h : t.h);
    gl.useProgram(prog.p);
    textures.forEach((tex, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, tex);
    });
    gl.bindVertexArray(empty);
  };
  /** @type {number[]} */
  let viewProj = [];

  return {
    /** Boxes that never move. @param {Boxes} boxes */
    setStill: (boxes) => upload(still, boxes),
    /**
     * @param {{ eye: number[], at: number[], fov: number, boxes: Boxes, haze: Boxes, lights: { pos: number[], reach: number, color: number[] }[], sun: number[], sky: number[], ground: number[] }} s
     */
    render(s) {
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(2, Math.round(canvas.clientWidth * scale));
      const h = Math.max(2, Math.round(canvas.clientHeight * scale));
      if (!t || t.w !== w || t.h !== h) {
        canvas.width = w;
        canvas.height = h;
        resize(w, h);
      }
      upload(moving, s.boxes);
      upload(haze, s.haze);
      viewProj = mul(perspective(s.fov, w / h), lookAt(s.eye, s.at));
      const sunDir = norm([0.35, 1, 0.55]);
      const sunView = mul(ortho(8.5, 6), lookAt(sunDir.map((x) => x * 14), [0, 0.8, 0]));

      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.CULL_FACE);
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadowFb);
      gl.viewport(0, 0, SHADOW, SHADOW);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(depth.p);
      gl.uniformMatrix4fv(depth.u('view'), false, sunView);
      draw(still);
      draw(moving);

      gl.bindFramebuffer(gl.FRAMEBUFFER, t.ms);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0.006, 0.013, 0.012, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(main.p);
      gl.uniformMatrix4fv(main.u('view'), false, viewProj);
      gl.uniformMatrix4fv(main.u('sun'), false, sunView);
      gl.uniform3fv(main.u('eye'), s.eye);
      gl.uniform3fv(main.u('sunDir'), sunDir);
      gl.uniform3fv(main.u('sunColor'), s.sun);
      gl.uniform3fv(main.u('sky'), s.sky);
      gl.uniform3fv(main.u('ground'), s.ground);
      const lights = s.lights.slice(0, LIGHTS);
      gl.uniform1i(main.u('count'), lights.length);
      if (lights.length) {
        gl.uniform4fv(main.u('lp'), lights.flatMap((l) => [...l.pos, l.reach]));
        gl.uniform3fv(main.u('lc'), lights.flatMap((l) => l.color));
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, shadowTex);
      gl.uniform1i(main.u('shadows'), 0);
      draw(still);
      draw(moving);
      if (haze.n) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        gl.depthMask(false);
        draw(haze);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.ms);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, t.scene.fb);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      pass(bright, t.a, [t.scene.tex]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      for (const [from, to, d] of [[t.a, t.b, [1, 0]], [t.b, t.a, [0, 1]], [t.a, t.c, [1, 0]], [t.c, t.d, [0, 1]], [t.d, t.c, [1.6, 0]], [t.c, t.d, [0, 1.6]]]) {
        pass(blur, to, [from.tex]);
        gl.uniform2fv(blur.u('d'), d);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      pass(final, null, [t.scene.tex, t.a.tex, t.d.tex]);
      gl.uniform1i(final.u('t'), 0);
      gl.uniform1i(final.u('g'), 1);
      gl.uniform1i(final.u('g2'), 2);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    /** World point to CSS pixels inside the canvas. @param {number[]} p */
    project(p) {
      const v = [0, 1, 3].map((r) => viewProj[r] * p[0] + viewProj[4 + r] * p[1] + viewProj[8 + r] * p[2] + viewProj[12 + r]);
      return { x: ((v[0] / v[2] + 1) / 2) * canvas.clientWidth, y: ((1 - v[1] / v[2]) / 2) * canvas.clientHeight };
    },
    destroy() {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
