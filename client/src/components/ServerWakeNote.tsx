import { useEffect, useRef, useState } from 'react';
import {
  checkServerHealth,
  isServerWaking,
  markServerAwake,
  markServerWaking,
  subscribeWakeState
} from '../services/api';

/** A first check slower than this counts as a sleeping server. */
const SLOW_CHECK_MS = 2500;
/** Skip the note for blips that recover on the next check. */
const SHOW_DELAY_MS = 600;
const LONG_WAIT_MS = 45_000;
const BACKOFF_SCHEDULE_MS = [1500, 2500, 4000, 6000];

export interface ServerWakeNoteProps {
  /** Runs each time the server is confirmed up: once at page load, and after every wake-up. */
  onAwake?: () => void;
}

/**
 * Checks the server at page load and keeps checking while it is asleep. The page stays usable:
 * this only shows a small note, and requests made meanwhile wait in services/api until it is up.
 */
export default function ServerWakeNote({ onAwake }: ServerWakeNoteProps) {
  const [waking, setWaking] = useState<boolean>(() => isServerWaking());
  const [visible, setVisible] = useState(false);
  const [longWait, setLongWait] = useState(false);

  const onAwakeRef = useRef(onAwake);
  useEffect(() => {
    onAwakeRef.current = onAwake;
  }, [onAwake]);

  useEffect(() => {
    let mounted = true;
    let polling = false;
    let attempt = 0;
    let pollTimer: number | undefined;

    const finish = () => {
      if (!polling) return;
      polling = false;
      window.clearTimeout(pollTimer);
      window.clearTimeout(slowTimer);
      markServerAwake();
      onAwakeRef.current?.();
    };

    const poll = async () => {
      const health = await checkServerHealth();
      if (!mounted || !polling) return;
      if (health.ok) {
        finish();
        return;
      }
      markServerWaking();
      const delay = BACKOFF_SCHEDULE_MS[Math.min(attempt, BACKOFF_SCHEDULE_MS.length - 1)];
      attempt += 1;
      pollTimer = window.setTimeout(() => void poll(), delay);
    };

    const startPolling = () => {
      if (polling) return;
      polling = true;
      attempt = 0;
      void poll();
    };

    const unsubscribe = subscribeWakeState((isWakingNow) => {
      setWaking(isWakingNow);
      if (isWakingNow) startPolling();
      else finish(); // another request got an answer first
    });

    const slowTimer = window.setTimeout(() => {
      if (polling) markServerWaking();
    }, SLOW_CHECK_MS);
    startPolling();

    return () => {
      mounted = false;
      polling = false;
      window.clearTimeout(pollTimer);
      window.clearTimeout(slowTimer);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!waking) {
      setVisible(false);
      setLongWait(false);
      return;
    }
    const show = window.setTimeout(() => setVisible(true), SHOW_DELAY_MS);
    const long = window.setTimeout(() => setLongWait(true), LONG_WAIT_MS);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(long);
    };
  }, [waking]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[calc(var(--header-h,73px)+6px)] z-[45] flex justify-center px-4"
    >
      {visible && (
        <p className="step-enter flex max-w-md items-center gap-2 rounded-2xl border border-night-line bg-night-2 px-3 py-1 text-xs sm:px-4 sm:py-1.5 sm:text-sm text-blush shadow-[0_16px_32px_-16px_rgba(0,0,0,0.9)]">
          <span aria-hidden="true" className="h-2 w-2 flex-shrink-0 rounded-full bg-plasma live-dot" />
          {longWait
            ? 'Still connecting. If this doesn’t clear, an ad blocker may be blocking the server.'
            : 'Connecting to the server. You can keep browsing.'}
        </p>
      )}
    </div>
  );
}
