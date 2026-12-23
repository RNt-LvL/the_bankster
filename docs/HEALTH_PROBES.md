# Application health probes

The web application exposes three separate operational checks:

- `GET /api/health/config`: presence-only configuration inventory. It never returns environment values.
- `GET /api/health/database`: database connectivity probe.
- `GET /api/health/ready`: dependency-aware readiness probe. It checks a database round-trip and confirms that the auth session secret and Telegram bot token are configured. It returns only booleans and uses HTTP 200 when ready or 503 otherwise.

The readiness endpoint is suitable for a platform readiness/health-check path after deployment configuration has been validated. It does not prove that Telegram's API is reachable; use `/api/health/telegram` for that separate upstream dependency check.

All responses disable caching. The endpoint does not return credentials, URLs, query results, or provider error messages. It opens at most one database connection, applies a bounded connection timeout, and closes the connection after the probe.

## Rollout

1. Deploy the application with the restricted runtime database URL, auth session secret, and Telegram bot token configured.
2. Call `/api/health/ready` and confirm HTTP 200 with all booleans true.
3. Call `/api/health/telegram` separately and alert if the expected bot identity check fails.
4. Configure the hosting platform's readiness path to `/api/health/ready` only after a controlled rollout and rollback path have been reviewed.

No hosting configuration is changed by this code change.
