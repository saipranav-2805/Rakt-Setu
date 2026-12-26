import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DemoStory from '../DemoStory';
import type { DemoNotificationRecord } from '../../services/api';

const alert = (donorId: string, wave: number, response: string | null = null): DemoNotificationRecord => ({
  donorId,
  wave,
  response,
  status: 'SENT',
  distanceKm: wave === 1 ? 3 : 9
});

function renderStep(step: number, notifications: DemoNotificationRecord[]) {
  return render(
    <DemoStory
      step={step}
      maxUnlocked={8}
      request={null}
      notifications={notifications}
      acceptances={[]}
      auditEvents={[]}
      onStep={() => {}}
      onRestart={() => {}}
      restarting={false}
      onShowDetails={() => {}}
    />
  );
}

// What the server writes: two of three nearby donors say no, and one more says no after the search widens.
const run = [
  alert('a', 1, 'DECLINED'),
  alert('b', 1, 'DECLINED'),
  alert('c', 1),
  alert('d', 2, 'DECLINED'),
  alert('e', 2)
];
const crosses = (root: HTMLElement) => root.querySelectorAll('svg g path[stroke="#B98A92"]').length;

describe('DemoStory, when the search widens', () => {
  it('counts only the replies that came before it widened', () => {
    renderStep(4, run);
    expect(screen.getByRole('heading').textContent).toBe('2 said no and 1 didn’t reply, so the search widens to 15 km.');
  });

  it('marks a later "no" on the map only once donors are replying', () => {
    expect(crosses(renderStep(4, run).container)).toBe(2);
    expect(crosses(renderStep(5, run).container)).toBe(3);
  });

  it('says there were too few replies when nobody said no', () => {
    renderStep(4, [alert('a', 1), alert('e', 2)]);
    expect(screen.getByRole('heading').textContent).toBe('Not enough replies, so the search widens to 15 km.');
  });
});
