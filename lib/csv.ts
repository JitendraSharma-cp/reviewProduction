/**
 * CSV for download. A cell that starts with = + - @ (or a tab or carriage return) would be run as a formula when the file is
 * opened in Excel or Sheets, so a customer who typed "=HYPERLINK(...)" as their name could attack the person reading the
 * export. Such cells get a leading apostrophe, which spreadsheets show as plain text. Every cell is quoted.
 */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
