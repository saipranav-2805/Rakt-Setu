export interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface TourSpotlightProps {
  rect: SpotlightRect | null;
  isScrolling?: boolean;
}

export default function TourSpotlight({ rect, isScrolling = false }: TourSpotlightProps) {
  if (!rect) {
    return (
      <div
        aria-hidden="true"
        className="fixed inset-0 z-[80] bg-slate-950/65 pointer-events-auto transition-opacity duration-200 ease-out motion-reduce:transition-none"
      />
    );
  }

  return (
    <>
      {/* Click-swallowing backdrop so accidental clicks outside the dialog are ignored */}
      <div
        aria-hidden="true"
        className="fixed inset-0 z-[80] pointer-events-auto bg-transparent"
      />
      {/* Spotlight cutout using outer box-shadow; lock 1:1 during scroll, glide smoothly between steps */}
      <div
        aria-hidden="true"
        className={`fixed z-[80] pointer-events-none rounded-2xl ring-2 ring-blood-400/90 motion-reduce:transition-none ${
          isScrolling
            ? 'transition-none'
            : 'transition-[top,left,width,height,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
        }`}
        style={{
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
          willChange: 'top, left, width, height',
          boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.65), 0 0 0 6px rgba(225, 29, 72, 0.16)'
        }}
      />
    </>
  );
}
