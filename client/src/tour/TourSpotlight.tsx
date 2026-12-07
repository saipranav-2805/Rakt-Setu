import { createPortal } from 'react-dom';

export interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
  /** Position on the page (not the screen). */
  pageTop?: number;
  pageLeft?: number;
}

interface TourSpotlightProps {
  rect: SpotlightRect | null;
}

/**
 * One persistent cut-out for the whole tour, placed in page coordinates rather than screen
 * coordinates. When the tour scrolls to the next target, the cut-out scrolls with the page like any
 * other content, and its own move to the next target is a single 500ms glide. Nothing jumps,
 * because the page scroll and the glide never fight over the same position.
 */
export default function TourSpotlight({ rect }: TourSpotlightProps) {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const sx = typeof window !== 'undefined' ? window.scrollX : 0;
  const sy = typeof window !== 'undefined' ? window.scrollY : 0;
  const r = rect
    ? { top: rect.pageTop ?? rect.top + sy, left: rect.pageLeft ?? rect.left + sx, width: rect.width, height: rect.height }
    : { top: sy + vh / 2, left: sx + vw / 2, width: 0, height: 0 };

  return createPortal(
    <>
      {/* Swallows clicks outside the dialog */}
      <div aria-hidden="true" className="fixed inset-0 z-[80] pointer-events-auto bg-transparent" />
      <div
        aria-hidden="true"
        data-tour-spotlight
        className="absolute z-[80] pointer-events-none rounded-2xl transition-[top,left,width,height,box-shadow] duration-[600ms] ease-[cubic-bezier(0.45,0,0.2,1)] motion-reduce:transition-none"
        style={{
          top: r.top,
          left: r.left,
          width: r.width,
          height: r.height,
          willChange: 'top, left, width, height',
          boxShadow: rect
            ? '0 0 0 2px rgba(244, 193, 93, 0.9), 0 0 0 8px rgba(244, 193, 93, 0.14), 0 0 0 9999px rgba(18, 4, 8, 0.7)'
            : '0 0 0 0 rgba(244, 193, 93, 0), 0 0 0 0 rgba(244, 193, 93, 0), 0 0 0 9999px rgba(18, 4, 8, 0.7)'
        }}
      />
    </>,
    document.body
  );
}
