/**
 * The blood drop: a few thousand flat dots and nothing else. BloodDrop.tsx draws it on the home page.
 *
 * Lengths are fractions of the drop's box, with y pointing up and the origin near the middle of the drop.
 * The drop falls in, lands on a soft bounce and then keeps gently moving: every dot drifts around its home
 * inside the outline. The cursor parts the dots as it moves through them, and draws the loose particles
 * around the drop towards it. It never moves the drop as a whole, and clicks do nothing.
 */

type Point = [number, number];

/* ---------- shape ---------- */

const TIP = 0.45;
const BASE = -0.41;

/** Right-hand edge from tip to base: [half width, height]. */
const EDGE: Point[] = (() => {
  const key: Point[] = [
    [0, 0], [2.2, 6], [4.2, 12], [8.6, 24], [13.2, 36], [18, 48], [23.2, 60], [28.9, 72], [35, 84],
    [41.7, 96], [48.6, 108], [55.1, 120], [61, 132], [66.3, 144], [70.3, 156], [72.4, 166], [73, 172]
  ];
  const k = key.map(([w, y]): Point => [(w / 245) * 0.86, TIP - (y / 245) * 0.86]);
  const out: Point[] = [];
  for (let i = 0; i < k.length - 1; i++) {
    const a = k[Math.max(0, i - 1)], b = k[i], c = k[i + 1], d = k[Math.min(k.length - 1, i + 2)];
    for (let j = 0; j < 6; j++) {
      const t = j / 6;
      const at = (n: 0 | 1) =>
        0.5 * (2 * b[n] + (c[n] - a[n]) * t + (2 * a[n] - 5 * b[n] + 4 * c[n] - d[n]) * t * t + (3 * b[n] - a[n] - 3 * c[n] + d[n]) * t * t * t);
      out.push([at(0), at(1)]);
    }
  }
  const [r, cy] = k[k.length - 1];
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 0.5;
    out.push([Math.cos(a) * r, cy - Math.sin(a) * r]);
  }
  return out;
})();

export const OUTLINE_PATH = `M${[...EDGE, ...[...EDGE].reverse().map(([x, y]): Point => [-x, y])].map(([x, y]) => `${x.toFixed(4)} ${(-y).toFixed(4)}`).join('L')}Z`;

/** Half width at a height. */
const ROWS = 512;
const PROFILE = (() => {
  const w = new Float32Array(ROWS + 1);
  for (let i = 0, k = 0; i <= ROWS; i++) {
    const y = TIP - (i / ROWS) * (TIP - BASE);
    while (k < EDGE.length - 2 && EDGE[k + 1][1] > y) k++;
    const [ax, ay] = EDGE[k], [bx, by] = EDGE[k + 1];
    w[i] = Math.max(0, ax + (bx - ax) * Math.min(1, (ay - y) / (ay - by || 1)));
  }
  return w;
})();
const halfWidth = (y: number) => {
  const i = ((TIP - y) / (TIP - BASE)) * ROWS;
  if (i <= 0 || i >= ROWS) return 0;
  const k = i | 0;
  return PROFILE[k] + (PROFILE[k + 1] - PROFILE[k]) * (i - k);
};

