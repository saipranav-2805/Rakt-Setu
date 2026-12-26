import { useEffect, useRef } from 'react';

/**
 * The 2D version of the blood drop, for browsers without WebGL2. BloodDrop.tsx loads it when needed.
 *
 * - Slow waves roll through the whole body, so neighbouring particles move together like liquid.
 * - A band of light drifts across the surface; the rim stays deep red, so the drop reads as round.
 * - Now and then a bead gathers at the bottom, falls, and leaves a ripple. Fine mist orbits the drop.
 * - The pointer parts the surface; a click or tap bursts it, and it flows back together.
 *
 * Movement is timed in seconds rather than frames, so it runs at the same speed on every screen. On
 * a slow device the particle count is reduced. It pauses off screen, and people who prefer reduced
 * motion get a still drop.
 */

// Deep rim, body, light, then near-white glints.
const SHADES = ['#8E0A1F', '#B81429', '#D8213A', '#F0304A', '#FF5767', '#FF98A3', '#FFE9EC'];
const GLOW = '255, 59, 78';
const MAX_PARTICLES = 6500;
const MIN_PARTICLES = 1200;
const MIST = 150;
const BEAD_EVERY_S = 3.4;

interface Particle {
  hx: number;
  hy: number;
  /** Position relative to the body's centre, in radii. */
  nx: number;
  ny: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  shade: number;
  /** Seconds left flying after a burst. */
  free: number;
  jitter: number;
}

interface Mote {
  angle: number;
  dist: number;
  speed: number;
  r: number;
  phase: number;
}

interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

export interface BloodDropProps {
  className?: string;
  /** Element whose box the drop is centred in. Lets the canvas be much larger than the drop. */
  anchorSelector?: string;
  /** Elements particles must never be drawn over (headline, text, buttons). */
  avoidSelector?: string;
}

