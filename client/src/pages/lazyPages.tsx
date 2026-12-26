import { ComponentType, createElement, lazy, useState } from 'react';
import { matchPath } from 'react-router-dom';

const RELOAD_KEY = 'raktsetu_chunk_reload';
const RELOAD_GUARD_MS = 60_000;

/**
 * A tab left open across a deploy asks for page files that no longer exist. Reloading once picks up
 * the new version; the guard stops a reload loop when the real problem is the connection.
 */
export function reloadForNewVersion(err: unknown, reload = () => window.location.reload()): Promise<never> {
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(RELOAD_KEY)) || 0;
    if (Date.now() - last < RELOAD_GUARD_MS) return Promise.reject(err);
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return Promise.reject(err); // without storage there is no way to guard against a loop
  }
  reload();
  return new Promise<never>(() => {});
}

function lazyPage<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  let loaded: ComponentType<P> | null = null;
  const fetchPage = () =>
    load().then((mod) => {
      loaded = mod.default;
      return mod;
    });
  const LazyPage = lazy(() => fetchPage().catch(reloadForNewVersion)) as unknown as ComponentType<P>;

  function Page(props: P) {
    // A preloaded page renders straight away, with no skeleton. The choice is fixed on mount,
    // because swapping components later would reset the page's state.
    const [Component] = useState<ComponentType<P>>(() => loaded ?? LazyPage);
    return createElement(Component, props);
  }

  return Object.assign(Page, {
    preload: () => {
      if (!loaded) void fetchPage().catch(() => {}); // the click itself will retry and report
    }
  });
}

export const LoginPage = lazyPage(() => import('./LoginPage'));
export const DemoTourPage = lazyPage(() => import('./DemoTourPage'));
export const CreateRequestPage = lazyPage(() => import('./CreateRequestPage'));
export const LiveDashboardPage = lazyPage(() => import('./LiveDashboardPage'));
export const DonorOnboardingPage = lazyPage(() => import('./DonorOnboardingPage'));
export const DonorResponsePage = lazyPage(() => import('./DonorResponsePage'));
export const LiveDataPage = lazyPage(() => import('./LiveDataPage'));
export const DisclaimerPage = lazyPage(() => import('./DisclaimerPage'));

const PAGES: Array<[path: string, page: { preload: () => void }]> = [
  ['/login', LoginPage],
  ['/demo/:scenarioId', DemoTourPage],
  ['/request/new', CreateRequestPage],
  ['/r/:code', LiveDashboardPage],
  ['/register-donor', DonorOnboardingPage],
  ['/respond/:code', DonorResponsePage],
  ['/live-data', LiveDataPage],
  ['/disclaimer', DisclaimerPage]
];

export function preloadPage(pathname: string): void {
  PAGES.find(([path]) => matchPath(path, pathname))?.[1].preload();
}

/** Start downloading a page as soon as someone points at, focuses or touches a link to it. */
export function installPagePreloading(): void {
  const onIntent = (event: Event) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (link && link.origin === window.location.origin) preloadPage(link.pathname);
  };
  document.addEventListener('pointerover', onIntent, { passive: true });
  document.addEventListener('focusin', onIntent);
  document.addEventListener('touchstart', onIntent, { passive: true });

  // Once the first page has settled, fetch the pages that are reached by a button or the tour.
  const preloadCommonPages = () => ['/request/new', '/register-donor', '/disclaimer'].forEach(preloadPage);
  const whenIdle = () =>
    'requestIdleCallback' in window
      ? window.requestIdleCallback(preloadCommonPages, { timeout: 5000 })
      : setTimeout(preloadCommonPages, 2000);
  if (document.readyState === 'complete') whenIdle();
  else window.addEventListener('load', whenIdle, { once: true });
}
