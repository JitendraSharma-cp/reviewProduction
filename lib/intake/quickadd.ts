import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { inboxEvents } from "@/lib/db/schema";
import { withTenant } from "@/lib/db/tenant";
import type { Db } from "@/lib/db/tenant";
import { countryOrDefault } from "./countries";
import { normalizePhone } from "./phone";
import { ingestEvent, type IntakeResult } from "./pipeline";
import { loadDefaultCountry, loadTenantSource } from "./sources";

const input = z.object({
  /** Optional: some customers only give a number. */
  name: z.string().trim().max(80).default(""),
  phone: z.string().trim().min(1, "Enter a WhatsApp number").max(30),
  /** The country picked next to the number. Blank means the business's own default. */
  country: z.string().max(4).optional(),
  service: z.string().trim().max(80).optional(),
  /** False: they have not paid yet, so the customer waits until marked paid. */
  paid: z.boolean().default(true),
});

export type QuickAddInput = z.input<typeof input>;
export type QuickAddResult = { ok: true; result: IntakeResult } | { ok: false; error: string; field: "name" | "phone" | "service" };

/**
 * Staff add one customer by hand, either already paid or waiting to pay. It goes through the same pipeline as every other
 * input, so the delay, the STOP list and the "held until sending is on" rule all apply. Pressing the button twice within a minute (or across a minute boundary) is one request.
 * The caller must already have checked that the signed-in user belongs to `tenantId`.
 */
export async function quickAdd(db: Db, tenantId: string, raw: QuickAddInput): Promise<QuickAddResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue.message, field: (issue.path[0] as "name" | "phone" | "service") ?? "name" };
  }
  const source = await loadTenantSource(db, tenantId, "quick_add");
  const { name, service } = parsed.data;
  // Read the number with the country chosen on the form (or the business's own), so the pipeline gets a complete one.
  const country = parsed.data.country ? countryOrDefault(parsed.data.country) : await loadDefaultCountry(db, tenantId);
  const phone = normalizePhone(parsed.data.phone, country) || parsed.data.phone;
  const idFor = (bucket: number) => `qa:${createHash("sha256").update(`${phone}|${name}|${service ?? ""}|${bucket}`).digest("hex").slice(0, 24)}`;
  const bucket = Math.floor(Date.now() / 60_000);
  const eventId = idFor(bucket);
  // A click just before a minute turns over and its double just after must still be one request, so the previous
  // minute counts too.
  const [recent] = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ id: inboxEvents.id })
      .from(inboxEvents)
      .where(and(eq(inboxEvents.sourceId, source.sourceId), eq(inboxEvents.externalId, idFor(bucket - 1))))
      .limit(1)
  );
  if (recent) return { ok: true, result: { outcome: "duplicate", eventId: recent.id } };
  const payload = { event: "quick_add", event_id: eventId, client_name: name, whatsapp_number: phone, project_name: service ?? "" };
  const result = await ingestEvent(db, source, payload, JSON.stringify(payload), { mode: parsed.data.paid ? "send" : "pending" });
  if (result.outcome === "rejected") return { ok: false, error: result.reason, field: result.field };
  return { ok: true, result };
}
