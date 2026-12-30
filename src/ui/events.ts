type Listener = (coins: number) => void;
const listeners = new Set<Listener>();

/** A finished task announces itself here. Whatever character is on screen reacts. */
export function celebrate(coins: number): void { listeners.forEach((l) => l(coins)); }
export function onCelebrate(l: Listener): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
