import { useSyncExternalStore } from 'react';

/** Hash routes keep the build a set of static files that works from any folder. */
const read = () => location.hash.replace(/^#\/?/, '') || 'today';
const subscribe = (fn: () => void) => { addEventListener('hashchange', fn); return () => removeEventListener('hashchange', fn); };

/** An address typed or pasted with a stray % is read as it stands, and ends up at "not found" instead of breaking the app. */
const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };

export function useRoute(): { page: string; id: string | null } {
  const [page, id] = useSyncExternalStore(subscribe, read).split('/');
  return { page: decode(page!), id: id ? decode(id) : null };
}
export const href = (page: string, id?: string) => `#/${page}${id ? `/${encodeURIComponent(id)}` : ''}`;
export const go = (page: string, id?: string) => { location.hash = href(page, id); };
/** Like `go`, for an address that has done its work. Back does not return to it. */
export const goInstead = (page: string) => location.replace(href(page));
