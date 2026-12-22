-- Synthetic fixtures for the isolated Neon Stage 2 live smoke only.
-- Run only against project rough-smoke-39343281 / branch br-gentle-salad-bgd000mg.
-- Never run against production.
BEGIN;

INSERT INTO public.app_users (id, auth_subject, email, display_name)
VALUES
  ('11111111-1111-4111-8111-111111111111', 'telegram:987654321', 'owner.stage2@example.invalid', 'Stage 2 Test Owner'),
  ('22222222-2222-4222-8222-222222222222', 'telegram:987654322', 'admin.stage2@example.invalid', 'Stage 2 Test Admin')
ON CONFLICT (auth_subject) DO UPDATE
SET email = EXCLUDED.email, display_name = EXCLUDED.display_name;

INSERT INTO public.organizations (id, name, owner_user_id)
VALUES (
  'org_stage2_test_20261223',
  'Stage 2 Isolated Test Org',
  '11111111-1111-4111-8111-111111111111'
)
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name, owner_user_id = EXCLUDED.owner_user_id;

INSERT INTO public.organization_memberships (organization_id, user_id, role, joined_at)
VALUES
  ('org_stage2_test_20261223', '11111111-1111-4111-8111-111111111111', 'owner', now()),
  ('org_stage2_test_20261223', '22222222-2222-4222-8222-222222222222', 'admin', now())
ON CONFLICT (organization_id, user_id) DO UPDATE
SET role = EXCLUDED.role;

COMMIT;
