/** A database time as an ISO string, so the browser can show it in the viewer's own time zone. Null stays null. */
export function isoTime(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
