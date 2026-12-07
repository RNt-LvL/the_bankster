import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomInt, randomUUID } from "node:crypto";
import postgres from "postgres";
import { createPostgresB2BRepository, type SqlExecutor } from "../lib/postgres-b2b-repository.ts";

type PgExecutor = {
  (strings: TemplateStringsArray, ...values: unknown[]): Promise<Record<string, unknown>[]>;
  unsafe(query: string, values?: unknown[]): Promise<unknown[]>;
  begin<T>(callback: (transaction: PgExecutor) => Promise<T>): Promise<T>;
  end(): Promise<void>;
};

function wrap(client: PgExecutor, asRuntimeRole = false): SqlExecutor {
  return {
    async query<Row extends Record<string, unknown> = Record<string, unknown>>(text: string, values: readonly unknown[] = []) {
      if (!asRuntimeRole) {
        const rows = await client.unsafe(text, [...values]) as Row[];
        return { rows };
      }
      const rows = await client.begin(async (transaction) => {
        await transaction.unsafe("SET LOCAL ROLE bankster_runtime");
        return await transaction.unsafe(text, [...values]) as Row[];
      });
      return { rows };
    },
    transaction<T>(callback: (transaction: SqlExecutor) => Promise<T>) {
      return client.begin(async (transaction) => {
        if (asRuntimeRole) await transaction.unsafe("SET LOCAL ROLE bankster_runtime");
        return callback(wrap(transaction));
      });
    }
  };
}

const enabled = process.env.BANKSTER_RUN_POSTGRES_INTEGRATION === "1" && Boolean(process.env.DATABASE_URL);

test("PostgreSQL session creation, replay rejection and revocation work under bankster_runtime", { skip: !enabled }, async () => {
  const client = postgres(process.env.DATABASE_URL!, { max: 4, prepare: false }) as unknown as PgExecutor;
  const repo = createPostgresB2BRepository(wrap(client, true));
  const telegramUserId = randomInt(1_000_000_000, 2_000_000_000);
  const sessionId = randomUUID();
  const signatureHash = createHash("sha256").update(randomUUID()).digest("hex");
  const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
  const replayExpiresAt = new Date(Date.now() + 5 * 60 * 1000);

  try {
    assert.equal(await repo.createAuthSessionFromInitData(
      signatureHash, sessionId, telegramUserId, expiresAt, replayExpiresAt
    ), true);
    assert.equal(await repo.createAuthSessionFromInitData(
      signatureHash, randomUUID(), telegramUserId, expiresAt, replayExpiresAt
    ), false);
    assert.equal(await repo.isAuthSessionActive(sessionId, telegramUserId), true);
    await repo.revokeAuthSession(sessionId);
    assert.equal(await repo.isAuthSessionActive(sessionId, telegramUserId), false);
  } finally {
    await client.begin(async (tx) => {
      await tx`DELETE FROM public.telegram_auth_sessions WHERE session_id = ${sessionId}`;
      await tx`DELETE FROM public.telegram_initdata_replays WHERE signature_hash = ${signatureHash}`;
    });
    await client.end();
  }
});
test("PostgreSQL serializes concurrent first-login workspace creation", { skip: !enabled }, async () => {
  const client = postgres(process.env.DATABASE_URL!, { max: 12, prepare: false }) as unknown as PgExecutor;
  const repo = createPostgresB2BRepository(wrap(client, true));
  const telegramUserId = randomInt(1_000_000_000, 2_000_000_000);
  const userId = `tg_${telegramUserId}`;
  const organizationId = `org_${userId}`;

  try {
    const results = await Promise.all(
      Array.from({ length: 8 }, () => repo.ensureTelegramWorkspace(telegramUserId))
    );
    assert.equal(new Set(results.map((item) => item.userId)).size, 1);
    assert.equal(new Set(results.map((item) => item.organizationId)).size, 1);
    assert.equal(results[0].organizationId, organizationId);

    const counts = await client`
      SELECT
        (SELECT count(*) FROM public.app_users WHERE id = ${userId})::int AS users,
        (SELECT count(*) FROM public.organizations WHERE id = ${organizationId})::int AS organizations,
        (SELECT count(*) FROM public.organization_memberships WHERE organization_id = ${organizationId} AND user_id = ${userId} AND role = 'owner')::int AS owners
    `;
    assert.deepEqual(counts[0], { users: 1, organizations: 1, owners: 1 });
  } finally {
    await client.begin(async (tx) => {
      await tx`DELETE FROM public.organization_memberships WHERE organization_id = ${organizationId}`;
      await tx`DELETE FROM public.organizations WHERE id = ${organizationId}`;
      await tx`DELETE FROM public.app_users WHERE id = ${userId}`;
    });
    await client.end();
  }
});

