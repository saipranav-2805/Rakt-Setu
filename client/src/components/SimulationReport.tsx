import { useMemo, useState } from 'react';
import { DemoAcceptanceRecord, DemoNotificationRecord, DemoScenarioRequest } from '../services/api';

interface SimulationReportProps {
  request: DemoScenarioRequest | null;
  notifications: DemoNotificationRecord[];
  acceptances: DemoAcceptanceRecord[];
}

function spanSeconds(times: number[]): number {
  if (times.length < 2) return 0;
  return (Math.max(...times) - Math.min(...times)) / 1000;
}

/**
 * Summarises one finished simulation. Every figure is computed from the records the demo wrote to
 * MongoDB. Donor responses are scripted, so the report compares how alerts are dispatched, not how
 * quickly real people would answer.
 */
export default function SimulationReport({ request, notifications, acceptances }: SimulationReportProps) {
  const [minutesPerCall, setMinutesPerCall] = useState(3);

  const report = useMemo(() => {
    const byWave = new Map<number, number[]>();
    notifications.forEach((n) => {
      const list = byWave.get(n.wave) ?? [];
      if (n.createdAt) list.push(new Date(n.createdAt).getTime());
      byWave.set(n.wave, list);
    });
    const waves = Array.from(byWave.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([wave, times]) => ({
        wave,
        alerted: notifications.filter((n) => n.wave === wave).length,
        dispatchSeconds: spanSeconds(times)
      }));
    const accepted = acceptances.filter((a) => a.status === 'ACCEPTED').length;
    const waitlisted = acceptances.filter((a) => a.status === 'WAITLISTED').length;
    const alertedTotal = notifications.length;
    const declined = notifications.filter((n) => n.response === 'DECLINED').length;
    return { waves, accepted, waitlisted, alertedTotal, declined };
  }, [notifications, acceptances]);

  if (!request || report.alertedTotal === 0) return null;

  const manualMinutes = report.alertedTotal * minutesPerCall;
  const dispatchSeconds = report.waves.reduce((sum, w) => sum + w.dispatchSeconds, 0);

  return (
    <section
      aria-labelledby="simulation-report-heading"
      className="bg-night-2 rounded-2xl border border-night-line shadow-[0_24px_48px_-28px_rgba(0,0,0,0.85)] p-5 sm:p-6 space-y-5"
    >
      <div>
        <h2 id="simulation-report-heading" className="text-lg font-black text-blush">
          This run in numbers
        </h2>
        <p className="text-xs text-blush-muted mt-1">
          Simulated results. The donors and their replies are scripted; the matching, the widening search,
          the confirming and the log are the real system.
        </p>
      </div>

      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          ['Donors alerted', report.alertedTotal],
          ['Said no', report.declined],
          ['Confirmed', `${report.accepted} of ${request.unitsNeeded} units`],
          ['On standby', report.waitlisted]
        ].map(([label, value]) => (
          <div key={String(label)} className="rounded-xl bg-night border border-night-line p-3">
            <dt className="text-[11px] font-bold uppercase tracking-wide text-blush-muted">{label}</dt>
            <dd className="text-xl font-black text-blush tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <div className="overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="text-xs uppercase tracking-wide text-blush-muted">
            <tr>
              <th scope="col" className="py-2 pr-4">Search round</th>
              <th scope="col" className="py-2 pr-4">Donors alerted</th>
              <th scope="col" className="py-2">Time to alert them</th>
            </tr>
          </thead>
          <tbody>
            {report.waves.map((w) => (
              <tr key={w.wave} className="border-t border-night-line">
                <td className="py-2 pr-4 font-bold">{w.wave}</td>
                <td className="py-2 pr-4 tabular-nums">{w.alerted}</td>
                <td className="py-2 tabular-nums">{w.dispatchSeconds.toFixed(1)} s</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded-xl bg-plasma/10 border border-plasma/40 p-4 space-y-2">
        <h3 className="text-sm font-black text-plasma">Alerting the same donors by phone</h3>
        <label className="flex flex-wrap items-center gap-2 text-sm text-blush">
          <span>Assume each call takes</span>
          <input
            type="number"
            min={1}
            max={15}
            value={minutesPerCall}
            onChange={(e) => setMinutesPerCall(Math.min(15, Math.max(1, Number(e.target.value) || 1)))}
            className="w-16 border border-plasma/50 rounded-lg px-2 py-1 text-sm font-bold bg-night text-blush"
            aria-label="Minutes per call"
          />
          <span>minutes.</span>
        </label>
        <p className="text-sm text-blush-muted">
          Calling {report.alertedTotal} donors one after another takes about{' '}
          <strong>{manualMinutes} minutes</strong>. Here, alerting them took{' '}
          <strong>{dispatchSeconds.toFixed(1)} seconds</strong> in total, and every donor was alerted in parallel
          in each round. The call time is an assumption you can change, not a measured figure.
        </p>
      </div>
    </section>
  );
}
