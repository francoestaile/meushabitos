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
import { epochDoSlot, horaLocal, partesLocais, agoraSeg } from "./tempo";
import { novoId } from "./ids";
import * as db from "./dados";
import * as habitos from "./habitos";
import * as lembretes from "./lembretes";
import * as estatisticas from "./estatisticas";
import * as treinos from "./treinos";
import { executar } from "./scheduler";
import * as resumo from "./resumo";
import * as sessao from "./sessao";
import * as backup from "./backup";

const MAX_NOTA = 500;
const MAX_CHAVE = 120;

/**
 * Habitos que fazem parte do comportamento fixo do app: Agua, Corrida e
 * Controle de peso. Nao podem ser desativados nem excluidos.
 */
export const HABITOS_FIXOS = new Set(["water", "run_min"]);

export function ehHabitoFixo(h: {
  id: string;
  alias?: string | null;
  kind?: string | null;
  medida?: boolean;
}): boolean {
  return (
    HABITOS_FIXOS.has(h.id) ||
    h.kind === "medida" ||
    h.medida === true ||
    h.alias === "peso"
  );
}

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

  if (partes[1] === "lembretes") {
    if (req.method === "GET" && !partes[2]) return verLembretes(env);
    if (req.method === "PUT" && partes[2]) {
      return alterarLembretes(req, env, decodeURIComponent(partes[2]));
    }
  }

  if (partes[1] === "habitos") {
    if (req.method === "GET" && !partes[2]) return verHabitos(env);
    if (req.method === "POST" && !partes[2]) return criarHabito(req, env);
    if (req.method === "PATCH" && partes[2]) {
      return alterarHabito(req, env, decodeURIComponent(partes[2]));
    }
    if (req.method === "DELETE" && partes[2]) {
      return excluirHabito(env, decodeURIComponent(partes[2]));
    }
  }

  if (partes[1] === "treinos") {
    if (req.method === "GET" && !partes[2]) return verTreinos(req, env);
    if (req.method === "GET" && partes[2]) return verTreino(env, decodeURIComponent(partes[2]));
    if (req.method === "POST" && !partes[2]) return criarTreino(req, env);
  }

  if (partes[1] === "peso") {
    if (req.method === "GET" && !partes[2]) return verPeso(env);
    if (req.method === "PUT" && partes[2] === "config") return configurarPeso(req, env);
  }

  if (partes[1] === "stats" && req.method === "GET") {
    return verStats(req, env);
  }

  if (partes[1] === "export.csv" && req.method === "GET") {
    return exportarCsv(req, env);
  }

  if (partes[1] === "backup") {
    if (req.method === "GET" && !partes[2]) return baixarBackup(req, env);
    if (req.method === "POST" && partes[2] === "restore") return restaurarBackup(req, env);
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
  if (env.LOCAL_DEV_OPEN && !env.APP_TOKEN) return true;

  const cabecalho = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(cabecalho);
  if (m && env.APP_TOKEN && (await iguaisSeguro(m[1], env.APP_TOKEN))) return true;

  const valor = sessao.lerCookie(req);
  if (!valor) return false;
  return sessao.sessaoValida(env, valor);
}

function seguro(req: Request): boolean {
  const forwarded = req.headers.get("x-forwarded-proto");
  if (forwarded) return forwarded.split(",")[0].trim() === "https";
  return new URL(req.url).protocol === "https:";
}

async function entrar(req: Request, env: Env): Promise<Response> {
  let corpo: { token?: unknown };
  try {
    corpo = (await req.json()) as { token?: unknown };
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
              e.occurred_at, e.session_id, e.note, e.resposta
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
        note: string | null;
        resposta: string | null;
      }>(),
  ]);

  return json({ data, hoje: data === hoje, habitos: linhas, eventos: eventos.results });
}

async function verLembretes(env: Env): Promise<Response> {
  return json({ lembretes: await lembretes.listar(env) });
}

async function verHabitos(env: Env): Promise<Response> {
  return json({ habitos: await habitos.todos(env) });
}

