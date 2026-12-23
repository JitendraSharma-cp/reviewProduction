import { reportError } from "@/lib/observability/report";

// Next.js calls this for every error thrown while rendering a page or running a route or server action.
export function onRequestError(error: unknown, request: { path: string; method: string }, context: { routeType: string }) {
  const message = error instanceof Error ? error.message : String(error);
  // The path and method only (never the query string, headers or body).
  reportError(`${context.routeType} error: ${message}`, { type: `${request.method} ${request.path.split("?")[0]}` }, error);
}
