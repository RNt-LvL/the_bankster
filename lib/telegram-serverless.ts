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
    call<T>(name: string, input: Record<string, unknown> = {}): Promise<T> {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        return Promise.reject(new TypeError("Invalid Telegram Serverless endpoint name."));
      }
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        return Promise.reject(new TypeError("Telegram Serverless input must be an object."));
      }

      return new Promise<T>((resolve, reject) => {
        try {
          api.call<T>(name, input, (error, result) => {
            if (error) {
              reject(error);
              return;
            }
            resolve(result as T);
          });
        } catch (error) {
          reject(error);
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
