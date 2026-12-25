-- A business can now use any AI service, so its key and models live in the ai_* columns. A key saved under the old Gemini-only
-- field name cannot be read with the new one, so a business that had its own key enters it again (none are known to exist).
ALTER TABLE "tenant_settings" DROP COLUMN "gemini_key_enc";--> statement-breakpoint
ALTER TABLE "tenant_settings" DROP COLUMN "gemini_key_version";--> statement-breakpoint
ALTER TABLE "tenant_settings" DROP COLUMN "gemini_model";--> statement-breakpoint
ALTER TABLE "tenant_settings" DROP COLUMN "gemini_fallback_model";