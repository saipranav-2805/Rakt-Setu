import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Compass, X } from 'lucide-react';
import {
  AuthUser,
  checkServerHealth,
  getDemoScenarioId,
  getDemoToken,
  getStoredUser,
  isServerWaking,
  SERVER_AWAKE_EVENT,
  subscribeWakeState
} from '../services/api';
import { useSiteTour } from './TourContext';
import {
  getMaybeLater,
  getTourStatus,
  setMaybeLater,
  setTourStatus
} from './storage';

const WELCOME_DELAY_MS = 900;

function isDemoModeActive(pathname: string): boolean {
  if (pathname.startsWith('/demo')) return true;
  if (getDemoToken() || getDemoScenarioId()) return true;
  const user = getStoredUser() as (AuthUser & { isDemo?: boolean }) | null;
  if (user?.isDemo === true) return true;
  return false;
}

function isBlockedRoute(pathname: string): boolean {
  if (pathname !== '/') return true;
  if (
    pathname.startsWith('/r/') ||
    pathname.startsWith('/respond/') ||
    pathname.startsWith('/login') ||
    pathname.startsWith('/demo')
  ) {
    return true;
  }
  return false;
}

export default function WelcomeTourCard() {
  const { pathname } = useLocation();
  const { active, start } = useSiteTour();
  const [visible, setVisible] = useState(false);
  const [dismissedThisView, setDismissedThisView] = useState(false);
  const [serverAwakeConfirmed, setServerAwakeConfirmed] = useState<boolean>(false);
  const [waking, setWaking] = useState<boolean>(() => isServerWaking());

  // Track wake state and confirm /health ok at least once
  useEffect(() => {
    let mounted = true;

    const verifyHealth = async () => {
      if (isServerWaking()) {
        if (mounted) {
          setWaking(true);
          setServerAwakeConfirmed(false);
        }
        return;
      }
      const res = await checkServerHealth();
      if (!mounted) return;
      if (res.ok && !isServerWaking()) {
        setServerAwakeConfirmed(true);
      } else {
        setServerAwakeConfirmed(false);
      }
    };

    void verifyHealth();

    const unsubWake = subscribeWakeState((isWakingNow) => {
      if (!mounted) return;
      setWaking(isWakingNow);
      if (isWakingNow) {
        setServerAwakeConfirmed(false);
      }
    });

    const onServerAwake = () => {
      if (!mounted) return;
      setWaking(false);
      setServerAwakeConfirmed(true);
    };

    window.addEventListener(SERVER_AWAKE_EVENT, onServerAwake);

    return () => {
      mounted = false;
      unsubWake();
      window.removeEventListener(SERVER_AWAKE_EVENT, onServerAwake);
    };
  }, []);

  const eligible =
    !active &&
    !dismissedThisView &&
    !isBlockedRoute(pathname) &&
    !isDemoModeActive(pathname) &&
    getTourStatus() === null &&
    !getMaybeLater() &&
    !waking &&
    serverAwakeConfirmed;

  useEffect(() => {
    if (!eligible) {
      setVisible(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setVisible(true);
    }, WELCOME_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [eligible]);

  if (!visible || !eligible) return null;

  const handleTakeTour = (e: React.MouseEvent<HTMLButtonElement>) => {
    setVisible(false);
    setDismissedThisView(true);
    start(e.currentTarget);
  };

  const handleMaybeLater = () => {
    setMaybeLater(true);
    setDismissedThisView(true);
    setVisible(false);
  };

  const handleDontShowAgain = () => {
    setTourStatus('dismissed');
    setDismissedThisView(true);
    setVisible(false);
  };

  return (
    <aside
      role="region"
      aria-label="Site tour invitation"
      className="tour-card-enter fixed z-[70] bottom-0 inset-x-0 sm:bottom-6 sm:right-6 sm:left-auto sm:w-[390px] bg-night-2 border border-night-line text-blush shadow-[0_40px_80px_-30px_rgba(0,0,0,0.9)] rounded-t-2xl sm:rounded-2xl p-4 sm:p-5"
    >
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-plasma/15 border border-plasma/30 flex items-center justify-center shrink-0">
          <Compass className="w-5 h-5 text-plasma" aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-plasma/15 border border-plasma/30 px-2 py-0.5 text-[11px] font-semibold text-plasma mb-1">
                <span className="w-1.5 h-1.5 rounded-full bg-plasma live-dot" aria-hidden="true" />
                Need help? Try this
              </span>
              <h2 className="font-display font-semibold text-xl text-blush leading-tight">
                New to RaktSetu?
              </h2>
            </div>
            <button
              type="button"
              onClick={handleMaybeLater}
              aria-label="Close tour prompt"
              className="min-w-[44px] min-h-[44px] -mt-2 -mr-2 inline-flex items-center justify-center rounded-lg text-blush-muted hover:text-blush hover:bg-white/5"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <p className="mt-1 text-[15px] text-blush-muted leading-relaxed">
            Take a 60-second tour of how emergency blood matching works. You can skip any time.
          </p>

          <div className="mt-3.5 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleTakeTour}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-haem hover:bg-[#FF5464] text-night text-sm font-semibold shadow-sm"
            >
              Take the tour
            </button>
            <button
              type="button"
              onClick={handleMaybeLater}
              className="min-h-[44px] px-3.5 py-2 rounded-xl border border-night-line hover:border-blush-muted text-blush text-sm font-medium"
            >
              Maybe later
            </button>
          </div>

          <div className="mt-2">
            <button
              type="button"
              onClick={handleDontShowAgain}
              className="text-xs text-blush-muted hover:text-blush underline underline-offset-2 py-1"
            >
              Don&apos;t show again
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}