interface CorpoHabito {
  label?: unknown;
  unit?: unknown;
  alias?: unknown;
  emoji?: unknown;
  default_value?: unknown;
  target_value?: unknown;
  target_period?: unknown;
  target_mode?: unknown;
  log_mode?: unknown;
  rep_presets?: unknown;
}

async function aliasExiste(env: Env, alias: string): Promise<boolean> {
  const r = await env.DB.prepare("select 1 from habit where alias = ?")
    .bind(alias)
    .first();
  return Boolean(r);
}

async function criarHabito(req: Request, env: Env): Promise<Response> {
  let corpo: CorpoHabito;
  try {
    corpo = (await req.json()) as CorpoHabito;
  } catch {
    return json({ erro: "json invalido" }, 400);
  }

  const label = typeof corpo.label === "string" ? corpo.label.trim() : "";
  const unit = typeof corpo.unit === "string" ? corpo.unit.trim() : "";
  if (!label) return json({ erro: "label obrigatorio" }, 400);
  if (!unit) return json({ erro: "unit obrigatorio" }, 400);

  let alias =
    typeof corpo.alias === "string" && corpo.alias.trim()
      ? corpo.alias.trim()
      : habitos.sugerirAlias(label);
  if (await aliasExiste(env, alias)) {
    const base = alias.slice(0, 17);
    let n = 2;
    while (await aliasExiste(env, `${base}${n}`)) n++;
    alias = `${base}${n}`;
  }

  let alvo: number | null = null;
  if (
    corpo.target_value !== undefined &&
    corpo.target_value !== null &&
    corpo.target_value !== ""
  ) {
    const v = Number(corpo.target_value);
    if (!Number.isFinite(v) || v <= 0) {
      return json({ erro: "target_value precisa ser numero > 0" }, 400);
    }
    alvo = v;
  }

  let valorPadrao: number | null = null;
  if (
    corpo.default_value !== undefined &&
    corpo.default_value !== null &&
    corpo.default_value !== ""
  ) {
    const v = Number(corpo.default_value);
    if (!Number.isFinite(v) || v <= 0) {
      return json({ erro: "default_value precisa ser numero > 0" }, 400);
    }
    valorPadrao = v;
  }

  const periodo =
    typeof corpo.target_period === "string" ? corpo.target_period : "week";
  const modo = typeof corpo.target_mode === "string" ? corpo.target_mode : "days";
  const emojiBruto = typeof corpo.emoji === "string" ? corpo.emoji.trim() : "";
  if (emojiBruto.length > 8) {
    return json({ erro: "emoji precisa ter no máximo 8 caracteres" }, 400);
  }
  const emoji = emojiBruto || null;
  const logMode = habitos.normalizarLogMode(corpo.log_mode);
  const repPresets = habitos.normalizarRepPresets(corpo.rep_presets);

  try {
    const item = await habitos.criar(env, {
      label,
      unit,
      alias,
      emoji,
      defaultValue: valorPadrao,
      targetValue: alvo,
      targetPeriod: alvo === null ? null : periodo,
      targetMode: alvo === null ? null : modo,
      logMode,
      repPresets,
    });
    return json({ ok: true, habito: item }, 201);
  } catch (e) {
    if (!(e instanceof habitos.ErroHabito)) throw e;
    return json({ erro: e.message }, 400);
  }
}

interface CorpoHabitoPatch {
  active?: unknown;
  meta?: unknown;
  label?: unknown;
  unit?: unknown;
  emoji?: unknown;
  default_value?: unknown;
  log_mode?: unknown;
  rep_presets?: unknown;
}

