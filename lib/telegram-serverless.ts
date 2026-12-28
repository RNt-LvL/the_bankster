import { fetchThroughTelegramFrame } from "./telegram-frame.ts";

export type TelegramServerlessError = Error & {
  type?: string;
  status?: number;
  parameters?: unknown;
};

export type TelegramServerlessApi = {
  call<T>(
    name: string,
    input: Record<string, unknown>,
    callback: (error: TelegramServerlessError | null, result?: unknown) => void
  ): void;
};

export type TelegramWebAppBridge = {
  Serverless?: TelegramServerlessApi;
};

/**
 * Wrap Telegram's callback API in a Promise without trusting client identity.
 * Identity and authorization must still be derived by the endpoint from
 * Telegram's platform-verified ctx.initData.user.
 */
export function createTelegramServerlessClient(api: TelegramServerlessApi) {
  return {
    call<T>(name: string, input: Record<string, unknown> = {}, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        return Promise.reject(new TypeError("Invalid Telegram Serverless endpoint name."));
      }
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        return Promise.reject(new TypeError("Telegram Serverless input must be an object."));
      }

      return new Promise<T>((resolve, reject) => {
        const { signal, timeoutMs } = options;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let settled = false;
        function finish(error: unknown, result?: unknown) {
          if (settled) return;
          settled = true;
          if (timer !== undefined) clearTimeout(timer);
          signal?.removeEventListener("abort", abort);
          if (error) reject(error);
          else resolve(result as T);
        }
        function abort() { finish(new DOMException("Request cancelled", "AbortError")); }
        if (signal?.aborted) return abort();
        signal?.addEventListener("abort", abort, { once: true });
        if (timeoutMs !== undefined) {
          timer = setTimeout(() => finish(new DOMException("Telegram did not respond", "TimeoutError")), timeoutMs);
        }
        try {
          api.call<T>(name, input, finish);
        } catch (error) {
          finish(error);
        }
      });
    }
  };
}

const SERVERLESS_ORIGIN = "https://app8830868593.tgcloud.ai";
export const TELEGRAM_REOPEN_URL = "https://t.me/bankster_cardbot?startapp=bankster";
const LEGACY_ORIGIN = "https://bankster-cdn.onrender.com";
const RELAY_ORIGIN = "https://br-little-pond-bg08380j-banksterrelay.compute.c-9.eu-central-1.aws.neon.tech";
const RENDER_GATEWAY = "https://the-bankster-preview.onrender.com";
export const TELEGRAM_AUTH_REVISION = "TG-10";

type LaunchContext = {
  location: { origin: string; hash: string };
  Telegram?: { WebApp?: TelegramWebAppBridge & { initData?: string } };
};

