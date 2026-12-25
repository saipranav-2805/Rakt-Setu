/** Shown while a page's code downloads. Tall enough that the footer doesn't jump up and back. */
export default function PageSkeleton() {
  return (
    <div role="status" aria-label="Loading page" className="min-h-[80vh] max-w-2xl mx-auto animate-pulse motion-reduce:animate-none">
      <div className="h-10 w-2/3 rounded-lg bg-night-2" />
      <div className="mt-4 h-5 w-full rounded bg-night-2" />
      <div className="mt-8 h-80 rounded-[22px] border border-night-line bg-night-2" />
    </div>
  );
}
