import { randomUUID } from "node:crypto";
import { setPostgresOrganizationContext, withPostgresOrganizationContext } from "./postgres-rls-context.ts";
import type {
  BusinessCustomer,
  BusinessInvoice,
  NewBusinessCustomer,
  NewBusinessInvoice,
  OrganizationAuditEvent,
  OrganizationMember,
  OrganizationDataRepository
} from "./b2b-data.ts";

export interface SqlExecutor {
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<{ rows: Row[] }>;
  transaction?<T>(callback: (transaction: SqlExecutor) => Promise<T>): Promise<T>;
}

export type UserOrganization = { organizationId: string; name: string; role: "owner" | "admin" | "accountant" | "viewer"; joinedAt: string | null };

export type PostgresB2BRepository = OrganizationDataRepository & {
  createAuthSessionFromInitData(signatureHash: string, sessionId: string, telegramUserId: number, expiresAt: Date, replayExpiresAt: Date): Promise<boolean>;
  createAuthSession(sessionId: string, telegramUserId: number, expiresAt: Date): Promise<void>;
  isAuthSessionActive(sessionId: string, telegramUserId: number): Promise<boolean>;
  revokeAuthSession(sessionId: string): Promise<void>;
  listUserOrganizations(telegramUserId: number): Promise<UserOrganization[]>;
  ensureTelegramWorkspace(telegramUserId: number): Promise<{ userId: string; organizationId: string }>;
  getTonTestnetObservationCursor(organizationId: string, address: string): Promise<{ lt: string | null; hash: string | null; backfillComplete: boolean }>;
  recordTonTestnetObservationPage(organizationId: string, address: string, transfers: Array<{
    transactionHash: string; logicalTime: string | null; timestamp: number | null;
    source: string | null; destination: string; amountNano: string;
  }>, cursor: { lt: string; hash: string } | null, backfillComplete: boolean): Promise<number>;
  getTonTestnetObservationTarget(organizationId: string, transactionHash: string): Promise<{ address: string; logicalTime: string } | null>;
  recordTonTestnetObservationCheck(organizationId: string, transactionHash: string, result: "provider_seen" | "provider_not_found" | "provider_unavailable"): Promise<void>;
  recordTonTestnetObservations(organizationId: string, address: string, transfers: Array<{
    transactionHash: string; logicalTime: string | null; timestamp: number | null;
    source: string | null; destination: string; amountNano: string;
  }>): Promise<number>;
  listTonTestnetObservations(organizationId: string, address?: string, limit?: number): Promise<Array<{
    transactionHash: string; logicalTime: string | null; source: string | null;
    destination: string; amountNano: string; timestamp: number | null; observedAt: string; finalityStatus: "unverified";
  }>>;
  createOrganizationInvitation(organizationId: string, actorUserId: string, actorRole: "owner" | "admin", role: "admin" | "accountant" | "viewer", tokenHash: string, expiresAt: Date): Promise<{ id: string; role: "admin" | "accountant" | "viewer"; expiresAt: string }>;
  listOrganizationInvitations(organizationId: string): Promise<Array<{ id: string; role: "admin" | "accountant" | "viewer"; createdAt: string; expiresAt: string; status: "active" | "accepted" | "revoked" | "expired" }>>;
  revokeOrganizationInvitation(organizationId: string, invitationId: string, actorUserId: string, actorRole: "owner" | "admin"): Promise<boolean>;
  acceptOrganizationInvitation(telegramUserId: number, tokenHash: string): Promise<{ organizationId: string; role: "admin" | "accountant" | "viewer" } | null>;
};

type CustomerRow = {
  id: string; name: string; email: string; created_at: Date | string;
};
type InvoiceRow = {
  id: string; customer_id: string; amount: string | number; currency: "USDT" | "TON";
  status: "draft" | "void"; description: string | null; due_date: string | null; created_at: Date | string;
};

