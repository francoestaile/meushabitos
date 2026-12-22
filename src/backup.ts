/**
 * Backup completo (JSON): exportacao e restauracao idempotente.
 *
 * - Exporta todos os habitos (ativos e arquivados, com ou sem registros),
 *   lembretes, registros historicos, treinos de GPS (com todos os pontos e
 *   marcadores de pausa) e preferencias basicas (sem tokens ou tg_chat_id).
 * - Na restauracao, reconhece e faz merge dos 3 habitos fixos (Agua,
 *   Corrida/Caminhada e Controle de peso) sem duplica-los, cria habitos
 *   extras preservando configuracoes e restaura eventos/treinos ignorando
 *   duplicatas.
 */

import type { Env } from "./env";
import { novoId } from "./ids";
import { agoraSeg, partesLocais } from "./tempo";
import * as habitos from "./habitos";
import * as treinos from "./treinos";

export const FORMATO_BACKUP = "habitos-backup";
export const VERSAO_BACKUP = 1;
export const MAX_BACKUP_BYTES = 15 * 1024 * 1024; // 15 MB

const FIXOS_IDS = new Set(["water", "run_min"]);
const ORIGENS_VALIDAS = new Set(["telegram", "pwa", "pc", "import"]);
const MODOS_VALIDOS = new Set(["auto", "claro", "escuro"]);
const LOG_MODES = new Set(["value", "set", "check"]);
const DATA_ISO_OK = /^\d{4}-\d{2}-\d{2}$/;
const HORA_HHMM_OK = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID_SEGURO_OK = /^[A-Za-z0-9_:-]{1,80}$/;
const ALIAS_OK = /^[a-z][a-z0-9_]{1,19}$/;
const WEEKDAYS_OK = /^[1-7]{1,7}$/;
const TAMANHO_LOTE = 50;

export class ErroBackup extends Error {}

interface HabitoRow {
  id: string;
  label: string;
  unit: string;
  default_value: number | null;
  group_id: string | null;
  sort_order: number;
  active: number;
  alias: string | null;
  emoji: string | null;
  parent_id: string | null;
  target_value: number | null;
  target_period: string | null;
  target_mode: string | null;
  reply_window_minutes: number | null;
  log_mode: string | null;
  rep_presets: string | null;
  kind: string | null;
  weigh_weekday: number | null;
}

interface LembreteRow {
  id: string;
  habit_id: string;
  prompt: string;
  slot: string;
  weekdays: string;
  kind: string;
  follow_up_minutes: number | null;
  cooldown_minutes: number;
  max_skips: number;
  additive: number | null;
  active: number;
}

interface EventoRow {
  id: string;
  habit_id: string;
  value: number;
  occurred_at: number;
  local_date: string;
  local_hour: number;
  session_id: string | null;
  source_id: string;
  idempotency_key: string;
  note: string | null;
  resposta: string | null;
  created_at: number | null;
  deleted_at: number | null;
}

interface TreinoRow {
  id: string;
  local_date: string;
  started_at: number;
  ended_at: number;
  duration_sec: number;
  distance_m: number;
  avg_pace_sec_per_km: number | null;
  coords: string;
  created_at: number | null;
}

