import relay from '../../../../lib/bankster-relay.mjs';

// A second ingress for the existing Telegram Serverless app. No database or
// session cookies are used here; Telegram still validates every TMA credential.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = (request: Request) => relay.fetch(request);
export const OPTIONS = (request: Request) => relay.fetch(request);
