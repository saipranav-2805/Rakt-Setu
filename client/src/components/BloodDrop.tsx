import { useEffect, useRef } from 'react';

/**
 * A blood drop drawn from particles.
 *
 * - Shading is baked per particle from its position: a bright crescent of light on the upper left,
 *   deeper red toward the lower-right rim, and a few near-white glints, so the drop reads as round
 *   and wet rather than flat.
 * - The pointer pushes particles aside; displaced particles sag under a little gravity, so the
 *   surface looks like liquid being parted rather than pixels being shoved.
 * - A click or tap splashes the drop: particles fly out with an upward bias, fall under gravity,
 *   then flow back in a staggered order (nearest first) and re-form.
 *
 * Cost control: particle count is capped by area, particles are drawn in a few colour batches
 * (one fill per shade), device pixel ratio is capped at 2, the loop pauses off screen and drops
 * to every other frame once the drop is at rest. Reduced-motion users get a still drop.
 */

interface Particle {
  hx: number;
  hy: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  shade: number; // index into SHADES
  free: number; // frames left flying freely after a splash
  phase: number;
}

// Deep rim, body, light, then near-white glints. Ordered so batching is a simple loop.
const SHADES = ['#9E0B22', '#C8192E', '#E8283C', '#FF3B4E', '#FF6B78', '#FFB3BB', '#FFE9EC'];
const SPARK = '#F6E7E2';
const MAX_PARTICLES = 1500;

interface BloodDropProps {
  className?: string;
  /** Element whose box the drop is centred in. Lets the canvas be much larger than the drop. */
  anchorSelector?: string;
  /** Elements particles must never be drawn over (headline, text, buttons). */
  avoidSelector?: string;
}

interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}