export interface BackupCompleto {
  formato: typeof FORMATO_BACKUP;
  versao: typeof VERSAO_BACKUP;
  exportado_em: string;
  preferencias: {
    modo: "auto" | "claro" | "escuro";
    timezone: string;
    report_slot: string;
  };
  habitos: Array<{
    id: string;
    label: string;
    unit: string;
    alias: string | null;
    emoji: string | null;
    parent_id: string | null;
    group_id: string | null;
    default_value: number | null;
    target_value: number | null;
    target_period: string | null;
    target_mode: string | null;
    log_mode: "value" | "set" | "check";
    rep_presets: number[];
    kind: "acumulo" | "medida";
    weigh_weekday: number | null;
    reply_window_minutes: number;
    sort_order: number;
    active: boolean;
    fixo: boolean;
  }>;
  lembretes: Array<{
    id: string;
    habit_id: string;
    prompt: string;
    slot: string;
    weekdays: string;
    kind: string;
    follow_up_minutes: number | null;
    cooldown_minutes: number;
    max_skips: number;
    additive: boolean;
    active: boolean;
  }>;
  registros: Array<{
    id: string;
    habit_id: string;
    value: number;
    occurred_at: number;
    local_date: string;
    local_hour: number;
    session_id: string | null;
    source_id: string;
    idempotency_key: string;
    note: string | null;
    resposta: string | null;
    created_at: number | null;
    deleted_at: number | null;
  }>;
  treinos: Array<{
    id: string;
    local_date: string;
    started_at: number;
    ended_at: number;
    duration_sec: number;
    distance_m: number;
    avg_pace_sec_per_km: number | null;
    coords: treinos.Ponto[];
    created_at: number | null;
  }>;
}

export interface ResultadoRestauracao {
  ok: true;
  preferencias: { modo?: "auto" | "claro" | "escuro" };
  resumo: {
    habitos_mesclados: number;
    habitos_criados: number;
    lembretes_restaurados: number;
    registros_restaurados: number;
    registros_ignorados: number;
    treinos_restaurados: number;
    treinos_ignorados: number;
  };
}

function ehFixoRow(h: { id: string; alias?: string | null; kind?: string | null }): boolean {
  return FIXOS_IDS.has(h.id) || h.kind === "medida" || h.alias === "peso";
}

