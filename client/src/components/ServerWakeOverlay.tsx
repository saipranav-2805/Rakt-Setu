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

  if (!visible) return null;

  const progressPercent = Math.min(92, Math.max(12, Math.round((elapsedSeconds / 60) * 100)));

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[100] bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-blood-100 p-7 sm:p-8 text-center space-y-6">
        {/* Pulsing Brand Emblem */}
        <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
          <span className="absolute inset-0 rounded-full bg-blood-500/20 animate-ping" />
          <div className="relative w-16 h-16 rounded-2xl bg-gradient-to-br from-blood-600 to-blood-800 flex items-center justify-center shadow-lg shadow-blood-600/30">
            <Droplets className="w-8 h-8 text-white heartbeat" />
          </div>
        </div>

        {/* Copy */}
        <div className="space-y-2">
          <div className="inline-flex items-center space-x-1.5 bg-blood-50 text-blood-700 border border-blood-200 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider">
            <Server className="w-3.5 h-3.5" />
            <span>Connecting to RaktSetu API</span>
          </div>
          <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
            Waking up the server…
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Free hosting sleeps when idle; this takes up to ~60 s
          </p>
        </div>

        {/* Animated Progress Bar */}
        <div className="space-y-2">
          <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden border border-slate-200/80">
            <div
              className="h-full bg-gradient-to-r from-blood-500 via-blood-600 to-rose-500 rounded-full transition-all duration-700 ease-out animate-pulse"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
            <span className="inline-flex items-center space-x-1">
              <HeartPulse className="w-3.5 h-3.5 text-blood-600 animate-pulse" />
              <span>Polling health check{attempt > 1 ? ` (attempt #${attempt})` : '…'}</span>
            </span>
            <span>{elapsedSeconds}s elapsed</span>
          </div>
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed bg-slate-50 rounded-xl px-3.5 py-2.5 border border-slate-100">
          Active emergency waves and donor responses are persisted in MongoDB and will resume automatically.
        </p>
      </div>
    </div>
  );
}