/** Dots spread through the shape so that no two sit closer than `gap`, returned in random order. */
function fill(gap: number): Point[] {
  const cell = gap / Math.SQRT2;
  const cols = Math.ceil(0.7 / cell), rows = Math.ceil(1 / cell);
  const grid = new Int32Array(cols * rows).fill(-1);
  const pts: Point[] = [];
  const column = (x: number) => Math.floor((x + 0.35) / cell), row = (y: number) => Math.floor((y + 0.5) / cell);
  const clear = (x: number, y: number) => {
    const cx = column(x), cy = row(y);
    for (let j = Math.max(0, cy - 2); j <= Math.min(rows - 1, cy + 2); j++)
      for (let i = Math.max(0, cx - 2); i <= Math.min(cols - 1, cx + 2); i++) {
        const p = pts[grid[j * cols + i]];
        if (p && (p[0] - x) ** 2 + (p[1] - y) ** 2 < gap * gap) return false;
      }
    return true;
  };
  const add = (x: number, y: number) => {
    grid[row(y) * cols + column(x)] = pts.length;
    pts.push([x, y]);
  };
  add(0, -0.15);
  for (let y = TIP - gap * 0.6; halfWidth(y) < gap; y -= gap) add(0, y); // the point itself is too thin to fill by chance
  const inset = gap * 0.22;
  for (let i = 0; i < pts.length; i++) {
    for (let k = 0; k < 16; k++) {
      const a = Math.random() * Math.PI * 2, r = gap * (1 + Math.random() * 0.3);
      const x = pts[i][0] + Math.cos(a) * r, y = pts[i][1] + Math.sin(a) * r;
      if (y > BASE + inset && y < TIP && Math.abs(x) < halfWidth(y) - inset && clear(x, y)) add(x, y);
    }
  }
  for (let i = pts.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [pts[i], pts[j]] = [pts[j], pts[i]];
  }
  return pts;
}

/* ---------- shaders ---------- */

const HEAD = '#version 300 es\nprecision highp float;\n';

/** Moves the drop as one soft body and turns its own units into the screen's. */
const PLACE = `
uniform vec2 uCentre, uView, uBody; uniform float uSize, uStretch, uLean;
vec4 place(vec2 p){
  float up = p.y + .15;
  p = vec2(p.x / sqrt(max(.4, 1. + uStretch)), -.15 + up * (1. + uStretch));
  p.x += uLean * (p.y + .41) * (.3 + .85 * (p.y + .41));     // the tip trails behind the heavy base
  p += uBody;
  vec2 px = uCentre + vec2(p.x, -p.y) * uSize;
  return vec4(px / uView * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
}`;

