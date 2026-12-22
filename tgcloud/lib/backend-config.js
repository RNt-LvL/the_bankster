/**
 * Telegram Serverless has no Node.js process.env or runtime secret injection.
 * This project is deliberately pinned to the isolated Neon test branch.
 *
 * Production must use a separate Telegram Serverless project/bot and a
 * separately reviewed backend-config.js pointing at its production Neon
 * Function. Never switch this URL in-place before the production function,
 * credentials, and rollout gates are ready.
 */
export const BANKSTER_BACKEND = Object.freeze({
  environment: "test",
  branchId: "br-gentle-salad-bgd000mg",
  baseUrl: "https://br-gentle-salad-bgd000mg-banksterapi.compute.c-9.eu-central-1.aws.neon.tech"
});
