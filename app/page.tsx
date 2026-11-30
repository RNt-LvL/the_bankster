"use client";

import { useEffect, useState } from "react";
import { TonConnectButton, useTonAddress, useTonWallet } from "@tonconnect/ui-react";

declare global {
  interface Window {
    Telegram?: { WebApp?: { ready: () => void; expand: () => void } };
  }
}

type Mode = "personal" | "business";

export default function Home() {
  const address = useTonAddress();
  const wallet = useTonWallet();
  const [mode, setMode] = useState<Mode>("personal");
  const [active, setActive] = useState("Accounts");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    window.Telegram?.WebApp?.ready();
    window.Telegram?.WebApp?.expand();
  }, []);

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

        <div className="tabs"><button className="tab-active">Balances</button><button onClick={() => setActive("Activity")}>History</button></div>

        <section className="total-card">
          <div><p className="overline">TOTAL ASSETS</p><div className="total-value">— <small>USD</small></div><p className="muted">Live balance will appear after read-only blockchain data is connected.</p></div>
          <div className="quick-actions">
            <button disabled title="Not available in demo">↗ <span>Withdraw</span></button>
            <button disabled title="Not available in demo">＋ <span>Top up</span></button>
            <button disabled title="Not available in demo">⇄ <span>Transfer</span></button>
            {mode === "business" && <button className="primary-action" disabled title="Invoice creation is not connected">＋ <span>Create invoice</span></button>}
          </div>
        </section>

        <div className="content-grid">
          <section className="data-card asset-card">
            <div className="card-heading"><div><span className="card-icon">▣</span><h2>{mode === "personal" ? "My assets" : "Business assets"}</h2></div><span className="count">0 ASSETS</span></div>
            <div className="asset-filters"><span className="filter-active">All</span><span>Stablecoins</span><span>Crypto</span><span className="filter-note">Verified data only</span></div>
            <div className="table-head"><span>ASSET</span><span>BALANCE</span><span>PRICE</span><span>ALLOCATION</span></div>
            <div className="empty-assets"><span className="empty-mark">◇</span><b>No assets to display</b><small>Connect a wallet to load supported assets.</small></div>
          </section>

          <section className="data-card transactions-card">
            <div className="card-heading"><div><span className="card-icon">↔</span><h2>{mode === "personal" ? "Transactions" : "Business activity"}</h2></div><span className="arrow">›</span></div>
            <div className="transaction-head"><span>TYPE</span><span>AMOUNT</span><span>DATE</span></div>
            <div className="empty-transactions"><span className="empty-mark">⌁</span><b>No transactions yet</b><small>Verified activity will appear here.</small></div>
          </section>
        </div>
        <footer className="page-footer"><span>THE BANKSTER</span><span>PRIVATE · BUSINESS · DIGITAL ASSETS</span></footer>
        <p className="safety-note">Prototype only. No funds are held or transferred here. Balances, prices and transaction history are not connected. Never share your recovery phrase or private keys.</p>
      </section>
    </main>
  );
}