test("PostgreSQL upserts one Telegram identity across concurrent invitations to different organizations", { skip: !enabled }, async () => {
  const client = postgres(process.env.DATABASE_URL!, { max: 8, prepare: false }) as unknown as PgExecutor;
  const repo = createPostgresB2BRepository(wrap(client));
  const suffix = randomUUID().replace(/-/g, "");
  const ownerA = `owner_a_${suffix}`;
  const ownerB = `owner_b_${suffix}`;
  const organizationA = `org_a_${suffix}`;
  const organizationB = `org_b_${suffix}`;
  const invitationA = randomUUID();
  const invitationB = randomUUID();
  const tokenHashA = createHash("sha256").update(randomUUID()).digest("hex");
  const tokenHashB = createHash("sha256").update(randomUUID()).digest("hex");
  const telegramUserId = randomInt(1_000_000_000, 2_000_000_000);
  const userId = `tg_${telegramUserId}`;

  try {
    await client.begin(async (tx) => {
      await tx`INSERT INTO public.app_users (id, auth_subject) VALUES
        (${ownerA}, ${`test:a:${suffix}`}),
        (${ownerB}, ${`test:b:${suffix}`})`;
      await tx`INSERT INTO public.organizations (id, name, owner_user_id) VALUES
        (${organizationA}, 'Concurrent invite A', ${ownerA}),
        (${organizationB}, 'Concurrent invite B', ${ownerB})`;
      await tx`INSERT INTO public.organization_memberships (organization_id, user_id, role, joined_at) VALUES
        (${organizationA}, ${ownerA}, 'owner', now()),
        (${organizationB}, ${ownerB}, 'owner', now())`;
      await tx`
        INSERT INTO public.organization_invitations
          (id, organization_id, token_hash, role, created_by_user_id, expires_at)
        VALUES
          (${invitationA}, ${organizationA}, ${tokenHashA}, 'viewer', ${ownerA}, now() + interval '1 day'),
          (${invitationB}, ${organizationB}, ${tokenHashB}, 'accountant', ${ownerB}, now() + interval '1 day')
      `;
    });

    const [acceptedA, acceptedB] = await Promise.all([
      repo.acceptOrganizationInvitation(telegramUserId, tokenHashA),
      repo.acceptOrganizationInvitation(telegramUserId, tokenHashB)
    ]);
    assert.equal(acceptedA?.organizationId, organizationA);
    assert.equal(acceptedA?.role, "viewer");
    assert.equal(acceptedB?.organizationId, organizationB);
    assert.equal(acceptedB?.role, "accountant");

    const counts = await client`
      SELECT
        (SELECT count(*) FROM public.app_users WHERE id = ${userId} AND auth_subject = ${`telegram:${telegramUserId}`})::int AS users,
        (SELECT count(*) FROM public.organization_memberships WHERE user_id = ${userId} AND organization_id IN (${organizationA}, ${organizationB}))::int AS memberships,
        (SELECT count(*) FROM public.organization_invitations WHERE id IN (${invitationA}, ${invitationB}) AND accepted_at IS NOT NULL)::int AS consumed,
        (SELECT count(*) FROM public.organization_audit_events WHERE organization_id IN (${organizationA}, ${organizationB}) AND event_type = 'member.invitation_accepted')::int AS audit_events
    `;
    assert.deepEqual(counts[0], { users: 1, memberships: 2, consumed: 2, audit_events: 2 });
  } finally {
    await client.begin(async (tx) => {
      await tx`DELETE FROM public.organization_audit_events WHERE organization_id IN (${organizationA}, ${organizationB})`;
      await tx`DELETE FROM public.organization_invitations WHERE organization_id IN (${organizationA}, ${organizationB})`;
      await tx`DELETE FROM public.organization_memberships WHERE organization_id IN (${organizationA}, ${organizationB})`;
      await tx`DELETE FROM public.organizations WHERE id IN (${organizationA}, ${organizationB})`;
      await tx`DELETE FROM public.app_users WHERE id IN (${ownerA}, ${ownerB}, ${userId})`;
    });
    await client.end();
  }
});

