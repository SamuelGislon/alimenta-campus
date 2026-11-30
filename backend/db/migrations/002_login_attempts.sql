CREATE TABLE login_attempts (
  scope_hash CHAR(64) PRIMARY KEY,
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('account', 'ip')),
  failed_count INTEGER NOT NULL CHECK (failed_count > 0),
  window_started_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_login_attempts_expiry ON login_attempts (expires_at);
