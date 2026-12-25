import type { ReactNode } from "react";
import { FormHeader } from "@/components/FormHeader";
import { accentOf } from "@/lib/form";

/** The frame of the pages a customer sees on their phone. */
export function PublicShell({ business, accentId, children }: { business: string; accentId?: string; children: ReactNode }) {
  return (
    <div className={`min-h-screen bg-gradient-to-b via-slate-50 to-slate-50 ${accentOf(accentId).wash}`}>
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-8 sm:px-6">
        <FormHeader business={business} accentId={accentId} />
        {children}
      </main>
    </div>
  );
}
