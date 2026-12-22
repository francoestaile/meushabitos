/**
 * Acesso ao D1. Toda escrita e idempotente; toda leitura de historico filtra
 * `deleted_at is null`.
 *
 * Os timestamps aqui sao SEMPRE epoch em segundos, igual ao `unixepoch()`.
 */

import type { Env } from "./env";
import { agoraSeg, partesLocais } from "./tempo";
import { novoId } from "./ids";

export interface Config {
  timezone: string;
  tg_chat_id: string | null;
}

export interface Checkin {
  id: string;
  reminder_id: string | null;
  habit_id: string;
  local_date: string;
  slot: string | null;
  step: number;
  parent_id: string | null;
  due_at: number;
  sent_at: number | null;
  tg_message_id: number | null;
  answer: string | null;
  answered_at: number | null;
  answered_via: string | null;
  snoozes: number;
  last_snooze_key: string | null;
  // vindos do join com reminder/habit
  prompt: string | null;
  additive: number;
  kind: string;
  follow_up_minutes: number | null;
  reply_window_minutes: number;
}

export interface Reminder {
  id: string;
  habit_id: string;
  prompt: string;
  slot: string;
  kind: string;
  follow_up_minutes: number | null;
  additive: number;
}

const SELECT_CHECKIN = `
  select c.*,
         r.prompt            as prompt,
         coalesce(r.additive, 0) as additive,
         coalesce(r.kind, 'simple') as kind,
         r.follow_up_minutes as follow_up_minutes,
         coalesce(h.reply_window_minutes, 60) as reply_window_minutes
    from checkin c
    left join reminder r on r.id = c.reminder_id
    join habit h on h.id = c.habit_id
`;

export async function carregarConfig(env: Env): Promise<Config | null> {
  return env.DB.prepare(
    "select timezone, tg_chat_id from settings where id = 1"
  ).first<Config>();
}

export async function vincularChat(env: Env, chatId: string): Promise<void> {
  await env.DB.prepare("update settings set tg_chat_id = ? where id = 1")
    .bind(chatId)
    .run();
}

export async function carregarCheckin(env: Env, id: string): Promise<Checkin | null> {
  return env.DB.prepare(`${SELECT_CHECKIN} where c.id = ?`).bind(id).first<Checkin>();
}

export async function criarCheckin(
  env: Env,
  p: {
    reminderId: string | null;
    habitId: string;
    localDate: string;
    slot: string | null;
    step: number;
    parentId: string | null;
    dueAt: number;
  }
): Promise<string> {
  const id = novoId("chk");
  await env.DB.prepare(
    `insert into checkin
       (id, reminder_id, habit_id, local_date, slot, step, parent_id, due_at,
        sent_at, answer, answered_at, answered_via)
     values (?, ?, ?, ?, ?, ?, ?, ?, null, null, null, null)`
  )
    .bind(id, p.reminderId, p.habitId, p.localDate, p.slot, p.step, p.parentId, p.dueAt)
    .run();
  return id;
}

/**
 * A trava contra toque duplo. O `where answered_at is null` faz o proprio
 * UPDATE decidir: se outra execucao ja respondeu, zero linhas mudam.
 */
