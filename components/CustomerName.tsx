import Link from "next/link";
import { Avatar } from "@/components/ui";

/** What to call a customer on screen. A customer whose name never arrived has an empty one. */
export const customerLabel = (name: string): string => name.trim() || "Unnamed customer";

/** A customer in a list: initials, name (a link to their page) and number. */
export function CustomerName({ name, phone, href }: { name: string; phone?: string; href?: string }) {
  return (
    <span className="flex min-w-0 items-center gap-3 text-left">
      <Avatar name={name} />
      <span className="min-w-0">
        {href ? (
          <Link href={href} className="block truncate font-medium text-slate-900 hover:text-brand-700 hover:underline">
            {customerLabel(name)}
          </Link>
        ) : (
          <span className="block truncate font-medium text-slate-900">{customerLabel(name)}</span>
        )}
        {phone ? <span className="block text-xs text-slate-500">+{phone}</span> : null}
      </span>
    </span>
  );
}
