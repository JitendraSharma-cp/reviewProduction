import { FormBuilder } from "@/components/FormBuilder";
import { requireTenantUser } from "@/lib/auth/session";
import { loadProfile } from "@/lib/dashboard/context";
import { saveOwnFormAction, suggestQuickAction } from "../../actions";

export default async function FormSettings() {
  const user = await requireTenantUser({ owner: true });
  const profile = await loadProfile(user.db, user.tenantId);
  return (
    <FormBuilder
      action={saveOwnFormAction}
      suggest={suggestQuickAction}
      config={profile.formConfig}
      autoReply={profile.autoReply}
      businessType={profile.businessType}
      aiQuick={profile.aiQuick}
      business={profile.name}
      service={profile.services[0] ?? "your visit"}
      replyTemplateSet={profile.replyTemplateSet}
      resolvedTemplateSet={profile.resolvedTemplateSet}
    />
  );
}
