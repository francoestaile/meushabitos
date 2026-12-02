/**
 * habitos-cloud - Worker unico: Telegram, API do PWA e assets estaticos.
 *
 * Rotas:
 *   GET  /health          sonda do banco (sem auth)
 *   POST /tg              webhook do Telegram (secret_token)
 *   POST /api/login       troca APP_TOKEN por cookie HttpOnly
 *   POST /api/logout      apaga o cookie
 *   GET  /api/me          confere a sessao
 *   GET  /api/hoje        habitos, metas e eventos do dia
 *   GET  /api/semana      resumo da semana ISO
 *   GET  /api/stats       serie diaria + totais (heatmap e /stats)
 *   GET  /api/export.csv  CSV do periodo (download)
 *   GET  /api/lembretes   lembretes (inclusive desligados)
 *   PUT  /api/lembretes/:habitId  faixa, horario unico ou ligar/desligar
 *   GET  /api/habitos     todos os habitos, inclusive desativados
 *   POST /api/habitos     cria habito
 *   PATCH /api/habitos/:id ativa/desativa ou muda a meta
 *   GET  /api/config      fuso, meta de agua e horario do resumo
 *   POST /api/events      cria evento    (Bearer ou cookie)
 *   PATCH /api/events/:id apaga/restaura (Bearer ou cookie)
 *   PATCH /api/sessoes/:id apaga/restaura a sessao de par
 *   POST /api/scheduler   dispara o cron na mao (Bearer)
 *   POST /api/summary     dispara o resumo de domingo (Bearer)
 *   *                     cai nos assets do PWA
 *
 * O cron (`*\/10 * * * *` UTC) chama `scheduled`. O slot do lembrete continua
 * horario; os runs extras reenviam os "+30". O resumo de domingo usa o mesmo
 * cron e so envia quando o horario local bate com `settings.report_slot`.
 */

import type { Env } from "./env";
import { json } from "./env";
import { api } from "./api";
import { webhook } from "./tg";
import { executar } from "./scheduler";
import { executar as executarResumo } from "./resumo";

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
    ctx.waitUntil(
      executarResumo(env, Math.floor(ms / 1000)).then((r) => {
        if (r.enviado || r.motivo !== "fora_do_horario") {
          console.log("resumo", r.semana, r.motivo);
        }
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
