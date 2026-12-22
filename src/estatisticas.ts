/**
 * Estatisticas: /stats no Telegram, heatmap do PWA e exportacao CSV.
 *
 * Tudo sai de `event` (soft delete respeitado). Nenhuma tabela nova: os dias
 * sem registro sao preenchidos aqui, para o heatmap nao ter buracos.
 *
 * A semana e a ISO local (segunda a domingo), igual ao resto do projeto.
 */

import type { Env } from "./env";
import * as habitos from "./habitos";
import * as tg from "./telegram";
import { agoraSeg, partesLocais, semanaIso } from "./tempo";

export interface DiaStats {
  data: string;
  /** habit_id -> total do dia (so o valor principal de cada habito). */
  valores: Record<string, number>;
  /** id do habito pai -> sessoes distintas no dia. */
  sessoes: Record<string, number>;
}

export interface HabitoStats {
  id: string;
  label: string;
  emoji: string | null;
  unit: string;
  kind: "single" | "pair";
  meta: habitos.Meta | null;
  total: number;
  dias_na_meta: number;
  /** Dias (meta diaria) ou semanas (meta semanal) seguidos. */
  sequencia: number;
  recorde: number;
  sessoes: number;
  sessoes_semana: number;
  semanas_na_meta: number;
  /** Pergunta sim/nao desativada: historico continua acessivel no PWA. */
  inativo: boolean;
  /** Habito de medida (peso): `total` e a ultima leitura, nunca uma soma. */
  medida: boolean;
}

export interface Stats {
  inicio: string;
  fim: string;
  hoje: string;
  dias: DiaStats[];
  habitos: HabitoStats[];
}

function somarDias(iso: string, n: number): string {
  const [ano, mes, dia] = iso.split("-").map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia + n));
  return d.toISOString().slice(0, 10);
}

function listaDeDias(inicio: string, fim: string): string[] {
  const dias: string[] = [];
  for (let d = inicio; d <= fim; d = somarDias(d, 1)) dias.push(d);
  return dias;
}

/** Semanas ISO das ultimas `n` semanas, com a atual primeiro. */
function ultimasSemanas(hoje: string, n: number): string[] {
  const chaves: string[] = [];
  for (let i = 0; i < n; i++) chaves.push(semanaIso(somarDias(hoje, -7 * i)));
  return chaves;
}

function fmt(v: number): string {
  if (!Number.isFinite(v)) return "0";
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(".", ",");
}

