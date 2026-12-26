import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Database, Link2, Radio } from 'lucide-react';
import { LiveOverview, liveAPI } from '../services/api';
import { plainLabel } from '../utils/labels';

const POLL_MS = 3000;
const SKELETON = 'bg-night-2 border border-night-line animate-pulse motion-reduce:animate-none';

function timeAgo(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  return `${Math.round(minutes / 60)}h ago`;
}

export default function LiveDataPage() {
  const [data, setData] = useState<LiveOverview | null>(null);
  const [error, setError] = useState('');
  const [deltas, setDeltas] = useState<Record<string, number>>({});
  const [now, setNow] = useState(() => Date.now());
  const previousCounts = useRef<Record<string, number>>({});
  const seenAudit = useRef<Set<string>>(new Set());
  const [freshAudit, setFreshAudit] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const res = await liveAPI.overview();
      const next = res.data;
      const changes: Record<string, number> = {};
      next.collections.forEach((c) => {
        const before = previousCounts.current[c.name];
        if (before !== undefined && c.count !== before) changes[c.name] = c.count - before;
        previousCounts.current[c.name] = c.count;
      });
      const fresh = new Set<string>();
      next.recentAudit.forEach((a) => {
        if (seenAudit.current.size > 0 && !seenAudit.current.has(a.hash)) fresh.add(a.hash);
        seenAudit.current.add(a.hash);
      });
      if (Object.keys(changes).length) {
        setDeltas(changes);
        window.setTimeout(() => setDeltas({}), 2500);
      }
      if (fresh.size) {
        setFreshAudit(fresh);
        window.setTimeout(() => setFreshAudit(new Set()), 2500);
      }
      setData(next);
      setNow(Date.now());
      setError('');
    } catch {
      setError('Could not reach the server. It may be waking up; retrying.');
    }
  }, []);

  useEffect(() => {
    let busy = false; // never queue a second poll behind one that is still waiting
    const poll = () => {
      if (busy) return;
      busy = true;
      void load().finally(() => {
        busy = false;
      });
    };
    poll();
    const timer = window.setInterval(() => {
      if (!document.hidden) poll();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <p className="inline-flex items-center gap-2 text-sm font-semibold text-plasma">
          <Radio className="w-4 h-4 animate-pulse" aria-hidden="true" /> Updates every {POLL_MS / 1000} seconds
        </p>
        <h1 className="font-display font-semibold text-[34px] sm:text-5xl text-blush leading-tight">What the database holds right now</h1>
        <p className="text-base text-blush-muted max-w-3xl">
          This page reads MongoDB directly. Open the{' '}
          <Link to="/" className="underline underline-offset-4 decoration-haem font-semibold text-blush">
            live demo
          </Link>{' '}
          in another tab, start it, and watch the counts climb and new log entries appear. Phone numbers,
          emails and names are never shown here.
        </p>
      </header>

      {error && (
        <div role="alert" className="notice notice-error">
          {error}
        </div>
      )}

      {!data && <p role="status" className="sr-only">Loading live data</p>}

      <section aria-label="Collection counts" className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
        {!data &&
          Array.from({ length: 6 }, (_, i) => <div key={i} aria-hidden="true" className={`h-[118px] rounded-2xl ${SKELETON}`} />)}
        {(data?.collections ?? []).map((c) => (
          <div key={c.name} className="rounded-2xl bg-night-2 border border-night-line p-4 shadow-[0_20px_40px_-24px_rgba(0,0,0,0.8)]">
            <div className="flex items-center gap-2 text-[13px] text-blush-muted">
              <Database className="w-3.5 h-3.5" aria-hidden="true" />
              {plainLabel(c.name)}
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-display font-semibold text-4xl text-blush tabular-nums">{c.count}</span>
              {deltas[c.name] ? (
                <span className="text-sm font-bold text-plasma step-enter">
                  {deltas[c.name] > 0 ? `+${deltas[c.name]}` : deltas[c.name]}
                </span>
              ) : null}
            </div>
            {c.demoCount !== undefined && (
              <div className="text-xs text-blush-muted mt-1">{c.demoCount} simulated (demo runs)</div>
            )}
          </div>
        ))}
      </section>

      <section aria-labelledby="recent-requests" className="space-y-3">
        <h2 id="recent-requests" className="font-display font-semibold text-2xl text-blush">
          Latest requests
        </h2>
        <div className="overflow-x-auto rounded-2xl bg-night-2 border border-night-line text-blush shadow-[0_20px_40px_-24px_rgba(0,0,0,0.8)]">
          <table className="w-full text-sm text-left">
            <thead className="text-[13px] text-blush-muted">
              <tr>
                <th scope="col" className="px-4 py-3">Code</th>
                <th scope="col" className="px-4 py-3">Blood</th>
                <th scope="col" className="px-4 py-3">Status</th>
                <th scope="col" className="px-4 py-3">Units</th>
                <th scope="col" className="px-4 py-3">Search round</th>
                <th scope="col" className="px-4 py-3">Hospital</th>
                <th scope="col" className="px-4 py-3">Created</th>
              </tr>
            </thead>
            <tbody>
              {!data &&
                Array.from({ length: 8 }, (_, i) => (
                  <tr key={i} aria-hidden="true" className="border-t border-night-line">
                    <td colSpan={7} className="px-4 py-3">
                      <div className="h-5 rounded bg-night-line/50 animate-pulse motion-reduce:animate-none" />
                    </td>
                  </tr>
                ))}
              {(data?.recentRequests ?? []).map((r) => (
                <tr key={r.code} className="border-t border-night-line">
                  <td className="px-4 py-3 font-mono font-bold">
                    {r.isDemo ? (
                      r.code
                    ) : (
                      <Link to={`/r/${r.code}`} className="underline decoration-haem">
                        {r.code}
                      </Link>
                    )}
                    {r.isDemo && (
                      <span className="ml-2 rounded-full bg-plasma/15 text-plasma text-[11px] font-semibold px-2 py-0.5">
                        simulated
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-bold">{r.bloodGroup}</td>
                  <td className="px-4 py-3">{plainLabel(r.state)}</td>
                  <td className="px-4 py-3 tabular-nums">
                    {r.unitsConfirmed} / {r.unitsNeeded}
                  </td>
                  <td className="px-4 py-3 tabular-nums">{r.wave}</td>
                  <td className="px-4 py-3 max-w-[260px] truncate">{r.hospital}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-blush-muted">{timeAgo(r.createdAt, now)}</td>
                </tr>
              ))}
              {data && data.recentRequests.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-blush-muted">
                    No requests yet. Start the demo to create one.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="audit-chain" className="space-y-3">
        <h2 id="audit-chain" className="font-display font-semibold text-2xl text-blush">
          Tamper-evident log
        </h2>
        <p className="text-sm text-blush-muted max-w-3xl">
          Every entry stores a fingerprint (hash) of the one before it. Change an old entry and every fingerprint after
          it stops matching.
        </p>
        <ol className="space-y-2">
          {!data &&
            Array.from({ length: 8 }, (_, i) => <li key={i} aria-hidden="true" className={`h-[50px] rounded-xl ${SKELETON}`} />)}
          {(data?.recentAudit ?? []).map((a) => (
            <li
              key={a.hash}
              className={`rounded-xl border px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-1 transition-colors duration-700 ${
                freshAudit.has(a.hash) ? 'border-plasma bg-plasma/10 step-enter' : 'border-night-line bg-night-2'
              }`}
            >
              <span className="font-semibold text-blush min-w-[170px]">{plainLabel(a.type)}</span>
              <span className="text-xs text-blush-muted">{a.requestCode ?? 'system'}</span>
              <span className="ml-auto inline-flex items-center gap-2 font-mono text-xs text-blush-muted">
                <span>{a.prevHash}</span>
                <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="font-bold text-blush">{a.hash}</span>
              </span>
              <span className="text-xs text-blush-muted w-full sm:w-auto">{timeAgo(a.createdAt, now)}</span>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
