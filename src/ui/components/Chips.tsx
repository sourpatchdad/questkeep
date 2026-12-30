import { useEffect, useRef } from 'react';

/** A row of filters. On a phone it scrolls sideways and fades at whichever edge has more. */
export function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { id: T; name: string }[]; onChange: (v: T) => void }) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current!;
    const mark = () => { el.dataset.before = String(el.scrollLeft > 4); el.dataset.after = String(el.scrollLeft + el.clientWidth < el.scrollWidth - 4); };
    mark();
    const size = new ResizeObserver(mark);
    size.observe(el);
    el.addEventListener('scroll', mark, { passive: true });
    return () => { size.disconnect(); el.removeEventListener('scroll', mark); };
  }, [options.length]);
  useEffect(() => {
    const el = row.current!, on = el.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (on) el.scrollLeft = on.offsetLeft - el.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [value]);
  return (
    <div ref={row} className="chips" role="group" aria-label={label}>
      {options.map((o) => <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(o.id)}>{o.name}</button>)}
    </div>
  );
}
