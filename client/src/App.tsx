import { useCallback, useEffect, useRef, useState } from 'react';
import { Routes, Route, Link, useLocation } from 'react-router-dom';
import HomePage from './pages/HomePage';
import CreateRequestPage from './pages/CreateRequestPage';
import LiveDashboardPage from './pages/LiveDashboardPage';
import DonorOnboardingPage from './pages/DonorOnboardingPage';
import DonorResponsePage from './pages/DonorResponsePage';
import AdminPage from './pages/AdminPage';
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
import { Heart, Users, ShieldAlert, Droplets, LogIn, UserCheck, Compass } from 'lucide-react';
import { TourProvider, useSiteTour } from './tour/TourContext';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [pathname]);
  return null;
}

function Header() {
  const location = useLocation();
  const isHome = location.pathname === '/';
  const { restart } = useSiteTour();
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

  return (
    <header className="bg-gradient-to-r from-blood-900 via-blood-800 to-blood-900 text-white sticky top-0 z-50 shadow-lg">
      <div className="max-w-6xl mx-auto px-3 sm:px-4 py-0">
        <div className="flex items-center justify-between h-16 gap-2">
          {/* Logo */}
          <Link
            to="/"
            className="flex items-center space-x-2 sm:space-x-3 group min-w-0 focus-visible:outline-white rounded-xl"
          >
            <div className="w-8 h-8 sm:w-9 sm:h-9 bg-white/15 rounded-xl flex items-center justify-center backdrop-blur-sm border border-white/20 flex-shrink-0">
              <Droplets className="w-4 h-4 sm:w-5 sm:h-5 text-blood-200 heartbeat" aria-hidden="true" />
            </div>
            <div className="flex flex-col leading-none min-w-0">
              <span className="font-black text-lg sm:text-xl tracking-tight text-white truncate">RaktSetu</span>
              <span className="text-[9px] text-blood-200 font-semibold uppercase tracking-widest -mt-0.5 truncate">
                Emergency Blood Platform
              </span>
            </div>
          </Link>

          {/* Nav */}
          <nav aria-label="Primary navigation" className="flex items-center gap-1 sm:gap-1.5 flex-shrink-0">
            {!isHome && (
              <Link
                to="/"
                className="hidden sm:flex items-center space-x-1.5 text-sm font-medium text-blood-100 hover:text-white hover:bg-white/10 px-3 py-2 rounded-lg focus-visible:outline-white"
              >
                <Heart className="w-4 h-4" aria-hidden="true" />
                <span>Home</span>
              </Link>
            )}
            <button
              type="button"
              onClick={(e) => restart(e.currentTarget)}
              aria-label="Take a tour"
              className="flex items-center justify-center space-x-1.5 text-sm font-medium text-blood-100 hover:text-white hover:bg-white/10 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 px-2.5 sm:px-3 py-2 rounded-lg transition-all whitespace-nowrap focus-visible:outline-white"
            >
              <Compass className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Tour</span>
            </button>
            <Link
              to="/register-donor"
              className="flex items-center space-x-1.5 text-xs sm:text-sm font-semibold bg-white/10 hover:bg-white/20 text-white px-2.5 sm:px-3.5 py-2 rounded-lg border border-white/15 transition-all whitespace-nowrap focus-visible:outline-white"
            >
              <Users className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Become a Donor</span>
              <span className="sm:hidden">Donate</span>
            </Link>
            <Link
              to="/login"
              aria-label={currentUser ? 'Account' : 'Sign In'}
              className="flex items-center space-x-1.5 text-sm font-medium text-blood-100 hover:text-white hover:bg-white/10 px-2.5 sm:px-3 py-2 rounded-lg transition-all whitespace-nowrap focus-visible:outline-white"
            >
              {currentUser ? (
                <>
                  <UserCheck className="w-4 h-4 text-emerald-300" aria-hidden="true" />
                  <span className="hidden sm:inline">Account</span>
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Sign In</span>
                </>
              )}
            </Link>
            <Link
              to="/admin"
              aria-label="Admin"
              className="flex items-center space-x-1 text-xs font-medium text-blood-200 hover:text-white px-2 sm:px-2.5 py-2 rounded-lg transition-all whitespace-nowrap focus-visible:outline-white"
            >
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Admin</span>
            </Link>
          </nav>
        </div>
      </div>
    </header>
  );
}