// Read the opaque launch data, never initDataUnsafe or a user ID from the URL.
// A newly opened launch fragment takes precedence over a stale SDK session.
export function readTelegramLaunchData(context: LaunchContext): string {
  const hash = context.location.hash.replace(/^#/, "");
  const offset = hash.indexOf("?");
  const params = new URLSearchParams(offset < 0 ? hash : hash.slice(offset + 1));
  const candidates = params.getAll("tgWebAppData");
  const signed = candidates.length ? (candidates.length === 1 ? candidates[0] : "") : context.Telegram?.WebApp?.initData;
  return typeof signed === "string" && signed.length > 0 && signed.length <= 8192 ? signed : "";
}

export function describeLaunchOrigin(origin: string): string {
  if (origin === SERVERLESS_ORIGIN) return "TG_CLOUD";
  if (origin === LEGACY_ORIGIN) return "TG_RELAY";
  return "TG_OTHER_ORIGIN";
}

export function getTelegramLaunchData(): string {
  return typeof window === "undefined" ? "" : readTelegramLaunchData(window);
}

export function getTelegramServerlessClient(onColdStart?: () => void) {
  if (typeof window === "undefined") return null;
  // Use the same signed TMA authorization protocol as Telegram's SDK. On the
  // deployed Mini App this works even when the CDN script is blocked, delayed,
  // or initialized before launch data became available. No identity is local.
  if (window.location.origin === SERVERLESS_ORIGIN || window.location.origin === LEGACY_ORIGIN) {
    const signed = getTelegramLaunchData();
    if (!signed) return null;
    if (window.location.origin === LEGACY_ORIGIN) return getRenderTelegramClient(signed, onColdStart);
    return createDirectTelegramServerlessClient(SERVERLESS_ORIGIN, signed, window.fetch.bind(window));
  }
  const api = (window as Window & LaunchContext).Telegram?.WebApp?.Serverless;
  return api ? createTelegramServerlessClient(api) : null;
}

type DirectClient = ReturnType<typeof createDirectTelegramServerlessClient>;

const renderReadinessUrl = `${RENDER_GATEWAY}/api/bankster-relay/getTelegramProfile`;

/** Start an idle free service without sending credentials to its loading page. */
export async function awaitRenderGateway(
  fetchImpl: typeof fetch, signal?: AbortSignal, budgetMs = 65_000, intervalMs = 5_000
): Promise<void> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, budgetMs);
  try {
    while (!controller.signal.aborted) {
      let res: Response | undefined;
      try {
        res = await fetchImpl(renderReadinessUrl, { method: "GET", credentials: "omit", redirect: "error", signal: controller.signal });
      } catch {
        // Render's start-up page need not have CORS headers. A browser can
        // report that page as a network error, so wait within the same budget.
      }
      if (controller.signal.aborted) break;
      if (res) {
        const type = (res.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase();
        if (res.status === 200 && type === "application/json") {
          try {
            const data = await res.json();
            if (!controller.signal.aborted && data?.ready === true && data?.service === "bankster-telegram-relay") return;
          } catch { /* malformed or interrupted readiness response */ }
          if (controller.signal.aborted) break;
          throw serverlessFailure("TG_GATEWAY_NOT_READY");
        }
        void res.body?.cancel().catch(() => undefined);
        if (![502, 503, 504].includes(res.status) && !(res.status === 200 && type === "text/html")) {
          throw serverlessFailure("TG_GATEWAY_NOT_READY", res.status);
        }
      }
      await new Promise<void>(resolve => {
        const finish = () => { clearTimeout(delay); controller.signal.removeEventListener("abort", finish); resolve(); };
        const delay = setTimeout(finish, intervalMs);
        controller.signal.addEventListener("abort", finish, { once: true });
        if (controller.signal.aborted) finish();
      });
    }
    if (signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
    throw serverlessFailure("TG_GATEWAY_TIMEOUT");
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", cancel); }
}

// Only the read-only profile call can switch routes. A rejected login is
// never retried elsewhere, and an ambiguous write is never replayed.
export function createRenderTelegramClient(primary: DirectClient, fallback: DirectClient, coldFallback?: DirectClient, awaitCold?: (signal?: AbortSignal) => Promise<void>, onColdStart?: () => void) {
  const transports = [primary, fallback];
  let pinned: DirectClient | undefined;
  return {
    async call<T>(name: string, input: Record<string, unknown> = {}, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
      if (pinned || name !== "getTelegramProfile") return (pinned ?? primary).call<T>(name, input, options);
      const deadline = Date.now() + (options.timeoutMs ?? 20_000);
      for (const [index, transport] of transports.entries()) {
        const last = index === transports.length - 1;
        const remaining = Math.max(0, deadline - Date.now());
        const cap = 8_000;
        try {
          const profile = await transport.call<T>(name, input, { ...options, timeoutMs: last ? remaining : Math.min(remaining, cap) });
          if (getVerifiedTelegramUserId(profile) !== null) pinned = transport;
          return profile;
        } catch (error) {
          const failure = error as TelegramServerlessError | null;
          if (options.signal?.aborted || !(
            failure?.type === "TG_NETWORK" || failure?.type === "TG_TIMEOUT" || (failure?.status ?? 0) >= 500
          )) throw error;
          if (last) {
            if (!coldFallback || !awaitCold) throw error;
            onColdStart?.();
            await awaitCold(options.signal);
            const profile = await coldFallback.call<T>(name, input, options);
            if (getVerifiedTelegramUserId(profile) !== null) pinned = coldFallback;
            return profile;
          }
          if (Date.now() >= deadline) throw error;
        }
      }
      throw serverlessFailure("TG_NO_TRANSPORT");
    }
  };
}

let renderSession: { signed: string; client: DirectClient; onColdStart?: () => void } | undefined;
function getRenderTelegramClient(signed: string, onColdStart?: () => void) {
  if (renderSession?.signed !== signed) {
    renderSession = { signed, client: createRenderTelegramClient(
      createDirectTelegramServerlessClient(LEGACY_ORIGIN, signed, window.fetch.bind(window)),
      createDirectTelegramServerlessClient(SERVERLESS_ORIGIN, signed, fetchThroughTelegramFrame),
      createDirectTelegramServerlessClient(RENDER_GATEWAY, signed, window.fetch.bind(window)),
      signal => awaitRenderGateway(window.fetch.bind(window), signal),
      () => { if (renderSession?.signed === signed) renderSession.onColdStart?.(); }
    ) };
  }
  if (onColdStart) renderSession.onColdStart = onColdStart;
  return renderSession.client;
}

function serverlessFailure(type: string, status?: number, parameters?: { code: string }): TelegramServerlessError {
  return Object.assign(new Error("Telegram Serverless unavailable"), { type, status, parameters });
}

function safeCode(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Z][A-Z0-9_]{0,47}$/.test(value) ? value : undefined;
}

export function describeTelegramFailure(error: unknown): string {
  const failure = error && typeof error === "object" ? error as TelegramServerlessError : null;
  const type = safeCode(failure?.type) ?? (failure?.name === "TimeoutError" ? "TG_TIMEOUT" : "TG_UNKNOWN");
  const status = failure?.status;
  const code = safeCode((failure?.parameters as { code?: unknown } | undefined)?.code);
  return [type, (typeof status === "number" && status >= 100 && status <= 599) ? `HTTP ${status}` : "", code].filter(Boolean).join(" · ");
}

export function createDirectTelegramServerlessClient(origin: string, signed: string, fetchImpl: typeof fetch) {
  const relayed = origin === LEGACY_ORIGIN || origin === RENDER_GATEWAY;
  const target = origin === SERVERLESS_ORIGIN ? `${SERVERLESS_ORIGIN}/api/` :
    origin === LEGACY_ORIGIN ? `${RELAY_ORIGIN}/api/` :
    origin === RENDER_GATEWAY ? `${RENDER_GATEWAY}/api/bankster-relay/` : null;
  return {
    async call<T>(name: string, input: Record<string, unknown> = {}, options: { signal?: AbortSignal; timeoutMs?: number } = {}): Promise<T> {
      if (!target || !signed || signed.length > 8192 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ||
          !input || typeof input !== "object" || Array.isArray(input)) throw serverlessFailure("TG_INVALID_REQUEST");
      const { signal, timeoutMs = 20_000 } = options;
      if (signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(abort, timeoutMs);
      try {
        let response: Response;
        let text: string;
        try {
          const authorization = "TMA " + btoa(signed);
          // A simple POST (no custom headers or query) avoids WebView preflight
          // failures. The same pinned relay forwards TMA to Telegram unchanged.
          response = await fetchImpl(`${target}${name}${relayed ? "" : `?v=${Date.now()}`}`, {
            method: "POST", cache: relayed ? "default" : "no-store", credentials: "omit", redirect: "error", signal: controller.signal,
            headers: relayed ? { "Content-Type": "text/plain;charset=UTF-8" } : { Authorization: authorization, "Content-Type": "application/json", Accept: "application/json" },
            body: JSON.stringify(relayed ? { authorization, input } : input)
          });
          text = await response.text();
        } catch {
          if (signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
          throw serverlessFailure(controller.signal.aborted ? "TG_TIMEOUT" : "TG_NETWORK");
        }
        // A missing second gateway is a deploy/availability error, not a
        // signature decision. A denied credential still stops all failover.
        if (origin === RENDER_GATEWAY && response.status === 404) throw serverlessFailure("TG_NETWORK", 404);
        if (response.status === 401 || response.status === 403) throw serverlessFailure("TG_REJECTED", response.status);
        if (text.trimStart().startsWith("<")) throw serverlessFailure("TG_HTML", response.status);
        let envelope;
        try { envelope = JSON.parse(text); } catch { throw serverlessFailure(text.trim() ? "TG_NOT_JSON" : "TG_EMPTY", response.status); }
        if (envelope?.ok === false) {
          const code = safeCode(envelope.parameters?.code);
          throw serverlessFailure(safeCode(envelope.error_type) ?? "TG_ENDPOINT", response.status, code ? { code } : undefined);
        }
        if (!response.ok || envelope?.ok !== true || !Object.hasOwn(envelope, "result")) {
          throw serverlessFailure("TG_ENVELOPE", response.status);
        }
        return envelope.result as T;
      } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
    }
  };
}

/** Extract only a positive, safe Telegram user ID from a Serverless profile. */
export function getVerifiedTelegramUserId(profile: unknown): number | null {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return null;
  const userId = (profile as { telegramUserId?: unknown }).telegramUserId;
  return typeof userId === "number" && Number.isSafeInteger(userId) && userId > 0
    ? userId
    : null;
}

/** A failed HTTP-200 envelope is not a login. Ask a second authenticated,
 * read-only endpoint for its independently verified identity, never the URL user. */
export async function loadVerifiedSession(client: ReturnType<typeof createTelegramServerlessClient>, initData: string, signal: AbortSignal) {
  const options = { signal, timeoutMs: 15_000 };
  try {
    return await client.call<unknown>("getTelegramProfile", {}, options);
  } catch (error) {
    const failure = error as TelegramServerlessError | null;
    if (signal.aborted || !initData || failure?.status !== 200 ||
        (failure.type && !["TG_HTML", "TG_EMPTY", "TG_NOT_JSON", "TG_ENVELOPE"].includes(failure.type))) throw error;
    const reply = await client.call<{status?: number; payload?: {identity?: unknown; data?: unknown}}>("b2bOrganizations", {
      method: "GET", initData, query: {}, body: {}
    }, options);
    if (reply?.status !== 200 || !Array.isArray(reply.payload?.data) || !getVerifiedTelegramUserId(reply.payload?.identity)) throw error;
    return reply.payload?.identity;
  }
}
