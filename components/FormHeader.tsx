import { accentOf } from "@/lib/form";

/** The business's name and monogram at the top of the pages a customer sees. No server-only imports: the preview uses it. */
export function FormHeader({ business, accentId }: { business: string; accentId?: string }) {
  const accent = accentOf(accentId);
  return (
    <div className="mb-5 text-center">
      <span aria-hidden="true" className={`mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br text-xl font-bold text-white shadow-lg ${accent.mark}`}>
        {(business.trim()[0] ?? "★").toUpperCase()}
      </span>
      <h1 className="mt-3 text-xl font-semibold tracking-tight text-slate-900">{business}</h1>
    </div>
  );
}
