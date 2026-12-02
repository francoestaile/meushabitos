/**
 * habitos-cloud - Worker unico: Telegram, API do PWA e assets estaticos.
 *
 * Rotas:
 *   GET  /health          sonda do banco (sem auth)
 *   POST /tg              webhook do Telegram (secret_token)
 *   POST /api/events      cria evento    (Bearer APP_TOKEN)
 *   PATCH /api/events/:id apaga/restaura (Bearer APP_TOKEN)
 *   POST /api/scheduler   dispara o cron na mao (Bearer APP_TOKEN)
 *   *                     cai nos assets do PWA
 *
 * O cron (`*\/10 12-23 * * *` UTC = 09:00..20:50 em Sao Paulo) chama
 * `scheduled`. O slot do lembrete continua horario; os runs extras reenviam
 * os "+30".
 */

import type { Env } from "./env";
import { json } from "./env";
import { api } from "./api";
import { webhook } from "./tg";
import { executar } from "./scheduler";

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === "/health") return health(env);

    if (url.pathname === "/tg") {
      if (req.method !== "POST") return new Response("metodo nao permitido", { status: 405 });
      return webhook(req, env);
    }

    if (url.pathname.startsWith("/api/")) return api(req, env);

    return env.ASSETS.fetch(req);
  },

  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ): Promise<void> {
    // scheduledTime vem em milissegundos; o banco trabalha em segundos.
    const ms = controller.scheduledTime || Date.now();
    ctx.waitUntil(
      executar(env, { agora: Math.floor(ms / 1000) }).then((r) => {
        console.log(
          "cron",
          r.slot,
          r.decisoes.map((d) => `${d.habit_id}:${d.acao}:${d.reason}`).join(" "),
          "enviados",
          r.enviados
        );
      })
    );
  },
} satisfies ExportedHandler<Env>;

async function health(env: Env): Promise<Response> {
  try {
    const row = await env.DB.prepare(
      "select count(*) as habitos from habit"
    ).first<{ habitos: number }>();
    const cfg = await env.DB.prepare(
      "select tg_chat_id from settings where id = 1"
    ).first<{ tg_chat_id: string | null }>();
    const ultimo = await env.DB.prepare(
      `select reminder_id, local_date, slot, status, reason, gap_minutes
         from reminder_log
        order by created_at desc
        limit 1`
    ).first<{
      reminder_id: string;
      local_date: string;
      slot: string;
      status: string;
      reason: string | null;
      gap_minutes: number | null;
    }>();
    return json({
      ok: true,
      habitos: row?.habitos ?? 0,
      timezone: env.TIMEZONE,
      water_target: Number(env.WATER_TARGET),
      telegram_vinculado: Boolean(cfg?.tg_chat_id),
      ultimo_lembrete: ultimo ?? null,
      segredos: {
        bot: Boolean(env.TELEGRAM_BOT_TOKEN),
        webhook: Boolean(env.TELEGRAM_WEBHOOK_SECRET),
        app: Boolean(env.APP_TOKEN),
      },
    });
  } catch (e) {
    return json(
      { ok: false, erro: e instanceof Error ? e.message : String(e) },
      500
    );
  }
}
