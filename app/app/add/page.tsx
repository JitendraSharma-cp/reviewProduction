import { ActionForm } from "@/components/ActionForm";
import { Card, inputClass, Locked, PageTitle } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { featureAccess } from "@/lib/dashboard/context";
import { quickAddAction } from "../actions";

export default async function Add() {
  const user = await requireTenantUser();
  if (!(await featureAccess(user.db, user.tenantId)).quick_add) {
    return (
      <>
        <PageTitle>Add a customer</PageTitle>
        <Locked what="Adding customers by hand" />
      </>
    );
  }
  return (
    <>
      <PageTitle>Add a customer</PageTitle>
      <Card>
        <ActionForm action={quickAddAction} submit="Add customer">
          <label className="block text-sm font-medium">
            Customer name
            <input name="name" required maxLength={80} className={inputClass} />
          </label>
          <label className="block text-sm font-medium">
            WhatsApp number (with country code if not India)
            <input name="phone" required inputMode="tel" placeholder="98765 43210 or +44 7700 900123" className={inputClass} />
          </label>
          <label className="block text-sm font-medium">
            Service (optional)
            <input name="service" maxLength={80} className={inputClass} />
          </label>
          <p className="text-xs text-gray-500">Only add customers who agreed to get WhatsApp messages from you. They can reply STOP at any time.</p>
        </ActionForm>
      </Card>
    </>
  );
}
