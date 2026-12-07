"use client";

import { useEffect, useRef, useState } from "react";
import { TonConnectButton, useTonAddress, useTonWallet } from "@tonconnect/ui-react";
import { B2BWorkspace } from "../components/B2BWorkspace";

type Organization = {
  organizationId: string;
  name: string;
  role: "owner" | "admin" | "accountant" | "viewer";
  joinedAt: string | null;
};

type BootstrapResult = {
  authenticated: boolean;
  needsTelegram?: boolean;
  organizations?: Organization[];
  error?: string;
};

type TelegramWebApp = {
  initData: string;
  ready: () => void;
  expand: () => void;
  colorScheme?: string;
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const code = typeof body?.error === "string" ? body.error : "request_failed";
    throw new Error(code);
  }
  return body as T;
}

async function initializeTelegramWorkspace(): Promise<BootstrapResult> {
  const sessionResponse = await fetch("/api/auth/session", {
    credentials: "same-origin",
    cache: "no-store"
  });
  const session = await readJson<{ authenticated: boolean }>(sessionResponse);

  if (!session.authenticated) {
    const initData = window.Telegram?.WebApp?.initData;
    if (!initData) return { authenticated: false, needsTelegram: true };

    const authResponse = await fetch("/api/auth/telegram", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData })
    });
    await readJson<{ authenticated: boolean }>(authResponse);
  }

  let organizationsResponse = await fetch("/api/b2b/organizations", {
    credentials: "same-origin",
    cache: "no-store"
  });
  let organizations = await readJson<{ data: Organization[] }>(organizationsResponse);

  if (organizations.data.length === 0) {
    const workspaceResponse = await fetch("/api/b2b/workspace", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store"
    });
    await readJson<{ organizationId: string }>(workspaceResponse);
    organizationsResponse = await fetch("/api/b2b/organizations", {
      credentials: "same-origin",
      cache: "no-store"
    });
    organizations = await readJson<{ data: Organization[] }>(organizationsResponse);
  }

  return { authenticated: true, organizations: organizations.data };
}

const errorText: Record<string, string> = {
  session_store_unavailable: "The sign-in service is temporarily unavailable. Please try again.",
  service_unavailable: "The database is temporarily unavailable. Your data has not been changed.",
  "Telegram authentication data is invalid or expired.": "Telegram sign-in expired. Close and reopen the Mini App.",
  "Telegram authentication data has already been used.": "This Telegram sign-in was already used. Reopen the Mini App to refresh it.",
  request_failed: "Something went wrong. Please try again."
};

