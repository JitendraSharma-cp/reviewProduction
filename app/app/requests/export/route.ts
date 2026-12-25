import { toCsv } from "@/lib/csv";
import { requireTenantUser } from "@/lib/auth/session";
import { listRequests } from "@/lib/dashboard/queries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The owner's customer list as a CSV. Cells that a spreadsheet would run as a formula are neutralised (lib/csv.ts).
export async function GET(request: Request) {
  const user = await requireTenantUser({ owner: true });
  const url = new URL(request.url);
  const data = await listRequests(user.db, user.tenantId, { page: 1, status: url.searchParams.get("status") ?? undefined, q: url.searchParams.get("q") ?? undefined }, { limit: 5000 });
  const body = toCsv(
    ["Added", "Customer", "WhatsApp", "Service", "Status", "Message", "Google opened", "Private form opened"],
    data.rows.map((r) => [r.createdAt, r.name, r.phone, r.service, r.status, r.sendStatus, r.googleAt, r.privateAt])
  );
  return new Response(body, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="customers.csv"', "cache-control": "no-store" } });
}
