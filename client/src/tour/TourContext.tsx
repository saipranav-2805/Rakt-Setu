import React, {
  createContext,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { useLocation } from 'react-router-dom';
import {
  clearTourProgress,
  clearTourStatus,
  getMaybeLater,
  getTourProgress,
  getTourStatus,
  setTourProgress,
  setTourStatus
} from './storage';

const TourRuntime = React.lazy(() => import('./TourRuntime'));

export const TOTAL_TOUR_STEPS = 9;

export interface SiteTourContextValue {
  active: boolean;
  stepIndex: number;
  totalSteps: number;
  start: (triggerEl?: HTMLElement | null) => void;
  next: () => void;
  prev: () => void;
  skip: () => void;
  finish: () => void;
  restart: (triggerEl?: HTMLElement | null) => void;
  setStepIndex: React.Dispatch<React.SetStateAction<number>>;
  endTourCleanly: (persistStatus?: 'dismissed' | 'completed' | null) => void;
}

const TourContext = createContext<SiteTourContextValue | null>(null);

export function TourProvider({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const [active, setActive] = useState<boolean>(() => Boolean(getTourProgress()));
  const [stepIndex, setStepIndex] = useState<number>(() => {
    const saved = getTourProgress();
    if (!saved) return 0;
    return Math.max(0, Math.min(saved.stepIndex, TOTAL_TOUR_STEPS - 1));
  });
  const [runtimeNeeded, setRuntimeNeeded] = useState<boolean>(() => Boolean(getTourProgress()));
  const triggerRef = useRef<HTMLElement | null>(null);

  const restoreFocus = useCallback(() => {
    const el = triggerRef.current;
    triggerRef.current = null;
    if (el && typeof el.focus === 'function' && document.contains(el)) {
      window.requestAnimationFrame(() => {
        el.focus();
      });
    }
  }, []);

  const endTourCleanly = useCallback(
    (persistStatus: 'dismissed' | 'completed' | null = null) => {
      setActive(false);
      clearTourProgress();
      if (persistStatus) {
        setTourStatus(persistStatus);
      }
      restoreFocus();
    },
    [restoreFocus]
  );

  const start = useCallback((triggerEl?: HTMLElement | null) => {
    if (triggerEl) {
      triggerRef.current = triggerEl;
    }
    setRuntimeNeeded(true);
    setStepIndex(0);
    setTourProgress({ stepIndex: 0, route: '/' });
    setActive(true);
  }, []);

  const restart = useCallback((triggerEl?: HTMLElement | null) => {
    if (triggerEl) {
      triggerRef.current = triggerEl;
    }
    clearTourStatus();
    clearTourProgress();
    setRuntimeNeeded(true);
    setStepIndex(0);
    setTourProgress({ stepIndex: 0, route: '/' });
    setActive(true);
  }, []);

  const next = useCallback(() => {
    setStepIndex((prev) => {
      if (prev >= TOTAL_TOUR_STEPS - 1) {
        return prev;
      }
      return prev + 1;
    });
  }, []);

  const prev = useCallback(() => {
    setStepIndex((prev) => Math.max(0, prev - 1));
  }, []);

  const skip = useCallback(() => {
    endTourCleanly('dismissed');
  }, [endTourCleanly]);

  const finish = useCallback(() => {
    endTourCleanly('completed');
  }, [endTourCleanly]);

  // Lazy-load TourRuntime only when on '/' for first-time visitors (after 1.2s)
  // or when tour is active / resumed from sessionStorage.
  useEffect(() => {
    if (runtimeNeeded) return;
    if (active) {
      setRuntimeNeeded(true);
      return;
    }
    if (location.pathname !== '/') return;
    if (getTourStatus() !== null || getMaybeLater()) return;

    const timer = window.setTimeout(() => {
      setRuntimeNeeded(true);
    }, 1200);

    return () => {
      window.clearTimeout(timer);
    };
  }, [active, location.pathname, runtimeNeeded]);

  const value = useMemo<SiteTourContextValue>(
    () => ({
      active,
      stepIndex,
      totalSteps: TOTAL_TOUR_STEPS,
      start,
      next,
      prev,
      skip,
      finish,
      restart,
      setStepIndex,
      endTourCleanly
    }),
    [active, stepIndex, start, next, prev, skip, finish, restart, endTourCleanly]
  );

  return (
    <TourContext.Provider value={value}>
      {children}
      {runtimeNeeded ? (
        <Suspense fallback={null}>
          <TourRuntime />
        </Suspense>
      ) : null}
    </TourContext.Provider>
  );
}

export function useSiteTour(): SiteTourContextValue {
  const ctx = useContext(TourContext);
  if (!ctx) {
    throw new Error('useSiteTour must be used within a TourProvider');
  }
  return ctx;
}