export default function BloodDropCanvas({ className = '', anchorSelector, avoidSelector }: BloodDropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scope = (canvas.closest('section') as HTMLElement | null) ?? document.body;

    let particles: Particle[] = [];
    let motes: Mote[] = [];
    let avoid: Box[] = [];
    let width = 0;
    let height = 0;
    let cx = 0;
    let cy = 0;
    let R = 100;
    let budget = MAX_PARTICLES;
    let inside: (x: number, y: number) => boolean = () => false;

    let frame = 0;
    let running = false;
    let onScreen = true;
    let last = 0;
    let time = 0;
    let sinceMeasure = 0;
    let costMs = 0;
    let costFrames = 0;

    const pointer = { x: 0, y: 0, tx: 0, ty: 0, strength: 0, active: false };
    const bead = { age: 0, y: 0, vy: 0, falling: false, ripple: -1 };

    const measureAvoid = () => {
      if (!avoidSelector) return;
      const c = canvas.getBoundingClientRect();
      const pad = 14;
      avoid = Array.from(scope.querySelectorAll<HTMLElement>(avoidSelector)).map((el) => {
        const r = el.getBoundingClientRect();
        return { l: r.left - c.left - pad, t: r.top - c.top - pad, r: r.right - c.left + pad, b: r.bottom - c.top + pad };
      });
    };

    /** 1 in the open, falling to 0 at text and at the canvas edge. */
    const clearance = (x: number, y: number) => {
      const edge = Math.min(x, y, width - x, height - y);
      if (edge <= 0) return 0;
      let k = Math.min(1, edge / 48);
      for (const a of avoid) {
        const d = Math.hypot(Math.max(a.l - x, 0, x - a.r), Math.max(a.t - y, 0, y - a.b));
        if (d === 0) return 0;
        if (d < 36) k = Math.min(k, d / 36);
      }
      return k;
    };

    const build = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      width = rect.width;
      height = rect.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const a = (anchorSelector ? scope.querySelector<HTMLElement>(anchorSelector) : null)?.getBoundingClientRect() ?? rect;
      R = Math.min(a.width * 0.31, a.height * 0.215);
      cx = a.left - rect.left + a.width / 2;
      cy = a.top - rect.top + a.height * 0.6;

      // The outline: a round body and two curves that pinch into a soft tip.
      const tipY = cy - R * 2.45;
      const off = document.createElement('canvas');
      off.width = Math.ceil(R * 2 + 4);
      off.height = Math.ceil(R * 3.45 + 4);
      const ox = cx - off.width / 2;
      const oy = tipY - 2;
      const g = off.getContext('2d', { willReadFrequently: true });
      if (!g) return;
      g.translate(-ox, -oy);
      g.beginPath();
      g.moveTo(cx, tipY);
      g.bezierCurveTo(cx + R * 0.08, tipY + R * 0.7, cx + R, cy - R * 1.05, cx + R, cy);
      g.arc(cx, cy, R, 0, Math.PI);
      g.bezierCurveTo(cx - R, cy - R * 1.05, cx - R * 0.08, tipY + R * 0.7, cx, tipY);
      g.fill();
      const alpha = g.getImageData(0, 0, off.width, off.height).data;
      inside = (x, y) => {
        const px = Math.floor(x - ox);
        const py = Math.floor(y - oy);
        return px >= 0 && py >= 0 && px < off.width && py < off.height && alpha[(py * off.width + px) * 4 + 3] > 128;
      };

      const gap = Math.max(2.1, Math.sqrt((Math.PI * R * R * 1.5) / budget));
      const next: Particle[] = [];
      let row = 0;
      // Offset rows pack evenly, which looks smoother than a square grid.
      for (let y = tipY; y < cy + R; y += gap * 0.87, row++) {
        for (let x = cx - R + (row % 2) * gap * 0.5; x < cx + R; x += gap) {
          const hx = x + (Math.random() - 0.5) * gap * 0.55;
          const hy = y + (Math.random() - 0.5) * gap * 0.55;
          if (!inside(hx, hy)) continue;
          const nx = (hx - cx) / R;
          const ny = (hy - cy) / R;
          const len = Math.hypot(nx, ny) || 1;
          const light = -nx * 0.55 - ny * 0.4;
          // 0 at the edge, 1 well inside.
          let depth = 0;
          while (depth < 6 && inside(hx + (nx / len) * R * 0.05 * (depth + 1), hy + (ny / len) * R * 0.05 * (depth + 1))) depth++;
          depth /= 6;

          // A curved streak of light down the upper left, following the outline.
          const streak = Math.exp(-(((Math.hypot(nx, ny * 0.92) - 0.7) / 0.1) ** 2)) * Math.exp(-(((Math.atan2(-ny, -nx) - 0.45) / 0.42) ** 2));
          const level = 1.75 + light * 1.7 - (1 - depth) * (light > 0.2 ? 0.6 : 1.7) + streak * 3.4;
          // Neighbouring shades mix at random, so one blends into the next without a visible line.
          const shade = Math.max(0, Math.min(6, Math.round(level + (Math.random() - 0.5) * 0.9)));

          next.push({ hx, hy, nx, ny, x: hx, y: hy, vx: 0, vy: 0, r: gap * (0.52 + Math.random() * 0.12), shade, free: 0, jitter: Math.random() });
        }
      }
      particles = next;
      motes = Array.from({ length: MIST }, () => ({
        angle: Math.random() * Math.PI * 2,
        dist: 1.25 + Math.random() ** 1.6 * 1.5,
        speed: (0.05 + Math.random() * 0.12) * (Math.random() < 0.85 ? 1 : -1),
        r: 0.6 + Math.random() * 1.3,
        phase: Math.random() * Math.PI * 2
      }));
      measureAvoid();
    };

    const update = (dt: number) => {
      const s = dt * 60; // forces below are per sixtieth of a second
      const drag = Math.pow(0.87, s);
      const airDrag = Math.pow(0.985, s);
      const reach = Math.max(60, R * 0.8);

      // The push follows the pointer softly and fades in and out, so the surface never snaps.
      const follow = 1 - Math.pow(0.0005, dt);
      pointer.x += (pointer.tx - pointer.x) * follow;
      pointer.y += (pointer.ty - pointer.y) * follow;
      pointer.strength += ((pointer.active ? 1 : 0) - pointer.strength) * (1 - Math.pow(0.01, dt));

      const amp = R * 0.026;
      const sway = Math.sin(time * 0.7) * R * 0.014;
      for (const p of particles) {
        if (p.free > 0) {
          p.vy += 0.3 * s;
          p.vx *= airDrag;
          p.vy *= airDrag;
          p.free -= dt;
        } else {
          if (pointer.strength > 0.02) {
            const dx = p.x - pointer.x;
            const dy = p.y - pointer.y;
            const d = Math.hypot(dx, dy) || 1;
            if (d < reach) {
              const f = (1 - d / reach) ** 2 * 2.6 * pointer.strength * s;
              p.vx += (dx / d) * f;
              p.vy += (dy / d) * f;
            }
          }
          // Two slow waves crossing the body. The tip sways more than the heavy base.
          const lean = sway * (1 - p.ny);
          const tx = p.hx + lean + Math.sin(time * 1.15 + p.ny * 2.6) * amp + Math.sin(time * 0.6 + p.nx * 3.1) * amp * 0.5;
          const ty = p.hy + Math.cos(time * 0.95 + p.nx * 2.4) * amp;
          const ax = tx - p.x;
          const ay = ty - p.y;
          const k = (Math.abs(ax) + Math.abs(ay) > 40 ? 0.016 + p.jitter * 0.01 : 0.034) * s;
          p.vx = (p.vx + ax * k) * drag;
          p.vy = (p.vy + ay * k) * drag;
        }
        p.x += p.vx * s;
        p.y += p.vy * s;
      }

      bead.age += dt;
      if (bead.falling) {
        bead.vy += 900 * dt;
        bead.y += bead.vy * dt;
        if (bead.y > R * 0.95) {
          bead.falling = false;
          bead.age = 0;
          bead.ripple = 0;
        }
      } else if (bead.age > BEAD_EVERY_S) {
        bead.falling = true;
        bead.vy = 0;
        bead.y = 0;
      }
      if (bead.ripple >= 0) bead.ripple = bead.ripple > 1 ? -1 : bead.ripple + dt / 1.5;
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);

      const glow = ctx.createRadialGradient(cx, cy - R * 0.3, R * 0.4, cx, cy - R * 0.3, R * 2.3);
      glow.addColorStop(0, `rgba(${GLOW}, ${0.17 + Math.sin(time * 0.9) * 0.03})`);
      glow.addColorStop(1, `rgba(${GLOW}, 0)`);
      ctx.fillStyle = glow;
      ctx.fillRect(cx - R * 2.3, cy - R * 2.6, R * 4.6, R * 4.6);

      ctx.fillStyle = '#FF7C88';
      for (const m of motes) {
        const angle = m.angle + time * m.speed;
        const x = cx + Math.cos(angle) * m.dist * R;
        const y = cy - R * 0.4 + Math.sin(angle) * m.dist * R * 0.95 + Math.sin(time * 0.8 + m.phase) * 4;
        const alpha = (0.28 + Math.sin(time * 1.3 + m.phase) * 0.2) * clearance(x, y);
        if (alpha < 0.02) continue;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(x, y, m.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // One path per shade keeps the number of fill calls tiny.
      const band = ((time * 0.16) % 1.6) * 3.4 - 2.6;
      const paths = SHADES.map(() => new Path2D());
      for (const p of particles) {
        if (p.free > 0) continue;
        const lit = Math.abs(p.nx + p.ny * 0.55 - band) < 0.17 && p.shade > 0 && p.shade < 5 ? 1 : 0;
        const path = paths[p.shade + lit];
        path.moveTo(p.x + p.r, p.y);
        path.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      }
      paths.forEach((path, i) => {
        ctx.fillStyle = SHADES[i];
        ctx.fill(path);
      });

      // Flying droplets stretch with speed and thin out before they reach any text.
      for (const p of particles) {
        if (p.free <= 0) continue;
        const travel = 1 - Math.max(0, Math.hypot(p.x - p.hx, p.y - p.hy) - R * 0.8) / (R * 1.6);
        const alpha = Math.max(0, travel) * clearance(p.x, p.y);
        if (alpha <= 0.02) continue;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = SHADES[Math.max(2, p.shade)];
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.r * (1 + Math.min(1.4, Math.hypot(p.vx, p.vy) * 0.08)), p.r * 0.85, Math.atan2(p.vy, p.vx), 0, Math.PI * 2);
        ctx.fill();
      }

      const base = cy + R;
      if (!reduceMotion) {
        const size = R * 0.055;
        const grow = bead.falling ? 1 : Math.max(0, Math.min(1, (bead.age - BEAD_EVERY_S + 1.3) / 1.3));
        const y = base + (bead.falling ? bead.y + size : size * (grow * 2 - 1));
        const fade = clearance(cx, y);
        if (grow > 0 && fade > 0) {
          ctx.globalAlpha = fade;
          ctx.fillStyle = SHADES[2];
          ctx.beginPath();
          ctx.ellipse(cx, y, size * grow * (bead.falling ? 0.85 : 1), size * grow * (bead.falling ? 1.35 : 1.1), 0, 0, Math.PI * 2);
          ctx.fill();
        }
        if (bead.ripple >= 0) {
          ctx.strokeStyle = SHADES[4];
          ctx.lineWidth = 1.5;
          for (const lag of [0, 0.22]) {
            const t = Math.min(1, bead.ripple - lag);
            if (t <= 0) continue;
            ctx.globalAlpha = (1 - t) * 0.55 * clearance(cx, base + R * 0.95);
            ctx.beginPath();
            ctx.ellipse(cx, base + R * 0.95, R * (0.1 + t * 0.75), R * (0.02 + t * 0.13), 0, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      }
      ctx.globalAlpha = 1;
    };

    const loop = (now: number) => {
      if (!running) return;
      const dt = Math.min(0.04, Math.max(0.001, (now - last) / 1000));
      last = now;
      time += dt;
      sinceMeasure += dt;
      if (sinceMeasure > 1.5) {
        sinceMeasure = 0;
        measureAvoid(); // text can reflow when fonts load
      }
      const began = performance.now();
      update(dt);
      draw();
      costMs += performance.now() - began;
      costFrames += 1;
      if (costFrames === 90) {
        if (costMs / costFrames > 7 && budget > MIN_PARTICLES) {
          budget = Math.max(MIN_PARTICLES, Math.round(budget * 0.6));
          build();
        }
        costMs = 0;
        costFrames = 0;
      }
      frame = requestAnimationFrame(loop);
    };

    const start = () => {
      cancelAnimationFrame(frame);
      running = onScreen && document.visibilityState === 'visible' && !reduceMotion;
      if (running) {
        last = performance.now();
        frame = requestAnimationFrame(loop);
      } else draw();
    };

    const burst = (x: number, y: number) => {
      for (const p of particles) {
        const dx = p.x - x;
        const dy = p.y - y;
        const d = Math.hypot(dx, dy) || 1;
        const force = (4.2 * (1 - Math.min(1, d / (R * 3.4))) + 1) * (0.7 + Math.random() * 0.6);
        p.vx = (dx / d) * force + (Math.random() - 0.5) * 1.6;
        p.vy = (dy / d) * force - 1.6 - Math.random() * 1.6;
        // The nearest particles come back first, so the drop re-forms from the inside out.
        p.free = 0.25 + Math.min(1, d / (R * 2.5)) * 0.4 + Math.random() * 0.15;
      }
    };

    const local = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const near = (x: number, y: number) => {
      const m = Math.max(10, R * 0.12);
      return inside(x, y) || inside(x + m, y) || inside(x - m, y) || inside(x, y + m) || inside(x, y - m);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const { x, y } = local(e);
      if (!pointer.active && pointer.strength < 0.05) {
        pointer.x = x;
        pointer.y = y;
      }
      pointer.tx = x;
      pointer.ty = y;
      pointer.active = true;
      canvas.style.cursor = near(x, y) ? 'pointer' : '';
    };
    const onLeave = () => {
      pointer.active = false;
    };
    const onDown = (e: PointerEvent) => {
      const { x, y } = local(e);
      if (!reduceMotion && near(x, y)) burst(x, y);
    };

    build();
    start();

    const resizeObserver = new ResizeObserver(() => {
      const rect = canvas.getBoundingClientRect();
      if (Math.abs(rect.width - width) < 1 && Math.abs(rect.height - height) < 1) return;
      build();
      if (!running) draw();
    });
    resizeObserver.observe(canvas);
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      start();
    });
    visibilityObserver.observe(canvas);
    document.addEventListener('visibilitychange', start);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('pointerdown', onDown);

    return () => {
      running = false;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      document.removeEventListener('visibilitychange', start);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerdown', onDown);
    };
  }, [anchorSelector, avoidSelector]);

  return <canvas ref={canvasRef} aria-hidden="true" className={`block w-full touch-pan-y ${className}`} />;
}
