"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type DragEvent } from "react";
import { Icon } from "@/components/Icons";
import { Badge, buttonClass, Card, Cell, ghostClass, inputClass, Notice, Table } from "@/components/ui";

interface Item {
  line: number;
  name: string;
  phone: string;
  service: string;
  id: string;
  date: string;
  paid: boolean;
  problem: string | null;
}
interface Preview {
  total: number;
  ready: number;
  problems: number;
  repeated: number;
  notPaid: number;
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
  ready: number;
  waiting: number;
  held: number;
  duplicate: number;
  ignored: number;
  rejected: number;
}

const FIELDS: Array<{ id: string; label: string; hint?: string }> = [
  { id: "phone", label: "WhatsApp number", hint: "The only column that is needed." },
  { id: "name", label: "Customer name" },
  { id: "service", label: "Service" },
  { id: "status", label: "Payment status", hint: "Rows that do not say paid or done wait until you mark them paid." },
  { id: "id", label: "Invoice or reference" },
  { id: "date", label: "Date" },
];
const BATCH = 200;
const EMPTY: Totals = { processed: 0, accepted: 0, ready: 0, waiting: 0, held: 0, duplicate: 0, ignored: 0, rejected: 0 };
const ACCEPT = ".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function Steps({ current }: { current: number }) {
  return (
    <ol className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      {["Choose a file", "Check and save", "Start sending"].map((label, index) => (
        <li key={label} className="flex items-center gap-2" aria-current={index === current ? "step" : undefined}>
          <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${index < current ? "bg-emerald-500 text-white" : index === current ? "bg-brand-600 text-white" : "bg-slate-200 text-slate-600"}`}>
            {index < current ? <Icon name="check" className="h-3.5 w-3.5" strokeWidth={3} /> : index + 1}
          </span>
          <span className={index === current ? "font-semibold text-slate-900" : "text-slate-500"}>{label}</span>
          {index < 2 ? <Icon name="chevright" className="h-3.5 w-3.5 text-slate-300" /> : null}
        </li>
      ))}
    </ol>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function outcome(t: Totals): string {
  return [
    t.ready ? `${plural(t.ready, "customer")} ready to send` : "",
    t.waiting ? `${t.waiting} waiting for payment` : "",
    t.accepted ? `${t.accepted} scheduled` : "",
    t.duplicate ? `${t.duplicate} already imported` : "",
    t.held ? `${t.held} left out (they asked not to be messaged)` : "",
    t.ignored ? `${t.ignored} skipped` : "",
    t.rejected ? `${t.rejected} could not be saved` : "",
  ]
    .filter(Boolean)
    .join(", ");
}

export function ImportWizard() {
  const router = useRouter();
  const file = useRef<File | null>(null);
  // One id for the whole file, so trying again after a failure adds to the same list.
  const batchId = useRef("");
  const [fileName, setFileName] = useState("");
  const [over, setOver] = useState(false);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [totals, setTotals] = useState<Totals | null>(null);

  async function read(nextMapping?: Record<string, number>) {
    if (!file.current) return;
    setBusy(true);
    setError("");
    const body = new FormData();
    body.set("file", file.current);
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

  function choose(chosen: File | undefined) {
    if (!chosen) return;
    file.current = chosen;
    setFileName(chosen.name);
    batchId.current = crypto.randomUUID();
    setParsed(null);
    setTotals(null);
    void read();
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setOver(false);
    if (!busy) choose(event.dataTransfer.files?.[0]);
  }

  async function save() {
    if (!parsed) return;
    setBusy(true);
    setError("");
    const sum: Totals = { ...EMPTY };
    try {
      for (let at = 0; at < parsed.items.length; at += BATCH) {
        setProgress({ done: at, of: parsed.items.length });
        const response = await fetch("/api/app/import", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ items: parsed.items.slice(at, at + BATCH), batchId: batchId.current, label: fileName }),
        });
        const json = await response.json();
        if (!json.ok) throw new Error(json.message ?? "Some rows could not be saved.");
        for (const key of Object.keys(sum) as Array<keyof Totals>) sum[key] += json.summary[key];
      }
      setTotals(sum);
      setParsed(null);
    } catch (failure) {
      setError(`${failure instanceof Error ? failure.message : "Something went wrong."} Rows already saved are not saved twice if you press Save again.`);
    } finally {
      setProgress(null);
      setBusy(false);
      router.refresh();
    }
  }

  return (
    <>
      <Steps current={totals ? 2 : parsed ? 1 : 0} />
      {error ? <Notice tone="red">{error}</Notice> : null}
      {totals ? <Notice tone="green">Saved: {outcome(totals) || "nothing new"}. {totals.ready ? "Press Start sending below when you are ready." : ""}</Notice> : null}

      <label
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={`mb-6 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-6 text-center transition focus-within:ring-4 focus-within:ring-brand-500/20 ${parsed ? "py-4" : "py-10"} ${over ? "border-brand-500 bg-brand-50" : "border-slate-300 bg-white hover:border-brand-400 hover:bg-slate-50"}`}
      >
        <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
          <Icon name="upload" className="h-5 w-5" />
        </span>
        <span className="text-sm font-semibold text-slate-900">{parsed ? `${fileName} · choose a different file` : "Drop your Excel or CSV file here"}</span>
        <span className="text-xs text-slate-500">{busy && !parsed ? "Reading the file…" : "or click to choose · .xlsx or .csv, up to 5 MB"}</span>
        <input
          type="file"
          accept={ACCEPT}
          className="sr-only"
          disabled={busy}
          onChange={(event) => {
            choose(event.target.files?.[0]);
            // So that choosing the same file again reads it again.
            event.target.value = "";
          }}
        />
      </label>

      {parsed ? (
        <>
          <Card title="Which column is which?" description="We guessed from the headings. Change any that are wrong.">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FIELDS.map((field) => (
                <label key={field.id} className="block text-sm font-medium text-slate-800">
                  {field.label}
                  <select
                    className={inputClass}
                    disabled={busy}
                    value={mapping[field.id] ?? ""}
                    onChange={(event) => {
                      const next = { ...mapping };
                      if (event.target.value === "") delete next[field.id];
                      else next[field.id] = Number(event.target.value);
                      setMapping(next);
                      void read(next);
                    }}
                  >
                    <option value="">Not in this file</option>
                    {parsed.headers.map((header, index) => (
                      <option key={index} value={index}>
                        {header || `Column ${index + 1}`}
                      </option>
                    ))}
                  </select>
                  {field.hint ? <span className="mt-1 block text-xs font-normal text-slate-500">{field.hint}</span> : null}
                </label>
              ))}
            </div>
          </Card>

          <Card title="Check the rows" aside={<span className="text-slate-500">{plural(parsed.preview.total, "row")}</span>}>
            <div className="mb-4 flex flex-wrap gap-2">
              <Badge tone="green">{parsed.preview.ready} can be saved</Badge>
              {parsed.preview.notPaid ? <Badge tone="amber">{parsed.preview.notPaid} not paid yet</Badge> : null}
              {parsed.preview.problems ? <Badge tone="red">{parsed.preview.problems} cannot be imported</Badge> : null}
              {parsed.preview.repeated ? <Badge>{parsed.preview.repeated} repeated in the file</Badge> : null}
            </div>
            {parsed.preview.firstProblems.length ? (
              <details className="mb-3 rounded-xl border border-slate-200 p-3 text-sm">
                <summary className="cursor-pointer text-slate-700">Rows that cannot be imported</summary>
                <ul className="mt-2 list-disc pl-5 text-slate-600">
                  {parsed.preview.firstProblems.map((p) => (
                    <li key={p.line}>
                      Line {p.line}: {p.problem}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            <Table head={["Line", "Name", "WhatsApp", "Service", "Paid", "Problem"]}>
              {parsed.preview.sample.map((row) => (
                <tr key={row.line}>
                  <Cell>{row.line}</Cell>
                  <Cell>{row.name}</Cell>
                  <Cell>{row.phone ? `+${row.phone}` : ""}</Cell>
                  <Cell>{row.service}</Cell>
                  <Cell>{row.paid ? "Yes" : "Not yet"}</Cell>
                  <Cell className="text-rose-700">{row.problem}</Cell>
                </tr>
              ))}
            </Table>
            {parsed.preview.total > parsed.preview.sample.length ? <p className="mt-2 text-xs text-slate-500">Showing the first {parsed.preview.sample.length} rows.</p> : null}
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center">
              <button type="button" disabled={busy || parsed.items.length === 0} onClick={save} className={buttonClass}>
                {progress ? `Saving ${progress.done} of ${progress.of}…` : `Save ${plural(parsed.items.length, "customer")}`}
              </button>
              <button type="button" disabled={busy} onClick={() => setParsed(null)} className={ghostClass}>
                Cancel
              </button>
              <p className="text-xs text-slate-500">Nothing is sent yet. Only import people who agreed to hear from you.</p>
            </div>
          </Card>
        </>
      ) : null}
    </>
  );
}
