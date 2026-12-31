let saving = 0;
const warn = (e: Event) => e.preventDefault();

/** While something is being saved, closing or reloading the page asks first. Outside a browser there is no page to hold. */
export async function holdPage<T>(work: () => Promise<T>): Promise<T> {
  if (!saving++) globalThis.addEventListener?.('beforeunload', warn);
  try { return await work(); } finally { if (!--saving) globalThis.removeEventListener?.('beforeunload', warn); }
}
