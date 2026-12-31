-- Ensures the isolated test database exists in local Docker PostgreSQL.
-- Executed automatically only on initial empty volume creation.
SELECT 'CREATE DATABASE milon_hobe_test'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'milon_hobe_test')\gexec
