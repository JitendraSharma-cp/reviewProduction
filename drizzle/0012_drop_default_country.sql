-- Numbers now have to carry their own country code, so a source no longer has a default country.
-- resolve_source() returned that column, so it is rebuilt without it (a return type can't be altered in place).
DROP FUNCTION resolve_source(text);--> statement-breakpoint
ALTER TABLE "tenant_sources" DROP COLUMN "default_country";--> statement-breakpoint
CREATE FUNCTION resolve_source(p_public_key text)
RETURNS TABLE (source_id uuid, tenant_id uuid, type source_type, secret_hash text, enabled boolean,
               field_mapping jsonb, trigger_rule jsonb, tenant_status tenant_status)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT s.id, s.tenant_id, s.type, s.secret_hash, s.enabled, s.field_mapping, s.trigger_rule, t.status
  FROM tenant_sources s JOIN tenants t ON t.id = s.tenant_id
  WHERE s.public_key = p_public_key
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION resolve_source(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_source(text) TO app_user;
