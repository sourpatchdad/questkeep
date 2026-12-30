import { useEffect, useRef, type KeyboardEvent } from 'react';
import { onCelebrate } from '../events.ts';
import { WorldEngine, type WorldState } from './engine.ts';

const ARROWS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

interface Props extends WorldState {
  label: string;
  /** Let the person walk with taps or arrow keys. */
  playable?: boolean;
  className?: string;
}

/** The pixel world. It fills whatever box it is given at a whole-number scale. */
export function World({ label, playable = false, className = '', ...state }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const engine = useRef<WorldEngine | null>(null);

  useEffect(() => {
    const e = new WorldEngine(canvas.current!);
    engine.current = e;
    const el = box.current!;
    const size = () => e.resize(el.clientWidth, el.clientHeight);
    const watch = new ResizeObserver(size);
    watch.observe(el);
    size();
    const off = onCelebrate((amount) => e.celebrate(amount));
    return () => { watch.disconnect(); off(); e.stop(); engine.current = null; };
  }, []);

  const key = JSON.stringify(state);
  useEffect(() => { engine.current?.update(JSON.parse(key) as WorldState); }, [key]);

  const press = (ev: KeyboardEvent, down: boolean) => {
    if (!ARROWS.has(ev.key)) return;
    ev.preventDefault();
    engine.current?.key(ev.key, down);
  };

  return (
    <div
      ref={box}
      className={`world ${playable ? 'world-playable' : ''} ${className}`}
      {...(playable ? {
        tabIndex: 0, role: 'group', 'aria-label': `${label} Use the arrow keys to walk.`,
        onKeyDown: (ev: KeyboardEvent) => press(ev, true), onKeyUp: (ev: KeyboardEvent) => press(ev, false), onBlur: () => engine.current?.releaseKeys(),
        onPointerDown: (ev: React.PointerEvent) => { const r = canvas.current!.getBoundingClientRect(); engine.current?.walkTo(ev.clientX - r.left, ev.clientY - r.top); },
      } : { role: 'img', 'aria-label': label })}
    >
      <canvas ref={canvas} aria-hidden="true" />
    </div>
  );
}
