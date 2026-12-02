/**
 * API do PWA.
 *
 * Auth por Bearer token (scripts e testes) ou por cookie assinado (a tela).
 * O formulario de login troca o token por um cookie HttpOnly, entao o token
 * nunca fica no localStorage nem no JavaScript da pagina.
 */

import type { Env } from "./env";
import { json } from "./env";
import { iguaisSeguro } from "./seguranca";
import { epochDoSlot, partesLocais, agoraSeg } from "./tempo";
import * as db from "./dados";
import * as habitos from "./habitos";
import { executar } from "./scheduler";
import * as resumo from "./resumo";
import * as sessao from "./sessao";

const MAX_NOTA = 500;
const MAX_CHAVE = 120;

export async function api(req: Request, env: Env): Promise<Response> {
  const partes = new URL(req.url).pathname.split("/").filter(Boolean);

  // Login e logout ficam fora da checagem: sao o caminho para entrar/sair.
  if (partes[1] === "login" && req.method === "POST") return entrar(req, env);
  if (partes[1] === "logout" && req.method === "POST") return sair(req, env);

  if (!(await autorizado(req, env))) {
    return json({ erro: "nao autorizado" }, 401);
  }

  if (partes[1] === "me" && req.method === "GET") {
    return json({ ok: true, autenticado: true });
  }

  if (partes[1] === "config" && req.method === "GET") {
    return verConfig(env);
  }

  if (partes[1] === "hoje" && req.method === "GET") {
    return verHoje(req, env);
  }

  if (partes[1] === "lembretes" && req.method === "GET") {
    return verLembretes(env);
  }

  if (partes[1] === "events") {
    if (req.method === "POST" && !partes[2]) return criarEvento(req, env);
    if (req.method === "PATCH" && partes[2]) {
      return alterarEvento(req, env, decodeURIComponent(partes[2]));
    }
  }

  if (partes[1] === "sessoes" && req.method === "PATCH" && partes[2]) {
    return alterarSessao(req, env, decodeURIComponent(partes[2]));
  }

  if (partes[1] === "scheduler") {
    if (req.method !== "POST") return json({ erro: "use POST" }, 405);
    return dispararScheduler(req, env);
  }

  if (partes[1] === "semana" && req.method === "GET") {
    return verSemana(req, env);
  }

  if (partes[1] === "summary" && req.method === "POST") {
    return dispararResumo(req, env);
  }

  return json({ erro: "rota desconhecida" }, 404);
}

async function autorizado(req: Request, env: Env): Promise<boolean> {
  const cabecalho = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(cabecalho);
  if (m && (await iguaisSeguro(m[1], env.APP_TOKEN))) return true;

  const valor = sessao.lerCookie(req);
  if (!valor) return false;
  return sessao.sessaoValida(env, valor);
}

function seguro(req: Request): boolean {
  return new URL(req.url).protocol === "https:";
}

async function entrar(req: Request, env: Env): Promise<Response> {
  let corpo: { token?: unknown };
  try {
    corpo = await req.json<{ token?: unknown }>();
  } catch {
    return json({ erro: "json invalido" }, 400);
  }

  const token = typeof corpo.token === "string" ? corpo.token : "";
  if (!token || !(await iguaisSeguro(token, env.APP_TOKEN))) {
    return json({ erro: "token invalido" }, 401);
  }

  let valor: string;
  try {
    valor = await sessao.criarSessao(env);
  } catch {
    return json({ erro: "COOKIE_KEY nao configurado" }, 500);
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "set-cookie": sessao.cookieSessao(valor, seguro(req)),
    },
  });
}

function sair(req: Request, env: Env): Response {
  void env;
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "set-cookie": sessao.cookieLimpar(seguro(req)),
    },
  });
}

