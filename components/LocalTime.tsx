"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};
const dayOf = (date: Date, timeZone?: string) => date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone });
const clockOf = (date: Date, timeZone?: string) => date.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", second: "2-digit", hour12: true, timeZone });

/**
 * The exact date and time, to the second, in the viewer's time zone (India time until the page is running in the browser).
 * "split" puts the time under the date, for narrow columns; "date" shows the day only.
 */
export function LocalTime({ value, className, format = "full" }: { value: string; className?: string; format?: "full" | "split" | "date" }) {
  const inBrowser = useSyncExternalStore(subscribe, () => true, () => false);
  const zone = inBrowser ? undefined : "Asia/Kolkata";
  const date = new Date(value);
  return (
    <time dateTime={value} className={className}>
      {format === "split" ? (
        <>
          <span className="block whitespace-nowrap">{dayOf(date, zone)}</span>
          <span className="block whitespace-nowrap">{clockOf(date, zone)}</span>
        </>
      ) : format === "date" ? (
        dayOf(date, zone)
      ) : (
        `${dayOf(date, zone)}, ${clockOf(date, zone)}`
      )}
    </time>
  );
}
