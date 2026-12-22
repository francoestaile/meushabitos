/**
 * Motor unico de resposta a lembrete.
 *
 * Botoes, texto solto e (no futuro) PWA chegam aqui como uma `Intencao`. O
 * transporte so descobre QUAL check-in e qual mensagem; a regra de negocio
 * (agua aditiva, pedal em dois passos, adiamento, validade) vive toda neste
 * arquivo. Assim um canal novo nao reimplementa nada.
 *
 * Janela de validade:
 *   expira_em = min(ultimo_envio + habit.reply_window_minutes,
 *                   proximo check-in enviado do mesmo habito)
 *
 * O "+30" so e aceito enquanto o check-in esta ativo, nao foi respondido,
 * ainda tem menos de 2 adiamentos e o reenvio nao passa das 20:30 locais.
 */

import type { Env } from "./env";
import { agoraSeg, epochDoSlot, horaLocal, partesLocais } from "./tempo";
import * as db from "./dados";
import { novoId } from "./ids";

// -----------------------------------------------------------------------------
// Intencoes
// -----------------------------------------------------------------------------

export type Intencao =
  | { tipo: "sim" }
  | { tipo: "nao" }
  | { tipo: "adiar" }
  | { tipo: "agua"; ml: number }
  | { tipo: "ajustar" }
  | { tipo: "ajuste"; minutos: number; km: number }
  | { tipo: "numero"; valores: number[] };

export type Motivo =
  | "expirado"
  | "ja_respondido"
  | "ja_registrado"
  | "invalido"
  | "snooze_limite"
  | "snooze_tarde"
  | "snooze_curto"
  | "sem_checkin";

export type TipoResultado =
  | "agua"
  | "simples"
  | "compromisso"
  | "pedal"
  | "adiado"
  | "ajuste_pedido"
  | "nada";

export interface Resultado {
  ok: boolean;
  tipo: TipoResultado;
  motivo?: Motivo;
  texto: string;
  toast?: string;
  /** Texto/edicao pode substituir a mensagem original? */
  editarOriginal: boolean;
  /** Agua mantem os botoes 250/500 quando a resposta veio de um toque. */
  manterBotoesAgua?: boolean;
  /** Pos-registro de agua: mostra so o botao +250 ml. */
  manterBotaoAguaMais?: boolean;
  checkin: db.Checkin | null;
}

export interface AplicarParams {
  checkinId: string;
  chatId: string;
  intencao: Intencao;
  /** Chave de idempotencia do update: `tg:msg:{id}` ou `tg:cb:{id}`. */
  chave: string;
  /** `source.id` do canal que respondeu (telegram, pwa, ...). */
  via: string;
  /** Injetavel nos testes; em producao e o relogio do Worker. */
  agora?: number;
}

// -----------------------------------------------------------------------------
// Leitura do texto
// -----------------------------------------------------------------------------

function normalizar(texto: string): string {
  return texto
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .replace(/[.!?,;:]+$/g, "")
    .trim();
}

/**
 * Mapa aprovado:
 *   1 / sim / um   -> sim
 *   2 / nao / dois -> nao
 *   +30 / adiar    -> adiar
 *   numero(s)      -> numero (a interpretacao depende do habito)
 *
 * `3` nao e resposta: na agua cai em "250 ou 500?", no pedal em "sim ou nao".
 */
export function interpretar(texto: string): Intencao | null {
  const t = normalizar(texto);
  if (!t) return null;

  if (t === "sim" || t === "1" || t === "um") return { tipo: "sim" };
  if (t === "nao" || t === "2" || t === "dois") return { tipo: "nao" };
  if (/^\+\s*30$/.test(t) || t === "adiar") return { tipo: "adiar" };

  const m = /^(\d+)(?:\s+(\d+))?$/.exec(t);
  if (m) {
    const valores = [Number(m[1])];
    if (m[2] !== undefined) valores.push(Number(m[2]));
    return { tipo: "numero", valores };
  }

  return null;
}

// -----------------------------------------------------------------------------
// Validade
// -----------------------------------------------------------------------------

export interface Janela {
  expiraEm: number;
  ativo: boolean;
}

