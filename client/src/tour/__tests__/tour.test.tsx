import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TourProvider, useSiteTour } from '../TourContext';
import {
  clearTourProgress,
  clearTourStatus,
  getTourProgress,
  getTourStatus,
  setMaybeLater
} from '../storage';

const {
  mockCheckServerHealth,
  mockIsServerWaking,
  mockSubscribeWakeState,
  mockGetDemoToken,
  mockGetDemoScenarioId,
  mockGetStoredUser,
  mockCreateDemoSession,
  mockSetDemoSession
} = vi.hoisted(() => ({
  mockCheckServerHealth: vi.fn(),
  mockIsServerWaking: vi.fn(),
  mockSubscribeWakeState: vi.fn(),
  mockGetDemoToken: vi.fn(),
  mockGetDemoScenarioId: vi.fn(),
  mockGetStoredUser: vi.fn(),
  mockCreateDemoSession: vi.fn(),
  mockSetDemoSession: vi.fn()
}));

vi.mock('../../services/api', () => ({
  ApiError: class ApiError extends Error {},
  SERVER_AWAKE_EVENT: 'raktsetu-server-awake',
  checkServerHealth: mockCheckServerHealth,
  isServerWaking: mockIsServerWaking,
  subscribeWakeState: mockSubscribeWakeState,
  getDemoToken: mockGetDemoToken,
  getDemoScenarioId: mockGetDemoScenarioId,
  getStoredUser: mockGetStoredUser,
  setDemoSession: mockSetDemoSession,
  demoAPI: {
    createSession: mockCreateDemoSession
  }
}));

function TourHarness({ children }: { children?: React.ReactNode }) {
  const { active, stepIndex, start } = useSiteTour();
  return (
    <div>
      <button type="button" onClick={(e) => start(e.currentTarget)}>
        Launch tour
      </button>
      <div data-testid="tour-state">
        {active ? `active:${stepIndex}` : 'inactive'}
      </div>
      {children}
    </div>
  );
}

function renderWithTour(initialEntry = '/', children?: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <TourProvider>
        <TourHarness>{children}</TourHarness>
      </TourProvider>
    </MemoryRouter>
  );
}

async function flushLazyAndWelcomeTimers(ms = 3000) {
  // 1) Allow TourContext's 1200ms lazy-load timer to fire
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1250);
  });
  // 2) Allow React.lazy(() => import('./TourRuntime')) and checkServerHealth() to resolve
  await act(async () => {
    await vi.dynamicImportSettled();
    await Promise.resolve();
  });
  // 3) Advance WelcomeTourCard's 1500ms delay (or remaining time)
  const remaining = Math.max(1600, ms - 1250);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(remaining);
  });
}

