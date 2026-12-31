import { STATUS, type ServerCode } from '../domain/errors.ts';

/** Which app this is. Goes up together with OLDEST_APP in server/questkeep/settings.py. */
export const BUILD = 1;

/**
 * How a request ended. `nothing` covers no answer, a server error, and a page
 * from a proxy. After a write, each of those can come once the change is saved.
 */
export type Answer<T> =
  | { got: 'answer'; value: T }
  | { got: 'refusal'; code: ServerCode; message: string; details: Record<string, unknown> }
  | { got: 'nothing' };

export interface Request { body?: unknown; headers?: Record<string, string>; /** Milliseconds before it counts as no answer. */ within?: number }
export type Ask = <T>(method: string, path: string, how?: Request) => Promise<Answer<T>>;

/** Read each time, because signing in from another tab replaces it. */
const token = (cookies: string) => /(?:^|; )(?:__Host-)?questkeep-csrf=([^;]+)/.exec(cookies)?.[1] ?? '';

export const http = (send: typeof fetch = (...a) => fetch(...a), cookies: () => string = () => document.cookie): Ask => async <T>(method: string, path: string, { body, headers, within = 10_000 }: Request = {}): Promise<Answer<T>> => {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), within);
  try {
    const r = await send(`/api${path}`, {
      method, signal: stop.signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { Accept: 'application/json', 'Questkeep-App': String(BUILD), ...(method === 'GET' ? {} : { 'X-CSRFToken': token(cookies()) }), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!r.headers.get('Questkeep-Version')) return { got: 'nothing' };
    const said = (await r.json()) as unknown;
    if (r.ok) return { got: 'answer', value: said as T };
    const { code, message, ...details } = said as { code: ServerCode; message: string };
    return r.status < 500 && Object.hasOwn(STATUS, code) && STATUS[code] === r.status ? { got: 'refusal', code, message, details } : { got: 'nothing' };
  } catch {
    return { got: 'nothing' };
  } finally {
    clearTimeout(timer);
  }
};