export async function janela(
  env: Env,
  c: db.Checkin,
  agora: number
): Promise<Janela> {
  if (c.sent_at === null) return { expiraEm: 0, ativo: false };

  const minutos = c.reply_window_minutes ?? 60;
  const porTempo = c.sent_at + minutos * 60;
  const proximo = await db.proximoEnvioDoHabito(env, c.habit_id, c.sent_at);
  const expiraEm = proximo === null ? porTempo : Math.min(porTempo, proximo);

  return { expiraEm, ativo: agora < expiraEm };
}

/** Lembrete ativo mais recente (texto solto sem reply). */
export async function checkinAtivoMaisRecente(
  env: Env,
  agora: number
): Promise<db.Checkin | null> {
  const candidatos = await db.checkinsRecentes(env, agora - 24 * 3600, 20);
  for (const c of candidatos) {
    if ((await janela(env, c, agora)).ativo) return c;
  }
  return null;
}

// -----------------------------------------------------------------------------
// Aplicacao
// -----------------------------------------------------------------------------

export async function aplicar(env: Env, p: AplicarParams): Promise<Resultado> {
  const agora = p.agora ?? agoraSeg();
  const c = await db.carregarCheckin(env, p.checkinId);

  if (!c) {
    return {
      ok: false,
      tipo: "nada",
      motivo: "sem_checkin",
      texto: "Esse lembrete expirou.",
      toast: "esse lembrete expirou",
      editarOriginal: true,
      checkin: null,
    };
  }

  // Reentrega do MESMO "+30": o check-in ja esta sem `sent_at` esperando o
  // reenvio, entao a checagem de validade abaixo diria "expirou". Dedupe antes.
  if (p.intencao.tipo === "adiar" && c.last_snooze_key === p.chave) {
    return erro(c, "ja_registrado", "Esse lembrete já foi adiado.", "já adiado", false);
  }

  const { ativo, expiraEm } = await janela(env, c, agora);
  if (!ativo) {
    return erro(c, "expirado", "⏰ esse lembrete expirou", "esse lembrete expirou");
  }

  switch (p.intencao.tipo) {
    case "adiar":
      return adiar(env, c, p, agora, expiraEm);
    case "ajustar":
      return pedirAjuste(env, c, p);
    case "agua":
      return agua(env, c, p.intencao.ml, p, agora);
    case "sim":
      return sim(env, c, p, agora);
    case "nao":
      return nao(env, c, p);
    case "numero":
      return numero(env, c, p, agora);
    case "ajuste":
      return ajustar(env, c, p.intencao.minutos, p.intencao.km, p);
  }

  return erro(c, "invalido", "Não entendi.", undefined, false);
}

function erro(
  c: db.Checkin | null,
  motivo: Motivo,
  texto: string,
  toast?: string,
  editarOriginal = true
): Resultado {
  return { ok: false, tipo: "nada", motivo, texto, toast, editarOriginal, checkin: c };
}

// -----------------------------------------------------------------------------
// Sim / nao
// -----------------------------------------------------------------------------

async function sim(
  env: Env,
  c: db.Checkin,
  p: AplicarParams,
  agora: number
): Promise<Resultado> {
  if (c.habit_id === "water") {
    const hab = await db.carregarHabito(env, c.habit_id);
    return agua(env, c, Number(hab?.default_value ?? 250), p, agora);
  }

  if (c.step === 2 && c.habit_id.startsWith("bike")) {
    const pai = await db.carregarHabito(env, c.habit_id);
    const filho = await db.filhoDoHabito(env, c.habit_id);
    return registrarPedal(
      env,
      c,
      Number(pai?.default_value ?? 40),
      Number(filho?.default_value ?? 0),
      p
    );
  }

  if (c.kind === "commitment" && c.step === 1) {
    return aceitarCompromisso(env, c, p, agora);
  }

  return confirmarSimples(env, c, p);
}

async function nao(env: Env, c: db.Checkin, p: AplicarParams): Promise<Resultado> {
  const ok = await db.reivindicarCheckin(env, c.id, "NAO", p.via);
  if (!ok) {
    return erro(c, "ja_respondido", "Esse lembrete já foi respondido.", "já respondido");
  }

  const texto =
    c.kind === "commitment" && c.step === 1
      ? "Beleza, hoje não 🚴"
      : "Ok, fica pra próxima 👋";

  return { ok: true, tipo: "simples", texto, toast: "ok", editarOriginal: true, checkin: c };
}

