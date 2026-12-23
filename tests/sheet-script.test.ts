import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";

// The Google Apps Script in connectors/google-sheet/Code.gs runs inside Google, so here it runs inside a Node VM
// with small fakes for SpreadsheetApp, UrlFetchApp and the rest.

const source = readFileSync("connectors/google-sheet/Code.gs", "utf8");

type Cell = string | number;
interface Sent {
  url: string;
  options: { headers: Record<string, string>; payload: string; method: string };
}

function fake(headers: string[], rows: Cell[][], props: Record<string, string>, reply: { code: number } | "throw") {
  const grid: Cell[][] = [headers, ...rows];
  const sent: Sent[] = [];
  const alerts: string[] = [];
  const triggers: string[] = [];
  let uuid = 0;
  let locked = true;

  const range = (row: number, column: number, numRows = 1, numColumns = 1) => ({
    getRow: () => row,
    getColumn: () => column,
    getNumRows: () => numRows,
    getNumColumns: () => numColumns,
    getSheet: () => sheet,
    getValue: () => grid[row - 1]?.[column - 1] ?? "",
    getValues: () => [grid[row - 1].slice(column - 1, column - 1 + numColumns)],
    setValue: (value: Cell) => {
      grid[row - 1] = grid[row - 1] ?? [];
      grid[row - 1][column - 1] = value;
    },
  });
  const sheet: Record<string, unknown> = {
    getLastColumn: () => Math.max(...grid.map((r) => r.length)),
    getRange: range,
    getActiveRange: () => range(2, 1, grid.length - 1, 1),
  };
  const context = {
    console,
    SpreadsheetApp: {
      getActiveSheet: () => sheet,
      getActive: () => ({}),
      getUi: () => ({ alert: (m: string) => alerts.push(m), createMenu: () => ({ addItem() { return this; }, addToUi() {} }) }),
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props[k] ?? null }) },
    LockService: { getScriptLock: () => ({ tryLock: () => locked, releaseLock: () => undefined }) },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((t) => ({ getHandlerFunction: () => t })),
      newTrigger: (handler: string) => ({ forSpreadsheet: () => ({ onEdit: () => ({ create: () => triggers.push(handler) }) }) }),
    },
    Utilities: { getUuid: () => `uuid-${++uuid}`, formatDate: () => "23 Dec 2026 14:05" },
    Session: { getScriptTimeZone: () => "Asia/Kolkata" },
    UrlFetchApp: {
      fetch: (url: string, options: Sent["options"]) => {
        sent.push({ url, options });
        if (reply === "throw") throw new Error("network");
        return { getResponseCode: () => reply.code };
      },
    },
  };
  runInNewContext(source, context);
  return { context: context as unknown as Record<string, (...a: unknown[]) => unknown>, grid, sent, alerts, triggers, sheet, range, setLocked: (v: boolean) => (locked = v) };
}

const HEADERS = ["Client Name", "WhatsApp Number", "Service", "Status", "Request ID", "Feedback Status"];
const PROPS = { WEBHOOK_URL: "https://app.example/api/w/KEY", WEBHOOK_SECRET: "s3cret" };
const row = (status: string, result = "", id = ""): Cell[] => ["Asha", "919876543210", "Hair", status, id, result];

