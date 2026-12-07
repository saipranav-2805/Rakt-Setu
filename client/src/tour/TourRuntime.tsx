import { CSSProperties, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ExternalLink,
  Loader2,
  Play,
  X
} from 'lucide-react';
import {
  ApiError,
  demoAPI,
  isServerWaking,
  SERVER_AWAKE_EVENT,
  setDemoSession,
  subscribeWakeState
} from '../services/api';
import LiveDashboardIllustration from './LiveDashboardIllustration';
import { SITE_TOUR_STEPS, TourPlacement } from './steps';
import { setTourProgress } from './storage';
import { useSiteTour } from './TourContext';
import TourSpotlight, { SpotlightRect } from './TourSpotlight';
import WelcomeTourCard from './WelcomeTourCard';

const GITHUB_README_URL = 'https://github.com/saipranav-2805/Rakt-Setu/blob/main/README.md';
const SPOTLIGHT_PADDING = 8;
const VIEWPORT_MARGIN = 16;

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function computeDialogStyle(
  rect: SpotlightRect | null,
  placement: TourPlacement,
  dialogWidth: number,
  dialogHeight: number
): CSSProperties {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  if (!rect || placement === 'center') {
    const centerTop = Math.max(VIEWPORT_MARGIN, Math.round((vh - dialogHeight) / 2));
    const centerLeft = Math.max(VIEWPORT_MARGIN, Math.round((vw - dialogWidth) / 2));
    return {
      top: `${centerTop}px`,
      left: `${centerLeft}px`
    };
  }

  const gap = 14;
  const fitsBottom = rect.top + rect.height + gap + dialogHeight <= vh - VIEWPORT_MARGIN;
  const fitsTop = rect.top - dialogHeight - gap >= VIEWPORT_MARGIN;
  const fitsRight = rect.left + rect.width + gap + dialogWidth <= vw - VIEWPORT_MARGIN;
  const fitsLeft = rect.left - dialogWidth - gap >= VIEWPORT_MARGIN;

  let resolved: TourPlacement = placement;
  if (placement === 'bottom' && !fitsBottom) {
    resolved = fitsTop ? 'top' : fitsRight ? 'right' : fitsLeft ? 'left' : 'bottom';
  } else if (placement === 'top' && !fitsTop) {
    resolved = fitsBottom ? 'bottom' : fitsRight ? 'right' : fitsLeft ? 'left' : 'top';
  } else if (placement === 'right' && !fitsRight) {
    resolved = fitsLeft ? 'left' : fitsBottom ? 'bottom' : fitsTop ? 'top' : 'right';
  } else if (placement === 'left' && !fitsLeft) {
    resolved = fitsRight ? 'right' : fitsBottom ? 'bottom' : fitsTop ? 'top' : 'left';
  }

  let top: number;
  let left: number;

  if (resolved === 'top' && fitsTop) {
    top = rect.top - dialogHeight - gap;
    left = rect.left + rect.width / 2 - dialogWidth / 2;
  } else if (resolved === 'bottom' && fitsBottom) {
    top = rect.top + rect.height + gap;
    left = rect.left + rect.width / 2 - dialogWidth / 2;
  } else if (resolved === 'right' && fitsRight) {
    left = rect.left + rect.width + gap;
    top = rect.top + rect.height / 2 - dialogHeight / 2;
  } else if (resolved === 'left' && fitsLeft) {
    left = rect.left - dialogWidth - gap;
    top = rect.top + rect.height / 2 - dialogHeight / 2;
  } else {
    // Tall/full-width target fallback: anchor neatly to bottom-right instead of covering center controls
    top = vh - dialogHeight - VIEWPORT_MARGIN;
    left = vw - dialogWidth - VIEWPORT_MARGIN;
  }

  const clampedLeft = Math.max(
    VIEWPORT_MARGIN,
    Math.min(Math.round(left), vw - dialogWidth - VIEWPORT_MARGIN)
  );
  const clampedTop = Math.max(
    VIEWPORT_MARGIN,
    Math.min(Math.round(top), vh - dialogHeight - VIEWPORT_MARGIN)
  );

  return {
    top: `${clampedTop}px`,
    left: `${clampedLeft}px`
  };
}