async function alterarHabito(
  req: Request,
  env: Env,
  id: string
): Promise<Response> {
  let corpo: CorpoHabitoPatch;
  try {
    corpo = (await req.json()) as CorpoHabitoPatch;
  } catch {
    return json({ erro: "json invalido" }, 400);
  }

  const antes = (await habitos.todos(env)).find((h) => h.id === id);
  if (!antes) return json({ erro: "habito inexistente" }, 404);

  const mexeuAtivo = typeof corpo.active === "boolean";
  if (ehHabitoFixo(antes) && mexeuAtivo && corpo.active === false) {
    return json(
      { erro: "Este hábito é fixo no app e não pode ser desativado." },
      409
    );
  }
  const mexeuMeta = Object.prototype.hasOwnProperty.call(corpo, "meta");
  const mexeuLabel = typeof corpo.label === "string";
  const mexeuUnit = typeof corpo.unit === "string";
  const mexeuEmoji = Object.prototype.hasOwnProperty.call(corpo, "emoji");
  const mexeuDefault = Object.prototype.hasOwnProperty.call(corpo, "default_value");
  const mexeuLogMode = Object.prototype.hasOwnProperty.call(corpo, "log_mode");
  const mexeuRepPresets = Object.prototype.hasOwnProperty.call(corpo, "rep_presets");

  if (!mexeuAtivo && !mexeuMeta && !mexeuLabel && !mexeuUnit && !mexeuEmoji && !mexeuDefault && !mexeuLogMode && !mexeuRepPresets) {
    return json({ erro: "nenhum campo para atualizar" }, 400);
  }

  try {
    if (mexeuLabel || mexeuUnit || mexeuEmoji || mexeuDefault || mexeuLogMode || mexeuRepPresets) {
      const label = mexeuLabel ? String(corpo.label).trim() : antes.label;
      const unit = mexeuUnit ? String(corpo.unit).trim() : antes.unit;
      if (label.length < 2 || label.length > 40) {
        return json({ erro: "label precisa ter de 2 a 40 caracteres" }, 400);
      }
      if (unit.length < 1 || unit.length > 12) {
        return json({ erro: "unit precisa ter de 1 a 12 caracteres" }, 400);
      }
      let emoji: string | null = antes.emoji;
      if (mexeuEmoji) {
        const bruto = typeof corpo.emoji === "string" ? corpo.emoji.trim() : "";
        if (bruto.length > 8) {
          return json({ erro: "emoji precisa ter no máximo 8 caracteres" }, 400);
        }
        emoji = bruto || null;
      }
      if (antes.log_mode === "check" && mexeuLabel && label !== antes.label) {
        const item = await habitos.substituirPergunta(
          env,
          id,
          label,
          mexeuAtivo ? Boolean(corpo.active) : true
        );
        // O novo habito herda o emoji da pergunta antiga; se a pessoa escolheu
        // outro no mesmo envio, vale o escolhido.
        if (mexeuEmoji) {
          await env.DB.prepare("update habit set emoji = ? where id = ?")
            .bind(emoji, item.id)
            .run();
          item.emoji = emoji;
        }
        return json({ ok: true, habito: item, substituido: true });
      }
      let valorPadrao = antes.default_value;
      if (mexeuDefault) {
        if (corpo.default_value === null || corpo.default_value === "") {
          valorPadrao = null;
        } else {
          const v = Number(corpo.default_value);
          if (!Number.isFinite(v) || v <= 0) {
            return json({ erro: "default_value precisa ser numero > 0" }, 400);
          }
          valorPadrao = v;
        }
      }
      const logMode = mexeuLogMode ? habitos.normalizarLogMode(corpo.log_mode) : antes.log_mode;
      const repPresets = mexeuRepPresets
        ? habitos.normalizarRepPresets(corpo.rep_presets)
        : antes.rep_presets;
      if (logMode === "set" && antes.parent_id) {
        return json({ erro: "modo por série não pode ser usado em componente de par" }, 400);
      }
      await env.DB.prepare(
        "update habit set label = ?, unit = ?, emoji = ?, default_value = ?, log_mode = ?, rep_presets = ? where id = ?"
      )
        .bind(label, unit, emoji, valorPadrao, logMode, JSON.stringify(repPresets), id)
        .run();
    }

    if (mexeuAtivo) {
      await habitos.definirAtivo(env, id, corpo.active as boolean);
    }
    if (mexeuMeta) {
      if (corpo.meta === null) {
        await habitos.definirMeta(env, id, null);
      } else if (typeof corpo.meta === "object") {
        const m = corpo.meta as {
          valor?: unknown;
          periodo?: unknown;
          modo?: unknown;
        };
        const modoRaw = String(m.modo ?? "sum");
        const modo =
          modoRaw === "sessions" ? "sessions" : modoRaw === "days" ? "days" : "sum";
        await habitos.definirMeta(env, id, {
          valor: Number(m.valor),
          periodo: m.periodo === "week" ? "week" : "day",
          modo,
        });
      } else {
        return json({ erro: "meta precisa ser objeto ou null" }, 400);
      }
    }
  } catch (e) {
    if (!(e instanceof habitos.ErroHabito)) throw e;
    return json({ erro: e.message }, 400);
  }

  const depois = (await habitos.todos(env)).find((h) => h.id === id);
  return json({ ok: true, habito: depois ?? null });
}



