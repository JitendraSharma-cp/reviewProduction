import { describe, expect, it } from "vitest";
import { hashSecret, newSourceCredentials, secretMatches } from "@/lib/intake/credentials";
import { cleanText, extractFields, getPath, labelsAt } from "@/lib/intake/fields";
import { maskPhone, normalizePhone } from "@/lib/intake/phone";
import { parseTriggerRule, triggerMatches } from "@/lib/intake/trigger";

describe("normalizePhone", () => {
  it.each([
    ["+1 415 555 0123", "IN", "14155550123"],
    ["0044 7700 900123", "IN", "447700900123"],
    ["+971 50 123 4567", "IN", "971501234567"],
    ["919876543210", "IN", "919876543210"],
    ["98765 43210", "IN", "919876543210"],
    ["09876543210", "IN", "919876543210"],
    ["9876543210", "US", "19876543210"],
    ["07700 900123", "GB", "447700900123"],
    ["0501234567", "AE", "971501234567"],
    [9876543210, "IN", "919876543210"],
  ])("reads %s (country %s) as %s", (input, country, expected) => {
    expect(normalizePhone(input, country)).toBe(expected);
  });

  it("assumes India when no country is given", () => {
    expect(normalizePhone("98765 43210")).toBe("919876543210");
  });

  it.each([["12"], [""], ["not a number"], ["91987654321"], ["+0 1234567890"], [null], [undefined], ["1".repeat(16)]])("rejects %j", (input) => {
    expect(normalizePhone(input as string)).toBe("");
  });

  it("masks the middle for screens and logs", () => {
    expect(maskPhone("919876543210")).toBe("9198••••3210");
    expect(maskPhone("1234")).toBe("••••");
  });
});

describe("extractFields", () => {
  const body = (o: unknown) => JSON.stringify(o);
  const extract = (o: unknown, mapping = {}, country = "IN") => extractFields(o, mapping, country, body(o));

  it("reads the usual names with no mapping", () => {
    const f = extract({ event: "invoice.paid", event_id: "INV-1", client_name: "Ananya Desai", whatsapp_number: "919876543210", project_name: "Shop", timestamp: "2026-12-21T10:42:00Z" });
    expect(f).toMatchObject({ externalId: "INV-1", name: "Ananya Desai", phone: "919876543210", phoneGiven: true, service: "Shop", eventLabels: ["invoice.paid"] });
  });

  it("looks inside a wrapper and accepts camelCase and nested names", () => {
    const f = extract({ data: { invoiceId: 77, status: "Paid", client: { name: "Rohan", phone: "919876543210" }, projectName: "Site" } });
    expect(f).toMatchObject({ externalId: "77", name: "Rohan", phone: "919876543210", service: "Site", eventLabels: ["Paid"] });
  });

  it("uses a source's mapping over the guessed names", () => {
    const f = extract({ id: "wrong", ref: "R-9", guest: { who: "Meera", mobile: "919876543210" } }, { externalId: "ref", name: "guest.who", phone: "guest.mobile" });
    expect(f).toMatchObject({ externalId: "R-9", name: "Meera", phone: "919876543210" });
  });

  it("reads array positions in a mapped path", () => {
    expect(getPath({ items: [{ name: "a" }, { name: "b" }] }, "items.1.name")).toBe("b");
    expect(getPath({ a: 1 }, "a.b.c")).toBeUndefined();
    expect(getPath({ a: {} }, "a.__proto__")).toBeUndefined();
  });

  it("falls back to a hash of the body when the sender gives no id, so identical bodies match", () => {
    const o = { client_name: "A", phone: "919876543210" };
    expect(extract(o).externalId).toMatch(/^hash:[0-9a-f]{32}$/);
    expect(extract(o).externalId).toBe(extract({ ...o }).externalId);
    expect(extract({ ...o, client_name: "B" }).externalId).not.toBe(extract(o).externalId);
  });

  it("marks a number that was given but cannot be read", () => {
    expect(extract({ phone: "12" })).toMatchObject({ phone: "", phoneGiven: true });
    expect(extract({})).toMatchObject({ phone: "", phoneGiven: false });
  });

  it("cleans text: control characters, runs of spaces, length", () => {
    expect(cleanText("  Ana\u0000\n  Desai\t ", 80)).toBe("Ana Desai");
    expect(cleanText("x".repeat(200), 80)).toHaveLength(80);
  });

  it("reads a labelled field for a trigger rule", () => {
    expect(labelsAt({ data: { state: "PAID" } }, "state")).toEqual(["PAID"]);
  });

  it("copes with a body that is not an object", () => {
    expect(extract("just a string")).toMatchObject({ name: "", phone: "" });
    expect(extract(null)).toMatchObject({ name: "", phone: "" });
    expect(extract([1, 2])).toMatchObject({ name: "", phone: "" });
  });
});

