-- rate_limits holds hashed keys and counters, never business data, so it has no tenant_id and no row-level
-- security. The application role may read, add, change and clear counters, nothing else.
GRANT SELECT, INSERT, UPDATE, DELETE ON rate_limits TO app_user;