async function confirmarSimples(
  env: Env,
  c: db.Checkin,
  p: AplicarParams
): Promise<Resultado> {
  const hab = await db.carregarHabito(env, c.habit_id);
  const agora = p.agora ?? agoraSeg();
  const partes = partesLocais(agora, env.TIMEZONE);

  if (hab?.log_mode === "check") {
    const ja = await db.eventoDoDia(env, c.habit_id, partes.data);
    if (ja) {
      await db.reivindicarCheckin(env, c.id, "SIM", p.via);
      const h = horaLocal(ja.occurred_at, env.TIMEZONE);
      return {
        ok: true,
        tipo: "simples",
        texto: `? ${hab.label}\nJ? registrado hoje ?s ${h}.`,
        toast: `j? registrado ?s ${h}`,
        editarOriginal: true,
        checkin: c,
      };
    }
    const criado = await db.inserirEvento(env, {
      habitId: c.habit_id,
      valor: 1,
      origem: p.via,
      chave: `check:${c.habit_id}:${partes.data}`,
    });
    await db.reivindicarCheckin(env, c.id, "SIM", p.via);
    const h = `${String(partes.hora).padStart(2,"0")}:${String(partes.minuto).padStart(2,"0")}`;
    if (!criado) {
      const ja2 = await db.eventoDoDia(env, c.habit_id, partes.data);
      const hh = ja2 ? horaLocal(ja2.occurred_at, env.TIMEZONE) : h;
      return { ok: true, tipo: "simples", texto: `? ${hab.label}\nJ? registrado hoje ?s ${hh}.`, toast: `j? registrado ?s ${hh}`, editarOriginal: true, checkin: c };
    }
    let texto = `? ${hab.label}\nRegistrado hoje ?s ${h}.`;
    return { ok: true, tipo: "simples", texto, toast: "anotado", editarOriginal: true, checkin: c };
  }

  const ok = await db.reivindicarCheckin(env, c.id, "SIM", p.via);
  if (!ok) {
    return erro(c, "ja_respondido", "Esse lembrete j? foi respondido.", "j? respondido");
  }

  return {
    ok: true,
    tipo: "simples",
    texto: `? ${hab?.label ?? c.habit_id} registrado.`,
    toast: "anotado",
    editarOriginal: true,
    checkin: c,
  };
}

// -----------------------------------------------------------------------------
// Agua (aditiva)
// -----------------------------------------------------------------------------

function guardAguaSegundos(env: Env): number {
  const n = Number(env.WATER_TAP_GUARD_SECONDS ?? "60");
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 60;
}

function textoAguaConfirmado(ml: number, total: number, alvo: number, hora: string): string {
  const pct = alvo > 0 ? Math.round((total / alvo) * 100) : 0;
  const totalFmt = total.toLocaleString("pt-BR");
  const alvoFmt = alvo.toLocaleString("pt-BR");
  if (alvo > 0 && total >= alvo) {
    return `? ${ml} ml registrado ?s ${hora} ? hoje ${totalFmt} / ${alvoFmt} ml (${pct}%)\nMeta batida. Quer registrar mais um copo?`;
  }
  const falta = Math.max(0, alvo - total);
  return `? ${ml} ml registrado ?s ${hora} ? hoje ${totalFmt} / ${alvoFmt} ml (${pct}%) ? faltam ${falta.toLocaleString("pt-BR")} ml`;
}

