/**
 * Servico de habitos: tudo que o Telegram (e depois o PWA) precisa para
 * listar, criar, ativar/desativar e medir habitos.
 *
 * A regra do projeto: o codigo nao conhece habito nenhum pelo nome. Agua,
 * corrida, leitura e o que voce criar depois saem todos desta mesma tabela.
 * Por isso o menu vem do banco e as metas tambem.
 */

import type { Env } from "./env";
import { novoId } from "./ids";
import { semanaLocal } from "./tempo";

export class ErroHabito extends Error {}

export interface Meta {
  valor: number;
  periodo: "day" | "week";
  modo: "sum" | "sessions" | "days";
}

export interface Filho {
  id: string;
  label: string;
  unit: string;
  default_value: number | null;
}

export interface ItemMenu {
  id: string;
  label: string;
  alias: string | null;
  emoji: string | null;
  unit: string;
  default_value: number | null;
  log_mode: "value" | "set";
  rep_presets: number[];
  kind: "single" | "pair";
  filhos: Filho[];
  meta: Meta | null;
}

export interface HabitoRef {
  id: string;
  label: string;
  alias: string | null;
  active: boolean;
}

export interface NovoHabito {
  label: string;
  unit: string;
  alias: string;
  emoji?: string | null;
  defaultValue?: number | null;
  targetValue?: number | null;
  targetPeriod?: string | null;
  targetMode?: string | null;
  logMode?: string | null;
  repPresets?: number[] | null;
  parentId?: string | null;
}

export interface LinhaProgresso {
  item: ItemMenu;
  /** Totais do habito e dos filhos, na ordem: pai/single, depois filhos. */
  valores: Array<{ id: string; unit: string; hoje: number; semana: number }>;
  sessoes_semana: number;
  meta: Meta | null;
  meta_feita: number;
  bateu: boolean;
}

// -----------------------------------------------------------------------------
// Linhas do banco
// -----------------------------------------------------------------------------

interface HabitoRow {
  id: string;
  label: string;
  unit: string;
  default_value: number | null;
  alias: string | null;
  emoji: string | null;
  parent_id: string | null;
  target_value: number | null;
  target_period: string | null;
  target_mode: string | null;
  log_mode: string | null;
  rep_presets: string | null;
  active: number;
  sort_order: number;
}

const COLUNAS = `
  id, label, unit, default_value, alias, emoji, parent_id,
  target_value, target_period, target_mode, log_mode, rep_presets, active, sort_order
`;

/** "Corrida (min)" -> "Corrida". Usado so para o rotulo do menu. */
function rotuloMenu(label: string): string {
  const m = /^(.+?)\s*\([^)]*\)\s*$/.exec(label);
  return m ? m[1].trim() : label;
}

/** Metas antigas (`target_daily`) nao contam mais: so as colunas novas. */
function metaDe(row: {
  target_value: number | null;
  target_period: string | null;
  target_mode: string | null;
}): Meta | null {
  if (row.target_value === null || row.target_value === undefined) return null;
  const periodo = row.target_period === "week" ? "week" : "day";
  const modo =
    row.target_mode === "sessions" ? "sessions" : row.target_mode === "days" ? "days" : "sum";
  return { valor: Number(row.target_value), periodo, modo };
}

export function parseRepPresets(raw: string | null | undefined): number[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    const nums = v.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0);
    return [...new Set(nums)].slice(0, 12);
  } catch {
    return [];
  }
}

export function normalizarRepPresets(vals: unknown): number[] {
  const arr = Array.isArray(vals) ? vals : typeof vals === "string" ? vals.split(/[,\s]+/) : [];
  const nums = arr
    .map((x) => Number(String(x).replace(",", ".")))
    .filter((x) => Number.isFinite(x) && x > 0);
  return [...new Set(nums)].slice(0, 12);
}

export function normalizarLogMode(v: unknown): "value" | "set" {
  return v === "set" ? "set" : "value";
}

function itemDe(row: HabitoRow, filhos: Filho[]): ItemMenu {
  return {
    id: row.id,
    label: rotuloMenu(row.label),
    alias: row.alias,
    emoji: row.emoji,
    unit: row.unit,
    default_value: row.default_value,
    log_mode: normalizarLogMode(row.log_mode),
    rep_presets: parseRepPresets(row.rep_presets),
    kind: filhos.length ? "pair" : "single",
    filhos,
    meta: metaDe(row),
  };
}

// -----------------------------------------------------------------------------
// Menu
// -----------------------------------------------------------------------------

/**
 * Habitos que aparecem para o usuario: pais (ou solteiros) ativos, com seus
 * filhos. Filho de par nao vira botao proprio — "Corrida", nunca "Corrida (km)".
 */
