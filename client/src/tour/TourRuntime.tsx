import { useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Play, X } from 'lucide-react';
import { useLaunchDemo } from '../hooks/useLaunchDemo';
import { chooseSide, PAD, placeTour, Rect, scrollNeeded, Side } from './layout';
import { SITE_TOUR_STEPS } from './steps';
import { useSiteTour } from './TourContext';

/** After this long without the target, the step is shown in the middle of the screen instead. */
const FIND_TARGET_MS = 4000;
const SCROLL_KEYS = new Set([' ', 'PageDown', 'PageUp', 'Home', 'End', 'ArrowUp', 'ArrowDown']);

interface View {
  /** The step on screen. It lags behind the requested one until that step's target is ready. */
  step: number;
  hole: Rect | null;
  radius: number;
  card: { top: number; left: number };
  /** False the first time, so the tour appears in place instead of flying in from a corner. */
  glide: boolean;
}

const readRect = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
};
const same = (a: Rect | null, b: Rect | null) =>
  a === b ||
  (!!a && !!b && Math.abs(a.top - b.top) < 0.5 && Math.abs(a.left - b.left) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5);

export default function TourRuntime() {
  const { stepIndex, next, prev, end } = useSiteTour();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { launch, launching, error } = useLaunchDemo(end);

  const [shown, setShown] = useState(stepIndex);
  const [view, setView] = useState<View | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const arrivedRef = useRef<number | null>(null);

  // Each step: get to its page, wait until its target has stopped moving, then in a single frame
  // swap the text, scroll, and place the highlight and the card. After that, only follow changes.
  useEffect(() => {
    const step = SITE_TOUR_STEPS[stepIndex];
    if (pathname !== step.route) {
      // Already been there for this step, so the visitor left the page themselves.
      if (arrivedRef.current === stepIndex) end();
      else navigate(step.route);
      return;
    }
    arrivedRef.current = stepIndex;

    const began = performance.now();
    let frame = 0;
    let placed = false;
    let side: Side = 'below';
    let previous: Rect | null = null;
    let screenKey = '';

    const tick = () => {
      frame = requestAnimationFrame(tick);
      const card = cardRef.current;
      if (!card) return;
      const target = step.selector ? document.querySelector<HTMLElement>(step.selector) : null;
      let rect = target && readRect(target);

      const key = `${window.innerWidth}x${window.innerHeight}`;
      if (placed && key !== screenKey) placed = false;

      if (!placed) {
        const waited = performance.now() - began;
        if (step.selector && !target && waited < FIND_TARGET_MS) return;
        const settled = !rect || same(rect, previous) || waited > 1000;
        previous = rect;
        if (!settled) return;

        flushSync(() => setShown(stepIndex));
        const size = { width: card.offsetWidth, height: card.offsetHeight };
        const screen = { width: window.innerWidth, height: window.innerHeight, header: headerHeight() };
        if (rect && target) {
          side = chooseSide(rect, size, screen);
          window.scrollBy({ top: scrollNeeded(rect, size, screen, side), behavior: 'instant' });
          rect = readRect(target);
        }
        placed = true;
        screenKey = key;
      }

      const spot = placeTour(
        rect,
        { width: card.offsetWidth, height: card.offsetHeight },
        { width: window.innerWidth, height: window.innerHeight, header: headerHeight() },
        side
      );
      const radius = target ? (parseFloat(getComputedStyle(target).borderTopLeftRadius) || 6) + PAD : 16;
      setView((v) =>
        v && v.step === stepIndex && same(v.hole, spot.hole) && Math.abs(v.card.top - spot.card.top) < 0.5 && Math.abs(v.card.left - spot.card.left) < 0.5
          ? v
          : { step: stepIndex, hole: spot.hole, radius, card: spot.card, glide: v !== null }
      );
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [stepIndex, pathname, navigate, end]);

  // The page behind stays still, so the highlight can't be scrolled away from its target.
  useEffect(() => {
    const block = (e: Event) => {
      if (!cardRef.current?.contains(e.target as Node)) e.preventDefault();
    };
    window.addEventListener('wheel', block, { passive: false });
    window.addEventListener('touchmove', block, { passive: false });
    return () => {
      window.removeEventListener('wheel', block);
      window.removeEventListener('touchmove', block);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const card = cardRef.current;
      if (!card) return;
      if (e.key === 'Escape') end();
      else if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'Tab') {
        const items = Array.from(card.querySelectorAll<HTMLElement>('button:not([disabled])'));
        const at = items.indexOf(document.activeElement as HTMLElement);
        items[(at + (e.shiftKey ? -1 : 1) + items.length) % items.length]?.focus();
      } else if (SCROLL_KEYS.has(e.key)) {
        if (e.key === ' ' && document.activeElement instanceof HTMLButtonElement && card.contains(document.activeElement)) return;
      } else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [end, next, prev]);

  const visible = view !== null;
  useEffect(() => {
    if (visible) cardRef.current?.focus({ preventScroll: true });
  }, [visible, shown]);

  const step = SITE_TOUR_STEPS[shown];
  const last = shown === SITE_TOUR_STEPS.length - 1;
  // With nothing to highlight, the opening closes behind the card.
  const hole = view && (view.hole ?? { top: view.card.top + 60, left: view.card.left + 60, width: 0, height: 0 });

  return createPortal(
    <div className="fixed inset-0 z-[80]">
      {hole && (
        <div
          data-tour-hole
          aria-hidden="true"
          className={`tour-in absolute ${view.glide ? 'tour-move transition-[top,left,width,height,border-radius]' : ''}`}
          style={{
            ...hole,
            borderRadius: view.radius,
            boxShadow: `0 0 0 ${view.hole ? 2 : 0}px #F4C15D, 0 0 0 9999px rgba(18, 4, 8, 0.76)`
          }}
        />
      )}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        tabIndex={-1}
        className={`absolute w-[min(360px,calc(100vw-24px))] rounded-[22px] border border-night-line bg-night-2 p-5 text-blush shadow-[0_30px_60px_-24px_rgba(0,0,0,0.9)] focus:outline-none ${
          view ? `tour-in ${view.glide ? 'tour-move transition-[top,left]' : ''}` : 'invisible'
        }`}
        style={view ? view.card : { top: 0, left: 0 }}
      >
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold text-plasma">
            {shown + 1} of {SITE_TOUR_STEPS.length}
          </p>
          <button
            type="button"
            onClick={end}
            aria-label="Close the tour"
            className="w-11 h-11 -my-2 -mr-2.5 inline-flex items-center justify-center rounded-lg text-blush-muted hover:text-blush hover:bg-white/5 focus-visible:outline-white"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <div aria-live="polite">
          <h2 id="tour-title" className="mt-2 font-display font-semibold text-2xl leading-tight">{step.title}</h2>
          <p id="tour-body" className="mt-2 text-[15px] leading-relaxed text-blush-muted">{step.body}</p>
        </div>
        {last && error && <p role="alert" className="mt-2 text-sm text-haem">{error}</p>}
        <div className="mt-4 flex items-center justify-end gap-2">
          {shown > 0 && (
            <button type="button" onClick={prev} className="mr-auto min-h-[44px] inline-flex items-center gap-1.5 rounded-lg px-2 -ml-2 text-[15px] font-semibold text-blush-muted hover:text-blush focus-visible:outline-white">
              <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Back
            </button>
          )}
          {last && (
            <button type="button" onClick={end} className="min-h-[44px] rounded-lg border border-night-line px-4 text-[15px] font-semibold hover:border-blush-muted focus-visible:outline-white">
              Done
            </button>
          )}
          <button
            type="button"
            onClick={last ? () => void launch() : next}
            disabled={launching}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-haem px-4 text-[15px] font-bold text-night hover:bg-[#FF5464] disabled:opacity-80 focus-visible:outline-white"
          >
            {last ? <Play className="w-4 h-4" aria-hidden="true" /> : null}
            {last ? (launching ? 'Starting…' : 'Run the demo') : 'Next'}
            {last ? null : <ArrowRight className="w-4 h-4" aria-hidden="true" />}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

function headerHeight(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--header-h')) || 73;
}
