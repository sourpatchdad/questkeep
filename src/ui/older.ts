import { useEffect, useMemo, useRef, useState } from 'react';
import type { Task, TaskOccurrence } from '../domain/types.ts';
import type { SpaceSnapshot } from '../domain/views.ts';
import { useApp } from './state.tsx';

interface Older { of: string; dates: TaskOccurrence[]; tasks: Task[]; before: string | null | undefined }
const NONE: Older = { of: '', dates: [], tasks: [], before: undefined };

/** The space together with settled dates that were too old to load with it. The browser build always has them all. */
export function useOlder({ list, enough }: { list?: string; /** How many the page can do without asking for more. */ enough: (s: SpaceSnapshot) => boolean }): { wide: SpaceSnapshot; more: boolean; busy: boolean; load: () => Promise<void> } {
  const { space, s, attempt, link } = useApp();
  // A restored server may not have the dates that were read before.
  const of = `${link?.epoch() ?? ''} ${space.space.id} ${list ?? ''}`;
  const now = useRef(of);
  now.current = of;
  const [kept, setOlder] = useState<Older>(NONE);
  // The same page can turn to another list or space, whose dates are others.
  const older = kept.of === of ? kept : NONE;
  const [reading, setReading] = useState<string | null>(null);
  const busy = reading === of;
  const wide = useMemo(() => {
    if (!older.dates.length) return space;
    // What was loaded last wins, because a date from an older page may have been reopened since.
    const dates = new Set(space.occurrences.map((o) => o.id)), tasks = new Set(space.tasks.map((t) => t.id));
    return { ...space, occurrences: [...space.occurrences, ...older.dates.filter((o) => !dates.has(o.id))], tasks: [...space.tasks, ...older.tasks.filter((t) => !tasks.has(t.id))] };
  }, [space, older]);
  const more = !!s.tasks.history && older.before !== null;
  const load = async () => {
    if (!more || busy) return;
    setReading(of);
    await attempt(async () => {
      const known = new Set(wide.occurrences.map((o) => o.id));
      let { dates, tasks, before } = older, fresh = false;
      // The first pages may hold only what is already here.
      while (before !== null && !fresh) {
        const page = await s.tasks.history!(space.space.id, { ...(before ? { before } : {}), ...(list ? { list } : {}) });
        fresh = page.dates.some((o) => !known.has(o.id));
        dates = [...dates, ...page.dates]; tasks = [...tasks, ...page.tasks]; before = page.before;
      }
      if (now.current === of) setOlder({ of, dates, tasks, before });
    });
    setReading((r) => (r === of ? null : r));
  };
  // Once per page. When that failed, again with the next thing the server sends, which it does when the connection is back.
  useEffect(() => { if (more && older.before === undefined && !enough(space)) void load(); }, [of, space]);
  return { wide, more, busy, load };
}