export async function montar(
  env: Env,
  dias = 365,
  hojeParam?: string
): Promise<Stats> {
  const hoje = hojeParam ?? partesLocais(agoraSeg(), env.TIMEZONE).data;
  const n = Math.max(1, Math.min(3650, Math.floor(Number(dias) || 365)));
  const inicio = somarDias(hoje, -(n - 1));
  const fim = hoje;

  const ativos = await habitos.menu(env);
  // Perguntas sim/nao desativadas continuam no seletor: o historico delas e
  // independente e nao pode sumir quando a pergunta e substituida.
  const todos = await habitos.todos(env);
  const inativas = todos.filter(
    (h) => h.log_mode === "check" && !h.active && !h.parent_id
  );
  const idsInativos = new Set(inativas.map((h) => h.id));
  const itens: habitos.ItemMenu[] = [
    ...ativos,
    ...inativas.map((h) => ({
      id: h.id,
      label: h.label,
      alias: h.alias,
      emoji: h.emoji,
      unit: h.unit,
      default_value: h.default_value,
      log_mode: "check" as const,
      rep_presets: [],
      kind: "single" as const,
      filhos: [],
      meta: h.meta,
      medida: false,
      weigh_weekday: null,
    })),
  ];

  const [porDia, porSessao, medidas] = await Promise.all([
    env.DB.prepare(
      `select local_date, habit_id, coalesce(sum(value), 0) as total
         from event
        where local_date between ? and ? and deleted_at is null
        group by local_date, habit_id`
    )
      .bind(inicio, fim)
      .all<{ local_date: string; habit_id: string; total: number }>(),
    env.DB.prepare(
      `select e.local_date, coalesce(h.parent_id, h.id) as grupo,
              count(distinct e.session_id) as n
         from event e
         join habit h on h.id = e.habit_id
        where e.local_date between ? and ? and e.deleted_at is null
          and e.session_id is not null
        group by e.local_date, grupo`
    )
      .bind(inicio, fim)
      .all<{ local_date: string; grupo: string; n: number }>(),
    env.DB.prepare(
      `select habit_id, local_date, value from event
        where habit_id in (select id from habit where kind = 'medida')
          and local_date between ? and ? and deleted_at is null
        order by occurred_at asc`
    )
      .bind(inicio, fim)
      .all<{ habit_id: string; local_date: string; value: number }>(),
  ]);

  const mapa = new Map<string, DiaStats>();
  for (const data of listaDeDias(inicio, fim)) {
    mapa.set(data, { data, valores: {}, sessoes: {} });
  }
  for (const r of porDia.results) {
    const dia = mapa.get(r.local_date);
    if (dia) dia.valores[r.habit_id] = Number(r.total);
  }
  for (const r of porSessao.results) {
    const dia = mapa.get(r.local_date);
    if (dia) dia.sessoes[r.grupo] = Number(r.n);
  }
  // Habitos de medida: a ultima leitura do dia substitui a soma.
  for (const r of medidas.results) {
    const dia = mapa.get(r.local_date);
    if (dia) dia.valores[r.habit_id] = Number(r.value);
  }

  const diasArr = [...mapa.values()].sort((a, b) => a.data.localeCompare(b.data));
  const semanas = ultimasSemanas(hoje, 4);

  const resumo: HabitoStats[] = itens.map((item) => {
    const meta = item.meta;
    const valores = diasArr.map((d) => d.valores[item.id] ?? 0);

    if (item.medida) {
      const comLeitura = valores.filter((v) => v > 0);
      return {
        id: item.id,
        label: item.label,
        emoji: item.emoji,
        unit: item.unit,
        kind: item.kind,
        meta,
        total: comLeitura.length ? comLeitura[comLeitura.length - 1] : 0,
        dias_na_meta: comLeitura.length,
        sequencia: 0,
        recorde: 0,
        sessoes: 0,
        sessoes_semana: 0,
        semanas_na_meta: 0,
        inativo: idsInativos.has(item.id),
        medida: true,
      };
    }

    const total = valores.reduce((a, b) => a + b, 0);

    let diasNaMeta = 0;
    let sequencia = 0;
    let recorde = 0;
    let sessoesTotal = 0;
    let sessoesSemana = 0;
    let semanasNaMeta = 0;

    if (meta && (meta.modo === "sessions" || meta.modo === "days")) {
      const idsGrupo = [item.id, ...item.filhos.map((f) => f.id)];
      const porSemana = new Map<string, number>();
      for (const d of diasArr) {
        const s =
          meta.modo === "sessions"
            ? d.sessoes[item.id] ?? 0
            : idsGrupo.some((id) => (d.valores[id] ?? 0) > 0)
            ? 1
            : 0;
        if (!s) continue;
        if (meta.modo === "days") diasNaMeta++;
        const chave = semanaIso(d.data);
        porSemana.set(chave, (porSemana.get(chave) ?? 0) + s);
      }
      sessoesTotal = [...porSemana.values()].reduce((a, b) => a + b, 0);
      sessoesSemana = porSemana.get(semanaIso(hoje)) ?? 0;
      semanasNaMeta = semanas.filter((k) => (porSemana.get(k) ?? 0) >= meta.valor).length;

      let i = 0;
      if ((porSemana.get(semanas[0]) ?? 0) < meta.valor) i = 1;
      while (i < semanas.length && (porSemana.get(semanas[i]) ?? 0) >= meta.valor) {
        sequencia++;
        i++;
      }
      recorde = Math.max(0, ...semanas.map((k) => porSemana.get(k) ?? 0));
    } else if (meta && meta.periodo === "week") {
      const porSemana = new Map<string, number>();
      for (const d of diasArr) {
        const v = d.valores[item.id] ?? 0;
        if (!v) continue;
        const chave = semanaIso(d.data);
        porSemana.set(chave, (porSemana.get(chave) ?? 0) + v);
      }
      semanasNaMeta = semanas.filter((k) => (porSemana.get(k) ?? 0) >= meta.valor).length;

      let i = 0;
      if ((porSemana.get(semanas[0]) ?? 0) < meta.valor) i = 1;
      while (i < semanas.length && (porSemana.get(semanas[i]) ?? 0) >= meta.valor) {
        sequencia++;
        i++;
      }
    } else if (meta) {
      let corrida = 0;
      for (const v of valores) {
        if (v >= meta.valor) {
          diasNaMeta++;
          corrida++;
          recorde = Math.max(recorde, corrida);
        } else {
          corrida = 0;
        }
      }
      let i = valores.length - 1;
      if (i >= 0 && valores[i] < meta.valor) i--;
      while (i >= 0 && valores[i] >= meta.valor) {
        sequencia++;
        i--;
      }
    } else {
      let corrida = 0;
      for (const v of valores) {
        if (v > 0) {
          diasNaMeta++;
          corrida++;
          recorde = Math.max(recorde, corrida);
        } else {
          corrida = 0;
        }
      }
      let i = valores.length - 1;
      if (i >= 0 && valores[i] <= 0) i--;
      while (i >= 0 && valores[i] > 0) {
        sequencia++;
        i--;
      }
    }

    return {
      id: item.id,
      label: item.label,
      emoji: item.emoji,
      unit: item.unit,
      kind: item.kind,
      meta,
      total,
      dias_na_meta: diasNaMeta,
      sequencia,
      recorde,
      sessoes: sessoesTotal,
      sessoes_semana: sessoesSemana,
      semanas_na_meta: semanasNaMeta,
      inativo: idsInativos.has(item.id),
      medida: false,
    };
  });

  return { inicio, fim, hoje, dias: diasArr, habitos: resumo };
}

