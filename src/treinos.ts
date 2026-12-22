/**
 * Treinos monitorados pelo GPS do PWA.
 *
 * O cliente manda apenas `started_at`, `ended_at` e a lista de pontos
 * `[lat, lng, epoch_seg]`. Distancia, duracao e ritmo sao recalculados aqui,
 * para o banco nao depender da boa-fe do navegador.
 *
 * Regras de aceitacao dos pontos (accuracy <= 30 m, deslocamento >= 3 m)
 * ficam no cliente (`pwa/monitor.js`), perto do `watchPosition`; o Worker
 * valida o formato e recalcula a metrica sobre o que chegou.
 */

import type { Env } from "./env";
import { eventoStmt } from "./dados";
import { novoId } from "./ids";
import { agoraSeg, partesLocais } from "./tempo";

export type Ponto = [number, number, number, number?];

export interface ResumoTreino {
  id: string;
  local_date: string;
  started_at: number;
  ended_at: number;
  duration_sec: number;
  distance_m: number;
  avg_pace_sec_per_km: number | null;
}

export interface TreinoCompleto extends ResumoTreino {
  coords: Ponto[];
}

export class ErroTreino extends Error {}

const RAIO_TERRA_M = 6371000;
const MAX_PONTOS = 50000;

function rad(graus: number): number {
  return (graus * Math.PI) / 180;
}

/** Distancia em metros entre dois pontos (haversine). */
export function distanciaEntre(a: Ponto, b: Ponto): number {
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const lat1 = rad(a[0]);
  const lat2 = rad(b[0]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * RAIO_TERRA_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Soma das distancias entre pontos consecutivos. */
export function distanciaTotal(coords: Ponto[]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i++) total += distanciaEntre(coords[i - 1], coords[i]);
  return total;
}

/**
 * Normaliza e valida a lista vinda do cliente.
 *
 * Aceita somente arrays de 3 numeros finitos, com lat/lng plausiveis e
 * timestamp em segundos. Pontos invalidos derrubam a requisicao: e melhor
 * recusar do que gravar um trajeto torto.
 */
export function normalizarCoords(valor: unknown): Ponto[] {
  if (!Array.isArray(valor)) throw new ErroTreino("coords precisa ser uma lista");
  if (valor.length < 2) throw new ErroTreino("envie pelo menos 2 pontos");
  if (valor.length > MAX_PONTOS) {
    throw new ErroTreino(`coords acima do limite de ${MAX_PONTOS} pontos`);
  }

  const pontos: Ponto[] = [];
  for (let i = 0; i < valor.length; i++) {
    const bruto = valor[i];
    if (!Array.isArray(bruto) || bruto.length < 3) {
      throw new ErroTreino(`ponto ${i} precisa ser [lat, lng, timestamp]`);
    }
    const lat = Number(bruto[0]);
    const lng = Number(bruto[1]);
    const t = Number(bruto[2]);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw new ErroTreino(`latitude invalida no ponto ${i}`);
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new ErroTreino(`longitude invalida no ponto ${i}`);
    }
    if (!Number.isInteger(t) || t <= 0) {
      throw new ErroTreino(`timestamp invalido no ponto ${i}`);
    }
    // 4o elemento opcional marca o ponto de retomada (buraco no GPS).
    const gap = bruto[3] === true || Number(bruto[3]) === 1;
    pontos.push(gap ? [lat, lng, t, 1] : [lat, lng, t]);
  }

  for (let i = 1; i < pontos.length; i++) {
    if (pontos[i][2] < pontos[i - 1][2]) {
      throw new ErroTreino("os pontos precisam estar em ordem cronologica");
    }
  }
  return pontos;
}

export interface EntradaTreino {
  started_at?: unknown;
  ended_at?: unknown;
  coords?: unknown;
}

interface HabitoCorrida {
  pai: { id: string; unit: string };
  filho: { id: string; unit: string } | null;
}

/**
 * Acha o habito Corrida do catalogo.
 *
 * O treino de GPS alimenta exatamente o mesmo registro que o manual: um
 * evento de km com `session_id`, no habito cuja unidade e km. Assim a meta
 * semanal de sessoes conta o treino uma unica vez e o historico nao duplica.
 */