export default function Home() {
  const address = useTonAddress();
  const wallet = useTonWallet();
  const [copied, setCopied] = useState(false);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState("");
  const [needsTelegram, setNeedsTelegram] = useState(false);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [selectedOrganizationId, setSelectedOrganizationId] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const initialization = useRef<Promise<BootstrapResult> | null>(null);

  useEffect(() => {
    window.Telegram?.WebApp?.ready();
    window.Telegram?.WebApp?.expand();

    // Reuse the same promise across React Strict Mode's development effect replay.
    if (!initialization.current) initialization.current = initializeTelegramWorkspace();
    initialization.current.then((result) => {
      setNeedsTelegram(Boolean(result.needsTelegram));
      setOrganizations(result.organizations ?? []);
      setSelectedOrganizationId(result.organizations?.[0]?.organizationId ?? "");
      setAuthLoading(false);
    }).catch((error: unknown) => {
      const code = error instanceof Error ? error.message : "request_failed";
      setAuthError(errorText[code] ?? "Sign-in could not be completed. Please reopen the Mini App and try again.");
      setAuthLoading(false);
    });
  }, []);

  async function retrySignIn() {
    setAuthLoading(true);
    setAuthError("");
    setNeedsTelegram(false);
    initialization.current = initializeTelegramWorkspace();
    try {
      const result = await initialization.current;
      setNeedsTelegram(Boolean(result.needsTelegram));
      setOrganizations(result.organizations ?? []);
      setSelectedOrganizationId(result.organizations?.[0]?.organizationId ?? "");
    } catch (error) {
      const code = error instanceof Error ? error.message : "request_failed";
      setAuthError(errorText[code] ?? "Sign-in could not be completed. Please reopen the Mini App and try again.");
    } finally {
      setAuthLoading(false);
    }
  }

  async function signOut() {
    setSigningOut(true);
    setAuthError("");
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store"
      });
      await readJson<{ authenticated: boolean }>(response);
      setOrganizations([]);
      setSelectedOrganizationId("");
      setNeedsTelegram(true);
    } catch {
      setAuthError("Could not securely sign out right now. Please try again.");
    } finally {
      setSigningOut(false);
    }
  }

  async function copyAddress() {
    if (!address) return;
    await navigator.clipboard.writeText(address);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  const selectedOrganization = organizations.find((item) => item.organizationId === selectedOrganizationId);

  return (
    <main className="shell">
      <header className="topbar">
        <div className="brand"><span className="brand-mark">b.</span><span>the bankster</span></div>
        <span className="network"><i /> TON NETWORK</span>
      </header>

      <section className="hero">
        <p className="eyebrow">YOUR FINANCIAL WORKSPACE</p>
        <h1>Money, <em>your</em> rules.</h1>
        <p className="sub">A secure workspace for your business and digital assets.</p>
      </section>

      <section className="balance-card" aria-labelledby="workspace-title">
        <div className="card-head">
          <span id="workspace-title">Business workspace</span>
          <span className="live-pill">{authLoading ? "CONNECTING" : selectedOrganization ? "SECURE SESSION" : "SIGN-IN REQUIRED"}</span>
        </div>
        {authLoading ? (
          <div className="balance-note" role="status">Checking your Telegram session…</div>
        ) : selectedOrganization ? (
          <>
            <div className="balance" style={{ fontSize: "clamp(1.6rem, 6vw, 2.4rem)" }}>{selectedOrganization.name}</div>
            <div className="balance-note">Signed in with Telegram · {selectedOrganization.role}</div>
            {organizations.length > 1 && (
              <label className="workspace-select">
                <span>Switch workspace</span>
                <select value={selectedOrganizationId} onChange={(event) => setSelectedOrganizationId(event.target.value)}>
                  {organizations.map((organization) => (
                    <option key={organization.organizationId} value={organization.organizationId}>
                      {organization.name} · {organization.role}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button className="address" type="button" onClick={signOut} disabled={signingOut}>
              {signingOut ? "SIGNING OUT…" : "SIGN OUT"}
            </button>
          </>
        ) : (
          <>
            <div className="balance" style={{ fontSize: "clamp(1.6rem, 6vw, 2.4rem)" }}>Welcome</div>
            <div className="balance-note">
              {needsTelegram
                ? "Open THE BANKSTER inside Telegram to sign in securely."
                : "Your workspace is not available yet."}
            </div>
            <button className="address" type="button" onClick={retrySignIn} disabled={authLoading}>
              TRY AGAIN
            </button>
          </>
        )}
        {authError && <p className="workspace-error" role="alert">{authError}</p>}
      </section>

      {selectedOrganization && <B2BWorkspace organizationId={selectedOrganization.organizationId} role={selectedOrganization.role} />}

      <section className="balance-card">
        <div className="card-head"><span>TON wallet</span><span className="live-pill">● {wallet ? "WALLET CONNECTED" : "PREVIEW MODE"}</span></div>
        <div className="balance">$—<small> USD</small></div>
        <div className="balance-note">{wallet ? "Wallet linked. Account data is read-only." : "Connect a wallet to view your public account."}</div>
        <div className="wallet-action"><TonConnectButton /></div>
        {address && <button className="address" onClick={copyAddress}>{address.slice(0, 8)}…{address.slice(-8)} <span>{copied ? "COPIED" : "COPY ADDRESS"}</span></button>}
      </section>

      <section className="actions">
        <button className="action" disabled={!address} title={!address ? "Connect your wallet first" : "Outgoing transfers are not enabled"}>
          <span className="action-icon">↗</span><b>Send</b><small>Not enabled</small>
        </button>
        <button className="action" disabled={!address} title={!address ? "Connect your wallet first" : "Receive flow is not enabled"}>
          <span className="action-icon">↙</span><b>Receive</b><small>Public address</small>
        </button>
        <button className="action" disabled><span className="action-icon">⇄</span><b>Swap</b><small>Not enabled</small></button>
      </section>

      <section className="assets">
        <div className="section-title"><h2>Your assets</h2><span>TON ECOSYSTEM</span></div>
        <div className="asset-row">
          <div className="coin ton">T</div><div className="asset-name"><b>Toncoin</b><small>TON</small></div>
          <div className="asset-value"><b>— TON</b><small>Balance not loaded</small></div>
        </div>
        <div className="asset-row">
          <div className="coin usdt">$</div><div className="asset-name"><b>Tether</b><small>USDT · TON</small></div>
          <div className="asset-value"><b>— USDT</b><small>Balance not loaded</small></div>
        </div>
      </section>

      <section className="activity">
        <div className="section-title"><h2>Activity</h2><span>RECENT TRANSACTIONS</span></div>
        <div className="empty"><span>⌁</span><b>No transactions loaded</b><small>On-chain activity is not displayed in this preview.</small></div>
      </section>

      <footer><span>THE BANKSTER</span><span>NON-CUSTODIAL · TON</span></footer>
      <p className="disclaimer">Prototype interface. Wallet balances and transaction history are not shown here. Never share your seed phrase or private keys.</p>
    </main>
  );
}
