import writeXlsxFile from "write-excel-file/node";
import { describe, expect, it } from "vitest";
import { buildItems, ImportError, importRows, MAX_IMPORT_BYTES, MAX_IMPORT_ROWS, parseSpreadsheet, previewItems, suggestMapping } from "@/lib/intake/importer";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("reading files", () => {
  it("reads a CSV, including a BOM, quoted commas and blank lines", async () => {
    const sheet = await parseSpreadsheet(bytes('\uFEFFName,Phone,Service\n"Shah, Asha",9876543210,"Hair, colour"\n\nRavi,9123456780,Cut\n'), "customers.csv");
    expect(sheet.headers).toEqual(["Name", "Phone", "Service"]);
    expect(sheet.rows).toEqual([
      ["Shah, Asha", "9876543210", "Hair, colour"],
      ["Ravi", "9123456780", "Cut"],
    ]);
  });

  it("reads an Excel workbook, with a phone number stored as a number", async () => {
    const file = await writeXlsxFile([[{ value: "Name" }, { value: "Mobile" }], [{ value: "Asha" }, { value: 9876543210 }], [{ value: "Tom" }, { value: "+44 7700 900123" }]]).toBuffer();
    const sheet = await parseSpreadsheet(new Uint8Array(file), "list.XLSX");
    expect(sheet.rows).toEqual([
      ["Asha", "9876543210"],
      ["Tom", "+44 7700 900123"],
    ]);
  });

  it("pads short rows so every row has a cell for every header", async () => {
    const sheet = await parseSpreadsheet(bytes("Name,Phone,Service\nAsha,9876543210\n"), "a.csv");
    expect(sheet.rows[0]).toEqual(["Asha", "9876543210", ""]);
  });

  it("refuses files it cannot or should not read, with a message a person can act on", async () => {
    await expect(parseSpreadsheet(new Uint8Array(), "a.csv")).rejects.toThrow(/empty/);
    await expect(parseSpreadsheet(bytes("x"), "a.pdf")).rejects.toThrow(/\.xlsx or \.csv/);
    await expect(parseSpreadsheet(bytes("x"), "a.xls")).rejects.toThrow(/\.xls files are not supported/);
    await expect(parseSpreadsheet(bytes("Name,Phone\n"), "a.csv")).rejects.toThrow(/at least one customer/);
    await expect(parseSpreadsheet(bytes("not a workbook"), "a.xlsx")).rejects.toThrow(ImportError);
    await expect(parseSpreadsheet(new Uint8Array(MAX_IMPORT_BYTES + 1), "a.csv")).rejects.toThrow(/5 MB/);
  });

  it("refuses a file with too many rows", async () => {
    const lines = ["Name,Phone", ...Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => `P${i},98765${String(i).padStart(5, "0")}`)];
    await expect(parseSpreadsheet(bytes(lines.join("\n")), "big.csv")).rejects.toThrow(/more than 5000 rows/);
  });
});

describe("suggesting columns", () => {
  it("finds the usual headers", () => {
    expect(suggestMapping(["Invoice No", "Customer Name", "WhatsApp Number", "Service", "Date"])).toEqual({ id: 0, name: 1, phone: 2, service: 3, date: 4 });
  });

  it("prefers a WhatsApp column over a plain phone column", () => {
    const mapping = suggestMapping(["Name", "Phone", "WhatsApp"]);
    expect(mapping.phone).toBe(2);
  });

  it("does not take a bill or invoice number for the phone number", () => {
    expect(suggestMapping(["Bill No", "Party Name", "Mobile No", "Amount"])).toMatchObject({ phone: 2, name: 1, id: 0 });
    expect(suggestMapping(["Invoice Number", "Name"]).phone).toBeUndefined();
  });

  it("reads a payment status column", () => {
    expect(suggestMapping(["Name", "Mobile", "Bill Status"])).toMatchObject({ status: 2 });
    expect(suggestMapping(["Name", "Mobile", "Paid?"])).toMatchObject({ status: 2 });
  });

  it("leaves a field unmapped rather than guessing wildly", () => {
    expect(suggestMapping(["Foo", "Bar"])).toEqual({});
  });
});

describe("turning rows into customers", () => {
  const sheet = {
    headers: ["Name", "Phone", "Service"],
    rows: [
      ["Asha", "91 98765 43210", "Hair"],
      ["", "9123456780", "Cut"],
      ["Ravi", "", "Cut"],
      ["Neha", "123", "Spa"],
      ["Tom", "+44 7700 900123", "Cut"],
    ],
  };
  const items = buildItems(sheet, { name: 0, phone: 1, service: 2 });

  it("normalises numbers, each with its own country code", () => {
    expect(items[0].phone).toBe("919876543210");
    expect(items[4].phone).toBe("447700900123");
  });

  it("marks each unusable row with a reason and its line in the file; a row with only a number is fine", () => {
    expect(items.map((i) => i.problem)).toEqual([null, null, "No WhatsApp number", "The number could not be read", null]);
    expect(items.map((i) => i.line)).toEqual([2, 3, 4, 5, 6]);
  });

  it("previews counts, samples and repeated rows", () => {
    const repeated = buildItems({ ...sheet, rows: [...sheet.rows, ["Asha again", "919876543210", "Hair"]] }, { name: 0, phone: 1, service: 2 });
    const preview = previewItems(repeated);
    expect(preview).toMatchObject({ total: 6, problems: 2, repeated: 1, ready: 3, notPaid: 0 });
    expect(preview.firstProblems[0]).toEqual({ line: 4, problem: "No WhatsApp number" });
  });

  it("treats everyone as paid unless a status column says otherwise", () => {
    const rows = [["9876543210", "Paid"], ["9876543211", "unpaid"], ["9876543212", ""], ["9876543213", "Done"], ["9876543214", "pending"], ["9876543215", "Yes"]];
    const read = buildItems({ headers: ["Phone", "Status"], rows }, { phone: 0, status: 1 });
    expect(read.map((i) => i.paid)).toEqual([true, false, false, true, false, true]);
    expect(previewItems(read).notPaid).toBe(3);
    expect(buildItems({ headers: ["Phone"], rows: [["9876543210"]] }, { phone: 0 })[0].paid).toBe(true);
  });

  it("cleans a cell with control characters or a huge value", () => {
    const [item] = buildItems({ headers: ["n", "p"], rows: [["Asha\u0000\u0007" + "x".repeat(500), "9876543210"]] }, { name: 0, phone: 1 });
    expect(item.name).not.toMatch(/[\u0000-\u001f]/);
    expect(item.name.length).toBeLessThanOrEqual(80);
  });
});

describe("batch size", () => {
  it("takes at most 200 rows in one call", async () => {
    const rows = Array.from({ length: 201 }, (_, i) => ({ line: i + 2, name: "A", phone: "919876543210", service: "", id: String(i), date: "", paid: true, problem: null }));
    await expect(importRows({} as never, {} as never, rows)).rejects.toThrow(/at most 200/);
  });
});
