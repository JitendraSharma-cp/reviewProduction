import { SEND_JOB } from "./names";
import type { JobHandler } from "./tick";
import { createMetaClient } from "@/lib/whatsapp/client";
import { sendRequestJob } from "@/lib/whatsapp/sender";

/** Which code runs which job type. One place, so the tick endpoint and the opportunistic tick agree. */
export function defaultHandlers(): Record<string, JobHandler> {
  const client = createMetaClient();
  return { [SEND_JOB]: (db, job) => sendRequestJob(db, job, { client }) };
}
