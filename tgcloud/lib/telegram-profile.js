const MAX_NAME_LENGTH = 128;
const MAX_USERNAME_LENGTH = 64;
const MAX_LANGUAGE_LENGTH = 32;

/**
 * Return only the Telegram identity fields the Mini App needs.
 * The caller must pass ctx.initData.user from a Serverless endpoint;
 * never pass a user object supplied by the request body.
 */
export function toTelegramProfile(user) {
  if (!user || typeof user !== "object" || Array.isArray(user)) return null;
  if (!Number.isSafeInteger(user.id) || user.id <= 0) return null;
  if (typeof user.first_name !== "string" || user.first_name.length === 0 ||
      user.first_name.length > MAX_NAME_LENGTH) return null;

  const profile = {
    telegramUserId: user.id,
    firstName: user.first_name
  };

  if (typeof user.last_name === "string" && user.last_name.length <= MAX_NAME_LENGTH) {
    profile.lastName = user.last_name;
  }
  if (typeof user.username === "string" && user.username.length <= MAX_USERNAME_LENGTH) {
    profile.username = user.username;
  }
  if (typeof user.language_code === "string" && user.language_code.length <= MAX_LANGUAGE_LENGTH) {
    profile.languageCode = user.language_code;
  }
  if (typeof user.is_premium === "boolean") profile.isPremium = user.is_premium;

  return profile;
}
