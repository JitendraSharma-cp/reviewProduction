-- Tenant isolation. See plan/03-data-model.md.
--
-- Two database roles:
--   * the table owner (the one that runs migrations) bypasses row-level security on some hosts, so the
--     application never connects as it;
--   * app_user, created here without LOGIN, is what the application connects as. It owns nothing and
--     has no BYPASSRLS. `npm run db:setup-app-role` gives it a password and the login right.
--
-- Every table below gets ENABLE and FORCE row-level security plus one policy that compares tenant_id with
-- the tenant set for the current transaction (see withTenant() in lib/db/tenant.ts). With no tenant set,
-- app_tenant_id() is NULL and no row matches.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;--> statement-breakpoint

REVOKE CREATE ON SCHEMA public FROM PUBLIC;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO app_user;--> statement-breakpoint

CREATE FUNCTION app_tenant_id() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;--> statement-breakpoint

-- Ordinary tenant tables: read and write their own tenant's rows.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'tenant_settings', 'tenant_whatsapp', 'tenant_sources', 'inbox_events', 'customers', 'review_requests',
    'jobs', 'message_sends', 'link_events', 'escalations', 'suppressions'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_user', t);
  END LOOP;
END
$$;--> statement-breakpoint

-- Append-only logs: the application can add and read rows, never change or delete them.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['audit_log', 'secret_access_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO app_user', t);
  END LOOP;
END
$$;--> statement-breakpoint

-- The tenants table itself: a tenant can read and edit its own row. Creating and deleting tenants is a
-- super admin action done through the owner role, never by the application role.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON tenants USING (id = app_tenant_id()) WITH CHECK (id = app_tenant_id());--> statement-breakpoint
GRANT SELECT, UPDATE ON tenants TO app_user;--> statement-breakpoint

-- Lookups that must happen before the tenant is known: a webhook arrives with only a public key, a customer
-- opens a link with only a token. These two functions run with the owner's rights, return only what that
-- first step needs, and are the only way in. They rely on the owner being able to read every row, which is
-- true of Neon's owner role (BYPASSRLS) and of the superuser in CI.
CREATE FUNCTION resolve_source(p_public_key text)
RETURNS TABLE (source_id uuid, tenant_id uuid, type source_type, secret_hash text, enabled boolean,
               field_mapping jsonb, trigger_rule jsonb, default_country text, tenant_status tenant_status)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT s.id, s.tenant_id, s.type, s.secret_hash, s.enabled, s.field_mapping, s.trigger_rule, s.default_country, t.status
  FROM tenant_sources s JOIN tenants t ON t.id = s.tenant_id
  WHERE s.public_key = p_public_key
$$;--> statement-breakpoint

CREATE FUNCTION resolve_link(p_link_token text)
RETURNS TABLE (request_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT r.id, r.tenant_id FROM review_requests r WHERE r.link_token = p_link_token
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION resolve_source(text) FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION resolve_link(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_source(text) TO app_user;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION resolve_link(text) TO app_user;
