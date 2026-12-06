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
  status: "draft" | "void"; description: string | null; created_at: Date | string;
};

function customer(row: CustomerRow): BusinessCustomer {
  return { id: row.id, name: row.name, email: row.email, createdAt: new Date(row.created_at).toISOString() };
}
function invoice(row: InvoiceRow): BusinessInvoice {
  return {
    id: row.id, customerId: row.customer_id, amount: String(row.amount), currency: row.currency,
    status: row.status, description: row.description, createdAt: new Date(row.created_at).toISOString()
  };
}

async function recordAuditEvent(
  tx: SqlExecutor,
  organizationId: string,
  actorUserId: string,
  eventType: "customer.created" | "invoice.created",
  subjectType: "customer" | "invoice",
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
      const authSubject = `telegram:${telegramUserId}`;
      const proposedUserId = `tg_${telegramUserId}`;
      return sql.transaction(async (tx) => {
        const userResult = await tx.query<{ id: string }>(
          "INSERT INTO app_users (id, auth_subject) VALUES ($1, $2) ON CONFLICT (auth_subject) DO UPDATE SET updated_at = now() RETURNING id",
          [proposedUserId, authSubject]
        );
        const userId = userResult.rows[0]?.id;
        if (!userId) throw new Error("APP_USER_UPSERT_FAILED");
        // An invited user already has a legitimate workspace membership.
        // Reuse it instead of creating a personal organization that would
        // immediately outrank the invitation by its newer joined_at timestamp.
        const existingMembership = await tx.query<{ organization_id: string }>(
          "SELECT organization_id FROM organization_memberships WHERE user_id = $1 ORDER BY joined_at DESC NULLS LAST, created_at DESC LIMIT 1",
          [userId]
        );
        const existingOrganizationId = existingMembership.rows[0]?.organization_id;
        if (existingOrganizationId) return { userId, organizationId: existingOrganizationId };

        const organizationId = `org_${userId}`;
        // The user has no existing workspace; bind subsequent organization
        // creation and owner-invariant reads to the new tenant context.
        await setPostgresOrganizationContext(tx, organizationId);
        await tx.query(
          "INSERT INTO organizations (id, name, owner_user_id) VALUES ($1, 'My organization', $2) ON CONFLICT (id) DO NOTHING",
          [organizationId, userId]
        );
        await tx.query(
          "INSERT INTO organization_memberships (organization_id, user_id, role, joined_at) VALUES ($1, $2, 'owner', now()) ON CONFLICT (organization_id, user_id) DO NOTHING",
          [organizationId, userId]
        );
        const owner = await tx.query<{ owner_user_id: string }>(
          "SELECT owner_user_id FROM organizations WHERE id = $1 LIMIT 1", [organizationId]
        );
        const membership = await tx.query<{ role: string }>(
          "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
          [organizationId, userId]
        );
        if (owner.rows[0]?.owner_user_id !== userId || membership.rows[0]?.role !== "owner") {
          throw new Error("DEFAULT_ORGANIZATION_OWNERSHIP_CONFLICT");
        }
        // A newly accepted invitation becomes the active workspace on the next
        // workspace load. Resolve it only through the user's server-side memberships.
        const activeMembership = await tx.query<{ organization_id: string }>(
          "SELECT organization_id FROM organization_memberships WHERE user_id = $1 ORDER BY joined_at DESC NULLS LAST, created_at DESC LIMIT 1",
          [userId]
        );
        const activeOrganizationId = activeMembership.rows[0]?.organization_id;
        if (!activeOrganizationId) throw new Error("ACTIVE_ORGANIZATION_NOT_FOUND");
        return { userId, organizationId: activeOrganizationId };
      });
    },

    async listUserOrganizations(telegramUserId) {
      if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) throw new Error("INVALID_TELEGRAM_USER_ID");
      const result = await sql.query<{ organization_id: string; name: string; role: "owner" | "admin" | "accountant" | "viewer"; joined_at: Date | string | null }>(
        "SELECT o.id AS organization_id, o.name, m.role, m.joined_at FROM app_users u JOIN organization_memberships m ON m.user_id = u.id JOIN organizations o ON o.id = m.organization_id WHERE u.auth_subject = $1 ORDER BY m.joined_at DESC NULLS LAST, o.created_at DESC",
        [`telegram:${telegramUserId}`]
      );
      return result.rows.map((row) => ({ organizationId: row.organization_id, name: row.name, role: row.role, joinedAt: row.joined_at === null ? null : new Date(row.joined_at).toISOString() }));
    },

    async findAppUserIdByAuthSubject(subject) {
      const result = await sql.query<{ id: string }>(
        "SELECT id FROM app_users WHERE auth_subject = $1 LIMIT 1", [subject]
      );
      return result.rows[0]?.id ?? null;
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

    async createOrganizationInvitation(organizationId, actorUserId, actorRole, role, tokenHash, expiresAt) {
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
        // Serialize invitation creation across all admins in this organization so
        // concurrent requests cannot exceed the active-invitation cap.
        await tx.query(
          "SELECT id FROM organizations WHERE id = $1 FOR UPDATE",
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
          [id, organizationId, tokenHash, role, actorUserId, expiresAt]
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
      if (!sql.transaction) throw new Error("POSTGRES_TRANSACTIONS_REQUIRED");
      if (!Number.isSafeInteger(telegramUserId) || telegramUserId <= 0) throw new Error("INVALID_TELEGRAM_USER_ID");
      try {
        return await sql.transaction(async (tx) => {
          const invitation = await tx.query<{ id: string; organization_id: string; role: "admin" | "accountant" | "viewer"; expires_at: Date | string }>(
            "SELECT id, organization_id, role, expires_at FROM organization_invitations WHERE token_hash = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() FOR UPDATE",
            [tokenHash]
          );
          const invite = invitation.rows[0];
          if (!invite) return null;

          // Resolve and lock the one-time token before tenant context exists.
          // From this point onward, all organization-owned reads and writes in
          // this transaction run with the invitation's organization context.
          await setPostgresOrganizationContext(tx, invite.organization_id);

          const userId = `tg_${telegramUserId}`;
          const user = await tx.query<{ id: string }>(
            "INSERT INTO app_users (id, auth_subject) VALUES ($1, $2) ON CONFLICT (auth_subject) DO UPDATE SET updated_at = now() RETURNING id",
            [userId, `telegram:${telegramUserId}`]
          );
          const acceptedUserId = user.rows[0]?.id;
          if (!acceptedUserId) throw new Error("APP_USER_UPSERT_FAILED");
          const membership = await tx.query<{ role: string }>(
            "INSERT INTO organization_memberships (organization_id, user_id, role, invited_by_user_id, joined_at) VALUES ($1, $2, $3, (SELECT created_by_user_id FROM organization_invitations WHERE id = $4), now()) ON CONFLICT (organization_id, user_id) DO NOTHING RETURNING role",
            [invite.organization_id, acceptedUserId, invite.role, invite.id]
          );
          // Roll back the app-user upsert too when this Telegram user is already a member.
          if (!membership.rows[0]) throw new Error("INVITATION_ALREADY_MEMBER");
          await tx.query(
            "UPDATE organization_invitations SET accepted_at = now(), accepted_by_user_id = $2 WHERE id = $1 AND accepted_at IS NULL",
            [invite.id, acceptedUserId]
          );
          await tx.query(
            "INSERT INTO organization_audit_events (id, organization_id, actor_user_id, event_type, subject_type, subject_id, metadata) VALUES ($1, $2, $3, 'member.invitation_accepted', 'membership', $4, jsonb_build_object('role', $5::text))",
            [randomUUID(), invite.organization_id, acceptedUserId, acceptedUserId, invite.role]
          );
          return { organizationId: invite.organization_id, role: invite.role };
        });
      } catch (error) {
        if (error instanceof Error && error.message === "INVITATION_ALREADY_MEMBER") return null;
        throw error;
      }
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
      const safeLimit = Math.min(100, Math.max(1, Math.trunc(limit)));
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
          "UPDATE business_invoices SET status = 'void', updated_at = now() WHERE organization_id = $1 AND id = $2 AND status = 'draft' RETURNING id, customer_id, amount::text AS amount, currency, status, description, created_at",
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
        "SELECT id, customer_id, amount::text AS amount, currency, status, description, created_at FROM business_invoices WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 1000",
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
          "INSERT INTO business_invoices (id, organization_id, customer_id, amount, currency, status, description, created_by_user_id) VALUES ($1, $2, $3, $4::numeric, $5, 'draft', $6, $7) RETURNING id, customer_id, amount::text AS amount, currency, status, description, created_at",
          [randomUUID(), organizationId, input.customerId, input.amount, input.currency, input.description ?? null, createdByUserId]
        );
        const row = result.rows[0];
        if (!row) throw new Error("INVOICE_INSERT_FAILED");
        await recordAuditEvent(tx, organizationId, createdByUserId, "invoice.created", "invoice", row.id);
        return invoice(row);
      });
    }
  };
}
