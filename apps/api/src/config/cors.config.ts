export const DEFAULT_FRONTEND_URL = 'http://localhost:4001';

/**
 * The browser origins allowed to call the API, for HTTP (main.ts) and Socket.IO
 * (socket-io.adapter.ts) alike: `CORS_ALLOWED_ORIGINS` (comma-separated) when it names at
 * least one origin, otherwise `FRONTEND_URL`, otherwise http://localhost:4001.
 *
 * Until this was shared, the Joi schema gave CORS_ALLOWED_ORIGINS a default, and
 * @nestjs/config writes validated defaults into process.env, so the variable was always set
 * and the FRONTEND_URL fallback documented for it never ran. The two copies of the fallback
 * also disagreed with the docs by adding http://localhost:4002.
 */
export function resolveCorsOrigins(get: (key: string) => string | undefined): string[] {
  const listed = (get('CORS_ALLOWED_ORIGINS') ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  if (listed.length > 0) return listed;
  return [get('FRONTEND_URL')?.trim() || DEFAULT_FRONTEND_URL];
}
