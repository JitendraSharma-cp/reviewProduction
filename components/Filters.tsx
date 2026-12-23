import Link from "next/link";
import { ghostClass } from "@/components/ui";

/** A row of status links that keep the other filters. Plain links, no script. */
export function StatusFilter({ base, params, name = "status", options }: { base: string; params: Record<string, string | undefined>; name?: string; options: string[] }) {
  const href = (value?: string) => {
    const query = new URLSearchParams();
    for (const [key, v] of Object.entries(params)) if (v && key !== name && key !== "page") query.set(key, v);
    if (value) query.set(name, value);
    const text = query.toString();
    return text ? `${base}?${text}` : base;
  };
  return (
    <div className="mb-3 flex flex-wrap gap-2 text-sm">
      <Link href={href()} className={`${ghostClass} ${!params[name] ? "bg-gray-100" : ""}`}>
        All
      </Link>
      {options.map((option) => (
        <Link key={option} href={href(option)} className={`${ghostClass} ${params[name] === option ? "bg-gray-100" : ""}`}>
          {option.replace("_", " ")}
        </Link>
      ))}
    </div>
  );
}