export default function TourRuntime() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { active, stepIndex, totalSteps, next, prev, skip, finish, endTourCleanly } =
    useSiteTour();

  const [waking, setWaking] = useState<boolean>(() => isServerWaking());
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [targetEl, setTargetEl] = useState<HTMLElement | null>(null);
  const [targetRect, setTargetRect] = useState<SpotlightRect | null>(null);
  const [isScrolling, setIsScrolling] = useState<boolean>(false);
  // The dialog moves only once the highlight has stopped moving, so it makes one glide to its new
  // place instead of chasing the target while the page scrolls.
  const [settledRect, setSettledRect] = useState<SpotlightRect | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => setSettledRect(targetRect), 140);
    return () => window.clearTimeout(t);
  }, [targetRect]);
  const [dialogSize, setDialogSize] = useState<{ width: number; height: number }>({
    width: 400,
    height: 260
  });
  const [launchingDemo, setLaunchingDemo] = useState(false);
  const [demoError, setDemoError] = useState('');

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const navigatingToRouteRef = useRef<string | null>(null);
  const lastStepIndexRef = useRef<number | null>(null);
  const settledStepRef = useRef<number | null>(null);

  const step = SITE_TOUR_STEPS[stepIndex] ?? SITE_TOUR_STEPS[0];

  // Track ServerWakeOverlay state so tour pauses while server is waking
  useEffect(() => {
    const unsub = subscribeWakeState((isWakingNow) => {
      setWaking(isWakingNow);
    });
    const onAwake = () => setWaking(false);
    window.addEventListener(SERVER_AWAKE_EVENT, onAwake);
    return () => {
      unsub();
      window.removeEventListener(SERVER_AWAKE_EVENT, onAwake);
    };
  }, []);

  // Track mobile breakpoint (< 768px)
  useEffect(() => {
    const onResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Persist progress in sessionStorage whenever active step changes
  useEffect(() => {
    if (!active) return;
    setTourProgress({ stepIndex, route: step.route });
    setDemoError('');
  }, [active, stepIndex, step.route]);

  // Cross-route navigation + detect unexpected manual navigation away mid-tour
  useEffect(() => {
    if (!active) {
      navigatingToRouteRef.current = null;
      lastStepIndexRef.current = null;
      settledStepRef.current = null;
      return;
    }

    const stepChanged = lastStepIndexRef.current !== stepIndex;
    lastStepIndexRef.current = stepIndex;

    if (pathname === step.route) {
      navigatingToRouteRef.current = null;
      settledStepRef.current = stepIndex;
      return;
    }

    if (stepChanged) {
      settledStepRef.current = null;
      navigatingToRouteRef.current = step.route;
      navigate(step.route);
      return;
    }

    // Wait if our own navigate(step.route) is still in flight
    if (navigatingToRouteRef.current === step.route) {
      return;
    }

    // Same step, already settled on step.route, and pathname changed -> user navigated away
    if (settledStepRef.current === stepIndex || navigatingToRouteRef.current === null) {
      endTourCleanly(null);
    }
  }, [active, stepIndex, step.route, pathname, navigate, endTourCleanly]);

  // Resolve target element via MutationObserver + polling up to waitForMs ?? 4000
  useEffect(() => {
    if (!active || waking || pathname !== step.route) {
      setTargetEl(null);
      if (!active || waking) setTargetRect(null);
      return;
    }

    const activeSelector =
      isMobile && step.mobileSelector ? step.mobileSelector : step.selector;

    if (!activeSelector) {
      setTargetEl(null);
      setTargetRect(null);
      return;
    }

    let cancelled = false;
    const timeoutMs = step.waitForMs ?? 4000;

    const findElement = (): HTMLElement | null => {
      const el = document.querySelector(activeSelector);
      return el instanceof HTMLElement ? el : null;
    };

    const scrollTargetIntoView = (el: HTMLElement) => {
      const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
      if (window.innerWidth < 768) {
        // Position target in upper viewport so it is not covered by bottom sheet
        const rect = el.getBoundingClientRect();
        const targetTop = Math.max(0, rect.top + window.scrollY - 84);
        window.scrollTo({ top: targetTop, behavior });
      } else {
        el.scrollIntoView({ block: 'center', inline: 'nearest', behavior });
      }
    };

    const immediate = findElement();
    if (immediate) {
      setTargetEl(immediate);
      scrollTargetIntoView(immediate);
      return;
    }

    // Keep the previous highlight in place until the next target appears, so nothing flashes.
    setTargetEl(null);

    let observer: MutationObserver | null = null;
    let pollInterval: number | null = null;
    let timeoutTimer: number | null = null;

    const cleanup = () => {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      if (pollInterval !== null) {
        window.clearInterval(pollInterval);
        pollInterval = null;
      }
      if (timeoutTimer !== null) {
        window.clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
    };

    const tryResolve = () => {
      if (cancelled) return true;
      const el = findElement();
      if (el) {
        cleanup();
        setTargetEl(el);
        scrollTargetIntoView(el);
        return true;
      }
      return false;
    };

    observer = new MutationObserver(() => {
      tryResolve();
    });
    observer.observe(document.body, { childList: true, subtree: true });

    pollInterval = window.setInterval(() => {
      tryResolve();
    }, 150);

    timeoutTimer = window.setTimeout(() => {
      if (cancelled) return;
      cleanup();
      if (import.meta.env.DEV) {
        console.warn(
          `[SiteTour] Target "${activeSelector}" not found for step "${step.id}" within ${timeoutMs}ms; skipping.`
        );
      }
      if (stepIndex >= totalSteps - 1) {
        finish();
      } else {
        next();
      }
    }, timeoutMs);

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [
    active,
    waking,
    pathname,
    step.id,
    step.route,
    step.selector,
    step.mobileSelector,
    step.waitForMs,
    isMobile,
    stepIndex,
    totalSteps,
    next,
    finish
  ]);

  // Measure target element rect with ResizeObserver + scroll/resize listeners
  const updateRect = useCallback(() => {
    if (!targetEl || !document.contains(targetEl)) {
      return;
    }
    const r = targetEl.getBoundingClientRect();
    setTargetRect({
      top: Math.max(0, r.top - SPOTLIGHT_PADDING),
      left: Math.max(0, r.left - SPOTLIGHT_PADDING),
      width: r.width + SPOTLIGHT_PADDING * 2,
      height: r.height + SPOTLIGHT_PADDING * 2,
      // Page coordinates, read in the same moment as the screen ones, for the spotlight.
      pageTop: r.top + window.scrollY - SPOTLIGHT_PADDING,
      pageLeft: r.left + window.scrollX - SPOTLIGHT_PADDING
    });
  }, [targetEl]);

  useEffect(() => {
    if (!targetEl) {
      setIsScrolling(false);
      return;
    }

    updateRect();

    let scrollEndTimer: number | null = null;
    let rafId: number | null = null;

    const handleScroll = () => {
      setIsScrolling(true);
      if (scrollEndTimer !== null) {
        window.clearTimeout(scrollEndTimer);
      }
      scrollEndTimer = window.setTimeout(() => {
        setIsScrolling(false);
      }, 120);

      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          updateRect();
        });
      }
    };

    const ro = new ResizeObserver(() => {
      updateRect();
    });
    ro.observe(targetEl);
    ro.observe(document.body);

    window.addEventListener('resize', updateRect);
    window.addEventListener('scroll', handleScroll, { passive: true, capture: true });

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateRect);
      window.removeEventListener('scroll', handleScroll, { capture: true });
      if (scrollEndTimer !== null) {
        window.clearTimeout(scrollEndTimer);
      }
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [targetEl, updateRect]);

  // Measure dialog dimensions for desktop placement clamping
  useLayoutEffect(() => {
    if (!dialogRef.current) return;
    const r = dialogRef.current.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      setDialogSize({ width: r.width, height: r.height });
    }
  }, [active, stepIndex, isMobile, targetRect]);

  // Move focus into dialog when opened
  useEffect(() => {
    if (!active || waking) return;
    const frame = window.requestAnimationFrame(() => {
      if (dialogRef.current && !dialogRef.current.contains(document.activeElement)) {
        dialogRef.current.focus();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [active, waking, stepIndex]);

  // Keyboard navigation + focus trap inside dialog
  useEffect(() => {
    if (!active || waking) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        skip();
        return;
      }

      if (e.key === 'ArrowRight') {
        if (stepIndex < totalSteps - 1) {
          e.preventDefault();
          next();
        }
        return;
      }

      if (e.key === 'ArrowLeft') {
        if (stepIndex > 0) {
          e.preventDefault();
          prev();
        }
        return;
      }

      if (e.key === 'Enter') {
        const activeEl = document.activeElement;
        const isInteractive =
          activeEl instanceof HTMLButtonElement ||
          activeEl instanceof HTMLAnchorElement ||
          activeEl instanceof HTMLInputElement;
        if (!isInteractive && stepIndex < totalSteps - 1) {
          e.preventDefault();
          next();
        }
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);

        if (focusables.length === 0) {
          e.preventDefault();
          dialogRef.current.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (e.shiftKey) {
          if (
            document.activeElement === first ||
            document.activeElement === dialogRef.current
          ) {
            e.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [active, waking, stepIndex, totalSteps, next, prev, skip]);

  const handleTryDemo = async () => {
    setLaunchingDemo(true);
    setDemoError('');
    try {
      const res = await demoAPI.createSession();
      if (res.data?.success && res.data.scenarioId && res.data.accessToken) {
        setDemoSession(res.data.scenarioId, res.data.accessToken);
        finish();
        navigate(`/demo/${res.data.scenarioId}`);
      } else {
        setDemoError('Interactive demo is currently unavailable.');
      }
    } catch (err) {
      const apiErr = err as ApiError;
      setDemoError(apiErr.message || 'Interactive demo is currently unavailable.');
    } finally {
      setLaunchingDemo(false);
    }
  };

  const bodyText = isMobile && step.mobileBody ? step.mobileBody : step.body;

  return (
    <>
      <WelcomeTourCard />

      {active && !waking ? (
        <>
          <TourSpotlight rect={targetRect} />

          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="site-tour-title"
            aria-describedby="site-tour-body"
            tabIndex={-1}
            style={
              isMobile
                ? undefined
                : computeDialogStyle(
                    settledRect,
                    step.placement,
                    dialogSize.width,
                    dialogSize.height
                  )
            }
            className={
              isMobile
                ? 'tour-popover-enter fixed bottom-0 inset-x-0 z-[90] bg-night-2 border-t border-night-line text-blush rounded-t-2xl shadow-2xl p-4 pb-5 max-h-[75vh] overflow-y-auto focus:outline-none'
                : 'tour-popover-enter fixed z-[90] w-[min(420px,calc(100vw-2rem))] bg-night-2 border border-night-line text-blush rounded-[22px] shadow-[0_40px_80px_-30px_rgba(0,0,0,0.9)] p-6 focus:outline-none motion-reduce:transition-none transition-[top,left] duration-[550ms] ease-[cubic-bezier(0.45,0,0.2,1)]'
            }
          >
            <div key={step.id} className="tour-content-enter">
              {/* Header row: progress + close */}
              <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center rounded-full bg-plasma/15 border border-plasma/30 px-2.5 py-0.5 text-xs font-semibold text-plasma">
                {stepIndex + 1} of {totalSteps}
              </span>
              <button
                type="button"
                onClick={skip}
                aria-label="Skip tour"
                className="min-w-[44px] min-h-[44px] -my-2 -mr-2 inline-flex items-center justify-center rounded-lg text-blush-muted hover:text-blush hover:bg-white/5"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Live region for step title & body */}
            <div aria-live="polite" className="mt-2.5">
              <h2
                id="site-tour-title"
                className="font-display font-semibold text-[22px] sm:text-[26px] text-blush leading-tight"
              >
                {step.title}
              </h2>
              <p
                id="site-tour-body"
                className="mt-1.5 text-[15px] text-blush-muted leading-relaxed"
              >
                {bodyText}
              </p>
            </div>

            {/* Step 6 static inside-dialog illustration */}
            {step.illustration === 'live-dashboard' ? <LiveDashboardIllustration /> : null}

            {/* Step 9 inline error if demo session creation fails */}
            {demoError ? (
              <p role="alert" className="mt-2 text-xs font-medium text-haem">
                {demoError}
              </p>
            ) : null}

            {/* Footer controls */}
            {step.isFinish ? (
              <div className="mt-4 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleTryDemo()}
                    disabled={launchingDemo}
                    className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-haem hover:bg-[#FF5464] disabled:opacity-60 text-night text-sm font-semibold shadow-sm"
                  >
                    {launchingDemo ? (
                      <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" />
                    ) : (
                      <Play className="w-4 h-4" aria-hidden="true" />
                    )}
                    <span>{launchingDemo ? 'Starting Demo…' : 'Try Demo'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={finish}
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-night-line hover:border-blush-muted text-blush text-sm font-semibold"
                  >
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>Done</span>
                  </button>
                </div>

                <div className="flex items-center justify-between pt-1 border-t border-night-line">
                  <button
                    type="button"
                    onClick={prev}
                    className="min-h-[44px] inline-flex items-center gap-1 px-2 text-xs font-medium text-blush-muted hover:text-blush"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Back</span>
                  </button>
                  <a
                    href={GITHUB_README_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[44px] inline-flex items-center gap-1 px-2 text-xs font-medium text-plasma hover:text-blush underline underline-offset-2"
                  >
                    <span>GitHub / README</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                </div>
              </div>
            ) : (
              <div className="mt-4 flex items-center justify-between gap-2 pt-2 border-t border-night-line">
                <button
                  type="button"
                  onClick={skip}
                  className="min-h-[44px] px-2.5 text-xs font-medium text-blush-muted hover:text-blush"
                >
                  Skip tour
                </button>

                <div className="flex items-center gap-2">
                  {stepIndex > 0 ? (
                    <button
                      type="button"
                      onClick={prev}
                      className="min-h-[44px] inline-flex items-center gap-1 px-3.5 py-2 rounded-xl border border-night-line hover:border-blush-muted text-blush text-sm font-medium"
                    >
                      <ArrowLeft className="w-4 h-4" aria-hidden="true" />
                      <span>Back</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={next}
                    className="min-h-[44px] inline-flex items-center gap-1 px-4 py-2 rounded-xl bg-haem hover:bg-[#FF5464] text-night text-sm font-semibold shadow-sm"
                  >
                    <span>Next</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
            </div>
          </div>
        </>
      ) : null}
    </>
  );
}
