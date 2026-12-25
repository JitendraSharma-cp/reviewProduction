import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { CustomerName } from "@/components/CustomerName";
import { Field, IconInput, PhoneField, RadioSegments } from "@/components/forms";
import { LocalTime } from "@/components/LocalTime";
import { QuickAction } from "@/components/QuickAction";
import { ServiceSelect } from "@/components/ServiceSelect";
import { Card, EmptyState, inputClass, Locked, PageTitle } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { featureAccess, loadProfile, loadSetup } from "@/lib/dashboard/context";
import { listRequests } from "@/lib/dashboard/queries";
import { isoTime } from "@/lib/dates";
import { markPaidAction, quickAddAction } from "../actions";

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
  const [setup, profile, waiting] = await Promise.all([
    loadSetup(user.db, user.tenantId),
    loadProfile(user.db, user.tenantId),
    listRequests(user.db, user.tenantId, { page: 1, status: "pending" }, { limit: 15 }),
  ]);
  return (
    <>
      <PageTitle description="Enter them now. Mark them paid when they pay, and the review message goes out.">Add a customer</PageTitle>
      <div className="grid grid-cols-1 items-start gap-x-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Card>
          <ActionForm action={quickAddAction} submit="Add customer" after="clear" className="space-y-5">
            <Field label="Customer name" hint={`Optional. Without it the message says "Hi ${setup.defaultCustomerName}".`}>
              <IconInput icon="user" name="name" maxLength={80} autoComplete="off" />
            </Field>
            <PhoneField country={setup.defaultCountry} required />
            {profile.services.length ? (
              <ServiceSelect services={profile.services} />
            ) : (
              <Field label="Service taken" hint={user.role === "owner" ? "Add your services in Settings to pick them from a list." : undefined}>
                <input name="service" maxLength={80} autoComplete="off" className={inputClass} />
              </Field>
            )}
            <RadioSegments
              name="payment"
              legend="Have they paid?"
              defaultValue="pending"
              options={[
                { id: "pending", label: "Not yet" },
                { id: "paid", label: "Yes, send now" },
              ]}
            />
            <p className="rounded-xl bg-slate-50 p-3 text-xs leading-5 text-slate-600">Only add customers who agreed to get WhatsApp messages from you. They can reply STOP at any time.</p>
          </ActionForm>
        </Card>

        <Card title="Waiting for payment" description="Mark them paid to send the review message.">
          {waiting.rows.length === 0 ? (
            <EmptyState icon="checkcircle" title="Nobody is waiting">
              Customers you add as not yet paid appear here.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-slate-100">
              {waiting.rows.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-3 first:pt-0">
                  <div className="min-w-0">
                    <CustomerName name={r.name} phone={r.phone} href={`/app/requests/${r.id}`} />
                    <p className="mt-1 pl-12 text-xs text-slate-400">
                      {r.service ? `${r.service} · ` : ""}
                      <LocalTime value={isoTime(r.createdAt) ?? ""} />
                    </p>
                  </div>
                  <QuickAction action={markPaidAction} fields={{ requestId: r.id }} label="Mark paid" icon="check" />
                </li>
              ))}
            </ul>
          )}
          {waiting.total > waiting.rows.length ? (
            <Link href="/app/requests?status=pending" className="mt-3 block text-sm font-medium text-brand-700 hover:underline">
              See all {waiting.total}
            </Link>
          ) : null}
        </Card>
      </div>
    </>
  );
}
