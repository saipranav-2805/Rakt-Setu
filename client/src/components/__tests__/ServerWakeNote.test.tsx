import { act, render, screen } from '@testing-library/react';
import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, checkServerHealth, isServerWaking, markServerAwake } from '../../services/api';
import ServerWakeNote from '../ServerWakeNote';
import SiteFooter from '../SiteFooter';
import { MemoryRouter } from 'react-router-dom';
import { TourProvider } from '../../tour/TourContext';

const healthy = { data: { ok: true, mongo: 'connected' }, headers: {} };
/** Steps of 100 ms, because React only applies updates (and starts their timers) between steps. */
async function advance(ms: number) {
  for (let t = 0; t < ms; t += 100) await act(() => vi.advanceTimersByTimeAsync(100));
}
let hour = 0;

describe('Footer server status', () => {
  it('keeps checking after a failure, so it recovers by itself', async () => {
    vi.useFakeTimers({ now: Date.now() + ++hour * 3_600_000 });
    const get = vi.spyOn(axios, 'get').mockRejectedValue(new Error('no server'));
    render(
      <MemoryRouter>
        <TourProvider>
          <SiteFooter demoEnabled />
        </TourProvider>
      </MemoryRouter>
    );
    await advance(1000);
    expect(screen.getByRole('status')).toHaveTextContent('Server starting up');
    await advance(170_000);
    expect(screen.getByRole('status')).toHaveTextContent('Server offline, retrying');
    get.mockResolvedValue(healthy);
    await advance(9000);
    expect(screen.getByRole('status')).toHaveTextContent('All systems operational');
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
});

describe('ServerWakeNote', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.now() + ++hour * 3_600_000 }); // past any remembered healthy answer
  });
  afterEach(() => {
    markServerAwake();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('shows nothing when the server is up, and shares one check', async () => {
    const get = vi.spyOn(axios, 'get').mockResolvedValue(healthy);
    const onAwake = vi.fn();
    render(<ServerWakeNote onAwake={onAwake} />);
    void checkServerHealth();
    await advance(5000);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(onAwake).toHaveBeenCalledTimes(1);
    await checkServerHealth();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('wakes a sleeping server without a word while nobody needs it', async () => {
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('asleep'));
    render(<ServerWakeNote />);
    await advance(20_000);
    expect(isServerWaking()).toBe(true);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('explains the wait once someone asks for something, then clears', async () => {
    const get = vi.spyOn(axios, 'get').mockRejectedValue(new Error('asleep'));
    const onAwake = vi.fn();
    const adapter = vi.fn(async (config) => ({ data: { success: true }, status: 200, statusText: 'OK', headers: {}, config }));
    render(<ServerWakeNote onAwake={onAwake} />);
    await advance(500);

    void api.get('/background', { adapter, background: true });
    await advance(1500);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();

    void api.post('/demo/session', {}, { adapter });
    await advance(1000);
    expect(screen.getByRole('status')).toHaveTextContent('The server is starting up');
    expect(screen.getByRole('status')).toHaveClass('pointer-events-none');
    expect(adapter).not.toHaveBeenCalled();

    get.mockResolvedValue(healthy);
    await advance(7000);
    expect(adapter).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(onAwake).toHaveBeenCalledTimes(1);
  });

  it('treats a check that hangs as a sleeping server', async () => {
    vi.spyOn(axios, 'get').mockReturnValue(new Promise(() => {}));
    render(<ServerWakeNote />);
    await advance(2000);
    expect(isServerWaking()).toBe(false);
    await advance(1500);
    expect(isServerWaking()).toBe(true);
  });
});