describe("trigger rules", () => {
  it("by default counts paid, delivered and completed, and everything when there is no label", () => {
    const rule = parseTriggerRule({});
    expect(triggerMatches(rule, ["invoice.paid"])).toBe(true);
    expect(triggerMatches(rule, ["Project Delivered"])).toBe(true);
    expect(triggerMatches(rule, ["invoice.created"])).toBe(false);
    expect(triggerMatches(rule, [])).toBe(true);
  });

  it("accepts everything when told to", () => {
    expect(triggerMatches(parseTriggerRule({ acceptAll: true }), ["anything"])).toBe(true);
  });

  it("matches an explicit list of labels in any case", () => {
    const rule = parseTriggerRule({ anyOf: ["Invoice.Paid"] });
    expect(triggerMatches(rule, ["invoice.PAID"])).toBe(true);
    expect(triggerMatches(rule, ["invoice.created"])).toBe(false);
    expect(triggerMatches(rule, [])).toBe(false);
  });

  it("needs the named field to be present when a path is given", () => {
    const rule = parseTriggerRule({ path: "state" });
    expect(triggerMatches(rule, [])).toBe(false);
    expect(triggerMatches(rule, ["PAID"])).toBe(true);
  });

  it("ignores junk in the stored rule", () => {
    expect(parseTriggerRule("nope")).toEqual({});
    expect(parseTriggerRule({ anyOf: [1, "paid"], acceptAll: "yes" })).toEqual({ anyOf: ["paid"] });
  });
});

describe("source credentials", () => {
  const request = (headers: Record<string, string>) => new Request("http://localhost/api/w/key", { method: "POST", headers });

  it("makes a long random key, a secret, and a hash of the secret", () => {
    const a = newSourceCredentials();
    const b = newSourceCredentials();
    expect(a.publicKey.length).toBeGreaterThanOrEqual(22);
    expect(a.secret).toMatch(/^whs_/);
    expect(a.secretHash).toBe(hashSecret(a.secret));
    expect(a.secretHash).not.toContain(a.secret);
    expect(a.publicKey).not.toBe(b.publicKey);
  });

  it("accepts the secret in the header or as a bearer token", () => {
    const { secret, secretHash } = newSourceCredentials();
    expect(secretMatches(request({ "x-webhook-secret": secret }), secretHash)).toBe(true);
    expect(secretMatches(request({ authorization: `Bearer ${secret}` }), secretHash)).toBe(true);
  });

  it("refuses a wrong, empty or missing secret, and anything when no secret is stored", () => {
    const { secret, secretHash } = newSourceCredentials();
    expect(secretMatches(request({ "x-webhook-secret": "wrong" }), secretHash)).toBe(false);
    expect(secretMatches(request({ "x-webhook-secret": "" }), secretHash)).toBe(false);
    expect(secretMatches(request({}), secretHash)).toBe(false);
    expect(secretMatches(request({ "x-webhook-secret": secret }), null)).toBe(false);
    expect(secretMatches(request({ "x-webhook-secret": secret }), "")).toBe(false);
  });

  it("never takes the secret from the URL", () => {
    const { secret, secretHash } = newSourceCredentials();
    expect(secretMatches(new Request(`http://localhost/api/w/key?secret=${secret}`, { method: "POST" }), secretHash)).toBe(false);
  });
});
