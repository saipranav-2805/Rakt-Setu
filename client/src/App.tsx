import { useCallback, useEffect, useRef, useState } from 'react';
import { Routes, Route, Link, useLocation } from 'react-router-dom';
import LiveDataPage from './pages/LiveDataPage';
import HomePage from './pages/HomePage';
import CreateRequestPage from './pages/CreateRequestPage';
import LiveDashboardPage from './pages/LiveDashboardPage';
import DonorOnboardingPage from './pages/DonorOnboardingPage';
import DonorResponsePage from './pages/DonorResponsePage';
import LoginPage from './pages/LoginPage';
import DemoTourPage from './pages/DemoTourPage';
import DisclaimerPage from './pages/DisclaimerPage';
import ServerWakeOverlay from './components/ServerWakeOverlay';
import SiteFooter from './components/SiteFooter';
import { useLaunchDemo } from './hooks/useLaunchDemo';
import { useHomeSnap } from './hooks/useHomeSnap';
import {
  AUTH_CHANGED_EVENT,
  AuthUser,
  PublicOtpConfig,
  configAPI,
  getStoredToken,
  getStoredUser,
  isServerWaking,
  restoreSession,
  subscribeWakeState,
} from './services/api';
import { Users, Droplets, LogIn, UserCheck, Compass, Play } from 'lucide-react';
import { TourProvider, useSiteTour } from './tour/TourContext';

function NotFoundPage() {
  return (
    <div className="max-w-xl mx-auto py-16 text-center">
      <h1 className="font-display font-semibold text-3xl">Page not found</h1>
      <p className="text-blush-muted mt-3">This link doesn’t lead anywhere. The home page has the demo and the request form.</p>
      <Link to="/" className="btn btn-primary mt-6 inline-flex">
        Go to the home page
      </Link>
    </div>
  );
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
}

