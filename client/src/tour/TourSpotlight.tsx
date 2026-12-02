export interface SpotlightRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface TourSpotlightProps {
  rect: SpotlightRect | null;
}

export default function TourSpotlight({ rect }: TourSpotlightProps) {
  if (!rect) {
    return (
      <div
        aria-hidden="true"
        className="fixed inset-0 z-[80] bg-slate-950/65 pointer-events-auto transition-opacity duration-200 motion-reduce:transition-none"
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
      {/* Spotlight cutout using outer box-shadow */}
      <div
        aria-hidden="true"
        className="fixed z-[80] pointer-events-none rounded-2xl ring-2 ring-blood-500 transition-all duration-200 motion-reduce:transition-none"
        style={{
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
          boxShadow: '0 0 0 9999px rgba(2, 6, 23, 0.65)'
        }}
      />
    </>
  );
}