/** Texto do `/stats`. */
export function texto(stats: Stats, dias: number): string {
  const linhas = [`📈 Últimos ${dias} dias`, ""];

  for (const h of stats.habitos) {
    const emoji = h.emoji ?? "•";

    if (h.medida) {
      const ultimo = h.total > 0 ? `${fmt(h.total)} ${h.unit}` : "nada ainda";
      linhas.push(
        `${emoji} ${h.label}: última leitura ${ultimo} · ${h.dias_na_meta} dia${h.dias_na_meta === 1 ? "" : "s"} com registro`
      );
      continue;
    }

    if (h.meta?.modo === "sessions" || h.meta?.modo === "days") {
      const unidade = h.meta.modo === "sessions" ? "sessões" : "dias";
      const totalTxt =
        h.meta.modo === "sessions"
          ? ` · ${h.sessoes} em ${dias} dias`
          : ` · ${h.dias_na_meta} dias com registro`;
      linhas.push(
        `${emoji} ${h.label}: ${h.sessoes_semana} de ${fmt(h.meta.valor)} ${unidade} esta semana${totalTxt}`
      );
      continue;
    }

    if (h.meta?.periodo === "day") {
      const alvo = h.meta.valor * dias;
      const pct = alvo > 0 ? Math.round((h.total / alvo) * 100) : 0;
      linhas.push(
        `${emoji} ${h.label}: ${fmt(h.total)} / ${fmt(alvo)} ${h.unit} (${pct}%) · ${h.dias_na_meta} de ${dias} dias na meta`
      );
      linhas.push(
        `   sequência: ${h.sequencia} dia${h.sequencia === 1 ? "" : "s"} · recorde: ${h.recorde}`
      );
      continue;
    }

    if (h.meta?.periodo === "week") {
      linhas.push(
        `${emoji} ${h.label}: ${fmt(h.total)} ${h.unit} em ${dias} dias · ${h.semanas_na_meta} de 4 semanas na meta`
      );
      continue;
    }

    const total = h.total > 0 ? `${fmt(h.total)} ${h.unit}` : "nada";
    linhas.push(
      `${emoji} ${h.label}: ${total} · ${h.dias_na_meta} dia${h.dias_na_meta === 1 ? "" : "s"} com registro`
    );
  }

  if (!stats.habitos.length) linhas.push("Nenhum hábito ativo.");
  return linhas.join("\n");
}

export async function comando(env: Env, chatId: string, textoComando: string): Promise<void> {
  const m = /^\/stats(?:\s+(\d+))?$/i.exec(textoComando.trim());
  const pedido = m?.[1] ? Number(m[1]) : 7;
  const dias = Math.max(1, Math.min(365, pedido));
  const stats = await montar(env, dias);
  await tg.enviar(env, chatId, texto(stats, dias));
}

// -----------------------------------------------------------------------------
// CSV
// -----------------------------------------------------------------------------

function campo(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV dos eventos visiveis no periodo (inclui a hora local). */
export async function csv(
  env: Env,
  dias = 365,
  hojeParam?: string,
  habitId?: string
): Promise<string> {
  const hoje = hojeParam ?? partesLocais(agoraSeg(), env.TIMEZONE).data;
  const n = Math.max(1, Math.min(3650, Math.floor(Number(dias) || 365)));
  const inicio = somarDias(hoje, -(n - 1));

  const filtro = habitId ? " and (h.id = ? or h.parent_id = ?)" : "";
  const consulta = env.DB.prepare(
    `select e.occurred_at, e.local_date, h.label, h.unit, e.value,
            e.session_id, e.source_id, e.note
       from event e
       join habit h on h.id = e.habit_id
      where e.local_date between ? and ? and e.deleted_at is null${filtro}
      order by e.occurred_at, e.id`
  );
  const r = await (habitId
    ? consulta.bind(inicio, hoje, habitId, habitId)
    : consulta.bind(inicio, hoje)
  ).all<{
      occurred_at: number;
      local_date: string;
      label: string;
      unit: string;
      value: number;
      session_id: string | null;
      source_id: string;
      note: string | null;
    }>();

  const linhas = ["data,hora,habito,valor,unidade,sessao,origem,nota"];
  for (const e of r.results) {
    const p = partesLocais(e.occurred_at, env.TIMEZONE);
    const hora = `${String(p.hora).padStart(2, "0")}:${String(p.minuto).padStart(2, "0")}`;
    linhas.push(
      [
        e.local_date,
        hora,
        e.label,
        e.value,
        e.unit,
        e.session_id ?? "",
        e.source_id,
        e.note ?? "",
      ]
        .map(campo)
        .join(",")
    );
  }
  return linhas.join("\r\n") + "\r\n";
}
