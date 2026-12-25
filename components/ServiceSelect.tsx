"use client";

import { useEffect, useRef, useState } from "react";
import { inputClass } from "@/components/ui";

const CUSTOM = "__custom";

/** The business's services as a dropdown, with room to type another. The form gets `service` and, for another, `otherService`. */
export function ServiceSelect({ services }: { services: string[] }) {
  const [custom, setCustom] = useState(false);
  const select = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    // The form is cleared after a customer is added; the extra box goes with it.
    const form = select.current?.form;
    const reset = () => setCustom(false);
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, []);

  return (
    <div>
      <label className="block text-sm font-medium text-slate-800">
        Service taken
        <select ref={select} name="service" defaultValue="" onChange={(event) => setCustom(event.target.value === CUSTOM)} className={inputClass}>
          <option value="">Not specified</option>
          {services.map((service) => (
            <option key={service} value={service}>
              {service}
            </option>
          ))}
          <option value={CUSTOM}>Something else…</option>
        </select>
      </label>
      {custom ? <input name="otherService" maxLength={80} placeholder="What did they take?" aria-label="Other service" className={inputClass} /> : null}
    </div>
  );
}
