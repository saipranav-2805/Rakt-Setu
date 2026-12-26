import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createDrop, OUTLINE_PATH, type Drop } from './dropEngine';

interface BloodDropProps {
  className?: string;
  /** Element whose box the drop is centred in. Lets the canvas be much larger than the drop. */
  anchorSelector?: string;
}

/**
 * The blood drop on the home page: a few thousand flat dots that move together like liquid.
 *
 * It falls in from the top the first time it is seen, lands with a soft bounce, and then stays gently alive.
 * The cursor parts the dots as it passes and draws the loose particles around the drop towards it. This is an
 * emergency page, so the drop as a whole never chases the cursor, and clicking or tapping it does nothing.
 * Scrolling makes the dots lag for a moment. It pauses off screen, and people who prefer reduced motion get
 * a still drop.
 */
export default function BloodDrop({ className = '', anchorSelector }: BloodDropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  /** Set when WebGL2 is missing: where to show a plain, still drop instead. */
  const [plain, setPlain] = useState<CSSProperties | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const scope = canvas.closest<HTMLElement>('section') ?? document.body;
    const anchor = anchorSelector ? scope.querySelector(anchorSelector) : null;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let drop: Drop | null = null;
    let onScreen = false;
    let frame = 0;
    let last = 0;

    const giveUp = () => {
      const c = canvas.getBoundingClientRect(), a = anchor?.getBoundingClientRect() ?? c;
      setPlain({ left: a.left - c.left, top: a.top - c.top, width: a.width, height: a.height });
    };

    const layout = () => {
      const c = canvas.getBoundingClientRect();
      if (!c.width || !c.height) return;
      if (!drop) {
        try {
          drop = createDrop(canvas, { still });
        } catch (err) {
          console.error('The blood drop could not start', err);
        }
        if (!drop) {
          giveUp();
          return;
        }
      }
      const a = anchor?.getBoundingClientRect() ?? c;
      drop.size(c.width, c.height);
      drop.place(a.left - c.left + a.width / 2, a.top - c.top + a.height / 2, Math.min(a.width / 0.62, a.height));
      drop.render();
    };

    const loop = (now: number) => {
      drop?.step(Math.min(0.034, Math.max(0.001, (now - last) / 1000)));
      drop?.render();
      last = now;
      frame = requestAnimationFrame(loop);
    };
    const sync = () => {
      cancelAnimationFrame(frame);
      if (!drop || still || !onScreen || document.hidden) return;
      last = performance.now();
      frame = requestAnimationFrame(loop);
    };

    const local = (e: { clientX: number; clientY: number }): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !drop) return;
      drop.point(...local(e));
    };
    const onLeave = () => drop?.point(null);
    // A sliding finger does the same as the mouse, while the page still scrolls as usual. A tap does nothing,
    // so a finger has to travel a little before it counts, and a tap that wobbles stays a tap.
    let pressedAt: [number, number] | null = null;
    const onTouchStart = (e: TouchEvent) => {
      const touch = e.touches[0];
      pressedAt = touch ? [touch.clientX, touch.clientY] : null;
    };
    const onTouch = (e: TouchEvent) => {
      const touch = e.touches[0];
      if (!touch || (pressedAt && Math.hypot(touch.clientX - pressedAt[0], touch.clientY - pressedAt[1]) < 10)) return;
      pressedAt = null;
      drop?.point(...local(touch));
    };
    let scrollAt = window.scrollY;
    const onScroll = () => {
      drop?.scrolled(window.scrollY - scrollAt);
      scrollAt = window.scrollY;
    };
    const onLost = () => {
      cancelAnimationFrame(frame);
      drop = null;
      giveUp();
    };

    layout();
    const sizes = new ResizeObserver(layout);
    sizes.observe(canvas);
    if (anchor) sizes.observe(anchor);
    const views = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      sync();
    });
    views.observe(canvas);
    // On a phone the drop starts below the fold, so its entrance waits until its place is properly in view.
    const arrival = new IntersectionObserver(([entry]) => entry.isIntersecting && drop?.enter(), { threshold: 0.55 });
    arrival.observe(anchor ?? canvas);
    document.addEventListener('visibilitychange', sync);
    scope.addEventListener('pointermove', onMove);
    scope.addEventListener('pointerleave', onLeave);
    scope.addEventListener('touchstart', onTouchStart, { passive: true });
    scope.addEventListener('touchmove', onTouch, { passive: true });
    scope.addEventListener('touchend', onLeave);
    scope.addEventListener('touchcancel', onLeave);
    window.addEventListener('scroll', onScroll, { passive: true });
    canvas.addEventListener('webglcontextlost', onLost);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      views.disconnect();
      arrival.disconnect();
      document.removeEventListener('visibilitychange', sync);
      scope.removeEventListener('pointermove', onMove);
      scope.removeEventListener('pointerleave', onLeave);
      scope.removeEventListener('touchstart', onTouchStart);
      scope.removeEventListener('touchmove', onTouch);
      scope.removeEventListener('touchend', onLeave);
      scope.removeEventListener('touchcancel', onLeave);
      window.removeEventListener('scroll', onScroll);
      canvas.removeEventListener('webglcontextlost', onLost);
      drop?.destroy();
    };
  }, [anchorSelector]);

  if (plain) {
    return (
      <div aria-hidden="true" className={`relative ${className}`}>
        <svg viewBox="-0.31 -0.5 0.62 1" className="absolute" style={plain}>
          <defs>
            <linearGradient id="drop-body" x1="0.1" y1="0.2" x2="0.8" y2="1">
              <stop offset="0" stopColor="#F04052" />
              <stop offset="0.55" stopColor="#D01F35" />
              <stop offset="1" stopColor="#6E0A1B" />
            </linearGradient>
          </defs>
          <path d={OUTLINE_PATH} fill="url(#drop-body)" />
          <path d="M-0.075 -0.11C-0.12 -0.03 -0.155 0.03 -0.15 0.12" fill="none" stroke="#FFF1F1" strokeOpacity="0.9" strokeWidth="0.022" strokeLinecap="round" />
        </svg>
      </div>
    );
  }
  return <canvas ref={canvasRef} aria-hidden="true" className={`block w-full touch-pan-y ${className}`} />;
}
