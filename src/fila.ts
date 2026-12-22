/**
 * Fila de envio: tudo que ja deveria ter saido e ainda nao saiu.
 *
 * Vive separado do webhook porque agora tem dois produtores (o webhook, que
 * cria check-in de teste ou de passo 2, e o cron). Um unico ponto envia, entao
 * nao existe risco de dois caminhos mandarem a mesma mensagem.
 */

import type { Env } from "./env";
import { agoraSeg, partesLocais } from "./tempo";
import * as db from "./dados";
import * as tg from "./telegram";

// -----------------------------------------------------------------------------
// Teclados
// -----------------------------------------------------------------------------

export function tecladoAgua(id: string): tg.Teclado {
  return {
    inline_keyboard: [
      [
        { text: "?? 250 ml", callback_data: `c:${id}:w250` },
        { text: "?? 500 ml", callback_data: `c:${id}:w500` },
      ],
      [{ text: "agora n?o", callback_data: `c:${id}:skip` }],
    ],
  };
}

export function tecladoAguaMais(id: string): tg.Teclado {
  return {
    inline_keyboard: [[{ text: "? +250 ml", callback_data: `c:${id}:w250` }]],
  };
}

export function tecladoCompromisso(id: string): tg.Teclado {
  return {
    inline_keyboard: [
      [
        { text: "✅ vou pedalar", callback_data: `c:${id}:cyes` },
        { text: "❌ hoje não", callback_data: `c:${id}:cno` },
      ],
    ],
  };
}

export function tecladoPedalou(id: string): tg.Teclado {
  return {
    inline_keyboard: [
      [{ text: "✅ 40 min / 10 km", callback_data: `c:${id}:b40` }],
      [{ text: "✏️ ajustar", callback_data: `c:${id}:badj` }],
    ],
  };
}

export function tecladoSimNao(id: string): tg.Teclado {
  return {
    inline_keyboard: [
      [
        { text: "✅ sim", callback_data: `c:${id}:sim` },
        { text: "❌ não", callback_data: `c:${id}:skip` },
      ],
    ],
  };
}

// -----------------------------------------------------------------------------
// Montagem da pergunta
// -----------------------------------------------------------------------------

export async function perguntaPara(
  env: Env,
  c: db.Checkin
): Promise<{ texto: string; teclado: tg.Teclado }> {
  if (c.step === 2) {
    return { texto: "🚴 Pedalou? Confirma que eu registro.", teclado: tecladoPedalou(c.id) };
  }
  if (c.habit_id === "water") {
    const p = partesLocais(agoraSeg(), env.TIMEZONE);
    const total = await db.totalHoje(env, "water", p.data);
    const alvo = Number(env.WATER_TARGET);
    const base = c.prompt ?? "Um gole de água agora?";
    return {
      texto: `${base}\n\nHoje: ${total} / ${alvo} ml`,
      teclado: tecladoAgua(c.id),
    };
  }
  if (c.habit_id.startsWith("bike")) {
    return { texto: c.prompt ?? "Vai pedalar hoje?", teclado: tecladoCompromisso(c.id) };
  }
  return { texto: c.prompt ?? "Registrar agora?", teclado: tecladoSimNao(c.id) };
}

// -----------------------------------------------------------------------------
// Envio
// -----------------------------------------------------------------------------

/** Envia tudo que esta vencido e ainda nao saiu. Retorna quantas mensagens sairam. */
export async function soltarDevidos(env: Env): Promise<number> {
  const cfg = await db.carregarConfig(env);
  if (!cfg?.tg_chat_id) return 0;

  let enviados = 0;
  for (const checkin of await db.devidos(env)) {
    const { texto, teclado } = await perguntaPara(env, checkin);
    const msg = await tg.enviar(env, cfg.tg_chat_id, texto, teclado);
    await db.registrarEnvio(env, checkin.id, cfg.tg_chat_id, msg.message_id);
    console.log("fila: enviado", checkin.id, checkin.habit_id, "msg", msg.message_id);
    enviados++;
  }
  return enviados;
}
