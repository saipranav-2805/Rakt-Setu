/**
 * Two document-level listeners that give every form a little life without per-component code:
 * - typing in a `.field` or `.otp-box` replays a short pulse on that input;
 * - pressing a `.btn` or `.chip` drops a ripple from the pointer position.
 * One listener each, so the cost stays flat however many inputs a page has.
 */
let installed = false;

export function installMicroInteractions(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  if (reduceMotion) return;

  document.addEventListener('input', (event) => {
    const target = event.target as HTMLElement | null;
    if (!target?.classList || !(target.classList.contains('field') || target.classList.contains('otp-box'))) return;
    target.classList.remove('field-tick');
    // Force a reflow so the animation restarts on every keystroke.
    void target.offsetWidth;
    target.classList.add('field-tick');
  });

  document.addEventListener('pointerdown', (event) => {
    const host = (event.target as HTMLElement | null)?.closest<HTMLElement>('.btn, .chip');
    if (!host || (host as HTMLButtonElement).disabled) return;
    const rect = host.getBoundingClientRect();
    const size = Math.max(rect.width, rect.height) * 2.2;
    const dot = document.createElement('span');
    dot.className = 'ripple-dot';
    dot.style.width = dot.style.height = `${size}px`;
    dot.style.left = `${event.clientX - rect.left - size / 2}px`;
    dot.style.top = `${event.clientY - rect.top - size / 2}px`;
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    host.style.overflow = 'hidden';
    host.appendChild(dot);
    dot.addEventListener('animationend', () => dot.remove(), { once: true });
  });
}
