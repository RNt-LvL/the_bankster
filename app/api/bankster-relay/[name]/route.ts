import { handleTelegramRelay } from '../../../../lib/bankster-relay';

// Keep this independent of Render sessions and the database, and delegate all
// identity and role verification to the existing Telegram Serverless backend.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const handler = (request: Request) => handleTelegramRelay(request);
export const GET = handler;
export const POST = handler;
export const OPTIONS = handler;