describe("Google Sheet script", () => {
  let env: ReturnType<typeof fake>;
  beforeEach(() => {
    env = fake(HEADERS, [row("Paid")], PROPS, { code: 200 });
  });
  const edit = (column: number, rowNumber = 2) => env.context.handleEdit({ range: env.range(rowNumber, column) });

  it("sends the row with the secret in a header, not in the URL or body", () => {
    edit(4);
    expect(env.sent).toHaveLength(1);
    const { url, options } = env.sent[0];
    expect(url).toBe(PROPS.WEBHOOK_URL);
    expect(options.method).toBe("post");
    expect(options.headers["x-webhook-secret"]).toBe("s3cret");
    expect(options.payload).not.toContain("s3cret");
    expect(JSON.parse(options.payload)).toMatchObject({ event: "sheet.row", event_id: "uuid-1", client_name: "Asha", whatsapp_number: "919876543210", project_name: "Hair", status: "Paid" });
  });

  it("writes the request id and the result back to the sheet", () => {
    edit(4);
    expect(env.grid[1][4]).toBe("uuid-1");
    expect(env.grid[1][5]).toBe("Sent 23 Dec 2026 14:05");
  });

  it("reacts to each trigger word, ignoring case and spaces, and to nothing else", () => {
    for (const status of ["paid", " DONE ", "Delivered", "completed"]) {
      env = fake(HEADERS, [row(status)], PROPS, { code: 200 });
      edit(4);
      expect(env.sent, status).toHaveLength(1);
    }
    for (const status of ["Pending", "Unpaid", "In progress", ""]) {
      env = fake(HEADERS, [row(status)], PROPS, { code: 200 });
      edit(4);
      expect(env.sent, status).toHaveLength(0);
    }
  });

  it("ignores an edit to any other column, the header row, or a multi-cell paste", () => {
    edit(1);
    edit(4, 1);
    env.context.handleEdit({ range: env.range(2, 4, 2, 1) });
    expect(env.sent).toHaveLength(0);
  });

  it("never sends the same row twice: a row already marked Sent is skipped, and its id is kept", () => {
    edit(4);
    edit(4);
    expect(env.sent).toHaveLength(1);
    expect(env.grid[1][4]).toBe("uuid-1");
  });

  it("explains each failure in the sheet and allows a retry", () => {
    const cases: Array<[number, RegExp]> = [
      [401, /wrong secret/],
      [404, /wrong webhook URL/],
      [422, /name and WhatsApp number/],
      [429, /Retry later: too many/],
      [500, /Retry later: server answered 500/],
    ];
    for (const [code, message] of cases) {
      env = fake(HEADERS, [row("Paid")], PROPS, { code });
      edit(4);
      expect(env.grid[1][5], String(code)).toMatch(message);
    }
    env = fake(HEADERS, [row("Paid")], PROPS, "throw");
    edit(4);
    expect(env.grid[1][5]).toMatch(/could not reach/);
    // A failed row is not marked Sent, so setting it again tries again, with the same request id.
    env.sent.length = 0;
    edit(4);
    expect(env.sent).toHaveLength(1);
    expect(JSON.parse(env.sent[0].options.payload).event_id).toBe("uuid-1");
  });

  it("sends nothing and says so when the settings are missing", () => {
    env = fake(HEADERS, [row("Paid")], {}, { code: 200 });
    edit(4);
    expect(env.sent).toHaveLength(0);
    expect(env.grid[1][5]).toMatch(/Not set up/);
  });

  it("sends nothing when the name or phone column is missing", () => {
    env = fake(["Name Only", "Status", "Feedback Status"], [["Asha", "Paid", ""]], PROPS, { code: 200 });
    env.context.handleEdit({ range: env.range(2, 2) });
    expect(env.sent).toHaveLength(0);
    expect(env.grid[1][2]).toMatch(/Missing/);
  });

  it("finds headers by alternative names", () => {
    env = fake(["Customer", "Mobile", "Payment Status", "Review Status"], [], PROPS, { code: 200 });
    expect(env.context.findColumns(env.sheet)).toMatchObject({ phone: 2, status: 3, result: 4, name: 0 });
    env = fake(["customer name", "WhatsApp", "payment status", "review status"], [["A", "9", "Paid", ""]], PROPS, { code: 200 });
    expect(env.context.findColumns(env.sheet)).toMatchObject({ name: 1, phone: 2, status: 3, result: 4 });
  });

  it("does nothing when another run holds the lock", () => {
    env.setLocked(false);
    edit(4);
    expect(env.sent).toHaveLength(0);
  });

  it("menu send retries rows whatever their status", () => {
    env = fake(HEADERS, [row("Pending", "Failed: wrong secret"), row("Paid", "Sent 1 Jan")], PROPS, { code: 200 });
    env.context.sendSelectedRows();
    expect(env.sent).toHaveLength(2);
    expect(env.alerts.at(-1)).toBe("2 row(s) sent.");
  });

  it("setup installs the trigger once, and asks for missing settings first", () => {
    env = fake(HEADERS, [], {}, { code: 200 });
    env.context.setup();
    expect(env.triggers).toHaveLength(0);
    expect(env.alerts[0]).toMatch(/WEBHOOK_URL, WEBHOOK_SECRET/);

    env = fake(HEADERS, [], PROPS, { code: 200 });
    env.context.setup();
    env.context.setup();
    expect(env.triggers).toEqual(["handleEdit"]);
  });
});
