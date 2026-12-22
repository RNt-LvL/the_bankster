-- Preserve invitation attribution independently of current organization membership.
-- This allows an invited member to leave or be removed without deleting invitation history.
BEGIN;

ALTER TABLE public.organization_invitations
  DROP CONSTRAINT organization_invitations_creator_fk;
ALTER TABLE public.organization_invitations
  DROP CONSTRAINT organization_invitations_acceptor_fk;

ALTER TABLE public.organization_invitations
  ADD CONSTRAINT organization_invitations_creator_user_fk
  FOREIGN KEY (created_by_user_id) REFERENCES public.app_users(id) ON DELETE RESTRICT;
ALTER TABLE public.organization_invitations
  ADD CONSTRAINT organization_invitations_acceptor_user_fk
  FOREIGN KEY (accepted_by_user_id) REFERENCES public.app_users(id) ON DELETE SET NULL;

COMMIT;
