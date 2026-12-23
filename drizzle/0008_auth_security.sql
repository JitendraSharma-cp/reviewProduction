-- Login, roles and the audited super admin path. See plan/05-dashboards.md.
--
-- 1. Better Auth's tables hold people, not business data: no tenant_id, no row-level security. The application role
--    may use them. Who may see which tenant is decided by memberships and checked in server code on every request.
-- 2. memberships and invites follow the tenant rule like every other table. Before the tenant is known they are read
--    through three narrow SECURITY DEFINER functions (memberships_for_user, peek_invite, redeem_invite) (the only way past the policy).
-- 3. admin_user is a second login role for the super admin dashboard. It has its own connection string, used only by
--    code that has first checked a super admin session. It is not BYPASSRLS: each table has an explicit policy for it,
--    so what it may touch is written down here. The tenant role never gets these rights.

DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'admin_user') THEN
    CREATE ROLE admin_user NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;--> statement-breakpoint

GRANT USAGE ON SCHEMA public TO admin_user;--> statement-breakpoint

-- 1. Better Auth tables.
GRANT SELECT, INSERT, UPDATE, DELETE ON users, sessions, accounts, verifications, two_factors, auth_rate_limits TO app_user;--> statement-breakpoint
GRANT SELECT ON users TO admin_user;--> statement-breakpoint

-- 2. memberships and invites.
ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON memberships USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON memberships TO app_user;--> statement-breakpoint

ALTER TABLE invites ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE invites FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON invites USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());--> statement-breakpoint
GRANT SELECT ON invites TO app_user;--> statement-breakpoint

CREATE FUNCTION memberships_for_user(p_user_id text)
RETURNS TABLE (tenant_id uuid, role member_role, active boolean, tenant_name text, tenant_status tenant_status)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT m.tenant_id, m.role, m.active, t.name, t.status
  FROM memberships m LEFT JOIN tenants t ON t.id = m.tenant_id
  WHERE m.user_id = p_user_id
$$;--> statement-breakpoint

CREATE FUNCTION peek_invite(p_token_hash text)
RETURNS TABLE (id uuid, kind text, tenant_id uuid, tenant_name text, email text, role member_role, user_id text, expires_at timestamptz, used_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT i.id, i.kind, i.tenant_id, t.name, i.email, i.role, i.user_id, i.expires_at, i.used_at
  FROM invites i LEFT JOIN tenants t ON t.id = i.tenant_id
  WHERE i.token_hash = p_token_hash
$$;--> statement-breakpoint

-- Uses up an invite, once, and only while it is unused and unexpired. Two people clicking at once: one gets the row.
-- An invite also creates the membership (a super admin has no tenant, which the tenant policy would refuse the
-- application role); a reset only checks that the invite belongs to that user. Everything happens in one statement,
-- so a failure (for example the user already has a membership) leaves the invite unused.
CREATE FUNCTION redeem_invite(p_token_hash text, p_user_id text)
RETURNS TABLE (kind text, tenant_id uuid, email text, role member_role, user_id text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE r invites%ROWTYPE;
BEGIN
  UPDATE invites i SET used_at = now()
  WHERE i.token_hash = p_token_hash AND i.used_at IS NULL AND i.expires_at > now()
    AND (i.kind = 'invite' OR i.user_id = p_user_id)
  RETURNING i.* INTO r;
  IF NOT FOUND THEN RETURN; END IF;
  IF r.kind = 'invite' THEN
    INSERT INTO memberships (user_id, tenant_id, role) VALUES (p_user_id, r.tenant_id, r.role);
  END IF;
  RETURN QUERY SELECT r.kind, r.tenant_id, r.email, r.role, p_user_id;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION memberships_for_user(text), peek_invite(text), redeem_invite(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION memberships_for_user(text), peek_invite(text), redeem_invite(text, text) TO app_user, admin_user;--> statement-breakpoint

-- 3. The super admin role: an explicit policy and grants per table.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'tenant_settings', 'tenant_whatsapp', 'tenant_sources', 'inbox_events', 'customers', 'review_requests',
    'jobs', 'message_sends', 'link_events', 'escalations', 'suppressions', 'memberships', 'invites'
  ] LOOP
    EXECUTE format('CREATE POLICY admin_all ON %I FOR ALL TO admin_user USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO admin_user', t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['audit_log', 'secret_access_log'] LOOP
    EXECUTE format('CREATE POLICY admin_all ON %I FOR ALL TO admin_user USING (true) WITH CHECK (true)', t);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO admin_user', t);
  END LOOP;
END
$$;--> statement-breakpoint

CREATE POLICY admin_all ON tenants FOR ALL TO admin_user USING (true) WITH CHECK (true);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON tenants TO admin_user;--> statement-breakpoint
GRANT SELECT ON system_state TO admin_user;--> statement-breakpoint