export async function menu(env: Env): Promise<ItemMenu[]> {
  const [pais, filhos] = await Promise.all([
    env.DB.prepare(
      `select ${COLUNAS} from habit
        where active = 1 and parent_id is null
        order by sort_order`
    ).all<HabitoRow>(),
    env.DB.prepare(
      `select ${COLUNAS} from habit
        where active = 1 and parent_id is not null
        order by sort_order`
    ).all<HabitoRow>(),
  ]);

  const porPai = new Map<string, Filho[]>();
  for (const f of filhos.results) {
    const lista = porPai.get(f.parent_id as string) ?? [];
    lista.push({
      id: f.id,
      label: rotuloMenu(f.label),
      unit: f.unit,
      default_value: f.default_value,
    });
    porPai.set(f.parent_id as string, lista);
  }

  return pais.results.map((p) => itemDe(p, porPai.get(p.id) ?? []));
}

export function normalizarChave(chave: string): string {
  return chave.trim().replace(/^\//, "").toLowerCase();
}

/** "Alongamento de pernas" -> "alongamento_de_pernas". */
export function sugerirAlias(nome: string): string {
  const base = nome
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^[^a-z]+/, "");
  const curto = (base || "habito").slice(0, 20);
  return curto.length < 2 ? `${curto}1`.slice(0, 20) : curto;
}

type LinhaHabito = {
  id: string;
  label: string;
  alias: string | null;
  active: number;
};

function comoRef(row: LinhaHabito): HabitoRef {
  return {
    id: row.id,
    label: rotuloMenu(row.label),
    alias: row.alias,
    active: Boolean(row.active),
  };
}

/**
 * Acha por id OU alias, inclusive desativado (para poder reativar).
 *
 * Se nao houver acerto exato, aceita um prefixo unico com 3+ letras: "pedal"
 * acha "pedalar", "corr" acha "correr". Prefixo ambiguo ("run" para run_min e
 * run_km) continua sem resposta, em vez de escolher no chute.
 */
