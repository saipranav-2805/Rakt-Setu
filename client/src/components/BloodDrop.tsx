import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { BloodDropProps } from './BloodDropCanvas';
import { createBloodDrop, type BloodDropEngine, type Rect } from './bloodDropEngine';

const BloodDropCanvas = lazy(() => import('./BloodDropCanvas'));

/**
 * A glossy blood drop made of about a hundred thousand particles, simulated on the graphics card.
 *
 * - The pointer drags through it like liquid; a click or tap splashes it, and it flows back together.
 * - The home page mounts one drop for wide screens and one for narrow ones. Only the visible one runs.
 * - It pauses off screen, and people who prefer reduced motion get a still drop.
 * - Browsers without WebGL2 get the lighter 2D drop instead.
 */
export default function BloodDrop({ className = '', anchorSelector, avoidSelector }: BloodDropProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const scope = canvas.closest('section') ?? document.body;
    const anchor = anchorSelector ? scope.querySelector(anchorSelector) : null;
    const avoid = avoidSelector ? scope.querySelector(avoidSelector) : null;
    let engine: BloodDropEngine | null = null;
    let onScreen = true;

    const boxOf = (el: Element | null): Rect | null => {
      const r = el?.getBoundingClientRect();
      if (!r || !r.width || !r.height) return null;
      const c = canvas.getBoundingClientRect();
      return { x: r.left - c.left, y: r.top - c.top, width: r.width, height: r.height };
    };

    const sync = () => {
      if (onScreen && !document.hidden && !reduceMotion) engine?.start();
      else engine?.stop();
    };

    const layout = () => {
      if (!canvas.clientWidth || !canvas.clientHeight) {
        engine?.destroy();
        engine = null;
        return;
      }
      const fresh = !engine;
      if (!engine) {
        const small = (boxOf(anchor)?.height ?? canvas.clientHeight) < 450;
        try {
          engine = createBloodDrop(canvas, small ? { count: 45000, dotSize: 0.0135 } : {});
        } catch (err) {
          console.error('The blood drop could not start', err);
        }
        if (!engine) {
          setSupported(false);
          return;
        }
      }
      engine.resize();
      engine.setAnchor(boxOf(anchor));
      engine.setAvoid(boxOf(avoid));
      if (fresh) engine.settle(reduceMotion ? 300 : 120);
      engine.render();
      if (fresh) sync();
    };

    const local = (e: MouseEvent): [number, number] => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !engine || reduceMotion) return;
      const [x, y] = local(e);
      engine.setPointer(x, y);
      canvas.style.cursor = engine.hits(x, y) ? 'pointer' : '';
    };
    const onLeave = () => engine?.setPointer(null);
    const onClick = (e: MouseEvent) => {
      const [x, y] = local(e);
      if (!reduceMotion && engine?.hits(x, y)) engine.splash(x, y);
    };
    const onLost = () => {
      engine?.stop();
      setSupported(false);
    };

    layout();
    // The headline reflows when fonts load, so watch the text and the slot as well as the canvas.
    const resizeObserver = new ResizeObserver(layout);
    [canvas, anchor, avoid].forEach((el) => el && resizeObserver.observe(el));
    const visibilityObserver = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      sync();
    });
    visibilityObserver.observe(canvas);
    document.addEventListener('visibilitychange', sync);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('click', onClick);
    canvas.addEventListener('webglcontextlost', onLost);

    return () => {
      resizeObserver.disconnect();
      visibilityObserver.disconnect();
      document.removeEventListener('visibilitychange', sync);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('webglcontextlost', onLost);
      engine?.destroy();
    };
  }, [anchorSelector, avoidSelector]);

  if (!supported) {
    return (
      <Suspense fallback={<div className={className} />}>
        <BloodDropCanvas className={className} anchorSelector={anchorSelector} avoidSelector={avoidSelector} />
      </Suspense>
    );
  }
  return <canvas ref={canvasRef} aria-hidden="true" className={`block w-full touch-pan-y ${className}`} />;
}
