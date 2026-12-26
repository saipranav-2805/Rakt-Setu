import { createContext, lazy, ReactNode, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { SITE_TOUR_STEPS } from './steps';
import { getTourStep, setTourStep } from './storage';

const TourRuntime = lazy(() => import('./TourRuntime'));
const LAST = SITE_TOUR_STEPS.length - 1;

export interface SiteTour {
  active: boolean;
  stepIndex: number;
  /** Pass the button that was pressed, so focus returns to it afterwards. */
  start: (trigger?: HTMLElement | null) => void;
  next: () => void;
  prev: () => void;
  end: () => void;
}

const TourContext = createContext<SiteTour | null>(null);

export function TourProvider({ children }: { children: ReactNode }) {
  const [stepIndex, setStepIndex] = useState<number | null>(() => {
    const saved = getTourStep();
    return saved === null ? null : Math.min(saved, LAST);
  });
  const triggerRef = useRef<HTMLElement | null>(null);

  useEffect(() => setTourStep(stepIndex), [stepIndex]);

  const start = useCallback((trigger?: HTMLElement | null) => {
    triggerRef.current = trigger ?? null;
    setStepIndex(0);
  }, []);
  const next = useCallback(() => setStepIndex((i) => (i === null ? i : Math.min(LAST, i + 1))), []);
  const prev = useCallback(() => setStepIndex((i) => (i === null ? i : Math.max(0, i - 1))), []);
  const end = useCallback(() => {
    setStepIndex(null);
    const trigger = triggerRef.current;
    triggerRef.current = null;
    if (trigger?.isConnected) trigger.focus({ preventScroll: true });
  }, []);

  const active = stepIndex !== null;
  const value = useMemo<SiteTour>(
    () => ({ active, stepIndex: stepIndex ?? 0, start, next, prev, end }),
    [active, stepIndex, start, next, prev, end]
  );

  return (
    <TourContext.Provider value={value}>
      {children}
      {active && (
        <Suspense fallback={null}>
          <TourRuntime />
        </Suspense>
      )}
    </TourContext.Provider>
  );
}

export function useSiteTour(): SiteTour {
  const ctx = useContext(TourContext);
  if (!ctx) throw new Error('useSiteTour must be used within a TourProvider');
  return ctx;
}
