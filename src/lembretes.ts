/**
 * /lembretes e /lembrete: ver, mudar horario, ligar e desligar.
 *
 * Toda mudanca passa por uma confirmacao com botoes. O plano fica em
 * `pending_input` (kind = lembrete_confirmar), entao o toque em "confirmar"
 * nao depende de estado em RAM e sobrevive a reentrega do Telegram.
 *
 * Regenerar uma faixa NAO apaga linhas: `reminder` e referenciada por
 * `checkin` e `reminder_log`. Horarios fora da faixa sao desligados; horarios
 * que voltarem sao reativados. Isso preserva o historico.
 */

import type { Env } from "./env";
import { novoId } from "./ids";
import * as db from "./dados";
import * as tg from "./telegram";
import * as habitos from "./habitos";

export class ErroLembrete extends Error {}

export interface ReminderFull {
  id: string;
  habit_id: string;
  prompt: string;
  slot: string;
  weekdays: string;
  kind: string;
  follow_up_minutes: number | null;
  cooldown_minutes: number;
  max_skips: number;
  active: number;
  additive: number;
}

type Plano =
  | { acao: "faixa"; habitId: string; slots: string[]; resumo: string }
  | { acao: "horario"; habitId: string; slot: string; anterior: string | null }
  | { acao: "ativo"; habitId: string; ativo: boolean; total: number };

interface Callback {
  id: string;
  data?: string;
  message?: { message_id: number; chat: { id: number } };
}

const COLUNAS = `
  id, habit_id, prompt, slot, weekdays, kind, follow_up_minutes,
  cooldown_minutes, max_skips, active, additive
`;

const USO = [
  "Lembretes:",
  "/lembretes — lista com botões",
  "/lembrete agua 07:00-21:00/60 — faixa (início-fim/passo)",
  "/lembrete pedal 11:30 — horário único (hábito com 1 lembrete)",
  "/lembrete agua off — desliga todos",
  "/lembrete agua on — liga todos",
].join("\n");

// -----------------------------------------------------------------------------
// Leitura
// -----------------------------------------------------------------------------

async function todosOsLembretes(env: Env): Promise<ReminderFull[]> {
  const r = await env.DB.prepare(
    `select ${COLUNAS} from reminder order by habit_id, slot`
  ).all<ReminderFull>();
  return r.results;
}

async function doHabito(env: Env, habitId: string): Promise<ReminderFull[]> {
  const r = await env.DB.prepare(
    `select ${COLUNAS} from reminder where habit_id = ? order by slot`
  )
    .bind(habitId)
    .all<ReminderFull>();
  return r.results;
}

async function info(env: Env, habitId: string) {
  return (await habitos.todos(env)).find((h) => h.id === habitId) ?? null;
}

function minutos(slot: string): number {
  const [h, m] = slot.split(":").map(Number);
  return h * 60 + m;
}

