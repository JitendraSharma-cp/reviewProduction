ALTER TABLE "tenant_settings" ADD COLUMN "ai_provider" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "ai_key_enc" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "ai_key_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "ai_model" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "ai_fallback_model" text;