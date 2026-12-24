import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { Tabs } from "@/components/Tabs";
import { Badge, PageTitle, statusTone } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { tenants } from "@/lib/db/schema";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** One business: its name, and a tab for each thing a super admin looks at for it. Nothing here mixes in another business. */
export default async function TenantLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const [tenant] = await admin.db.select({ name: tenants.name, status: tenants.status }).from(tenants).where(eq(tenants.id, id));
  if (!tenant) notFound();
  const base = `/admin/tenants/${id}`;
  return (
    <>
      <PageTitle aside={<Badge tone={statusTone(tenant.status)}>{tenant.status}</Badge>}>{tenant.name}</PageTitle>
      <Tabs
        items={[
          { href: base, label: "Settings", exact: true },
          { href: `${base}/people`, label: "People" },
          { href: `${base}/events`, label: "Events" },
          { href: `${base}/messages`, label: "Messages" },
          { href: `${base}/feedback`, label: "Private feedback" },
          { href: `${base}/jobs`, label: "Jobs" },
          { href: `${base}/audit`, label: "Audit log" },
        ]}
      />
      {children}
    </>
  );
}
