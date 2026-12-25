import { createHash } from "node:crypto";
import Papa from "papaparse";
import { readSheet } from "read-excel-file/node";
import type { Db } from "@/lib/db/tenant";
import { cleanText } from "./fields";
import { normalizePhone } from "./phone";
import { ingestEvent, type IntakeResult, type IntakeSource } from "./pipeline";
import { isPaidLabel } from "./trigger";

/**
 * Import from an Excel or CSV file, in two steps the dashboard can show: read the file and suggest how its columns
 * map, let the owner correct that and see a preview, then import in batches. Only a number is required. Every row goes
 * through the same pipeline as a webhook, so the STOP list and the rest apply to imported customers too. From the
 * dashboard they wait for "Start sending"; a status column that says a row is not paid yet keeps it waiting for payment.
 * Importing the same file again finds the same rows and drops them as duplicates.
 */

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;
/** The most rows one call to importRows() takes. A route sends a larger file in several calls. */
export const IMPORT_BATCH = 200;

export interface ParsedSheet {
  headers: string[];
  /** Data rows, every cell as text. */
  rows: string[][];
}

const cellText = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  return String(value).trim();
};

export class ImportError extends Error {}

export async function parseSpreadsheet(bytes: Uint8Array, filename: string): Promise<ParsedSheet> {
  if (bytes.byteLength === 0) throw new ImportError("The file is empty.");
  if (bytes.byteLength > MAX_IMPORT_BYTES) throw new ImportError("The file is larger than 5 MB. Split it and import the parts.");

  const lower = filename.toLowerCase();
  let table: string[][];
  if (/\.(csv|tsv|txt)$/.test(lower)) {
    const text = new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
    const parsed = Papa.parse<string[]>(text, { skipEmptyLines: "greedy" });
    table = parsed.data.map((row) => row.map(cellText));
  } else if (lower.endsWith(".xlsx")) {
    try {
      const data = await readSheet(Buffer.from(bytes));
      table = (data as unknown[][]).map((row) => row.map(cellText));
    } catch {
      throw new ImportError("This file could not be read as an Excel workbook. Try saving it again as .xlsx or .csv.");
    }
  } else if (lower.endsWith(".xls")) {
    throw new ImportError("Old .xls files are not supported. In Excel, choose Save As and pick .xlsx or .csv.");
  } else {
    throw new ImportError("Upload a .xlsx or .csv file.");
  }

  const nonEmpty = table.filter((row) => row.some((cell) => cell !== ""));
  if (nonEmpty.length < 2) throw new ImportError("The file needs a header row and at least one customer.");
  if (nonEmpty.length - 1 > MAX_IMPORT_ROWS) throw new ImportError(`The file has more than ${MAX_IMPORT_ROWS} rows. Split it and import the parts.`);

  const headers = nonEmpty[0].map((header, i) => header || `Column ${i + 1}`);
  const width = headers.length;
  const rows = nonEmpty.slice(1).map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ""));
  return { headers, rows };
}

export type ColumnField = "name" | "phone" | "service" | "id" | "date" | "status";
export type ColumnMapping = Partial<Record<ColumnField, number>>;

/** Tried in turn for the number, so "Mobile" wins over a "Bill No" that comes first in the file. */
const PHONE_GUESSES = [/whats\s*app/i, /mobile|phone|contact|cell/i, /^(?!.*(?:invoice|bill|receipt|order|booking|\bref)).*(?:number|\bno\.?$)/i];

const GUESSES: Array<[ColumnField, RegExp]> = [
  ["phone", PHONE_GUESSES[0]],
  // Before "id", so that "Bill status" is read as a status. Only a header that says status, or is just "Paid?".
  ["status", /status|^\s*paid\s*\??\s*$/i],
  ["name", /(customer|client|guest|patient|party|full)?[\s_]*name$/i],
  ["service", /service|project|item|treatment|product|description|particular/i],
  ["id", /invoice|bill|receipt|order|booking|reference|\bref\b|\bid\b/i],
  ["date", /date|time|day/i],
];

/** Picks a column for each field from the header names. The owner can correct any of them. */
export function suggestMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const taken = new Set<number>();
  for (const [field, pattern] of GUESSES) {
    const find = (test: RegExp) => headers.findIndex((header, i) => !taken.has(i) && test.test(header));
    const index = field === "phone" ? (PHONE_GUESSES.map(find).find((i) => i >= 0) ?? -1) : find(pattern);
    if (index >= 0) {
      mapping[field] = index;
      taken.add(index);
    }
  }
  return mapping;
}

export interface ImportItem {
  /** The row's line number in the file (the header is line 1). */
  line: number;
  name: string;
  phone: string;
  service: string;
  id: string;
  date: string;
  /** False when a status column says this customer has not paid yet. True when there is no status column. */
  paid: boolean;
  /** Why this row can't be imported, or null. */
  problem: string | null;
}