async function habitoCorrida(env: Env): Promise<HabitoCorrida | null> {
  const pai = await env.DB.prepare(
    `select id, unit from habit
      where parent_id is null and active = 1
        and (alias = 'correr' or label like 'Corrida%')
      order by case when alias = 'correr' then 0 else 1 end
      limit 1`
  ).first<{ id: string; unit: string }>();
  if (!pai) return null;

  const filho = await env.DB.prepare(
    `select id, unit from habit
      where parent_id = ? and active = 1
      order by sort_order, id limit 1`
  )
    .bind(pai.id)
    .first<{ id: string; unit: string }>();

  return { pai, filho };
}

/** Onde o km deve ser gravado: pai se ele for km, senao o filho km. */
function alvoKm(corrida: HabitoCorrida): { id: string } | null {
  if (corrida.pai.unit === "km") return corrida.pai;
  if (corrida.filho?.unit === "km") return corrida.filho;
  return null;
}

export async function criar(env: Env, entrada: EntradaTreino): Promise<ResumoTreino> {
  const coords = normalizarCoords(entrada.coords);

  const inicioBruto = entrada.started_at === undefined ? coords[0][2] : Number(entrada.started_at);
  const fimBruto =
    entrada.ended_at === undefined ? coords[coords.length - 1][2] : Number(entrada.ended_at);
  if (!Number.isInteger(inicioBruto) || inicioBruto <= 0) {
    throw new ErroTreino("started_at precisa ser epoch em segundos");
  }
  if (!Number.isInteger(fimBruto) || fimBruto <= 0) {
    throw new ErroTreino("ended_at precisa ser epoch em segundos");
  }
  if (fimBruto <= inicioBruto) {
    throw new ErroTreino("ended_at precisa ser maior que started_at");
  }

  const duracao = Math.max(1, Math.round(fimBruto - inicioBruto));
  const distancia = Math.round(distanciaTotal(coords) * 10) / 10;
  const ritmo = distancia >= 10 ? duracao / (distancia / 1000) : null;
  const localDate = partesLocais(inicioBruto, env.TIMEZONE).data;
  const id = novoId("tr");

  const lote = [
    env.DB.prepare(
      `insert into treino
         (id, local_date, started_at, ended_at, duration_sec, distance_m,
          avg_pace_sec_per_km, coords, created_at)
       values (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id,
      localDate,
      inicioBruto,
      fimBruto,
      duracao,
      distancia,
      ritmo,
      JSON.stringify(coords),
      agoraSeg()
    ),
  ];

  const corrida = await habitoCorrida(env);
  if (corrida) {
    const alvo = alvoKm(corrida);
    if (alvo) {
      const km = Math.max(0.01, Math.round((distancia / 1000) * 100) / 100);
      lote.push(
        eventoStmt(env, {
          habitId: alvo.id,
          valor: km,
          ocorridoEm: fimBruto,
          origem: "pwa",
          chave: `treino:${id}:km`,
          sessaoId: `ses_gps_${id}`,
        })
      );
    }
  }

  await env.DB.batch(lote);

  return {
    id,
    local_date: localDate,
    started_at: inicioBruto,
    ended_at: fimBruto,
    duration_sec: duracao,
    distance_m: distancia,
    avg_pace_sec_per_km: ritmo,
  };
}

/** Treinos dos ultimos `dias` dias, do mais recente para o mais antigo. */
export async function listar(env: Env, dias = 365): Promise<ResumoTreino[]> {
  const hoje = partesLocais(agoraSeg(), env.TIMEZONE).data;
  const [ano, mes, dia] = hoje.split("-").map(Number);
  const inicio = new Date(Date.UTC(ano, mes - 1, dia - (dias - 1))).toISOString().slice(0, 10);

  const r = await env.DB.prepare(
    `select id, local_date, started_at, ended_at, duration_sec, distance_m,
            avg_pace_sec_per_km
       from treino
      where local_date >= ?
      order by started_at desc`
  )
    .bind(inicio)
    .all<ResumoTreino>();
  return r.results;
}

/** Um treino completo, com os pontos para desenhar o trajeto. */
export async function obter(env: Env, id: string): Promise<TreinoCompleto | null> {
  const row = await env.DB.prepare(
    `select id, local_date, started_at, ended_at, duration_sec, distance_m,
            avg_pace_sec_per_km, coords
       from treino
      where id = ?`
  )
    .bind(id)
    .first<ResumoTreino & { coords: string }>();
  if (!row) return null;

  let coords: Ponto[] = [];
  try {
    const parsed = JSON.parse(row.coords);
    if (Array.isArray(parsed)) coords = normalizarCoords(parsed);
  } catch {
    coords = [];
  }
  return { ...row, coords };
}
