-- One-time organization invitations. Only a SHA-256 token digest is stored.
BEGIN;
CREATE TABLE IF NOT EXISTS organization_invitations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  role TEXT NOT NULL CHECK (role IN ('admin', 'accountant', 'viewer')),
  created_by_user_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  accepted_by_user_id TEXT,
  revoked_at TIMESTAMPTZ,
  CONSTRAINT organization_invitations_creator_fk
    FOREIGN KEY (organization_id, created_by_user_id)
    REFERENCES organization_memberships (organization_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT organization_invitations_acceptor_fk
    FOREIGN KEY (organization_id, accepted_by_user_id)
    REFERENCES organization_memberships (organization_id, user_id) ON DELETE RESTRICT,
  CONSTRAINT organization_invitations_expiry_check CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS organization_invitations_org_created_idx
  ON organization_invitations (organization_id, created_at DESC);
COMMIT;
