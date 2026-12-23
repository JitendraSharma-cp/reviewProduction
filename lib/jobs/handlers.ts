import { ESCALATION_JOB, SEND_JOB } from "./names";
import type { JobHandler } from "./tick";
import { createGeminiAnalyzer } from "@/lib/ai/gemini";
import { escalationJob } from "@/lib/escalation";
import { createMetaClient } from "@/lib/whatsapp/client";
import { sendRequestJob } from "@/lib/whatsapp/sender";

/** Which code runs which job type. One place, so the tick endpoint and the opportunistic tick agree. */
export function defaultHandlers(): Record<string, JobHandler> {
  const client = createMetaClient();
  const analyzer = createGeminiAnalyzer();
  return {
    [SEND_JOB]: (db, job) => sendRequestJob(db, job, { client }),
    [ESCALATION_JOB]: (db, job) => escalationJob(db, job, { analyzer, client }),
  };
}
