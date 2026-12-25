import { act, render, screen } from '@testing-library/react';
import axios from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkServerHealth, isServerWaking, markServerAwake } from '../../services/api';
import ServerWakeNote from '../ServerWakeNote';

const healthy = { data: { ok: true, mongo: 'connected' }, headers: {} };
/** Steps of 100 ms, because React only applies updates (and starts their timers) between steps. */
async function advance(ms: number) {
  for (let t = 0; t < ms; t += 100) await act(() => vi.advanceTimersByTimeAsync(100));
}
let hour = 0;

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

  it('shows a small note that lets clicks through, then clears it', async () => {
    const get = vi.spyOn(axios, 'get').mockRejectedValue(new Error('asleep'));
    const onAwake = vi.fn();
    render(<ServerWakeNote onAwake={onAwake} />);
    await advance(1000);
    expect(screen.getByRole('status')).toHaveTextContent('Connecting to the server. You can keep browsing.');
    expect(screen.getByRole('status')).toHaveClass('pointer-events-none');
    expect(onAwake).not.toHaveBeenCalled();

    get.mockResolvedValue(healthy);
    await advance(6000);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    expect(onAwake).toHaveBeenCalledTimes(1);
    expect(isServerWaking()).toBe(false);
  });

  it('treats a check that hangs as a sleeping server', async () => {
    vi.spyOn(axios, 'get').mockReturnValue(new Promise(() => {}));
    render(<ServerWakeNote />);
    await advance(2000);
    expect(isServerWaking()).toBe(false);
    await advance(1500);
    expect(screen.getByRole('status')).toHaveTextContent('Connecting to the server');
    await advance(45_000);
    expect(screen.getByRole('status')).toHaveTextContent('ad blocker');
  });
});