const DOT_VS = HEAD + PLACE + `
layout(location=0) in vec4 aHome;   // x, y, across (-1..1), random
layout(location=1) in vec2 aMore;   // distance in from the edge, random
layout(location=2) in vec3 aMove;   // offset x, y, energy
uniform float uTime, uDot, uBeat, uFlash;
out vec3 vColour; out float vAlpha; out float vSoft;

const vec3 SHADE[7] = vec3[7](
  vec3(.490,.035,.118), vec3(.640,.067,.153), vec3(.780,.102,.200), vec3(.890,.165,.265),
  vec3(.970,.267,.353), vec3(1.,.520,.565), vec3(1.,.890,.900));

void main(){
  vec2 home = aHome.xy; float s = aHome.z, rnd = aHome.w, rnd2 = aMore.y, t = uTime;

  // Liquid: neighbours drift together, and each dot also circles its own spot.
  vec2 p = home + vec2(
    sin(home.y * 9. + t * 1.1) * .0062 + sin(home.y * 23. - home.x * 17. + t * 1.7) * .0030,
    cos(home.x * 8. + t * .9) * .0050 + cos(home.x * 19. + home.y * 13. - t * 1.4) * .0026);
  float turn = rnd * 40. + t * (.7 + rnd2);
  p += vec2(cos(turn), sin(turn)) * .0021;

  // A few dots at a time lift away from the drop and sink back.
  float lift = 0.;
  if (rnd2 < .05) { float ph = fract(t * .085 + rnd2 * 61.); if (ph < .42) lift = sin(ph / .42 * 3.14159); }
  if (lift > 0.) {
    vec2 away = normalize(vec2(s, (home.y + .14) * 1.3) + vec2(.0001));
    p += away * lift * (.025 + rnd * .065) + vec2(sin(t * 2. + rnd * 30.), cos(t * 1.7 + rnd * 20.)) * .014 * lift;
  }

  p = vec2(0., -.12) + (p - vec2(0., -.12)) * (1. + uBeat);
  float energy = aMove.z;
  p += aMove.xy;
  gl_Position = place(p);

  // Flat two-dimensional shading: lighter towards the upper left, darker along the far edge.
  float h = (home.y + .41) / .86;
  float edge = 1. - smoothstep(0., .065, aMore.x);
  float level = 2.15 - s * 1.15 + (h - .42) * 1.1 - edge * (s > -.1 ? 1.35 : .55);
  // A curved stroke of light that follows the outline, and a short one above it.
  vec2 round = home - vec2(0., -.154);
  float turnTo = atan(round.y, round.x), far = length(round) - .198;
  float angle = mod(turnTo + 6.28318, 6.28318);                     // 3.14 points left, 4.71 down
  float arc = exp(-pow(far / .0165, 2.)) * exp(-pow((angle - 3.62) / .56, 4.));
  float dot2 = exp(-dot(home - vec2(-.186, -.077), home - vec2(-.186, -.077)) / .0003);
  level += (sin(home.y * 9. + s * 1.6 + t * .9) * .6 + sin(home.y * 5. - s * 2.2 + t * .55) * .4) * .42;
  level += (rnd - .5) * 1.15;
  level = mix(level, 5.7 + (rnd - .5) * 1.3, clamp(max(arc, dot2) * 1.2, 0., 1.));
  vec3 col = SHADE[int(clamp(floor(level + .5), 0., 6.))];

  // Dots thrown about by the landing turn pale for a moment.
  col = mix(col, vec3(1., .46, .53), smoothstep(.08, .7, energy));
  col = mix(col, vec3(1., .86, .87), smoothstep(.62, 1., energy) * .75);
  col = mix(col, vec3(1., .80, .82), uFlash * .28 * rnd);

  float size = uDot * (.74 + rnd2 * .52) * (1. + .45 * energy) * (1. - .3 * lift);
  gl_PointSize = size;
  vSoft = clamp(1.7 / size, .05, .8);
  vColour = col;
  vAlpha = 1. - .45 * lift;
}`;
const DOT_FS = HEAD + `
in vec3 vColour; in float vAlpha; in float vSoft; out vec4 o;
void main(){
  float a = (1. - smoothstep(1. - vSoft, 1., length(gl_PointCoord * 2. - 1.))) * vAlpha;
  if (a < .01) discard;
  o = vec4(vColour * a, a);
}`;

/** Loose motes in the air around the drop. */
const MOTE_VS = HEAD + PLACE + `
layout(location=0) in vec4 aBit;    // x, y, size in pixels, opacity
out float vA;
void main(){
  vec2 px = uCentre + vec2(aBit.x, -aBit.y) * uSize;
  gl_Position = vec4(px / uView * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
  gl_PointSize = aBit.z; vA = aBit.w;
}`;
const MOTE_FS = HEAD + `
in float vA; out vec4 o;
void main(){
  float a = (1. - smoothstep(.3, 1., length(gl_PointCoord * 2. - 1.))) * vA;
  o = vec4(vec3(1., .56, .61) * a, a);
}`;

/** A faint glow behind the drop. */
const GLOW_VS = HEAD + 'out vec2 uv; void main(){ uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(uv * 2. - 1., 0., 1.); }';
const GLOW_FS = HEAD + `
in vec2 uv; out vec4 o; uniform vec2 uCentre, uView; uniform float uSize, uGlow;
float noise(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.547) - .5; }
void main(){
  vec2 p = (vec2(uv.x, 1. - uv.y) * uView - uCentre) / uSize; p.y = -p.y;
  float k = max(0., 1. - length((p - vec2(0., -.08)) / vec2(.54, .62)));
  float a = max(0., uGlow * k * k * (3. - 2. * k) + noise(gl_FragCoord.xy) / 200. * step(.001, k));
  o = vec4(vec3(1., .20, .30) * a, a);
}`;

/* ---------- scene ---------- */

export type Drop = NonNullable<ReturnType<typeof createDrop>>;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

