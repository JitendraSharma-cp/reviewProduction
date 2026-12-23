"use client";

import { useRef, useState } from "react";
import { buttonClass, Card, ghostClass, inputClass, Notice } from "@/components/ui";

interface Item {
  line: number;
  name: string;
  phone: string;
  service: string;
  id: string;
  date: string;
  problem: string | null;
}
interface Preview {
  total: number;
  ready: number;
  problems: number;
  repeated: number;
  sample: Item[];
  firstProblems: Array<{ line: number; problem: string }>;
}
interface Parsed {
  headers: string[];
  mapping: Record<string, number>;
  preview: Preview;
  items: Item[];
}
interface Totals {
  processed: number;
  accepted: number;
  held: number;
  duplicate: number;
  ignored: number;
  rejected: number;
}

const FIELDS: Array<[string, string]> = [
  ["name", "Customer name"],
  ["phone", "WhatsApp number"],
  ["service", "Service"],
  ["id", "Invoice or reference"],
  ["date", "Date"],
];
const BATCH = 200;

export function ImportWizard() {
  const fileRef = useRef<HTMLInputElement>(null);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [totals, setTotals] = useState<Totals | null>(null);

  async function read(nextMapping?: Record<string, number>) {
    const file = fileRef.current?.files?.[0];
    if (!file) return setError("Choose a file first.");
    setBusy(true);
    setError("");
    setTotals(null);
    const body = new FormData();
    body.set("file", file);
    if (nextMapping) body.set("mapping", JSON.stringify(nextMapping));
    try {
      const response = await fetch("/api/app/import", { method: "POST", body });
      const json = await response.json();
      if (!json.ok) return setError(json.message ?? "That file could not be read.");
      setParsed(json);
      setMapping(json.mapping);
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function run() {
    if (!parsed) return;
    setBusy(true);
    setError("");
    const sum: Totals = { processed: 0, accepted: 0, held: 0, duplicate: 0, ignored: 0, rejected: 0 };
    try {
      for (let at = 0; at < parsed.items.length; at += BATCH) {
        setProgress({ done: at, of: parsed.items.length });
        const response = await fetch("/api/app/import", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: parsed.items.slice(at, at + BATCH) }) });
        const json = await response.json();
        if (!json.ok) throw new Error(json.message ?? "A batch failed.");
        for (const key of Object.keys(sum) as Array<keyof Totals>) sum[key] += json.summary[key];
      }
      setTotals(sum);
      setParsed(null);
    } catch (failure) {
      setError(`${failure instanceof Error ? failure.message : "Something went wrong."} Rows already saved are skipped if you import the same file again.`);
      setTotals(sum);
    } finally {
      setProgress(null);
      setBusy(false);
    }
  }

  return (
    <>
      {error ? <Notice tone="red">{error}</Notice> : null}
      {totals ? (
        <Notice tone="green">
          Done. {totals.accepted} added, {totals.held} saved and held, {totals.duplicate} already there, {totals.ignored} skipped, {totals.rejected} not imported (out of {totals.processed}).
        </Notice>
      ) : null}
      <Card title="1. Choose the file">
        <div className="flex flex-wrap items-center gap-3">
          <input ref={fileRef} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="text-sm" />
          <button type="button" disabled={busy} onClick={() => read()} className={buttonClass}>
            Read the file
          </button>
        </div>
      </Card>

      {parsed ? (
        <>
          <Card title="2. Check the columns">
            <div className="grid gap-3 sm:grid-cols-2">
              {FIELDS.map(([field, label]) => (
                <label key={field} className="block text-sm font-medium">
                  {label}
                  <select
                    className={inputClass}
                    value={mapping[field] ?? ""}
                    onChange={(event) => {
                      const next = { ...mapping };
                      if (event.target.value === "") delete next[field];
                      else next[field] = Number(event.target.value);
                      setMapping(next);
                    }}
                  >
                    <option value="">(none)</option>
                    {parsed.headers.map((header, index) => (
                      <option key={index} value={index}>
                        {header || `Column ${index + 1}`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <button type="button" disabled={busy} onClick={() => read(mapping)} className={`${ghostClass} mt-3`}>
              Update the preview
            </button>
          </Card>

          <Card title="3. Preview">
            <p className="mb-3 text-sm">
              {parsed.preview.total} rows: <strong>{parsed.preview.ready} ready</strong>, {parsed.preview.problems} with a problem, {parsed.preview.repeated} repeated in the file.
            </p>
            {parsed.preview.firstProblems.length ? (
              <details className="mb-3 text-sm">
                <summary className="cursor-pointer">Rows that cannot be imported</summary>
                <ul className="mt-1 list-disc pl-5 text-gray-700">
                  {parsed.preview.firstProblems.map((p) => (
                    <li key={p.line}>
                      Line {p.line}: {p.problem}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b text-xs uppercase text-gray-500">
                    <th className="p-2">Line</th>
                    <th className="p-2">Name</th>
                    <th className="p-2">WhatsApp</th>
                    <th className="p-2">Service</th>
                    <th className="p-2">Problem</th>
                  </tr>
                </thead>
                <tbody>
                  {parsed.preview.sample.map((row) => (
                    <tr key={row.line} className="border-b border-gray-100">
                      <td className="p-2">{row.line}</td>
                      <td className="p-2">{row.name}</td>
                      <td className="p-2">{row.phone}</td>
                      <td className="p-2">{row.service}</td>
                      <td className="p-2 text-red-700">{row.problem}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-gray-500">Importing queues a WhatsApp message for each customer. Only import people who agreed to hear from you.</p>
            <button type="button" disabled={busy || parsed.items.length === 0} onClick={run} className={`${buttonClass} mt-3`}>
              {progress ? `Importing ${progress.done} of ${progress.of}...` : `Import ${parsed.items.length} customers`}
            </button>
          </Card>
        </>
      ) : null}
    </>
  );
}
