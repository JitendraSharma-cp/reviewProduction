/**
 * Drizzle applies a migration only if its journal timestamp is newer than the last one applied. A migration generated while
 * the machine's clock was behind is therefore skipped without a word on any database that is already up to date. This
 * names such entries, so the migration script and the tests can refuse them.
 */
export interface JournalEntry {
  tag: string;
  when: number;
}

export function outOfOrder(entries: JournalEntry[]): string[] {
  let latest = 0;
  const skipped: string[] = [];
  for (const entry of entries) {
    if (entry.when <= latest) skipped.push(entry.tag);
    else latest = entry.when;
  }
  return skipped;
}