interface DropOptions {
  /** Reduced motion: draw one calm frame at a time. */
  still?: boolean;
}

/** Returns null when the browser has no WebGL2. */
export function createDrop(canvas: HTMLCanvasElement, { still = false }: DropOptions = {}) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, premultipliedAlpha: true });
  if (!gl) return null;

  const program = (vs: string, fs: string) => {
    const p = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? 'Shader failed');
      gl.attachShader(p, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(p);
    const at = new Map<string, WebGLUniformLocation | null>();
    const loc = (name: string) => {
      if (!at.has(name)) at.set(name, gl.getUniformLocation(p, name));
      return at.get(name)!;
    };
    return { p, loc };
  };
  type Program = ReturnType<typeof program>;
  const dotP = program(DOT_VS, DOT_FS), moteP = program(MOTE_VS, MOTE_FS), glowP = program(GLOW_VS, GLOW_FS);

  const dotVao = gl.createVertexArray(), moteVao = gl.createVertexArray(), glowVao = gl.createVertexArray();
  const homeBuf = gl.createBuffer(), moveBuf = gl.createBuffer(), moteBuf = gl.createBuffer();
  const attrib = (i: number, n: number, stride: number, offset: number) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride * 4, offset * 4);
  };
  gl.bindVertexArray(dotVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, homeBuf);
  attrib(0, 4, 6, 0);
  attrib(1, 2, 6, 4);
  gl.bindBuffer(gl.ARRAY_BUFFER, moveBuf);
  attrib(2, 3, 3, 0);
  gl.bindVertexArray(moteVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, moteBuf);
  attrib(0, 4, 4, 0);

  let W = 1, H = 1, cx = 0, cy = 0, S = 0, dpr = 1;
  let count = 0, gap = 0, t = 0;
  let home = new Float32Array(0), shift = new Float32Array(0), speed = new Float32Array(0), move = new Float32Array(0);

  /* The drop as one soft body: height, stretch and lean, each with its own speed. */
  let phase: 'waiting' | 'falling' | 'landed' = still ? 'landed' : 'waiting';
  const body = { y: 0, vy: 0, q: 0, vq: 0, l: 0, vl: 0, flash: 0 };
  let sinceLanding = still ? 9 : 0;
  /** The cursor, and where it was at the last step. `k` eases in and out as it comes and goes. */
  const pointer = { x: 0, y: 0, px: 0, py: 0, k: 0, on: false };
  /** Seconds the cursor has been resting. */
  let stillFor = 0;
  /** Radius of the ring that runs up from the base on landing, or null when there is none. */
  let ring: number | null = null;
  let scrollKick = 0;

  const motes = Array.from({ length: 90 }, () => ({
    a: Math.random() * 6.28, d: 0.31 + Math.random() ** 1.5 * 0.2, v: (0.03 + Math.random() * 0.07) * (Math.random() < 0.8 ? 1 : -1),
    r: 0.9 + Math.random() * 1.4, p: Math.random() * 6.28, x: 0, y: 0, vx: 0, vy: 0
  }));
  const moteData = new Float32Array(motes.length * 4);

  const scatter = () => {
    const pts = fill(gap);
    count = pts.length;
    home = new Float32Array(count * 6);
    shift = new Float32Array(count * 2);
    speed = new Float32Array(count * 2);
    move = new Float32Array(count * 3);
    pts.forEach(([x, y], i) => {
      const w = Math.max(halfWidth(y), 1e-4);
      home.set([x, y, clamp(x / w, -1, 1), Math.random(), Math.max(0, Math.min(w - Math.abs(x), y - BASE)), Math.random()], i * 6);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, homeBuf);
    gl.bufferData(gl.ARRAY_BUFFER, home, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, moveBuf);
    gl.bufferData(gl.ARRAY_BUFFER, move, gl.DYNAMIC_DRAW);
  };

  const above = () => cy / S + 0.62; // just out of sight above the canvas

  const land = () => {
    phase = 'landed';
    sinceLanding = 0;
    body.vy = Math.max(body.vy, -1.9);
    body.vq = -4.4;
    body.flash = 1;
    // The lowest dots splash sideways on impact.
    for (let i = 0; i < count; i++) {
      const x = home[i * 6], y = home[i * 6 + 1];
      if (y > -0.22) continue;
      const near = (-0.22 - y) / 0.19, r = Math.random();
      speed[i * 2] += x * near * r * 0.085;
      speed[i * 2 + 1] += near * r * r * 0.008;
    }
    ring = 0;
  };

  const step = (dt: number) => {
    t += dt;
    const f = dt * 60;

    if (phase === 'falling') {
      body.vy -= 4.6 * dt;
      body.y += body.vy * dt;
      body.q += (Math.min(0.2, -body.vy * 0.062) - body.q) * (1 - Math.exp(-dt * 9));
      if (body.y <= 0) land();
    } else if (phase === 'landed') sinceLanding += dt;

    if (phase === 'landed') {
      body.flash *= Math.exp(-dt * 3.2);
      for (let k = 0; k < 4; k++) {
        const h = dt / 4;
        body.vy += (-150 * body.y - 11 * body.vy) * h;
        body.y += body.vy * h;
        body.vq += (-190 * (body.q - 0.008 * Math.sin(t * 1.35)) - 8.5 * body.vq) * h;
        body.q += body.vq * h;
        const lean = 0.05 * Math.sin(t * 0.75) + 0.022 * Math.sin(t * 1.31);
        body.vl += (-60 * (body.l - lean) - 7 * body.vl) * h;
        body.l += body.vl * h;
      }
    }

    pointer.k += ((pointer.on ? 1 : 0) - pointer.k) * (1 - Math.exp(-dt * (pointer.on ? 9 : 4)));
    // The cursor's path since the last step, so that a fast slide leaves no holes in its trail.
    // The dots ride on the body, so the path is measured from wherever the body is now.
    const ax = pointer.px, ay = pointer.py - body.y;
    let mx = pointer.x - pointer.px, my = pointer.y - pointer.py;
    const travel = Math.hypot(mx, my);
    if (travel > 0.5) {
      mx = 0;
      my = 0;
    }
    pointer.px = pointer.x;
    pointer.py = pointer.y;
    const len2 = mx * mx + my * my;
    const pace = Math.min(0.05, travel / Math.max(f, 0.5));
    const dragX = clamp(mx / f, -0.04, 0.04), dragY = clamp(my / f, -0.04, 0.04);
    const pressing = pointer.k > 0.01 && phase === 'landed';
    // A cursor at rest only dimples the drop. It parts the dots while it moves.
    stillFor = travel > 0.0015 ? 0 : stillFor + dt;
    const live = Math.max(0, 1 - stillFor / 0.7);
    const k = pointer.k * f, R = 0.125, R2 = R * R;
    if (ring !== null) {
      ring += dt * 0.8;
      if (ring >= 0.9) ring = null;
    }

    const drag = Math.pow(0.885, f), cool = Math.pow(0.9, f);
    const kick = scrollKick;
    scrollKick = 0;

    for (let i = 0; i < count; i++) {
      const j = i * 2, h = i * 6, rnd = home[h + 3];
      const x = home[h] + shift[j], y = home[h + 1] + shift[j + 1];
      let vx = speed[j], vy = speed[j + 1], energy = move[i * 3 + 2] * cool;
      if (pressing) {
        const u = len2 > 1e-9 ? clamp(((x - ax) * mx + (y - ay) * my) / len2, 0, 1) : 1;
        const dx = x - (ax + mx * u), dy = y - (ay + my * u), d2 = dx * dx + dy * dy;
        if (d2 < R2) {
          const d = Math.sqrt(d2) + 1e-4, w = (1 - d / R) ** 2, push = (0.0003 + 0.0014 * live + pace * 0.085) * w, turn = (0.0002 + 0.0009 * live) * w;
          // Out of the way, round the cursor, and along with it.
          vx += ((dx / d) * push - (dy / d) * turn + dragX * 0.16 * w) * k;
          vy += ((dy / d) * push + (dx / d) * turn + dragY * 0.16 * w) * k;
        }
      }
      if (ring !== null) {
        const dx = x, dy = y - BASE, d = Math.sqrt(dx * dx + dy * dy) + 0.001, near = (d - ring) / 0.042;
        if (near > -2.4 && near < 2.4) {
          const bell = Math.exp(-near * near), g = (0.0017 * bell) / (1 + ring * 2.2);
          // It pushes less on a dot the splash has already thrown far.
          const share = Math.max(0, 1 - Math.hypot(shift[j], shift[j + 1]) / 0.085) * f;
          vx += (dx / d) * g * share;
          vy += (dy / d) * g * share;
          const lit = bell * Math.max(0, 1 - ring / 0.75) * 0.646;
          if (lit > energy) energy = lit;
        }
      }
      if (kick) vy += kick * (0.02 + rnd * 0.09);

      const pull = 0.0095 + rnd * 0.012;
      vx = clamp((vx - shift[j] * pull * f) * drag, -0.017, 0.017);
      vy = clamp((vy - shift[j + 1] * pull * f) * drag, -0.017, 0.017);
      speed[j] = vx;
      speed[j + 1] = vy;
      shift[j] = clamp(shift[j] + vx * f, -0.24, 0.24);
      shift[j + 1] = clamp(shift[j + 1] + vy * f, -0.24, 0.24);

      const moved = Math.max(0, Math.abs(shift[j]) + Math.abs(shift[j + 1]) - 0.022) * 5.5 + Math.max(0, Math.abs(vx) + Math.abs(vy) - 0.002) * 34;
      const want = Math.min(1, moved);
      if (want > energy) energy += (want - energy) * 0.5;

      move[i * 3] = shift[j];
      move[i * 3 + 1] = shift[j + 1];
      move[i * 3 + 2] = energy;
    }

    // Motes orbit the drop. A nearby cursor draws them straight towards it.
    for (const m of motes) {
      const a = m.a + t * m.v, hx = Math.cos(a) * m.d, hy = -0.04 + Math.sin(a) * m.d * 1.05;
      let keep = 0.93;
      if (pointer.k > 0.01) {
        const dx = pointer.x - (hx + m.x), dy = pointer.y - (hy + m.y), d = Math.hypot(dx, dy) + 1e-3;
        if (d < 0.42) {
          // The pull fades out right at the cursor, so they gather there without jittering through it.
          const pull = (1 - d / 0.42) * Math.min(1, d / 0.1) * pointer.k * f * 0.0011;
          m.vx += (dx / d) * pull;
          m.vy += (dy / d) * pull;
          keep = 0.86;
        }
      }
      if (ring !== null) {
        const dx = hx + m.x, dy = hy + m.y - BASE, d = Math.hypot(dx, dy) + 1e-3, near = (d - ring) / 0.07;
        if (near > -2 && near < 2) {
          const g = Math.exp(-near * near) * 0.0017 * f * 0.5;
          m.vx += (dx / d) * g;
          m.vy += (dy / d) * g;
        }
      }
      m.vx = (m.vx - m.x * 0.006 * f) * Math.pow(keep, f);
      m.vy = (m.vy - m.y * 0.006 * f) * Math.pow(keep, f);
      m.x += m.vx * f;
      m.y += m.vy * f;
    }
  };

  const common = ({ p, loc }: Program) => {
    gl.useProgram(p);
    gl.uniform2f(loc('uCentre'), cx, cy);
    gl.uniform2f(loc('uView'), W, H);
    gl.uniform2f(loc('uBody'), 0, body.y);
    gl.uniform1f(loc('uSize'), S);
    gl.uniform1f(loc('uStretch'), body.q);
    gl.uniform1f(loc('uLean'), body.l);
  };

  /** Dot diameter in pixels and the share of dots drawn, for a drop of this size. */
  const dotFor = (size: number) => Math.max(1.75, gap * size * 1.1) * dpr;
  const shareFor = (size: number) => clamp((size * gap / 2.3) ** 2, 0.24, 1);

  const render = () => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (phase === 'waiting' || !count) return;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    const settled = still ? 1 : Math.min(1, sinceLanding / 0.9);
    // Two quick thumps and a rest.
    const ph = (t * 0.32) % 1;
    const beat = still ? 0 : Math.exp(-(((ph - 0.09) / 0.05) ** 2)) + 0.55 * Math.exp(-(((ph - 0.27) / 0.05) ** 2));

    common(glowP);
    gl.uniform1f(glowP.loc('uGlow'), ((0.15 + 0.02 * Math.sin(t * 0.9)) * settled + 0.09 * body.flash + 0.05 * beat));
    gl.bindVertexArray(glowVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    motes.forEach((m, i) => {
      const a = m.a + t * m.v;
      moteData.set([Math.cos(a) * m.d + m.x, -0.04 + Math.sin(a) * m.d * 1.05 + m.y, m.r * 2 * dpr * clamp(S / 420, 0.55, 1), (0.3 + 0.17 * Math.sin(t * 1.1 + m.p)) * settled], i * 4);
    });
    gl.bindBuffer(gl.ARRAY_BUFFER, moteBuf);
    gl.bufferData(gl.ARRAY_BUFFER, moteData, gl.DYNAMIC_DRAW);
    common(moteP);
    gl.bindVertexArray(moteVao);
    gl.drawArrays(gl.POINTS, 0, motes.length);

    gl.bindBuffer(gl.ARRAY_BUFFER, moveBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, move);
    common(dotP);
    gl.uniform1f(dotP.loc('uTime'), t);
    gl.uniform1f(dotP.loc('uDot'), dotFor(S));
    gl.uniform1f(dotP.loc('uBeat'), beat * 0.016);
    gl.uniform1f(dotP.loc('uFlash'), body.flash);
    gl.bindVertexArray(dotVao);
    gl.drawArrays(gl.POINTS, 0, Math.round(count * shareFor(S)));
    gl.bindVertexArray(null);
  };

  return {
    /** The canvas size in CSS pixels. */
    size(width: number, height: number) {
      W = width;
      H = height;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    },
    /** The drop's centre and box size in canvas pixels. */
    place(x: number, y: number, size: number) {
      if (!count) {
        gap = clamp(3.5 / size, 0.0062, 0.0088);
        scatter();
      }
      cx = x;
      cy = y;
      S = size;
    },
    /** Drops in from above, once. */
    enter() {
      if (phase !== 'waiting') return;
      phase = 'falling';
      body.y = above();
      body.vy = -0.5;
    },
    step,
    render,
    /** Where the cursor is on the canvas, or null when it has left. */
    point(x: number | null, y = 0) {
      if (x === null) {
        pointer.on = false;
        return;
      }
      pointer.x = (x - cx) / S;
      pointer.y = -(y - cy) / S;
      // Coming back after being away must not draw a streak from where it left.
      if (!pointer.on && pointer.k < 0.05) {
        pointer.px = pointer.x;
        pointer.py = pointer.y;
      }
      pointer.on = true;
    },
    /** The page scrolled by this many pixels: the dots lag behind for a moment. */
    scrolled(dy: number) {
      if (S) scrollKick = clamp(scrollKick - dy / S / 6, -0.05, 0.05);
    },
    destroy() {
      for (const b of [homeBuf, moveBuf, moteBuf]) gl.deleteBuffer(b);
      for (const v of [dotVao, moteVao, glowVao]) gl.deleteVertexArray(v);
      for (const { p } of [dotP, moteP, glowP]) gl.deleteProgram(p);
    }
  };
}
