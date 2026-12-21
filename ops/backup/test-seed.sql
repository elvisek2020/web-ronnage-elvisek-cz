-- RonnAge – fake rows for the backup restore test (P1, docs/milestones/P1.md §6.1, CI job
-- backup-restore). Run after the migrations: psql -v ON_ERROR_STOP=1 -f test-seed.sql
-- Test data only: addresses on the reserved .test domain, a literal non-hash instead of a password
-- hash, made-up character names. Never run against a database with real players.

BEGIN;

INSERT INTO account (id, email, password_hash, email_verified_at)
VALUES
  ('00000000-0000-4000-8000-000000000001', 'restore-test-1@ronnage.test', 'not-a-real-hash', now()),
  ('00000000-0000-4000-8000-000000000002', 'restore-test-2@ronnage.test', 'not-a-real-hash', NULL);

INSERT INTO "character" (id, account_id, name, name_key, class_id, zone_id, x, z, hp, mp)
VALUES
  ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000001',
   'Zálohovník', 'zálohovník', 'class.warden', 'zone.greenhollow', 512, 512, 100, 30);

INSERT INTO session (token_hash, account_id, family_id, expires_at)
VALUES
  ('restore-test-session-hash-1', '00000000-0000-4000-8000-000000000001',
   '00000000-0000-4000-8000-000000000201', now() + interval '30 days');

INSERT INTO email_verification_token (token_hash, account_id, expires_at)
VALUES
  ('restore-test-verification-hash-1', '00000000-0000-4000-8000-000000000002',
   now() + interval '1 day');

INSERT INTO password_reset_token (token_hash, account_id, expires_at)
VALUES
  ('restore-test-reset-hash-1', '00000000-0000-4000-8000-000000000002', now() + interval '1 hour');

INSERT INTO bug_report (account_id, character_id, category, description, client_version,
                        server_version, zone_id, pos_x, pos_z, user_agent, client_errors)
VALUES
  ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000101', 'graphics',
   'Restore test: strom u brodu bliká.', '00000000.0000-test', '00000000.0000-test',
   'zone.greenhollow', 512.5, 498.25, 'restore-test-agent',
   '[{"atMs": 0, "kind": "console", "message": "restore test"}]'::jsonb);

COMMIT;
