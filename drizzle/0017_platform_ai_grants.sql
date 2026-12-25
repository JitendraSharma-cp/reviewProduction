-- The platform-wide AI service (provider, model and an encrypted key) is kept in system_state under the key "ai". The super admin
-- role could only read that table; it now writes this one row's table too. The application role already reads it.
GRANT INSERT, UPDATE ON system_state TO admin_user;