function slotDe(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function listaCompacta(slots: string[]): string {
  if (slots.length <= 8) return slots.join(", ");
  return `${slots.slice(0, 4).join(", ")} … ${slots.slice(-2).join(", ")}`;
}

function resumo(rows: ReminderFull[]): string {
  if (!rows.length) return "sem lembrete";

  const ativos = rows
    .filter((r) => r.active)
    .map((r) => r.slot)
    .sort((a, b) => minutos(a) - minutos(b));

  if (!ativos.length) {
    return `desligado (${rows.length} horário${rows.length > 1 ? "s" : ""})`;
  }

  let texto: string;
  if (ativos.length === 1) {
    texto = ativos[0];
  } else {
    const passos = ativos.slice(1).map((s, i) => minutos(s) - minutos(ativos[i]));
    const igual = passos.every((p) => p === passos[0]);
    if (igual && passos[0] === 60) {
      texto = `${ativos[0]} a ${ativos[ativos.length - 1]}, de hora em hora`;
    } else if (igual && passos[0] === 30) {
      texto = `${ativos[0]} a ${ativos[ativos.length - 1]}, de 30 em 30 min`;
    } else if (igual) {
      texto = `${ativos[0]} a ${ativos[ativos.length - 1]}, a cada ${passos[0]} min`;
    } else {
      texto = `${ativos.length} horários: ${listaCompacta(ativos)}`;
    }
  }

  if (ativos.length < rows.length) {
    texto += ` (${ativos.length} de ${rows.length} ligados)`;
  }
  return texto;
}

// -----------------------------------------------------------------------------
// Leitura da faixa/horario
// -----------------------------------------------------------------------------

interface Faixa {
  inicio: string;
  fim: string;
  passo: number;
  slots: string[];
}

function parseFaixa(spec: string): Faixa {
  const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})(?:\s*\/\s*(\d{1,3}))?$/.exec(
    spec.trim()
  );
  if (!m) throw new ErroLembrete("Formato: 07:00-21:00/60");

  const h1 = Number(m[1]);
  const m1 = Number(m[2]);
  const h2 = Number(m[3]);
  const m2 = Number(m[4]);
  const passo = m[5] === undefined ? 60 : Number(m[5]);

  if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59) {
    throw new ErroLembrete("Horário inválido. Use 00:00 a 23:59.");
  }
  if (passo < 5 || passo > 180) {
    throw new ErroLembrete("O passo precisa ficar entre 5 e 180 minutos.");
  }

  const inicio = h1 * 60 + m1;
  const fim = h2 * 60 + m2;
  if (inicio >= fim) {
    throw new ErroLembrete("O início precisa ser antes do fim.");
  }

  const slots: string[] = [];
  for (let t = inicio; t <= fim; t += passo) slots.push(slotDe(t));
  if (slots.length > 24) {
    throw new ErroLembrete("No máximo 24 horários por hábito.");
  }

  return { inicio: slotDe(inicio), fim: slotDe(fim), passo, slots };
}

function resumoFaixa(f: Faixa): string {
  const passo =
    f.passo === 60 ? "de hora em hora" : f.passo === 30 ? "de 30 em 30 min" : `a cada ${f.passo} min`;
  const n = f.slots.length;
  return `${f.inicio} a ${f.fim}, ${passo} (${n} horário${n > 1 ? "s" : ""})`;
}

function parseHorario(spec: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(spec.trim());
  if (!m) throw new ErroLembrete("Formato: 11:30");
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) throw new ErroLembrete("Horário inválido. Use 00:00 a 23:59.");
  return slotDe(h * 60 + min);
}

// -----------------------------------------------------------------------------
// Telas
// -----------------------------------------------------------------------------

async function mostrar(
  env: Env,
  chatId: string,
  texto: string,
  teclado: tg.Teclado,
  cq?: Callback
): Promise<void> {
  if (cq?.message) {
    try {
      await tg.editar(env, chatId, cq.message.message_id, texto, teclado);
      return;
    } catch (e) {
      if (!(e instanceof tg.ErroTelegram)) throw e;
    }
  }
  await tg.enviar(env, chatId, texto, teclado);
}

export async function abrir(env: Env, chatId: string, cq?: Callback): Promise<void> {
  const habits = (await habitos.todos(env)).filter((h) => !h.parent_id);
  const rows = await todosOsLembretes(env);
  const porHabito = new Map<string, ReminderFull[]>();
  for (const r of rows) {
    const lista = porHabito.get(r.habit_id) ?? [];
    lista.push(r);
    porHabito.set(r.habit_id, lista);
  }

  const linhas = ["⏰ Lembretes", ""];
  const botoes: tg.Botao[][] = [];

  for (const h of habits) {
    const rs = porHabito.get(h.id) ?? [];
    const emoji = h.emoji ?? "•";
    const alias = h.alias ? ` (/${h.alias})` : "";
    const status = h.active ? "" : " · hábito desativado";
    linhas.push(`${emoji} ${h.label}${alias} — ${resumo(rs)}${status}`);
    botoes.push([{ text: `${emoji} ${h.label}`, callback_data: `lm:${h.id}` }]);
  }

  linhas.push("", "Toque num hábito para ver, mudar ou ligar/desligar.");
  await mostrar(env, chatId, linhas.join("\n"), { inline_keyboard: botoes }, cq);
}

