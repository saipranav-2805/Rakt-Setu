import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ApiError, requestsAPI } from '../services/api';
import { CheckCircle2, XCircle, ShieldCheck, Heart, AlertTriangle, Droplets } from 'lucide-react';

const SCREENING_ITEMS = [
  { key: 'feelingWell',  label: 'I am feeling well today and physically fit to donate blood.' },
  { key: 'noFever',     label: 'I have had no fever, cough, or infections in the last 48 hours.' },
  { key: 'noMeds',      label: 'I am not taking disqualifying antibiotics or medications.' },
  { key: 'weightOk',    label: 'My current body weight is above 45 kg.' },
] as const;

type ScreeningKey = typeof SCREENING_ITEMS[number]['key'];

export default function DonorResponsePage() {
  const { code } = useParams<{ code: string }>();
  const navigate = useNavigate();

  const [screening, setScreening] = useState<Record<ScreeningKey, boolean>>({
    feelingWell: false,
    noFever: false,
    noMeds: false,
    weightOk: false,
  });
  const [loading, setLoading] = useState(false);
  const [responseResult, setResponseResult] = useState<any>(null);

  const allChecked = Object.values(screening).every(Boolean);

  const handleAccept = async () => {
    if (!allChecked) {
      return;
    }
    setLoading(true);
    try {
      const query = window.location.search.replace(/^\?/, '');
      const res = await requestsAPI.accept(code!, { screeningAnswers: screening }, query);
      setResponseResult(res.data);
    } catch (err) {
      const apiErr = err as ApiError;
      setResponseResult({
        status: 'ERROR',
        message: apiErr.status
          ? apiErr.message || 'The server could not process your response.'
          : 'Could not reach the server. Please check your connection.'
      });
    } finally {
      setLoading(false);
    }
  };

  const handleDecline = async () => {
    setLoading(true);
    try {
      const query = window.location.search.replace(/^\?/, '');
      await requestsAPI.decline(code!, query);
      setResponseResult({ status: 'DECLINED', message: 'You have declined this request. Thank you for your honesty — we will notify other eligible donors.' });
    } catch (err) {
      const apiErr = err as ApiError;
      setResponseResult({
        status: 'ERROR',
        message: apiErr.status
          ? apiErr.message || 'The server could not record your response.'
          : 'Could not reach the server. Please check your connection.'
      });
    } finally {
      setLoading(false);
    }
  };

  if (responseResult) {
    const isAccepted = responseResult.status === 'ACCEPTED';
    const isWaitlisted = responseResult.status === 'WAITLISTED';
    const isDeclined = responseResult.status === 'DECLINED';

    return (
      <div className="max-w-md mx-auto">
        <div className={`rounded-3xl shadow-lg border p-10 text-center space-y-5 ${
          isAccepted   ? 'bg-emerald-950/40 border-emerald-400/40' :
          isWaitlisted ? 'bg-plasma/10 border-plasma/40' :
          isDeclined   ? 'bg-night border-night-line' :
                         'bg-haem/10 border-haem/40'
        }`}>
          <div className={`w-20 h-20 rounded-full flex items-center justify-center mx-auto shadow-lg ${
            isAccepted ? 'bg-emerald-500' : isWaitlisted ? 'bg-amber-400' : 'bg-slate-400'
          }`}>
            {isAccepted ? (
              <CheckCircle2 className="w-10 h-10 text-white" />
            ) : isWaitlisted ? (
              <ShieldCheck className="w-10 h-10 text-white" />
            ) : isDeclined ? (
              <XCircle className="w-10 h-10 text-white" />
            ) : (
              <AlertTriangle className="w-10 h-10 text-white" />
            )}
          </div>

          <div>
            <h2 className="text-2xl font-black text-blush mb-2">
              {isAccepted ? '🩸 Commitment Confirmed!' :
               isWaitlisted ? 'You\'re on Standby' :
               isDeclined ? 'Request Declined' : 'Error'}
            </h2>
            <p className="text-sm text-blush-muted leading-relaxed">{responseResult.message}</p>
          </div>

          {isAccepted && (
            <div className="bg-night-2 rounded-xl border border-emerald-400/40 p-4 text-xs text-emerald-300 text-left space-y-1">
              <div className="font-bold text-emerald-300 mb-2">Next steps:</div>
              <div>✓ The hospital team will contact you shortly</div>
              <div>✓ Bring a valid photo ID when you arrive</div>
              <div>✓ Eat a light meal and stay hydrated before donating</div>
            </div>
          )}

          <button
            onClick={() => navigate('/')}
            className="w-full bg-haem hover:bg-haem text-night font-bold py-3.5 rounded-xl"
          >
            {isDeclined ? 'Back to Home' : 'Done'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto space-y-5">
      {/* Hero */}
      <div className="bg-night-2 border border-night-line rounded-2xl p-6 text-center text-white space-y-3">
        <div className="w-14 h-14 bg-night-2/15 rounded-2xl flex items-center justify-center mx-auto">
          <Droplets className="w-7 h-7 text-blood-200 heartbeat" />
        </div>
        <div>
          <span className="text-xs bg-night-2/10 text-blood-200 font-bold px-3 py-1 rounded-full uppercase tracking-wide border border-white/10">
            Emergency Donor Action
          </span>
          <h1 className="text-2xl font-black mt-3">Blood Needed Nearby</h1>
          <p className="text-blood-200 text-sm mt-1">Request <strong className="text-white">#{code}</strong></p>
        </div>
        <p className="text-blood-200 text-xs leading-relaxed">
          Please confirm your availability and complete the quick same-day health check below.
        </p>
      </div>

      {/* Screening checklist */}
      <div className="bg-night-2 rounded-2xl shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] border border-night-line p-4 sm:p-6 space-y-4">
        <h2 className="font-black text-blush flex items-center space-x-2">
          <div className="w-8 h-8 bg-emerald-400/15 rounded-xl flex items-center justify-center">
            <ShieldCheck className="w-4 h-4 text-emerald-600" aria-hidden="true" />
          </div>
          <span>Same-Day Health Checklist</span>
        </h2>
        <p className="text-xs text-blush-muted">All 4 checks are required to accept (NBTC same-day screening guidelines)</p>

        <div className="space-y-3">
          {SCREENING_ITEMS.map(({ key, label }) => {
            const inputId = `screening-${key}`;
            return (
              <label
                key={key}
                htmlFor={inputId}
                className={`flex items-start space-x-3 p-3.5 rounded-xl border cursor-pointer transition-all ${
                  screening[key]
                    ? 'bg-emerald-400/10 border-emerald-400/50'
                    : 'bg-night border-night-line hover:border-night-line'
                }`}
              >
                <div className="mt-0.5">
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={screening[key]}
                    onChange={(e) => setScreening((prev) => ({ ...prev, [key]: e.target.checked }))}
                    className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-600"
                  />
                </div>
                <span className="text-sm text-blush-muted leading-relaxed">{label}</span>
                {screening[key] && <CheckCircle2 className="w-4 h-4 text-emerald-500 mt-0.5 flex-shrink-0 ml-auto" aria-hidden="true" />}
              </label>
            );
          })}
        </div>

        {!allChecked && (
          <div
            id="screening-warning"
            role="alert"
            className="bg-plasma/10 border border-plasma/40 rounded-xl p-3 text-xs text-plasma font-medium flex items-center space-x-2"
          >
            <AlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
            <span>All health checks must be confirmed before you can accept.</span>
          </div>
        )}
      </div>

      {/* Action buttons */}
      <div className="flex flex-col sm:flex-row gap-3">
        <button
          type="button"
          onClick={handleAccept}
          disabled={loading || !allChecked}
          aria-describedby={!allChecked ? 'screening-warning' : undefined}
          className="flex-1 bg-emerald-600 hover:bg-emerald-700 disabled:bg-[#E5DEDC] disabled:text-blush-muted disabled:border disabled:border-[#CFC4C1] disabled:cursor-not-allowed text-white font-black py-4 px-5 rounded-2xl shadow-lg flex items-center justify-center space-x-2 text-sm"
        >
          {loading ? (
            <>
              <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              <span>Confirming...</span>
            </>
          ) : (
            <>
              <Heart className="w-4 h-4 fill-white" aria-hidden="true" />
              <span>Yes, I Can Donate</span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={handleDecline}
          disabled={loading}
          className="bg-night hover:bg-haem/10 hover:border-haem/40 hover:text-red-700 text-blush-muted font-semibold px-5 py-4 rounded-2xl border border-night-line text-sm transition-all"
        >
          Decline
        </button>
      </div>

      <p className="text-center text-xs text-blush-muted">
        Your decision is completely voluntary. Declining has no negative consequences.
      </p>
    </div>
  );
}
