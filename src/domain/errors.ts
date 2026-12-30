export type ErrorCode =
  | 'invalid' | 'not-found' | 'forbidden' | 'conflict'
  /** What the person was looking at has changed since. Loading it again shows why. */
  | 'stale'
  | 'insufficient-coins' | 'already-owned' | 'not-owned' | 'wrong-slot' | 'level-too-low';

/** A rule was broken. `message` is written for the person using the app. */
export class DomainError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}