export default function BloodDrop({ className = '', anchorSelector, avoidSelector }: BloodDropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let particles: Particle[] = [];
    let buckets: Particle[][] = SHADES.map(() => []);
    let width = 0;
    let height = 0;
    let frame = 0;
    let running = false;
    let visible = true;
    let tick = 0;
    let restFrames = 0;
    let centerX = 0;
    let centerY = 0;
    let dropR = 100;
    let avoid: Box[] = [];
    const scope = (canvas.closest('section') as HTMLElement | null) ?? document.body;

    // Boxes of nearby text, relative to the canvas, with a little breathing room. Text can reflow
    // when fonts load, so this is refreshed now and then as well as on resize.
    const measureAvoid = () => {
      if (!avoidSelector) return;
      const c = canvas.getBoundingClientRect();
      const pad = 14;
      avoid = Array.from(scope.querySelectorAll<HTMLElement>(avoidSelector)).map((el) => {
        const r = el.getBoundingClientRect();
        return { l: r.left - c.left - pad, t: r.top - c.top - pad, r: r.right - c.left + pad, b: r.bottom - c.top + pad };
      });
    };

    /** 1 well away from text, falling to 0 at its edge. */
    const textClearance = (x: number, y: number) => {
      let k = 1;
      for (const a of avoid) {
        const dx = Math.max(a.l - x, 0, x - a.r);
        const dy = Math.max(a.t - y, 0, y - a.b);
        const d = Math.hypot(dx, dy);
        if (d === 0) return 0;
        if (d < 28) k = Math.min(k, d / 28);
      }
      return k;
    };
    const pointer = { x: -1e4, y: -1e4, active: false };
    // True only on or just around the drop, so the large canvas does not catch stray clicks.
    let onDrop: (x: number, y: number) => boolean = () => false;

    const build = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      width = rect.width;
      height = rect.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Teardrop: a circle for the body and two cubic curves that pinch into a soft tip.
      // The canvas can be far larger than the drop (so splashes have room to fly); the drop is
      // centred in its anchor element when one is given.
      let ax = 0;
      let ay = 0;
      let aw = width;
      let ah = height;
      const anchor = anchorSelector ? scope.querySelector<HTMLElement>(anchorSelector) : null;
      if (anchor) {
        const ar = anchor.getBoundingClientRect();
        ax = ar.left - rect.left;
        ay = ar.top - rect.top;
        aw = ar.width;
        ah = ar.height;
      }
      const R = Math.min(aw * 0.3, ah * 0.2);
      const cx = ax + aw / 2;
      const cy = ay + ah * 0.62;
      dropR = R;
      const tipY = cy - R * 2.45;
      centerX = cx;
      centerY = cy - R * 0.3;

      const off = document.createElement('canvas');
      off.width = Math.ceil(width);
      off.height = Math.ceil(height);
      const g = off.getContext('2d');
      if (!g) return;
      g.beginPath();
      g.moveTo(cx, tipY);
      g.bezierCurveTo(cx + R * 0.08, tipY + R * 0.7, cx + R * 1.0, cy - R * 1.05, cx + R, cy);
      g.arc(cx, cy, R, 0, Math.PI);
      g.bezierCurveTo(cx - R * 1.0, cy - R * 1.05, cx - R * 0.08, tipY + R * 0.7, cx, tipY);
      g.closePath();
      g.fill();
      const alpha = g.getImageData(0, 0, off.width, off.height).data;
      const inside = (x: number, y: number) =>
        x >= 0 && y >= 0 && x < off.width && y < off.height && alpha[(Math.floor(y) * off.width + Math.floor(x)) * 4 + 3] > 128;

      const margin = Math.max(10, R * 0.12);
      onDrop = (x: number, y: number) =>
        inside(x, y) ||
        inside(x + margin, y) ||
        inside(x - margin, y) ||
        inside(x, y + margin) ||
        inside(x, y - margin);

      const area = Math.PI * R * R * 1.6;
      const step = Math.max(3.5, Math.sqrt(area / MAX_PARTICLES));
      const next: Particle[] = [];
      for (let y = 0; y < off.height; y += step) {
        for (let x = 0; x < off.width; x += step) {
          const jx = x + (Math.random() - 0.5) * step * 0.7;
          const jy = y + (Math.random() - 0.5) * step * 0.7;
          if (!inside(jx, jy)) continue;

          // Light comes from the upper left; work relative to the body centre.
          const nx = (jx - cx) / R;
          const ny = (jy - cy) / R;
          const light = -nx * 0.55 - ny * 0.45;
          const len = Math.hypot(nx, ny) || 1;
          const nearRim = !inside(jx + (nx / len) * R * 0.14, jy + (ny / len) * R * 0.14);

          let shade: number;
          if (nearRim && light < 0.2) shade = 0;
          else if (light < -0.35) shade = 1;
          else if (light < 0) shade = 2;
          else if (light < 0.35) shade = 3;
          else shade = 4;

          // Specular crescent and glints on the upper left of the body.
          const hx = nx + 0.42;
          const hy = ny + 0.38;
          const crescent = hx * hx * 3.4 + hy * hy * 1.6;
          if (crescent < 0.018) shade = 6;
          else if (crescent > 0.045 && crescent < 0.13 && Math.random() < 0.8) shade = 5;
          else if (crescent < 0.24 && Math.random() < 0.4) shade = 4;

          next.push({
            hx: jx,
            hy: jy,
            x: jx,
            y: jy,
            vx: 0,
            vy: 0,
            r: step * (0.36 + Math.random() * 0.14),
            shade,
            free: 0,
            phase: Math.random() * Math.PI * 2
          });
        }
      }
      particles = next;
      buckets = SHADES.map(() => []);
      for (const p of particles) buckets[p.shade].push(p);
      measureAvoid();
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      const fadeEdge = Math.min(width, height) * 0.1;
      // One path per shade keeps the number of fill calls tiny.
      for (let s = 0; s < SHADES.length; s++) {
        ctx.fillStyle = SHADES[s];
        ctx.beginPath();
        for (const p of buckets[s]) {
          if (p.free > 0) continue;
          ctx.moveTo(p.x + p.r, p.y);
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        }
        ctx.fill();
      }
      // Flying droplets are drawn one by one: they stretch with speed, thin out as they travel
      // (so there is never a hard cut-off line), and vanish before they reach any text.
      const travelStart = dropR * 0.7;
      const travelFade = dropR * 1.4;
      for (const p of particles) {
        if (p.free <= 0) continue;
        const edge = Math.min(p.x, p.y, width - p.x, height - p.y);
        if (edge <= 0) continue;
        const travelled = Math.hypot(p.x - p.hx, p.y - p.hy);
        const travel = travelled < travelStart ? 1 : Math.max(0, 1 - (travelled - travelStart) / travelFade);
        const alpha = travel * (edge < fadeEdge ? edge / fadeEdge : 1) * textClearance(p.x, p.y);
        if (alpha <= 0.02) continue;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.shade >= 5 ? SPARK : SHADES[Math.max(2, p.shade)];
        const stretch = Math.min(3, Math.hypot(p.vx, p.vy) * 0.18);
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, p.r * (0.85 + stretch * 0.35), p.r * 0.75, Math.atan2(p.vy, p.vx), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const update = () => {
      tick += 1;
      const pushRadius = Math.max(56, dropR * 0.85);
      const pushR2 = pushRadius * pushRadius;
      let moving = 0;
      for (const p of particles) {
        if (p.free > 0) {
          // Ballistic flight: gravity and air drag, then hand back to the spring.
          p.vy += 0.36;
          p.vx *= 0.985;
          p.vy *= 0.985;
          p.free -= 1;
          moving += 1;
        } else {
          if (pointer.active) {
            const dx = p.x - pointer.x;
            const dy = p.y - pointer.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < pushR2) {
              const d = Math.sqrt(d2) || 1;
              const f = ((pushR2 - d2) / pushR2) * 2.6;
              p.vx += (dx / d) * f;
              p.vy += (dy / d) * f;
            }
          }
          const ax = p.hx - p.x;
          const ay = p.hy + Math.sin(tick * 0.025 + p.phase) * 0.5 - p.y;
          const away = Math.abs(ax) + Math.abs(ay);
          // Liquid feel: displaced particles sag a little before surface tension pulls them home.
          if (away > 6) p.vy += 0.12;
          const k = away > 40 ? 0.02 : 0.034;
          p.vx += ax * k;
          p.vy += ay * k;
          p.vx *= 0.86;
          p.vy *= 0.86;
          if (away > 1.5) moving += 1;
        }
        p.x += p.vx;
        p.y += p.vy;
      }
      return moving;
    };

    const loop = () => {
      if (!running) return;
      if (tick % 90 === 0) measureAvoid();
      const moving = update();
      restFrames = moving < 4 && !pointer.active ? restFrames + 1 : 0;
      // At rest only the gentle breathing remains, which looks the same at half the frame rate.
      if (restFrames < 30 || tick % 2 === 0) draw();
      frame = requestAnimationFrame(loop);
    };

    const start = () => {
      cancelAnimationFrame(frame);
      running = visible && !reduceMotion;
      if (running) frame = requestAnimationFrame(loop);
      else draw();
    };

    const splash = (x: number, y: number) => {
      const reach = dropR * 4;
      for (const p of particles) {
        const dx = p.x - x;
        const dy = p.y - y;
        const d = Math.hypot(dx, dy) || 1;
        const strength = 3.6 * (1 - Math.min(1, d / reach)) + 1.1;
        const spread = 0.75 + Math.random() * 0.5;
        p.vx = (dx / d) * strength * spread + (Math.random() - 0.5) * 2;
        p.vy = (dy / d) * strength * spread - 1.9 - Math.random() * 1.6;
        // Nearest particles come back first, so the drop re-forms from the centre out.
        p.free = 16 + Math.floor(Math.min(1, d / (width * 0.4)) * 22 + Math.random() * 8);
      }
      restFrames = 0;
    };

    const toLocal = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      toLocal(e);
      pointer.active = true;
      canvas.style.cursor = onDrop(pointer.x, pointer.y) ? 'crosshair' : '';
    };
    const onLeave = () => {
      pointer.active = false;
      pointer.x = pointer.y = -1e4;
    };
    const onDown = (e: PointerEvent) => {
      toLocal(e);
      if (!onDrop(pointer.x, pointer.y)) {
        if (e.pointerType !== 'mouse') onLeave();
        return;
      }
      splash(pointer.x, pointer.y);
      if (e.pointerType !== 'mouse') onLeave();
    };

    build();
    start();

    const resizeObserver = new ResizeObserver(() => {
      build();
      if (!running) draw();
    });
    resizeObserver.observe(canvas);
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting && document.visibilityState === 'visible';
      start();
    });
    visibilityObserver.observe(canvas);
    const onVisibility = () => {
      visible = document.visibilityState === 'visible';
      start();
    };
    document.addEventListener('visibilitychange', onVisibility);

    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('pointerdown', onDown);

    return () => {
      running = false;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerdown', onDown);
    };
  }, [anchorSelector, avoidSelector]);

  return <canvas ref={canvasRef} aria-hidden="true" className={`block w-full touch-pan-y ${className}`} />;
}
