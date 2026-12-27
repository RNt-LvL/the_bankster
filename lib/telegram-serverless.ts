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
          if (error && (error as TelegramServerlessError).status === 200 && !(error as TelegramServerlessError).type &&
              (name === "getTelegramProfile" || (input.method === "GET" && name.startsWith("b2b"))) &&
              typeof window !== "undefined") {
            freshServerlessRead(name, input, signal).then(value => resolve(value as T), reject);
          } else if (error) reject(error);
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

export function getTelegramServerlessClient() {
  if (typeof window === "undefined") return null;
  const api = (window as Window & { Telegram?: { WebApp?: TelegramWebAppBridge } })
    .Telegram?.WebApp?.Serverless;
  return api ? createTelegramServerlessClient(api) : null;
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
    if (signal.aborted || !initData || failure?.status !== 200 || failure.type) throw error;
    const reply = await client.call<{status?: number; payload?: {identity?: unknown; data?: unknown}}>("b2bOrganizations", {
      method: "GET", initData, query: {}, body: {}
    }, options);
    if (reply?.status !== 200 || !Array.isArray(reply.payload?.data) || !getVerifiedTelegramUserId(reply.payload?.identity)) throw error;
    return reply.payload?.identity;
  }
}


// A WebView can serve the SPA shell for a cached API path. Re-fetch reads only,
// keeping the Telegram SDK's Authorization protocol, fixed origin and strict envelope.
export async function freshServerlessRead(name: string, input: Record<string, unknown>, signal?: AbortSignal) {
  const origin = "https://app8830868593.tgcloud.ai";
  const signed = (window as Window & { Telegram?: { WebApp?: { initData?: string } } }).Telegram?.WebApp?.initData;
  if (window.location.origin !== origin || !signed || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(name) ||
      (name !== "getTelegramProfile" && !(name.startsWith("b2b") && input.method === "GET"))) throw new Error("Unavailable");
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 10000);
  try {
    const response = await fetch(`${origin}/api/${name}?v=${Date.now()}`, {
      method: "POST", cache: "no-store", credentials: "omit", redirect: "error", signal: controller.signal,
      headers: { Authorization: "TMA " + window.btoa(signed), "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(input)
    });
    const fail = (type: string) => Object.assign(new Error("Telegram response unavailable"), { type, status: response.status });
    if (!response.ok) throw fail("TG_HTTP");
    const text = await response.text();
    if (text.trimStart().startsWith("<")) throw fail("TG_HTML");
    let envelope;
    try { envelope = JSON.parse(text); } catch { throw fail("TG_NOT_JSON"); }
    if (envelope?.ok !== true || !Object.hasOwn(envelope, "result")) throw fail("TG_ENVELOPE");
    return envelope.result;
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
}