async function excluirHabito(env: Env, id: string): Promise<Response> {
  const row = await env.DB.prepare(
    "select id, label, alias, parent_id, kind from habit where id = ?"
  )
    .bind(id)
    .first<{
      id: string;
      label: string;
      alias: string | null;
      parent_id: string | null;
      kind: string | null;
    }>();
  if (!row) return json({ erro: "habito inexistente" }, 404);
  if (ehHabitoFixo(row)) {
    return json(
      { erro: "Este hábito é fixo no app e não pode ser excluído." },
      409
    );
  }
  if (row.parent_id) {
    return json(
      { erro: "Não é possível excluir um componente de par. Desative o hábito principal." },
      400
    );
  }

  const ev = await env.DB.prepare(
    `select 1 from event
      where habit_id in (select id from habit where id = ? or parent_id = ?)
      limit 1`
  )
    .bind(id, id)
    .first();
  if (ev) {
    return json(
      {
        erro:
          "Este hábito já tem registros anteriores e não pode ser excluído. Você pode desativá-lo para ocultá-lo.",
      },
      409
    );
  }

  const chk = await env.DB.prepare(
    `select 1 from checkin
      where habit_id in (select id from habit where id = ? or parent_id = ?)
      limit 1`
  )
    .bind(id, id)
    .first();
  if (chk) {
    return json(
      {
        erro:
          "Este hábito já tem histórico de lembretes e não pode ser excluído. Você pode desativá-lo para ocultá-lo.",
      },
      409
    );
  }

  await env.DB.batch([
    env.DB.prepare(
      `delete from reminder_log
        where reminder_id in (
          select id from reminder
           where habit_id in (select id from habit where id = ? or parent_id = ?)
        )`
    ).bind(id, id),
    env.DB.prepare(
      `delete from reminder
        where habit_id in (select id from habit where id = ? or parent_id = ?)`
    ).bind(id, id),
    env.DB.prepare("delete from habit where parent_id = ?").bind(id),
    env.DB.prepare("delete from habit where id = ?").bind(id),
  ]);

  return json({ ok: true, id, excluido: true });
}
interface CorpoLembrete {
  ativo?: unknown;
  faixa?: unknown;
  slot?: unknown;
  slots?: unknown;
}

async function alterarLembretes(
  req: Request,
  env: Env,
  habitId: string
): Promise<Response> {
  let corpo: CorpoLembrete;
  try {
    corpo = (await req.json()) as CorpoLembrete;
  } catch {
    return json({ erro: "json invalido" }, 400);
  }

  const temAtivo = typeof corpo.ativo === "boolean";
  const temFaixa = typeof corpo.faixa === "string" && corpo.faixa.trim().length > 0;
  const temSlot = typeof corpo.slot === "string" && corpo.slot.trim().length > 0;
  const temSlots = Array.isArray(corpo.slots);
  if ([temAtivo, temFaixa, temSlot, temSlots].filter(Boolean).length !== 1) {
    return json({ erro: "envie apenas ativo, slots, faixa ou slot" }, 400);
  }

  try {
    if (temAtivo) {
      const r = await lembretes.definirLigado(env, habitId, corpo.ativo as boolean);
      return json({ ok: true, ...r });
    }
    if (temFaixa) {
      const r = await lembretes.definirFaixa(env, habitId, corpo.faixa as string);
      return json({ ok: true, ...r });
    }
    if (temSlots) {
      const slots = (corpo.slots as unknown[]).filter((s): s is string => typeof s === "string");
      const r = await lembretes.definirSlots(env, habitId, slots);
      return json({ ok: true, ...r });
    }
    const r = await lembretes.definirHorario(env, habitId, corpo.slot as string);
    return json({ ok: true, ...r });
  } catch (e) {
    if (!(e instanceof lembretes.ErroLembrete)) throw e;
    return json({ erro: e.message }, 400);
  }
}

