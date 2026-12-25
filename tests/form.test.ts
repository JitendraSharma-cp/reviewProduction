import { describe, expect, it } from "vitest";
import { parseQuickMessages } from "@/lib/ai/quick";
import { DEFAULT_APOLOGY, safeReply } from "@/lib/feedback";
import { cleanFormConfig, DEFAULT_FORM, DEFAULT_QUICK, quickMessagesFor, resolveForm } from "@/lib/form";
import { isPaidLabel, parseTriggerRule, triggerMatches } from "@/lib/intake/trigger";

describe("what counts as paid", () => {
  it.each(["paid", "invoice.paid", "Delivered", "completed", "Done", "payment_received", "settled"])("%s does", (label) => {
    expect(isPaidLabel(label)).toBe(true);
  });

  it.each(["unpaid", "not paid", "partially paid", "incomplete", "pending", "payment_failed", "cancelled", "refunded", "overdue", "created"])("%s does not", (label) => {
    expect(isPaidLabel(label)).toBe(false);
  });

  it("an event saying both is not treated as paid, and one with no label at all still counts", () => {
    const rule = parseTriggerRule({});
    expect(triggerMatches(rule, ["order.paid", "refunded"])).toBe(false);
    expect(triggerMatches(rule, [])).toBe(true);
  });
});

describe("the private form a business edits", () => {
  it("stores only what differs from the standard words", () => {
    expect(cleanFormConfig({ heading: DEFAULT_FORM.heading, intro: "  ", accent: "indigo", showGoogle: true, quickMessages: ["", " "] })).toEqual({});
    expect(cleanFormConfig({ heading: "Tell  us\n more", accent: "rose", showGoogle: false, quickMessages: ["One", "one", "Two", "Three", "Four"] })).toEqual({
      heading: "Tell us more",
      accent: "rose",
      showGoogle: false,
      quickMessages: ["One", "Two", "Three"],
    });
  });

  it("ignores a colour that is not on the list and cuts long text", () => {
    const config = cleanFormConfig({ accent: "url(javascript:1)", submitLabel: "x".repeat(200) });
    expect(config.accent).toBeUndefined();
    expect(config.submitLabel).toHaveLength(30);
  });

  it("uses the business's messages, else the AI's for this kind of business, else the standard ones", () => {
    const ai = { messages: ["A one", "A two", "A three"], at: new Date().toISOString(), forType: "salon" };
    expect(quickMessagesFor({ quickMessages: ["Mine"] }, "salon", ai)).toEqual({ messages: ["Mine"], source: "yours" });
    expect(quickMessagesFor({}, "salon", ai)).toEqual({ messages: ai.messages, source: "ai" });
    expect(quickMessagesFor({}, "clinic", ai)).toEqual({ messages: DEFAULT_QUICK.clinic, source: "default" });
  });

  it("fills the names in, and drops {name} cleanly when there is none", () => {
    const values = { name: "Asha", business: "Glow Salon", service: "Facial" };
    expect(resolveForm({ heading: "{name}, how was your {service}?" }, "salon", null, values).heading).toBe("Asha, how was your Facial?");
    const unnamed = resolveForm({}, "salon", null, { ...values, name: "" });
    expect(unnamed.thankTitle).toBe("Thank you");
    expect(unnamed.intro).toBe("Only the team at Glow Salon will read this.");
    expect(unnamed.showGoogle).toBe(true);
  });
});

describe("the AI's reply before it reaches a customer", () => {
  it("is sent as written when it is a plain apology, without its greeting", () => {
    expect(safeReply("Hi Asha, we are very sorry you had to wait so long for your appointment.")).toBe("We are very sorry you had to wait so long for your appointment.");
  });

  it.each([
    "We are sorry. We will refund you in full today without fail.",
    "Sorry about that, please take 20% off your next visit with us.",
    "So sorry! Your next coffee is free of charge, just ask at the counter.",
    "Sorry. Please write to us at help@example.com with the details.",
    "Sorry, see www.example.com for how we handle complaints.",
    "Sorry. Call 9876543210 and ask for the manager on duty.",
    "Sorry.",
    "",
  ])("is replaced by the standard apology: %s", (reply) => {
    expect(safeReply(reply)).toBe(DEFAULT_APOLOGY);
  });
});

describe("the AI's one-tap messages", () => {
  it("reads three different ones from the answer, even inside a code block", () => {
    expect(parseQuickMessages('```json\n{"messages": ["Too slow", "Too cold", "Too loud", "Too dear"]}\n```')).toEqual(["Too slow", "Too cold", "Too loud"]);
  });

  it.each(["no json here", '{"messages": ["Only one"]}', '{"messages": ["Same", "Same", "Same"]}', '{"messages": "Too slow"}', "{"])("refuses %s", (answer) => {
    expect(parseQuickMessages(answer)).toBeNull();
  });
});
