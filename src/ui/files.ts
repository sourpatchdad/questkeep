/** Hand the person a file to keep. */
export function saveFile(text: string, label: string, at = Date.now()): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = `questkeep-${label}-${new Date(at).toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