function Footer() {
  const { restart } = useSiteTour();
  return (
    <footer className="bg-slate-900 border-t border-slate-800">
      <div className="max-w-6xl mx-auto px-4 py-8 sm:px-6">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 mb-6">
          <div>
            <div className="flex items-center space-x-2 mb-2">
              <Droplets className="w-4 h-4 text-blood-500" aria-hidden="true" />
              <span className="font-bold text-white text-sm">RaktSetu</span>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Inspired by the Rakt Khoj pitch. Independent implementation. Demo data is synthetic. Not a medical service; final eligibility is decided by a blood bank or doctor.
            </p>
          </div>
          <div>
            <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider mb-2">Compliance</h4>
            <ul className="text-xs text-slate-300 space-y-1">
              <li>DPDP Act 2023 — Data Privacy</li>
              <li>NBTC Voluntary Donation Guidelines</li>
              <li>Donor cooldown: 90-day (M) / 120-day (F)</li>
              <li>
                <Link
                  to="/disclaimer"
                  className="inline-block text-blood-200 hover:text-white underline underline-offset-2 font-semibold focus-visible:outline-white"
                >
                  Medical &amp; Legal Disclaimer
                </Link>
              </li>
              <li>
                <button
                  type="button"
                  onClick={(e) => restart(e.currentTarget)}
                  className="inline-block text-blood-200 hover:text-white underline underline-offset-2 font-semibold focus-visible:outline-white"
                >
                  Take a tour
                </button>
              </li>
            </ul>
          </div>
          <div>
            <h4 className="text-xs font-bold text-slate-200 uppercase tracking-wider mb-2">Architecture</h4>
            <ul className="text-xs text-slate-300 space-y-1">
              <li>MongoDB 2dsphere ($geoNear) · Atomic Updates</li>
              <li>In-Process Wave Scheduler &amp; Boot Reconciliation</li>
              <li>HMAC-SHA256 WhatsApp OTP + Signed Webhooks</li>
              <li>Hash-Chained Audit Log · Server-Sent Events</li>
            </ul>
          </div>
        </div>
        <div className="border-t border-slate-800 pt-4 text-center">
          <p className="text-xs text-slate-300 leading-relaxed max-w-2xl mx-auto">
            <strong className="text-white">Medical Disclaimer:</strong> RaktSetu is a voluntary coordination platform.
            We do not provide medical screening, diagnosis, or sell blood. Selling blood is illegal under Indian law.{' '}
            <Link
              to="/disclaimer"
              className="text-blood-200 hover:text-white underline underline-offset-2 font-semibold focus-visible:outline-white"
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
      <div className="flex flex-col min-h-screen w-full overflow-x-hidden bg-slate-50">
        <ServerWakeOverlay onAwake={handleServerAwake} />
        <ScrollToTop />
        <Header />

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 pt-6 pb-12 sm:px-6 sm:pt-8 sm:pb-16 min-w-0">
          <Routes>
            <Route path="/" element={<HomePage publicConfig={publicConfig} />} />
            <Route path="/login" element={<LoginPage publicConfig={publicConfig} />} />
            <Route path="/demo/:scenarioId" element={<DemoTourPage publicConfig={publicConfig} />} />
            <Route path="/request/new" element={<CreateRequestPage publicConfig={publicConfig} />} />
            <Route path="/r/:code" element={<LiveDashboardPage />} />
            <Route path="/register-donor" element={<DonorOnboardingPage publicConfig={publicConfig} />} />
            <Route path="/respond/:code" element={<DonorResponsePage />} />
            <Route path="/admin" element={<AdminPage publicConfig={publicConfig} />} />
            <Route path="/disclaimer" element={<DisclaimerPage />} />
          </Routes>
        </main>

        <Footer />
      </div>
    </TourProvider>
  );
}
