/** Saves text as a file in the visitor's browser. Nothing is uploaded. */
export function downloadText(filename: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "goodtoload-messy-store-data-2026-11-28" */
export function reportName(title: string, when = new Date()): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
  return `goodtoload-${slug}-${when.toISOString().slice(0, 10)}`;
}
