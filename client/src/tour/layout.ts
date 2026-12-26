/**
 * Where the tour's highlight and card go. Pure arithmetic in screen pixels, so it can be tested.
 * Two promises hold for every screen and target: the card is fully on screen, and it never covers
 * any part of the highlight.
 */

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Screen {
  width: number;
  height: number;
  /** Height of the sticky header, which the highlight must stay clear of. */
  header: number;
}

export interface Size {
  width: number;
  height: number;
}

export type Side = 'right' | 'left' | 'below' | 'sheet';

export const PAD = 10;
export const GAP = 16;
export const MARGIN = 16;
const PHONE_WIDTH = 768;
const MIN_HOLE = 48;

const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, Math.max(min, max)));
const area = (s: Screen) => ({ top: s.header + MARGIN, bottom: s.height - MARGIN });

export function grow(r: Rect, pad = PAD): Rect {
  return { top: r.top - pad, left: r.left - pad, width: r.width + pad * 2, height: r.height + pad * 2 };
}

/** Beside the target when there is room, otherwise below it. Phones always use the bottom edge. */
export function chooseSide(target: Rect, card: Size, screen: Screen): Side {
  if (screen.width < PHONE_WIDTH) return 'sheet';
  const hole = grow(target);
  const need = card.width + GAP + MARGIN;
  const { top, bottom } = area(screen);
  if (card.height <= bottom - top) {
    if (screen.width - (hole.left + hole.width) >= need) return 'right';
    if (hole.left >= need) return 'left';
  }
  return 'below';
}

/** How far to scroll (positive is down) so the target and the card fit together. */
export function scrollNeeded(target: Rect, card: Size, screen: Screen, side: Side): number {
  const hole = grow(target);
  const { top, bottom } = area(screen);
  const room = bottom - top;
  const group = side === 'below' || side === 'sheet' ? hole.height + GAP + card.height : hole.height;
  // Anything too tall to fit starts at the top.
  const wanted = side !== 'sheet' && group < room ? top + (room - group) / 2 : top;
  return hole.top - wanted;
}

export function placeTour(target: Rect | null, card: Size, screen: Screen, side: Side): { hole: Rect | null; card: { top: number; left: number } } {
  const { top, bottom } = area(screen);
  const centreLeft = (screen.width - card.width) / 2;
  if (!target) {
    return { hole: null, card: { top: clamp((screen.height - card.height) / 2, MARGIN, screen.height - MARGIN - card.height), left: centreLeft } };
  }

  const full = grow(target);
  const left = Math.max(6, full.left);
  const right = Math.min(screen.width - 6, full.left + full.width);
  let holeTop = Math.max(full.top, top);
  let holeBottom = Math.min(full.top + full.height, bottom);
  const cardAt = { top: 0, left: 0 };

  if (side === 'right' || side === 'left') {
    cardAt.left = side === 'right' ? right + GAP : left - GAP - card.width;
    cardAt.top = clamp((holeTop + holeBottom - card.height) / 2, top, bottom - card.height);
  } else {
    cardAt.left = side === 'sheet' ? centreLeft : clamp((left + right - card.width) / 2, MARGIN, screen.width - MARGIN - card.width);
    if (side === 'below' && holeBottom + GAP + card.height <= bottom) {
      cardAt.top = holeBottom + GAP;
    } else if (side === 'below' && holeBottom - holeTop >= MIN_HOLE && holeTop - GAP - card.height >= top) {
      cardAt.top = holeTop - GAP - card.height;
    } else {
      // No room for both: the card takes the bottom and the highlight ends above it.
      cardAt.top = bottom - card.height;
      holeBottom = Math.min(holeBottom, cardAt.top - GAP);
    }
  }
  holeTop = Math.min(holeTop, holeBottom);
  const hole = holeBottom - holeTop >= MIN_HOLE ? { top: holeTop, left, width: right - left, height: holeBottom - holeTop } : null;
  return { hole, card: cardAt };
}
