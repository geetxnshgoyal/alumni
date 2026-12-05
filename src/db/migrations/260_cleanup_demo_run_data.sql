-- Migration 260 (Member C): one-time cleanup of test-run junk before evaluation.
-- Removes only records created by scripts/demo-checkpoint.sh runs and the old fake Google button,
-- plus duplicates from re-running the seed. Real seed accounts (admin, aarav, diya, ...) are kept.
-- Runs inside the migrator's transaction: if any step fails, nothing is deleted.

-- 1. Accounts created by demo runs. Every pattern carries a run timestamp or a fake domain,
--    so real users cannot match.
CREATE TEMP TABLE junk_user ON COMMIT DROP AS
SELECT user_id FROM users
 WHERE email ~ '^(demo\.(alumni|student)\.[0-9]+@example\.com|google\.eval\.[0-9]+@gec\.edu|alum\.google\.[0-9]+@gmail\.com|demo\.google(\.[0-9]+)?@gmail\.com)$';

CREATE TEMP TABLE junk_campaign ON COMMIT DROP AS
SELECT campaign_id FROM campaign WHERE title ~ '^Demo Campaign [0-9]+$';

-- 2. Donations first (they RESTRICT deletes of users and campaigns); receipts and
--    payment transactions go with them (ON DELETE CASCADE).
DELETE FROM donation
 WHERE donor_id IN (SELECT user_id FROM junk_user)
    OR campaign_id IN (SELECT campaign_id FROM junk_campaign);

DELETE FROM campaign WHERE campaign_id IN (SELECT campaign_id FROM junk_campaign);

-- 3. Demo surveys; questions, options and responses cascade.
DELETE FROM survey WHERE title ~ '^Campus Innovation Survey [0-9]+$';

-- 4. The demo users; their profiles, stories, feedback, survey answers, connections,
--    messages, registrations, notifications and refresh tokens cascade.
--    audit_log keeps its rows (actor_id is SET NULL), so the security trail survives.
DELETE FROM users WHERE user_id IN (SELECT user_id FROM junk_user);

-- 5. Admin notifications announcing those demo sign-ups.
DELETE FROM notification
 WHERE title ~ '^(Demo (Alumni|Student) [0-9]+|Google Evaluator|Google Verified Alum|Google Demo User) ';

-- 6. Duplicates from re-running the seed: keep the oldest copy of each.
DELETE FROM success_story s
 USING success_story keep
 WHERE keep.author_id = s.author_id AND keep.title = s.title AND keep.story_id < s.story_id;

DELETE FROM feedback f
 USING feedback keep
 WHERE keep.user_id = f.user_id AND keep.message = f.message AND keep.feedback_id < f.feedback_id;
