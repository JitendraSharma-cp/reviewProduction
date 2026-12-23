// For uptime checks and deploy verification. Deliberately touches nothing else.
export function GET() {
  return Response.json({ ok: true });
}