function diasDaQuery(req: Request, padrao: number): number | null {
  const raw = new URL(req.url).searchParams.get("days");
  if (raw === null || raw === "") return padrao;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 3650) return null;
  return n;
}

async function verTreinos(req: Request, env: Env): Promise<Response> {
  const dias = diasDaQuery(req, 365);
  if (dias === null) return json({ erro: "days precisa ser 1..3650" }, 400);
  return json({ treinos: await treinos.listar(env, dias) });
}

async function verTreino(env: Env, id: string): Promise<Response> {
  const treino = await treinos.obter(env, id);
  if (!treino) return json({ erro: "treino inexistente" }, 404);
  return json({ treino });
}

async function criarTreino(req: Request, env: Env): Promise<Response> {
  let corpo: treinos.EntradaTreino;
  try {
    corpo = (await req.json()) as treinos.EntradaTreino;
  } catch {
    return json({ erro: "json invalido" }, 400);
  }

  try {
    const treino = await treinos.criar(env, corpo);
    return json({ ok: true, treino }, 201);
  } catch (e) {
    if (!(e instanceof treinos.ErroTreino)) throw e;
    return json({ erro: e.message }, 400);
  }
}

interface LeituraPeso {
  data: string;
  hora: number;
  valor: number;
  occurred_at: number;
}

interface EstadoPeso {
  ativo: boolean;
  habito_id: string | null;
  label: string | null;
  alvo: number | null;
  dia_sugerido: number | null;
  horario: string;
  lembrete: boolean;
  leituras: LeituraPeso[];
}

/** Configuracao + serie efetiva (uma leitura por dia: a ultima vale). */
async function estadoPeso(env: Env): Promise<EstadoPeso> {
  const hab = await env.DB.prepare(
    `select id, label, active, target_value, weigh_weekday
       from habit
      where kind = 'medida' and (alias = 'peso' or label like 'Peso%')
      order by case when alias = 'peso' then 0 else 1 end, sort_order
      limit 1`
  ).first<{
    id: string;
    label: string;
    active: number;
    target_value: number | null;
    weigh_weekday: number | null;
  }>();

  if (!hab) {
    return {
      ativo: false,
      habito_id: null,
      label: null,
      alvo: null,
      dia_sugerido: null,
      horario: "07:30",
      lembrete: false,
      leituras: [],
    };
  }

  const [lembrete, leituras] = await Promise.all([
    env.DB.prepare(
      "select slot, active from reminder where habit_id = ? order by active desc, slot limit 1"
    )
      .bind(hab.id)
      .first<{ slot: string; active: number }>(),
    env.DB.prepare(
      `select local_date as data, local_hour as hora, value as valor, occurred_at
         from event
        where habit_id = ? and deleted_at is null
        order by occurred_at`
    )
      .bind(hab.id)
      .all<LeituraPeso>(),
  ]);

  // A consulta vem em ordem crescente: a ultima do dia sobrescreve.
  const porDia = new Map<string, LeituraPeso>();
  for (const l of leituras.results) porDia.set(l.data, l);

  return {
    ativo: Boolean(hab.active),
    habito_id: hab.id,
    label: hab.label,
    alvo: hab.target_value,
    dia_sugerido: hab.weigh_weekday,
    horario: lembrete?.slot ?? "07:30",
    lembrete: Boolean(lembrete?.active),
    leituras: [...porDia.values()].sort((a, b) => a.data.localeCompare(b.data)),
  };
}