async function detalhe(
  env: Env,
  chatId: string,
  habitId: string,
  cq?: Callback
): Promise<void> {
  const h = await info(env, habitId);
  if (!h) {
    await mostrar(env, chatId, "Esse hábito não existe mais.", { inline_keyboard: [] }, cq);
    return;
  }

  const rows = await doHabito(env, habitId);
  const emoji = h.emoji ?? "•";
  const alias = h.alias ? ` (/${h.alias})` : "";
  const linhas = [`⏰ ${emoji} ${h.label}${alias}`];

  linhas.push(`Hábito: ${h.active ? "ativo" : "desativado"}`);
  if (!rows.length) {
    linhas.push("Lembretes: nenhum.");
  } else {
    linhas.push(`Lembretes: ${resumo(rows)}`);
    linhas.push(`Horários: ${listaCompacta(rows.map((r) => r.slot))}`);
    linhas.push(`Cooldown: ${rows[0].cooldown_minutes} min`);
  }
  if (!h.active) {
    linhas.push("", "Hábito desativado: os lembretes não disparam até /habito on.");
  }
  linhas.push(
    "",
    `Mudar: /lembrete ${h.alias ?? h.id} 07:00-21:00/60`,
    `Um horário: /lembrete ${h.alias ?? h.id} 11:30`
  );

  const botoes: tg.Botao[][] = [
    [
      {
        text: h.active ? "⏸ desligar lembretes" : "▶️ ligar lembretes",
        callback_data: `lm:${h.id}:${h.active ? "off" : "on"}`,
      },
    ],
    [{ text: "✏️ mudar horário", callback_data: `lm:${h.id}:hora` }],
    [{ text: "⬅️ voltar", callback_data: "lm:lista" }],
  ];

  await mostrar(env, chatId, linhas.join("\n"), { inline_keyboard: botoes }, cq);
}

function textoConfirmacao(plano: Plano, h: { label: string; emoji: string | null }): string {
  const emoji = h.emoji ?? "•";
  if (plano.acao === "faixa") {
    return [
      "Confirmar?",
      `${emoji} ${h.label}: ${plano.resumo}`,
      "Os horários fora da faixa serão desligados.",
    ].join("\n");
  }
  if (plano.acao === "horario") {
    const de = plano.anterior && plano.anterior !== plano.slot ? ` (era ${plano.anterior})` : "";
    return ["Confirmar?", `${emoji} ${h.label}: ${plano.slot}${de}`].join("\n");
  }
  const n = plano.total;
  return [
    "Confirmar?",
    `${emoji} ${h.label}: ${plano.ativo ? "ligar" : "desligar"} ${n} lembrete${
      n > 1 ? "s" : ""
    }.`,
  ].join("\n");
}

const BOTOES_CONFIRMAR: tg.Teclado = {
  inline_keyboard: [
    [
      { text: "✅ confirmar", callback_data: "lm:ok" },
      { text: "❌ cancelar", callback_data: "lm:no" },
    ],
  ],
};

async function pedirConfirmacao(env: Env, chatId: string, plano: Plano): Promise<void> {
  const h = await info(env, plano.habitId);
  if (!h) throw new ErroLembrete("Esse hábito não existe mais.");
  await db.salvarPendentePasso(env, chatId, {
    habitId: plano.habitId,
    kind: "lembrete_confirmar",
    payload: JSON.stringify(plano),
  });
  await tg.enviar(env, chatId, textoConfirmacao(plano, h), BOTOES_CONFIRMAR);
}

// -----------------------------------------------------------------------------
// Comando /lembrete
// -----------------------------------------------------------------------------

