import { useEffect, useRef } from 'react';

/**
 * Section snapping for the home page on desktop.
 *
 * One wheel gesture or one key press moves exactly one section. The move is driven by a slightly
 * under-damped spring, so it settles with a small overshoot instead of stopping dead. Touch
 * devices, people who prefer reduced motion, open dialogs (the tour) and scrollable boxes inside
 * the page keep normal scrolling.
 */

const STIFFNESS = 150; // spring constant (1/s²)
const DAMPING_RATIO = 0.74; // < 1 gives a small overshoot (about 3% of the distance)
const DAMPING = 2 * DAMPING_RATIO * Math.sqrt(STIFFNESS);
const QUIET_MS = 110; // wheel silence that ends a gesture; the next wheel event then counts as a new one
const SUBSTEP = 1 / 240;

function headerHeight(): number {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--header-h');
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 73;
}

function snapPoints(): number[] {
  const vh = window.innerHeight;
  const hh = headerHeight();
  const max = document.documentElement.scrollHeight - vh;
  const points = [0, max];
  document.querySelectorAll<HTMLElement>('[data-snap]').forEach((el) => {
    const r = el.getBoundingClientRect();
    const top = r.top + window.scrollY - hh;
    points.push(top);
    // A section taller than the screen also gets a stop where its bottom edge meets the screen's.
    const room = vh - hh;
    if (r.height > room + 8) points.push(top + r.height - room);
  });
  const sorted = points
    .map((p) => Math.round(Math.min(Math.max(p, 0), max)))
    .sort((a, b) => a - b);
  return sorted.filter((p, i) => i === 0 || p - sorted[i - 1] > 8);
}

function insideScrollable(target: EventTarget | null, dir: number): boolean {
  let el = target instanceof Element ? target : null;
  while (el && el !== document.body && el !== document.documentElement) {
    const style = getComputedStyle(el);
    if (/(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1) {
      const canMove = dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0;
      if (canMove) return true;
    }
    el = el.parentElement;
  }
  return false;
}

function dialogOpen(): boolean {
  return Boolean(document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]'));
}

export function useHomeSnap(enabled: boolean, paused = false) {
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    if (!enabled) return;
    const desktop = window.matchMedia('(min-width: 1024px) and (pointer: fine)');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    let frame: number | null = null;
    let animating = false;
    let moveTarget = 0;
    let moveDir = 0;
    let lastWheelAt = 0;
    let lastWheelAbs = 0;
    let lastWheelDir = 0;
    let gestureUsed = false;

    const active = () => desktop.matches && !reduced.matches && !pausedRef.current && !dialogOpen();

    const stop = () => {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      animating = false;
    };

    // Retargeting mid-flight keeps the current speed, so a quick second scroll flows on to the next
    // section instead of stopping first.
    let carriedVel = 0;
    const animateTo = (target: number) => {
      const wasAnimating = animating;
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      let pos = window.scrollY;
      let vel = wasAnimating ? carriedVel : 0;
      let last = performance.now();
      animating = true;
      moveTarget = target;
      const tick = (now: number) => {
        let dt = Math.min((now - last) / 1000, 1 / 20);
        last = now;
        while (dt > 0) {
          const h = Math.min(SUBSTEP, dt);
          const acc = -STIFFNESS * (pos - target) - DAMPING * vel;
          vel += acc * h;
          pos += vel * h;
          dt -= h;
        }
        carriedVel = vel;
        if (Math.abs(pos - target) < 0.5 && Math.abs(vel) < 8) {
          window.scrollTo({ top: target, behavior: 'instant' as ScrollBehavior });
          frame = null;
          animating = false;
          return;
        }
        window.scrollTo({ top: pos, behavior: 'instant' as ScrollBehavior });
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    };

    const move = (dir: number) => {
      const points = snapPoints();
      // Going the same way as a move already under way continues from where that move ends.
      const y = animating && dir === moveDir ? moveTarget : window.scrollY;
      const target = dir > 0 ? points.find((p) => p > y + 4) : [...points].reverse().find((p) => p < y - 4);
      if (target === undefined) return false;
      moveDir = dir;
      animateTo(target);
      return true;
    };

    const onWheel = (e: WheelEvent) => {
      if (!active() || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.deltaY === 0) return;
      const dir = Math.sign(e.deltaY);
      if (insideScrollable(e.target, dir)) return;
      e.preventDefault();

      const now = performance.now();
      const abs = Math.abs(e.deltaY);
      const quiet = now - lastWheelAt > QUIET_MS;
      // A fresh, clearly stronger push during a trackpad's inertia tail counts as a new gesture.
      const freshPush = abs > 40 && abs > lastWheelAbs * 2.5;
      const reversed = dir !== lastWheelDir;
      lastWheelAt = now;
      lastWheelAbs = abs;
      lastWheelDir = dir;
      if (quiet || freshPush || reversed) gestureUsed = false;
      // Wheel events of one flick (including a trackpad's coasting tail) are ignored once it has
      // moved a section; any new push, or a change of direction, moves again right away.
      if (gestureUsed) return;
      gestureUsed = move(dir);
    };

    const onKey = (e: KeyboardEvent) => {
      if (!active() || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, [contenteditable="true"], [role="slider"], [role="listbox"]') || (e.key === ' ' && t.closest('button, a, [role="button"]')))) return;
      let dir = 0;
      if (e.key === 'PageDown' || e.key === 'ArrowDown' || (e.key === ' ' && !e.shiftKey)) dir = 1;
      else if (e.key === 'PageUp' || e.key === 'ArrowUp' || (e.key === ' ' && e.shiftKey)) dir = -1;
      else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        const points = snapPoints();
        animateTo(e.key === 'Home' ? 0 : points[points.length - 1]);
        return;
      } else return;
      e.preventDefault();
      move(dir);
    };

    // Grabbing the scrollbar or touching the page hands control straight back.
    const onPointerDown = () => stop();

    window.addEventListener('wheel', onWheel, { passive: false });
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('touchstart', onPointerDown, { passive: true });
    return () => {
      stop();
      window.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('touchstart', onPointerDown);
    };
  }, [enabled]);
}
