ALTER TABLE "tenant_settings" ADD COLUMN "default_customer_name" text DEFAULT 'there' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "default_service_label" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "repeat_window_hours" integer DEFAULT 24 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "feedback_topics" jsonb;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "ai_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "gemini_key_enc" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "gemini_key_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "gemini_model" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "gemini_fallback_model" text;