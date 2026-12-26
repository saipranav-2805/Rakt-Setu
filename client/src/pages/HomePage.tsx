import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Compass, Play } from 'lucide-react';
import BloodDrop from '../components/BloodDrop';
import MatchPlayer from '../components/MatchPlayer';
import { useLaunchDemo } from '../hooks/useLaunchDemo';
import { PublicOtpConfig } from '../services/api';
import { SITE_TOUR_STEPS } from '../tour/steps';
import { useSiteTour } from '../tour/TourContext';
import { REPO_URL as REPO } from '../utils/links';

const code = (path: string) => `${REPO}/blob/main/${path}`;

/** Every figure comes from docs/benchmarks.md or a test in the repository. */
const ENGINEERING = [
  {
    figure: '0 overbooked',
    title: 'Fifty donors accept two places at the same moment',
    text: 'Exactly two were confirmed and 48 went on standby, in 37 ms. One conditional database update decides each place, so there are no locks or transactions to go wrong.',
    link: { label: 'See the test', href: code('server/tests/concurrency/acceptContention.test.ts') }
  },
  {
    figure: '57 ms',
    title: 'Finding the right people among 100,000 donors',
    text: 'The first 5 km search takes 57 ms at the 95th percentile. It uses a map index in MongoDB, then filters by blood group and last donation date.',
    link: { label: 'See the benchmarks', href: code('docs/benchmarks.md') }
  },
  {
    figure: 'No job queue',
    title: 'Timers that survive a crash',
    text: 'The next step is saved with each request instead of in memory. If the server restarts, it reads the schedule back and carries on.',
    link: { label: 'See the scheduler', href: code('server/src/services/waveService.ts') }
  },
  {
    figure: 'SHA-256',
    title: 'A history nobody can quietly edit',
    text: 'Each event includes a fingerprint of the one before it. Change any old record and the chain no longer adds up.',
    link: { label: 'See the hash chain', href: code('server/src/services/audit/hashChain.ts') }
  }
];

const STACK = [
  { name: 'React and TypeScript', role: 'The website, on Vercel' },
  { name: 'Express and TypeScript', role: 'The API and scheduler, on Render' },
  { name: 'MongoDB Atlas', role: 'Donors, requests and the map index' },
  { name: 'Brevo', role: 'Sign-in codes and donor emails' }
];

const linkClass =
  'inline-flex items-center gap-1 font-semibold text-blush underline underline-offset-4 decoration-night-line hover:decoration-plasma focus-visible:outline-white rounded';

interface HomePageProps {
  publicConfig?: PublicOtpConfig | null;
}

