/** How a request's state is named on every screen, and its colour. One place, so lists, filters and detail pages agree. */
export type StatusTone = "green" | "red" | "amber" | "blue" | "gray";

export const REQUEST_STATUS: Record<string, { label: string; tone: StatusTone; help: string }> = {
  pending: { label: "Waiting for payment", tone: "amber", help: "Added, not paid yet. Mark paid to send." },
  ready: { label: "Ready to send", tone: "blue", help: "Imported. Waiting for Start sending." },
  scheduled: { label: "Scheduled", tone: "blue", help: "The message goes out at the set time." },
  held: { label: "On hold", tone: "amber", help: "Saved, held until sending is on." },
  sent: { label: "Sent", tone: "blue", help: "The message is on WhatsApp. Not opened yet." },
  link_opened: { label: "Opened Google", tone: "green", help: "The customer opened your Google review page." },
  escalated: { label: "Needs attention", tone: "red", help: "The customer wrote to you privately." },
  resolved: { label: "Resolved", tone: "green", help: "Their problem was marked resolved." },
  failed: { label: "Failed", tone: "red", help: "WhatsApp could not send it." },
  cancelled: { label: "Cancelled", tone: "gray", help: "Will not be sent." },
};

export const requestStatus = (status: string) => REQUEST_STATUS[status] ?? { label: status.replace("_", " "), tone: "gray" as const, help: "" };
