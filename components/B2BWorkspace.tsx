"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Customer = { id: string; name: string; email: string; createdAt: string };
type Invoice = { id: string; customerId: string; amount: string; currency: "USDT" | "TON"; status: "draft" | "void"; description: string | null; createdAt: string };
type Member = { userId: string; displayName: string | null; email: string | null; role: "owner" | "admin" | "accountant" | "viewer"; joinedAt: string | null };
type AuditEvent = { id: string; actorUserId: string | null; eventType: string; subjectType: string; subjectId: string | null; createdAt: string };
type Invitation = { id: string; role: "admin" | "accountant" | "viewer"; createdAt: string; expiresAt: string; status: "active" | "accepted" | "revoked" | "expired" };
type Tab = "customers" | "invoices" | "team" | "activity";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, credentials: "same-origin", cache: "no-store", headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : "request_failed");
  return body as T;
}

function date(value: string | null) {
  return value ? new Date(value).toLocaleDateString() : "—";
}
function messageFor(error: unknown) {
  const code = error instanceof Error ? error.message : "request_failed";
  const messages: Record<string, string> = {
    unauthenticated: "Session expired. Reopen THE BANKSTER in Telegram.",
    forbidden: "Your role does not allow this action.",
    organization_not_found: "Workspace not found or access was removed.",
    customer_email_conflict: "A customer with this email already exists.",
    invalid_customer: "Enter a valid customer name and email.",
    invalid_invoice: "Check the invoice amount, customer and currency.",
    customer_not_found: "Select a customer from this workspace.",
    service_unavailable: "Service temporarily unavailable. No changes were confirmed.",
    invitation_limit_reached: "This workspace has reached its active invitation limit."
  };
  return messages[code] ?? "Something went wrong. Please try again.";
}

