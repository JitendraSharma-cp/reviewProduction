ALTER TYPE "public"."inbox_status" ADD VALUE 'ignored';--> statement-breakpoint
CREATE UNIQUE INDEX "review_requests_event_key" ON "review_requests" USING btree ("tenant_id","inbox_event_id");