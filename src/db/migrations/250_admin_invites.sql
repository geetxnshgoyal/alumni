-- Admin access management: an admin can grant admin access by email.
-- If the email already belongs to a user, that user is promoted straight away.
-- Otherwise the email is stored here, and the account becomes ADMIN when it signs up
-- (email/password or Google).

CREATE TABLE IF NOT EXISTS admin_invite (
  email      VARCHAR(255) PRIMARY KEY,
  invited_by INTEGER REFERENCES users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
