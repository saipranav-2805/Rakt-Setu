import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Ambulance, CheckCircle2, Heart, LogIn, LogOut, ShieldCheck } from 'lucide-react';
import OtpVerification, { OtpVerifiedResult } from '../components/OtpVerification';
import {
  PublicOtpConfig,
  clearAuthSession,
  getStoredToken,
  getStoredUser,
} from '../services/api';

interface LoginPageProps {
  publicConfig?: PublicOtpConfig | null;
}

export default function LoginPage({ publicConfig }: LoginPageProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [phone, setPhone] = useState('');
  const [verified, setVerified] = useState(false);

  const [currentUser, setCurrentUser] = useState(() =>
    getStoredToken() ? getStoredUser() : null
  );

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

  return (
    <div className="max-w-md mx-auto space-y-6">
      <div className="text-center space-y-2">
        <div className="inline-flex items-center space-x-2 bg-blood-100 text-blood-800 px-3 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider">
          <LogIn className="w-3.5 h-3.5" />
          <span>Account Sign In</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-black text-slate-800 tracking-tight">
          Sign in to RaktSetu
        </h1>
        <p className="text-sm text-slate-500">
          Verify your mobile number via WhatsApp OTP to manage requests or donor status
        </p>
      </div>

      {currentUser ? (
        <div className="bg-white rounded-2xl shadow-sm border border-emerald-200 p-6 sm:p-8 space-y-5">
          <div className="flex items-center space-x-3">
            <div className="w-12 h-12 bg-emerald-100 rounded-2xl flex items-center justify-center flex-shrink-0">
              <CheckCircle2 className="w-6 h-6 text-emerald-600" />
            </div>
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                Signed In
              </div>
              <div className="text-lg font-black text-slate-800">{currentUser.name}</div>
              <div className="text-xs text-slate-500">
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
              <Ambulance className="w-4 h-4" />
              <span>Raise Emergency Request</span>
            </Link>
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold py-3 rounded-xl text-sm flex items-center justify-center space-x-2 border border-slate-200"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out / Switch Number</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 sm:p-8 space-y-5">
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

          <div className="border-t border-slate-100 pt-4 flex items-center justify-between text-xs text-slate-500">
            <span className="flex items-center space-x-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              <span>Passwordless OTP</span>
            </span>
            <Link
              to="/register-donor"
              className="inline-flex items-center space-x-1 font-bold text-blood-700 hover:text-blood-800"
            >
              <Heart className="w-3.5 h-3.5" />
              <span>Register as Donor</span>
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
