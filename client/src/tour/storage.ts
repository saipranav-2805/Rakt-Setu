/** Remembers the current step for this browser tab, so a reload carries on where the tour was. */
const KEY = 'raktsetu.tour.step';

export function getTourStep(): number | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    const step = raw === null ? NaN : Number(raw);
    return Number.isInteger(step) && step >= 0 ? step : null;
  } catch {
    return null;
  }
}

export function setTourStep(step: number | null): void {
  try {
    if (step === null) window.sessionStorage.removeItem(KEY);
    else window.sessionStorage.setItem(KEY, String(step));
  } catch {
    // Storage can be blocked; the tour then simply doesn't survive a reload.
  }
}
