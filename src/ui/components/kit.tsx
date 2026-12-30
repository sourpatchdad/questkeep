import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon.tsx';

export interface MenuItem { label: string; icon?: IconName; onSelect: () => void; danger?: boolean; checked?: boolean; hint?: string }

/** A button that opens a short list of actions. Arrow keys move, Escape closes. */
export function Menu({ label, items, children, className = 'icon-button' }: { label: string; items: (MenuItem | 'line')[]; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = list.current;
    if (!open || !el) return;
    el.showPopover();
    const place = () => {
      const b = button.current!.getBoundingClientRect(), m = el.getBoundingClientRect();
      if (b.bottom < 0 || b.top > innerHeight) return setOpen(false);
      const below = b.bottom + 4 + m.height < innerHeight;
      el.style.top = `${Math.max(8, below ? b.bottom + 4 : b.top - m.height - 4)}px`;
      el.style.left = `${Math.max(8, Math.min(innerWidth - m.width - 8, b.left + m.width > innerWidth - 8 ? b.right - m.width : b.left))}px`;
    };
    place();
    el.querySelector<HTMLElement>('[role^=menuitem]')?.focus({ preventScroll: true });
    const away = (e: Event) => { if (!el.contains(e.target as Node) && !button.current!.contains(e.target as Node)) setOpen(false); };
    const shut = () => setOpen(false);
    document.addEventListener('pointerdown', away, true);
    addEventListener('resize', shut);
    // The page may still be settling when the menu opens, so follow the button and only close once it is gone.
    const follow = (e: Event) => { if (!el.contains(e.target as Node)) place(); };
    document.addEventListener('scroll', follow, true);
    return () => { document.removeEventListener('pointerdown', away, true); removeEventListener('resize', shut); document.removeEventListener('scroll', follow, true); };
  }, [open]);

  const close = () => { setOpen(false); button.current?.focus(); };
  const keys = (e: KeyboardEvent) => {
    const all = [...list.current!.querySelectorAll<HTMLElement>('[role^=menuitem]')];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (at + 1) % all.length, ArrowUp: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); all[to]!.focus(); }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    if (e.key === 'Tab') setOpen(false);
  };

  return (
    <>
      <button ref={button} type="button" className={className} aria-label={label} title={className === 'icon-button' ? label : undefined} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>{children}</button>
      {open && (
        <div ref={list} popover="manual" role="menu" aria-label={label} className="menu" onKeyDown={keys}>
          {items.map((it, i) => it === 'line' ? <hr key={i} /> : (
            <button key={it.label} type="button" role={it.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={it.checked} tabIndex={-1} className={it.danger ? 'danger' : ''} onClick={() => { close(); it.onSelect(); }}>
              {it.checked !== undefined ? <span className="menu-mark">{it.checked && <Icon name="check" size={18} />}</span> : it.icon && <Icon name={it.icon} size={18} />}
              <span>{it.label}</span>
              {it.hint && <small>{it.hint}</small>}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** Native modal dialog: traps focus, closes on Escape, and returns focus afterward. */
export function Dialog({ title, onClose, children, side = false, className = '' }: { title: string; onClose: () => void; children: ReactNode; side?: boolean; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    const from = document.activeElement as HTMLElement | null;
    if (!d.open) d.showModal();
    return () => { d.close(); if (from?.isConnected) from.focus(); };
  }, []);
  // Browsers let a page object to the first Escape or Back, then close the dialog anyway on the next one.
  // So Escape is answered here, and a dialog the browser closed opens again for the page to decide.
  return (
    <dialog ref={ref} aria-labelledby={id} className={`${side ? 'drawer' : 'sheet'} ${className}`} onCancel={(e) => { e.preventDefault(); onClose(); }}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); onClose(); } }}
      onClose={(e) => { const d = ref.current; if (e.target === d && d && !d.open) { d.showModal(); onClose(); } }}
      onMouseDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="dialog-body">
        <header className="dialog-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

/** One choice from a few, shown side by side. */
export function Choice<T extends string | number>({ label, value, options, onChange, hideLabel = false, wrap = false }: { label: string; value: T; options: readonly { id: T; name: string; hint?: string }[]; onChange: (v: T) => void; hideLabel?: boolean; wrap?: boolean }) {
  const name = useId();
  return (
    <fieldset className={`choice ${wrap ? 'choice-wrap' : ''}`}>
      <legend className={hideLabel ? 'sr' : ''}>{label}</legend>
      <div className="choice-row">
        {options.map((o) => (
          <label key={o.id}>
            <input type="radio" name={name} checked={o.id === value} onChange={() => onChange(o.id)} />
            <span>{o.name}{o.hint && <small>{o.hint}</small>}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Field({ label, children, hint, className = '' }: { label: string; children: ReactNode; hint?: string; className?: string }) {
  return <label className={`field ${className}`}><span className="field-label">{label}</span>{children}{hint && <span className="hint">{hint}</span>}</label>;
}

export function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <span><b>{label}</b>{hint && <span className="hint">{hint}</span>}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** A number box that lets people clear it while typing and settles on blur. */
export function NumberBox({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const settle = () => { const n = Math.min(max, Math.max(min, Number(text) || min)); setText(String(n)); onChange(n); };
  return (
    <input
      className="number" inputMode="numeric" aria-label={label} value={text}
      onChange={(e) => { const t = e.target.value.replace(/\D/g, '').slice(0, 4); setText(t); const n = Number(t); if (t && n >= min && n <= max) onChange(n); }}
      onBlur={settle}
      // Enter saves the form. A number that has to change first is shown, not saved behind the person's back.
      onKeyDown={(e) => { if (e.key === 'Enter' && !(text && Number(text) >= min && Number(text) <= max)) { e.preventDefault(); settle(); } }}
    />
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><p className="empty-title">{title}</p>{children && <p>{children}</p>}{action}</div>;
}
