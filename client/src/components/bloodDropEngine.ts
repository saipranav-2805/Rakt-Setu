/**
 * The WebGL engine behind BloodDrop.tsx. Plain WebGL2, no dependencies.
 *
 * Particle positions and speeds live in textures, and a shader moves them all every frame. Each one is
 * pulled to the drop's surface by a distance field, held by a weak spring to a random home point,
 * stirred by slow noise, and pushed by a small fluid simulation that follows the pointer.
 * A drop is round, so its field is stored as one slice: radius across, height up.
 */

const FR = 192, FY = 384; // field resolution: radius 0..0.75, height -0.75..0.75

const DEFAULTS = {
  count: 84000,
  dotSize: 0.0085,     // particle diameter, as a fraction of the shape box
  fieldPull: 0.0014,   // pull towards the shape (only applied outside it)
  homeSpring: 0.001,   // pull back to each particle's random home point
  noise: 0.00008,      // swirling drift
  friction: 0.9,       // velocity kept per 60fps frame
  pointerPush: 0.0013, // how hard the fluid sim shoves particles
  splash: 0.03,        // speed of the burst on click
  dark: '#8E0A1F',
  mid: '#DC2034',
  light: '#FF7C88',
  fast: '#FFE4E7',
};

/* ---------- the drop ---------- */

// Outline measured from a blood-drop reference: [distance below the tip, half width],
// as fractions of the drop's height. Below the last point it is a circular arc.
type Point = [number, number];
const HEIGHT = 0.86, TIP = 0.45;
const OUTLINE = [
  [0, 0], [6, 2.2], [12, 4.2], [24, 8.6], [36, 13.2], [48, 18], [60, 23.2], [72, 28.9], [84, 35],
  [96, 41.7], [108, 48.6], [120, 55.1], [132, 61], [144, 66.3], [156, 70.3], [166, 72.4], [172, 73],
].map(([y, w]): Point => [(w / 245) * HEIGHT, TIP - (y / 245) * HEIGHT]);

function outline(): Point[] {
  const P = OUTLINE;
  const pts: Point[] = [];
  for (let i = 0; i < P.length - 1; i++) { // Catmull-Rom through the measured points
    const a = P[Math.max(0, i - 1)], b = P[i], c = P[i + 1], d = P[Math.min(P.length - 1, i + 2)];
    for (let k = 0; k < 4; k++) {
      const t = k / 4;
      const at = (n: 0 | 1) => 0.5 * (2 * b[n] + (c[n] - a[n]) * t
        + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t * t * t);
      pts.push([at(0), at(1)]);
    }
  }
  const [R, cy] = P[P.length - 1];
  for (let i = 0; i <= 32; i++) {
    const a = (i / 32) * Math.PI * 0.5;
    pts.push([Math.cos(a) * R, cy - Math.sin(a) * R]);
  }
  return pts;
}

function buildField() {
  const pts = outline(), out = new Float32Array(FR * FY * 4);
  const dist = (r: number, y: number) => {
    let best = 1e9, inside = false;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], ex = bx - ax, ey = by - ay;
      const t = Math.max(0, Math.min(1, ((r - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey)));
      best = Math.min(best, Math.hypot(r - ax - ex * t, y - ay - ey * t));
      if (ay > y !== by > y && r < ax + ((y - ay) / (by - ay)) * ex) inside = true;
    }
    return inside ? -best : best;
  };
  const d = new Float32Array(FR * FY);
  for (let j = 0; j < FY; j++) for (let i = 0; i < FR; i++) {
    d[j * FR + i] = dist(((i + 0.5) / FR) * 0.75, ((j + 0.5) / FY) * 1.5 - 0.75);
  }
  const at = (i: number, j: number) => d[Math.max(0, Math.min(FY - 1, j)) * FR + Math.max(0, Math.min(FR - 1, i))];
  for (let j = 0, o = 0; j < FY; j++) for (let i = 0; i < FR; i++, o += 4) {
    const gr = at(i + 1, j) - at(i - 1, j), gy = at(i, j + 1) - at(i, j - 1);
    const l = Math.hypot(gr, gy) || 1;
    out.set([gr / l, gy / l, at(i, j), 0], o); // direction away from the surface, distance
  }
  return out;
}

