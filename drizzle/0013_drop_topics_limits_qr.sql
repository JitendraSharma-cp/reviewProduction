-- The QR / link form is gone. A form source that never received anything is removed; one that did is only switched off, so the
-- events it stored (and the requests that came from them) are kept. The enum label stays in the database, unused, because
-- PostgreSQL cannot drop a value from an enum.
DELETE FROM "tenant_sources" s WHERE s."type" = 'qr_form' AND NOT EXISTS (SELECT 1 FROM "inbox_events" e WHERE e."source_id" = s."id");--> statement-breakpoint
UPDATE "tenant_sources" SET "enabled" = false WHERE "type" = 'qr_form';--> statement-breakpoint
-- Private feedback is one free-text box now, with no topics. Repeat windows and the form cooldown are gone: every call asks again.
ALTER TABLE "escalations" DROP COLUMN "chips";--> statement-breakpoint
ALTER TABLE "tenant_settings" DROP COLUMN "qr_cooldown_hours";--> statement-breakpoint
ALTER TABLE "tenant_settings" DROP COLUMN "repeat_window_hours";--> statement-breakpoint
ALTER TABLE "tenant_settings" DROP COLUMN "feedback_topics";