import { z } from "zod";
import { getViewer } from "@/lib/auth/session";
import { getAppDb } from "@/lib/db/app";
import { cleanText } from "@/lib/intake/fields";
import { buildItems, IMPORT_BATCH, importRows, ImportError, MAX_IMPORT_BYTES, parseSpreadsheet, previewItems, suggestMapping, type ColumnMapping, type ImportItem } from "@/lib/intake/importer";
import { LOCKED_MESSAGE, loadDefaultCountry, loadTenantSource } from "@/lib/intake/sources";
import { log } from "@/lib/log";
import { BATCH_ID_PATTERN } from "@/lib/requests";
import { sameOrigin } from "@/lib/origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const itemSchema = z.object({
  line: z.number().int().min(1).max(1_000_000),
  name: z.string().max(80),
  phone: z.string().max(20),
  service: z.string().max(80),
  id: z.string().max(60),
  date: z.string().max(40),
  paid: z.boolean(),
  problem: z.string().max(200).nullable(),
});
const batchSchema = z.object({ items: z.array(itemSchema).max(IMPORT_BATCH), batchId: z.string().regex(BATCH_ID_PATTERN), label: z.string().max(200).default("") });
const mappingSchema = z.partialRecord(z.enum(["name", "phone", "service", "id", "date", "status"]), z.number().int().min(0).max(200));

/**
 * Importing a CSV or Excel file, in two steps the browser drives:
 *   1. multipart "file" (+ optional "mapping") -> the columns, the suggested mapping, a preview and the rows that can be imported;
 *   2. JSON { items, batchId, label } of at most 200 rows -> saves them and answers with counts. The page sends the rows in batches so each call stays short.
 * Nothing is sent by importing: the customers wait, as one list, for "Start sending" (or, if the file says not paid, for "Mark paid").
 * Owners only. Every row goes through the same pipeline as every other input.
 */
export async function POST(request: Request) {
  // An API answers with status codes, not redirects.
  const viewer = await getViewer();
  if (!viewer) return Response.json({ ok: false, message: "Please sign in again." }, { status: 401 });
  if (viewer.role !== "owner" || !viewer.tenantId) return Response.json({ ok: false, message: "Only the owner can import." }, { status: 403 });
  if (!sameOrigin(request)) return Response.json({ ok: false, message: "Not allowed." }, { status: 403 });
  const user = { tenantId: viewer.tenantId, db: getAppDb() };

  try {
    const type = request.headers.get("content-type") ?? "";
    if (type.includes("application/json")) {
      const parsed = batchSchema.safeParse(await request.json());
      if (!parsed.success) return Response.json({ ok: false, message: "That batch is not valid." }, { status: 400 });
      const source = await loadTenantSource(user.db, user.tenantId, "csv").catch(() => null);
      if (!source) return Response.json({ ok: false, message: LOCKED_MESSAGE }, { status: 403 });
      const batch = { id: parsed.data.batchId, label: cleanText(parsed.data.label, 80) || "Imported file" };
      const summary = await importRows(user.db, source, parsed.data.items as ImportItem[], { mode: "ready", batch });
      return Response.json({ ok: true, summary });
    }

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return Response.json({ ok: false, message: "Choose a file." }, { status: 400 });
    if (file.size > MAX_IMPORT_BYTES) return Response.json({ ok: false, message: "That file is too big. The limit is 5 MB." }, { status: 413 });

    const sheet = await parseSpreadsheet(new Uint8Array(await file.arrayBuffer()), file.name);
    let mapping: ColumnMapping = suggestMapping(sheet.headers);
    const given = form.get("mapping");
    if (typeof given === "string" && given) {
      const parsedMapping = mappingSchema.safeParse(JSON.parse(given));
      if (!parsedMapping.success) return Response.json({ ok: false, message: "That column choice is not valid." }, { status: 400 });
      mapping = parsedMapping.data;
    }
    const source = await loadTenantSource(user.db, user.tenantId, "csv").catch(() => null);
    if (!source) return Response.json({ ok: false, message: LOCKED_MESSAGE }, { status: 403 });
    const items = buildItems(sheet, mapping, await loadDefaultCountry(user.db, user.tenantId));
    return Response.json({ ok: true, headers: sheet.headers, mapping, preview: previewItems(items), items: items.filter((item) => !item.problem) });
  } catch (error) {
    if (error instanceof ImportError) return Response.json({ ok: false, message: error.message }, { status: 400 });
    log("error", "import failed", { error: error instanceof Error ? error.message : String(error) });
    return Response.json({ ok: false, message: "Something went wrong reading that file." }, { status: 500 });
  }
}