/* ---------- shaders ---------- */

const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
`;
const QUAD = HEAD + `out vec2 uv;
void main(){ uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(uv * 2. - 1., 0., 1.); }`;

// Straight-on view with no perspective, to sit with the site's flat style.
const PROJECT = `
uniform vec2 uCenter; uniform vec2 uScale; // shape box -> clip space
vec2 project(vec3 p){ return uCenter + p.xy * uScale; }
`;

const SIM = HEAD + PROJECT + `
layout(location=0) out vec4 outPos; // xyz, tone
layout(location=1) out vec4 outVel; // xyz, smoothed speed
uniform sampler2D tPos, tVel, tHome, tFluid, tField;
uniform float uTime, uStep, uPull, uSpring, uNoise, uFriction, uPush;
uniform vec4 uBurst; // xy = click in shape space, z = speed

// Sum of sine flows: each term has zero divergence, so dots swirl and never clump.
vec3 swirl(vec3 p, float t){
  vec3 q = p.yzx * 1.9 + 1.7;
  return vec3(sin(p.z + t) + cos(p.y - t), sin(p.x - t) + cos(p.z + t * .7), sin(p.y + t * .9) + cos(p.x + t)) * .6
       + vec3(sin(q.x + t * 1.3), sin(q.y - t), sin(q.z + t * 1.1)) * .4;
}

// Paints the glossy look of a real drop. s runs -1..1 across the drop, h runs 0..1 up it.
// Returns a tone: 0 dark red, .4 blood red, .75 pink reflection, 1.1 white shine.
float gloss(vec3 p){
  float s = p.x / max(length(p.xz), 1e-4), h = (p.y + .41) / .86;
  float front = smoothstep(-.1, .25, p.z / max(length(p.xz), 1e-4));
  float tone = .4;
  tone -= .16 * exp(-pow((s + .80) / .15, 2.)) * smoothstep(.05, .2, h) * smoothstep(.95, .7, h);
  float left = mix(-.12, .42, smoothstep(.15, .85, h));
  float pink = smoothstep(left - .1, left + .62, s) * smoothstep(.97, .86, s) * smoothstep(.05, .2, h) * smoothstep(.95, .6, h);
  tone += .22 * pink;
  float sh = (h - .36) / .20;                               // long shine on the right
  tone += .36 * smoothstep(.13 * (1. - sh * sh), .0, abs(s - .80 + .04 * sh)) * step(abs(sh), 1.);
  vec2 e = vec2((s + .28) / .19, (h - .60) / .062);         // small shine on the left
  tone += .46 * smoothstep(1.15, .55, length(e));
  tone -= .15 * smoothstep(.86, 1., abs(s)) + .16 * smoothstep(.09, .0, h);
  return mix(.16, tone, front);
}

