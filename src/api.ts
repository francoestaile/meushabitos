/**
 * API do PWA (fase 3 consome isto).
 *
 * Auth temporaria por Bearer token: na fase 3 vira cookie assinado, mas o
 * contrato dos endpoints nao muda.
 */

import type { Env } from "./env";
import { json } from "./env";
import { iguaisSeguro } from "./seguranca";
import { epochDoSlot } from "./tempo";
import * as db from "./dados";
import { executar } from "./scheduler";

const MAX_NOTA = 500;
const MAX_CHAVE = 120;

export async function api(req: Request, env: Env): Promise<Response> {
  const cabecalho = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(cabecalho);
  if (!m || !(await iguaisSeguro(m[1], env.APP_TOKEN))) {
    return json({ erro: "nao autorizado" }, 401);
  }

  const partes = new URL(req.url).pathname.split("/").filter(Boolean);

  if (partes[1] === "events") {
    if (req.method === "POST" && !partes[2]) return criarEvento(req, env);
    if (req.method === "PATCH" && partes[2]) {
      return alterarEvento(req, env, decodeURIComponent(partes[2]));
    }
  }

  if (partes[1] === "scheduler") {
    if (req.method !== "POST") return json({ erro: "use POST" }, 405);
    return dispararScheduler(req, env);
  }

  return json({ erro: "rota desconhecida" }, 404);
}

interface CorpoEvento {
  habit_id?: unknown;
  value?: unknown;
  occurred_at?: unknown;
  session_id?: unknown;
  idempotency_key?: unknown;
  note?: unknown;
}

async function criarEvento(req: Request, env: Env): Promise<Response> {
  let corpo: CorpoEvento;
  try {
    corpo = await req.json<CorpoEvento>();
  } catch {
    return json({ erro: "json invalido" }, 400);
  }

  const habitId = typeof corpo.habit_id === "string" ? corpo.habit_id : "";
  const valor = Number(corpo.value);
  if (!habitId) return json({ erro: "habit_id obrigatorio" }, 400);
  if (!Number.isFinite(valor) || valor <= 0) {
    return json({ erro: "value precisa ser numero > 0" }, 400);
  }

  const habito = await db.carregarHabito(env, habitId);
  if (!habito) return json({ erro: `habito desconhecido: ${habitId}` }, 400);

  let ocorrido = Math.floor(Date.now() / 1000);
  if (corpo.occurred_at !== undefined) {
    const n = Number(corpo.occurred_at);
    if (!Number.isInteger(n) || n <= 0) {
      return json({ erro: "occurred_at precisa ser epoch em segundos" }, 400);
    }
    ocorrido = n;
  }

  let chave: string;
  if (corpo.idempotency_key === undefined) {
    chave = `web:${crypto.randomUUID()}`;
  } else if (typeof corpo.idempotency_key === "string" && corpo.idempotency_key.length > 0) {
    chave = corpo.idempotency_key;
  } else {
    return json({ erro: "idempotency_key invalida" }, 400);
  }
  if (chave.length > MAX_CHAVE) {
    return json({ erro: `idempotency_key acima de ${MAX_CHAVE} caracteres` }, 400);
  }

  const nota =
    typeof corpo.note === "string" ? corpo.note.slice(0, MAX_NOTA) : null;

  const sessao =
    typeof corpo.session_id === "string" && corpo.session_id.length > 0
      ? corpo.session_id
      : null;

  const id = await db.inserirEvento(env, {
    habitId,
    valor,
    ocorridoEm: ocorrido,
    origem: "pwa",
    chave,
    sessaoId: sessao,
    nota,
  });

  if (!id) return json({ duplicado: true, idempotency_key: chave }, 200);
  return json({ id, idempotency_key: chave, habit_id: habitId, value: valor }, 201);
}

async function dispararScheduler(req: Request, env: Env): Promise<Response> {
  let corpo: { slot?: unknown; date?: unknown; dry_run?: unknown } = {};
  try {
    corpo = await req.json<{ slot?: unknown; date?: unknown; dry_run?: unknown }>();
  } catch {
    // Corpo vazio e valido: dispara o slot da hora atual.
  }

  const slot = typeof corpo.slot === "string" ? corpo.slot : undefined;
  if (slot !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(slot)) {
    return json({ erro: "slot precisa ser HH:MM (00:00 a 23:59)" }, 400);
  }

  const data = typeof corpo.date === "string" ? corpo.date : undefined;
  if (data !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    return json({ erro: "date precisa ser YYYY-MM-DD" }, 400);
  }
  if (data !== undefined && slot === undefined) {
    return json({ erro: "date so faz sentido junto com slot" }, 400);
  }

  const dryRun = corpo.dry_run === true;
  // Com data+slot, fingimos que agora e aquele horario local (Brasil nao tem
  // mais horario de verao, mas epochDoSlot resolve fuso em geral).
  const agora = data && slot ? epochDoSlot(data, slot, env.TIMEZONE) : undefined;

  return json(await executar(env, { agora, slot, dryRun }));
}

async function alterarEvento(
  req: Request,
  env: Env,
  id: string
): Promise<Response> {
  let corpo: { deleted?: unknown };
  try {
    corpo = await req.json<{ deleted?: unknown }>();
  } catch {
    return json({ erro: "json invalido" }, 400);
  }
  if (typeof corpo.deleted !== "boolean") {
    return json({ erro: "deleted precisa ser true ou false" }, 400);
  }

  const mudou = corpo.deleted
    ? await db.apagarEvento(env, id)
    : await db.restaurarEvento(env, id);

  if (!mudou) {
    return json(
      { erro: corpo.deleted ? "evento ja apagado ou inexistente" : "evento nao estava apagado" },
      404
    );
  }
  return json({ ok: true, id, deleted: corpo.deleted });
}