async function verPeso(env: Env): Promise<Response> {
  return json(await estadoPeso(env));
}

interface CorpoPeso {
  ativo?: unknown;
  dia_semana?: unknown;
  horario?: unknown;
  lembrete?: unknown;
  alvo?: unknown;
}

async function configurarPeso(req: Request, env: Env): Promise<Response> {
  let corpo: CorpoPeso;
  try {
    corpo = (await req.json()) as CorpoPeso;
  } catch {
    return json({ erro: "json invalido" }, 400);
  }

  const ativo = typeof corpo.ativo === "boolean" ? corpo.ativo : undefined;
  if (ativo === false) {
    return json(
      { erro: "O controle de peso é fixo no app e não pode ser desativado." },
      409
    );
  }
  const lembrete = typeof corpo.lembrete === "boolean" ? corpo.lembrete : undefined;

  let dia: number | null | undefined;
  if (corpo.dia_semana !== undefined) {
    if (corpo.dia_semana === null || corpo.dia_semana === "") {
      dia = null;
    } else {
      const n = Number(corpo.dia_semana);
      if (!Number.isInteger(n) || n < 1 || n > 7) {
        return json({ erro: "dia_semana precisa ser 1..7 ou vazio" }, 400);
      }
      dia = n;
    }
  }

  let horario: string | undefined;
  if (corpo.horario !== undefined) {
    horario = String(corpo.horario);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(horario)) {
      return json({ erro: "horario precisa ser HH:MM" }, 400);
    }
  }

  let alvo: number | null | undefined;
  if (corpo.alvo !== undefined) {
    if (corpo.alvo === null || corpo.alvo === "") {
      alvo = null;
    } else {
      const n = Number(corpo.alvo);
      if (!Number.isFinite(n) || n < 20 || n > 400) {
        return json({ erro: "o peso-alvo precisa ficar entre 20 e 400 kg" }, 400);
      }
      alvo = Math.round(n * 10) / 10;
    }
  }

  let hab = await env.DB.prepare(
    `select id from habit
      where kind = 'medida' and (alias = 'peso' or label like 'Peso%')
      limit 1`
  ).first<{ id: string }>();

  if (!hab) {
    let alias = "peso";
    for (let i = 2; i <= 5; i++) {
      const ocupado = await env.DB.prepare("select id from habit where alias = ?")
        .bind(alias)
        .first();
      if (!ocupado) break;
      alias = `peso_${i}`;
    }
    const criado = await habitos.criar(env, {
      label: "Peso",
      unit: "kg",
      alias,
      emoji: "⚖️",
      kind: "medida",
      logMode: "value",
    });
    hab = { id: criado.id };
  }

  if (!hab) return json(await estadoPeso(env));

  if (ativo !== undefined) await habitos.definirAtivo(env, hab.id, ativo);
  if (alvo !== undefined) {
    await env.DB.prepare("update habit set target_value = ? where id = ?")
      .bind(alvo, hab.id)
      .run();
  }
  if (dia !== undefined) {
    await env.DB.prepare("update habit set weigh_weekday = ? where id = ?")
      .bind(dia, hab.id)
      .run();
  }

  if (dia !== undefined || horario !== undefined || lembrete !== undefined) {
    const linha = await env.DB.prepare(
      "select id, slot, active from reminder where habit_id = ? order by active desc, slot limit 1"
    )
      .bind(hab.id)
      .first<{ id: string; slot: string; active: number }>();
    const cfgHab = await env.DB.prepare("select weigh_weekday from habit where id = ?")
      .bind(hab.id)
      .first<{ weigh_weekday: number | null }>();
    const diaFinal = cfgHab?.weigh_weekday ?? null;
    const horaFinal = horario ?? linha?.slot ?? "07:30";
    const ligar = lembrete !== undefined ? lembrete : Boolean(linha?.active);

    if (ligar && diaFinal) {
      const existente = await env.DB.prepare(
        "select id from reminder where habit_id = ? and slot = ?"
      )
        .bind(hab.id, horaFinal)
        .first<{ id: string }>();
      // Um lembrete ativo por vez; historico (checkin/reminder_log) fica.
      await env.DB.prepare("update reminder set active = 0 where habit_id = ?")
        .bind(hab.id)
        .run();
      if (existente) {
        await env.DB.prepare("update reminder set active = 1, weekdays = ? where id = ?")
          .bind(String(diaFinal), existente.id)
          .run();
      } else {
        await env.DB.prepare(
          `insert into reminder
             (id, habit_id, prompt, slot, weekdays, kind, follow_up_minutes,
              cooldown_minutes, max_skips, active)
           values (?, ?, ?, ?, ?, 'simple', null, 45, 0, 1)`
        )
          .bind(
            novoId("rem"),
            hab.id,
            "Dia de registrar o peso? Responda com o valor em kg, por exemplo 82,4.",
            horaFinal,
            String(diaFinal)
          )
          .run();
      }
    } else {
      await env.DB.prepare("update reminder set active = 0 where habit_id = ?")
        .bind(hab.id)
        .run();
    }
  }

  return json(await estadoPeso(env));
}