void main(){
  ivec2 id = ivec2(gl_FragCoord.xy);
  vec3 p = texelFetch(tPos, id, 0).xyz;
  vec4 v = texelFetch(tVel, id, 0);
  vec4 home = texelFetch(tHome, id, 0);
  float r1 = home.w, r2 = fract(home.w * 57.31);

  float rad = max(length(p.xz), 1e-4);
  vec3 f = texture(tField, vec2(rad / .75, (p.y + .75) / 1.5)).xyz;
  vec3 away = vec3(f.x * p.x / rad, f.y, f.x * p.z / rad);
  float d = f.z;

  vec2 flow = texture(tFluid, project(p) * .5 + .5).xy;
  float calm = 1. - min(.9, length(flow) * .8); // a hard shove loosens the grip

  v.xy += flow * uPush * uStep;
  v.xyz += swirl(p * 9., uTime * (.7 + .6 * r1)) * uNoise * (.7 + .6 * r2) * uStep;
  v.xyz += (home.xyz - p) * uSpring * calm * uStep;
  v.xyz -= away * uPull * (.7 + .3 * r1) * smoothstep(-.004, .008, d) * calm * uStep;
  vec2 b = p.xy - uBurst.xy;
  v.xyz += vec3(normalize(b + 1e-4), (r2 - .3) * 1.2) * uBurst.z * (.4 + r1) * exp(-dot(b, b) * 9.);
  v.xyz *= pow(uFriction, uStep);
  p += v.xyz * uStep;
  p = clamp(p, -.75, .75);

  float tone = gloss(p) * mix(.62, 1., smoothstep(-.05, -.004, d)); // buried dots are darker
  float speed = mix(v.w, length(v.xyz), 1. - pow(.96, uStep));
  outPos = vec4(p, tone);
  outVel = vec4(v.xyz, speed);
}`;

const DOT_VS = HEAD + PROJECT + `
uniform sampler2D tPos, tVel; uniform int uSide; uniform float uDot, uTime; uniform vec2 uView;
out float vTone; out float vSpeed; out float vClear;
void main(){
  ivec2 id = ivec2(gl_VertexID % uSide, gl_VertexID / uSide);
  vec4 p = texelFetch(tPos, id, 0);
  vSpeed = texelFetch(tVel, id, 0).w;

  // Neighbours differ a little in shade, and a soft band of light drifts across the drop.
  float grain = fract(sin(float(gl_VertexID) * 12.9898) * 43758.547) - .5;
  float band = (p.x + p.y * .55) - (fract(uTime * .06) * 2.4 - 1.2);
  vTone = p.w + grain * .15 + .09 * exp(-band * band * 90.);

  // Loose particles thin out with distance from the drop, so there is never a visible edge.
  vec2 far = p.xy * vec2(1.3, 1.);
  vec2 px = (project(p.xyz) * .5 + .5) * uView;
  float edge = min(min(px.x, px.y), min(uView.x - px.x, uView.y - px.y));
  vClear = smoothstep(.80, .47, length(far)) * smoothstep(0., 40., edge);

  // Slow waves roll through the body, and the tip leans more than the heavy base.
  p.x += sin(uTime * .7) * .004 * (p.y + .45) + sin(uTime * 1.15 + p.y * 7.) * .0045 + sin(uTime * .6 + p.x * 8.) * .002;
  p.y += cos(uTime * .95 + p.x * 6.) * .0035;
  gl_Position = vec4(project(p.xyz), -p.z, 1.);
  float tip = mix(.4, 1., smoothstep(.445, .33, p.y)); // finer dots at the tip
  gl_PointSize = max(1.5, uDot * tip * mix(.5, 1., vClear));
}`;

const DOT_FS = HEAD + `
in float vTone; in float vSpeed; in float vClear; out vec4 o;
uniform vec3 uDark, uMid, uLite, uFast;
void main(){
  vec2 q = gl_PointCoord * 2. - 1.;
  float r = dot(q, q);
  if (r > 1. || vClear < .02) discard;
  float l = vTone * (1. - .10 * r); // flat dots with a faint rim, not lit spheres
  vec3 col = mix(uDark, uMid, smoothstep(.08, .42, l));
  col = mix(col, uLite, smoothstep(.44, .78, l));
  col = mix(col, uFast, smoothstep(.80, 1.05, l));
  float fast = smoothstep(.004, .014, vSpeed);
  col = mix(col, uLite, .7 * fast * fast);
  float a = (1. - .4 * smoothstep(.004, .016, vSpeed)) * vClear; // cheap motion blur
  o = vec4(col * a, a);
}`;

// Soft glow behind the drop.
const GLOW = HEAD + `in vec2 uv; out vec4 o; uniform vec2 uCenter, uScale; uniform float uTime; uniform vec3 uMid;
void main(){
  float d = length((uv * 2. - 1. - uCenter) / uScale - vec2(0., -.06)) / .5;
  float k = max(0., 1. - d), a = (.24 + .03 * sin(uTime * .9)) * k * k * (3. - 2. * k);
  a += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.547) - .5) / 255. * step(.001, k); // hides banding
  a = max(a, 0.);
  o = vec4(uMid * a, a);
}`;

// Tiny stable-fluids solver. Velocity unit: canvas heights per second.
const ADVECT = HEAD + `in vec2 uv; out vec4 o; uniform sampler2D tV; uniform float uDt, uAspect, uFade;
uniform vec4 uPtr; uniform vec2 uPtrVel; // uPtr.xy = position, z = radius
void main(){
  vec2 v = texture(tV, uv - texture(tV, uv).xy * uDt / vec2(uAspect, 1.)).xy * uFade;
  vec2 d = (uv - uPtr.xy) * vec2(uAspect, 1.);
  v += (uPtrVel - v) * exp(-dot(d, d) / (uPtr.z * uPtr.z)) * min(1., length(uPtrVel) * 2.);
  o = vec4(v, 0., 1.);
}`;
const PRESSURE = HEAD + `in vec2 uv; out vec4 o; uniform sampler2D tV, tP; uniform vec2 uPx;
void main(){
  vec2 x = vec2(uPx.x, 0.), y = vec2(0., uPx.y);
  float div = .5 * (texture(tV, uv + x).x - texture(tV, uv - x).x + texture(tV, uv + y).y - texture(tV, uv - y).y);
  float p = texture(tP, uv + x).x + texture(tP, uv - x).x + texture(tP, uv + y).x + texture(tP, uv - y).x;
  o = vec4((p - div) * .25, 0., 0., 1.);
}`;
const PROJECT_V = HEAD + `in vec2 uv; out vec4 o; uniform sampler2D tV, tP; uniform vec2 uPx;
void main(){
  vec2 x = vec2(uPx.x, 0.), y = vec2(0., uPx.y);
  vec2 g = .5 * vec2(texture(tP, uv + x).x - texture(tP, uv - x).x, texture(tP, uv + y).x - texture(tP, uv - y).x);
  o = vec4(texture(tV, uv).xy - g, 0., 1.);
}`;

/* ---------- engine ---------- */

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type Uniform = number | number[] | WebGLTexture;
interface Program {
  p: WebGLProgram;
  loc: Record<string, { at: WebGLUniformLocation | null; type: number }>;
}
interface Target {
  f: WebGLFramebuffer;
  tx: WebGLTexture[];
}

export type BloodDropEngine = NonNullable<ReturnType<typeof createBloodDrop>>;

/** Returns null when the browser can't run it. All coordinates are CSS pixels inside the canvas. */
export function createBloodDrop(canvas: HTMLCanvasElement, options: Partial<typeof DEFAULTS> = {}) {
  const opt = { ...DEFAULTS, ...options };
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const full = gl.getExtension('EXT_color_buffer_float');
  if (!full && !gl.getExtension('EXT_color_buffer_half_float')) return null;

  const programs: WebGLProgram[] = [];
  const program = (vs: string, fs: string): Program => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? 'Shader failed');
      gl.attachShader(p, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(p);
    const loc: Program['loc'] = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) {
      const u = gl.getActiveUniform(p, i)!;
      loc[u.name] = { at: gl.getUniformLocation(p, u.name), type: u.type };
    }
    programs.push(p);
    return { p, loc };
  };
  const use = ({ p, loc }: Program, values: Record<string, Uniform>) => {
    gl.useProgram(p);
    let unit = 0;
    for (const [k, v] of Object.entries(values)) {
      const u = loc[k];
      if (!u) continue;
      if (u.type === gl.SAMPLER_2D) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, v as WebGLTexture);
        gl.uniform1i(u.at, unit++);
      } else if (u.type === gl.INT) gl.uniform1i(u.at, v as number);
      else if (u.type === gl.FLOAT) gl.uniform1f(u.at, v as number);
      else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(u.at, v as number[]);
      else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(u.at, v as number[]);
      else gl.uniform4fv(u.at, v as number[]);
    }
  };

  const textures: WebGLTexture[] = [], buffers: WebGLFramebuffer[] = [];
  const tex = (w: number, h: number, internal: number, format: number, type: number, data: Float32Array | null, filter: number) => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    textures.push(t);
    return t;
  };
  const target = (...tx: WebGLTexture[]): Target => {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    tx.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    gl.drawBuffers(tx.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    buffers.push(f);
    return { f, tx };
  };

  const sim = program(QUAD, SIM), dots = program(DOT_VS, DOT_FS), glow = program(QUAD, GLOW);
  const advect = program(QUAD, ADVECT), pressure = program(QUAD, PRESSURE), projectV = program(QUAD, PROJECT_V);
  const vao = gl.createVertexArray();

  // Particle state: two ping-ponged pairs of (position, velocity) textures.
  const side = Math.ceil(Math.sqrt(opt.count));
  let count = opt.count;
  const homeData = new Float32Array(side * side * 4);
  for (let i = 0; i < side * side; i++) {
    const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 0.4;
    homeData.set([Math.cos(a) * r, Math.random() - 0.5, Math.sin(a) * r, Math.random()], i * 4);
  }
  const PF = full ? gl.RGBA32F : gl.RGBA16F;
  const ptex = (d: Float32Array | null) => tex(side, side, PF, gl.RGBA, gl.FLOAT, d, gl.NEAREST);
  const home = ptex(homeData);
  let A = target(ptex(homeData), ptex(new Float32Array(side * side * 4)));
  let B = target(ptex(null), ptex(null));

  // Fluid grid
  const FH = 96;
  let FW = 0;
  let V0!: Target, V1!: Target, P0!: Target, P1!: Target;
  const fluidGrid = (aspect: number) => {
    const w = Math.max(32, Math.min(256, Math.round(FH * aspect)));
    if (V0 && w === FW) return;
    if (V0) for (const t of [V0, V1, P0, P1]) { gl.deleteFramebuffer(t.f); gl.deleteTexture(t.tx[0]); }
    FW = w;
    [V0, V1, P0, P1] = Array.from({ length: 4 }, () => target(tex(FW, FH, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, gl.LINEAR)));
  };

  const field = tex(FR, FY, gl.RGBA16F, gl.RGBA, gl.FLOAT, buildField(), gl.LINEAR);
  let burst = [0, 0, 0, 0];

  let W = 1, H = 1, dpr = 1, anchor: Rect | null = null, time = 0, raf = 0, last = 0;
  const ptr = { x: -9, y: -9, lx: -9, ly: -9 };

  const resize = () => {
    const b = canvas.getBoundingClientRect();
    if (!b.width || !b.height) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = b.width; H = b.height;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    fluidGrid(W / H);
  };
  /** The box the drop is centred in, or null for the whole canvas. */
  const setAnchor = (rect: Rect | null) => { anchor = rect; };
  const placement = () => {
    const a = anchor || { x: 0, y: 0, width: W, height: H };
    const size = Math.min(a.width / 0.58, a.height); // the drop is about half as wide as it is tall
    return {
      size,
      uCenter: [((a.x + a.width / 2) / W) * 2 - 1, 1 - ((a.y + a.height / 2) / H) * 2],
      uScale: [(size / W) * 2, (size / H) * 2],
    };
  };
  /** Pass null when the pointer leaves. */
  const setPointer = (x: number | null, y = 0) => {
    if (x === null) { ptr.x = ptr.lx = -9; return; }
    const nx = x / W, ny = 1 - y / H;
    if (ptr.x < -5) { ptr.lx = nx; ptr.ly = ny; }
    ptr.x = nx; ptr.y = ny;
  };

  /** Whether a point is on the drop. */
  const hits = (x: number, y: number) => {
    const { uCenter: c, uScale: k } = placement();
    return Math.abs(((x / W) * 2 - 1 - c[0]) / k[0]) < 0.29 && Math.abs((1 - (y / H) * 2 - c[1]) / k[1]) < 0.47;
  };
  /** Bursts the drop outwards from a point; it then re-forms. */
  const splash = (x: number, y: number) => {
    const { uCenter: c, uScale: k } = placement();
    burst = [((x / W) * 2 - 1 - c[0]) / k[0], (1 - (y / H) * 2 - c[1]) / k[1], opt.splash, 0];
  };

  const pass = (prog: Program, to: WebGLFramebuffer, w: number, h: number, values: Record<string, Uniform>) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to);
    gl.viewport(0, 0, w, h);
    use(prog, values);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };

  const step = (dt: number, fluid = true) => {
    time += dt;
    const n = Math.min(3, dt * 60), aspect = W / H, px = [1 / FW, 1 / FH];
    gl.bindVertexArray(vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);

    const place = placement();
    if (fluid) {
      const clampV = (v: number) => Math.max(-2.5, Math.min(2.5, v));
      const pv = ptr.x < -5 ? [0, 0] : [clampV(((ptr.x - ptr.lx) * aspect) / dt), clampV((ptr.y - ptr.ly) / dt)];
      ptr.lx = ptr.x; ptr.ly = ptr.y;
      pass(advect, V1.f, FW, FH, { tV: V0.tx[0], uDt: dt, uAspect: aspect, uFade: Math.pow(0.95, n), uPtr: [ptr.x, ptr.y, (place.size / H) * 0.13, 0], uPtrVel: pv });
      [V0, V1] = [V1, V0];
      for (let i = 0; i < 6; i++) {
        pass(pressure, P1.f, FW, FH, { tV: V0.tx[0], tP: P0.tx[0], uPx: px });
        [P0, P1] = [P1, P0];
      }
      pass(projectV, V1.f, FW, FH, { tV: V0.tx[0], tP: P0.tx[0], uPx: px });
      [V0, V1] = [V1, V0];
    }

    pass(sim, B.f, side, side, {
      tPos: A.tx[0], tVel: A.tx[1], tHome: home, tFluid: V0.tx[0], tField: field,
      uTime: time, uStep: n, uPull: opt.fieldPull, uSpring: opt.homeSpring,
      uNoise: opt.noise, uFriction: opt.friction, uPush: opt.pointerPush, uBurst: burst,
      uCenter: place.uCenter, uScale: place.uScale,
    });
    [A, B] = [B, A];
    burst = [0, 0, 0, 0];
  };

  const draw = () => {
    const place = placement();
    gl.bindVertexArray(vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    use(glow, { uTime: time, uCenter: place.uCenter, uScale: place.uScale, uMid: rgb(opt.mid) });
    gl.disable(gl.DEPTH_TEST);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.DEPTH_TEST);
    use(dots, {
      tPos: A.tx[0], tVel: A.tx[1], uSide: side, uDot: place.size * dpr * opt.dotSize * Math.sqrt(opt.count / count),
      uCenter: place.uCenter, uScale: place.uScale, uView: [W, H], uTime: time,
      uDark: rgb(opt.dark), uMid: rgb(opt.mid), uLite: rgb(opt.light), uFast: rgb(opt.fast),
    });
    gl.drawArrays(gl.POINTS, 0, count);
  };

  // Drops the particle count when frames stay slow.
  let slow = 0;
  const loop = (now: number) => {
    const raw = (now - last) / 1000;
    last = now;
    slow = raw > 0.028 && raw < 0.25 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 45 && count > 20000) { count = Math.max(20000, Math.round(count * 0.65)); slow = 0; }
    step(Math.min(0.04, Math.max(0.004, raw)));
    draw();
    raf = requestAnimationFrame(loop);
  };

  resize();

  return {
    hits, splash, setAnchor, setPointer, resize,
    /** Runs the drop forward without drawing, so it is already formed when first shown. */
    settle(frames: number) { for (let i = 0; i < frames; i++) step(1 / 60, false); },
    render: draw,
    start() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop); } },
    stop() { cancelAnimationFrame(raf); raf = 0; },
    destroy() {
      cancelAnimationFrame(raf);
      raf = 0;
      textures.forEach((t) => gl.deleteTexture(t));
      buffers.forEach((f) => gl.deleteFramebuffer(f));
      programs.forEach((p) => gl.deleteProgram(p));
      gl.deleteVertexArray(vao);
    },
  };
}
