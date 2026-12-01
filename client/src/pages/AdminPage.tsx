import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle,
  Droplets,
  Eye,
  Lock,
  LogOut,
  RefreshCw,
  ShieldAlert,
  UserX,
} from 'lucide-react';
import OtpVerification, { OtpVerifiedResult } from '../components/OtpVerification';
import {
  AdminRequestFilter,
  ApiError,
  PublicOtpConfig,
  adminAPI,
  clearAuthSession,
  getStoredToken,
  getStoredUser,
} from '../services/api';

type AdminAuthState = 'checking' | 'unauthenticated' | 'forbidden' | 'authenticated';

const QUEUE_FILTER_OPTIONS: { value: AdminRequestFilter; label: string }[] = [
  { value: 'real', label: 'Real Queue' },
  { value: 'all', label: 'Include Demo' },
  { value: 'demo', label: 'Demo Only' },
];

interface AdminPageProps {
  publicConfig?: PublicOtpConfig | null;
}

export default function AdminPage({ publicConfig }: AdminPageProps) {
  const [authState, setAuthState] = useState<AdminAuthState>('checking');
  const [phone, setPhone] = useState('');
  const [queueFilter, setQueueFilter] = useState<AdminRequestFilter>('real');
  const [flaggedRequests, setFlaggedRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const fetchFlagged = useCallback(async (isRefresh = false, filter: AdminRequestFilter = queueFilter) => {
    const token = getStoredToken();
    if (!token) {
      setAuthState('unauthenticated');
      setLoading(false);
      setRefreshing(false);
      return;
    }

    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');

    try {
      const res = await adminAPI.getFlaggedRequests(filter);
      if (res.data.success) {
        setFlaggedRequests(res.data.requests || []);
        setAuthState('authenticated');
      }
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.status === 401) {
        clearAuthSession();
        setAuthState('unauthenticated');
        setError('Your session expired. Please verify an administrator mobile number.');
      } else if (apiErr.status === 403) {
        setAuthState('forbidden');
        setError(apiErr.message || 'Insufficient permissions for administrator moderation.');
      } else {
        setError(apiErr.message || 'Failed to load flagged requests.');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [queueFilter]);

  useEffect(() => {
    fetchFlagged();
  }, [fetchFlagged]);

  const handleAdminVerified = (result: OtpVerifiedResult) => {
    setError('');
    if (result.user.role !== 'admin') {
      setAuthState('forbidden');
      return;
    }
    setAuthState('authenticated');
    fetchFlagged();
  };

  const handleSignOut = () => {
    clearAuthSession();
    setFlaggedRequests([]);
    setError('');
    setAuthState('unauthenticated');
  };

  const handleBanUser = async (userId: string, userName: string) => {
    if (!userId) return;
    if (!confirm(`Ban user "${userName || 'this user'}"? This action cannot be undone.`)) return;

    setError('');
    try {
      const res = await adminAPI.banUser(userId, 'Flagged for suspicious or abusive activity');
      if (res.data.success) {
        await fetchFlagged(true);
      }
    } catch (err) {
      const apiErr = err as ApiError;
      if (apiErr.status === 401) {
        clearAuthSession();
        setAuthState('unauthenticated');
        setError('Your session expired. Please sign in again.');
      } else if (apiErr.status === 403) {
        setAuthState('forbidden');
        setError(apiErr.message || 'Administrator permissions required to ban users.');
      } else {
        setError(apiErr.message || 'Failed to ban user.');
      }
    }
  };

  const getRiskColor = (score: number) => {
    if (score >= 0.8) return 'bg-red-100 text-red-800 border-red-200';
    if (score >= 0.5) return 'bg-orange-100 text-orange-800 border-orange-200';
    return 'bg-yellow-100 text-yellow-800 border-yellow-200';
  };

  const getRiskLabel = (score: number) => {
    if (score >= 0.8) return 'HIGH';
    if (score >= 0.5) return 'MEDIUM';
    return 'LOW';
  };

  if (authState === 'checking' && loading) {
    return (
      <div className="max-w-md mx-auto bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
        <div className="w-8 h-8 border-2 border-blood-700 border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-sm font-medium text-slate-600">Checking administrator session...</p>
      </div>
    );
  }

  if (authState === 'unauthenticated') {
    return (
      <div className="max-w-md mx-auto space-y-5">
        <div className="bg-gradient-to-r from-slate-800 to-slate-900 rounded-2xl p-6 text-white flex items-center space-x-4">
          <div className="w-12 h-12 bg-white/10 rounded-xl flex items-center justify-center border border-white/15">
            <ShieldAlert className="w-6 h-6 text-rose-300" />
          </div>
          <div>
            <h1 className="text-xl font-black">Admin Moderation Sign In</h1>
            <p className="text-slate-400 text-xs mt-0.5">
              Verify an authorized administrator mobile number to access the risk queue
            </p>
          </div>
        </div>

        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6 sm:p-8 space-y-4">
          {error && (
            <div className="bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium px-4 py-3 rounded-xl flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <OtpVerification
            phone={phone}
            onPhoneChange={setPhone}
            purpose="login"
            role="admin"
            publicConfig={publicConfig}
            onVerified={handleAdminVerified}
            phoneLabel="Administrator Mobile Number"
            verifyButtonLabel="Verify & Access Moderation"
          />
        </div>
      </div>
    );
  }

  if (authState === 'forbidden') {
    const currentUser = getStoredUser();
    return (
      <div className="max-w-md mx-auto bg-white rounded-2xl shadow-sm border border-rose-200 p-8 text-center space-y-5">
        <div className="w-16 h-16 bg-rose-100 rounded-2xl flex items-center justify-center mx-auto">
          <Lock className="w-8 h-8 text-rose-600" />
        </div>
        <div className="space-y-1.5">
          <span className="inline-block text-[11px] font-black uppercase tracking-wider bg-rose-100 text-rose-800 px-3 py-1 rounded-full">
            403 · Access Denied
          </span>
          <h1 className="text-xl font-black text-slate-800">Administrator Access Required</h1>
          <p className="text-xs text-slate-600 leading-relaxed">
            {error || 'Your signed-in account does not have administrator privileges.'}
          </p>
          {currentUser && (
            <p className="text-xs text-slate-500 pt-1">
              Signed in as <strong>{currentUser.phone}</strong> ({currentUser.role})
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={handleSignOut}
            className="w-full bg-slate-900 hover:bg-slate-800 text-white font-bold py-3 rounded-xl text-sm"
          >
            Sign in with an Admin Number
          </button>
          <Link
            to="/"
            className="w-full bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold py-3 rounded-xl text-sm border border-slate-200"
          >
            Return to Home
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* Header */}
      <div className="bg-gradient-to-r from-slate-800 to-slate-900 rounded-2xl p-6 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center space-x-4">
          <div className="w-12 h-12 bg-white/10 rounded-xl flex items-center justify-center border border-white/15">
            <ShieldAlert className="w-6 h-6 text-rose-300" />
          </div>
          <div>
            <h1 className="text-xl font-black">Platform Moderation</h1>
            <p className="text-slate-400 text-xs mt-0.5">Review flagged requests and manage user bans</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => fetchFlagged(true)}
            disabled={refreshing}
            className="flex items-center space-x-2 bg-white/10 hover:bg-white/20 border border-white/15 text-white font-semibold px-4 py-2 rounded-xl text-sm disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleSignOut}
            className="flex items-center space-x-1.5 bg-white/10 hover:bg-rose-500/30 border border-white/15 text-slate-200 hover:text-white font-semibold px-3.5 py-2 rounded-xl text-sm"
          >
            <LogOut className="w-4 h-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-xs font-medium px-4 py-3 rounded-xl flex items-center space-x-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Stats row */}
      <div className="grid grid-cols-3 gap-4">
        {[
          { label: 'Flagged Requests', value: flaggedRequests.length, icon: AlertTriangle, color: 'text-rose-600 bg-rose-100' },
          { label: 'High Risk (≥0.8)', value: flaggedRequests.filter(r => r.riskScore >= 0.8).length, icon: ShieldAlert, color: 'text-red-600 bg-red-100' },
          { label: 'Under Review', value: flaggedRequests.filter(r => r.state === 'ACTIVE').length, icon: Eye, color: 'text-amber-600 bg-amber-100' },
        ].map(({ label, value, icon: Icon, color }) => (
          <div key={label} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm">
            <div className={`w-9 h-9 rounded-xl flex items-center justify-center mb-3 ${color}`}>
              <Icon className="w-4 h-4" />
            </div>
            <div className="text-2xl font-black text-slate-800">{value}</div>
            <div className="text-xs text-slate-500 mt-0.5">{label}</div>
          </div>
        ))}
      </div>

      {/* Main queue */}
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
          <div className="flex items-center space-x-2 flex-wrap gap-y-1.5">
            <AlertTriangle className="w-4 h-4 text-rose-500" />
            <h2 className="font-black text-slate-800">Risk Queue</h2>
            {flaggedRequests.length > 0 && (
              <span className="text-xs bg-rose-100 text-rose-800 font-bold px-2.5 py-1 rounded-full border border-rose-200">
                {flaggedRequests.length} flagged
              </span>
            )}
            {queueFilter !== 'real' && (
              <span className="inline-flex items-center bg-amber-100 text-amber-800 border border-amber-200 px-2.5 py-0.5 rounded-full text-[11px] font-bold">
                Demo data is synthetic
              </span>
            )}
          </div>

          <div
            role="group"
            aria-label="Queue Demo Filter"
            className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 self-start sm:self-auto"
          >
            {QUEUE_FILTER_OPTIONS.map((opt) => {
              const active = queueFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setQueueFilter(opt.value);
                    void fetchFlagged(true, opt.value);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                    active
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {loading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="animate-pulse bg-slate-100 rounded-xl h-20" />
            ))}
          </div>
        ) : flaggedRequests.length === 0 ? (
          <div className="text-center py-12 space-y-4">
            <div className="w-16 h-16 bg-emerald-100 rounded-full flex items-center justify-center mx-auto">
              <CheckCircle className="w-8 h-8 text-emerald-500" />
            </div>
            <div>
              <h3 className="font-black text-slate-800 text-lg">Queue is Clear</h3>
              <p className="text-sm text-slate-500 mt-1">No requests currently exceed the risk threshold.</p>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {flaggedRequests.map((req) => (
              <div
                key={req._id}
                className="flex flex-col sm:flex-row sm:items-center justify-between p-4 rounded-2xl border border-rose-200 bg-rose-50/30 gap-4"
              >
                <div className="flex items-start space-x-4">
                  <div className="w-10 h-10 bg-rose-100 rounded-xl flex items-center justify-center flex-shrink-0">
                    <Droplets className="w-5 h-5 text-rose-600" />
                  </div>
                  <div>
                    <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                      <span className="font-black text-slate-800">#{req.code}</span>
                      {req.isDemo === true && (
                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                          DEMO (SYNTHETIC)
                        </span>
                      )}
                      <span className={`text-[10px] font-black px-2.5 py-1 rounded-full border ${getRiskColor(req.riskScore)}`}>
                        {getRiskLabel(req.riskScore)} RISK · {(req.riskScore * 100).toFixed(0)}%
                      </span>
                      <span className="text-[10px] text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
                        {req.state}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1">
                      <strong>{req.requesterId?.name || 'Unknown'}</strong>
                      {req.requesterId?.phone && ` · ${req.requesterId.phone}`}
                      {` · ${req.unitsNeeded} unit(s) of `}
                      <strong className="text-blood-700">{req.patient?.bloodGroup}</strong>
                    </p>
                    {req.hospital?.name && (
                      <p className="text-xs text-slate-400 mt-0.5">📍 {req.hospital.name}, {req.hospital.address}</p>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleBanUser(req.requesterId?._id, req.requesterId?.name)}
                  className="flex items-center space-x-1.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-black px-4 py-2.5 rounded-xl shadow-sm whitespace-nowrap"
                >
                  <UserX className="w-3.5 h-3.5" />
                  <span>Ban User</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