async function verStats(req: Request, env: Env): Promise<Response> {
  const dias = diasDaQuery(req, 365);
  if (dias === null) return json({ erro: "days precisa ser 1..3650" }, 400);

  const data = new URL(req.url).searchParams.get("date") ?? undefined;
  if (data !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    return json({ erro: "date precisa ser YYYY-MM-DD" }, 400);
  }

  return json(await estatisticas.montar(env, dias, data));
}

async function exportarCsv(req: Request, env: Env): Promise<Response> {
  const dias = diasDaQuery(req, 365);
  if (dias === null) return json({ erro: "days precisa ser 1..3650" }, 400);

  const params = new URL(req.url).searchParams;
  const data = params.get("date") ?? undefined;
  if (data !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    return json({ erro: "date precisa ser YYYY-MM-DD" }, 400);
  }
  const habitId = params.get("habit") ?? undefined;
  if (habitId !== undefined && !/^[A-Za-z0-9_-]{1,64}$/.test(habitId)) {
    return json({ erro: "habit invalido" }, 400);
  }

  const csv = await estatisticas.csv(env, dias, data, habitId);
  const hoje = data ?? partesLocais(agoraSeg(), env.TIMEZONE).data;
  const nome = habitId ? `historico-${habitId}-${hoje}` : `habitos-${hoje}`;
  return new Response("\uFEFF" + csv, {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${nome}.csv"`,
      "cache-control": "no-store",
    },
  });
}

function origemValida(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const origemHost = new URL(origin).host.toLowerCase();
    const hostHeader = (
      req.headers.get("x-forwarded-host") ||
      req.headers.get("host") ||
      new URL(req.url).host
    )
      .split(",")[0]
      .trim()
      .toLowerCase();
    return Boolean(hostHeader) && origemHost === hostHeader;
  } catch {
    return false;
  }
}

