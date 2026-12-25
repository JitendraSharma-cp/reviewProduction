/**
 * The wait before a review request goes out, as one control with three boxes: hours, minutes and seconds. The form action
 * adds them up (delaySecondsOf in lib/settings). The shortest allowed wait is 10 seconds, which the server enforces too.
 */
export function DelayInput({ seconds, label, hint }: { seconds: number; label: string; hint?: string }) {
  const boxes = [
    { name: "delayHours", title: "Hours", unit: "h", max: 168, value: Math.floor(seconds / 3600) },
    { name: "delayMinutes", title: "Minutes", unit: "min", max: 59, value: Math.floor((seconds % 3600) / 60) },
    { name: "delaySeconds", title: "Seconds", unit: "sec", max: 59, value: seconds % 60 },
  ];
  return (
    <fieldset>
      <legend className="text-sm font-medium text-slate-800">{label}</legend>
      <div className="mt-1.5 grid max-w-sm grid-cols-3 divide-x divide-slate-200 overflow-hidden rounded-xl border border-slate-300 bg-white shadow-sm focus-within:border-brand-500 focus-within:ring-4 focus-within:ring-brand-500/15">
        {boxes.map((box) => (
          <label key={box.name} className="relative">
            <span className="sr-only">{box.title}</span>
            <input
              name={box.name}
              type="number"
              inputMode="numeric"
              min={0}
              max={box.max}
              defaultValue={box.value}
              className="w-full min-w-0 bg-transparent py-2.5 pl-3 pr-11 text-right text-sm tabular-nums text-slate-900 [appearance:textfield] focus:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <span aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400">
              {box.unit}
            </span>
          </label>
        ))}
      </div>
      <p className="mt-1.5 text-xs leading-5 text-slate-500">{hint ?? "At least 10 seconds. A request goes out within a minute after the wait ends."}</p>
    </fieldset>
  );
}
