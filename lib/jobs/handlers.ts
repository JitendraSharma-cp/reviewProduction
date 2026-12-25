import { ESCALATION_JOB, REPLY_JOB, RESOLVED_JOB, SEND_JOB } from "./names";
import type { JobHandler } from "./tick";
import { ensureQuickMessages } from "@/lib/ai/quick";
import { escalationJob } from "@/lib/escalation";
import { customerReplyJob, resolvedFollowupJob } from "@/lib/feedback";
import { log } from "@/lib/log";
import { createMetaClient } from "@/lib/whatsapp/client";
import { sendRequestJob } from "@/lib/whatsapp/sender";

/** Which code runs which job type. One place, so the tick endpoint and the opportunistic tick agree. */
export function defaultHandlers(): Record<string, JobHandler> {
  const client = createMetaClient();
  return {
    [SEND_JOB]: async (db, job) => {
      const outcome = await sendRequestJob(db, job, { client });
      // The private form's one-tap messages are prepared before the customer can open it. A failure here changes nothing.
      if (outcome.kind === "done") {
        await ensureQuickMessages(db, job.tenantId).catch((error) => log("warn", "quick messages not prepared", { tenantId: job.tenantId, error: error instanceof Error ? error.message : String(error) }));
      }
      return outcome;
    },
    [ESCALATION_JOB]: (db, job) => escalationJob(db, job, { client }),
    [REPLY_JOB]: (db, job) => customerReplyJob(db, job, { client }),
    [RESOLVED_JOB]: (db, job) => resolvedFollowupJob(db, job, { client }),
  };
}
