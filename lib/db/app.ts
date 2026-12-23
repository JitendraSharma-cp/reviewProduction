import { createPool } from "./client";
import { createAppDb, type Db } from "./tenant";
import { loadEnv } from "../env";

let cached: Db | undefined;

/** The application's database: connects as app_user, never as the table owner. Created on first use. */
export function getAppDb(): Db {
  if (!cached) {
    const { APP_DATABASE_URL } = loadEnv();
    if (!APP_DATABASE_URL) throw new Error("APP_DATABASE_URL is not set. Run `npm run db:setup-app-role`.");
    cached = createAppDb(createPool(APP_DATABASE_URL, { max: 5 }));
  }
  return cached;
}
