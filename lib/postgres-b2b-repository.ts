import { randomUUID } from "node:crypto";
import type {
  BusinessCustomer,
  BusinessInvoice,
  NewBusinessCustomer,
  NewBusinessInvoice,
  OrganizationDataRepository
} from "./b2b-data.ts";

/** Minimal adapter contract compatible with node-postgres Pool/Client; inject a real driver at the server boundary. */
export interface SqlExecutor {
  query<Row extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<{ rows: Row[] }>;
}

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

/**
 * Parameterized, tenant-scoped PostgreSQL implementation of the B2B repository.
 * The executor must be created server-side from a trusted DATABASE_URL; never pass it to a browser.
 */
export function createPostgresB2BRepository(sql: SqlExecutor): OrganizationDataRepository {
  return {
    async findAppUserIdByAuthSubject(subject) {
      const result = await sql.query<{ id: string }>(
        "SELECT id FROM app_users WHERE auth_subject = $1 LIMIT 1", [subject]
      );
      return result.rows[0]?.id ?? null;
    },

    async findMembershipRole(organizationId, userId) {
      const result = await sql.query<{ role: "owner" | "admin" | "accountant" | "viewer" }>(
        "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
        [organizationId, userId]
      );
      return result.rows[0]?.role ?? null;
    },

    async listCustomers(organizationId) {
      const result = await sql.query<CustomerRow>(
        "SELECT id, name, email, created_at FROM business_customers WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 1000",
        [organizationId]
      );
      return result.rows.map(customer);
    },

    async createCustomer(organizationId, createdByUserId, input: NewBusinessCustomer) {
      const result = await sql.query<CustomerRow>(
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
      return customer(row);
    },

    async listInvoices(organizationId) {
      const result = await sql.query<InvoiceRow>(
        "SELECT id, customer_id, amount::text AS amount, currency, status, description, created_at FROM business_invoices WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 1000",
        [organizationId]
      );
      return result.rows.map(invoice);
    },

    async createInvoice(organizationId, createdByUserId, input: NewBusinessInvoice) {
      const customerExists = await sql.query<{ id: string }>(
        "SELECT id FROM business_customers WHERE id = $1 AND organization_id = $2 LIMIT 1",
        [input.customerId, organizationId]
      );
      if (!customerExists.rows[0]) throw new Error("CUSTOMER_NOT_IN_ORGANIZATION");
      const result = await sql.query<InvoiceRow>(
        "INSERT INTO business_invoices (id, organization_id, customer_id, amount, currency, status, description, created_by_user_id) VALUES ($1, $2, $3, $4::numeric, $5, 'draft', $6, $7) RETURNING id, customer_id, amount::text AS amount, currency, status, description, created_at",
        [randomUUID(), organizationId, input.customerId, input.amount, input.currency, input.description ?? null, createdByUserId]
      );
      const row = result.rows[0];
      if (!row) throw new Error("INVOICE_INSERT_FAILED");
      return invoice(row);
    }
  };
}
