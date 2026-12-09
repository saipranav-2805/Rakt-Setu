import { useCallback, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, Ambulance, CheckCircle2, LogOut, Play } from 'lucide-react';
import OtpVerification, { OtpVerifiedResult } from '../components/OtpVerification';
import { PageHeader } from '../components/ui';
import RequestsNearYou from '../components/RequestsNearYou';
import {
  ApiError,
  PublicOtpConfig,
  authAPI,
  clearAuthSession,
  demoAPI,
  getStoredToken,
  getStoredUser,
  setDemoSession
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
  const [currentUser, setCurrentUser] = useState(() => (getStoredToken() ? getStoredUser() : null));
  const [isDonor, setIsDonor] = useState(true);
  const markNotDonor = useCallback(() => setIsDonor(false), []);

  const showDemoEntry = publicConfig?.demoEnabled === true;
  const rawRedirect = searchParams.get('redirect');
  const safeRedirect = rawRedirect && rawRedirect.startsWith('/') && !rawRedirect.startsWith('//') ? rawRedirect : null;

  const handleVerified = (result: OtpVerifiedResult) => {
    setVerified(true);
    setCurrentUser(result.user);
    // Members land on their account page (requests near them) unless they were sent here from elsewhere.
    if (safeRedirect) navigate(safeRedirect, { replace: true });
  };

  const handleSignOut = async () => {
    // End the session on the server first, or its cookie would sign you straight back in.
    try {
      await authAPI.logout();
    } catch {
      /* the server may be asleep; still sign out here */
    }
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
      setDemoError((err as ApiError).message || 'The demo isn’t available right now. Try again in a moment.');
    } finally {
      setLaunchingDemo(false);
    }
  };

  return (
    <div className="max-w-xl mx-auto">
      <PageHeader title={currentUser ? 'You’re signed in' : 'Sign in'} subtitle={currentUser ? undefined : 'No password. We email you a 6-digit code.'} />

      {currentUser ? (
        <div className="paper p-6 sm:p-8 space-y-6 step-enter">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-8 h-8 text-[#15803D] flex-shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <div className="font-display font-semibold text-2xl truncate">{currentUser.name}</div>
              <div className="field-hint break-all">
                {currentUser.phone} · <span className="capitalize">{currentUser.role}</span>
              </div>
            </div>
          </div>
          {isDonor && <RequestsNearYou onNotDonor={markNotDonor} />}
          <div className="grid gap-3">
            {!isDonor && (
              <Link to="/register-donor" className="btn btn-ghost">
                <span>Become a donor too</span>
              </Link>
            )}
            <Link to="/request/new" className="btn btn-primary">
              <Ambulance className="w-4 h-4" aria-hidden="true" />
              <span>Start emergency request</span>
            </Link>
            <button type="button" onClick={handleSignOut} className="btn btn-ghost">
              <LogOut className="w-4 h-4" aria-hidden="true" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="paper p-5 sm:p-8 step-enter">
            <OtpVerification
              phone={phone}
              onPhoneChange={setPhone}
              purpose="login"
              onVerified={handleVerified}
              publicConfig={publicConfig}
              verified={verified}
              onResetVerification={() => setVerified(false)}
              verifyButtonLabel="Verify and sign in"
            />
            <p className="field-hint mt-6 text-center">
              New here?{' '}
              <Link to="/register-donor" className="font-semibold text-[#2A0A12] underline underline-offset-2">
                Register as a donor
              </Link>
            </p>
          </div>

          {showDemoEntry && (
            <div className="mt-6 rounded-2xl border border-night-line bg-night-2 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center gap-4 justify-between text-blush">
              <div>
                <h2 className="font-display font-semibold text-xl">Just looking around?</h2>
                <p className="text-blush-muted text-[15px] mt-1">Run a simulated request without an account. Nobody is contacted.</p>
                {demoError && (
                  <p role="alert" className="mt-2 flex items-center gap-2 text-[14px] text-blush">
                    <AlertCircle className="w-4 h-4" aria-hidden="true" />
                    {demoError}
                  </p>
                )}
              </div>
              <button type="button" onClick={handleTryDemo} disabled={launchingDemo} className="btn bg-plasma text-night flex-shrink-0">
                {launchingDemo ? (
                  <span className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="w-4 h-4" aria-hidden="true" />
                )}
                <span>{launchingDemo ? 'Starting…' : 'Run the demo'}</span>
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
