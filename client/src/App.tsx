import { useCallback, useEffect, useRef, useState } from 'react';
import { Routes, Route, Link, useLocation, useNavigate } from 'react-router-dom';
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
import { Heart, Users, Droplets, LogIn, UserCheck, Compass, CircleHelp } from 'lucide-react';
import { TourProvider, useSiteTour } from './tour/TourContext';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
}

function Header() {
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
  const location = useLocation();
  const navigate = useNavigate();
  const { restart } = useSiteTour();
  const isHome = location.pathname === '/';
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

  const handleHowItWorks = () => {
    const scrollTarget = () => {
      const el = document.getElementById('how-it-works');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };
    if (isHome) {
      scrollTarget();
    } else {
      navigate('/');
      window.setTimeout(scrollTarget, 120);
    }
  };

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
            <button
              type="button"
              onClick={handleHowItWorks}
              className="hidden md:inline-flex items-center gap-1.5 min-h-[44px] px-3 py-2 rounded-lg text-base font-medium text-white/95 hover:text-white hover:bg-white/10 whitespace-nowrap focus-visible:outline-white"
            >
              <CircleHelp className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
              <span>How it works</span>
            </button>

            <button
              type="button"
              onClick={(e) => restart(e.currentTarget)}
              aria-label="Take a tour"
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] min-w-[44px] px-2.5 md:px-3 py-2 rounded-lg text-sm md:text-base font-medium text-white hover:bg-white/10 whitespace-nowrap focus-visible:outline-white"
            >
              <Compass className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
              <span className="md:hidden">Tour</span>
              <span className="hidden md:inline">Take a tour</span>
            </button>

            <Link
              to="/register-donor"
              className="hidden md:inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 mx-1 rounded-xl text-base font-bold border-2 border-white/85 text-white hover:bg-white hover:text-night whitespace-nowrap focus-visible:outline-white"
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
    </header>
  );
}

function Footer({ extraBottomPadding }: { extraBottomPadding: boolean }) {
  const { restart } = useSiteTour();
  return (
    <footer
      className={`bg-night border-t border-night-line ${
        extraBottomPadding ? 'pb-[calc(112px+env(safe-area-inset-bottom))] md:pb-0' : ''
      }`}
    >
      <div className="max-w-[1160px] mx-auto px-4 py-8 sm:px-6">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 mb-6">
          <div>
            <div className="flex items-center space-x-2 mb-2">
              <Droplets className="w-4 h-4 text-rose-400" aria-hidden="true" />
              <span className="font-bold text-white text-base">RaktSetu</span>
            </div>
            <p className="text-sm text-slate-200 leading-relaxed">
              Inspired by the Rakt Khoj pitch. Independent implementation. Demo data is synthetic. Not a medical service; final eligibility is decided by a blood bank or doctor.
            </p>
          </div>
          <div>
            <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider mb-2">Compliance &amp; Links</h4>
            <ul className="text-sm text-slate-200 space-y-1">
              <li>Delete-my-data supported (DPDP Act 2023 principles)</li>
              <li>NBTC Voluntary Donation Guidelines</li>
              <li>Donor cooldown: 90-day (M) / 120-day (F)</li>
              <li>
                <Link
                  to="/disclaimer"
                  className="inline-flex items-center min-h-[44px] text-rose-200 hover:text-white underline underline-offset-2 font-semibold focus-visible:outline-white"
                >
                  Medical &amp; Legal Disclaimer
                </Link>
              </li>
              <li className="flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={(e) => restart(e.currentTarget)}
                  className="inline-flex items-center min-h-[44px] text-rose-200 hover:text-white underline underline-offset-2 font-semibold focus-visible:outline-white"
                >
                  Take a tour
                </button>
                <Link
                  to="/live-data"
                  className="inline-flex items-center min-h-[44px] text-slate-300 hover:text-white underline underline-offset-2 text-xs font-medium focus-visible:outline-white"
                >
                  Live data
                </Link>
              </li>
            </ul>
          </div>
          <div>
            <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider mb-2">Architecture</h4>
            <ul className="text-sm text-slate-200 space-y-1.5">
              <li>MongoDB 2dsphere ($geoNear) · Atomic Updates</li>
              <li>In-Process Wave Scheduler &amp; Boot Reconciliation</li>
              <li>HMAC-SHA256 OTP · TTL Rate Limiting</li>
              <li>Hash-Chained Audit Log · Server-Sent Events</li>
            </ul>
          </div>
        </div>
        <div className="border-t border-slate-800 pt-4 text-center">
          <p className="text-sm text-slate-200 leading-relaxed max-w-2xl mx-auto">
            <strong className="text-white">Medical Disclaimer:</strong> RaktSetu is a voluntary coordination platform.
            We do not provide medical screening, diagnosis, or sell blood. Selling blood is illegal under Indian law.{' '}
            <Link
              to="/disclaimer"
              className="text-rose-200 hover:text-white underline underline-offset-2 font-semibold focus-visible:outline-white"
            >
              Read Medical &amp; Legal Disclaimer
            </Link>
            .
          </p>
        </div>
      </div>
    </footer>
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
      <div className="flex flex-col min-h-screen w-full overflow-x-hidden bg-night text-blush">
        <ServerWakeOverlay onAwake={handleServerAwake} />
        <ScrollToTop />
        <Header />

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
            </Routes>
          </div>
        </main>

        <Footer extraBottomPadding={pathname === '/'} />
      </div>
    </TourProvider>
  );
}
