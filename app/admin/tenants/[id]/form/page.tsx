import { notFound } from "next/navigation";
import { FormBuilder } from "@/components/FormBuilder";
import { requireAdmin } from "@/lib/auth/session";
import { loadProfile } from "@/lib/dashboard/context";
import { saveFormAction, suggestQuickForAction } from "../../../actions";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** The private feedback form of one business, edited by the super admin. */
export default async function TenantForm({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const profile = await loadProfile(admin.db, id);
  return (
    <FormBuilder
      action={saveFormAction}
      suggest={suggestQuickForAction.bind(null, id)}
      config={profile.formConfig}
      autoReply={profile.autoReply}
      businessType={profile.businessType}
      aiQuick={profile.aiQuick}
      business={profile.name}
      service={profile.services[0] ?? "your visit"}
      replyTemplateSet={profile.replyTemplateSet}
      resolvedTemplateSet={profile.resolvedTemplateSet}
      tenantId={id}
    />
  );
}
