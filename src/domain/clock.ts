/** Everything that asks "what time is it" goes through a Clock, so tests can stop it. */
export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };

export class FixedClock implements Clock {
  private ms: number;
  constructor(at: string | number) {
    this.ms = typeof at === 'number' ? at : Date.parse(at);
  }
  now(): number { return this.ms; }
  set(at: string | number): void { this.ms = typeof at === 'number' ? at : Date.parse(at); }
  advance(ms: number): void { this.ms += ms; }
}