test("PostgreSQL consumes a single invitation once under concurrent acceptance", { skip: !enabled }, async () => {
  const client = postgres(process.env.DATABASE_URL!, { max: 12, prepare: false }) as unknown as PgExecutor;
  const repo = createPostgresB2BRepository(wrap(client));
  const suffix = randomUUID().replace(/-/g, "");
  const ownerUserId = `owner_${suffix}`;
  const organizationId = `org_${suffix}`;
  const invitationId = randomUUID();
  const tokenHash = createHash("sha256").update(randomUUID()).digest("hex");
  const telegramUserIds = Array.from({ length: 8 }, () => randomInt(1_000_000_000, 2_000_000_000));

  try {
    await client.begin(async (tx) => {
      await tx`INSERT INTO public.app_users (id, auth_subject) VALUES (${ownerUserId}, ${`test:${suffix}`})`;
      await tx`INSERT INTO public.organizations (id, name, owner_user_id) VALUES (${organizationId}, 'Concurrency test', ${ownerUserId})`;
      await tx`INSERT INTO public.organization_memberships (organization_id, user_id, role, joined_at) VALUES (${organizationId}, ${ownerUserId}, 'owner', now())`;
      await tx`
        INSERT INTO public.organization_invitations
          (id, organization_id, token_hash, role, created_by_user_id, expires_at)
        VALUES
          (${invitationId}, ${organizationId}, ${tokenHash}, 'viewer', ${ownerUserId}, now() + interval '1 day')
      `;
    });

    const results = await Promise.all(
      telegramUserIds.map((id) => repo.acceptOrganizationInvitation(id, tokenHash))
    );
    const accepted = results.filter((result) => result !== null);
    assert.equal(accepted.length, 1);
    assert.equal(accepted[0]?.organizationId, organizationId);
    assert.equal(accepted[0]?.role, "viewer");

    const counts = await client`
      SELECT
        (SELECT count(*) FROM public.organization_memberships WHERE organization_id = ${organizationId} AND role = 'viewer')::int AS memberships,
        (SELECT count(*) FROM public.organization_invitations WHERE id = ${invitationId} AND accepted_at IS NOT NULL)::int AS consumed,
        (SELECT count(*) FROM public.organization_audit_events WHERE organization_id = ${organizationId} AND event_type = 'member.invitation_accepted')::int AS audit_events
    `;
    assert.deepEqual(counts[0], { memberships: 1, consumed: 1, audit_events: 1 });
  } finally {
    const userIds = telegramUserIds.map((id) => `tg_${id}`);
    await client.begin(async (tx) => {
      await tx`DELETE FROM public.organization_audit_events WHERE organization_id = ${organizationId}`;
      await tx`DELETE FROM public.organization_invitations WHERE organization_id = ${organizationId}`;
      await tx`DELETE FROM public.organization_memberships WHERE organization_id = ${organizationId}`;
      await tx`DELETE FROM public.organizations WHERE id = ${organizationId}`;
      await tx`DELETE FROM public.app_users WHERE id = ${ownerUserId}`;
      await tx.unsafe("DELETE FROM public.app_users WHERE id = ANY($1::text[])", [userIds]);
    });
    await client.end();
  }
});

test("PostgreSQL serializes invitation acceptance against revocation", { skip: !enabled }, async () => {
  const client = postgres(process.env.DATABASE_URL!, { max: 8, prepare: false }) as unknown as PgExecutor;
  const repo = createPostgresB2BRepository(wrap(client));
  const suffix = randomUUID().replace(/-/g, "");
  const ownerUserId = `owner_${suffix}`;
  const organizationId = `org_${suffix}`;
  const invitationId = randomUUID();
  const tokenHash = createHash("sha256").update(randomUUID()).digest("hex");
  const telegramUserId = randomInt(1_000_000_000, 2_000_000_000);

  try {
    await client.begin(async (tx) => {
      await tx`INSERT INTO public.app_users (id, auth_subject) VALUES (${ownerUserId}, ${`test:${suffix}`})`;
      await tx`INSERT INTO public.organizations (id, name, owner_user_id) VALUES (${organizationId}, 'Accept revoke race', ${ownerUserId})`;
      await tx`INSERT INTO public.organization_memberships (organization_id, user_id, role, joined_at) VALUES (${organizationId}, ${ownerUserId}, 'owner', now())`;
      await tx`
        INSERT INTO public.organization_invitations
          (id, organization_id, token_hash, role, created_by_user_id, expires_at)
        VALUES
          (${invitationId}, ${organizationId}, ${tokenHash}, 'viewer', ${ownerUserId}, now() + interval '1 day')
      `;
    });

    const [accepted, revoked] = await Promise.all([
      repo.acceptOrganizationInvitation(telegramUserId, tokenHash),
      repo.revokeOrganizationInvitation(organizationId, invitationId, ownerUserId, "owner")
    ]);
    assert.ok((accepted !== null && revoked === false) || (accepted === null && revoked === true));

    const state = await client`
      SELECT accepted_at IS NOT NULL AS accepted, revoked_at IS NOT NULL AS revoked
      FROM public.organization_invitations WHERE id = ${invitationId}
    `;
    assert.equal(state.length, 1);
    assert.notEqual(state[0].accepted, state[0].revoked);
    const audit = await client`
      SELECT count(*)::int AS count FROM public.organization_audit_events
      WHERE organization_id = ${organizationId}
        AND event_type IN ('member.invitation_accepted', 'member.invitation_revoked')
    `;
    assert.equal(audit[0].count, 1);
  } finally {
    await client.begin(async (tx) => {
      await tx`DELETE FROM public.organization_audit_events WHERE organization_id = ${organizationId}`;
      await tx`DELETE FROM public.organization_invitations WHERE organization_id = ${organizationId}`;
      await tx`DELETE FROM public.organization_memberships WHERE organization_id = ${organizationId}`;
      await tx`DELETE FROM public.organizations WHERE id = ${organizationId}`;
      await tx`DELETE FROM public.app_users WHERE id = ${ownerUserId}`;
      await tx`DELETE FROM public.app_users WHERE id = ${`tg_${telegramUserId}`}`;
    });
    await client.end();
  }
});