export default function HomePage({ publicConfig }: HomePageProps) {
  const { active: tourActive, stepIndex, start: startTour } = useSiteTour();
  const { launch, launching, error } = useLaunchDemo();
  const demoEnabled = publicConfig?.demoEnabled !== false;

  return (
    <div className="relative left-1/2 w-screen -translate-x-1/2 -mt-4 sm:-mt-8 -mb-12 sm:-mb-16 bg-night text-blush">
      <div className="max-w-[1160px] mx-auto px-4 sm:px-6">
        {/* The drop's canvas spans the whole width behind the text, so it has room to fall in from the top.
            Its height is capped so the next section shows on tall screens. */}
        <section className="relative lg:min-h-[min(720px,calc(100svh-var(--header-h,73px)-40px))] flex items-center">
          <div aria-hidden="true" className="hidden lg:block absolute inset-y-0 left-[calc((100%-100vw)/2)] right-[calc((100%-100vw)/2)]">
            <BloodDrop className="h-full" anchorSelector="[data-drop-anchor]" />
          </div>
          <div className="relative w-full pt-8 pb-2 lg:py-10 grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-8 items-center lg:pointer-events-none">
            <div data-tour="home-hero" className="relative z-10 lg:col-span-7 lg:pointer-events-auto">
              <h1 className="font-display font-semibold text-[42px] sm:text-[60px] lg:text-[70px] leading-[0.98] tracking-[-0.02em] max-w-[12ch]">
                The nearest blood donors, asked first
              </h1>
              <p className="mt-5 text-[17px] sm:text-lg text-blush-muted max-w-[50ch] leading-relaxed">
                When a patient needs blood, RaktSetu emails eligible donors closest to the hospital, widens the
                circle until enough say yes, and confirms exactly that many.
              </p>
              <div className="mt-7 grid sm:inline-grid sm:grid-cols-2 gap-3">
                {demoEnabled && (
                  <button
                    type="button"
                    onClick={() => void launch()}
                    disabled={launching}
                    className="min-h-[52px] px-6 inline-flex items-center justify-center gap-2 rounded-lg bg-haem hover:bg-[#FF5464] text-night font-bold disabled:opacity-80 focus-visible:outline-white"
                  >
                    {launching ? (
                      <span aria-hidden="true" className="w-4 h-4 border-2 border-night border-t-transparent rounded-full animate-spin" />
                    ) : (
                      <Play className="w-4 h-4" aria-hidden="true" />
                    )}
                    {launching ? 'Starting demo…' : 'Run the live demo'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => startTour(e.currentTarget)}
                  className="min-h-[52px] px-6 inline-flex items-center justify-center gap-2 rounded-lg border-[1.5px] border-night-line bg-night hover:border-plasma font-bold text-blush focus-visible:outline-white"
                >
                  <Compass className="w-4 h-4 text-plasma" aria-hidden="true" />
                  Take the tour
                </button>
                <Link to="/request/new" className="btn-gold sm:col-span-2 focus-visible:outline-white">
                  Start emergency request
                  <ArrowRight className="w-5 h-5" aria-hidden="true" />
                </Link>
              </div>
              {error && <p role="alert" className="mt-3 text-[15px] text-haem">{error}</p>}
              <p className="mt-7 text-[15px] text-blush-muted max-w-[56ch]">
                A portfolio project designed and built by Sai Pranav.{' '}
                <a href={REPO} target="_blank" rel="noreferrer" className={linkClass}>
                  Read the code <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </a>
              </p>
            </div>
            <div data-drop-anchor aria-hidden="true" className="hidden lg:block lg:col-span-5 h-[min(560px,calc(100svh-var(--header-h,73px)-100px))]" />
            {/* The canvas reaches past its slot, so the fall and the glow are not cut off at the slot's edges. */}
            <div data-drop-anchor-small aria-hidden="true" className="relative h-[320px] sm:h-[420px] lg:hidden">
              <div className="absolute -top-40 -bottom-8 -inset-x-4 sm:-inset-x-6">
                <BloodDrop className="h-full" anchorSelector="[data-drop-anchor-small]" />
              </div>
            </div>
          </div>
        </section>

        <section className="py-14 sm:py-20">
          <h2 className="font-display font-semibold text-3xl sm:text-[44px] leading-tight tracking-[-0.015em]">
            One request, start to finish
          </h2>
          <p className="mt-3 mb-8 text-[17px] text-blush-muted max-w-[62ch] leading-relaxed">
            Families usually forward the same message to every group they know and phone strangers one by one.
            This replaces that.
          </p>
          <MatchPlayer paused={tourActive && SITE_TOUR_STEPS[stepIndex].id !== 'how'} />
        </section>

        <section className="py-14 sm:py-20 border-t border-night-line">
          <h2 className="font-display font-semibold text-3xl sm:text-[44px] leading-tight tracking-[-0.015em]">
            What was hard to get right
          </h2>
          <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-x-12 gap-y-10">
            {ENGINEERING.map((item, i) => (
              <article key={item.title} data-tour={i === 0 ? 'engineering' : undefined}>
                <p className="font-display font-semibold text-[34px] sm:text-[40px] leading-none text-plasma">{item.figure}</p>
                <h3 className="mt-3 text-lg font-semibold leading-snug">{item.title}</h3>
                <p className="mt-1.5 text-base text-blush-muted leading-relaxed max-w-[52ch]">{item.text}</p>
                <a href={item.link.href} target="_blank" rel="noreferrer" className={`${linkClass} mt-2 min-h-[36px] text-[15px]`}>
                  {item.link.label} <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </a>
              </article>
            ))}
          </div>
          <p className="mt-10 text-sm text-blush-muted">Timings were measured on a local MongoDB 7 with generated donors.</p>
        </section>

        <section className="py-14 sm:py-20 border-t border-night-line grid grid-cols-1 lg:grid-cols-12 gap-12">
          <div className="lg:col-span-7">
            <h2 className="font-display font-semibold text-3xl leading-tight">How it’s put together</h2>
            <dl className="mt-6 divide-y divide-night-line border-y border-night-line">
              {STACK.map(({ name, role }) => (
                <div key={name} className="py-3.5 grid grid-cols-1 sm:grid-cols-2 gap-x-6">
                  <dt className="font-semibold">{name}</dt>
                  <dd className="text-blush-muted">{role}</dd>
                </div>
              ))}
            </dl>
            <a href={`${REPO}#architecture`} target="_blank" rel="noreferrer" className={`${linkClass} mt-5 min-h-[36px]`}>
              See the architecture diagrams <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
            </a>
          </div>
          <div className="lg:col-span-5">
            <h2 className="font-display font-semibold text-3xl leading-tight">Try it yourself</h2>
            <ul className="mt-6 divide-y divide-night-line border-y border-night-line">
              {[
                ['/request/new', 'Start emergency request', 'The form a family fills in'],
                ['/register-donor', 'Become a donor', 'What a donor signs up with'],
                ['/live-data', 'Watch the live database', 'Real records, updating as you use it']
              ].map(([to, label, hint]) => (
                <li key={to}>
                  <Link to={to} className="group py-3 flex items-center justify-between gap-4 focus-visible:outline-white rounded">
                    <span>
                      <span className="block font-semibold">{label}</span>
                      <span className="block text-[15px] text-blush-muted">{hint}</span>
                    </span>
                    <ArrowRight className="w-5 h-5 flex-shrink-0 text-plasma transition-transform group-hover:translate-x-1" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </div>
  );
}