export async function comando(env: Env, chatId: string, texto: string): Promise<void> {
  const m = /^\/lembrete\s+(\S+)(?:\s+(.+))?$/i.exec(texto.trim());
  if (!m) {
    await tg.enviar(env, chatId, USO);
    return;
  }

  const ref = await habitos.resolver(env, m[1]);
  if (!ref) {
    await tg.enviar(env, chatId, `Não achei "${m[1]}". Use /lembretes para ver os hábitos.`);
    return;
  }

  const h = await info(env, ref.id);
  if (!h) {
    await tg.enviar(env, chatId, "Esse hábito não existe mais.");
    return;
  }

  const spec = (m[2] ?? "").trim();
  if (!spec) {
    await detalhe(env, chatId, h.id);
    return;
  }

  try {
    if (/^(off|desligar|parar)$/i.test(spec)) {
      const rows = await doHabito(env, h.id);
      if (!rows.length) throw new ErroLembrete("Esse hábito não tem lembretes.");
      await pedirConfirmacao(env, chatId, {
        acao: "ativo",
        habitId: h.id,
        ativo: false,
        total: rows.length,
      });
      return;
    }

    if (/^(on|ligar)$/i.test(spec)) {
      const rows = await doHabito(env, h.id);
      if (!rows.length) throw new ErroLembrete("Esse hábito não tem lembretes.");
      await pedirConfirmacao(env, chatId, {
        acao: "ativo",
        habitId: h.id,
        ativo: true,
        total: rows.length,
      });
      return;
    }
  } catch (e) {
    if (!(e instanceof ErroLembrete)) throw e;
    await tg.enviar(env, chatId, e.message);
    return;
  }

  // Barra, dois-pontos com "/" ou hífen: a intenção é faixa. Se falhar, mostra
  // o erro da faixa (em vez de cair no "formato: 11:30").
  if (/[-/]/.test(spec)) {
    try {
      const faixa = parseFaixa(spec);
      await pedirConfirmacao(env, chatId, {
        acao: "faixa",
        habitId: h.id,
        slots: faixa.slots,
        resumo: resumoFaixa(faixa),
      });
    } catch (e) {
      if (!(e instanceof ErroLembrete)) throw e;
      await tg.enviar(env, chatId, `${e.message}\n\n${USO}`);
    }
    return;
  }

  try {
    const slot = parseHorario(spec);
    const rows = await doHabito(env, h.id);
    const ativos = rows.filter((r) => r.active);
    if (ativos.length > 1) {
      throw new ErroLembrete(
        `Esse hábito tem ${ativos.length} horários. Use uma faixa: /lembrete ${
          h.alias ?? h.id
        } 07:00-21:00/60`
      );
    }
    await pedirConfirmacao(env, chatId, {
      acao: "horario",
      habitId: h.id,
      slot,
      anterior: ativos[0]?.slot ?? null,
    });
  } catch (e) {
    if (!(e instanceof ErroLembrete)) throw e;
    await tg.enviar(env, chatId, `${e.message}\n\n${USO}`);
  }
}

// -----------------------------------------------------------------------------
// Fluxo de texto (botao "mudar horario")
// -----------------------------------------------------------------------------

export async function continuarHora(
  env: Env,
  chatId: string,
  pend: db.Pendente,
  texto: string
): Promise<void> {
  let payload: { habitId?: string } = {};
  try {
    payload = JSON.parse(pend.payload ?? "{}");
  } catch {
    // payload corrompido cai no erro abaixo
  }
  const habitId = payload.habitId ?? pend.habit_id;
  if (!habitId) {
    await db.limparPendente(env, chatId);
    await tg.enviar(env, chatId, "Essa mudança expirou. Use /lembretes.");
    return;
  }

  const h = await info(env, habitId);
  if (!h) {
    await db.limparPendente(env, chatId);
    await tg.enviar(env, chatId, "Esse hábito não existe mais.");
    return;
  }

  if (/[-/]/.test(texto)) {
    try {
      const faixa = parseFaixa(texto);
      await pedirConfirmacao(env, chatId, {
        acao: "faixa",
        habitId,
        slots: faixa.slots,
        resumo: resumoFaixa(faixa),
      });
    } catch (e) {
      if (!(e instanceof ErroLembrete)) throw e;
      await tg.enviar(
        env,
        chatId,
        `${e.message}\nManda a faixa (07:00-21:00/60) ou um horário (11:30).`
      );
    }
    return;
  }

  try {
    const slot = parseHorario(texto);
    const rows = await doHabito(env, habitId);
    const ativos = rows.filter((r) => r.active);
    if (ativos.length > 1) {
      throw new ErroLembrete(
        `Esse hábito tem ${ativos.length} horários. Manda uma faixa, ex: 07:00-21:00/60.`
      );
    }
    await pedirConfirmacao(env, chatId, {
      acao: "horario",
      habitId,
      slot,
      anterior: ativos[0]?.slot ?? null,
    });
  } catch (e) {
    if (!(e instanceof ErroLembrete)) throw e;
    await tg.enviar(
      env,
      chatId,
      `${e.message}\nManda a faixa (07:00-21:00/60) ou um horário (11:30).`
    );
  }
}

/** Texto "sim/confirmar" ou "nao/cancelar" quando ha confirmacao aberta. */
export async function continuarConfirmacao(
  env: Env,
  chatId: string,
  texto: string
): Promise<boolean> {
  const t = texto
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (/^(sim|confirmar|confirmo|ok|1)$/.test(t)) {
    await confirmar(env, chatId);
    return true;
  }
  if (/^(nao|cancelar|2)$/.test(t)) {
    await db.limparPendente(env, chatId);
    await tg.enviar(env, chatId, "Cancelado.", { inline_keyboard: [] });
    return true;
  }
  return false;
}

