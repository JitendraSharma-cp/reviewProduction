import { Tabs } from "@/components/Tabs";
import { PageTitle } from "@/components/ui";
import { requireTenantUser } from "@/lib/auth/session";

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  await requireTenantUser({ owner: true });
  return (
    <>
      <PageTitle description="Your business, your review link, the private form and the AI.">Settings</PageTitle>
      <Tabs
        label="Settings"
        items={[
          { href: "/app/settings", label: "General", exact: true },
          { href: "/app/settings/form", label: "Private form" },
          { href: "/app/settings/ai", label: "AI" },
        ]}
      />
      {children}
    </>
  );
}
