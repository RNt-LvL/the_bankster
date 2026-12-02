"use client";

import { useEffect, useRef, useState } from "react";
import { TonConnectButton, useTonAddress, useTonWallet } from "@tonconnect/ui-react";
import { buildCsv } from "../lib/csv.ts";

type Mode = "personal" | "business";
type TonTransaction = {
  hash: string | null;
  timestamp: number | null;
  incomingNano: string;
  incomingFrom: string | null;
  outgoing: Array<{ nano: string; destination: string | null }>;
};
type TonAccount = { balanceNano: string; priceUsd: number | null; usdtBalance: string | null; usdtPriceUsd: number | null; transactions: TonTransaction[]; fetchedAt: string };
type DemoCustomer = { id: string; name: string; email: string };
type DemoInvoice = { id: string; customer: string; amount: number; currency: string; createdAt: string; status: "Draft" };
const DEMO_STORAGE_KEY = "the-bankster-b2b-demo-v1";

export default function Home() {
  const address = useTonAddress();
  const wallet = useTonWallet();
  const [mode, setMode] = useState<Mode>("personal");
  const [active, setActive] = useState("Accounts");
  const [copied, setCopied] = useState(false);
  const [tonAccount, setTonAccount] = useState<TonAccount | null>(null);
  const [tonError, setTonError] = useState("");
  const [tonLoading, setTonLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [demoCustomers, setDemoCustomers] = useState<DemoCustomer[]>([]);
  const [demoInvoices, setDemoInvoices] = useState<DemoInvoice[]>([]);
  const [demoLoaded, setDemoLoaded] = useState(false);
  const [storageReady, setStorageReady] = useState(false);
  const [storageWarning, setStorageWarning] = useState("");
  const [backupMessage, setBackupMessage] = useState("");
  const backupInputRef = useRef<HTMLInputElement>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [invoiceCustomer, setInvoiceCustomer] = useState("");
  const [invoiceAmount, setInvoiceAmount] = useState("");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(DEMO_STORAGE_KEY);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (!parsed || typeof parsed !== "object") throw new Error("Saved workspace data is invalid.");
        const data = parsed as { customers?: unknown; invoices?: unknown };
        if (!Array.isArray(data.customers) || !Array.isArray(data.invoices)) {
          throw new Error("Saved workspace data is incomplete. Import a backup to recover it.");
        }
        const customers = data.customers as DemoCustomer[];
        const invoices = data.invoices as DemoInvoice[];
        const validCustomers = customers.every((item) => item && typeof item.id === "string" && typeof item.name === "string" && typeof item.email === "string");
        const validInvoices = invoices.every((item) => item && typeof item.id === "string" && typeof item.customer === "string" && typeof item.amount === "number" && Number.isFinite(item.amount) && item.amount > 0 && item.currency === "USDT" && typeof item.createdAt === "string" && !Number.isNaN(Date.parse(item.createdAt)) && item.status === "Draft");
        if (!validCustomers || !validInvoices) throw new Error("Saved workspace data failed validation. Import a backup to recover it.");
        setDemoCustomers(customers);
        setDemoInvoices(invoices);
      }
      setStorageReady(true);
    } catch (error) {
      setStorageWarning(error instanceof Error ? error.message : "Could not read browser storage. Import a backup to recover your records.");
    }
    setDemoLoaded(true);
  }, []);

  useEffect(() => {
    if (!demoLoaded || !storageReady) return;
    try {
      window.localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify({ customers: demoCustomers, invoices: demoInvoices }));
      setStorageWarning("");
    } catch {
      setStorageWarning("Browser storage is unavailable or full. Your latest changes may not be saved; export a backup now.");
    }
  }, [demoCustomers, demoInvoices, demoLoaded, storageReady]);

  function downloadCsv(filename: string, rows: Array<Array<string | number>>) {
    const blob = new Blob([buildCsv(rows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  function exportCustomers() {
    downloadCsv("the-bankster-customers.csv", [
      ["Customer name", "Email"],
      ...demoCustomers.map((customer) => [customer.name, customer.email])
    ]);
  }

  function exportInvoices() {
    downloadCsv("the-bankster-draft-invoices.csv", [
      ["Customer", "Amount", "Currency", "Status", "Created at"],
      ...demoInvoices.map((invoice) => [invoice.customer, invoice.amount, invoice.currency, invoice.status, invoice.createdAt])
    ]);
  }

  function exportWorkspaceBackup() {
    const backup = {
      format: "the-bankster-b2b-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      customers: demoCustomers,
      invoices: demoInvoices,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `the-bankster-b2b-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    setBackupMessage("Backup exported. Keep this file somewhere safe.");
  }

  async function importWorkspaceBackup(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      setBackupMessage("Backup file is too large (maximum 2 MB).");
      return;
    }
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object") throw new Error("Invalid backup file.");
      const data = parsed as { format?: unknown; version?: unknown; customers?: unknown; invoices?: unknown };
      if (data.format !== "the-bankster-b2b-backup" || data.version !== 1 ||
          !Array.isArray(data.customers) || !Array.isArray(data.invoices)) {
        throw new Error("This is not a supported THE BANKSTER backup.");
      }
      const customers = data.customers as DemoCustomer[];
      const invoices = data.invoices as DemoInvoice[];
      const validCustomers = customers.every((item) => item && typeof item.id === "string" &&
        typeof item.name === "string" && typeof item.email === "string");
      const validInvoices = invoices.every((item) => item && typeof item.id === "string" &&
        typeof item.customer === "string" && typeof item.amount === "number" &&
        Number.isFinite(item.amount) && item.amount > 0 && item.currency === "USDT" &&
        typeof item.createdAt === "string" && !Number.isNaN(Date.parse(item.createdAt)) && item.status === "Draft");
      if (!validCustomers || !validInvoices || customers.length > 10000 || invoices.length > 10000) {
        throw new Error("Backup data failed validation. Your current records were not changed.");
      }
      if (new Set(customers.map((item) => item.id)).size !== customers.length ||
          new Set(invoices.map((item) => item.id)).size !== invoices.length) {
        throw new Error("Backup contains duplicate record IDs. Your current records were not changed.");
      }
      if (!window.confirm(`Restore ${customers.length} customers and ${invoices.length} draft invoices? This replaces the records currently saved in this browser.`)) return;
      const restored = JSON.stringify({ customers, invoices });
      try {
        window.localStorage.setItem(DEMO_STORAGE_KEY, restored);
      } catch {
        throw new Error("Could not save this backup in browser storage (it may be full). Your current records were not changed.");
      }
      setDemoCustomers(customers);
      setDemoInvoices(invoices);
      setStorageReady(true);
      setStorageWarning("");
      setBackupMessage("Backup restored in this browser. Export a fresh copy after making changes.");
    } catch (error) {
      setBackupMessage(error instanceof Error ? error.message : "Could not read this backup file.");
    }
  }

  function addDemoCustomer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = customerName.trim(), email = customerEmail.trim();
    if (!name || !email) return;
    setDemoCustomers((items) => [...items, { id: crypto.randomUUID(), name, email }]);
    setCustomerName(""); setCustomerEmail("");
  }

  function addDemoInvoice(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(invoiceAmount);
    if (!invoiceCustomer || !Number.isFinite(amount) || amount <= 0) return;
    setDemoInvoices((items) => [...items, { id: crypto.randomUUID(), customer: invoiceCustomer, amount, currency: "USDT", createdAt: new Date().toISOString(), status: "Draft" }]);
    setInvoiceAmount("");
  }

  useEffect(() => {
    window.Telegram?.WebApp?.ready();
    window.Telegram?.WebApp?.expand();
  }, []);

  useEffect(() => {
    if (!address) {
      setTonAccount(null);
      setTonError("");
      setTonLoading(false);
      return;
    }
    const controller = new AbortController();
    // Clear the previous wallet immediately so balances never flash across accounts.
    setTonAccount(null);
    setTonLoading(true);
    setTonError("");
    fetch(`/api/ton/account?address=${encodeURIComponent(address)}`, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "TON data is unavailable.");
        return data as TonAccount;
      })
      .then(setTonAccount)
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setTonAccount(null);
          setTonError(error instanceof Error ? error.message : "Could not load TON data.");
        }
      })
      .finally(() => { if (!controller.signal.aborted) setTonLoading(false); });
    return () => controller.abort();
  }, [address, refreshKey]);

  const tonAmount = tonAccount ? Number(tonAccount.balanceNano) / 1_000_000_000 : null;
  const tonBalance = tonAmount === null
    ? null
    : tonAmount.toLocaleString("en-US", { maximumFractionDigits: 4 });
  const tonValueUsd = tonAmount !== null && tonAccount?.priceUsd !== null && tonAccount?.priceUsd !== undefined
    ? tonAmount * tonAccount.priceUsd
    : null;
  const usdtAmount = tonAccount?.usdtBalance !== null && tonAccount?.usdtBalance !== undefined
    ? Number(BigInt(tonAccount.usdtBalance)) / 1_000_000 : null;
  const usdtValueUsd = usdtAmount !== null && tonAccount?.usdtPriceUsd !== null && tonAccount?.usdtPriceUsd !== undefined
    ? usdtAmount * tonAccount.usdtPriceUsd : null;
  const totalValueUsd = tonValueUsd !== null || usdtValueUsd !== null
    ? (tonValueUsd ?? 0) + (usdtValueUsd ?? 0) : null;
  const formatUsd = (value: number) => value.toLocaleString("en-US", {
    style: "currency", currency: "USD", maximumFractionDigits: 2
  });

  function formatTransactionDate(timestamp: number | null) {
    return timestamp
      ? new Date(timestamp * 1000).toLocaleString()
      : "Date unavailable";
  }

  async function copyAddress() {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  const nav = mode === "personal"
    ? ["Home", "Analytics", "Accounts", "Cards", "Activity", "Settings"]
    : ["Overview", "Analytics", "Accounts", "Invoices", "Customers", "Team", "Settings"];

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <a className="logo" href="#" aria-label="The Bankster home">
          <span className="logo-symbol">B</span>
          <span className="logo-type"><small>THE</small><b>BANKSTER</b></span>
        </a>
        <div className="workspace">
          <div className="avatar">{mode === "personal" ? "ME" : "CO"}</div>
          <div><b>{mode === "personal" ? "Personal account" : "Demo business"}</b><small>{mode === "personal" ? "Private workspace" : "Business workspace"}</small></div>
        </div>
        <div className="mode-switch" aria-label="Account type">
          <button className={mode === "personal" ? "selected" : ""} onClick={() => { setMode("personal"); setActive("Accounts"); }}>B2C</button>
          <button className={mode === "business" ? "selected" : ""} onClick={() => { setMode("business"); setActive("Accounts"); }}>B2B</button>
        </div>
        <p className="nav-label">WORKSPACE</p>
        <nav className="nav-list">
          {nav.map((item) => (
            <button key={item} className={active === item ? "nav-item active" : "nav-item"} onClick={() => setActive(item)}>
              <span className="nav-icon">{({Home:"⌂",Overview:"⌂",Analytics:"▥",Accounts:"◎",Cards:"▤",Activity:"↔",Invoices:"▧",Customers:"♙",Team:"♧",Settings:"⚙"} as Record<string,string>)[item]}</span>{item}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="language">EN <span>⌄</span></div>
          <div className="profile"><div className="profile-avatar">{address ? address.slice(2,4).toUpperCase() : "G"}</div><div><b>{address ? "Connected wallet" : "Guest account"}</b><small>{address ? address.slice(0,6)+"…"+address.slice(-5) : "Preview workspace"}</small></div></div>
          {address && <button className="copy-address" onClick={copyAddress}>{copied ? "Address copied" : "Copy wallet address"}</button>}
        </div>
      </aside>

      <section className="main-panel">
        <header className="mobile-header">
          <a className="logo dark-logo" href="#"><span className="logo-symbol">B</span><span className="logo-type"><small>THE</small><b>BANKSTER</b></span></a>
          <span className="preview-tag">DEMO</span>
        </header>
        <div className="page-heading">
          <div><p className="overline">{mode === "personal" ? "PERSONAL FINANCE" : "BUSINESS FINANCE"}</p><h1>{active} <span>/</span> <small>{mode === "personal" ? "Primary Account" : "Company Account"}</small></h1></div>
          <div className="heading-right"><span className="demo-pill"><i /> DEMO MODE</span><div className="connect"><TonConnectButton /></div></div>
        </div>

        <div className="tabs"><button className={active !== "Activity" ? "tab-active" : ""} onClick={() => setActive("Accounts")}>Balances</button><button className={active === "Activity" ? "tab-active" : ""} onClick={() => setActive("Activity")}>History</button></div>
        {mode === "business" && storageWarning && <p className="demo-disclaimer" role="alert">{storageWarning}</p>}

        <section className="total-card">
          <div><p className="overline">{mode === "personal" ? "TOTAL WALLET ASSETS" : "CONNECTED WALLET BALANCE · DEMO"}</p><div className="total-value">{tonBalance ?? "—"} <small>TON</small></div>{totalValueUsd !== null && <p className="usd-estimate">≈ {formatUsd(totalValueUsd)} estimated portfolio value</p>}<p className="muted">{mode === "business" ? "Demo only — this is the connected wallet, not a company treasury." : tonLoading ? "Loading verified on-chain balance…" : tonError || (address ? "Read-only data from TON mainnet." : "Connect a wallet to load your on-chain balance.")}</p></div>
          <div className="quick-actions">
            <button disabled title="Not available in demo">↗ <span>Withdraw</span></button>
            <button disabled title="Not available in demo">＋ <span>Top up</span></button>
            <button disabled title="Not available in demo">⇄ <span>Transfer</span></button>
            {mode === "business" && <button className="primary-action" disabled title="Invoice creation is not connected">＋ <span>Create invoice</span></button>}
          </div>
        </section>

        {mode === "business" && active === "Overview" && <section className="business-overview">
          <div className="business-overview-heading"><div><p className="overline">BUSINESS WORKSPACE</p><h2>Company operations</h2></div><div className="demo-heading-actions"><span className="setup-status">LOCAL DEMO</span><button type="button" className="export-button" onClick={exportWorkspaceBackup}>Backup ↓</button><button type="button" className="export-button" onClick={() => backupInputRef.current?.click()}>Restore ↑</button><input ref={backupInputRef} type="file" accept="application/json,.json" onChange={importWorkspaceBackup} hidden /></div></div>
          <div className="business-metrics">
            <div><small>DRAFT INVOICES</small><b>{demoInvoices.length}</b><span>Saved in this browser</span></div>
            <div><small>CUSTOMERS</small><b>{demoCustomers.length}</b><span>Local demo records</span></div>
            <div><small>PAYMENT VOLUME</small><b>—</b><span>No payment processor connected</span></div>
          </div>
          <p className="business-note">This workspace is a product preview. Customer records and draft invoices are stored only in this browser. Use Backup to save both lists into one JSON file and Restore to load that file on this or another device. No business backend or payment processing is connected.</p>{(storageWarning || backupMessage) && <p className="demo-disclaimer" role="status">{storageWarning || backupMessage}</p>}
        </section>}
        {(active === "Accounts" || active === "Home" || active === "Overview") && <div className="content-grid">
          <section className="data-card asset-card">
            <div className="card-heading"><div><span className="card-icon">▣</span><h2>{mode === "personal" ? "My assets" : "Connected wallet"}</h2></div><div className="asset-card-actions"><span className="count">{tonAccount ? (usdtAmount !== null ? "2 ASSETS" : "1 ASSET") : "0 ASSETS"}</span>{address && <button className="refresh-button" onClick={() => setRefreshKey((key) => key + 1)} disabled={tonLoading}>{tonLoading ? "Refreshing…" : "Refresh ↻"}</button>}</div></div>
            <div className="asset-filters"><span className="filter-active">All</span><span>Stablecoins</span><span>Crypto</span><span className="filter-note">Verified data only</span></div>
            <div className="table-head"><span>ASSET</span><span>BALANCE</span><span>PRICE</span><span>ALLOCATION</span></div>
            {tonAccount ? <div className="asset-rows"><div className="asset-live-row"><span><b>Toncoin</b><small>TON · TON mainnet</small></span><b>{tonBalance} TON</b><small>{tonAccount.priceUsd !== null ? `${formatUsd(tonAccount.priceUsd)} / TON` : "Market price unavailable"}</small><small>{tonValueUsd !== null ? `${formatUsd(tonValueUsd)} estimated value` : "USD value unavailable"}</small></div>{usdtAmount !== null && <div className="asset-live-row"><span><b>Tether USD</b><small>USDT · verified TON jetton</small></span><b>{usdtAmount.toLocaleString("en-US",{maximumFractionDigits:2})} USDT</b><small>{tonAccount.usdtPriceUsd !== null ? `${formatUsd(tonAccount.usdtPriceUsd)} / USDT` : "Market price unavailable"}</small><small>{usdtValueUsd !== null ? `${formatUsd(usdtValueUsd)} estimated value` : usdtAmount === 0 ? "No USDT held in this wallet" : "USD value unavailable"}</small></div>}{tonAccount.usdtBalance === null && <div className="asset-live-row"><span><b>Tether USD</b><small>USDT · TON mainnet</small></span><b>Unavailable</b><small>Jetton data provider did not return a verified balance.</small><small>Retry later</small></div>}</div> : <div className="empty-assets"><span className="empty-mark">◇</span><b>{tonLoading ? "Loading wallet data" : "No verified assets to display"}</b><small>{tonError || "Connect a wallet to load supported assets."}</small></div>}
          </section>

          <section className="data-card transactions-card">
            <div className="card-heading"><div><span className="card-icon">↔</span><h2>{mode === "personal" ? "Transactions" : "Wallet activity"}</h2></div><span className="arrow">›</span></div>
            <div className="transaction-head"><span>TYPE</span><span>AMOUNT</span><span>DATE</span></div>
            {tonAccount?.transactions.length ? <div className="live-transactions">{tonAccount.transactions.map((tx, index) => <div className="live-transaction" key={tx.hash ?? index}><span><b>{tx.outgoing.length ? "Outgoing" : "Incoming"}</b><small>{formatTransactionDate(tx.timestamp)}</small></span><span>{tx.outgoing.length ? `−${(Number(tx.outgoing.reduce((sum, item) => sum + BigInt(item.nano || "0"), 0n)) / 1_000_000_000).toLocaleString("en-US", { maximumFractionDigits: 4 })} TON` : `+${(Number(BigInt(tx.incomingNano || "0")) / 1_000_000_000).toLocaleString("en-US", { maximumFractionDigits: 4 })} TON`}</span><a href={tx.hash ? `https://tonviewer.com/transaction/${tx.hash}` : undefined} target="_blank" rel="noreferrer">{tx.hash ? "View ↗" : "—"}</a></div>)}</div> : <div className="empty-transactions"><span className="empty-mark">⌁</span><b>{tonLoading ? "Loading activity" : "No verified transactions"}</b><small>{tonError || (address ? "No recent transactions returned by TON." : "Connect a wallet to view on-chain activity.")}</small></div>}
          </section>
        </div>}
        {active === "Activity" && <section className="data-card activity-page">
          <div className="card-heading"><div><span className="card-icon">↔</span><h2>Recent transactions</h2></div><span className="count">TON MAINNET</span></div>
          <div className="transaction-head"><span>TYPE</span><span>AMOUNT</span><span>DATE</span></div>
          {tonAccount?.transactions.length ? <div className="live-transactions">{tonAccount.transactions.map((tx, index) => <div className="live-transaction" key={tx.hash ?? index}><span><b>{tx.outgoing.length ? "Outgoing" : "Incoming"}</b><small>{formatTransactionDate(tx.timestamp)}</small></span><span>{tx.outgoing.length ? `−${(Number(tx.outgoing.reduce((sum, item) => sum + BigInt(item.nano || "0"), 0n)) / 1_000_000_000).toLocaleString("en-US", { maximumFractionDigits: 4 })} TON` : `+${(Number(BigInt(tx.incomingNano || "0")) / 1_000_000_000).toLocaleString("en-US", { maximumFractionDigits: 4 })} TON`}</span><a href={tx.hash ? `https://tonviewer.com/transaction/${tx.hash}` : undefined} target="_blank" rel="noreferrer">{tx.hash ? "View ↗" : "—"}</a></div>)}</div> : <div className="empty-transactions"><span className="empty-mark">⌁</span><b>{tonLoading ? "Loading activity" : "No verified transactions"}</b><small>{tonError || (address ? "No recent transactions returned by TON." : "Connect a wallet to view on-chain activity.")}</small></div>}
        </section>}
        {mode === "business" && active === "Customers" && <section className="data-card workspace-placeholder">
          <div className="card-heading"><div><span className="card-icon">♙</span><h2>Customers</h2></div><div className="demo-heading-actions"><span className="count">LOCAL DEMO</span><button type="button" className="export-button" onClick={exportCustomers} disabled={!demoCustomers.length}>Export CSV ↓</button></div></div>
          <form className="demo-form" onSubmit={addDemoCustomer}>
            <label>Customer name<input value={customerName} onChange={(event) => setCustomerName(event.target.value)} placeholder="Company or person" maxLength={80} required /></label>
            <label>Email address<input type="email" value={customerEmail} onChange={(event) => setCustomerEmail(event.target.value)} placeholder="name@example.com" maxLength={120} required /></label>
            <button type="submit">＋ Add customer</button>
          </form>
          <div className="demo-records">{demoCustomers.length ? demoCustomers.map((customer) => <div className="demo-record" key={customer.id}><span><b>{customer.name}</b><small>{customer.email}</small></span><button type="button" onClick={() => setDemoCustomers((items) => items.filter((item) => item.id !== customer.id))}>Remove</button></div>) : <div className="empty-transactions"><b>No customers added</b><small>Add a sample customer. Data stays in this browser only.</small></div>}</div>
          <p className="demo-disclaimer">Demo only. Customer details are stored in this browser, not uploaded to a server or shared with a team.</p>
        </section>}
        {mode === "business" && active === "Invoices" && <section className="data-card workspace-placeholder">
          <div className="card-heading"><div><span className="card-icon">▧</span><h2>Invoices</h2></div><div className="demo-heading-actions"><span className="count">DRAFTS ONLY</span><button type="button" className="export-button" onClick={exportInvoices} disabled={!demoInvoices.length}>Export CSV ↓</button></div></div>
          <form className="demo-form" onSubmit={addDemoInvoice}>
            <label>Customer<select value={invoiceCustomer} onChange={(event) => setInvoiceCustomer(event.target.value)} required><option value="">Choose customer</option>{demoCustomers.map((customer) => <option key={customer.id} value={customer.name}>{customer.name}</option>)}</select></label>
            <label>Amount (USDT)<input type="number" min="0.01" step="0.01" value={invoiceAmount} onChange={(event) => setInvoiceAmount(event.target.value)} placeholder="100.00" required /></label>
            <button type="submit" disabled={!demoCustomers.length}>＋ Create draft</button>
          </form>
          <div className="demo-records">{demoInvoices.length ? demoInvoices.map((invoice) => <div className="demo-record" key={invoice.id}><span><b>{invoice.customer}</b><small>{new Date(invoice.createdAt).toLocaleDateString()} · {invoice.status}</small></span><strong>{invoice.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {invoice.currency}</strong><button type="button" onClick={() => setDemoInvoices((items) => items.filter((item) => item.id !== invoice.id))}>Remove</button></div>) : <div className="empty-transactions"><b>No draft invoices</b><small>Add a customer first, then create a local draft.</small></div>}</div>
          <p className="demo-disclaimer">Drafts only. No invoice is sent, no payment link is generated, and no funds are collected. Data stays in this browser.</p>
        </section>}
        {active !== "Accounts" && active !== "Home" && active !== "Overview" && active !== "Activity" && active !== "Customers" && active !== "Invoices" && <section className="data-card workspace-placeholder">
          <div className="card-heading"><div><span className="card-icon">{active === "Analytics" ? "▥" : active === "Settings" ? "⚙" : "◇"}</span><h2>{active}</h2></div><span className="count">NOT CONNECTED</span></div>
          <div className="placeholder-content"><span className="empty-mark">◇</span><b>{active} is not connected yet</b><p>{active === "Analytics" ? "Verified reporting will appear here when the required account and transaction data sources are connected." : active === "Cards" ? "Card issuing and card transaction services are not integrated in this preview." : active === "Invoices" ? "Business invoicing is not connected. No invoices can be created or paid here." : active === "Customers" ? "Customer records and a secure business database have not been connected." : active === "Team" ? "Business users, invitations and role permissions are not configured yet." : "Account preferences and security controls will be added when the authenticated account service is available."}</p></div>
        </section>}
        <footer className="page-footer"><span>THE BANKSTER</span><span>PRIVATE · BUSINESS · DIGITAL ASSETS</span></footer>
        <p className="safety-note">Read-only TON wallet preview. This app does not hold or transfer funds. TON balance and activity come from TON mainnet; USD estimates use public market-data providers and may be delayed or unavailable. USDT is recognized only by its verified master contract; other tokens are not yet integrated. Never share your recovery phrase or private keys.</p><p className="price-attribution">TON/USD pricing may use CoinGecko, Coinbase or Kraken.</p>
      </section>
    </main>
  );
}
