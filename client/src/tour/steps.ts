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
    title: 'Emergency Blood Matching',
    body: 'RaktSetu finds eligible, nearby blood donors and alerts them in escalating waves.',
    placement: 'bottom',
    waitForMs: 4000
  },
  {
    id: 'honest-stats',
    route: '/',
    selector: '[data-tour="home-stats"]',
    title: 'Honest, Real-Time Counts',
    body: 'Counts are real. Seeded demo donors are synthetic; registered real donors are kept separate.',
    placement: 'bottom',
    waitForMs: 4000
  },
  {
    id: 'blood-picker',
    route: '/',
    selector: '[data-tour="blood-group-picker"]',
    title: 'Blood Group & Compatibility',
    body: "Start by choosing the patient's blood group. Compatible donor groups are expanded automatically.",
    placement: 'top',
    waitForMs: 4000
  },
  {
    id: 'find-blood-cta',
    route: '/',
    selector: '[data-tour="find-blood-cta"]',
    title: 'OTP-Verified Requests',
    body: 'This starts an emergency request. A phone OTP on WhatsApp verifies the requester to prevent fake requests.',
    placement: 'top',
    waitForMs: 4000
  },
  {
    id: 'request-form',
    route: '/request/new',
    selector: '[data-tour="request-form"]',
    title: 'Request Wizard & Privacy',
    body: "Enter hospital, units, and urgency to see an auto-generated message preview and compatible donor groups. A donor's phone number is never shown before they accept.",
    placement: 'bottom',
    waitForMs: 4000
  },
  {
    id: 'live-dashboard-preview',
    route: '/request/new',
    selector: null,
    title: 'Live Request Dashboard (Preview)',
    body: 'Once submitted, your live dashboard tracks escalating waves, notified donor count, acceptance cards with masked contact reveal, and an automatic waitlist if more donors accept than needed.',
    placement: 'center',
    illustration: 'live-dashboard'
  },
  {
    id: 'donor-onboarding',
    route: '/register-donor',
    selector: '[data-tour="donor-onboarding-card"]',
    title: 'Donor Onboarding & Consent',
    body: 'Donors register with explicit consent, approximate location, a 15 km default travel radius, availability pause controls, and a self-declared eligibility screening disclaimer.',
    placement: 'bottom',
    waitForMs: 4000
  },
  {
    id: 'safety-trust',
    route: '/disclaimer',
    selector: '[data-tour="disclaimer-overview"]',
    title: 'Safety, Audit & DPDP Rights',
    body: 'Every request is protected by OTP verification, rate limits, abuse reporting, a tamper-evident hash-chained audit log, and DPDP data deletion rights.',
    placement: 'bottom',
    waitForMs: 4000
  },
  {
    id: 'finish-try-demo',
    route: '/',
    selector: null,
    title: 'Want to see it work live?',
    body: 'Launch an interactive demo scenario with simulated donors, escalating waves, and hash-chained audit verification — or finish here.',
    placement: 'center',
    isFinish: true
  }
];