function customer(row: CustomerRow): BusinessCustomer {
  return { id: row.id, name: row.name, email: row.email, createdAt: new Date(row.created_at).toISOString() };
}
function invoice(row: InvoiceRow): BusinessInvoice {
  return {
    id: row.id, customerId: row.customer_id, amount: String(row.amount), currency: row.currency,
    status: row.status, description: row.description, dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null, createdAt: new Date(row.created_at).toISOString()
  };
}

async function recordAuditEvent(
  tx: SqlExecutor,
  organizationId: string,
  actorUserId: string,
  eventType: "customer.created" | "customer.updated" | "customer.deleted" | "member.removed" | "invoice.created",
  subjectType: "customer" | "membership" | "invoice",
  subjectId: string
) {
  await tx.query(
    "INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata) VALUES ($1, $2, $3, $4, $5, $6, '{}'::jsonb)",
    [randomUUID(), organizationId, actorUserId, eventType, subjectType, subjectId]
  );
}

async function requireActorRole(
  tx: SqlExecutor,
  organizationId: string,
  actorUserId: string,
  allowedRoles: readonly ("owner" | "admin" | "accountant" | "viewer")[],
  errorCode: string
) {
  const actor = await tx.query<{ role: "owner" | "admin" | "accountant" | "viewer" }>(
    "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 FOR UPDATE",
    [organizationId, actorUserId]
  );
  if (!actor.rows[0] || !allowedRoles.includes(actor.rows[0].role)) throw new Error(errorCode);
}

