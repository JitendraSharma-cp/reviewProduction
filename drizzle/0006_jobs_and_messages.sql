-- Phase 5. Three narrow SECURITY DEFINER functions: the tick, the status webhook and the STOP handler each need to
-- find rows before they know which tenant they belong to. Like resolve_source(), they run as the table owner, never
-- hand the application role more rights, and rely on the owner being able to read every row (true of Neon's owner role,
-- which has BYPASSRLS, and of the superuser in CI).

-- Platform facts such as "when did the tick last run". Not business data.
GRANT SELECT, INSERT, UPDATE ON system_state TO app_user;--> statement-breakpoint

-- Takes up to p_limit jobs that are due, and leases each for p_lease_seconds. Two ticks that overlap cannot take the same
-- job (FOR UPDATE SKIP LOCKED). A job whose lease ran out, because the tick that held it crashed, is taken again. Jobs of
-- a paused tenant are left alone. attempts counts every claim, so a job that keeps crashing its worker still ends up dead.
CREATE FUNCTION claim_due_jobs(p_limit integer, p_lease_seconds integer)
RETURNS TABLE (id uuid, tenant_id uuid, key text, type text, payload jsonb, attempts integer)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH due AS (
    SELECT j.id FROM jobs j
    WHERE ((j.status = 'pending' AND j.run_at <= now()) OR (j.status = 'running' AND j.locked_until < now()))
      AND EXISTS (SELECT 1 FROM tenants t WHERE t.id = j.tenant_id AND t.status = 'active')
    ORDER BY j.run_at
    LIMIT greatest(p_limit, 0)
    FOR UPDATE OF j SKIP LOCKED
  )
  UPDATE jobs j
     SET status = 'running', locked_until = now() + make_interval(secs => p_lease_seconds), attempts = j.attempts + 1
    FROM due
   WHERE j.id = due.id
  RETURNING j.id, j.tenant_id, j.key, j.type, j.payload, j.attempts
$$;--> statement-breakpoint

-- WhatsApp's status webhook names a message only by the id Meta gave it.
CREATE FUNCTION resolve_message(p_provider_message_id text)
RETURNS TABLE (message_id uuid, tenant_id uuid, request_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT m.id, m.tenant_id, m.request_id FROM message_sends m WHERE m.provider_message_id = p_provider_message_id
$$;--> statement-breakpoint

-- A customer who writes STOP is writing to a number, not to one business, so every business that has that customer
-- must hear about it.
CREATE FUNCTION resolve_phone(p_phone text)
RETURNS TABLE (tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT c.tenant_id FROM customers c WHERE c.phone = p_phone
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION claim_due_jobs(integer, integer) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION resolve_message(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION resolve_phone(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION claim_due_jobs(integer, integer) TO app_user;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_message(text) TO app_user;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_phone(text) TO app_user;
