/**
 * Contrato do Worker. `vars` vem do wrangler.jsonc; o resto vem de `wrangler
 * secret put` (producao) ou `.dev.vars` (local).
 */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;

  // vars
  TIMEZONE: string;
  WATER_TARGET: string;
  WATER_TAP_GUARD_SECONDS: string;

  // secrets
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  APP_TOKEN: string;
  COOKIE_KEY: string;
  LOCAL_DEV_OPEN?: boolean;
}

export function json(dados: unknown, status = 200): Response {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