function timezoneValido(tz: string): boolean {
  if (!tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

function numeroOuNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function inteiroOuNull(v: unknown): number | null {
  const n = numeroOuNull(v);
  if (n === null || !Number.isInteger(n)) return null;
  return n;
}

function textoLimitado(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const limpo = v.trim();
  return limpo ? limpo.slice(0, max) : null;
}

function hashCurto(texto: string): string {
  // FNV-1a 32-bit deterministico (zero dependencia, funciona em Workers e Node).
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

async function executarEmLotes(env: Env, stmts: D1PreparedStatement[]): Promise<number> {
  let mudancas = 0;
  for (let i = 0; i < stmts.length; i += TAMANHO_LOTE) {
    const lote = stmts.slice(i, i + TAMANHO_LOTE);
    const res = await env.DB.batch(lote);
    for (const r of res) mudancas += Number(r.meta?.changes ?? 0);
  }
  return mudancas;
}

export async function exportar(
  env: Env,
  modoCliente?: string | null
): Promise<{ dataArquivo: string; backup: BackupCompleto }> {
  const [cfg, habs, rems, evs, trs] = await Promise.all([
    env.DB.prepare("select timezone, report_slot from settings where id = 1").first<{
      timezone: string;
      report_slot: string | null;
    }>(),
    env.DB.prepare(
      `select id, label, unit, default_value, group_id, sort_order, active,
              alias, emoji, parent_id, target_value, target_period, target_mode,
              reply_window_minutes, log_mode, rep_presets, kind, weigh_weekday
         from habit
        order by case when parent_id is null then 0 else 1 end, sort_order, id`
    ).all<HabitoRow>(),
    env.DB.prepare(
      `select id, habit_id, prompt, slot, weekdays, kind, follow_up_minutes,
              cooldown_minutes, max_skips, additive, active
         from reminder
        order by habit_id, slot`
    ).all<LembreteRow>(),
    env.DB.prepare(
      `select id, habit_id, value, occurred_at, local_date, local_hour,
              session_id, source_id, idempotency_key, note, resposta,
              created_at, deleted_at
         from event
        order by occurred_at asc, rowid asc`
    ).all<EventoRow>(),
    env.DB.prepare(
      `select id, local_date, started_at, ended_at, duration_sec, distance_m,
              avg_pace_sec_per_km, coords, created_at
         from treino
        order by started_at asc, id asc`
    ).all<TreinoRow>(),
  ]);

  const tz = cfg?.timezone && timezoneValido(cfg.timezone) ? cfg.timezone : env.TIMEZONE;
  const modo: "auto" | "claro" | "escuro" =
    modoCliente && MODOS_VALIDOS.has(modoCliente)
      ? (modoCliente as "auto" | "claro" | "escuro")
      : "auto";
  const agora = agoraSeg();
  const dataArquivo = partesLocais(agora, tz).data;

  const backup: BackupCompleto = {
    formato: FORMATO_BACKUP,
    versao: VERSAO_BACKUP,
    exportado_em: new Date(agora * 1000).toISOString().replace(/\.\d{3}Z$/, "Z"),
    preferencias: {
      modo,
      timezone: tz,
      report_slot: cfg?.report_slot && HORA_HHMM_OK.test(cfg.report_slot) ? cfg.report_slot : "22:00",
    },
    habitos: habs.results.map((h) => ({
      id: h.id,
      label: h.label,
      unit: h.unit,
      alias: h.alias,
      emoji: h.emoji,
      parent_id: h.parent_id,
      group_id: h.group_id,
      default_value: h.default_value,
      target_value: h.target_value,
      target_period: h.target_period,
      target_mode: h.target_mode,
      log_mode: habitos.normalizarLogMode(h.log_mode),
      rep_presets: habitos.parseRepPresets(h.rep_presets),
      kind: h.kind === "medida" ? "medida" : "acumulo",
      weigh_weekday: h.weigh_weekday ?? null,
      reply_window_minutes: Number.isInteger(h.reply_window_minutes)
        ? Number(h.reply_window_minutes)
        : 60,
      sort_order: Number.isFinite(Number(h.sort_order)) ? Number(h.sort_order) : 0,
      active: Boolean(h.active),
      fixo: ehFixoRow(h),
    })),
    lembretes: rems.results.map((r) => ({
      id: r.id,
      habit_id: r.habit_id,
      prompt: r.prompt,
      slot: r.slot,
      weekdays: r.weekdays,
      kind: r.kind,
      follow_up_minutes: r.follow_up_minutes ?? null,
      cooldown_minutes: Number.isFinite(Number(r.cooldown_minutes)) ? Number(r.cooldown_minutes) : 45,
      max_skips: Number.isFinite(Number(r.max_skips)) ? Number(r.max_skips) : 2,
      additive: Boolean(r.additive),
      active: Boolean(r.active),
    })),
    registros: evs.results.map((e) => ({
      id: e.id,
      habit_id: e.habit_id,
      value: Number(e.value),
      occurred_at: Number(e.occurred_at),
      local_date: e.local_date,
      local_hour: Number(e.local_hour),
      session_id: e.session_id ?? null,
      source_id: e.source_id,
      idempotency_key: e.idempotency_key,
      note: e.note ?? null,
      resposta: e.resposta ?? null,
      created_at: e.created_at ?? null,
      deleted_at: e.deleted_at ?? null,
    })),
    treinos: trs.results.map((t) => {
      let coords: treinos.Ponto[] = [];
      try {
        const parsed = JSON.parse(t.coords);
        if (Array.isArray(parsed)) coords = treinos.normalizarCoords(parsed);
      } catch {
        coords = [];
      }
      return {
        id: t.id,
        local_date: t.local_date,
        started_at: Number(t.started_at),
        ended_at: Number(t.ended_at),
        duration_sec: Number(t.duration_sec),
        distance_m: Number(t.distance_m),
        avg_pace_sec_per_km:
          t.avg_pace_sec_per_km === null || t.avg_pace_sec_per_km === undefined
            ? null
            : Number(t.avg_pace_sec_per_km),
        coords,
        created_at: t.created_at ?? null,
      };
    }),
  };

  return { dataArquivo, backup };
}

function normalizarHabitoEntrada(raw: unknown): BackupCompleto["habitos"][number] | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === "string" && ID_SEGURO_OK.test(o.id.trim()) ? o.id.trim() : null;
  const label = textoLimitado(o.label, 60);
  const unit = textoLimitado(o.unit, 16);
  if (!id || !label || !unit) return null;

  const aliasBruto = typeof o.alias === "string" ? o.alias.trim().toLowerCase() : "";
  const alias = ALIAS_OK.test(aliasBruto) ? aliasBruto : null;
  const emojiBruto = typeof o.emoji === "string" ? o.emoji.trim() : "";
  const emoji = emojiBruto && emojiBruto.length <= 16 ? emojiBruto : null;
  const parentId =
    typeof o.parent_id === "string" && ID_SEGURO_OK.test(o.parent_id.trim())
      ? o.parent_id.trim()
      : null;
  const groupId = textoLimitado(o.group_id, 40);
  const defaultValue = numeroOuNull(o.default_value);
  const targetValue = numeroOuNull(o.target_value);
  const targetPeriod =
    o.target_period === "day" || o.target_period === "week" ? o.target_period : null;
  const targetMode =
    o.target_mode === "sum" || o.target_mode === "sessions" || o.target_mode === "days"
      ? o.target_mode
      : null;
  const logModeRaw = typeof o.log_mode === "string" ? o.log_mode : "value";
  const logMode = (LOG_MODES.has(logModeRaw) ? logModeRaw : "value") as "value" | "set" | "check";
  const repPresets =
    logMode === "set" ? habitos.normalizarRepPresets(o.rep_presets ?? []) : [];
  const kind: "acumulo" | "medida" = o.kind === "medida" ? "medida" : "acumulo";
  const weighNum = inteiroOuNull(o.weigh_weekday);
  const weighWeekday = weighNum !== null && weighNum >= 1 && weighNum <= 7 ? weighNum : null;
  const janelaNum = inteiroOuNull(o.reply_window_minutes);
  const replyWindow =
    janelaNum !== null && janelaNum >= 5 && janelaNum <= 1440 ? janelaNum : 60;
  const sortNum = inteiroOuNull(o.sort_order);
  const sortOrder = sortNum !== null ? sortNum : 0;
  const active = o.active === undefined ? true : Boolean(o.active);
  const fixo =
    Boolean(o.fixo) || FIXOS_IDS.has(id) || kind === "medida" || alias === "peso";

  return {
    id,
    label,
    unit,
    alias,
    emoji,
    parent_id: parentId,
    group_id: groupId,
    default_value: defaultValue !== null && defaultValue > 0 ? defaultValue : null,
    target_value: targetValue !== null && targetValue > 0 ? targetValue : null,
    target_period: kind === "medida" || targetValue === null ? null : targetPeriod,
    target_mode: kind === "medida" || targetValue === null ? null : targetMode,
    log_mode: logMode,
    rep_presets: repPresets,
    kind,
    weigh_weekday: weighWeekday,
    reply_window_minutes: replyWindow,
    sort_order: sortOrder,
    active: fixo ? true : active,
    fixo,
  };
}

export async function restaurar(env: Env, bruto: unknown): Promise<ResultadoRestauracao> {
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) {
    throw new ErroBackup("Arquivo de backup inválido: esperado um objeto JSON.");
  }
  const doc = bruto as Record<string, unknown>;
  if (doc.formato !== undefined && doc.formato !== FORMATO_BACKUP) {
    throw new ErroBackup("Este arquivo não parece ser um backup do app Hábitos.");
  }
  if (doc.versao !== undefined && Number(doc.versao) > VERSAO_BACKUP) {
    throw new ErroBackup("Versão de backup mais recente do que o app suporta.");
  }
  if (
    !Array.isArray(doc.habitos) &&
    !Array.isArray(doc.registros) &&
    !Array.isArray(doc.treinos)
  ) {
    throw new ErroBackup("Backup vazio ou sem seções reconhecíveis.");
  }

  const existentesRes = await env.DB.prepare(
    `select id, label, unit, alias, parent_id, kind, active from habit`
  ).all<{
    id: string;
    label: string;
    unit: string;
    alias: string | null;
    parent_id: string | null;
    kind: string | null;
    active: number;
  }>();

  const existentes = existentesRes.results;
  const porId = new Map(existentes.map((h) => [h.id, h]));
  const porAlias = new Map<string, (typeof existentes)[number]>();
  const aliasesUsados = new Set<string>();
  let pesoExistente: (typeof existentes)[number] | null = null;
  let aguaExistente: (typeof existentes)[number] | null = null;
  let corridaExistente: (typeof existentes)[number] | null = null;

  for (const h of existentes) {
    if (h.alias) {
      porAlias.set(h.alias, h);
      aliasesUsados.add(h.alias);
    }
    if (h.id === "water" || h.alias === "agua") aguaExistente = aguaExistente ?? h;
    if (h.id === "run_min" || h.alias === "correr") corridaExistente = corridaExistente ?? h;
    if (h.kind === "medida" && (!pesoExistente || h.alias === "peso")) {
      pesoExistente = h;
    }
  }

  const listaHabitosBruta = Array.isArray(doc.habitos) ? doc.habitos : [];
  const listaHabitos = listaHabitosBruta
    .map(normalizarHabitoEntrada)
    .filter((h): h is NonNullable<typeof h> => h !== null);

  // Pais primeiro para satisfazer a FK habit.parent_id.
  const pais = listaHabitos.filter((h) => !h.parent_id);
  const filhos = listaHabitos.filter((h) => Boolean(h.parent_id));

  const idMap = new Map<string, string>();
  let habitosMesclados = 0;
  let habitosCriados = 0;
  const habitStmts: D1PreparedStatement[] = [];

  const encontrarExistente = (
    h: BackupCompleto["habitos"][number],
    parentResolvido: string | null
  ) => {
    // 1. Os 3 habitos fixos nunca sao duplicados.
    if (!parentResolvido) {
      if ((h.id === "water" || h.alias === "agua") && aguaExistente) return aguaExistente;
      if ((h.id === "run_min" || h.alias === "correr") && corridaExistente) return corridaExistente;
      if ((h.kind === "medida" || h.alias === "peso") && pesoExistente) return pesoExistente;
    }
    // 2. Correspondencia exata por ID.
    if (porId.has(h.id)) return porId.get(h.id)!;
    // 3. Correspondencia por alias unico.
    if (h.alias && porAlias.has(h.alias)) {
      const cand = porAlias.get(h.alias)!;
      if ((cand.parent_id ?? null) === parentResolvido) return cand;
    }
    // 4. Componente filho de um par ja existente (ex.: run_km, bike_km).
    if (parentResolvido) {
      const irmao = existentes.find(
        (x) => x.parent_id === parentResolvido && x.unit.toLowerCase() === h.unit.toLowerCase()
      );
      if (irmao) return irmao;
    }
    return null;
  };

  const processarHabito = (h: BackupCompleto["habitos"][number]) => {
    const parentResolvido = h.parent_id ? (idMap.get(h.parent_id) ?? (porId.has(h.parent_id) ? h.parent_id : null)) : null;
    const alvo = encontrarExistente(h, parentResolvido);

    if (alvo) {
      idMap.set(h.id, alvo.id);
      const fixo = ehFixoRow(alvo) || h.fixo;
      const ativoFinal = fixo ? 1 : h.active ? 1 : 0;
      habitStmts.push(
        env.DB.prepare(
          `update habit
              set label = ?,
                  unit = ?,
                  default_value = ?,
                  group_id = coalesce(?, group_id),
                  sort_order = ?,
                  active = ?,
                  emoji = ?,
                  target_value = ?,
                  target_period = ?,
                  target_mode = ?,
                  reply_window_minutes = ?,
                  log_mode = ?,
                  rep_presets = ?,
                  weigh_weekday = coalesce(?, weigh_weekday)
            where id = ?`
        ).bind(
          h.label,
          h.unit,
          h.default_value,
          h.group_id,
          h.sort_order,
          ativoFinal,
          h.emoji,
          h.target_value,
          h.target_period,
          h.target_mode,
          h.reply_window_minutes,
          h.log_mode,
          JSON.stringify(h.rep_presets),
          h.weigh_weekday,
          alvo.id
        )
      );
      habitosMesclados++;
      return;
    }

    const finalId = !porId.has(h.id) ? h.id : novoId("hb");
    let aliasFinal: string | null = h.alias;
    if (aliasFinal && aliasesUsados.has(aliasFinal)) {
      const base = aliasFinal.slice(0, 17);
      let n = 2;
      while (aliasesUsados.has(`${base}${n}`) && n < 100) n++;
      aliasFinal = n < 100 ? `${base}${n}` : null;
    }
    if (aliasFinal) aliasesUsados.add(aliasFinal);

    const novo = {
      id: finalId,
      label: h.label,
      unit: h.unit,
      alias: aliasFinal,
      parent_id: parentResolvido,
      kind: h.kind,
      active: h.fixo ? 1 : h.active ? 1 : 0,
    };
    porId.set(finalId, novo);
    if (aliasFinal) porAlias.set(aliasFinal, novo);
    existentes.push(novo);
    if (!parentResolvido) {
      if (h.id === "water" || aliasFinal === "agua") aguaExistente = novo;
      if (h.id === "run_min" || aliasFinal === "correr") corridaExistente = novo;
      if (h.kind === "medida") pesoExistente = novo;
    }
    idMap.set(h.id, finalId);

    habitStmts.push(
      env.DB.prepare(
        `insert into habit
           (id, label, unit, default_value, group_id, sort_order, active,
            alias, emoji, parent_id, target_value, target_period, target_mode,
            reply_window_minutes, log_mode, rep_presets, kind, weigh_weekday)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        finalId,
        h.label,
        h.unit,
        h.default_value,
        h.group_id,
        h.sort_order,
        novo.active,
        aliasFinal,
        h.emoji,
        parentResolvido,
        h.target_value,
        h.target_period,
        h.target_mode,
        h.reply_window_minutes,
        h.log_mode,
        JSON.stringify(h.rep_presets),
        h.kind,
        h.weigh_weekday
      )
    );
    habitosCriados++;
  };

  for (const h of pais) processarHabito(h);
  for (const h of filhos) processarHabito(h);
  await executarEmLotes(env, habitStmts);

  // Preferencias basicas (settings; nunca sobrescreve tg_chat_id).
  const prefOut: { modo?: "auto" | "claro" | "escuro" } = {};
  if (doc.preferencias && typeof doc.preferencias === "object" && !Array.isArray(doc.preferencias)) {
    const p = doc.preferencias as Record<string, unknown>;
    if (typeof p.modo === "string" && MODOS_VALIDOS.has(p.modo)) {
      prefOut.modo = p.modo as "auto" | "claro" | "escuro";
    }
    if (typeof p.report_slot === "string" && HORA_HHMM_OK.test(p.report_slot)) {
      await env.DB.prepare("update settings set report_slot = ? where id = 1")
        .bind(p.report_slot)
        .run();
    }
    if (typeof p.timezone === "string" && timezoneValido(p.timezone)) {
      await env.DB.prepare("update settings set timezone = ? where id = 1")
        .bind(p.timezone)
        .run();
    }
  }

  // Lembretes: upsert por (habit_id, slot), evitando colisao de PK com outro slot.
  const remExistentesRes = await env.DB.prepare(
    "select id, habit_id, slot from reminder"
  ).all<{ id: string; habit_id: string; slot: string }>();
  const remPorId = new Map(remExistentesRes.results.map((x) => [x.id, x]));
  const remStmts: D1PreparedStatement[] = [];
  if (Array.isArray(doc.lembretes)) {
    for (const raw of doc.lembretes) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const r = raw as Record<string, unknown>;
      const habitIdOrig = typeof r.habit_id === "string" ? r.habit_id.trim() : "";
      const habitId = idMap.get(habitIdOrig) ?? (porId.has(habitIdOrig) ? habitIdOrig : null);
      const slot = typeof r.slot === "string" ? r.slot.trim() : "";
      if (!habitId || !HORA_HHMM_OK.test(slot)) continue;
      const weekdays =
        typeof r.weekdays === "string" && WEEKDAYS_OK.test(r.weekdays.trim())
          ? r.weekdays.trim()
          : "1234567";
      const prompt = textoLimitado(r.prompt, 240) ?? "Hora do seu hábito!";
      const kind = r.kind === "commitment" ? "commitment" : "simple";
      const followUp = inteiroOuNull(r.follow_up_minutes);
      const cooldown = inteiroOuNull(r.cooldown_minutes);
      const maxSkips = inteiroOuNull(r.max_skips);
      const additive = r.additive ? 1 : 0;
      const active = r.active ? 1 : 0;
      const idCand =
        typeof r.id === "string" && ID_SEGURO_OK.test(r.id.trim()) ? r.id.trim() : null;
      const ocupado = idCand ? remPorId.get(idCand) : undefined;
      const id =
        idCand && (!ocupado || (ocupado.habit_id === habitId && ocupado.slot === slot))
          ? idCand
          : novoId("rem");
      remPorId.set(id, { id, habit_id: habitId, slot });

      remStmts.push(
        env.DB.prepare(
          `insert into reminder
             (id, habit_id, prompt, slot, weekdays, kind, follow_up_minutes,
              cooldown_minutes, max_skips, additive, active)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           on conflict(habit_id, slot) do update set
             prompt = excluded.prompt,
             weekdays = excluded.weekdays,
             kind = excluded.kind,
             follow_up_minutes = excluded.follow_up_minutes,
             cooldown_minutes = excluded.cooldown_minutes,
             max_skips = excluded.max_skips,
             additive = excluded.additive,
             active = excluded.active`
        ).bind(
          id,
          habitId,
          prompt,
          slot,
          weekdays,
          kind,
          followUp !== null && followUp > 0 ? followUp : null,
          cooldown !== null && cooldown >= 0 ? cooldown : 45,
          maxSkips !== null && maxSkips >= 0 ? maxSkips : 2,
          additive,
          active
        )
      );
    }
  }
  const lembretesRestaurados = await executarEmLotes(env, remStmts);

  // Registros historicos (eventos): idempotencia por id e idempotency_key.
  const evStmts: D1PreparedStatement[] = [];
  let registrosIgnorados = 0;
  if (Array.isArray(doc.registros)) {
    for (const raw of doc.registros) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        registrosIgnorados++;
        continue;
      }
      const e = raw as Record<string, unknown>;
      const habitIdOrig = typeof e.habit_id === "string" ? e.habit_id.trim() : "";
      const habitId = idMap.get(habitIdOrig) ?? (porId.has(habitIdOrig) ? habitIdOrig : null);
      const value = numeroOuNull(e.value);
      const occurredAt = inteiroOuNull(e.occurred_at);
      if (!habitId || value === null || value <= 0 || occurredAt === null || occurredAt <= 0) {
        registrosIgnorados++;
        continue;
      }
      const partes = partesLocais(occurredAt, env.TIMEZONE);
      const localDate =
        typeof e.local_date === "string" && DATA_ISO_OK.test(e.local_date)
          ? e.local_date
          : partes.data;
      const horaNum = inteiroOuNull(e.local_hour);
      const localHour = horaNum !== null && horaNum >= 0 && horaNum <= 23 ? horaNum : partes.hora;
      const sourceId =
        typeof e.source_id === "string" && ORIGENS_VALIDAS.has(e.source_id)
          ? e.source_id
          : "import";
      const sessionId = textoLimitado(e.session_id, 120);
      const note = textoLimitado(e.note, 500);
      const resposta = e.resposta === "nao" ? "nao" : null;
      const createdAt = inteiroOuNull(e.created_at) ?? occurredAt;
      const deletedAt = inteiroOuNull(e.deleted_at);
      const rawKey = textoLimitado(e.idempotency_key, 160);
      const rawId =
        typeof e.id === "string" && ID_SEGURO_OK.test(e.id.trim()) ? e.id.trim() : null;
      const seed = `${habitId}:${occurredAt}:${value}:${sessionId ?? ""}:${resposta ?? ""}`;
      const idempotencyKey = rawKey ?? `backup:${rawId ?? hashCurto(seed)}`;
      const id = rawId ?? `evt_bk_${hashCurto(idempotencyKey)}`;

      evStmts.push(
        env.DB.prepare(
          `insert or ignore into event
             (id, habit_id, value, occurred_at, local_date, local_hour,
              session_id, source_id, idempotency_key, note, resposta,
              created_at, deleted_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          id,
          habitId,
          value,
          occurredAt,
          localDate,
          localHour,
          sessionId,
          sourceId,
          idempotencyKey,
          note,
          resposta,
          createdAt,
          deletedAt
        )
      );
    }
  }
  const registrosInseridos = await executarEmLotes(env, evStmts);
  const totalRegistros = Array.isArray(doc.registros) ? doc.registros.length : 0;
  registrosIgnorados = Math.max(0, totalRegistros - registrosInseridos);

  // Treinos de GPS (com todos os pontos e marcadores de pausa).
  const trStmts: D1PreparedStatement[] = [];
  let treinosIgnorados = 0;
  if (Array.isArray(doc.treinos)) {
    for (const raw of doc.treinos) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
        treinosIgnorados++;
        continue;
      }
      const t = raw as Record<string, unknown>;
      let coords: treinos.Ponto[];
      try {
        coords = treinos.normalizarCoords(t.coords);
      } catch {
        treinosIgnorados++;
        continue;
      }
      const startedAt = inteiroOuNull(t.started_at) ?? coords[0][2];
      const endedAt = Math.max(
        inteiroOuNull(t.ended_at) ?? coords[coords.length - 1][2],
        coords[coords.length - 1][2],
        startedAt + 1
      );
      const durationSec = Math.max(1, inteiroOuNull(t.duration_sec) ?? endedAt - startedAt);
      const distCalc = Math.round(treinos.distanciaTotal(coords) * 10) / 10;
      const distNum = numeroOuNull(t.distance_m);
      const distanceM = distNum !== null && distNum > 0 ? distNum : distCalc;
      const paceNum = numeroOuNull(t.avg_pace_sec_per_km);
      const pace =
        paceNum !== null && paceNum > 0
          ? paceNum
          : distanceM >= 10
            ? durationSec / (distanceM / 1000)
            : null;
      const localDate =
        typeof t.local_date === "string" && DATA_ISO_OK.test(t.local_date)
          ? t.local_date
          : partesLocais(startedAt, env.TIMEZONE).data;
      const createdAt = inteiroOuNull(t.created_at) ?? endedAt;
      const id =
        typeof t.id === "string" && ID_SEGURO_OK.test(t.id.trim())
          ? t.id.trim()
          : `tr_bk_${hashCurto(`${startedAt}:${endedAt}:${coords.length}:${distCalc}`)}`;

      trStmts.push(
        env.DB.prepare(
          `insert or ignore into treino
             (id, local_date, started_at, ended_at, duration_sec, distance_m,
              avg_pace_sec_per_km, coords, created_at)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          id,
          localDate,
          startedAt,
          endedAt,
          durationSec,
          distanceM,
          pace,
          JSON.stringify(coords),
          createdAt
        )
      );
    }
  }
  const treinosInseridos = await executarEmLotes(env, trStmts);
  const totalTreinos = Array.isArray(doc.treinos) ? doc.treinos.length : 0;
  treinosIgnorados = Math.max(0, totalTreinos - treinosInseridos);

  return {
    ok: true,
    preferencias: prefOut,
    resumo: {
      habitos_mesclados: habitosMesclados,
      habitos_criados: habitosCriados,
      lembretes_restaurados: lembretesRestaurados,
      registros_restaurados: registrosInseridos,
      registros_ignorados: registrosIgnorados,
      treinos_restaurados: treinosInseridos,
      treinos_ignorados: treinosIgnorados,
    },
  };
}