async function agua(
  env: Env,
  c: db.Checkin,
  ml: number,
  p: AplicarParams,
  agora: number
): Promise<Resultado> {
  if (c.habit_id !== "water") {
    return erro(c, "invalido", "Esse bot?o n?o vale para este lembrete.", "n?o vale", false);
  }
  if (ml !== 250 && ml !== 500) {
    return erro(c, "invalido", "250 ou 500?", "250 ou 500?", false);
  }

  const guarda = guardAguaSegundos(env);
  const recente = await db.ultimoEventoRecente(env, c.habit_id, guarda, agora);
  const partes = partesLocais(agora, env.TIMEZONE);
  const alvo = Number(env.WATER_TARGET);

  if (recente) {
    const ha = Math.max(1, agora - recente.created_at);
    const total = await db.totalHoje(env, c.habit_id, partes.data);
    return {
      ok: false,
      tipo: "agua",
      motivo: "ja_registrado",
      texto: textoAguaConfirmado(recente.value, total, alvo, horaLocal(recente.created_at, env.TIMEZONE)),
      toast: `j? registrado h? ${ha} s`,
      editarOriginal: true,
      manterBotaoAguaMais: true,
      checkin: c,
    };
  }

  const criado = await db.inserirEvento(env, {
    habitId: c.habit_id,
    valor: ml,
    origem: p.via,
    chave: `${p.chave}:agua`,
  });
  if (!criado) {
    const total = await db.totalHoje(env, c.habit_id, partes.data);
    return {
      ok: false,
      tipo: "agua",
      motivo: "ja_registrado",
      texto: textoAguaConfirmado(ml, total, alvo, partes.hora + ":" + String(partes.minuto).padStart(2, "0")),
      toast: "j? registrado",
      editarOriginal: true,
      manterBotaoAguaMais: true,
      checkin: c,
    };
  }

  // Agua e aditiva: numa agua ja respondida isso e no-op.
  await db.reivindicarCheckin(env, c.id, "SIM", p.via);

  const total = await db.totalHoje(env, c.habit_id, partes.data);
  const hora = `${String(partes.hora).padStart(2, "0")}:${String(partes.minuto).padStart(2, "0")}`;

  return {
    ok: true,
    tipo: "agua",
    texto: textoAguaConfirmado(ml, total, alvo, hora),
    toast: `+${ml} ml`,
    editarOriginal: true,
    manterBotaoAguaMais: true,
    checkin: c,
  };
}

// -----------------------------------------------------------------------------
// Pedal (compromisso e passo 2)
// -----------------------------------------------------------------------------

async function aceitarCompromisso(
  env: Env,
  c: db.Checkin,
  p: AplicarParams,
  agora: number
): Promise<Resultado> {
  const ok = await db.reivindicarCheckin(env, c.id, "SIM", p.via);
  if (!ok) {
    return erro(c, "ja_respondido", "Esse lembrete já foi respondido.", "já respondido");
  }

  const espera = (c.follow_up_minutes ?? 60) * 60;
  const devido = agora + espera;
  const data = partesLocais(agora, env.TIMEZONE).data;

  await db.criarCheckin(env, {
    reminderId: c.reminder_id,
    habitId: c.habit_id,
    localDate: data,
    slot: c.slot,
    step: 2,
    parentId: c.id,
    dueAt: devido,
  });

  return {
    ok: true,
    tipo: "compromisso",
    texto: `✅ Combinado. Te pergunto às ${horaLocal(devido, env.TIMEZONE)}.`,
    toast: "combinado",
    editarOriginal: true,
    checkin: c,
  };
}

async function registrarPedal(
  env: Env,
  c: db.Checkin,
  minutos: number,
  km: number,
  p: AplicarParams
): Promise<Resultado> {
  if (!Number.isFinite(minutos) || minutos <= 0 || minutos > 600) {
    return erro(c, "invalido", "Minutos fora de faixa (1 a 600).", "minutos fora de faixa", false);
  }
  if (!Number.isFinite(km) || km < 0 || km > 300) {
    return erro(c, "invalido", "Quilômetros fora de faixa (até 300).", "km fora de faixa", false);
  }

  const filho = await db.filhoDoHabito(env, c.habit_id);
  if (km > 0 && !filho) {
    return erro(c, "invalido", "Esse hábito não registra km.", "sem km", false);
  }

  const ok = await db.reivindicarCheckin(env, c.id, "SIM", p.via);
  if (!ok) {
    return erro(c, "ja_registrado", "Esse pedal já estava registrado.", "já registrado");
  }

  const sessao = novoId("ses");
  const lote = [
    db.eventoStmt(env, {
      habitId: c.habit_id,
      valor: minutos,
      origem: p.via,
      chave: `${p.chave}:min`,
      sessaoId: sessao,
    }),
  ];
  if (km > 0 && filho) {
    lote.push(
      db.eventoStmt(env, {
        habitId: filho.id,
        valor: km,
        origem: p.via,
        chave: `${p.chave}:km`,
        sessaoId: sessao,
      })
    );
  }

  try {
    await env.DB.batch(lote);
  } catch (e) {
    await db.devolverCheckin(env, c.id);
    throw e;
  }

  const texto =
    km > 0
      ? `🚴 Pedal registrado: ${minutos} min e ${km} km.`
      : `🚴 Pedal registrado: ${minutos} min.`;

  return {
    ok: true,
    tipo: "pedal",
    texto,
    toast: "pedal registrado",
    editarOriginal: true,
    checkin: c,
  };
}

