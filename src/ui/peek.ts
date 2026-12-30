import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * On a phone the preview tucks away as the shelf scrolls and comes back when
 * something is tried on. Its place in the page never changes size, so the shelf
 * does not jump. Elsewhere the preview sits beside the shelf and this does nothing.
 */
export function usePeek(phone: boolean) {
  const stage = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const from = useRef(0);
  const show = useCallback((picked: HTMLElement) => {
    if (!phone) return;
    setOpen(true);
    from.current = window.scrollY;
    // Once it has its new height, make sure it does not cover the item just chosen.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const height = stage.current?.offsetHeight ?? 0, hidden = height + 10 - picked.getBoundingClientRect().top;
      if (hidden > 0) window.scrollBy({ top: -hidden, behavior: 'instant' });
      from.current = window.scrollY;
    }));
  }, [phone]);
  useEffect(() => {
    if (!open) return;
    const moved = () => { if (Math.abs(window.scrollY - from.current) > 48) setOpen(false); };
    window.addEventListener('scroll', moved, { passive: true });
    return () => window.removeEventListener('scroll', moved);
  }, [open]);
  return { stage, open, show };
}
