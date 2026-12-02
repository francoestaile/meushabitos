/**
 * Scheduler: o que o cron faz a cada 10 minutos.
 *
 * O slot continua sendo a hora cheia ("10:00"); os runs de :10 a :50 so
 * reenviam check-ins adiados por "+30". A dedupe por `reminder_log` garante
 * que o slot horario nao seja processado de novo.
 *
 * Regras (vieram do comportamento do app antigo, mas sem estado em RAM):
 *   1. Cada (reminder, data, slot) e processado UMA vez — `reminder_log`.
 *   2. Cooldown: se o ultimo evento do habito foi ha menos de
 *      `cooldown_minutes`, o slot e pulado.
 *   3. Teto de pulos: depois de `max_skips` slots pulados seguidos por
 *      cooldown, o proximo envia de qualquer jeito.
 *   4. O ultimo slot do dia sempre envia (e o "empurrao" final).
 *   5. Todo run deixa rastro: enviado, pulado e o motivo.
 *
 * O envio em si fica em `fila.ts`; aqui so se decide e se enfileira.
 */

import type { Env } from "./env";
import { agoraSeg, partesLocais, diaDaSemana } from "./tempo";
import * as db from "./dados";
import { soltarDevidos } from "./fila";
import { ErroTelegram } from "./telegram";

export interface Decisao {
  reminder_id: string;
  habit_id: string;
  slot: string;
  acao: "enviado" | "pulado" | "ignorado";
  reason: string;
  gap_minutes: number | null;
  checkin_id?: string | null;
}

export interface ResultadoCron {
  data: string;
  slot: string;
  dryRun: boolean;
  decisoes: Decisao[];
  enviados: number;
}

export interface Opcoes {
  /** Finge que agora e este instante. Util para testar slots passados. */
  agora?: number;
  /** Forca um slot ("14:00"), ignorando a hora do relogio. */
  slot?: string;
  /** Calcula as decisoes sem gravar nada nem enviar. */
  dryRun?: boolean;
}

export async function executar(env: Env, op: Opcoes = {}): Promise<ResultadoCron> {
  const agora = op.agora ?? agoraSeg();
  const p = partesLocais(agora, env.TIMEZONE);
  // Sempre :00: um cron atrasado ainda cai no slot da hora dele.
  const slot = op.slot ?? `${String(p.hora).padStart(2, "0")}:00`;
  const data = p.data;
  const dia = diaDaSemana(agora, env.TIMEZONE);
  const dryRun = Boolean(op.dryRun);

  const decisoes: Decisao[] = [];

  for (const r of await db.lembretesDoSlot(env, slot, dia)) {
    const base = { reminder_id: r.id, habit_id: r.habit_id, slot: r.slot };

    if (await db.logDoSlot(env, r.id, data, slot)) {
      decisoes.push({ ...base, acao: "ignorado", reason: "ja_processado", gap_minutes: null });
      continue;
    }

    if (!r.habit_active) {
      if (!dryRun) {
        await db.registrarLog(env, {
          reminderId: r.id,
          localDate: data,
          slot,
          status: "skipped",
          reason: "habit_inactive",
          gapMinutes: null,
        });
      }
      decisoes.push({ ...base, acao: "pulado", reason: "habit_inactive", gap_minutes: null });
      continue;
    }

    const gap = await db.minutosDesdeUltimoEvento(env, r.habit_id, agora);
    const ehUltimoSlot = (await db.ultimoSlotDoHabito(env, r.habit_id)) === slot;

    let enviar = true;
    let reason = "ok";

    if (!ehUltimoSlot && r.cooldown_minutes > 0 && gap !== null && gap < r.cooldown_minutes) {
      const pulos = await db.pulosConsecutivos(env, r.habit_id);
      if (r.max_skips > 0 && pulos >= r.max_skips) {
        reason = "max_skips";
      } else {
        enviar = false;
        reason = "cooldown";
      }
    }

    if (!enviar) {
      if (!dryRun) {
        await db.registrarLog(env, {
          reminderId: r.id,
          localDate: data,
          slot,
          status: "skipped",
          reason,
          gapMinutes: gap,
        });
      }
      decisoes.push({ ...base, acao: "pulado", reason, gap_minutes: gap });
      continue;
    }

    let checkinId: string | null = null;
    if (!dryRun) {
      checkinId = await db.criarCheckinSeNovo(env, {
        reminderId: r.id,
        habitId: r.habit_id,
        localDate: data,
        slot,
        step: 1,
        dueAt: agora,
      });
      await db.registrarLog(env, {
        reminderId: r.id,
        localDate: data,
        slot,
        status: "sent",
        reason,
        gapMinutes: gap,
      });
    }
    decisoes.push({ ...base, acao: "enviado", reason, gap_minutes: gap, checkin_id: checkinId });
  }

  let enviados = 0;
  if (!dryRun) {
    try {
      enviados = await soltarDevidos(env);
    } catch (e) {
      // Telegram fora do ar nao pode derrubar o run: o check-in continua na
      // fila (sent_at null) e o proximo run tenta de novo.
      if (!(e instanceof ErroTelegram)) throw e;
      console.error("fila:", e.message);
    }
  }

  return { data, slot, dryRun, decisoes, enviados };
}