function Header({ demoEnabled }: { demoEnabled: boolean }) {
  const headerRef = useRef<HTMLElement | null>(null);
  // Publish the header's real height so full-screen sections can size themselves to what's left.
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const publish = () => document.documentElement.style.setProperty('--header-h', `${el.offsetHeight}px`);
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const { restart, active: tourActive } = useSiteTour();
  const { pathname } = useLocation();
  useHomeSnap(pathname === '/', tourActive);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(() =>
    getStoredToken() ? getStoredUser() : null
  );

  useEffect(() => {
    const syncAuth = () => {
      setCurrentUser(getStoredToken() ? getStoredUser() : null);
    };
    window.addEventListener(AUTH_CHANGED_EVENT, syncAuth);
    window.addEventListener('storage', syncAuth);
    return () => {
      window.removeEventListener(AUTH_CHANGED_EVENT, syncAuth);
      window.removeEventListener('storage', syncAuth);
    };
  }, []);

  const { launch: launchDemo, launching: launchingDemo, error: demoError, clearError } = useLaunchDemo();
  useEffect(() => {
    if (!demoError) return;
    const t = window.setTimeout(clearError, 6000);
    return () => window.clearTimeout(t);
  }, [demoError, clearError]);

  return (
    <header ref={headerRef} className="bg-night border-b border-night-line text-white sticky top-0 z-50">
      <div className="max-w-[1160px] mx-auto px-4">
        <div className="flex items-center justify-between h-[60px] md:h-[72px] gap-2">
          {/* Logo */}
          <Link
            to="/"
            className="flex items-center gap-2.5 min-h-[44px] min-w-0 focus-visible:outline-white rounded-xl pr-1"
          >
            <div className="w-9 h-9 bg-white/15 rounded-xl flex items-center justify-center border border-white/25 flex-shrink-0">
              <Droplets className="w-5 h-5 text-white heartbeat" aria-hidden="true" />
            </div>
            <div className="flex flex-col leading-none min-w-0">
              <span className="font-extrabold text-lg sm:text-xl tracking-tight text-white truncate">
                RaktSetu
              </span>
              <span className="hidden sm:block text-[10px] text-white/85 font-semibold uppercase tracking-widest mt-0.5 truncate">
                Emergency Blood Platform
              </span>
            </div>
          </Link>

          {/* Nav: mobile shows ONLY Tour & Sign in (44px); desktop shows full nav */}
          <nav aria-label="Primary navigation" className="flex items-center gap-1 md:gap-1.5 flex-shrink-0">
{demoEnabled && (
              <button
                type="button"
                onClick={() => void launchDemo()}
                disabled={launchingDemo}
                aria-label="Take a demo"
                className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-2.5 md:px-3 py-2 rounded-lg text-sm md:text-base font-medium text-white hover:bg-white/10 disabled:opacity-70 whitespace-nowrap focus-visible:outline-white"
              >
                {launchingDemo ? (
                  <span aria-hidden="true" className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin flex-shrink-0" />
                ) : (
                  <Play className="w-4 h-4 flex-shrink-0 text-plasma" aria-hidden="true" />
                )}
                <span className="hidden min-[400px]:inline md:hidden">Demo</span>
                <span className="hidden md:inline">{launchingDemo ? 'Starting demo…' : 'Take a demo'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={(e) => restart(e.currentTarget)}
              aria-label="Take a tour"
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-2.5 md:px-3 py-2 rounded-lg text-sm md:text-base font-medium text-white hover:bg-white/10 whitespace-nowrap focus-visible:outline-white"
            >
              <Compass className="w-4 h-4 flex-shrink-0 text-plasma" aria-hidden="true" />
              <span className="hidden min-[400px]:inline md:hidden">Tour</span>
              <span className="hidden md:inline">Take a tour</span>
            </button>

            <Link
              to="/register-donor"
              className="hidden md:inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 mx-1 rounded-xl text-base font-bold border-2 border-white/85 text-white transition-colors duration-200 hover:border-plasma hover:bg-plasma hover:text-night whitespace-nowrap focus-visible:outline-white"
            >
              <Users className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
              <span>Become a donor</span>
            </Link>

            <Link
              to="/login"
              aria-label={currentUser ? 'Account' : 'Sign in'}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-2.5 md:px-3 py-2 rounded-lg text-sm md:text-base font-medium text-white hover:bg-white/10 whitespace-nowrap focus-visible:outline-white"
            >
              {currentUser ? (
                <>
                  <UserCheck className="w-4 h-4 text-emerald-300 flex-shrink-0" aria-hidden="true" />
                  <span>Account</span>
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                  <span>Sign in</span>
                </>
              )}
            </Link>
          </nav>
        </div>
      </div>
      {demoError && (
        <div role="alert" className="absolute right-4 top-full mt-2 max-w-[340px] rounded-xl bg-night-2 border border-haem/60 px-4 py-3 text-sm text-blush shadow-[0_20px_40px_-20px_rgba(0,0,0,0.9)]">
          {demoError}
        </div>
      )}
    </header>
  );
}

export default function App() {
  const { pathname } = useLocation();
  const [publicConfig, setPublicConfig] = useState<PublicOtpConfig | null>(null);
  const sessionSyncedRef = useRef(false);

  const loadPublicConfig = useCallback(() => {
    configAPI
      .getPublic()
      .then((res) => {
        setPublicConfig(res.data);
      })
      .catch(() => {
        // Non-fatal: app falls back gracefully when backend config is unreachable
      });
  }, []);

  useEffect(() => {
    let active = true;
    let sawWakeDuringAttempt = isServerWaking();
    const unsub = subscribeWakeState((waking) => {
      if (waking) sawWakeDuringAttempt = true;
    });

    restoreSession().then(() => {
      unsub();
      if (active && !sawWakeDuringAttempt && !isServerWaking()) {
        sessionSyncedRef.current = true;
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const handleServerAwake = useCallback(() => {
    loadPublicConfig();
    if (!sessionSyncedRef.current) {
      restoreSession().then(() => {
        if (!isServerWaking()) {
          sessionSyncedRef.current = true;
        }
      });
    }
  }, [loadPublicConfig]);

  return (
    <TourProvider>
      <div className="flex flex-col min-h-screen w-full overflow-x-clip bg-night text-blush">
        <ServerWakeOverlay onAwake={handleServerAwake} />
        <ScrollToTop />
        <Header demoEnabled={publicConfig?.demoEnabled !== false} />

        <main className="flex-1 max-w-[1160px] w-full mx-auto px-4 pt-4 pb-12 sm:px-6 sm:pt-8 sm:pb-16 min-w-0">
          <div key={pathname} className="page-enter">
            <Routes>
              <Route path="/" element={<HomePage publicConfig={publicConfig} />} />
              <Route path="/login" element={<LoginPage publicConfig={publicConfig} />} />
              <Route path="/demo/:scenarioId" element={<DemoTourPage publicConfig={publicConfig} />} />
              <Route path="/request/new" element={<CreateRequestPage publicConfig={publicConfig} />} />
              <Route path="/r/:code" element={<LiveDashboardPage />} />
              <Route path="/register-donor" element={<DonorOnboardingPage publicConfig={publicConfig} />} />
              <Route path="/respond/:code" element={<DonorResponsePage />} />
              <Route path="/live-data" element={<LiveDataPage />} />
              <Route path="/disclaimer" element={<DisclaimerPage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </div>
        </main>

        <SiteFooter extraBottomPadding={pathname === '/'} demoEnabled={publicConfig?.demoEnabled !== false} />
      </div>
    </TourProvider>
  );
}
