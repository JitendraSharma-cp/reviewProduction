ALTER TYPE "public"."request_status" ADD VALUE 'pending';--> statement-breakpoint
ALTER TYPE "public"."request_status" ADD VALUE 'ready';--> statement-breakpoint
ALTER TYPE "public"."request_status" ADD VALUE 'resolved';--> statement-breakpoint
ALTER TABLE "escalations" ADD COLUMN "reply_text" text;--> statement-breakpoint
ALTER TABLE "escalations" ADD COLUMN "reply_note" text;--> statement-breakpoint
ALTER TABLE "escalations" ADD COLUMN "resolved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "escalations" ADD COLUMN "resolved_by" text;--> statement-breakpoint
ALTER TABLE "escalations" ADD COLUMN "followup_note" text;--> statement-breakpoint
ALTER TABLE "review_requests" ADD COLUMN "batch_id" text;--> statement-breakpoint
ALTER TABLE "review_requests" ADD COLUMN "batch_label" text;--> statement-breakpoint
ALTER TABLE "review_requests" ADD COLUMN "paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "business_type" text DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "services" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "form_config" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "ai_quick" jsonb;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "auto_reply" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_whatsapp" ADD COLUMN "reply_template" text;--> statement-breakpoint
ALTER TABLE "tenant_whatsapp" ADD COLUMN "resolved_template" text;--> statement-breakpoint
CREATE INDEX "review_requests_tenant_batch_idx" ON "review_requests" USING btree ("tenant_id","batch_id");