/** "Paid", "Done", "Yes"... A blank cell in a status column means not yet. */
const paidCell = (value: string): boolean => /^(yes|y|true|1)$/i.test(value.trim()) || isPaidLabel(value);

export function buildItems(sheet: ParsedSheet, mapping: ColumnMapping, defaultCountry = "IN"): ImportItem[] {
  const at = (row: string[], field: ColumnField) => (mapping[field] === undefined ? "" : (row[mapping[field]!] ?? ""));
  return sheet.rows.map((row, i) => {
    const name = cleanText(at(row, "name"), 80);
    const rawPhone = at(row, "phone");
    const phone = normalizePhone(rawPhone, defaultCountry);
    const problem = !rawPhone ? "No WhatsApp number" : !phone ? "The number could not be read" : null;
    const paid = mapping.status === undefined ? true : paidCell(at(row, "status"));
    return { line: i + 2, name, phone, service: cleanText(at(row, "service"), 80), id: cleanText(at(row, "id"), 60), date: cleanText(at(row, "date"), 40), paid, problem };
  });
}

export interface ImportPreview {
  total: number;
  ready: number;
  problems: number;
  /** Rows the file repeats (same number, service, id and date). */
  repeated: number;
  /** Importable rows a status column marks as not paid yet. */
  notPaid: number;
  sample: ImportItem[];
  firstProblems: Array<{ line: number; problem: string }>;
}

export function previewItems(items: ImportItem[]): ImportPreview {
  const seen = new Set<string>();
  let repeated = 0;
  for (const item of items) {
    if (item.problem) continue;
    const key = importKey(item);
    if (seen.has(key)) repeated++;
    seen.add(key);
  }
  const bad = items.filter((item) => item.problem);
  return {
    total: items.length,
    ready: items.length - bad.length - repeated,
    problems: bad.length,
    repeated,
    notPaid: items.filter((item) => !item.problem && !item.paid).length,
    sample: items.slice(0, 20),
    firstProblems: bad.slice(0, 50).map((item) => ({ line: item.line, problem: item.problem! })),
  };
}

/** The same customer, service, id and date always give the same key, so a second upload drops them as duplicates. */
const importKey = (item: ImportItem): string => `imp:${createHash("sha256").update(`${item.phone}|${item.service}|${item.id}|${item.date}`).digest("hex").slice(0, 24)}`;

export interface ImportSummary {
  processed: number;
  /** Messages scheduled straight away (not used by the dashboard, which starts them with a button). */
  accepted: number;
  /** Waiting for "Start sending". */
  ready: number;
  /** Waiting to be marked paid. */
  waiting: number;
  held: number;
  duplicate: number;
  ignored: number;
  rejected: number;
  /** Rows that were not imported, with the reason (first 100). */
  problems: Array<{ line: number; reason: string }>;
}

export interface ImportOptions {
  concurrency?: number;
  /** "ready": keep them waiting for "Start sending" (the dashboard). "send": schedule each after the usual wait. */
  mode?: "send" | "ready";
  batch?: { id: string; label: string };
}

/**
 * Imports one batch (at most IMPORT_BATCH rows). `held` counts rows saved but held back because sending is
 * off or the customer opted out, so the totals add up to `processed`.
 */
export async function importRows(db: Db, source: IntakeSource, items: ImportItem[], options: ImportOptions = {}): Promise<ImportSummary> {
  if (items.length > IMPORT_BATCH) throw new ImportError(`Import at most ${IMPORT_BATCH} rows at a time.`);
  const summary: ImportSummary = { processed: 0, accepted: 0, ready: 0, waiting: 0, held: 0, duplicate: 0, ignored: 0, rejected: 0, problems: [] };
  const note = (line: number, reason: string) => {
    if (summary.problems.length < 100) summary.problems.push({ line, reason });
  };

  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      summary.processed++;
      if (item.problem) {
        summary.rejected++;
        note(item.line, item.problem);
        continue;
      }
      const payload = { event: "import", event_id: importKey(item), client_name: item.name, whatsapp_number: item.phone, project_name: item.service };
      try {
        const mode = options.mode === "ready" ? (item.paid ? "ready" : "pending") : "send";
        const result: IntakeResult = await ingestEvent(db, source, payload, JSON.stringify(payload), { mode, batch: options.batch });
        switch (result.outcome) {
          case "accepted":
            if (result.status === "held") summary.held++;
            else if (result.status === "ready") summary.ready++;
            else if (result.status === "pending") summary.waiting++;
            else summary.accepted++;
            break;
          case "duplicate":
            summary.duplicate++;
            break;
          case "ignored":
            summary.ignored++;
            note(item.line, result.reason);
            break;
          case "held":
            summary.held++;
            note(item.line, result.reason);
            break;
          case "rejected":
            summary.rejected++;
            note(item.line, result.reason);
            break;
        }
      } catch {
        summary.rejected++;
        note(item.line, "Could not be saved. Import this row again.");
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(options.concurrency ?? 4, 8)) }, worker));
  return summary;
}