describe('Site Tour', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    sessionStorage.clear();
    clearTourStatus();
    clearTourProgress();
    setMaybeLater(false);

    mockCheckServerHealth.mockResolvedValue({ ok: true, status: 200, latencyMs: 12 });
    mockIsServerWaking.mockReturnValue(false);
    mockSubscribeWakeState.mockReturnValue(() => {});
    mockGetDemoToken.mockReturnValue(null);
    mockGetDemoScenarioId.mockReturnValue(null);
    mockGetStoredUser.mockReturnValue(null);
    mockCreateDemoSession.mockResolvedValue({ data: { success: false } });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    clearTourStatus();
    clearTourProgress();
    setMaybeLater(false);
  });

  describe('Welcome card visibility rules', () => {
    it('shows on "/" after ~1.5s when /health is ok and no demo/wake is active', async () => {
      renderWithTour('/');

      expect(screen.queryByRole('region', { name: 'Site tour invitation' })).not.toBeInTheDocument();

      await flushLazyAndWelcomeTimers();

      expect(screen.getByRole('region', { name: 'Site tour invitation' })).toBeInTheDocument();
      expect(screen.getByText('New to RaktSetu?')).toBeInTheDocument();
    });

    it.each([
      '/r/RS-123456',
      '/respond/RS-123456',
      '/admin',
      '/login',
      '/demo/abc'
    ])('never shows on %s', async (route) => {
      renderWithTour(route);
      await flushLazyAndWelcomeTimers(5000);
      expect(screen.queryByRole('region', { name: 'Site tour invitation' })).not.toBeInTheDocument();
    });

    it.each(['dismissed', 'completed'] as const)(
      'never shows after "%s" is persisted in raktsetu.tour.v1',
      async (status) => {
        localStorage.setItem('raktsetu.tour.v1', status);
        renderWithTour('/');
        await flushLazyAndWelcomeTimers(5000);
        expect(screen.queryByRole('region', { name: 'Site tour invitation' })).not.toBeInTheDocument();
      }
    );

    it('never shows during server wake', async () => {
      mockIsServerWaking.mockReturnValue(true);
      renderWithTour('/');
      await flushLazyAndWelcomeTimers(5000);
      expect(screen.queryByRole('region', { name: 'Site tour invitation' })).not.toBeInTheDocument();
    });

    it('never shows when /health check fails', async () => {
      mockCheckServerHealth.mockResolvedValue({ ok: false, status: 503, latencyMs: 100 });
      renderWithTour('/');
      await flushLazyAndWelcomeTimers(5000);
      expect(screen.queryByRole('region', { name: 'Site tour invitation' })).not.toBeInTheDocument();
    });

    it('never shows when a demo session is active', async () => {
      mockGetDemoToken.mockReturnValue('demo-token-123');
      mockGetDemoScenarioId.mockReturnValue('demo-scenario-1');
      renderWithTour('/');
      await flushLazyAndWelcomeTimers(5000);
      expect(screen.queryByRole('region', { name: 'Site tour invitation' })).not.toBeInTheDocument();
    });
  });

  describe('"Maybe later" vs "Don\'t show again"', () => {
    it('"Maybe later" hides for session only and does not persist raktsetu.tour.v1', async () => {
      renderWithTour('/');
      await flushLazyAndWelcomeTimers();

      fireEvent.click(screen.getByRole('button', { name: 'Maybe later' }));

      expect(screen.queryByRole('region', { name: 'Site tour invitation' })).not.toBeInTheDocument();
      expect(sessionStorage.getItem('raktsetu.tour.maybeLater')).toBe('1');
      expect(localStorage.getItem('raktsetu.tour.v1')).toBeNull();
      expect(getTourStatus()).toBeNull();
    });

    it('"Don\'t show again" persists "dismissed" in raktsetu.tour.v1', async () => {
      renderWithTour('/');
      await flushLazyAndWelcomeTimers();

      fireEvent.click(screen.getByRole('button', { name: "Don't show again" }));

      expect(screen.queryByRole('region', { name: 'Site tour invitation' })).not.toBeInTheDocument();
      expect(localStorage.getItem('raktsetu.tour.v1')).toBe('dismissed');
      expect(getTourStatus()).toBe('dismissed');
    });
  });

  describe('sessionStorage progress persistence & resume on reload', () => {
    it('persists raktsetu.tour.progress and resumes at the saved step on remount', async () => {
      const { unmount } = renderWithTour(
        '/',
        <>
          <div data-tour="home-hero">Hero</div>
          <div data-tour="home-stats">Stats</div>
          <div data-tour="blood-group-picker">Picker</div>
        </>
      );

      fireEvent.click(screen.getByRole('button', { name: 'Launch tour' }));
      await act(async () => {
        await vi.dynamicImportSettled();
        await Promise.resolve();
      });

      expect(screen.getByText('1 of 9')).toBeInTheDocument();
      expect(screen.getByText('Emergency Blood Matching')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      expect(screen.getByText('2 of 9')).toBeInTheDocument();
      expect(JSON.parse(sessionStorage.getItem('raktsetu.tour.progress') || '{}')).toEqual({
        stepIndex: 1,
        route: '/'
      });

      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
      expect(screen.getByText('3 of 9')).toBeInTheDocument();
      expect(getTourProgress()).toEqual({ stepIndex: 2, route: '/' });

      unmount();

      // Remount (simulates page reload with existing sessionStorage)
      renderWithTour(
        '/',
        <>
          <div data-tour="home-hero">Hero</div>
          <div data-tour="home-stats">Stats</div>
          <div data-tour="blood-group-picker">Picker</div>
        </>
      );
      await act(async () => {
        await vi.dynamicImportSettled();
        await Promise.resolve();
      });

      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(screen.getByText('3 of 9')).toBeInTheDocument();
      expect(screen.getByText('Blood Group & Compatibility')).toBeInTheDocument();
    });
  });

  describe('Missing selector skip', () => {
    it('advances gracefully after waitForMs timeout when target selector is missing', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      renderWithTour('/', <div data-tour="home-stats">Stats</div>);

      fireEvent.click(screen.getByRole('button', { name: 'Launch tour' }));
      await act(async () => {
        await vi.dynamicImportSettled();
        await Promise.resolve();
      });

      expect(screen.getByText('1 of 9')).toBeInTheDocument();
      expect(screen.getByText('Emergency Blood Matching')).toBeInTheDocument();

      // Advance past waitForMs (4000ms) while [data-tour="home-hero"] is absent
      await act(async () => {
        await vi.advanceTimersByTimeAsync(4100);
      });

      expect(screen.getByText('2 of 9')).toBeInTheDocument();
      expect(screen.getByText('Honest, Real-Time Counts')).toBeInTheDocument();
      warnSpy.mockRestore();
    });
  });

  describe('Storage-unavailable fallback', () => {
    it('shows welcome at most once per session and never crashes when localStorage/sessionStorage throw', async () => {
      const localDescriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
      const sessionDescriptor = Object.getOwnPropertyDescriptor(window, 'sessionStorage');

      const throwingStorage: Storage = {
        length: 0,
        clear: () => {
          throw new Error('Storage disabled');
        },
        getItem: () => {
          throw new Error('Storage disabled');
        },
        key: () => null,
        removeItem: () => {
          throw new Error('Storage disabled');
        },
        setItem: () => {
          throw new Error('Storage disabled');
        }
      };

      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: throwingStorage
      });
      Object.defineProperty(window, 'sessionStorage', {
        configurable: true,
        value: throwingStorage
      });

      try {
        const firstRender = renderWithTour('/');
        await flushLazyAndWelcomeTimers();

        expect(screen.getByRole('region', { name: 'Site tour invitation' })).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Maybe later' }));
        expect(screen.queryByRole('region', { name: 'Site tour invitation' })).not.toBeInTheDocument();

        firstRender.unmount();

        // Second mount in the same session should not show the welcome card again
        renderWithTour('/');
        await flushLazyAndWelcomeTimers(5000);
        expect(screen.queryByRole('region', { name: 'Site tour invitation' })).not.toBeInTheDocument();
      } finally {
        if (localDescriptor) {
          Object.defineProperty(window, 'localStorage', localDescriptor);
        }
        if (sessionDescriptor) {
          Object.defineProperty(window, 'sessionStorage', sessionDescriptor);
        }
      }
    });
  });
});
