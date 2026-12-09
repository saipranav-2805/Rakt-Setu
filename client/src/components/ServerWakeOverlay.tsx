import { useEffect, useRef, useState } from 'react';
import { Droplets, HeartPulse, Server } from 'lucide-react';
import {
  checkServerHealth,
  isServerWaking,
  markServerAwake,
  subscribeWakeState
} from '../services/api';

const GRACE_TIMER_MS = 400;
const BACKOFF_SCHEDULE_MS = [1500, 2500, 4000, 6000];

export interface ServerWakeOverlayProps {
  onAwake?: () => void;
}

export default function ServerWakeOverlay({ onAwake }: ServerWakeOverlayProps) {
  const [visible, setVisible] = useState<boolean>(() => isServerWaking());
  const [attempt, setAttempt] = useState<number>(0);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);

  const onAwakeRef = useRef(onAwake);
  useEffect(() => {
    onAwakeRef.current = onAwake;
  }, [onAwake]);

  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  // Keep the overlay mounted while it fades out, so the site eases into view instead of popping in.
  const [mountedForFade, setMountedForFade] = useState(visible);
  const [fadingOut, setFadingOut] = useState(false);
  useEffect(() => {
    if (visible) {
      setMountedForFade(true);
      setFadingOut(false);
      return;
    }
    if (!mountedForFade) return;
    setFadingOut(true);
    const t = window.setTimeout(() => {
      setMountedForFade(false);
      setFadingOut(false);
    }, 550);
    return () => window.clearTimeout(t);
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let mounted = true;
    let polling = false;
    let backoffIndex = 0;
    let pollTimer: number | null = null;
    let graceTimer: number | null = null;
    let elapsedTimer: number | null = null;

    const clearTimers = () => {
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
      if (graceTimer !== null) {
        window.clearTimeout(graceTimer);
        graceTimer = null;
      }
      if (elapsedTimer !== null) {
        window.clearInterval(elapsedTimer);
        elapsedTimer = null;
      }
    };

    const startElapsedCounter = () => {
      if (elapsedTimer !== null) return;
      elapsedTimer = window.setInterval(() => {
        if (mounted) {
          setElapsedSeconds((prev) => prev + 1);
        }
      }, 1000);
    };

    const showOverlay = () => {
      if (!mounted) return;
      setVisible(true);
      startElapsedCounter();
    };

    const finishWake = (emitMarkAwake: boolean) => {
      const wasActive = polling || visibleRef.current;
      polling = false;
      backoffIndex = 0;
      clearTimers();
      if (mounted) {
        setVisible(false);
        setAttempt(0);
        setElapsedSeconds(0);
      }
      if (emitMarkAwake) {
        markServerAwake();
      }
      if (wasActive) {
        onAwakeRef.current?.();
      }
    };

    const scheduleNextPoll = () => {
      if (!mounted || !polling) return;
      const delay =
        BACKOFF_SCHEDULE_MS[Math.min(backoffIndex, BACKOFF_SCHEDULE_MS.length - 1)];
      backoffIndex += 1;
      pollTimer = window.setTimeout(() => {
        void runHealthPoll();
      }, delay);
    };

    const runHealthPoll = async () => {
      if (!mounted || !polling) return;
      if (mounted) {
        setAttempt((prev) => prev + 1);
      }

      const health = await checkServerHealth();
      if (!mounted || !polling) return;

      if (health.ok) {
        finishWake(true);
      } else {
        showOverlay();
        scheduleNextPoll();
      }
    };

    const beginWakePolling = (immediateVisible: boolean) => {
      if (immediateVisible) {
        if (graceTimer !== null) {
          window.clearTimeout(graceTimer);
          graceTimer = null;
        }
        showOverlay();
      }
      if (polling) return;
      polling = true;
      backoffIndex = 0;
      void runHealthPoll();
    };

    const unsubscribe = subscribeWakeState((waking) => {
      if (!mounted) return;
      if (waking) {
        beginWakePolling(true);
      } else if (polling || visibleRef.current) {
        finishWake(false);
      }
    });

    // Initial boot probe with ~400ms grace timer so warm servers never flash
    if (isServerWaking()) {
      beginWakePolling(true);
    } else {
      polling = true;
      graceTimer = window.setTimeout(() => {
        if (mounted && polling) {
          showOverlay();
        }
      }, GRACE_TIMER_MS);
      void runHealthPoll();
    }

    return () => {
      mounted = false;
      polling = false;
      clearTimers();
      unsubscribe();
    };
  }, []);

  if (!visible && !mountedForFade) return null;

  const progressPercent = Math.min(92, Math.max(12, Math.round((elapsedSeconds / 60) * 100)));

  return (
    <div
      role="status"
      aria-live="polite"
      className={`fixed inset-0 z-[100] bg-[#1A060B]/85 backdrop-blur-md flex items-center justify-center p-4 transition-opacity duration-500 ease-out motion-reduce:transition-none ${
        fadingOut ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="w-full max-w-md bg-night-2 text-blush rounded-[26px] border border-night-line shadow-[0_40px_80px_-30px_rgba(0,0,0,0.9)] p-7 sm:p-8 text-center space-y-6">
        <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
          <span className="absolute inset-0 rounded-full bg-haem/20 animate-ping motion-reduce:animate-none" />
          <div className="relative w-16 h-16 rounded-2xl bg-haem flex items-center justify-center">
            <Droplets className="w-8 h-8 text-night heartbeat" aria-hidden="true" />
          </div>
        </div>

        <div className="space-y-2">
          <p className="inline-flex items-center gap-1.5 text-[13px] text-plasma">
            <Server className="w-3.5 h-3.5" aria-hidden="true" />
            Connecting to the RaktSetu server
          </p>
          <h2 className="font-display font-semibold text-[28px] leading-tight">Waking up the server…</h2>
          <p className="text-[15px] text-blush-muted leading-relaxed">
            The free server sleeps when nobody is using it. Waking it takes up to a minute.
          </p>
        </div>

        <div className="space-y-2">
          <div className="w-full h-2 bg-night rounded-full overflow-hidden">
            <div className="h-full bg-haem rounded-full transition-all duration-700 ease-out" style={{ width: `${progressPercent}%` }} />
          </div>
          <div className="flex items-center justify-between text-[12px] text-blush-muted">
            <span className="inline-flex items-center gap-1">
              <HeartPulse className="w-3.5 h-3.5 text-haem animate-pulse motion-reduce:animate-none" aria-hidden="true" />
              <span>Checking{attempt > 1 ? ` (try ${attempt})` : '…'}</span>
            </span>
            <span>{elapsedSeconds}s</span>
          </div>
        </div>

        {elapsedSeconds >= 30 ? (
          <p className="text-[13px] text-blush leading-relaxed rounded-xl px-4 py-3 bg-plasma/10 border border-plasma/30 text-left">
            Taking longer than usual? An ad blocker or privacy extension may be blocking the server. Allow this site in it,
            then reload the page.
          </p>
        ) : (
          <p className="text-[13px] text-blush-muted leading-relaxed">
            Open requests are saved in the database and carry on once the server is up.
          </p>
        )}
      </div>
    </div>
  );
}
