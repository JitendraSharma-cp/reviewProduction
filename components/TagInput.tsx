"use client";

import { useState } from "react";
import { Icon } from "@/components/Icons";

/**
 * A list typed one item at a time (Enter or comma adds it), shown as chips. Each item is sent as its own form field, so
 * the server reads them with form.getAll(name).
 */
export function TagInput({ name, initial, suggestions = [], placeholder, max = 30, maxLength = 60 }: { name: string; initial: string[]; suggestions?: string[]; placeholder?: string; max?: number; maxLength?: number }) {
  const [tags, setTags] = useState(initial);
  const [draft, setDraft] = useState("");

  const add = (value: string) => {
    const text = value.replace(/\s+/g, " ").trim().slice(0, maxLength);
    setDraft("");
    if (!text) return;
    setTags((current) => (current.length >= max || current.some((t) => t.toLowerCase() === text.toLowerCase()) ? current : [...current, text]));
  };
  const offered = suggestions.filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase()));

  return (
    <div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-300 bg-white p-2 shadow-sm focus-within:border-brand-500 focus-within:ring-4 focus-within:ring-brand-500/15">
        {tags.map((tag) => (
          <span key={tag} className="inline-flex items-center gap-1 rounded-lg bg-brand-50 py-1 pl-2.5 pr-1 text-sm font-medium text-brand-800">
            {tag}
            <button type="button" onClick={() => setTags((current) => current.filter((t) => t !== tag))} aria-label={`Remove ${tag}`} className="rounded-md p-0.5 text-brand-500 hover:bg-brand-100 hover:text-brand-800">
              <Icon name="x" className="h-3.5 w-3.5" />
            </button>
            <input type="hidden" name={name} value={tag} />
          </span>
        ))}
        <input
          value={draft}
          onChange={(event) => (event.target.value.endsWith(",") ? add(event.target.value.slice(0, -1)) : setDraft(event.target.value))}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              add(draft);
            } else if (event.key === "Backspace" && !draft) setTags((current) => current.slice(0, -1));
          }}
          // A half-typed item is kept when the person goes straight to Save.
          onBlur={() => add(draft)}
          maxLength={maxLength}
          placeholder={tags.length >= max ? "That is the most you can add" : placeholder}
          disabled={tags.length >= max}
          aria-label={placeholder}
          className="min-w-[14rem] flex-1 bg-transparent px-1.5 py-1 text-sm focus:outline-none"
        />
      </div>
      {offered.length ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          <span>Add:</span>
          {offered.map((s) => (
            <button key={s} type="button" onClick={() => add(s)} className="rounded-full border border-dashed border-slate-300 px-2.5 py-1 font-medium text-slate-600 hover:border-brand-400 hover:text-brand-700">
              + {s}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
