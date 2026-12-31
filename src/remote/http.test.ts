import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { http } from './http.ts';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const said = (status: number, body: unknown, headers: Record<string, string> = { 'Questkeep-Version': '1' }) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
const answer = (r: Response | (() => Promise<Response>)) => http((async () => (typeof r === 'function' ? r() : r)) as typeof fetch, () => '');

it('believes an answer and a known refusal', async () => {
  expect(await answer(said(200, { a: 1 }))('GET', '/x')).toEqual({ got: 'answer', value: { a: 1 } });
  expect(await answer(said(200, null))('GET', '/x')).toEqual({ got: 'answer', value: null });
  expect(await answer(said(409, { code: 'stale', message: 'Look.', shown: { date: null } }))('POST', '/x')).toEqual({ got: 'refusal', code: 'stale', message: 'Look.', details: { shown: { date: null } } });
});

it.each([
  ['a server error', said(500, { code: 'server-error', message: 'x' })],
  ['a gateway without the server', said(502, '<h1>Bad gateway</h1>', {})],
  ['a proxy page that says it went well', said(200, '<h1>Sign in to the network</h1>', {})],
  ['a proxy that answers in JSON', said(200, { ok: true }, {})],
  ['a refusal from something that is not the server', said(403, { code: 'forbidden', message: 'No.' }, {})],
  ['an answer cut short', said(200, '{"a":')],
  ['a code this app does not know', said(409, { code: 'odd', message: 'x' })],
  ['a code with the wrong status', said(404, { code: 'stale', message: 'x' })],
  ['a refusal that is not an object', said(409, null)],
  ['no connection', async () => { throw new TypeError('Failed to fetch'); }],
] as const)('treats %s as no answer', async (_, r) => {
  expect(await answer(r)('POST', '/x', { body: {} })).toEqual({ got: 'nothing' });
});

it('stops waiting in time, also when only the end of the answer is missing', async () => {
  const hang = http(((_u: string, how: RequestInit) => new Promise((_r, no) => { how.signal!.addEventListener('abort', () => no(new Error('stopped'))); })) as unknown as typeof fetch, () => '');
  const slow = http((async (_u: string, how: RequestInit) => ({ ok: true, status: 200, headers: new Headers({ 'Questkeep-Version': '1' }), json: () => new Promise((_r, no) => { how.signal!.addEventListener('abort', () => no(new Error('stopped'))); }) })) as unknown as typeof fetch, () => '');
  for (const ask of [hang, slow]) {
    let got: unknown;
    void ask('GET', '/x', { within: 4_000 }).then((r) => { got = r; });
    await vi.advanceTimersByTimeAsync(3_900);
    expect(got).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(got).toEqual({ got: 'nothing' });
  }
});

it('says who it is and proves it came from this page', async () => {
  const seen: RequestInit[] = [], urls: string[] = [];
  const ask = (cookies: string) => http((async (u: string, how: RequestInit) => { urls.push(u); seen.push(how); return said(200, {}); }) as unknown as typeof fetch, () => cookies);
  await ask('a=1; __Host-questkeep-csrf=abc; b=2')('POST', '/x', { body: { a: 1 }, headers: { 'Idempotency-Key': 'k' } });
  await ask('questkeep-csrf=def')('GET', '/y');
  await ask('not-questkeep-csrf=bad')('DELETE', '/z');
  expect(urls).toEqual(['/api/x', '/api/y', '/api/z']);
  expect(seen[0]).toMatchObject({ method: 'POST', body: '{"a":1}', redirect: 'error', cache: 'no-store', headers: { 'X-CSRFToken': 'abc', 'Questkeep-App': '1', 'Content-Type': 'application/json', 'Idempotency-Key': 'k' } });
  expect(seen[1]!.headers).not.toHaveProperty('X-CSRFToken');
  expect(seen[2]!.headers).toMatchObject({ 'X-CSRFToken': '' });
});
