export type TourStatus = 'dismissed' | 'completed';

export interface TourProgress {
  stepIndex: number;
  route: string;
}

const TOUR_STATUS_KEY = 'raktsetu.tour.v1';
const TOUR_PROGRESS_KEY = 'raktsetu.tour.progress';
const TOUR_MAYBE_LATER_KEY = 'raktsetu.tour.maybeLater';

// In-memory fallbacks for restricted browsing contexts where storage throws
let memoryTourStatus: TourStatus | null = null;
let memoryStorageAvailable: boolean | null = null;
let memoryProgress: TourProgress | null = null;
let memoryMaybeLater = false;

function isLocalStorageAvailable(): boolean {
  if (memoryStorageAvailable !== null) return memoryStorageAvailable;
  try {
    const testKey = '__raktsetu_tour_test__';
    window.localStorage.setItem(testKey, '1');
    window.localStorage.removeItem(testKey);
    memoryStorageAvailable = true;
  } catch {
    memoryStorageAvailable = false;
  }
  return memoryStorageAvailable;
}

export function getTourStatus(): TourStatus | null {
  try {
    const val = window.localStorage.getItem(TOUR_STATUS_KEY);
    if (val === 'dismissed' || val === 'completed') {
      memoryTourStatus = val;
      return val;
    }
    return memoryTourStatus;
  } catch {
    return memoryTourStatus;
  }
}

export function setTourStatus(status: TourStatus): void {
  memoryTourStatus = status;
  try {
    window.localStorage.setItem(TOUR_STATUS_KEY, status);
  } catch {
    // Fallback already updated in memory
  }
}

export function clearTourStatus(): void {
  memoryTourStatus = null;
  try {
    window.localStorage.removeItem(TOUR_STATUS_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function isPersistentTourStorageAvailable(): boolean {
  return isLocalStorageAvailable();
}

export function getTourProgress(): TourProgress | null {
  try {
    const raw = window.sessionStorage.getItem(TOUR_PROGRESS_KEY);
    if (!raw) return memoryProgress;
    const parsed = JSON.parse(raw) as Partial<TourProgress>;
    if (
      typeof parsed.stepIndex === 'number' &&
      Number.isInteger(parsed.stepIndex) &&
      parsed.stepIndex >= 0 &&
      typeof parsed.route === 'string'
    ) {
      memoryProgress = { stepIndex: parsed.stepIndex, route: parsed.route };
      return memoryProgress;
    }
    return null;
  } catch {
    return memoryProgress;
  }
}

export function setTourProgress(progress: TourProgress): void {
  memoryProgress = progress;
  try {
    window.sessionStorage.setItem(TOUR_PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    // Fallback already updated in memory
  }
}

export function clearTourProgress(): void {
  memoryProgress = null;
  try {
    window.sessionStorage.removeItem(TOUR_PROGRESS_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function getMaybeLater(): boolean {
  try {
    if (window.sessionStorage.getItem(TOUR_MAYBE_LATER_KEY) === '1') {
      memoryMaybeLater = true;
    }
    return memoryMaybeLater;
  } catch {
    return memoryMaybeLater;
  }
}

export function setMaybeLater(value = true): void {
  memoryMaybeLater = value;
  try {
    if (value) {
      window.sessionStorage.setItem(TOUR_MAYBE_LATER_KEY, '1');
    } else {
      window.sessionStorage.removeItem(TOUR_MAYBE_LATER_KEY);
    }
  } catch {
    // Fallback already updated in memory
  }
}
