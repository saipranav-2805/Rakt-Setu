import { fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BloodDrop from '../BloodDrop';

const drop = vi.hoisted(() => ({
  size: vi.fn(), place: vi.fn(), render: vi.fn(), step: vi.fn(), enter: vi.fn(),
  point: vi.fn(), scrolled: vi.fn(), destroy: vi.fn()
}));
vi.mock('../dropEngine', () => ({ createDrop: () => drop, OUTLINE_PATH: 'M0 0Z' }));

describe('BloodDrop', () => {
  beforeEach(() => {
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 400));
    vi.clearAllMocks();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const show = () => {
    const { container } = render(<section><BloodDrop /></section>);
    return { section: container.querySelector('section')!, canvas: container.querySelector('canvas')! };
  };

  it('does nothing when clicked, and does not look clickable', () => {
    const { section, canvas } = show();
    fireEvent.pointerMove(section, { clientX: 200, clientY: 200 });
    const calls = () => Object.values(drop).reduce((sum, fn) => sum + fn.mock.calls.length, 0);
    const before = calls();
    fireEvent.mouseDown(canvas, { clientX: 200, clientY: 200 });
    fireEvent.click(canvas, { clientX: 200, clientY: 200 });
    expect(calls()).toBe(before);
    expect(canvas.style.cursor).toBe('');
  });

  it('tells the engine where the mouse is, so the particles can move', () => {
    const { section } = show();
    const move = new MouseEvent('pointermove', { clientX: 120, clientY: 90, bubbles: true });
    Object.defineProperty(move, 'pointerType', { value: 'mouse' });
    fireEvent(section, move);
    expect(drop.point).toHaveBeenCalledWith(120, 90);
  });

  it('lets a sliding finger part the particles, but not a tap', () => {
    const { section } = show();
    fireEvent.touchStart(section, { touches: [{ clientX: 120, clientY: 90 }] });
    fireEvent.touchEnd(section, { touches: [] });
    expect(drop.point).not.toHaveBeenCalledWith(120, 90);
    fireEvent.touchMove(section, { touches: [{ clientX: 140, clientY: 95 }] });
    expect(drop.point).toHaveBeenCalledWith(140, 95);
  });

  it('treats a finger that only wobbles during a tap as a tap', () => {
    const { section } = show();
    fireEvent.touchStart(section, { touches: [{ clientX: 120, clientY: 90 }] });
    fireEvent.touchMove(section, { touches: [{ clientX: 123, clientY: 92 }] });
    expect(drop.point).not.toHaveBeenCalled();
    fireEvent.touchMove(section, { touches: [{ clientX: 150, clientY: 95 }] });
    expect(drop.point).toHaveBeenCalledWith(150, 95);
    fireEvent.touchMove(section, { touches: [{ clientX: 121, clientY: 90 }] });
    expect(drop.point).toHaveBeenLastCalledWith(121, 90);
  });

  it('lets go when the system cancels a touch', () => {
    const { section } = show();
    fireEvent.touchCancel(section, { touches: [] });
    expect(drop.point).toHaveBeenCalledWith(null);
  });
});