// -----------------------------------------------------------------------------
// Aplicacao
// -----------------------------------------------------------------------------

async function aplicarFaixa(
  env: Env,
  habitId: string,
  slots: string[]
): Promise<{ desligados: number; label: string }> {
  const [hRes, rowsRes] = await env.DB.batch([
    env.DB.prepare("select id, label, emoji, alias, unit from habit where id = ?").bind(habitId),
    env.DB.prepare("select * from reminder where habit_id = ? order by slot").bind(habitId),
  ]);
  const h = (hRes.results?.[0] as { id: string; label: string; emoji: string | null; alias: string | null; unit: string } | undefined) ?? null;
  if (!h) throw new ErroLembrete("Esse h?bito n?o existe mais.");
  const rows = (rowsRes.results ?? []) as ReminderFull[];
  const porSlot = new Map(rows.map((r) => [r.slot, r]));
  const desejados = new Set(slots);

  const base = rows[0];
  const cooldown = base?.cooldown_minutes ?? 45;
  const maxSkips = base?.max_skips ?? 2;
  const kind = base?.kind ?? "simple";
  const follow = base?.follow_up_minutes ?? null;
  const prompt = base?.prompt ?? `Lembrete de ${h.label}`;
  const additive = habitId === "water" ? 1 : (base?.additive ?? 0);

  const stmts: D1PreparedStatement[] = [];

  for (const slot of slots) {
    const ex = porSlot.get(slot);
    if (ex) {
      if (!ex.active) stmts.push(env.DB.prepare("update reminder set active = 1 where id = ?").bind(ex.id));
    } else {
      stmts.push(
        env.DB.prepare(
          `insert into reminder
             (id, habit_id, prompt, slot, weekdays, kind, follow_up_minutes,
              cooldown_minutes, max_skips, active, additive)
           values (?, ?, ?, ?, '1234567', ?, ?, ?, ?, 1, ?)`
        ).bind(novoId("rem"), habitId, prompt, slot, kind, follow, cooldown, maxSkips, additive)
      );
    }
  }

  let desligados = 0;
  for (const r of rows) {
    if (!desejados.has(r.slot) && r.active) {
      stmts.push(env.DB.prepare("update reminder set active = 0 where id = ?").bind(r.id));
      desligados++;
    }
  }

  if (stmts.length) await env.DB.batch(stmts);
  return { desligados, label: h.label };
}

async function aplicarHorario(
  env: Env,
  habitId: string,
  slot: string
): Promise<{ de: string | null }> {
  const h = await info(env, habitId);
  const rows = await doHabito(env, habitId);
  const ativos = rows.filter((r) => r.active);

  if (ativos.length > 1) {
    throw new ErroLembrete(
      `Esse hábito tem ${ativos.length} horários. Use uma faixa: /lembrete ${
        h?.alias ?? habitId
      } 07:00-21:00/60`
    );
  }

  const atual = ativos[0] ?? null;
  if (atual && atual.slot === slot) return { de: atual.slot };

  const alvo = rows.find((r) => r.slot === slot) ?? null;

  if (atual && alvo && alvo.id !== atual.id) {
    await env.DB.batch([
      env.DB.prepare("update reminder set active = 1 where id = ?").bind(alvo.id),
      env.DB.prepare("update reminder set active = 0 where id = ?").bind(atual.id),
    ]);
    return { de: atual.slot };
  }

  if (atual) {
    await env.DB.prepare("update reminder set slot = ?, active = 1 where id = ?")
      .bind(slot, atual.id)
      .run();
    return { de: atual.slot };
  }

  if (alvo) {
    await env.DB.prepare("update reminder set active = 1 where id = ?").bind(alvo.id).run();
    return { de: null };
  }

  const base = rows[0];
  const cooldown = base?.cooldown_minutes ?? 45;
  const maxSkips = base?.max_skips ?? 2;
  const kind = base?.kind ?? "simple";
  const follow = base?.follow_up_minutes ?? null;
  const prompt = base?.prompt ?? `Lembrete de ${h?.label ?? habitId}`;
  const additive = habitId === "water" ? 1 : (base?.additive ?? 0);

  await env.DB.prepare(
    `insert into reminder
       (id, habit_id, prompt, slot, weekdays, kind, follow_up_minutes,
        cooldown_minutes, max_skips, active, additive)
     values (?, ?, ?, ?, '1234567', ?, ?, ?, ?, 1, ?)`
  )
    .bind(novoId("rem"), habitId, prompt, slot, kind, follow, cooldown, maxSkips, additive)
    .run();

  return { de: null };
}

