import { useEffect, useRef } from 'react';

interface Particle {
  hx: number;
  hy: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  tone: 0 | 1 | 2; // 0 body, 1 shadow side, 2 highlight
  spark: boolean; // turns warm white while scattered, like an alert going out
  phase: number;
}

const BODY = '#FF3B4E';
const SHADOW = '#C8192E';
const HIGHLIGHT = '#FF9AA4';
const SPARK = '#F6E7E2';

/**
 * A blood drop drawn from particles. Moving the pointer through it pushes particles away;
 * a click or tap sends a burst outward (alerts going out), and the drop pulls itself back together
 * (donors coming back). Purely decorative: hidden from assistive tech, static with reduced motion,
 * paused while off screen.
 */
export default function BloodDrop({ className = '' }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let particles: Particle[] = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    let running = true;
    let visible = true;
    let burst = 0;
    let t = 0;
    const pointer = { x: -1e4, y: -1e4 };

    const build = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      width = rect.width;
      height = rect.height;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Rasterise a teardrop offscreen, then sample it on a jittered grid.
      const off = document.createElement('canvas');
      off.width = Math.ceil(width);
      off.height = Math.ceil(height);
      const g = off.getContext('2d');
      if (!g) return;
      const R = Math.min(width * 0.24, height * 0.22);
      const cx = width / 2;
      const cy = height * 0.6;
      const tipY = cy - R * 2.35;
      g.beginPath();
      g.moveTo(cx, tipY);
      g.bezierCurveTo(cx + R * 0.12, tipY + R * 0.55, cx + R * 1.02, cy - R * 0.95, cx + R, cy);
      g.arc(cx, cy, R, 0, Math.PI);
      g.bezierCurveTo(cx - R * 1.02, cy - R * 0.95, cx - R * 0.12, tipY + R * 0.55, cx, tipY);
      g.fill();
      const data = g.getImageData(0, 0, off.width, off.height).data;

      const step = Math.max(4, Math.round(R / 17));
      const next: Particle[] = [];
      for (let y = 0; y < off.height; y += step) {
        for (let x = 0; x < off.width; x += step) {
          if (data[(y * off.width + x) * 4 + 3] < 128) continue;
          const jx = x + (Math.random() - 0.5) * step * 0.6;
          const jy = y + (Math.random() - 0.5) * step * 0.6;
          // Light comes from the upper left: a sheen there, shadow on the lower right rim.
          const hx = (jx - (cx - R * 0.42)) / R;
          const hy = (jy - (cy - R * 0.35)) / R;
          // Soft-edged sheen: certain at its centre, fading out by chance toward its edge.
          const sheen = hx * hx * 3.2 + hy * hy * 1.4;
          const inSheen = sheen < 0.3 && Math.random() > sheen / 0.3;
          const sx = (jx - cx) / R;
          const sy = (jy - cy) / R;
          const inShadow = sx > 0.15 && sy > -0.2 && sx * sx + sy * sy > 0.55;
          next.push({
            hx: jx,
            hy: jy,
            x: jx,
            y: jy,
            vx: 0,
            vy: 0,
            r: step * (0.3 + Math.random() * 0.16),
            tone: inSheen ? 2 : inShadow ? 1 : 0,
            spark: Math.random() < 0.14,
            phase: Math.random() * Math.PI * 2
          });
        }
      }
      particles = next;
    };

    const draw = () => {
      ctx.clearRect(0, 0, width, height);
      const fade = Math.min(width, height) * 0.12;
      for (const p of particles) {
        const away = Math.hypot(p.x - p.hx, p.y - p.hy);
        // Fade particles out near the canvas edge so a burst never shows the canvas boundary.
        const edge = Math.min(p.x, p.y, width - p.x, height - p.y);
        if (edge <= 0) continue;
        ctx.globalAlpha = edge < fade ? edge / fade : 1;
        ctx.fillStyle =
          away > 16 && p.spark ? SPARK : p.tone === 2 ? HIGHLIGHT : p.tone === 1 ? SHADOW : BODY;
        ctx.beginPath();
        ctx.arc(p.x, p.y, away > 16 ? p.r * 0.75 : p.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    const tick = () => {
      if (!running) return;
      t += 1;
      const pushRadius = Math.max(60, width * 0.16);
      const pushR2 = pushRadius * pushRadius;
      const originX = width / 2;
      const originY = height * 0.55;
      for (const p of particles) {
        const dx = p.x - pointer.x;
        const dy = p.y - pointer.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < pushR2) {
          const d = Math.sqrt(d2) || 1;
          const f = ((pushR2 - d2) / pushR2) * 4.2;
          p.vx += (dx / d) * f;
          p.vy += (dy / d) * f;
        }
        if (burst > 0.05) {
          const bx = p.x - originX;
          const by = p.y - originY;
          const d = Math.hypot(bx, by) || 1;
          p.vx += (bx / d) * burst * (0.6 + Math.random() * 0.6);
          p.vy += (by / d) * burst * (0.6 + Math.random() * 0.6);
        }
        // Gentle breathing so the drop never looks frozen.
        const homeY = p.hy + Math.sin(t * 0.03 + p.phase) * 0.6;
        p.vx += (p.hx - p.x) * 0.014;
        p.vy += (homeY - p.y) * 0.014;
        p.vx *= 0.87;
        p.vy *= 0.87;
        p.x += p.vx;
        p.y += p.vy;
      }
      burst *= 0.82;
      draw();
      frame = requestAnimationFrame(tick);
    };

    const start = () => {
      cancelAnimationFrame(frame);
      running = visible && !reduceMotion;
      if (running) frame = requestAnimationFrame(tick);
      else draw();
    };

    const toLocal = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') toLocal(e);
    };
    const onLeave = () => {
      pointer.x = -1e4;
      pointer.y = -1e4;
    };
    const onDown = (e: PointerEvent) => {
      toLocal(e);
      burst = 4.5;
      if (e.pointerType !== 'mouse') window.setTimeout(onLeave, 150);
    };

    build();
    start();

    const resizeObserver = new ResizeObserver(() => {
      build();
      if (!running) draw();
    });
    resizeObserver.observe(canvas);
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      start();
    });
    visibilityObserver.observe(canvas);

    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('pointerdown', onDown);

    return () => {
      running = false;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerdown', onDown);
    };
  }, []);

  return <canvas ref={canvasRef} aria-hidden="true" className={`block w-full touch-none ${className}`} />;
}
