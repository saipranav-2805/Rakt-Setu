import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Droplets, Github } from 'lucide-react';
import { checkServerHealth, isServerWaking, subscribeWakeState } from '../services/api';
import { useSiteTour } from '../tour/TourContext';
import { useLaunchDemo } from '../hooks/useLaunchDemo';

const REPO = 'https://github.com/saipranav-2805/rakt-setu';

type Status = 'checking' | 'ok' | 'waking' | 'down';

const STATUS_COPY: Record<Status, { label: string; dot: string }> = {
  checking: { label: 'Checking the server', dot: 'bg-blush-muted' },
  ok: { label: 'All systems operational', dot: 'bg-emerald-400' },
  waking: { label: 'Server starting up', dot: 'bg-plasma' },
  down: { label: 'Server offline, retrying', dot: 'bg-haem' }
};

const RECHECK_MS = 8000;
/** Starting up takes about a minute, so only a longer silence means something is wrong. */
const OFFLINE_AFTER_MS = 150_000;

function useServerStatus(): Status {
  const [status, setStatus] = useState<Status>(() => (isServerWaking() ? 'waking' : 'checking'));
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    let failingSince: number | null = null;
    // A failed check is always repeated, so the footer can never stay stuck on an old answer.
    const check = async () => {
      window.clearTimeout(timer);
      const health = await checkServerHealth();
      if (!alive) return;
      window.clearTimeout(timer);
      if (health.ok) {
        failingSince = null;
        setStatus('ok');
        return;
      }
      failingSince ??= Date.now();
      setStatus(Date.now() - failingSince > OFFLINE_AFTER_MS ? 'down' : 'waking');
      timer = window.setTimeout(() => void check(), RECHECK_MS);
    };
    void check();
    const unsub = subscribeWakeState(() => void check());
    return () => {
      alive = false;
      window.clearTimeout(timer);
      unsub();
    };
  }, []);
  return status;
}

const linkClass =
  'inline-flex items-center min-h-[36px] text-[15px] text-blush-muted hover:text-blush transition-colors focus-visible:outline-white rounded';

export default function SiteFooter({ demoEnabled }: { demoEnabled: boolean }) {
  const { start } = useSiteTour();
  const { launch, launching } = useLaunchDemo();
  const status = useServerStatus();
  const { label, dot } = STATUS_COPY[status];

  const columns: Array<{ title: string; items: Array<{ label: string; to?: string; href?: string; onClick?: (el: HTMLElement) => void }> }> = [
    {
      title: 'Platform',
      items: [
        { label: 'Request blood', to: '/request/new' },
        { label: 'Become a donor', to: '/register-donor' },
        { label: 'Sign in', to: '/login' },
        { label: 'Live data', to: '/live-data' }
      ]
    },
    {
      title: 'Learn',
      items: [
        ...(demoEnabled ? [{ label: launching ? 'Starting demo…' : 'Run the demo', onClick: () => void launch() }] : []),
        { label: 'Take the site tour', onClick: (el: HTMLElement) => start(el) },
        { label: 'Medical and legal disclaimer', to: '/disclaimer' }
      ]
    },
    {
      title: 'Project',
      items: [
        { label: 'Source code', href: REPO },
        { label: 'Benchmarks', href: `${REPO}/blob/main/docs/benchmarks.md` },
        { label: 'Deployment notes', href: `${REPO}/blob/main/docs/DEPLOYMENT.md` }
      ]
    }
  ];

  return (
    <footer
      data-site-footer
      className="relative bg-night border-t border-night-line overflow-hidden"
    >
      <div className="max-w-[1160px] mx-auto px-4 sm:px-6 pt-14 sm:pt-16">
        <div className="grid grid-cols-2 md:grid-cols-12 gap-x-8 gap-y-10">
          <div className="col-span-2 md:col-span-5">
            <Link to="/" className="inline-flex items-center gap-2.5 rounded-xl focus-visible:outline-white">
              <span className="w-9 h-9 bg-white/10 rounded-xl flex items-center justify-center border border-white/20">
                <Droplets className="w-5 h-5 text-haem" aria-hidden="true" />
              </span>
              <span className="font-display font-semibold text-xl text-blush">RaktSetu</span>
            </Link>
            <p className="mt-4 text-[15px] text-blush-muted leading-relaxed max-w-[38ch]">
              Finds nearby blood donors in widening circles and confirms exactly as many as a patient needs.
              A coordination tool, not a blood bank: a doctor decides who can donate.
            </p>
          </div>
          {columns.map((col) => (
            <nav key={col.title} aria-label={col.title} className="md:col-span-2 last:col-span-2 md:last:col-span-3">
              <h2 className="text-sm font-semibold text-blush">{col.title}</h2>
              <ul className="mt-3 space-y-1">
                {col.items.map((item) => (
                  <li key={item.label}>
                    {item.to ? (
                      <Link to={item.to} className={linkClass}>{item.label}</Link>
                    ) : item.href ? (
                      <a href={item.href} target="_blank" rel="noreferrer" className={linkClass}>{item.label}</a>
                    ) : (
                      <button type="button" onClick={(e) => item.onClick?.(e.currentTarget)} className={linkClass}>
                        {item.label}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-12 border-t border-night-line pt-6 flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-blush-muted flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>© 2026 RaktSetu</span>
            <span aria-hidden="true" className="text-night-line">•</span>
            <span className="inline-flex items-center gap-2" role="status">
              <span aria-hidden="true" className={`relative w-2 h-2 rounded-full ${dot}`}>
                {status === 'ok' && <span className="absolute inset-0 rounded-full bg-emerald-400 animate-ping opacity-60" />}
              </span>
              {label}
            </span>
          </p>
          <div className="flex items-center gap-2">
            <span className="text-sm text-blush-muted hidden sm:inline">Demo data is simulated.</span>
            <a
              href={REPO}
              target="_blank"
              rel="noreferrer"
              aria-label="RaktSetu on GitHub"
              className="w-10 h-10 rounded-full border border-night-line flex items-center justify-center text-blush-muted hover:text-blush hover:border-blush-muted transition-colors focus-visible:outline-white"
            >
              <Github className="w-[18px] h-[18px]" aria-hidden="true" />
            </a>
          </div>
        </div>
      </div>

      {/* The wordmark fills the width and is cut off just below the middle of its lowercase letters. */}
      <div aria-hidden="true" className="max-w-[1160px] mx-auto px-4 sm:px-6 mt-6 select-none pointer-events-none">
        <svg viewBox="0 0 1000 159" className="block w-full h-auto">
          <defs>
            <linearGradient id="footer-wordmark" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="159">
              <stop offset="0" stopColor="#FF6373" />
              <stop offset="0.5" stopColor="#D8213A" />
              <stop offset="1" stopColor="#7A1A2E" />
            </linearGradient>
          </defs>
          {/* Fraunces at this size: about 176 units tall above the baseline. The baseline sits 23
              units below the edge, so about the bottom seventh of the capitals is cut away. */}
          <text
            x="500"
            y="182"
            textAnchor="middle"
            textLength="990"
            lengthAdjust="spacing"
            fill="url(#footer-wordmark)"
            style={{ fontFamily: 'Fraunces, Georgia, serif', fontWeight: 600, fontSize: 252, letterSpacing: '-0.015em' }}
          >
            RaktSetu
          </text>
        </svg>
      </div>
    </footer>
  );
}