async function ajustar(
  env: Env,
  c: db.Checkin,
  minutos: number,
  km: number,
  p: AplicarParams
): Promise<Resultado> {
  if (c.step !== 2 || !c.habit_id.startsWith("bike")) {
    return erro(c, "invalido", "Esse lembrete não aceita ajuste.", "não aceita ajuste", false);
  }
  return registrarPedal(env, c, minutos, km, p);
}

async function pedirAjuste(
  env: Env,
  c: db.Checkin,
  p: AplicarParams
): Promise<Resultado> {
  if (c.answered_at !== null) {
    return erro(c, "ja_registrado", "Esse pedal já estava registrado.", "já registrado");
  }
  if (c.step !== 2 || !c.habit_id.startsWith("bike")) {
    return erro(c, "invalido", "Esse lembrete não aceita ajuste.", "não aceita ajuste", false);
  }

  await db.salvarPendente(env, p.chatId, c.id, "bike");
  return {
    ok: true,
    tipo: "ajuste_pedido",
    texto:
      "Manda os minutos e os km, separados por espaço.\nEx: 35 12\n\nSem os km? Manda só os minutos.",
    toast: "manda os números",
    editarOriginal: true,
    checkin: c,
  };
}

// -----------------------------------------------------------------------------
// Numeros
// -----------------------------------------------------------------------------

async function numero(
  env: Env,
  c: db.Checkin,
  p: AplicarParams,
  agora: number
): Promise<Resultado> {
  const valores = p.intencao.tipo === "numero" ? p.intencao.valores : [];

  if (c.habit_id === "water") {
    if (valores.length !== 1) {
      return erro(c, "invalido", "250 ou 500?", "250 ou 500?", false);
    }
    return agua(env, c, valores[0], p, agora);
  }

  if (c.step === 2 && c.habit_id.startsWith("bike")) {
    const minutos = valores[0];
    const km = valores.length > 1 ? valores[1] : 0;
    return registrarPedal(env, c, minutos, km, p);
  }

  return erro(c, "invalido", "sim ou não", "sim ou não", false);
}

// -----------------------------------------------------------------------------
// Adiamento (+30)
// -----------------------------------------------------------------------------

async function adiar(
  env: Env,
  c: db.Checkin,
  p: AplicarParams,
  agora: number,
  expiraEm: number
): Promise<Resultado> {
  if (c.answered_at !== null) {
    return erro(c, "ja_respondido", "Esse lembrete já foi respondido.", "já respondido");
  }
  if (c.last_snooze_key === p.chave) {
    return erro(c, "ja_registrado", "Esse lembrete já foi adiado.", "já adiado", false);
  }
  if (c.snoozes >= 2) {
    return erro(
      c,
      "snooze_limite",
      "Não dá para adiar mais este lembrete.",
      "limite de adiamentos",
      false
    );
  }

  const data = partesLocais(agora, env.TIMEZONE).data;
  const limite = epochDoSlot(data, "20:30", env.TIMEZONE);
  const devido = agora + 30 * 60;

  if (devido > limite) {
    return erro(
      c,
      "snooze_tarde",
      "Não dá para adiar mais hoje.",
      "não dá para adiar mais hoje",
      false
    );
  }
  if (devido > expiraEm) {
    return erro(
      c,
      "snooze_curto",
      "Esse lembrete expira antes do adiamento.",
      "não dá para adiar",
      false
    );
  }

  const ok = await db.adiarCheckin(env, c.id, devido, p.chave);
  if (!ok) {
    return erro(c, "ja_registrado", "Esse lembrete já foi adiado.", "já adiado", false);
  }

  return {
    ok: true,
    tipo: "adiado",
    texto: `⏰ Adiado 30 min. Te lembro às ${horaLocal(devido, env.TIMEZONE)}.`,
    toast: "adiado 30 min",
    editarOriginal: true,
    checkin: c,
  };
}
