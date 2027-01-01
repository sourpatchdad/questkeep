/** The day on this device, as in 2026-12-31. */
export function dayHere(at: number): string {
  const d = new Date(at), two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Hand the person a file to keep. */
export function saveFile(text: string, label: string, at = Date.now()): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = `questkeep-${label}-${dayHere(at)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