export async function reivindicarCheckin(
  env: Env,
  id: string,
  resposta: string,
  origem: string
): Promise<boolean> {
  const r = await env.DB.prepare(
    `update checkin
        set answer = ?, answered_at = ?, answered_via = ?
      where id = ? and answered_at is null`
  )
    .bind(resposta, agoraSeg(), origem, id)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

export async function marcarEnviado(
  env: Env,
  id: string,
  messageId: number
): Promise<void> {
  await env.DB.prepare(
    "update checkin set sent_at = ?, tg_message_id = ? where id = ?"
  )
    .bind(agoraSeg(), messageId, id)
    .run();
}

/**
 * Marca o envio e registra a mensagem no mesmo batch. Se a segunda escrita
 * falhasse sozinha, o lembrete existiria no Telegram sem resposta por reply.
 */
export async function registrarEnvio(
  env: Env,
  id: string,
  chatId: string,
  messageId: number
): Promise<void> {
  const agora = agoraSeg();
  await env.DB.batch([
    env.DB.prepare(
      "update checkin set sent_at = ?, tg_message_id = ? where id = ?"
    ).bind(agora, messageId, id),
    env.DB.prepare(
      `insert into checkin_message (chat_id, message_id, checkin_id, created_at)
       values (?, ?, ?, ?)
       on conflict(chat_id, message_id) do nothing`
    ).bind(chatId, messageId, id, agora),
  ]);
}

/** Fila do passo 2 (e de qualquer check-in criado e ainda nao enviado). */
export async function devidos(env: Env, limite = 10): Promise<Checkin[]> {
  // `local_date` corta check-ins velhos que ficaram sem envio; `answer is null`
  // evita reenviar um lembrete ja respondido depois de um adiamento.
  const hoje = partesLocais(agoraSeg(), env.TIMEZONE).data;
  const r = await env.DB.prepare(
    `${SELECT_CHECKIN}
      where c.sent_at is null
        and c.answer is null
        and c.due_at <= ?
        and c.local_date = ?
      order by c.due_at
      limit ?`
  )
    .bind(agoraSeg(), hoje, limite)
    .all<Checkin>();
  return r.results;
}

/** Proximo envio do mesmo habito depois deste check-in (corta a janela). */
export async function proximoEnvioDoHabito(
  env: Env,
  habitId: string,
  depois: number
): Promise<number | null> {
  const row = await env.DB.prepare(
    `select min(sent_at) as t
       from checkin
      where habit_id = ? and sent_at is not null and sent_at > ?`
  )
    .bind(habitId, depois)
    .first<{ t: number | null }>();
  return row?.t ?? null;
}

/** Ultimos check-ins enviados (para achar o lembrete ativo mais recente). */
export async function checkinsRecentes(
  env: Env,
  desde: number,
  limite = 20
): Promise<Checkin[]> {
  const r = await env.DB.prepare(
    `${SELECT_CHECKIN}
      where c.sent_at is not null and c.sent_at >= ?
      order by c.sent_at desc
      limit ?`
  )
    .bind(desde, limite)
    .all<Checkin>();
  return r.results;
}

/** Ultimo check-in enviado de um dia local (para "esse lembrete expirou"). */
export async function ultimoCheckinDoDia(
  env: Env,
  localDate: string
): Promise<Checkin | null> {
  return env.DB.prepare(
    `${SELECT_CHECKIN}
      where c.local_date = ? and c.sent_at is not null
      order by c.sent_at desc
      limit 1`
  )
    .bind(localDate)
    .first<Checkin>();
}

/** Mensagem do bot (pergunta, confirmacao ou reenvio) -> check-in. */
export async function checkinPorMensagem(
  env: Env,
  chatId: string,
  messageId: number
): Promise<Checkin | null> {
  const row = await env.DB.prepare(
    "select checkin_id from checkin_message where chat_id = ? and message_id = ?"
  )
    .bind(chatId, messageId)
    .first<{ checkin_id: string }>();
  return row ? carregarCheckin(env, row.checkin_id) : null;
}

export async function registrarMensagemCheckin(
  env: Env,
  chatId: string,
  messageId: number,
  checkinId: string
): Promise<void> {
  await env.DB.prepare(
    `insert into checkin_message (chat_id, message_id, checkin_id, created_at)
     values (?, ?, ?, ?)
     on conflict(chat_id, message_id) do nothing`
  )
    .bind(chatId, messageId, checkinId, agoraSeg())
    .run();
}

/**
 * Adia 30 min. O proprio UPDATE decide: nao adia respondido, nao passa de 2
 * adiamentos e nao aceita a mesma chave duas vezes.
 */
export async function adiarCheckin(
  env: Env,
  id: string,
  devido: number,
  chave: string
): Promise<boolean> {
  const r = await env.DB.prepare(
    `update checkin
        set due_at = ?, sent_at = null, snoozes = snoozes + 1, last_snooze_key = ?
      where id = ?
        and answered_at is null
        and snoozes < 2
        and (last_snooze_key is null or last_snooze_key <> ?)`
  )
    .bind(devido, chave, id, chave)
    .run();
  return (r.meta.changes ?? 0) > 0;
}


/**
 * Antecipa para agora os check-ins que estao esperando um "+30". Existe para
 * testar o adiamento sem esperar os 30 minutos de verdade.
 */
export async function anteciparAdiados(env: Env, agora: number): Promise<number> {
  const hoje = partesLocais(agora, env.TIMEZONE).data;
  const r = await env.DB.prepare(
    `update checkin
        set due_at = ?
      where sent_at is null
        and answer is null
        and snoozes > 0
        and local_date = ?`
  )
    .bind(agora, hoje)
    .run();
  return Number(r.meta.changes ?? 0);
}


export async function primeiraReminder(
  env: Env,
  habitId: string
): Promise<Reminder | null> {
  return env.DB.prepare(
    `select id, habit_id, prompt, slot, kind, follow_up_minutes, additive
       from reminder
      where habit_id = ? and active = 1
      order by slot
      limit 1`
  )
    .bind(habitId)
    .first<Reminder>();
}

export interface NovoEvento {
  habitId: string;
  valor: number;
  ocorridoEm?: number;
  origem: string;
  chave: string;
  sessaoId?: string | null;
  nota?: string | null;
  resposta?: string | null;
}

const SQL_EVENTO = `
  insert into event
    (id, habit_id, value, occurred_at, local_date, local_hour,
     session_id, source_id, idempotency_key, note, resposta)
  values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`;

/** Sem RETURNING: usado dentro de `batch`. */
export function eventoStmt(env: Env, e: NovoEvento) {
  const ocorrido = e.ocorridoEm ?? agoraSeg();
  const p = partesLocais(ocorrido, env.TIMEZONE);
  return env.DB.prepare(`${SQL_EVENTO} on conflict(idempotency_key) do nothing`).bind(
    novoId("evt"),
    e.habitId,
    e.valor,
    ocorrido,
    p.data,
    p.hora,
    e.sessaoId ?? null,
    e.origem,
    e.chave,
    e.nota ?? null,
    e.resposta ?? null
  );
}

/** Retorna o id criado, ou `null` quando a chave ja existia (duplicata). */
export async function inserirEvento(
  env: Env,
  e: NovoEvento
): Promise<string | null> {
  const ocorrido = e.ocorridoEm ?? agoraSeg();
  const p = partesLocais(ocorrido, env.TIMEZONE);
  const row = await env.DB.prepare(
    `${SQL_EVENTO} on conflict(idempotency_key) do nothing returning id`
  )
    .bind(
      novoId("evt"),
      e.habitId,
      e.valor,
      ocorrido,
      p.data,
      p.hora,
      e.sessaoId ?? null,
      e.origem,
      e.chave,
      e.nota ?? null,
      e.resposta ?? null
    )
    .first<{ id: string }>();
  return row?.id ?? null;
}

/** Último evento não deletado do hábito criado dentro da janela (anti-toque). */
export async function ultimoEventoRecente(
  env: Env,
  habitId: string,
  janelaSeg: number,
  agora: number
): Promise<{ id: string; created_at: number; value: number } | null> {
  if (janelaSeg <= 0) return null;
  return env.DB.prepare(
    `select id, created_at, value from event
      where habit_id = ? and deleted_at is null and created_at >= ?
      order by rowid desc limit 1`
  )
    .bind(habitId, agora - janelaSeg)
    .first<{ id: string; created_at: number; value: number }>();
}

/**
 * Grava 1..n eventos como uma sessao. `batch` e transacional no D1: ou entra
 * tudo, ou nada. Devolve quantas linhas entraram de verdade — 0 significa que
 * todas ja existiam pela chave de idempotencia (reentrega do Telegram).
 */
export async function inserirSessao(
  env: Env,
  eventos: NovoEvento[]
): Promise<number> {
  if (!eventos.length) return 0;
  const lote = eventos.map((e) => eventoStmt(env, e));
  const resultados = await env.DB.batch(lote);
  return resultados.reduce((n, r) => n + Number(r.meta.changes ?? 0), 0);
}

/** Primeiro evento não deletado do hábito no dia (para modo check / 1 por dia). */
export async function eventoDoDia(
  env: Env,
  habitId: string,
  localDate: string
): Promise<{ id: string; occurred_at: number; value: number } | null> {
  return env.DB.prepare(
    `select id, occurred_at, value from event
      where habit_id = ? and local_date = ? and deleted_at is null
      order by rowid asc limit 1`
  )
    .bind(habitId, localDate)
    .first<{ id: string; occurred_at: number; value: number }>();
}

export async function totalHoje(
  env: Env,
  habitId: string,
  localDate: string
): Promise<number> {
  const row = await env.DB.prepare(
    `select coalesce(sum(value), 0) as total
       from event
      where habit_id = ? and local_date = ? and deleted_at is null`
  )
    .bind(habitId, localDate)
    .first<{ total: number }>();
  return Number(row?.total ?? 0);
}

export interface ResumoDia {
  agua: number;
  bikeMin: number;
  bikeKm: number;
  sessoes: number;
  slots: Array<{
    slot: string;
    answer: string | null;
    answered_at: number | null;
    sent_at: number | null;
  }>;
}

export async function resumoDoDia(env: Env, localDate: string): Promise<ResumoDia> {
  const [agua, bikeMin, bikeKm, sessoes, slots] = await Promise.all([
    totalHoje(env, "water", localDate),
    totalHoje(env, "bike_min", localDate),
    totalHoje(env, "bike_km", localDate),
    env.DB.prepare(
      `select count(distinct coalesce(session_id, id)) as n
         from event
        where habit_id in ('bike_km', 'bike_min') and local_date = ? and deleted_at is null`
    )
      .bind(localDate)
      .first<{ n: number }>(),
    env.DB.prepare(
      `select slot, answer, answered_at, sent_at
         from checkin
        where local_date = ? and habit_id = 'water' and slot is not null
        order by slot`
    )
      .bind(localDate)
      .all<{
        slot: string;
        answer: string | null;
        answered_at: number | null;
        sent_at: number | null;
      }>(),
  ]);

  return {
    agua,
    bikeMin,
    bikeKm,
    sessoes: Number(sessoes?.n ?? 0),
    slots: slots.results,
  };
}

export interface EventoResumo {
  id: string;
  habit_id: string;
  value: number;
  occurred_at: number;
  local_date: string;
  session_id: string | null;
}

export async function ultimoEvento(env: Env): Promise<EventoResumo | null> {
  // `rowid` e a ordem real de insercao: dois eventos no mesmo segundo (par de
  // corrida) empatam em occurred_at/created_at, e o /desfazer precisa pegar o
  // ultimo que entrou, nao um qualquer.
  return env.DB.prepare(
    `select id, habit_id, value, occurred_at, local_date, session_id
       from event
      where deleted_at is null
      order by rowid desc
      limit 1`
  ).first<EventoResumo>();
}

export async function apagarEvento(env: Env, id: string): Promise<boolean> {
  const r = await env.DB.prepare(
    "update event set deleted_at = ? where id = ? and deleted_at is null"
  )
    .bind(agoraSeg(), id)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

/** Corrige o valor de um evento (ex.: km do treino de GPS). */
export async function alterarValorEvento(
  env: Env,
  id: string,
  valor: number
): Promise<boolean> {
  const r = await env.DB.prepare(
    "update event set value = ? where id = ? and deleted_at is null"
  )
    .bind(valor, id)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

/**
 * Desfaz uma sessao inteira (corrida/pedal gravam dois eventos). E o que o
 * `/desfazer` usa: apagar meia sessao deixaria min sem km no historico.
 */
export async function apagarSessao(env: Env, sessaoId: string): Promise<number> {
  const r = await env.DB.prepare(
    `update event set deleted_at = ?
      where session_id = ? and deleted_at is null`
  )
    .bind(agoraSeg(), sessaoId)
    .run();
  return Number(r.meta.changes ?? 0);
}

/** Desfaz o desfazer: restaura todos os eventos apagados da sessao. */
export async function restaurarSessao(env: Env, sessaoId: string): Promise<number> {
  const r = await env.DB.prepare(
    `update event set deleted_at = null
      where session_id = ? and deleted_at is not null`
  )
    .bind(sessaoId)
    .run();
  return Number(r.meta.changes ?? 0);
}

export async function restaurarEvento(env: Env, id: string): Promise<boolean> {
  const r = await env.DB.prepare(
    "update event set deleted_at = null where id = ? and deleted_at is not null"
  )
    .bind(id)
    .run();
  return (r.meta.changes ?? 0) > 0;
}

export interface Pendente {
  chat_id: string;
  checkin_id: string | null;
  habit_id: string | null;
  kind: string;
  step: string | null;
  payload: string | null;
  created_at: number;
}

export async function pendente(env: Env, chatId: string): Promise<Pendente | null> {
  return env.DB.prepare("select * from pending_input where chat_id = ?")
    .bind(chatId)
    .first<Pendente>();
}

export async function salvarPendente(
  env: Env,
  chatId: string,
  checkinId: string,
  kind: string
): Promise<void> {
  await env.DB.prepare(
    `insert into pending_input (chat_id, checkin_id, kind, created_at)
     values (?, ?, ?, ?)
     on conflict(chat_id) do update set
       checkin_id = excluded.checkin_id,
       kind = excluded.kind,
       created_at = excluded.created_at`
  )
    .bind(chatId, checkinId, kind, agoraSeg())
    .run();
}

export async function limparPendente(env: Env, chatId: string): Promise<void> {
  await env.DB.prepare("delete from pending_input where chat_id = ?").bind(chatId).run();
}

/**
 * Pendencia do registro livre (valor, escolha de unidade, assistente de
 * habito). Convive com a do ajuste do pedal porque `chat_id` e unico: a nova
 * substitui a antiga.
 */
export async function salvarPendenteRegistro(
  env: Env,
  chatId: string,
  habitId: string,
  kind: string,
  payload: string | null
): Promise<void> {
  await env.DB.prepare(
    `insert into pending_input
       (chat_id, checkin_id, habit_id, kind, step, payload, created_at)
     values (?, null, ?, ?, null, ?, ?)
     on conflict(chat_id) do update set
       checkin_id = null,
       habit_id = excluded.habit_id,
       kind = excluded.kind,
       step = null,
       payload = excluded.payload,
       created_at = excluded.created_at`
  )
    .bind(chatId, habitId, kind, payload, agoraSeg())
    .run();
}

/** Pendencia com passo explicito (assistentes de /habito e /lembrete). */
export async function salvarPendentePasso(
  env: Env,
  chatId: string,
  p: {
    checkinId?: string | null;
    habitId?: string | null;
    kind: string;
    step?: string | null;
    payload?: string | null;
  }
): Promise<void> {
  await env.DB.prepare(
    `insert into pending_input
       (chat_id, checkin_id, habit_id, kind, step, payload, created_at)
     values (?, ?, ?, ?, ?, ?, ?)
     on conflict(chat_id) do update set
       checkin_id = excluded.checkin_id,
       habit_id = excluded.habit_id,
       kind = excluded.kind,
       step = excluded.step,
       payload = excluded.payload,
       created_at = excluded.created_at`
  )
    .bind(
      chatId,
      p.checkinId ?? null,
      p.habitId ?? null,
      p.kind,
      p.step ?? null,
      p.payload ?? null,
      agoraSeg()
    )
    .run();
}

/**
 * Reivindica a pendencia: quem apagar primeiro fica com ela. Sem isso, dois
 * toques rapidos no botao "e km ou min?" gravariam dois registros.
 */
export async function consumirPendente(
  env: Env,
  chatId: string,
  kind: string
): Promise<Pendente | null> {
  return env.DB.prepare(
    `delete from pending_input where chat_id = ? and kind = ?
     returning chat_id, checkin_id, habit_id, kind, step, payload, created_at`
  )
    .bind(chatId, kind)
    .first<Pendente>();
}

export interface Habito {
  id: string;
  label: string;
  unit: string;
  default_value: number | null;
  log_mode: "value" | "set" | "check" | string | null;
  kind: string | null;
}

export async function carregarHabito(
  env: Env,
  id: string
): Promise<Habito | null> {
  return env.DB.prepare(
    "select id, label, unit, default_value, log_mode, kind from habit where id = ?"
  )
    .bind(id)
    .first<Habito>();
}

/** Filho de um habito de par (ex.: km do pedal), para os valores padrao. */
export async function filhoDoHabito(
  env: Env,
  parentId: string
): Promise<Habito | null> {
  return env.DB.prepare(
    `select id, label, unit, default_value
       from habit
      where parent_id = ?
      order by sort_order
      limit 1`
  )
    .bind(parentId)
    .first<Habito>();
}

/**
 * Desfaz o claim quando a gravacao do evento falhou. Sem isso, o check-in
 * ficaria marcado como respondido e a reentrega do Telegram nao gravaria nada.
 */
export async function devolverCheckin(env: Env, id: string): Promise<void> {
  await env.DB.prepare(
    `update checkin
        set answer = null, answered_at = null, answered_via = null
      where id = ?`
  )
    .bind(id)
    .run();
}

// -----------------------------------------------------------------------------
// Scheduler (fase 2)
// -----------------------------------------------------------------------------

export interface ReminderDoSlot {
  id: string;
  habit_id: string;
  slot: string;
  prompt: string;
  kind: string;
  follow_up_minutes: number | null;
  cooldown_minutes: number;
  max_skips: number;
  additive: number;
  habit_active: number;
}

export async function lembretesDoSlot(
  env: Env,
  slot: string,
  dia: number
): Promise<ReminderDoSlot[]> {
  const r = await env.DB.prepare(
    `select r.id, r.habit_id, r.slot, r.prompt, r.kind, r.follow_up_minutes,
            r.cooldown_minutes, r.max_skips, coalesce(r.additive, 0) as additive,
            h.active as habit_active
       from reminder r
       join habit h on h.id = r.habit_id
      where r.active = 1
        and r.slot = ?
        and instr(r.weekdays, ?) > 0
      order by h.sort_order, r.slot`
  )
    .bind(slot, String(dia))
    .all<ReminderDoSlot>();
  return r.results;
}

export async function logDoSlot(
  env: Env,
  reminderId: string,
  localDate: string,
  slot: string
): Promise<boolean> {
  const row = await env.DB.prepare(
    "select 1 as existe from reminder_log where reminder_id = ? and local_date = ? and slot = ?"
  )
    .bind(reminderId, localDate, slot)
    .first<{ existe: number }>();
  return Boolean(row);
}

export async function registrarLog(
  env: Env,
  p: {
    reminderId: string;
    localDate: string;
    slot: string;
    status: "sent" | "skipped";
    reason: string;
    gapMinutes: number | null;
  }
): Promise<void> {
  await env.DB.prepare(
    `insert into reminder_log
       (id, reminder_id, local_date, slot, status, reason, gap_minutes)
     values (?, ?, ?, ?, ?, ?, ?)
     on conflict do nothing`
  )
    .bind(
      novoId("log"),
      p.reminderId,
      p.localDate,
      p.slot,
      p.status,
      p.reason,
      p.gapMinutes
    )
    .run();
}

/**
 * Quantos slots seguidos do habito foram pulados por cooldown. A contagem e
 * por HABITO, nao por `reminder`: cada slot de agua e uma linha diferente em
 * `reminder`, entao contar por reminder nunca acharia dois pulos seguidos.
 */
export async function pulosConsecutivos(env: Env, habitId: string): Promise<number> {
  const r = await env.DB.prepare(
    `select l.status, l.reason
       from reminder_log l
       join reminder r on r.id = l.reminder_id
      where r.habit_id = ?
      order by l.local_date desc, l.slot desc
      limit 20`
  )
    .bind(habitId)
    .all<{ status: string; reason: string | null }>();

  let n = 0;
  for (const linha of r.results) {
    if (linha.status !== "skipped" || linha.reason !== "cooldown") break;
    n++;
  }
  return n;
}

/** Minutos desde o ultimo evento do habito (ou do grupo dele). */
export async function minutosDesdeUltimoEvento(
  env: Env,
  habitId: string,
  agora: number
): Promise<number | null> {
  const row = await env.DB.prepare(
    `select max(e.occurred_at) as t
       from event e
       join habit h on h.id = e.habit_id
      where e.deleted_at is null
        and (
          h.id = ?
          or (h.group_id is not null
              and h.group_id = (select group_id from habit where id = ?))
        )`
  )
    .bind(habitId, habitId)
    .first<{ t: number | null }>();
  if (!row?.t) return null;
  return Math.max(0, Math.floor((agora - row.t) / 60));
}

export async function ultimoSlotDoHabito(env: Env, habitId: string): Promise<string | null> {
  const row = await env.DB.prepare(
    "select max(slot) as slot from reminder where habit_id = ? and active = 1"
  )
    .bind(habitId)
    .first<{ slot: string | null }>();
  return row?.slot ?? null;
}

/**
 * Cria o check-in de um slot. `on conflict do nothing` cobre o indice unico
 * `(habit_id, local_date, slot, step)`: se outro disparo ja criou, devolve null.
 */
export async function criarCheckinSeNovo(
  env: Env,
  p: {
    reminderId: string | null;
    habitId: string;
    localDate: string;
    slot: string;
    step: number;
    dueAt: number;
  }
): Promise<string | null> {
  const row = await env.DB.prepare(
    `insert into checkin
       (id, reminder_id, habit_id, local_date, slot, step, parent_id, due_at,
        sent_at, answer, answered_at, answered_via)
     values (?, ?, ?, ?, ?, ?, null, ?, null, null, null, null)
     on conflict do nothing
     returning id`
  )
    .bind(novoId("chk"), p.reminderId, p.habitId, p.localDate, p.slot, p.step, p.dueAt)
    .first<{ id: string }>();
  return row?.id ?? null;
}
