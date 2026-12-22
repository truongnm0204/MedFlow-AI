-- Create/refresh the least-privilege application role for the MedFlow backend.
--
-- Run ONCE before first production deploy, as the schema owner (`medflow`, the
-- RDS master/admin account that ran migrations 002..068). Do NOT re-run
-- migrations or seed. Safe to re-run: roles/grants are idempotent, and the
-- password is reset to the supplied value.
--
-- Usage:
--   psql "host=<rds-endpoint> port=5432 dbname=medflow user=medflow sslmode=verify-full sslrootcert=certs/global-bundle.pem" \
--        -v app_password='<strong-random-password>' \
--        -f database/scripts/create_app_user.sql
--
-- The backend connects as `medflow_app`. It gets DML on schema public plus
-- sequence usage (identity/serial), and default privileges so tables/sequences
-- created later by `medflow` are covered without re-running this script.

\set ON_ERROR_STOP on

\if :{?app_password}
\else
    \warn 'ERROR: pass the application password with: -v app_password=''<strong-random-password>'''
    \quit
\endif

-- 1. Create role if missing, then always set password and least-privilege flags.
SELECT 'CREATE ROLE medflow_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'medflow_app')
\gexec

SELECT format(
    'ALTER ROLE medflow_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD %L',
    :'app_password')
\gexec

-- 2. Database / schema access.
SELECT format('GRANT CONNECT ON DATABASE %I TO medflow_app', current_database())
\gexec

GRANT USAGE ON SCHEMA public TO medflow_app;

-- 3. Existing objects in schema public.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO medflow_app;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO medflow_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO medflow_app;

-- 4. Future objects created by the schema owner (`medflow`) — e.g. if a later
--    migration is applied by `medflow`. Run this script as `medflow` (or a
--    superuser that is a member of `medflow`).
ALTER DEFAULT PRIVILEGES FOR ROLE medflow IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO medflow_app;
ALTER DEFAULT PRIVILEGES FOR ROLE medflow IN SCHEMA public
    GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO medflow_app;
ALTER DEFAULT PRIVILEGES FOR ROLE medflow IN SCHEMA public
    GRANT EXECUTE ON FUNCTIONS TO medflow_app;

-- 5. Verification (read-only output).
SELECT rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole
FROM pg_roles
WHERE rolname = 'medflow_app';

SELECT grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'public'
  AND grantee = 'medflow_app'
GROUP BY grantee, privilege_type
ORDER BY privilege_type;
