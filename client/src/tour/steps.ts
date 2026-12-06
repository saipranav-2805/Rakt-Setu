export type TourPlacement = 'top' | 'bottom' | 'left' | 'right' | 'center';

export interface TourStep {
  id: string;
  route: string;
  selector: string | null;
  title: string;
  body: string;
  placement: TourPlacement;
  mobileSelector?: string;
  mobileBody?: string;
  waitForMs?: number;
  illustration?: 'live-dashboard';
  isFinish?: boolean;
}

export const SITE_TOUR_STEPS: TourStep[] = [
  {
    id: 'home-hero',
    route: '/',
    selector: '[data-tour="home-hero"]',
    title: 'Find blood donors nearby',
    body: 'RaktSetu finds eligible donors close to the hospital and alerts them in widening circles until the request is filled.',
    placement: 'bottom',
    waitForMs: 4000
  },
  {
    id: 'honest-stats',
    route: '/',
    selector: '[data-tour="home-stats"]',
    title: 'Real numbers, clearly labelled',
    body: 'These counts come straight from the database. Demo donors are synthetic and counted separately from real ones.',
    placement: 'bottom',
    waitForMs: 4000
  },
  {
    id: 'blood-picker',
    route: '/',
    selector: '[data-tour="blood-group-picker"]',
    title: 'Blood group and compatibility',
    body: "Choose the patient's blood group. Donors from compatible groups are asked too, which widens the pool. If the doctor needs the same group, turn on \"Only this group\" below the picker.",
    placement: 'top',
    waitForMs: 4000
  },
  {
    id: 'find-blood-cta',
    route: '/',
    selector: '[data-tour="find-blood-cta"]',
    title: 'Verified requests only',
    body: 'This starts an emergency request. The requester confirms a 6-digit code sent to their email, which keeps out fake requests.',
    placement: 'top',
    waitForMs: 4000
  },
  {
    id: 'request-form',
    route: '/request/new',
    selector: '[data-tour="request-form"]',
    title: 'Three short steps',
    body: "Add the patient, pick the hospital and verify. You see exactly what donors will read before anything is sent. A donor's number is never shown until they accept.",
    placement: 'bottom',
    waitForMs: 4000
  },
  {
    id: 'live-dashboard-preview',
    route: '/request/new',
    selector: null,
    title: 'Your live request page',
    body: 'After you send it, a live page shows each wave, how many donors were alerted, who accepted, and who is on standby if more donors say yes than you need.',
    placement: 'center',
    illustration: 'live-dashboard'
  },
  {
    id: 'donor-onboarding',
    route: '/register-donor',
    selector: '[data-tour="donor-onboarding-card"]',
    title: 'Becoming a donor',
    body: 'Donors verify by email, share a rough location (about 1 km), choose how far they would travel, and give consent. They can pause alerts or delete their data any time.',
    placement: 'bottom',
    waitForMs: 4000
  },
  {
    id: 'safety-trust',
    route: '/disclaimer',
    selector: '[data-tour="disclaimer-overview"]',
    title: 'Safety and your data',
    body: 'Email verification, rate limits and a tamper-evident log protect every request. You can ask for your data to be deleted at any time.',
    placement: 'bottom',
    waitForMs: 4000
  },
  {
    id: 'finish-try-demo',
    route: '/',
    selector: null,
    title: 'Want to see it work live?',
    body: 'Run a request step by step with simulated donors. Nobody is contacted. Or finish the tour here.',
    placement: 'center',
    isFinish: true
  }
];
