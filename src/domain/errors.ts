/** The HTTP status for each reason to say no. The last row is what only a server can cause. */
export const STATUS = {
  invalid: 422, 'wrong-slot': 422, 'signed-out': 401, forbidden: 403, 'not-owned': 403, 'level-too-low': 403, 'insufficient-coins': 403,
  'not-found': 404, conflict: 409, /** What the person was looking at has changed since. Loading it again shows why. */ stale: 409, 'already-owned': 409,
  restored: 409, 'too-old': 409, 'update-needed': 426, 'slow-down': 429, 'server-error': 500,
} as const;
export type ServerCode = keyof typeof STATUS;

/** `offline` was never sent. `dropped` was given up by the person, after a save nobody could be sure of. */
export type ErrorCode = ServerCode | 'offline' | 'dropped' | 'elsewhere';

/** A rule was broken. `message` is written for the person using the app. */
export class DomainError extends Error {
  readonly code: ErrorCode;
  /** What a server sends beside the message, such as the dates it worked out. */
  readonly details: Record<string, unknown>;
  constructor(code: ErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.details = details;
  }
}