async function baixarBackup(req: Request, env: Env): Promise<Response> {
  const modo = new URL(req.url).searchParams.get("modo");
  const { dataArquivo, backup: dados } = await backup.exportar(env, modo);
  return new Response(JSON.stringify(dados, null, 2), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="habitos-backup-${dataArquivo}.json"`,
      "cache-control": "no-store",
    },
  });
}

async function restaurarBackup(req: Request, env: Env): Promise<Response> {
  if (!origemValida(req)) {
    return json({ erro: "origem nao permitida" }, 403);
  }
  const lenHeader = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(lenHeader) && lenHeader > backup.MAX_BACKUP_BYTES) {
    return json({ erro: "arquivo de backup acima do limite (15 MB)" }, 413);
  }
  let texto: string;
  try {
    texto = await req.text();
  } catch {
    return json({ erro: "nao foi possivel ler o arquivo" }, 400);
  }
  if (texto.length > backup.MAX_BACKUP_BYTES) {
    return json({ erro: "arquivo de backup acima do limite (15 MB)" }, 413);
  }
  let corpo: unknown;
  try {
    corpo = JSON.parse(texto);
  } catch {
    return json({ erro: "arquivo JSON invalido" }, 400);
  }

  try {
    const resultado = await backup.restaurar(env, corpo);
    return json(resultado, 200);
  } catch (e) {
    if (!(e instanceof backup.ErroBackup)) throw e;
    return json({ erro: e.message }, 400);
  }
}

interface CorpoEvento {
  habit_id?: unknown;
  value?: unknown;
  occurred_at?: unknown;
  session_id?: unknown;
  idempotency_key?: unknown;
  note?: unknown;
  resposta?: unknown;
}

async function criarEvento(req: Request, env: Env): Promise<Response> {
  let corpo: CorpoEvento;
  try {
    corpo = (await req.json()) as CorpoEvento;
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

  if (habito.kind === "medida" && (valor < 20 || valor > 400)) {
    return json({ erro: "o peso precisa ficar entre 20 e 400 kg" }, 400);
  }

  let resposta: string | null = null;
  if (corpo.resposta !== undefined) {
    if (habito.log_mode !== "check" || corpo.resposta !== "nao") {
      return json({ erro: "resposta so aceita 'nao' em pergunta sim/nao" }, 400);
    }
    resposta = "nao";
  }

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
      : habitId === "bike_km" || /^pedal/i.test(habito.label)
      ? `ses_bike_${crypto.randomUUID()}`
      : null;

  if (habito.log_mode === "check") {
    const dia = partesLocais(ocorrido, env.TIMEZONE).data;
    const ja = await db.eventoDoDia(env, habitId, dia);
    if (ja) {
      const h = horaLocal(ja.occurred_at, env.TIMEZONE);
      return json({ erro: `já registrado hoje às ${h}`, ja_registrado: true, hora: h, event_id: ja.id }, 409);
    }
  }

  if (habitId === "water") {
    const guarda = Number(env.WATER_TAP_GUARD_SECONDS ?? "60");
    const janela = Number.isFinite(guarda) && guarda >= 0 ? Math.floor(guarda) : 60;
    const agora = Math.floor(Date.now() / 1000);
    const recente = await db.ultimoEventoRecente(env, "water", janela, agora);
    if (recente) {
      const ha = Math.max(1, agora - recente.created_at);
      return json({ erro: `já registrado há ${ha} s`, guardado: true, segundos: ha }, 409);
    }
  }

  const id = await db.inserirEvento(env, {
    habitId,
    valor,
    ocorridoEm: ocorrido,
    origem: "pwa",
    chave,
    sessaoId: sessao,
    nota,
    resposta,
  });

  if (!id) return json({ duplicado: true, idempotency_key: chave }, 200);
  return json({ id, idempotency_key: chave, habit_id: habitId, value: valor }, 201);
}

async function dispararScheduler(req: Request, env: Env): Promise<Response> {
  let corpo: { slot?: unknown; date?: unknown; dry_run?: unknown } = {};
  try {
    corpo = (await req.json()) as { slot?: unknown; date?: unknown; dry_run?: unknown };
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
  let corpo: { deleted?: unknown; value?: unknown };
  try {
    corpo = (await req.json()) as { deleted?: unknown; value?: unknown };
  } catch {
    return json({ erro: "json invalido" }, 400);
  }

  if (corpo.value !== undefined) {
    const valor = Number(corpo.value);
    if (!Number.isFinite(valor) || valor <= 0) {
      return json({ erro: "value precisa ser numero > 0" }, 400);
    }
    const mudou = await db.alterarValorEvento(env, id, valor);
    if (!mudou) return json({ erro: "evento inexistente ou apagado" }, 404);
    return json({ ok: true, id, value: valor });
  }

  if (typeof corpo.deleted !== "boolean") {
    return json({ erro: "deleted precisa ser true ou false (ou envie value)" }, 400);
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
    corpo = (await req.json()) as { deleted?: unknown };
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
    corpo = (await req.json()) as { date?: unknown; dry_run?: unknown };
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