async function verConfig(env: Env): Promise<Response> {
  const cfg = await env.DB.prepare(
    "select timezone, tg_chat_id, report_slot from settings where id = 1"
  ).first<{
    timezone: string;
    tg_chat_id: string | null;
    report_slot: string | null;
  }>();

  return json({
    timezone: cfg?.timezone ?? env.TIMEZONE,
    telegram: Boolean(cfg?.tg_chat_id),
    report_slot: cfg?.report_slot ?? "22:00",
    water_target: Number(env.WATER_TARGET),
  });
}

async function verHoje(req: Request, env: Env): Promise<Response> {
  const hoje = partesLocais(agoraSeg(), env.TIMEZONE).data;
  const data = new URL(req.url).searchParams.get("date") ?? hoje;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    return json({ erro: "date precisa ser YYYY-MM-DD" }, 400);
  }

  const [linhas, eventos] = await Promise.all([
    habitos.progresso(env, data),
    env.DB.prepare(
      `select e.id, e.habit_id, h.label, h.unit, e.value,
              e.occurred_at, e.session_id
         from event e
         join habit h on h.id = e.habit_id
        where e.local_date = ? and e.deleted_at is null
        order by e.occurred_at desc, e.created_at desc
        limit 200`
    )
      .bind(data)
      .all<{
        id: string;
        habit_id: string;
        label: string;
        unit: string;
        value: number;
        occurred_at: number;
        session_id: string | null;
      }>(),
  ]);

  return json({ data, hoje: data === hoje, habitos: linhas, eventos: eventos.results });
}

async function verLembretes(env: Env): Promise<Response> {
  const r = await env.DB.prepare(
    `select r.id, r.habit_id, h.label, r.slot, r.weekdays, r.kind,
            r.follow_up_minutes, r.cooldown_minutes
       from reminder r
       join habit h on h.id = r.habit_id
      where r.active = 1 and h.active = 1
      order by r.slot, h.sort_order`
  ).all<{
    id: string;
    habit_id: string;
    label: string;
    slot: string;
    weekdays: string;
    kind: string;
    follow_up_minutes: number | null;
    cooldown_minutes: number;
  }>();

  return json({ lembretes: r.results });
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

async function alterarSessao(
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

  const n = corpo.deleted
    ? await db.apagarSessao(env, id)
    : await db.restaurarSessao(env, id);

  if (n === 0) {
    return json(
      {
        erro: corpo.deleted
          ? "sessao ja apagada ou inexistente"
          : "sessao nao estava apagada",
      },
      404
    );
  }
  return json({ ok: true, session_id: id, deleted: corpo.deleted, eventos: n });
}

async function verSemana(req: Request, env: Env): Promise<Response> {
  const hoje = partesLocais(agoraSeg(), env.TIMEZONE).data;
  const data = new URL(req.url).searchParams.get("date") ?? hoje;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    return json({ erro: "date precisa ser YYYY-MM-DD" }, 400);
  }

  const r = await resumo.montar(env, data);
  const enviado = await env.DB.prepare(
    "select 1 from relatorio_semanal where semana = ?"
  )
    .bind(r.semana)
    .first();

  return json({ ...r, enviado: Boolean(enviado) });
}

async function dispararResumo(req: Request, env: Env): Promise<Response> {
  let corpo: { date?: unknown; dry_run?: unknown } = {};
  try {
    corpo = await req.json<{ date?: unknown; dry_run?: unknown }>();
  } catch {
    // corpo vazio: usa hoje
  }

  const data =
    typeof corpo.date === "string"
      ? corpo.date
      : partesLocais(agoraSeg(), env.TIMEZONE).data;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    return json({ erro: "date precisa ser YYYY-MM-DD" }, 400);
  }

  const cfg = await env.DB.prepare(
    "select report_slot from settings where id = 1"
  ).first<{ report_slot: string | null }>();
  const slot = cfg?.report_slot ?? "22:00";
  const agora = epochDoSlot(data, slot, env.TIMEZONE);

  return json(await resumo.executar(env, agora, corpo.dry_run === true));
}
