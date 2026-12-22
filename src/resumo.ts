/**
 * Resumo de domingo.
 *
 * O texto e montado a partir de `habitos.progresso` (semana ISO local) e de
 * uma consulta por dia para contar em quantos dias a meta diaria foi batida.
 *
 * O envio automatico so acontece no domingo, no horario de
 * `settings.report_slot` (padrao 22:00), e e deduplicado por semana ISO em
 * `relatorio_semanal`. `/semana` mostra o texto na hora, sem gravar nada.
 */

import type { Env } from "./env";
import * as habitos from "./habitos";
import * as tg from "./telegram";
import {
  agoraSeg,
  partesLocais,
  diaDaSemana,
  semanaLocal,
  semanaIso,
} from "./tempo";

export interface ItemResumoSemana {
  id: string;
  label: string;
  alias: string | null;
  emoji: string | null;
  unit: string;
  log_mode: "value" | "set" | "check";
  medida: boolean;
  dias: number;
  dias_total: number;
  sessoes: number;
  valores: Array<{ id: string; unit: string; semana: number }>;
}

export interface ResumoSemana {
  semana: string;
  inicio: string;
  fim: string;
  texto: string;
  itens: ItemResumoSemana[];
}

export type MotivoResumo =
  | "enviado"
  | "dry_run"
  | "nao_e_domingo"
  | "fora_do_horario"
  | "ja_enviado"
  | "sem_chat"
  | "telegram_falhou";

export interface ResultadoResumo {
  enviado: boolean;
  motivo: MotivoResumo;
  semana?: string;
  texto?: string;
}

function numero(v: number): string {
  if (!Number.isFinite(v)) return "0";
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", ",");
}

function dataCurta(iso: string): string {
  const [, mes, dia] = iso.split("-");
  return `${dia}/${mes}`;
}

function somarDias(iso: string, n: number): string {
  const [ano, mes, dia] = iso.split("-").map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia + n));
  return d.toISOString().slice(0, 10);
}

function doisDigitos(n: number): string {
  return String(n).padStart(2, "0");
}

/** Texto do resumo da semana ISO que contem `localDate`. */
export async function montar(env: Env, localDate: string): Promise<ResumoSemana> {
  const { inicio, fim } = semanaLocal(localDate);
  const progresso = await habitos.progresso(env, localDate);

  const [diarios, contagemSemana] = await Promise.all([
    env.DB.prepare(
      `select habit_id, local_date, coalesce(sum(value), 0) as total
         from event
        where local_date between ? and ? and deleted_at is null
        group by habit_id, local_date`
    )
      .bind(inicio, fim)
      .all<{ habit_id: string; local_date: string; total: number }>(),
    env.DB.prepare(
      `select coalesce(h.parent_id, h.id) as grupo,
              count(distinct e.local_date) as dias_total,
              count(distinct case when e.resposta is null or e.resposta <> 'nao' then e.local_date end) as dias_praticados,
              count(distinct case when e.session_id is not null then e.session_id end) as sessoes
         from event e
         join habit h on h.id = e.habit_id
        where e.local_date between ? and ? and e.deleted_at is null
        group by grupo`
    )
      .bind(inicio, fim)
      .all<{ grupo: string; dias_total: number; dias_praticados: number; sessoes: number }>(),
  ]);

  const porGrupo = new Map(
    contagemSemana.results.map((r) => [
      r.grupo,
      {
        dias_total: Number(r.dias_total) || 0,
        dias_praticados: Number(r.dias_praticados) || 0,
        sessoes: Number(r.sessoes) || 0,
      },
    ])
  );

  const porDia = new Map<string, number>();
  for (const r of diarios.results) {
    porDia.set(`${r.habit_id}|${r.local_date}`, Number(r.total));
  }

  const diasNaMeta = new Map<string, number>();
  for (const linha of progresso) {
    const meta = linha.meta;
    if (!meta || meta.periodo !== "day" || meta.modo !== "sum") continue;
    let dias = 0;
    for (let i = 0; i < 7; i++) {
      const total = porDia.get(`${linha.item.id}|${somarDias(inicio, i)}`) ?? 0;
      if (total >= meta.valor) dias++;
    }
    diasNaMeta.set(linha.item.id, dias);
  }

  const linhas = [`📊 Semana ${dataCurta(inicio)} a ${dataCurta(fim)}`, ""];
  const itens: ItemResumoSemana[] = [];

  for (const linha of progresso) {
    const item = linha.item;
    const emoji = item.emoji ?? "•";
    const principal = linha.valores[0]?.semana ?? 0;
    const detalhes = linha.valores
      .slice(1)
      .filter((v) => v.semana > 0)
      .map((v) => `${numero(v.semana)} ${v.unit}`);

    const statsGrupo = porGrupo.get(item.id) ?? {
      dias_total: 0,
      dias_praticados: 0,
      sessoes: 0,
    };

    itens.push({
      id: item.id,
      label: item.label,
      alias: item.alias ?? null,
      emoji: item.emoji ?? null,
      unit: item.unit,
      log_mode: item.log_mode,
      medida: item.medida,
      dias: statsGrupo.dias_praticados,
      dias_total: statsGrupo.dias_total,
      sessoes: statsGrupo.sessoes || linha.sessoes_semana || 0,
      valores: linha.valores.map((v) => ({
        id: v.id,
        unit: v.unit,
        semana: Number(v.semana) || 0,
      })),
    });

    if (linha.meta?.modo === "sessions" || linha.meta?.modo === "days") {
      const unidade = linha.meta.modo === "sessions" ? "sessões" : "dias";
      let texto = `${emoji} ${item.label}: ${numero(linha.meta_feita)} de ${numero(
        linha.meta.valor
      )} ${unidade} esta semana`;
      const valores = linha.valores
        .filter((v) => v.semana > 0)
        .map((v) => `${numero(v.semana)} ${v.unit}`);
      if (valores.length) texto += ` · ${valores.join(" · ")}`;
      linhas.push(texto);
      continue;
    }

    if (linha.meta) {
      const alvo = linha.meta.periodo === "week" ? linha.meta.valor : linha.meta.valor * 7;
      const pct = alvo > 0 ? Math.round((principal / alvo) * 100) : 0;
      let texto = `${emoji} ${item.label}: ${numero(principal)} / ${numero(
        alvo
      )} ${item.unit} (${pct}%)`;
      if (linha.meta.periodo === "day") {
        texto += ` · ${diasNaMeta.get(item.id) ?? 0} de 7 dias na meta`;
      }
      if (detalhes.length) texto += ` · ${detalhes.join(" · ")}`;
      linhas.push(texto);
      continue;
    }

    const valores = linha.valores
      .filter((v) => v.semana > 0)
      .map((v) => `${numero(v.semana)} ${v.unit}`);
    let texto = `${emoji} ${item.label}: ${valores.length ? valores.join(" · ") : "nada"}`;
    if (item.filhos.length && linha.sessoes_semana > 0) {
      texto += ` · ${numero(linha.sessoes_semana)} ${
        linha.sessoes_semana === 1 ? "sessão" : "sessões"
      }`;
    }
    linhas.push(texto);
  }

  if (progresso.length === 0) {
    linhas.push("Nenhum hábito ativo.");
  }

  return {
    semana: semanaIso(localDate),
    inicio,
    fim,
    texto: linhas.join("\n"),
    itens,
  };
}

