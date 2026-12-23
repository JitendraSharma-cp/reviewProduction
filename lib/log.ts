// One JSON line per event, so logs can be searched by tenant and request. Never pass payloads or secrets in.
export function log(level: "info" | "warn" | "error", message: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ level, message, at: new Date().toISOString(), ...fields });
  (level === "error" ? console.error : console.log)(line);
}
