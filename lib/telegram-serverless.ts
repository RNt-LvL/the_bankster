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