async function definirAtivos(env: Env, habitId: string, ativo: boolean): Promise<number> {
  const rows = await doHabito(env, habitId);
  if (!rows.length) throw new ErroLembrete("Esse hábito não tem lembretes.");
  await env.DB.prepare("update reminder set active = ? where habit_id = ?")
    .bind(ativo ? 1 : 0, habitId)
    .run();
  return rows.length;
}

async function aplicarPlano(env: Env, plano: Plano): Promise<string> {
  const h = await info(env, plano.habitId);
  if (!h) throw new ErroLembrete("Esse hábito não existe mais.");
  const emoji = h.emoji ?? "•";

  if (plano.acao === "faixa") {
    const r = await aplicarFaixa(env, plano.habitId, plano.slots);
    return `✅ ${emoji} ${h.label}: ${plano.resumo}. ${
      r.desligados
    } horário(s) fora da faixa desligado(s).`;
  }

  if (plano.acao === "horario") {
    const r = await aplicarHorario(env, plano.habitId, plano.slot);
    return `✅ ${emoji} ${h.label}: lembrete ${
      r.de && r.de !== plano.slot ? `movido de ${r.de} para` : "definido em"
    } ${plano.slot}.`;
  }

  const n = await definirAtivos(env, plano.habitId, plano.ativo);
  return `✅ ${emoji} ${h.label}: ${n} lembrete(s) ${
    plano.ativo ? "ligado(s)" : "desligado(s)"
  }.`;
}

// -----------------------------------------------------------------------------
// API do PWA: mesmas regras, sem a confirmacao por botoes
// -----------------------------------------------------------------------------

export interface LembreteListado extends ReminderFull {
  label: string;
  alias: string | null;
  emoji: string | null;
  habit_active: number;
}

export async function listar(env: Env): Promise<LembreteListado[]> {
  const r = await env.DB.prepare(
    `select ${COLUNAS.split(",")
      .map((c) => `r.${c.trim()}`)
      .join(", ")},
            h.label, h.alias, h.emoji, h.active as habit_active
       from reminder r
       join habit h on h.id = r.habit_id
      order by h.sort_order, r.slot`
  ).all<LembreteListado>();
  return r.results;
}

async function exigirHabito(env: Env, habitId: string) {
  const h = await info(env, habitId);
  if (!h) throw new ErroLembrete("Esse hábito não existe mais.");
  return h;
}

export async function definirFaixa(
  env: Env,
  habitId: string,
  spec: string
): Promise<{ mensagem: string; desligados: number }> {
  const h = await exigirHabito(env, habitId);
  const faixa = parseFaixa(spec);
  const r = await aplicarFaixa(env, habitId, faixa.slots);
  return {
    mensagem: `${h.label}: ${resumoFaixa(faixa)}. ${r.desligados} horário(s) fora da faixa desligado(s).`,
    desligados: r.desligados,
  };
}

export async function definirSlots(
  env: Env,
  habitId: string,
  slots: string[]
): Promise<{ mensagem: string; total: number }> {
  const limpos = [...new Set(slots)].filter((s) => /^\d{2}:\d{2}$/.test(s)).sort();
  const r = await aplicarFaixa(env, habitId, limpos);
  return {
    mensagem: `${r.label}: ${limpos.length} hor?rio(s) selecionado(s).`,
    total: limpos.length,
  };
}

export async function definirHorario(
  env: Env,
  habitId: string,
  spec: string
): Promise<{ mensagem: string; de: string | null }> {
  const h = await exigirHabito(env, habitId);
  const slot = parseHorario(spec);
  const r = await aplicarHorario(env, habitId, slot);
  return {
    mensagem:
      r.de && r.de !== slot
        ? `${h.label}: lembrete movido de ${r.de} para ${slot}.`
        : `${h.label}: lembrete definido em ${slot}.`,
    de: r.de,
  };
}

