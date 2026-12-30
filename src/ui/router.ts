import { useSyncExternalStore } from 'react';

/** Hash routes keep the build a set of static files that works from any folder. */
const read = () => location.hash.replace(/^#\/?/, '') || 'today';
const subscribe = (fn: () => void) => { addEventListener('hashchange', fn); return () => removeEventListener('hashchange', fn); };

export function useRoute(): { page: string; id: string | null } {
  const [page, id] = useSyncExternalStore(subscribe, read).split('/');
  return { page: page!, id: id ? decodeURIComponent(id) : null };
}
export const href = (page: string, id?: string) => `#/${page}${id ? `/${encodeURIComponent(id)}` : ''}`;
export const go = (page: string, id?: string) => { location.hash = href(page, id); };
