-- Migration 270 (Member C): remove the seeded demo accounts.
-- Their password (Alumni@123) was printed on the login page and is in the repo, so anyone could
-- sign in as them. Removes every @alumni.test / @student.test account except the admin, together
-- with what they own. The admin account stays (its password must be changed by hand).
-- Runs inside the migrator's transaction: if any step fails, nothing is deleted.

CREATE TEMP TABLE demo_account ON COMMIT DROP AS
SELECT user_id FROM users
 WHERE email ~ '@(alumni|student)\.test$'
   AND email <> 'admin@alumni.test';

-- Rows that RESTRICT a user delete go first; receipts and payment records cascade with donations.
DELETE FROM donation WHERE donor_id IN (SELECT user_id FROM demo_account);
DELETE FROM donation WHERE campaign_id IN (SELECT campaign_id FROM campaign WHERE created_by IN (SELECT user_id FROM demo_account));
DELETE FROM campaign WHERE created_by IN (SELECT user_id FROM demo_account);
DELETE FROM survey WHERE created_by IN (SELECT user_id FROM demo_account);

-- Profiles, skills, stories, feedback, connections, messages, jobs, events, registrations,
-- notifications and refresh tokens cascade. audit_log rows stay (actor_id is SET NULL).
DELETE FROM users WHERE user_id IN (SELECT user_id FROM demo_account);
