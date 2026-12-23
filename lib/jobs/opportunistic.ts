import type { Db } from "@/lib/db/tenant";
import { log } from "@/lib/log";
import { hit } from "@/lib/ratelimit";
import { defaultHandlers } from "./handlers";
import { runTick } from "./tick";

/**
 * A third, free trigger for the tick: run a short one after a webhook, at most once every 30 seconds. If cron-job.org
 * misses a minute, activity on the site keeps sends moving. It never throws, because it runs after the response.
 */
export async function tickIfIdle(db: Db): Promise<void> {
  try {
    if (!(await hit(db, "tick:opportunistic", 1, 30)).allowed) return;
    await runTick(db, { handlers: defaultHandlers(), batch: 3, budgetMs: 8000 });
  } catch (error) {
    log("warn", "opportunistic tick failed", { error: error instanceof Error ? error.message : String(error) });
  }
}
