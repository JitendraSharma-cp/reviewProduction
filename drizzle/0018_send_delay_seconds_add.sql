ALTER TABLE "tenant_settings" ADD COLUMN "send_delay_seconds" integer DEFAULT 10 NOT NULL;
--> statement-breakpoint
-- Keep each business's existing wait: minutes become seconds. New businesses start at 10 seconds.
UPDATE "tenant_settings" SET "send_delay_seconds" = GREATEST("send_delay_minutes" * 60, 10);