/**
 * Decide e (se for o caso) envia o resumo. `dryRun` monta o texto e devolve o
 * motivo sem enviar, para o teste local e para o endpoint /api/summary.
 */
export async function executar(
  env: Env,
  agora: number,
  dryRun = false
): Promise<ResultadoResumo> {
  const p = partesLocais(agora, env.TIMEZONE);
  const semana = semanaIso(p.data);

  if (diaDaSemana(agora, env.TIMEZONE) !== 7) {
    return { enviado: false, motivo: "nao_e_domingo", semana };
  }

  const cfg = await env.DB.prepare(
    "select report_slot, tg_chat_id from settings where id = 1"
  ).first<{ report_slot: string | null; tg_chat_id: string | null }>();

  const slot = cfg?.report_slot ?? "22:00";
  const agoraSlot = `${doisDigitos(p.hora)}:${doisDigitos(p.minuto)}`;
  if (agoraSlot !== slot) {
    return { enviado: false, motivo: "fora_do_horario", semana };
  }

  const ja = await env.DB.prepare(
    "select 1 from relatorio_semanal where semana = ?"
  )
    .bind(semana)
    .first();
  if (ja) return { enviado: false, motivo: "ja_enviado", semana };

  const resumo = await montar(env, p.data);
  if (!cfg?.tg_chat_id) {
    return { enviado: false, motivo: "sem_chat", semana, texto: resumo.texto };
  }
  if (dryRun) {
    return { enviado: false, motivo: "dry_run", semana, texto: resumo.texto };
  }

  try {
    await tg.enviar(env, cfg.tg_chat_id, resumo.texto);
  } catch (e) {
    if (!(e instanceof tg.ErroTelegram)) throw e;
    console.error("resumo:", e.message);
    return {
      enviado: false,
      motivo: "telegram_falhou",
      semana,
      texto: resumo.texto,
    };
  }

  await env.DB.prepare(
    `insert or ignore into relatorio_semanal (semana, local_date, sent_at, resumo)
     values (?, ?, ?, ?)`
  )
    .bind(semana, p.data, agora, resumo.texto)
    .run();

  return { enviado: true, motivo: "enviado", semana, texto: resumo.texto };
}

/** `/semana` mostra agora; `/semana 21:30` muda o horario do envio. */
export async function comando(env: Env, chatId: string, texto: string): Promise<void> {
  const m = /^\/semana(?:\s+(\S+))?$/i.exec(texto.trim());
  const arg = m?.[1];

  if (arg) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(arg) || Number(arg.slice(3)) % 10 !== 0) {
      await tg.enviar(
        env,
        chatId,
        "Horário inválido. Use HH:MM em passos de 10 min, ex: 22:00."
      );
      return;
    }
    await env.DB.prepare("update settings set report_slot = ? where id = 1")
      .bind(arg)
      .run();
    await tg.enviar(env, chatId, `Resumo de domingo: ${arg}.`);
    return;
  }

  const p = partesLocais(agoraSeg(), env.TIMEZONE);
  const resumo = await montar(env, p.data);
  await tg.enviar(env, chatId, resumo.texto);
}
