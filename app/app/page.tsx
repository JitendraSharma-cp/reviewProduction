import Link from "next/link";
import { Badge, Card, Notice, PageTitle } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";
import { loadSetup } from "@/lib/dashboard/context";
import { ownerStats } from "@/lib/dashboard/queries";

export default async function Home() {
  const user = await requireTenantUser();
  const [stats, setup] = await Promise.all([ownerStats(user.db, user.tenantId), loadSetup(user.db, user.tenantId)]);
  const todo = [
    !setup.placeIdSet && { text: "Add your Google Place ID so the review button opens your review page.", href: "/app/settings" },
    !setup.ownerPhoneSet && { text: "Add the WhatsApp number that should get private feedback alerts.", href: "/app/settings" },
    !setup.senderReady && { text: "WhatsApp is not set up for your account yet. Your CreatPix contact does this.", href: null },
    !setup.sendingOn && { text: "Sending is off, so new customers are saved and held. Turn it on in Settings when you are ready.", href: "/app/settings" },
  ].filter(Boolean) as Array<{ text: string; href: string | null }>;

  const cards: Array<[string, number, string?]> = [
    ["Customers (30 days)", stats.last30],
    ["Messages sent", stats.sent],
    ["Review link opened", stats.opened],
    ["Private feedback", stats.escalated, stats.escalated ? "red" : undefined],
    ["Waiting (held)", stats.held, stats.held ? "amber" : undefined],
    ["Could not send", stats.failed, stats.failed ? "red" : undefined],
  ];
  return (
    <>
      <PageTitle>Home</PageTitle>
      {todo.length ? (
        <Card title="To finish setting up">
          <ul className="space-y-2 text-sm">
            {todo.map((item) => (
              <li key={item.text}>
                {item.href ? (
                  <Link href={item.href} className="underline">
                    {item.text}
                  </Link>
                ) : (
                  item.text
                )}
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        <Notice tone="green">You are all set. Review requests go out {setup.delayMinutes} minutes after a customer is added.</Notice>
      )}
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        {cards.map(([label, value, tone]) => (
          <div key={label} className="rounded-xl border border-gray-200 bg-white p-4">
            <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
            <p className="mt-1 text-2xl font-semibold">
              {value} {tone && value ? <Badge tone={tone as "red"}>look</Badge> : null}
            </p>
          </div>
        ))}
      </div>
      <p className="text-sm text-gray-600">
        &quot;Review link opened&quot; means the customer tapped the button. Google does not tell us whether they then wrote a review.
      </p>
    </>
  );
}
