import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { outOfOrder, type JournalEntry } from "@/lib/db/journal";

const { entries } = JSON.parse(readFileSync("drizzle/meta/_journal.json", "utf8")) as { entries: JournalEntry[] };

describe("the migration journal", () => {
  it("has strictly increasing times, so no database that is up to date skips a new migration", () => {
    expect(outOfOrder(entries)).toEqual([]);
  });

  it("lists every SQL file", () => {
    const files = readdirSync("drizzle")
      .filter((name) => name.endsWith(".sql"))
      .map((name) => name.slice(0, -4));
    expect(entries.map((entry) => entry.tag).sort()).toEqual(files.sort());
  });

  it("names the entries that are out of order", () => {
    expect(outOfOrder([{ tag: "a", when: 10 }, { tag: "b", when: 30 }, { tag: "c", when: 20 }, { tag: "d", when: 40 }])).toEqual(["c"]);
  });
});