export async function resolver(env: Env, chave: string): Promise<HabitoRef | null> {
  // Id e case-sensitive (novoId gera maiusculas); alias e sempre minusculo.
  // Por isso o id usa o texto como veio e o alias usa a versao normalizada.
  const bruto = chave.trim().replace(/^\//, "");
  const k = bruto.toLowerCase();
  const row = await env.DB.prepare(
    `select id, label, alias, active from habit
      where id = ? or (alias is not null and alias = ?)
      limit 1`
  )
    .bind(bruto, k)
    .first<LinhaHabito>();
  if (row) return comoRef(row);
  if (k.length < 3) return null;

  const todos = await env.DB.prepare(
    "select id, label, alias, active from habit order by sort_order"
  ).all<LinhaHabito>();

  const porPrefixo = todos.results.filter(
    (h) => h.id.toLowerCase().startsWith(k) || (h.alias ?? "").startsWith(k)
  );
  return porPrefixo.length === 1 ? comoRef(porPrefixo[0]) : null;
}

// -----------------------------------------------------------------------------
// Criar / ativar
// -----------------------------------------------------------------------------

const ALIAS_OK = /^[a-z][a-z0-9_]{1,19}$/;

export async function criar(env: Env, p: NovoHabito): Promise<ItemMenu> {
  const label = (p.label ?? "").trim();
  const unit = (p.unit ?? "").trim();
  const alias = normalizarChave(p.alias ?? "");

  if (label.length < 2 || label.length > 40) {
    throw new ErroHabito("O nome precisa ter de 2 a 40 caracteres.");
  }
  if (unit.length < 1 || unit.length > 12) {
    throw new ErroHabito("A unidade precisa ter de 1 a 12 caracteres (ex: km, min, páginas).");
  }
  if (!ALIAS_OK.test(alias)) {
    throw new ErroHabito(
      "O alias precisa comecar com letra e usar so a-z, 0-9 e _ (2 a 20). Ex: alongar"
    );
  }

  let alvo: number | null = null;
  let periodo: string | null = null;
  let modo: string | null = null;
  if (p.targetValue !== null && p.targetValue !== undefined) {
    const v = Number(p.targetValue);
    if (!Number.isFinite(v) || v <= 0) {
      throw new ErroHabito("A meta precisa ser um numero maior que zero.");
    }
    alvo = v;
    periodo = p.targetPeriod ?? "day";
    if (periodo !== "day" && periodo !== "week") {
      throw new ErroHabito("O periodo da meta so pode ser day ou week.");
    }
    modo = p.targetMode ?? "sum";
    if (modo !== "sum" && modo !== "sessions" && modo !== "days") {
      throw new ErroHabito("O modo da meta so pode ser sum, sessions ou days.");
    }
    if ((modo === "sessions" || modo === "days") && periodo !== "week") {
      throw new ErroHabito("Meta por sessões/dias só faz sentido com período semanal.");
    }
  }

  if (p.parentId) {
    const pai = await env.DB.prepare("select id from habit where id = ?")
      .bind(p.parentId)
      .first<{ id: string }>();
    if (!pai) throw new ErroHabito(`Habito pai desconhecido: ${p.parentId}`);
  }

  const repetido = await env.DB.prepare("select id from habit where alias = ?")
    .bind(alias)
    .first<{ id: string }>();
  if (repetido) {
    throw new ErroHabito(`Ja existe um habito com o alias "${alias}".`);
  }

  const ordem = await env.DB.prepare(
    "select coalesce(max(sort_order), 0) + 10 as n from habit"
  ).first<{ n: number }>();

  const id = novoId("hb");
  const valorPadrao =
    p.defaultValue !== null && p.defaultValue !== undefined ? Number(p.defaultValue) : null;
  const logMode = normalizarLogMode(p.logMode);
  const repPresets = logMode === "set" ? normalizarRepPresets(p.repPresets ?? []) : [];
  if (logMode === "set" && p.parentId) {
    throw new ErroHabito("Modo por série não pode ser usado em hábito filho de par.");
  }

  await env.DB.prepare(
    `insert into habit
       (id, label, unit, default_value, sort_order, active,
        alias, emoji, parent_id, target_value, target_period, target_mode, log_mode, rep_presets)
     values (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      label,
      unit,
      valorPadrao,
      Number(ordem?.n ?? 10),
      alias,
      p.emoji ?? null,
      p.parentId ?? null,
      alvo,
      periodo,
      modo,
      logMode,
      JSON.stringify(repPresets)
    )
    .run();

  return {
    id,
    label,
    alias,
    emoji: p.emoji ?? null,
    unit,
    default_value: valorPadrao,
    log_mode: logMode,
    rep_presets: repPresets,
    kind: p.parentId ? "pair" : "single",
    filhos: [],
    meta: alvo === null ? null : { valor: alvo, periodo: periodo as "day" | "week", modo: modo as "sum" | "sessions" | "days" },
  };
}

/**
 * Troca (ou remove) a meta de um habito. `null` apaga a meta e deixa o habito
 * sem placar — e o caso de meditacao hoje.
 */
export async function definirMeta(
  env: Env,
  chave: string,
  meta: Meta | null
): Promise<HabitoRef | null> {
  const h = await resolver(env, chave);
  if (!h) return null;

  if (meta === null) {
    await env.DB.prepare(
      `update habit
          set target_value = null, target_period = null, target_mode = null
        where id = ?`
    )
      .bind(h.id)
      .run();
    return h;
  }

  const valor = Number(meta.valor);
  if (!Number.isFinite(valor) || valor <= 0) {
    throw new ErroHabito("A meta precisa ser um numero maior que zero.");
  }
  if (meta.periodo !== "day" && meta.periodo !== "week") {
    throw new ErroHabito("O periodo da meta so pode ser day ou week.");
  }
  if (meta.modo !== "sum" && meta.modo !== "sessions" && meta.modo !== "days") {
    throw new ErroHabito("O modo da meta so pode ser sum, sessions ou days.");
  }
  if ((meta.modo === "sessions" || meta.modo === "days") && meta.periodo !== "week") {
    throw new ErroHabito("Meta por sessões/dias só faz sentido com período semanal.");
  }

  await env.DB.prepare(
    `update habit
        set target_value = ?, target_period = ?, target_mode = ?
      where id = ?`
  )
    .bind(valor, meta.periodo, meta.modo, h.id)
    .run();

  return h;
}

/**
 * Todos os habitos, inclusive desativados. Serve ao /habito lista, que precisa
 * mostrar o que da para religar.
 */
export async function todos(env: Env): Promise<
  Array<
    HabitoRef & {
      parent_id: string | null;
      emoji: string | null;
      unit: string;
      default_value: number | null;
      log_mode: "value" | "set";
      rep_presets: number[];
      meta: Meta | null;
    }
  >
> {
  const r = await env.DB.prepare(
    `select id, label, alias, active, parent_id, emoji, unit, default_value,
            target_value, target_period, target_mode, log_mode, rep_presets
       from habit order by sort_order`
  ).all<{
    id: string;
    label: string;
    alias: string | null;
    active: number;
    parent_id: string | null;
    emoji: string | null;
    unit: string;
    default_value: number | null;
    target_value: number | null;
    target_period: string | null;
    target_mode: string | null;
    log_mode: string | null;
    rep_presets: string | null;
  }>();

  return r.results.map((h) => ({
    id: h.id,
    label: rotuloMenu(h.label),
    alias: h.alias,
    active: Boolean(h.active),
    parent_id: h.parent_id,
    emoji: h.emoji,
    unit: h.unit,
    default_value: h.default_value,
    log_mode: normalizarLogMode(h.log_mode),
    rep_presets: parseRepPresets(h.rep_presets),
    meta: metaDe(h),
  }));
}

/**
 * Desativar tambem desliga os lembretes do habito (e dos filhos). Reativar
 * NAO religa lembrete: horario e decisao explicita, feita com /lembrete.
 */
export async function definirAtivo(
  env: Env,
  chave: string,
  ativo: boolean
): Promise<HabitoRef | null> {
  const h = await resolver(env, chave);
  if (!h) return null;

  await env.DB.prepare("update habit set active = ? where id = ? or parent_id = ?")
    .bind(ativo ? 1 : 0, h.id, h.id)
    .run();

  if (!ativo) {
    await env.DB.prepare(
      `update reminder set active = 0
        where habit_id in (select id from habit where id = ? or parent_id = ?)`
    )
      .bind(h.id, h.id)
      .run();
  }

  return { ...h, active: ativo };
}

// -----------------------------------------------------------------------------
// Progresso
// -----------------------------------------------------------------------------

/**
 * Totais do dia e da semana para cada item do menu.
 *
 * Tres consultas no total (dia, semana e sessoes), nunca uma por habito.
 * A semana e a semana ISO local (segunda a domingo).
 */
export async function progresso(env: Env, localDate: string): Promise<LinhaProgresso[]> {
  const itens = await menu(env);
  const { inicio, fim } = semanaLocal(localDate);

  const [dia, semana, sessoes, diasSemana] = await Promise.all([
    env.DB.prepare(
      `select habit_id, coalesce(sum(value), 0) as total
         from event
        where local_date = ? and deleted_at is null
        group by habit_id`
    )
      .bind(localDate)
      .all<{ habit_id: string; total: number }>(),
    env.DB.prepare(
      `select habit_id, coalesce(sum(value), 0) as total
         from event
        where local_date between ? and ? and deleted_at is null
        group by habit_id`
    )
      .bind(inicio, fim)
      .all<{ habit_id: string; total: number }>(),
    env.DB.prepare(
      `select coalesce(h.parent_id, h.id) as grupo,
              count(distinct e.session_id) as n
         from event e
         join habit h on h.id = e.habit_id
        where e.local_date between ? and ? and e.deleted_at is null
          and e.session_id is not null
        group by grupo`
    )
      .bind(inicio, fim)
      .all<{ grupo: string; n: number }>(),
    env.DB.prepare(
      `select habit_id, count(distinct local_date) as dias
         from event
        where local_date between ? and ? and deleted_at is null
        group by habit_id`
    )
      .bind(inicio, fim)
      .all<{ habit_id: string; dias: number }>(),
  ]);

  const porDia = new Map(dia.results.map((r) => [r.habit_id, Number(r.total)]));
  const porSemana = new Map(semana.results.map((r) => [r.habit_id, Number(r.total)]));
  const porSessao = new Map(sessoes.results.map((r) => [r.grupo, Number(r.n)]));
  const porDiasSemana = new Map(diasSemana.results.map((r) => [r.habit_id, Number(r.dias)]));

  return itens.map((item) => {
    const ids = [item, ...item.filhos.map((f) => ({ id: f.id, unit: f.unit }))];
    const valores = ids.map((h) => ({
      id: h.id,
      unit: h.unit,
      hoje: porDia.get(h.id) ?? 0,
      semana: porSemana.get(h.id) ?? 0,
    }));

    const sessoesSemana = porSessao.get(item.id) ?? 0;
    const diasNaSemana = porDiasSemana.get(item.id) ?? 0;
    const principalHoje = valores[0]?.hoje ?? 0;
    const principalSemana = valores[0]?.semana ?? 0;

    let metaFeita = 0;
    if (item.meta) {
      if (item.meta.modo === "sessions") metaFeita = sessoesSemana;
      else if (item.meta.modo === "days") metaFeita = diasNaSemana;
      else if (item.meta.periodo === "week") metaFeita = principalSemana;
      else metaFeita = principalHoje;
    }

    return {
      item,
      valores,
      sessoes_semana: sessoesSemana,
      meta: item.meta,
      meta_feita: metaFeita,
      bateu: item.meta ? metaFeita >= item.meta.valor : false,
    };
  });
}
