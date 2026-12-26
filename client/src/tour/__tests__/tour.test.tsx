import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseSide, grow, placeTour, Rect, scrollNeeded, Screen } from '../layout';
import { SITE_TOUR_STEPS } from '../steps';
import { TourProvider, useSiteTour } from '../TourContext';

const card = { width: 360, height: 230 };

describe('Tour placement', () => {
  const screens: Array<[string, Screen]> = [
    ['laptop', { width: 1280, height: 640, header: 73 }],
    ['desktop', { width: 1920, height: 1000, header: 73 }],
    ['tablet', { width: 820, height: 1100, header: 73 }],
    ['phone', { width: 375, height: 667, header: 61 }]
  ];
  // [left and width as a share of the screen, height in pixels]
  const targets: Array<[string, number, number, number]> = [
    ['left column', 0.05, 0.5, 420],
    ['right column', 0.45, 0.5, 520],
    ['full width', 0.04, 0.92, 500],
    ['taller than the screen', 0.04, 0.92, 1800],
    ['small button', 0.6, 0.1, 48]
  ];

  describe.each(screens)('%s', (_name, screenSize) => {
    it.each(targets)('%s: card fully visible, never over the highlight', (_t, left, width, height) => {
      const c = { ...card, width: Math.min(card.width, screenSize.width - 24) };
      // Both a target that can be scrolled freely and one stuck near the bottom of the page.
      for (const maxScroll of [Infinity, 200]) {
        let target: Rect = { top: 900, left: left * screenSize.width, width: width * screenSize.width, height };
        const side = chooseSide(target, c, screenSize);
        target = { ...target, top: target.top - Math.min(maxScroll, scrollNeeded(target, c, screenSize, side)) };
        const spot = placeTour(target, c, screenSize, side);

        expect(spot.card.top).toBeGreaterThanOrEqual(screenSize.header);
        expect(spot.card.left).toBeGreaterThanOrEqual(0);
        expect(spot.card.top + c.height).toBeLessThanOrEqual(screenSize.height);
        expect(spot.card.left + c.width).toBeLessThanOrEqual(screenSize.width);
        if (maxScroll === Infinity) expect(spot.hole).not.toBeNull();
        if (spot.hole) {
          const h = spot.hole;
          const apart =
            spot.card.left >= h.left + h.width || spot.card.left + c.width <= h.left || spot.card.top >= h.top + h.height || spot.card.top + c.height <= h.top;
          expect(apart).toBe(true);
          expect(h.top).toBeGreaterThanOrEqual(screenSize.header);
        }
      }
    });
  });

  it('hugs a target that fits exactly, with the same gap on every side', () => {
    const target = { top: 200, left: 100, width: 500, height: 300 };
    expect(placeTour(target, card, { width: 1280, height: 800, header: 73 }, 'right').hole).toEqual(grow(target));
  });
});

function Page({ name }: { name: string }) {
  const { start } = useSiteTour();
  const navigate = useNavigate();
  return (
    <div>
      <p>Page {name}</p>
      <button type="button" onClick={(e) => start(e.currentTarget)}>Start</button>
      <button type="button" onClick={() => navigate('/elsewhere')}>Leave</button>
      {SITE_TOUR_STEPS.filter((s) => s.route === name && s.selector).map((s) => (
        <div key={s.id} data-tour={s.selector!.match(/"(.+)"/)![1]} />
      ))}
    </div>
  );
}

const renderTour = () =>
  render(
    <MemoryRouter>
      <TourProvider>
        <Routes>
          {['/', '/request/new', '/register-donor', '/elsewhere'].map((r) => (
            <Route key={r} path={r} element={<Page name={r} />} />
          ))}
        </Routes>
      </TourProvider>
    </MemoryRouter>
  );

describe('Tour', () => {
  beforeEach(() => {
    sessionStorage.clear();
    window.scrollBy = vi.fn();
  });

  it('walks through every step, across pages and back', async () => {
    renderTour();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    for (const step of SITE_TOUR_STEPS) {
      expect(await screen.findByRole('heading', { name: step.title })).toBeInTheDocument();
      expect(screen.getByText(`Page ${step.route}`)).toBeInTheDocument();
      if (step.id !== 'finish') fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    }
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(await screen.findByRole('heading', { name: SITE_TOUR_STEPS[4].title })).toBeInTheDocument();
  });

  it('closes with Escape and returns focus to the button that opened it', async () => {
    renderTour();
    const button = screen.getByRole('button', { name: 'Start' });
    fireEvent.click(button);
    await vi.waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus());
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
  });

  it('carries on after a reload, and ends if the visitor leaves the page', async () => {
    const first = renderTour();
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await screen.findByRole('heading', { name: SITE_TOUR_STEPS[0].title });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByRole('heading', { name: SITE_TOUR_STEPS[1].title });
    first.unmount();

    renderTour();
    await screen.findByRole('heading', { name: SITE_TOUR_STEPS[1].title });
    act(() => screen.getByRole('button', { name: 'Leave' }).click());
    expect(screen.getByText('Page /elsewhere')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