/** Parameterized, tenant-scoped PostgreSQL implementation. */
export function createPostgresB2BRepository(sql: SqlExecutor): PostgresB2BRepository {
  return {
    async createAuthSessionFromInitData(signatureHash, sessionId, telegramUserId, expiresAt, replayExpiresAt) {
      if (!/^[a-f0-9]{64}$/i.test(signatureHash)) return false;
      if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) throw new Error("INVALID_TELEGRAM_USER_ID");
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return sql.transaction(async (tx) => {
        await tx.query("DELETE FROM telegram_initdata_replays WHERE expires_at <= now()");
        await tx.query("DELETE FROM telegram_auth_sessions WHERE expires_at <= now() OR revoked_at < now() - interval '30 days'");
        const consumed = await tx.query<{ signature_hash: string }>(
          "INSERT INTO telegram_initdata_replays (signature_hash, expires_at) VALUES ($1, $2) ON CONFLICT (signature_hash) DO NOTHING RETURNING signature_hash",
          [signatureHash.toLowerCase(), replayExpiresAt]
        );
        if (consumed.rows.length !== 1) return false;
        await tx.query(
          "INSERT INTO telegram_auth_sessions (session_id, telegram_user_id, expires_at) VALUES ($1, $2, $3)",
          [sessionId, telegramUserId, expiresAt]
        );
        return true;
      });
    },

    async createAuthSession(sessionId, telegramUserId, expiresAt) {
      if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) throw new Error("INVALID_TELEGRAM_USER_ID");
      await sql.query(
        "INSERT INTO telegram_auth_sessions (session_id, telegram_user_id, expires_at) VALUES ($1, $2, $3)",
        [sessionId, telegramUserId, expiresAt]
      );
    },

    async isAuthSessionActive(sessionId, telegramUserId) {
      if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) return false;
      const result = await sql.query<{ active: boolean }>(
        "SELECT EXISTS (SELECT 1 FROM telegram_auth_sessions WHERE session_id = $1 AND telegram_user_id = $2 AND revoked_at IS NULL AND expires_at > now()) AS active",
        [sessionId, telegramUserId]
      );
      return result.rows[0]?.active === true;
    },

    async revokeAuthSession(sessionId) {
      await sql.query(
        "UPDATE telegram_auth_sessions SET revoked_at = now() WHERE session_id = $1 AND revoked_at IS NULL",
        [sessionId]
      );
    },

    async ensureTelegramWorkspace(telegramUserId) {
      if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) throw new Error("INVALID_TELEGRAM_USER_ID");
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return sql.transaction(async (tx) => {
        const result = await tx.query<{ user_id: string; organization_id: string }>(
          "SELECT user_id, organization_id FROM public.ensure_telegram_workspace($1)",
          [telegramUserId]
        );
        const row = result.rows[0];
        if (!row) throw new Error("TELEGRAM_WORKSPACE_BOOTSTRAP_FAILED");
        return { userId: row.user_id, organizationId: row.organization_id };
      });
    },

    async getTonTestnetObservationCursor(organizationId, address) {
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<{
          history_cursor_lt: string | null;
          history_cursor_hash: string | null;
          history_backfill_complete: boolean;
        }>(
          `SELECT history_cursor_lt, history_cursor_hash, history_backfill_complete
             FROM public.asset_chain_watch_addresses
            WHERE organization_id = $1 AND network = 'ton-testnet' AND address = $2
            LIMIT 1`,
          [organizationId, address]
        );
        const row = result.rows[0];
        if (!row) return { lt: null, hash: null, backfillComplete: false };
        return {
          lt: row.history_cursor_lt,
          hash: row.history_cursor_hash,
          backfillComplete: row.history_backfill_complete === true
        };
      });
    },

    async recordTonTestnetObservationPage(organizationId, address, transfers, cursor, backfillComplete) {
      if (!Array.isArray(transfers) || transfers.length > 100) throw new Error("INVALID_TESTNET_OBSERVATIONS");
      if (cursor && (!/^\d{1,24}$/.test(cursor.lt) || !/^[A-Za-z0-9_+/=-]{16,128}$/.test(cursor.hash))) {
        throw new Error("INVALID_TESTNET_CURSOR");
      }
      if (backfillComplete && cursor) throw new Error("INVALID_TESTNET_CURSOR");
      if (!backfillComplete && !cursor) throw new Error("INVALID_TESTNET_CURSOR");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<{ inserted_count: number | string }>(
          "SELECT public.record_ton_testnet_observations($1, $2, $3::jsonb) AS inserted_count",
          [organizationId, address, JSON.stringify(transfers)]
        );
        const inserted = Number(result.rows[0]?.inserted_count ?? 0);
        if (!Number.isSafeInteger(inserted) || inserted < 0 || inserted > transfers.length) {
          throw new Error("INVALID_TESTNET_OBSERVATION_RESULT");
        }
        await tx.query(
          "SELECT public.update_ton_testnet_observation_cursor($1, $2, $3, $4, $5)",
          [organizationId, address, cursor?.lt ?? null, cursor?.hash ?? null, backfillComplete]
        );
        return inserted;
      });
    },

    async getTonTestnetObservationTarget(organizationId, transactionHash) {
      if (!/^[A-Za-z0-9_+/=-]{16,128}$/.test(transactionHash)) throw new Error("INVALID_TESTNET_OBSERVATION_HASH");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<{ address: string; logical_time: string | null }>(
          `SELECT w.address, o.logical_time
             FROM public.asset_chain_observations AS o
             INNER JOIN public.asset_chain_watch_addresses AS w
               ON w.id = o.watch_address_id AND w.organization_id = o.organization_id
            WHERE o.organization_id = $1 AND o.network = 'ton-testnet'
              AND o.transaction_hash = $2
            LIMIT 1`,
          [organizationId, transactionHash]
        );
        const row = result.rows[0];
        return row?.logical_time ? { address: row.address, logicalTime: row.logical_time } : null;
      });
    },

    async recordTonTestnetObservationCheck(organizationId, transactionHash, result) {
      if (!/^[A-Za-z0-9_+/=-]{16,128}$/.test(transactionHash)) throw new Error("INVALID_TESTNET_OBSERVATION_HASH");
      if (!["provider_seen", "provider_not_found", "provider_unavailable"].includes(result)) throw new Error("INVALID_TESTNET_OBSERVATION_CHECK");
      await withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        await tx.query(
          "SELECT public.record_ton_testnet_observation_check($1, $2, $3)",
          [organizationId, transactionHash, result]
        );
      });
    },

    async recordTonTestnetObservations(organizationId, address, transfers) {
      if (!Array.isArray(transfers) || transfers.length > 100) throw new Error("INVALID_TESTNET_OBSERVATIONS");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<{ inserted_count: number | string }>(
          "SELECT public.record_ton_testnet_observations($1, $2, $3::jsonb) AS inserted_count",
          [organizationId, address, JSON.stringify(transfers)]
        );
        const inserted = Number(result.rows[0]?.inserted_count ?? 0);
        if (!Number.isSafeInteger(inserted) || inserted < 0 || inserted > transfers.length) {
          throw new Error("INVALID_TESTNET_OBSERVATION_RESULT");
        }
        return inserted;
      });
    },

    async listTonTestnetObservations(organizationId, address, limit = 100) {
      const safeLimit = Math.min(100, Math.max(1, Math.trunc(limit)));
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<{
          transaction_hash: string; logical_time: string | null; source_address: string | null;
          destination_address: string; amount_atomic: string | number; block_utime: string | number | null;
          observed_at: Date | string; finality_status: "unverified";
        }>(
          `SELECT o.transaction_hash, o.logical_time, o.source_address, o.destination_address,
                  o.amount_atomic::text AS amount_atomic, o.block_utime, o.observed_at, o.finality_status
             FROM public.asset_chain_observations AS o
             INNER JOIN public.asset_chain_watch_addresses AS w
               ON w.id = o.watch_address_id AND w.organization_id = o.organization_id
            WHERE o.organization_id = $1
              AND ($2::text IS NULL OR w.address = $2)
            ORDER BY o.observed_at DESC, o.transaction_hash
            LIMIT $3`,
          [organizationId, address ?? null, safeLimit]
        );
        return result.rows.map((row) => ({
          transactionHash: row.transaction_hash,
          logicalTime: row.logical_time,
          source: row.source_address,
          destination: row.destination_address,
          amountNano: String(row.amount_atomic),
          timestamp: row.block_utime === null ? null : Number(row.block_utime),
          observedAt: new Date(row.observed_at).toISOString(),
          finalityStatus: row.finality_status
        }));
      });
    },

    async listUserOrganizations(telegramUserId) {
      if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) throw new Error("INVALID_TELEGRAM_USER_ID");
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return sql.transaction(async (tx) => {
        const result = await tx.query<{ organization_id: string; name: string; role: "owner" | "admin" | "accountant" | "viewer"; joined_at: Date | string | null }>(
          "SELECT organization_id, name, role, joined_at FROM public.list_telegram_user_organizations($1)",
          [telegramUserId]
        );
        return result.rows.map((row) => ({
          organizationId: row.organization_id,
          name: row.name,
          role: row.role,
          joinedAt: row.joined_at === null ? null : new Date(row.joined_at).toISOString()
        }));
      });
    },

    async findAppUserIdByAuthSubject(subject, organizationId) {
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<{ id: string }>(
          "SELECT id FROM app_users WHERE auth_subject = $1 LIMIT 1", [subject]
        );
        return result.rows[0]?.id ?? null;
      });
    },

    async findMembershipRole(organizationId, userId) {
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<{ role: "owner" | "admin" | "accountant" | "viewer" }>(
        "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
        [organizationId, userId]
      );
      return result.rows[0]?.role ?? null;
      });
    },

    async updateMemberRole(organizationId, targetUserId, actorUserId, actorRole, role) {
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        // Re-check and lock the actor's membership inside the same transaction.
        // The earlier service-layer authorization may have become stale if the
        // actor was demoted while this request was waiting to write.
        const actor = await tx.query<{ role: "owner" | "admin" | "accountant" | "viewer" }>(
          "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 FOR UPDATE",
          [organizationId, actorUserId]
        );
        if (actor.rows[0]?.role !== actorRole || (actorRole !== "owner" && actorRole !== "admin")) {
          throw new Error("INSUFFICIENT_MEMBER_ROLE");
        }
        const current = await tx.query<{ role: "owner" | "admin" | "accountant" | "viewer" }>(
          "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 FOR UPDATE",
          [organizationId, targetUserId]
        );
        const previousRole = current.rows[0]?.role;
        if (!previousRole || previousRole === "owner") return null;
        // Admins may manage non-admin roles only. They must not be able to
        // promote another member to admin, even if that member is currently
        // an accountant or viewer.
        if (actorRole === "admin" && (previousRole === "admin" || role === "admin")) {
          throw new Error("INSUFFICIENT_MEMBER_ROLE");
        }
        const updated = await tx.query<{ user_id: string; display_name: string | null; email: string | null; role: "owner" | "admin" | "accountant" | "viewer"; joined_at: Date | string | null }>(
          "UPDATE organization_memberships SET role = $3 WHERE organization_id = $1 AND user_id = $2 RETURNING user_id, role, joined_at",
          [organizationId, targetUserId, role]
        );
        const row = updated.rows[0];
        if (!row) return null;
        const user = await tx.query<{ display_name: string | null; email: string | null }>(
          "SELECT display_name, email FROM app_users WHERE id = $1 LIMIT 1", [row.user_id]
        );
        await tx.query(
          "INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata) VALUES ($1, $2, $3, 'member.role_updated', 'membership', $4, jsonb_build_object('previous_role', $5::text, 'new_role', $6::text))",
          [randomUUID(), organizationId, actorUserId, targetUserId, previousRole, role]
        );
        return {
          userId: row.user_id,
          displayName: user.rows[0]?.display_name ?? null,
          email: user.rows[0]?.email ?? null,
          role: row.role,
          joinedAt: row.joined_at === null ? null : new Date(row.joined_at).toISOString()
        };
      });
    },

    async removeMember(organizationId, targetUserId, actorUserId, actorRole) {
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const actor = await tx.query<{ role: "owner" | "admin" | "accountant" | "viewer" }>(
          "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 FOR UPDATE",
          [organizationId, actorUserId]
        );
        if (actor.rows[0]?.role !== actorRole || (actorRole !== "owner" && actorRole !== "admin")) {
          throw new Error("INSUFFICIENT_MEMBER_ROLE");
        }
        const target = await tx.query<{ role: "owner" | "admin" | "accountant" | "viewer" }>(
          "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 FOR UPDATE",
          [organizationId, targetUserId]
        );
        const previousRole = target.rows[0]?.role;
        if (!previousRole || previousRole === "owner") return false;
        if (actorRole === "admin" && previousRole === "admin") throw new Error("INSUFFICIENT_MEMBER_ROLE");
        const removed = await tx.query<{ user_id: string }>(
          "DELETE FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 AND role <> 'owner' RETURNING user_id",
          [organizationId, targetUserId]
        );
        if (!removed.rows[0]) return false;
        await recordAuditEvent(tx, organizationId, actorUserId, "member.removed", "membership", targetUserId);
        return true;
      });
    },

    async createOrganizationInvitation(organizationId, actorUserId, actorRole, role, tokenHash, expiresAt) {
      if (!/^[a-f0-9]{64}$/i.test(tokenHash)) throw new Error("INVALID_INVITATION_TOKEN_HASH");
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const actor = await tx.query<{ role: "owner" | "admin" | "accountant" | "viewer" }>(
          "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 FOR UPDATE",
          [organizationId, actorUserId]
        );
        if (actor.rows[0]?.role !== actorRole || (actorRole !== "owner" && actorRole !== "admin")) {
          throw new Error("INVITATION_PERMISSION_CHANGED");
        }
        if (actorRole === "admin" && role === "admin") throw new Error("INVITATION_ROLE_NOT_ALLOWED");
        // Serialize invitation creation across all admins in this organization
        // without requiring UPDATE privilege on the organizations table.
        await tx.query(
          "SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended($1, 0))",
          [organizationId]
        );
        const active = await tx.query<{ count: string }>(
          "SELECT count(*)::text AS count FROM organization_invitations WHERE organization_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()",
          [organizationId]
        );
        if (Number(active.rows[0]?.count ?? "0") >= 20) throw new Error("INVITATION_LIMIT_REACHED");
        const id = randomUUID();
        const result = await tx.query<{ id: string; role: "admin" | "accountant" | "viewer"; expires_at: Date | string }>(
          "INSERT INTO organization_invitations (id, organization_id, token_hash, role, created_by_user_id, expires_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, role, expires_at",
          [id, organizationId, tokenHash.toLowerCase(), role, actorUserId, expiresAt]
        );
        const row = result.rows[0];
        if (!row) throw new Error("INVITATION_INSERT_FAILED");
        await tx.query(
          "INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata) VALUES ($1, $2, $3, 'member.invitation_created', 'invitation', $4, jsonb_build_object('role', $5::text, 'expires_at', $6::text))",
          [randomUUID(), organizationId, actorUserId, id, role, new Date(row.expires_at).toISOString()]
        );
        return { id: row.id, role: row.role, expiresAt: new Date(row.expires_at).toISOString() };
      });
    },

    async listOrganizationInvitations(organizationId) {
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<{
        id: string; role: "admin" | "accountant" | "viewer";
        created_at: Date | string; expires_at: Date | string;
        accepted_at: Date | string | null; revoked_at: Date | string | null;
      }>(
        "SELECT id, role, created_at, expires_at, accepted_at, revoked_at FROM organization_invitations WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 100",
        [organizationId]
      );
      return result.rows.map((row) => ({
        id: row.id,
        role: row.role,
        createdAt: new Date(row.created_at).toISOString(),
        expiresAt: new Date(row.expires_at).toISOString(),
        status: row.accepted_at !== null ? "accepted" as const
          : row.revoked_at !== null ? "revoked" as const
          : new Date(row.expires_at).getTime() <= Date.now() ? "expired" as const
          : "active" as const
      }));
      });
    },

    async revokeOrganizationInvitation(organizationId, invitationId, actorUserId, actorRole) {
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const actor = await tx.query<{ role: "owner" | "admin" | "accountant" | "viewer" }>(
          "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 FOR UPDATE",
          [organizationId, actorUserId]
        );
        if (actor.rows[0]?.role !== actorRole || (actorRole !== "owner" && actorRole !== "admin")) {
          throw new Error("INVITATION_PERMISSION_CHANGED");
        }
        const current = await tx.query<{ accepted_at: Date | string | null; revoked_at: Date | string | null; expires_at: Date | string }>(
          "SELECT accepted_at, revoked_at, expires_at FROM organization_invitations WHERE organization_id = $1 AND id = $2 FOR UPDATE",
          [organizationId, invitationId]
        );
        const invitation = current.rows[0];
        if (!invitation || invitation.accepted_at !== null || invitation.revoked_at !== null ||
            new Date(invitation.expires_at).getTime() <= Date.now()) return false;
        const updated = await tx.query<{ id: string }>(
          "UPDATE organization_invitations SET revoked_at = now() WHERE organization_id = $1 AND id = $2 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() RETURNING id",
          [organizationId, invitationId]
        );
        if (!updated.rows[0]) return false;
        await tx.query(
          "INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata) VALUES ($1, $2, $3, 'member.invitation_revoked', 'invitation', $4, '{}'::jsonb)",
          [randomUUID(), organizationId, actorUserId, invitationId]
        );
        return true;
      });
    },

    async acceptOrganizationInvitation(telegramUserId, tokenHash) {
      if (!/^[a-f0-9]{64}$/i.test(tokenHash)) return null;
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) throw new Error("INVALID_TELEGRAM_USER_ID");
      return sql.transaction(async (tx) => {
        const result = await tx.query<{ organization_id: string; role: "admin" | "accountant" | "viewer" }>(
          "SELECT organization_id, role FROM public.accept_organization_invitation($1, $2)",
          [telegramUserId, tokenHash.toLowerCase()]
        );
        const row = result.rows[0];
        return row ? { organizationId: row.organization_id, role: row.role } : null;
      });
    },

    async transferOwnership(organizationId, actorUserId, targetUserId) {
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<{ transferred: boolean }>(
          "SELECT public.transfer_organization_ownership($1, $2, $3) AS transferred",
          [organizationId, actorUserId, targetUserId]
        );
        return result.rows[0]?.transferred === true;
      });
    },

    async listMembers(organizationId) {
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<{
        user_id: string; display_name: string | null; email: string | null;
        role: "owner" | "admin" | "accountant" | "viewer"; joined_at: Date | string | null;
      }>(
        "SELECT m.user_id, u.display_name, u.email, m.role, m.joined_at FROM organization_memberships m INNER JOIN app_users u ON u.id = m.user_id WHERE m.organization_id = $1 ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'accountant' THEN 2 ELSE 3 END, m.joined_at ASC NULLS LAST LIMIT 200",
        [organizationId]
      );
      return result.rows.map((row): OrganizationMember => ({
        userId: row.user_id,
        displayName: row.display_name,
        email: row.email,
        role: row.role,
        joinedAt: row.joined_at === null ? null : new Date(row.joined_at).toISOString()
      }));
      });
    },

    async listAuditEvents(organizationId, limit = 100) {
      const safeLimit = Math.min(1000, Math.max(1, Math.trunc(limit)));
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<{
        id: string; actor_user_id: string | null; event_type: string;
        subject_type: string; subject_id: string | null; created_at: Date | string;
      }>(
        "SELECT id, actor_user_id, event_type, subject_type, subject_id, created_at FROM organization_audit_events WHERE organization_id = $1 ORDER BY created_at DESC LIMIT $2",
        [organizationId, safeLimit]
      );
      return result.rows.map((row): OrganizationAuditEvent => ({
        id: row.id,
        actorUserId: row.actor_user_id,
        eventType: row.event_type,
        subjectType: row.subject_type,
        subjectId: row.subject_id,
        createdAt: new Date(row.created_at).toISOString()
      }));
      });
    },

    async listCustomers(organizationId) {
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<CustomerRow>(
        "SELECT id, name, email, created_at FROM business_customers WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 1000",
        [organizationId]
      );
      return result.rows.map(customer);
      });
    },

    async createCustomer(organizationId, createdByUserId, input: NewBusinessCustomer) {
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        await requireActorRole(tx, organizationId, createdByUserId, ["owner", "admin"], "INSUFFICIENT_CUSTOMER_ROLE");
        const result = await tx.query<CustomerRow>(
          "INSERT INTO business_customers (id, organization_id, name, email, created_by_user_id) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, email, created_at",
          [randomUUID(), organizationId, input.name, input.email, createdByUserId]
        ).catch((error: unknown) => {
          if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
            throw new Error("CUSTOMER_EMAIL_CONFLICT");
          }
          throw error;
        });
        const row = result.rows[0];
        if (!row) throw new Error("CUSTOMER_INSERT_FAILED");
        await recordAuditEvent(tx, organizationId, createdByUserId, "customer.created", "customer", row.id);
        return customer(row);
      });
    },

    async updateCustomer(organizationId, actorUserId, customerId, input) {
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        await requireActorRole(tx, organizationId, actorUserId, ["owner", "admin"], "INSUFFICIENT_CUSTOMER_ROLE");
        const result = await tx.query<CustomerRow>(
          "UPDATE business_customers SET name = $3, email = $4, updated_at = now() WHERE organization_id = $1 AND id = $2 RETURNING id, name, email, created_at",
          [organizationId, customerId, input.name, input.email]
        ).catch((error: unknown) => {
          if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
            throw new Error("CUSTOMER_EMAIL_CONFLICT");
          }
          throw error;
        });
        const row = result.rows[0];
        if (!row) return null;
        await recordAuditEvent(tx, organizationId, actorUserId, "customer.updated", "customer", row.id);
        return customer(row);
      });
    },

    async deleteCustomer(organizationId, actorUserId, customerId) {
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        await requireActorRole(tx, organizationId, actorUserId, ["owner", "admin"], "INSUFFICIENT_CUSTOMER_ROLE");
        const current = await tx.query<{ id: string }>(
          "SELECT id FROM business_customers WHERE organization_id = $1 AND id = $2 FOR UPDATE",
          [organizationId, customerId]
        );
        if (!current.rows[0]) return false;
        const linkedInvoices = await tx.query<{ id: string }>(
          "SELECT id FROM business_invoices WHERE organization_id = $1 AND customer_id = $2 LIMIT 1",
          [organizationId, customerId]
        );
        if (linkedInvoices.rows[0]) throw new Error("CUSTOMER_HAS_INVOICES");
        const deleted = await tx.query<{ id: string }>(
          "DELETE FROM business_customers WHERE organization_id = $1 AND id = $2 RETURNING id",
          [organizationId, customerId]
        ).catch((error: unknown) => {
          if (typeof error === "object" && error !== null && "code" in error && error.code === "23503") {
            throw new Error("CUSTOMER_HAS_INVOICES");
          }
          throw error;
        });
        if (!deleted.rows[0]) return false;
        await recordAuditEvent(tx, organizationId, actorUserId, "customer.deleted", "customer", customerId);
        return true;
      });
    },

    async voidInvoice(organizationId, actorUserId, invoiceId) {
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        await requireActorRole(tx, organizationId, actorUserId, ["owner", "admin", "accountant"], "INSUFFICIENT_INVOICE_ROLE");
        const current = await tx.query<{ status: "draft" | "void" }>(
          "SELECT status FROM business_invoices WHERE organization_id = $1 AND id = $2 FOR UPDATE",
          [organizationId, invoiceId]
        );
        if (current.rows[0]?.status !== "draft") return null;
        const updated = await tx.query<InvoiceRow>(
          "UPDATE business_invoices SET status = 'void', updated_at = now() WHERE organization_id = $1 AND id = $2 AND status = 'draft' RETURNING id, customer_id, amount::text AS amount, currency, status, description, due_date::text AS due_date, created_at",
          [organizationId, invoiceId]
        );
        const row = updated.rows[0];
        if (!row) return null;
        await tx.query(
          "INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata) VALUES ($1, $2, $3, 'invoice.voided', 'invoice', $4, '{}'::jsonb)",
          [randomUUID(), organizationId, actorUserId, invoiceId]
        );
        return invoice(row);
      });
    },

    async listInvoices(organizationId) {
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        const result = await tx.query<InvoiceRow>(
        "SELECT id, customer_id, amount::text AS amount, currency, status, description, due_date::text AS due_date, created_at FROM business_invoices WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 1000",
        [organizationId]
      );
      return result.rows.map(invoice);
      });
    },

    async createInvoice(organizationId, createdByUserId, input: NewBusinessInvoice) {
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      return withPostgresOrganizationContext(sql, organizationId, async (tx) => {
        await requireActorRole(tx, organizationId, createdByUserId, ["owner", "admin", "accountant"], "INSUFFICIENT_INVOICE_ROLE");
        const customerExists = await tx.query<{ id: string }>(
          "SELECT id FROM business_customers WHERE id = $1 AND organization_id = $2 LIMIT 1",
          [input.customerId, organizationId]
        );
        if (!customerExists.rows[0]) throw new Error("CUSTOMER_NOT_IN_ORGANIZATION");
        const result = await tx.query<InvoiceRow>(
          "INSERT INTO business_invoices (id, organization_id, customer_id, amount, currency, status, description, due_date, created_by_user_id) VALUES ($1, $2, $3, $4::numeric, $5, 'draft', $6, $7::date, $8) RETURNING id, customer_id, amount::text AS amount, currency, status, description, due_date::text AS due_date, created_at",
          [randomUUID(), organizationId, input.customerId, input.amount, input.currency, input.description ?? null, input.dueDate ?? null, createdByUserId]
        );
        const row = result.rows[0];
        if (!row) throw new Error("INVOICE_INSERT_FAILED");
        await recordAuditEvent(tx, organizationId, createdByUserId, "invoice.created", "invoice", row.id);
        return invoice(row);
      });
    }
  };
}
