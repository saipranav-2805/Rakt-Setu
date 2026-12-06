import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, Ambulance, CheckCircle2, Heart, LogIn, LogOut, Play, ShieldCheck, Sparkles } from 'lucide-react';
import OtpVerification, { OtpVerifiedResult } from '../components/OtpVerification';
import {
  ApiError,
  PublicOtpConfig,
  clearAuthSession,
  demoAPI,
  getStoredToken,
  getStoredUser,
  setDemoSession,
} from '../services/api';

interface LoginPageProps {
  publicConfig?: PublicOtpConfig | null;
}

export default function LoginPage({ publicConfig }: LoginPageProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [phone, setPhone] = useState('');
  const [verified, setVerified] = useState(false);
  const [launchingDemo, setLaunchingDemo] = useState(false);
  const [demoError, setDemoError] = useState('');

  const [currentUser, setCurrentUser] = useState(() =>
    getStoredToken() ? getStoredUser() : null
  );

  const showDemoEntry = publicConfig?.demoEnabled === true;

  const rawRedirect = searchParams.get('redirect');
  const safeRedirect =
    rawRedirect && rawRedirect.startsWith('/') && !rawRedirect.startsWith('//')
      ? rawRedirect
      : null;

  const handleVerified = (result: OtpVerifiedResult) => {
    setVerified(true);
    setCurrentUser(result.user);
    if (safeRedirect) {
      navigate(safeRedirect, { replace: true });
    } else if (result.user.role === 'admin') {
      navigate('/admin', { replace: true });
    } else {
      navigate('/', { replace: true });
    }
  };

  const handleSignOut = () => {
    clearAuthSession();
    setCurrentUser(null);
    setVerified(false);
  };

  const handleTryDemo = async () => {
    setLaunchingDemo(true);
    setDemoError('');
    try {
      const res = await demoAPI.createSession();
      if (res.data?.success && res.data.scenarioId && res.data.accessToken) {
        setDemoSession(res.data.scenarioId, res.data.accessToken);
        navigate(`/demo/${res.data.scenarioId}`);
      }
    } catch (err) {
      const apiErr = err as ApiError;
      setDemoError(apiErr.message || 'Interactive demo is currently unavailable.');
    } finally {
      setLaunchingDemo(false);
    }
  };

  return (
    <div className={`${!currentUser && showDemoEntry ? 'max-w-3xl' : 'max-w-md'} mx-auto space-y-6`}>
      <div className="text-center space-y-2">
        <div className="inline-flex items-center space-x-2 bg-blood-100 text-blood-800 px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider">
          <LogIn className="w-3.5 h-3.5" />
          <span>Account Sign In</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-black text-slate-800 tracking-tight">
          Sign in to RaktSetu
        </h1>
        <p className="text-sm text-slate-500">
          Verify your mobile number with a one-time code to manage requests or donor status
        </p>
      </div>

      {currentUser ? (
        <div className="bg-white rounded-2xl shadow-sm border border-emerald-200 p-5 sm:p-8 space-y-5">
          <div className="flex items-center space-x-3">
            <div className="w-12 h-12 bg-emerald-100 rounded-2xl flex items-center justify-center flex-shrink-0">
              <CheckCircle2 className="w-6 h-6 text-emerald-600" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                Signed In
              </div>
              <div className="text-lg font-black text-slate-800 truncate">{currentUser.name}</div>
              <div className="text-xs text-slate-600 break-all">
                {currentUser.phone} · <span className="capitalize font-semibold">{currentUser.role}</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5">
            {currentUser.role === 'admin' && (
              <Link
                to="/admin"
                className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-3 rounded-xl text-sm text-center"
              >
                Open Admin Moderation
              </Link>
            )}
            <Link
              to="/request/new"
              className="w-full bg-blood-700 hover:bg-blood-800 text-white font-bold py-3 rounded-xl text-sm text-center flex items-center justify-center space-x-2"
            >
              <Ambulance className="w-4 h-4" aria-hidden="true" />
              <span>Raise Emergency Request</span>
            </Link>
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold py-3 rounded-xl text-sm flex items-center justify-center space-x-2 border border-slate-200"
            >
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>Sign Out / Switch Number</span>
            </button>
          </div>
        </div>
      ) : (
        <div className={showDemoEntry ? 'grid grid-cols-1 md:grid-cols-5 gap-5 items-stretch' : ''}>
          <div className={`${showDemoEntry ? 'md:col-span-3' : ''} min-w-0 bg-white rounded-2xl shadow-sm border border-slate-200 p-4 sm:p-8 space-y-5`}>
            <OtpVerification
              phone={phone}
              onPhoneChange={setPhone}
              purpose="login"
              onVerified={handleVerified}
              publicConfig={publicConfig}
              verified={verified}
              onResetVerification={() => setVerified(false)}
              verifyButtonLabel="Verify & Sign In"
            />

            <div className="border-t border-slate-100 pt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span className="flex items-center space-x-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />
                <span>Passwordless OTP</span>
              </span>
              <Link
                to="/register-donor"
                className="inline-flex items-center space-x-1 font-bold text-blood-700 hover:text-blood-800"
              >
                <Heart className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Register as Donor</span>
              </Link>
            </div>
          </div>

          {showDemoEntry && (
            <div className="md:col-span-2 min-w-0 bg-gradient-to-br from-slate-900 via-blood-950 to-slate-900 text-white rounded-2xl shadow-lg border border-blood-800/60 p-5 sm:p-6 flex flex-col justify-between space-y-5">
              <div className="space-y-3">
                <div className="inline-flex items-center space-x-1.5 bg-amber-400/15 border border-amber-400/30 text-amber-300 px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider">
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Recruiter & Reviewer Tour</span>
                </div>
                <h2 className="text-lg font-black leading-snug">
                  Explore the Live Wave & Concurrency Engine
                </h2>
                <p className="text-xs text-slate-200 leading-relaxed">
                  Watch an isolated B+ emergency request scan nearby seeded donors, escalate from 5 km to 15 km, handle simultaneous accepts atomically, and verify the SHA-256 audit chain — no OTP or real account needed.
                </p>
              </div>

              <div className="space-y-2.5">
                {demoError && (
                  <div
                    role="alert"
                    className="bg-rose-950/90 border border-rose-500/50 text-rose-100 text-xs px-3 py-2 rounded-xl flex items-center space-x-2"
                  >
                    <AlertCircle className="w-4 h-4 text-rose-300 flex-shrink-0" aria-hidden="true" />
                    <span>{demoError}</span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleTryDemo}
                  disabled={launchingDemo}
                  className="w-full bg-amber-400 hover:bg-amber-300 text-slate-950 font-black py-3.5 px-4 rounded-xl text-sm flex items-center justify-center space-x-2 shadow-lg disabled:opacity-60 focus-visible:outline-white"
                >
                  {launchingDemo ? (
                    <span className="w-4 h-4 border-2 border-slate-950 border-t-transparent rounded-full animate-spin" />
                  ) : (
                    <Play className="w-4 h-4 fill-slate-950" aria-hidden="true" />
                  )}
                  <span>{launchingDemo ? 'Starting Demo...' : 'Try Demo (no login)'}</span>
                </button>
                <p className="text-[11px] text-slate-300 text-center">
                  Demo data is synthetic · Never touches your real session
                </p>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
