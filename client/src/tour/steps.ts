export interface TourStep {
  id: string;
  route: string;
  /** What to highlight. Without one, the card sits in the middle of the screen. */
  selector?: string;
  title: string;
  body: string;
}

export const SITE_TOUR_STEPS: TourStep[] = [
  {
    id: 'what',
    route: '/',
    selector: '[data-tour="home-hero"]',
    title: 'What this is',
    body: 'RaktSetu finds blood donors in an emergency. It asks the closest eligible people first, instead of messaging everyone at once.'
  },
  {
    id: 'how',
    route: '/',
    selector: '[data-tour="match-player"]',
    title: 'How a match happens',
    body: 'One request, played out on a map: ask the nearest donors, widen the circle, stop at exactly enough.'
  },
  {
    id: 'engineering',
    route: '/',
    selector: '[data-tour="engineering"]',
    title: 'The engineering behind it',
    body: 'Four problems were hard to get right. This is the first: fifty people saying yes at once, with room for only two.'
  },
  {
    id: 'request',
    route: '/request/new',
    selector: '[data-tour="request-form"]',
    title: 'What a family fills in',
    body: 'The patient, the hospital, then a code by email. The code keeps out fake requests, and donors see nothing until it is entered.'
  },
  {
    id: 'donor',
    route: '/register-donor',
    selector: '[data-tour="donor-onboarding-card"]',
    title: 'What a donor signs up with',
    body: 'Blood group, a rough location and how far they would travel. Their number stays hidden until they accept.'
  },
  {
    id: 'finish',
    route: '/',
    title: 'See it run for real',
    body: 'The live demo sends one request through the real server with simulated donors. Nobody is contacted.'
  }
];