export async function definirLigado(
  env: Env,
  habitId: string,
  ativo: boolean
): Promise<{ mensagem: string; total: number }> {
  const h = await exigirHabito(env, habitId);
  const n = await definirAtivos(env, habitId, ativo);
  return {
    mensagem: `${h.label}: ${n} lembrete(s) ${ativo ? "ligado(s)" : "desligado(s)"}.`,
    total: n,
  };
}

async function consumirPlano(env: Env, chatId: string): Promise<Plano | null> {
  const p = await db.consumirPendente(env, chatId, "lembrete_confirmar");
  if (!p) return null;
  try {
    return JSON.parse(p.payload ?? "{}") as Plano;
  } catch {
    return null;
  }
}

async function confirmar(env: Env, chatId: string): Promise<void> {
  const plano = await consumirPlano(env, chatId);
  if (!plano) {
    await tg.enviar(env, chatId, "Essa confirmação expirou. Use /lembretes.", {
      inline_keyboard: [],
    });
    return;
  }

  try {
    const texto = await aplicarPlano(env, plano);
    await tg.enviar(env, chatId, texto, { inline_keyboard: [] });
  } catch (e) {
    if (!(e instanceof ErroLembrete)) throw e;
    await tg.enviar(env, chatId, e.message, { inline_keyboard: [] });
  }
}

// -----------------------------------------------------------------------------
// Callbacks
// -----------------------------------------------------------------------------

export async function tratarCallback(env: Env, cq: Callback): Promise<boolean> {
  const data = cq.data ?? "";
  if (!data.startsWith("lm:")) return false;

  await tg.responderCallback(env, cq.id);
  if (!cq.message) return true;

  const chatId = String(cq.message.chat.id);

  if (data === "lm:lista") {
    await abrir(env, chatId, cq);
    return true;
  }

  if (data === "lm:ok") {
    const plano = await consumirPlano(env, chatId);
    if (!plano) {
      await mostrar(env, chatId, "Essa confirmação expirou. Use /lembretes.", {
        inline_keyboard: [],
      }, cq);
      return true;
    }
    try {
      const texto = await aplicarPlano(env, plano);
      await mostrar(env, chatId, texto, { inline_keyboard: [] }, cq);
    } catch (e) {
      if (!(e instanceof ErroLembrete)) throw e;
      await mostrar(env, chatId, e.message, { inline_keyboard: [] }, cq);
    }
    return true;
  }

  if (data === "lm:no") {
    await db.limparPendente(env, chatId);
    await mostrar(env, chatId, "Cancelado.", { inline_keyboard: [] }, cq);
    return true;
  }

  const m = /^lm:([A-Za-z0-9_]+)(?::(hora|off|on))?$/.exec(data);
  if (!m) return true;

  const habitId = m[1];
  const acao = m[2];

  if (acao === "hora") {
    const h = await info(env, habitId);
    if (!h) {
      await mostrar(env, chatId, "Esse hábito não existe mais.", { inline_keyboard: [] }, cq);
      return true;
    }
    await db.salvarPendentePasso(env, chatId, {
      habitId,
      kind: "lembrete_hora",
      payload: JSON.stringify({ habitId }),
    });
    await mostrar(
      env,
      chatId,
      [
        `Mudar horário de ${h.emoji ?? "•"} ${h.label}:`,
        `Manda a faixa (ex: 07:00-21:00/60)`,
        `ou um horário único (ex: 11:30).`,
      ].join("\n"),
      { inline_keyboard: [] },
      cq
    );
    return true;
  }

  if (acao === "off" || acao === "on") {
    const h = await info(env, habitId);
    const rows = h ? await doHabito(env, habitId) : [];
    if (!h || !rows.length) {
      await mostrar(env, chatId, "Esse hábito não tem lembretes.", {
        inline_keyboard: [],
      }, cq);
      return true;
    }
    const plano: Plano = {
      acao: "ativo",
      habitId,
      ativo: acao === "on",
      total: rows.length,
    };
    await db.salvarPendentePasso(env, chatId, {
      habitId,
      kind: "lembrete_confirmar",
      payload: JSON.stringify(plano),
    });
    await mostrar(env, chatId, textoConfirmacao(plano, h), BOTOES_CONFIRMAR, cq);
    return true;
  }

  await detalhe(env, chatId, habitId, cq);
  return true;
}
