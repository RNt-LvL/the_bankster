import { EndpointError } from "sdk";
import { toTelegramProfile } from "../lib/telegram-profile.js";

/**
 * Telegram Serverless verifies Mini App initData before invoking this endpoint.
 * The identity source is ctx.initData.user, never input.
 */
export default async function (_input, ctx) {
  const profile = toTelegramProfile(ctx?.initData?.user);
  if (!profile) {
    throw new EndpointError("A valid Telegram Mini App user is required.", {
      code: "TELEGRAM_USER_REQUIRED"
    });
  }
  return profile;
}