export function B2BWorkspace({ organizationId, role }: { organizationId: string; role: Member["role"] }) {
  const [tab, setTab] = useState<Tab>("customers");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [invoiceCustomer, setInvoiceCustomer] = useState("");
  const [invoiceAmount, setInvoiceAmount] = useState("");
  const [invoiceCurrency, setInvoiceCurrency] = useState<"USDT" | "TON">("USDT");
  const [invoiceDescription, setInvoiceDescription] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "accountant" | "viewer">("viewer");
  const [inviteToken, setInviteToken] = useState("");
  const migrationAttempted = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      if (role === "owner" && !migrationAttempted.current) {
        migrationAttempted.current = true;
        try {
          const migration = await api<{ imported: boolean; alreadyCurrent?: boolean }>(
            "/api/b2b/migrate",
            { method: "POST", body: JSON.stringify({ organizationId }) }
          );
          if (migration.imported) setNotice("Legacy workspace data copied and verified in Telegram SQLite; API cutover is still pending.");
        } catch {
          setNotice("Legacy data import is pending; existing workspace remains available.");
        }
      }
      const org = encodeURIComponent(organizationId);
      const [c, i, m, a, inv] = await Promise.all([
        api<{ data: Customer[] }>(`/api/b2b/customers?organizationId=${org}`),
        api<{ data: Invoice[] }>(`/api/b2b/invoices?organizationId=${org}`),
        api<{ data: Member[] }>(`/api/b2b/members?organizationId=${org}`),
        api<{ data: AuditEvent[] }>(`/api/b2b/audit?organizationId=${org}`),
        role === "owner" || role === "admin" ? api<{ data: Invitation[] }>(`/api/b2b/invitations?organizationId=${org}`) : Promise.resolve({ data: [] as Invitation[] })
      ]);
      setCustomers(c.data);
      setInvoices(i.data);
      setMembers(m.data);
      setEvents(a.data);
      setInvitations(inv.data);
      setInvoiceCustomer(c.data[0]?.id ?? "");
    } catch (e) {
      setError(messageFor(e));
    } finally {
      setLoading(false);
    }
  }, [organizationId, role]);

  useEffect(() => { migrationAttempted.current = false; void load(); }, [load]);

  async function importLegacyData() {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await api<{ imported: boolean; alreadyCurrent?: boolean; counts?: Record<string, number> }>(
        "/api/b2b/migrate",
        { method: "POST", body: JSON.stringify({ organizationId }) }
      );
      const total = Object.values(result.counts ?? {}).reduce((sum, value) => sum + value, 0);
      setNotice(result.alreadyCurrent
        ? "Legacy data is already synchronized."
        : "Legacy import verified. " + total + " rows checked across the workspace.");
      await load();
    } catch (e) { setError(messageFor(e)); } finally { setBusy(false); }
  }

  async function submitCustomer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/b2b/customers?organizationId=${encodeURIComponent(organizationId)}`, { method: "POST", body: JSON.stringify({ name: customerName, email: customerEmail }) });
      setCustomerName(""); setCustomerEmail(""); setNotice("Customer added."); await load();
    } catch (e) { setError(messageFor(e)); } finally { setBusy(false); }
  }

  async function submitInvoice(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/b2b/invoices?organizationId=${encodeURIComponent(organizationId)}`, { method: "POST", body: JSON.stringify({ customerId: invoiceCustomer, amount: invoiceAmount, currency: invoiceCurrency, description: invoiceDescription || null }) });
      setInvoiceAmount(""); setInvoiceDescription(""); setNotice("Invoice created as draft."); await load();
    } catch (e) { setError(messageFor(e)); } finally { setBusy(false); }
  }

  async function voidInvoice(invoiceId: string) {
    if (!window.confirm("Void this draft invoice?")) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/b2b/invoices?organizationId=${encodeURIComponent(organizationId)}`, { method: "PATCH", body: JSON.stringify({ invoiceId }) });
      setNotice("Invoice voided."); await load();
    } catch (e) { setError(messageFor(e)); } finally { setBusy(false); }
  }

  async function changeMemberRole(userId: string, nextRole: "admin" | "accountant" | "viewer") {
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`/api/b2b/members?organizationId=${encodeURIComponent(organizationId)}`, { method: "PATCH", body: JSON.stringify({ userId, role: nextRole }) });
      setNotice("Member role updated."); await load();
    } catch (e) { setError(messageFor(e)); } finally { setBusy(false); }
  }

  async function createInvitation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setNotice(""); setInviteToken("");
    try {
      const result = await api<{ data: { token: string } }>("/api/b2b/invitations", { method: "POST", body: JSON.stringify({ organizationId, role: inviteRole }) });
      setInviteToken(result.data.token); setNotice("Invitation created. Copy the token and share it privately."); await load();
    } catch (e) { setError(messageFor(e)); } finally { setBusy(false); }
  }

  async function revokeInvitation(invitationId: string) {
    setBusy(true); setError(""); setNotice("");
    try {
      await api("/api/b2b/invitations", { method: "DELETE", body: JSON.stringify({ organizationId, invitationId }) });
      setNotice("Invitation revoked."); await load();
    } catch (e) { setError(messageFor(e)); } finally { setBusy(false); }
  }

  const canManageCustomers = role === "owner" || role === "admin";
  const canManageInvoices = canManageCustomers || role === "accountant";
  const canManageTeam = canManageCustomers;

  return (
    <section className="b2b-panel">
      <div className="section-title"><h2>Business tools</h2><span>WORKSPACE</span></div>
      {role === "owner" && <button type="button" className="refresh-button" disabled={busy || loading} onClick={() => void importLegacyData()}>IMPORT LEGACY DATA</button>}
      <nav className="b2b-tabs" aria-label="Business sections">
        {(["customers", "invoices", "team", "activity"] as Tab[]).map((item) => <button key={item} type="button" className={tab === item ? "selected" : ""} onClick={() => setTab(item)}>{item === "team" ? "Team" : item[0].toUpperCase() + item.slice(1)}</button>)}
      </nav>
      {error && <p className="workspace-error" role="alert">{error}</p>}
      {notice && <p className="workspace-notice" role="status">{notice}</p>}
      {loading ? <p className="balance-note" role="status">Loading workspace data…</p> : (
        <>
          {tab === "customers" && <>
            {canManageCustomers && <form className="b2b-form" onSubmit={submitCustomer}>
              <h3>Add customer</h3>
              <input aria-label="Customer name" placeholder="Business name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} maxLength={200} required />
              <input aria-label="Customer email" type="email" placeholder="Email address" value={customerEmail} onChange={(e) => setCustomerEmail(e.target.value)} maxLength={320} required />
              <button type="submit" disabled={busy}>ADD CUSTOMER</button>
            </form>}
            <div className="b2b-list">
              {customers.length ? customers.map((customer) => <article className="b2b-row" key={customer.id}><div><b>{customer.name}</b><small>{customer.email}</small></div><time>{date(customer.createdAt)}</time></article>) : <p className="empty compact">No customers yet.</p>}
            </div>
          </>}
          {tab === "invoices" && <>
            {canManageInvoices && customers.length > 0 && <form className="b2b-form" onSubmit={submitInvoice}>
              <h3>Create invoice</h3>
              <select aria-label="Invoice customer" value={invoiceCustomer} onChange={(e) => setInvoiceCustomer(e.target.value)} required>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
              <div className="b2b-inline"><input aria-label="Amount" placeholder="Amount" inputMode="decimal" value={invoiceAmount} onChange={(e) => setInvoiceAmount(e.target.value)} required /><select aria-label="Currency" value={invoiceCurrency} onChange={(e) => setInvoiceCurrency(e.target.value as "USDT" | "TON")}><option value="USDT">USDT</option><option value="TON">TON</option></select></div>
              <input aria-label="Description" placeholder="Description (optional)" value={invoiceDescription} onChange={(e) => setInvoiceDescription(e.target.value)} maxLength={2000} />
              <button type="submit" disabled={busy}>CREATE DRAFT INVOICE</button>
            </form>}
            <div className="b2b-list">
              {invoices.length ? invoices.map((invoice) => <article className="b2b-row" key={invoice.id}><div><b>{invoice.amount} {invoice.currency}</b><small>{customers.find((c) => c.id === invoice.customerId)?.name ?? "Customer"} · {invoice.description || "No description"}</small></div><div className="b2b-row-end"><span className={invoice.status === "draft" ? "status-draft" : "status-void"}>{invoice.status}</span>{invoice.status === "draft" && canManageInvoices && <button type="button" className="mini-button" disabled={busy} onClick={() => voidInvoice(invoice.id)}>VOID</button>}</div></article>) : <p className="empty compact">No invoices yet.</p>}
            </div>
            {canManageInvoices && customers.length === 0 && <p className="balance-note">Add a customer before creating an invoice.</p>}
          </>}
          {tab === "team" && <>
            {canManageTeam && <form className="b2b-form" onSubmit={createInvitation}>
              <h3>Invite a teammate</h3>
              <select aria-label="Invitation role" value={inviteRole} onChange={(e) => setInviteRole(e.target.value as "admin" | "accountant" | "viewer")}><option value="viewer">Viewer</option><option value="accountant">Accountant</option>{role === "owner" && <option value="admin">Admin</option>}</select>
              <button type="submit" disabled={busy}>CREATE INVITATION</button>
              {inviteToken && <div className="invite-token"><small>One-time invitation token — share securely</small><code>{inviteToken}</code><button type="button" onClick={() => navigator.clipboard.writeText(inviteToken)}>COPY TOKEN</button></div>}
            </form>}
            <div className="b2b-list">
              {members.map((member) => <article className="b2b-row" key={member.userId}><div><b>{member.displayName || member.email || "Workspace member"}</b><small>{member.role} · joined {date(member.joinedAt)}</small></div>{canManageTeam && member.role !== "owner" && <select aria-label={"Role for " + (member.displayName || member.email || "member")} disabled={busy || (role === "admin" && member.role === "admin")} value={member.role} onChange={(e) => changeMemberRole(member.userId, e.target.value as "admin" | "accountant" | "viewer")}><option value="viewer">Viewer</option><option value="accountant">Accountant</option>{role === "owner" && <option value="admin">Admin</option>}</select>}</article>)}
            </div>
            {canManageTeam && <div className="b2b-list invitation-list"><h3>Invitations</h3>{invitations.length ? invitations.map((inv) => <article className="b2b-row" key={inv.id}><div><b>{inv.role}</b><small>{inv.status} · expires {date(inv.expiresAt)}</small></div>{inv.status === "active" && <button type="button" className="mini-button" disabled={busy} onClick={() => revokeInvitation(inv.id)}>REVOKE</button>}</article>) : <p className="balance-note">No invitations yet.</p>}</div>}
          </>}
          {tab === "activity" && <div className="b2b-list">{events.length ? events.map((event) => <article className="b2b-row" key={event.id}><div><b>{event.eventType.replaceAll(".", " ")}</b><small>{event.subjectType} · {event.subjectId || "—"}</small></div><time>{date(event.createdAt)}</time></article>) : <p className="empty compact">No business activity yet.</p>}</div>}
        </>
      )}
      <button type="button" className="refresh-button" disabled={loading || busy} onClick={() => void load()}>REFRESH DATA</button>
    </section>
  );
}
