import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Clock, Hospital, Inbox, XCircle } from 'lucide-react';
import { ApiError, DonorAlert, donorsAPI, requestsAPI } from '../services/api';

function timeAgo(iso: string): string {
  const s = Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

/**
 * Requests this donor has been alerted to, so someone who signs in later can still answer.
 * Accepting goes through the same endpoint as the emailed link (one donor, one slot).
 */
export default function RequestsNearYou({ onNotDonor }: { onNotDonor?: () => void }) {
  const [alerts, setAlerts] = useState<DonorAlert[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await donorsAPI.myAlerts();
      if (!res.data.isDonor) onNotDonor?.();
      setAlerts(res.data.alerts);
      setError('');
    } catch (err) {
      setError((err as ApiError).message || 'Couldn’t load your requests.');
      setAlerts([]);
    }
  }, [onNotDonor]);

  useEffect(() => {
    void load();
  }, [load]);

  const accept = async (a: DonorAlert) => {
    setBusy(a.requestId);
    try {
      await requestsAPI.accept(a.requestId);
      await load();
    } catch (err) {
      setError((err as ApiError).message || 'Couldn’t record your reply.');
    } finally {
      setBusy(null);
    }
  };

  const decline = async (a: DonorAlert) => {
    setBusy(a.requestId);
    try {
      await donorsAPI.declineAlert(a.requestId);
      await load();
    } catch (err) {
      setError((err as ApiError).message || 'Couldn’t record your reply.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="near-you-title" className="space-y-3">
      <h2 id="near-you-title" className="font-display font-semibold text-2xl text-[#2A0A12]">
        Requests near you
      </h2>
      {alerts === null ? (
        <p className="field-hint">Loading…</p>
      ) : alerts.length === 0 ? (
        <div className="rounded-2xl bg-[#F3E7E3] p-4 flex gap-3 items-start">
          <Inbox className="w-5 h-5 text-[#E8283C] flex-shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-[14.5px] text-[#4A1E28]">
            Nothing right now. When someone nearby needs your blood group, we’ll email you and it will show up here too.
          </p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {alerts.map((a) => {
            const answered = a.myResponse !== null;
            return (
              <li key={a.requestId} className="rounded-2xl bg-white border-[1.5px] border-[#E7D6D1] p-4 step-enter">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#2A0A12]">
                      {a.bloodGroup} · {a.unitsNeeded} unit{a.unitsNeeded > 1 ? 's' : ''}
                      {a.urgency === 'critical' ? <span className="ml-2 text-[12px] font-semibold text-[#B01428]">Critical</span> : null}
                    </p>
                    <p className="mt-0.5 text-[13.5px] text-[#4A1E28] flex items-center gap-1.5">
                      <Hospital className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {a.hospitalName}
                        {a.distanceKm !== null ? ` · ${a.distanceKm} km from you` : ''}
                      </span>
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-[#7A5A60]">Alerted {timeAgo(a.alertedAt)}</p>
                  </div>
                  {answered ? (
                    <span
                      className={`flex-shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-semibold ${
                        a.myResponse === 'ACCEPTED'
                          ? 'bg-[#E6F4EC] text-[#14532D]'
                          : a.myResponse === 'WAITLISTED'
                          ? 'bg-[#FFF4DB] text-[#7A4B00]'
                          : 'bg-[#F3E7E3] text-[#7A5A60]'
                      }`}
                    >
                      {a.myResponse === 'ACCEPTED' ? (
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : a.myResponse === 'WAITLISTED' ? (
                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {a.myResponse === 'ACCEPTED' ? 'You’re going' : a.myResponse === 'WAITLISTED' ? 'On standby' : 'Declined'}
                    </span>
                  ) : !a.open ? (
                    <span className="flex-shrink-0 rounded-full bg-[#F3E7E3] px-2.5 py-1 text-[12px] font-semibold text-[#7A5A60]">Closed</span>
                  ) : null}
                </div>
                {!answered && a.open && (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button type="button" disabled={busy === a.requestId} onClick={() => void decline(a)} className="btn btn-ghost min-h-[44px]">
                      Not this time
                    </button>
                    <button type="button" disabled={busy === a.requestId} onClick={() => void accept(a)} className="btn btn-primary min-h-[44px]">
                      {busy === a.requestId ? 'Saving…' : 'I can donate'}
                    </button>
                  </div>
                )}
                {a.myResponse === 'ACCEPTED' && (
                  <p className="mt-2 text-[13px] text-[#4A1E28]">
                    The family can now see your number and will call you.{' '}
                    <Link to={`/r/${a.code}`} className="underline underline-offset-2 font-semibold">
                      View request
                    </Link>
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <p role="alert" className="notice notice-error">
          {error}
        </p>
      )}
    </section>
  );
}
