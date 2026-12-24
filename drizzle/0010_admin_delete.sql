-- Deleting a business or a person, for the super admin only.
--
-- admin_user cannot delete tenants or touch the login tables directly (that restriction stays). These two functions are the
-- only way, they run as the table owner, and only admin_user may call them. Deleting a business removes everything it owns
-- (the foreign keys cascade) and the people who belonged only to it. A person can also be removed alone. The audit entries
-- of a deleted business go with it, because they are part of its data.

CREATE OR REPLACE FUNCTION admin_delete_tenant(p_tenant uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  gone text[];
  n integer;
BEGIN
  SELECT coalesce(array_agg(m.user_id), '{}') INTO gone
  FROM memberships m
  WHERE m.tenant_id = p_tenant
    AND m.role <> 'super_admin'
    AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.user_id = m.user_id AND o.tenant_id IS DISTINCT FROM p_tenant);
  DELETE FROM tenants WHERE id = p_tenant;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    RETURN 0;
  END IF;
  DELETE FROM users WHERE id = ANY(gone);
  RETURN n;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION admin_delete_user(p_user text, p_actor text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_email text;
  v_admins integer;
BEGIN
  IF p_user = p_actor THEN
    RAISE EXCEPTION 'You cannot delete your own account.';
  END IF;
  SELECT email INTO v_email FROM users WHERE id = p_user;
  IF v_email IS NULL THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM memberships WHERE user_id = p_user AND role = 'super_admin') THEN
    SELECT count(*) INTO v_admins FROM memberships WHERE role = 'super_admin' AND active;
    IF v_admins <= 1 THEN
      RAISE EXCEPTION 'That is the last super admin. Make another one first.';
    END IF;
  END IF;
  DELETE FROM invites WHERE lower(email) = lower(v_email);
  DELETE FROM users WHERE id = p_user;
  RETURN v_email;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION admin_delete_tenant(uuid), admin_delete_user(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION admin_delete_tenant(uuid), admin_delete_user(text, text) TO admin_user;
