import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../../services/api';
import { TourProvider } from '../../tour/TourContext';
import { createIdempotencyKeeper } from '../../utils/idempotency';
import HomePage from '../HomePage';
import { reloadForNewVersion } from '../lazyPages';

vi.mock('../../components/BloodDrop', () => ({ default: () => null }));

describe('Home page', () => {
  it('is complete at once, without asking the server for anything', () => {
    const request = vi.spyOn(api, 'request');
    const get = vi.spyOn(api, 'get');
    render(
      <MemoryRouter>
        <TourProvider>
          <HomePage />
        </TourProvider>
      </MemoryRouter>
    );
    expect(screen.getByRole('button', { name: 'Run the live demo' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Take the tour' })).toBeEnabled();
    expect(screen.getAllByRole('link', { name: /Start emergency request/ })[0]).toHaveAttribute('href', '/request/new');
    expect(screen.queryByText(/loading/i)).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });
});

describe('Page files missing after a deploy', () => {
  it('reloads once, then reports the error instead of looping', async () => {
    sessionStorage.clear();
    const reload = vi.fn();
    const missing = new Error('Failed to fetch dynamically imported module');
    void reloadForNewVersion(missing, reload);
    expect(reload).toHaveBeenCalledTimes(1);
    await expect(reloadForNewVersion(missing, reload)).rejects.toBe(missing);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

describe('Idempotency keys', () => {
  it('stay the same for a repeated submission and change with its content', () => {
    const keyFor = createIdempotencyKeeper();
    const first = keyFor({ units: 2 });
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(keyFor({ units: 2 })).toBe(first);
    expect(keyFor({ units: 3 })).not.toBe(first);
    expect(createIdempotencyKeeper()({ units: 2 })).not.toBe(first);
  });
});
