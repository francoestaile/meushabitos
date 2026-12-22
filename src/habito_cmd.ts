/**
 * /habito: lista, assistente de criacao, ligar/desligar e meta.
 *
 * Criar habito NAO cria lembrete: horario e decisao separada, feita em
 * /lembrete. O assistente guarda o progresso em `pending_input`
 * (kind = habito_novo), entao sobrevive a reentrega do Telegram e nao depende
 * de estado em RAM.
 */

import type { Env } from "./env";
import * as db from "./dados";
import * as tg from "./telegram";
import * as habitos from "./habitos";

export class ErroHabitoCmd extends Error {}

const KIND_NOVO = "habito_novo";
const KIND_META = "habito_meta";
const ALIAS_OK = /^[a-z][a-z0-9_]{1,19}$/;

const USO = [
  "Hábitos:",
  "/habito — lista com botões",
  "/habito novo — cria um hábito (sem lembrete)",
  "/habito off agua — desativa (desliga os lembretes)",
  "/habito on agua — reativa",
  "/habito meta correr 3 sessoes — meta semanal por sessões",
  "/habito meta agua 2500 — meta diária",
  "/habito meta leitura limpar — remove a meta",
].join("\n");

interface Callback {
  id: string;
  data?: string;
  message?: { message_id: number; chat: { id: number } };
}

interface Dados {
  nome?: string;
  unidade?: string;
  log_mode?: "value" | "set" | "check";
  rep_presets?: number[];
  meta?: habitos.Meta | null;
}

// -----------------------------------------------------------------------------
// Texto
// -----------------------------------------------------------------------------

function semAcento(t: string): string {
  return t
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

const sugerirAlias = habitos.sugerirAlias;

function parseMeta(texto: string): habitos.Meta | null {
  const t = semAcento(texto);
  if (/^(limpar|remover|apagar|off|sem|nenhuma|pular|nao|0)$/.test(t)) return null;

  const m = /^(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(t);
  if (!m) {
    throw new ErroHabitoCmd("Meta inválida. Use um número, ex: 30, 3 sessoes, 20 semana.");
  }

  const valor = Number(m[1].replace(",", "."));
  const resto = m[2].trim();

  let periodo: "day" | "week" = "day";
  let modo: "sum" | "sessions" | "days" = "sum";

  if (/^(dia|dias)$/.test(resto) || /dia.*semana|semana.*dia/.test(resto)) {
    periodo = "week";
    modo = "days";
  } else if (/^(sessao|sessoes)$/.test(resto) || /sess.*semana|semana.*sess/.test(resto)) {
    periodo = "week";
    modo = "sessions";
  } else if (/^(semana|semanal|sem)$/.test(resto)) {
    periodo = "week";
  } else if (resto && !/^(dia|diaria|diario|d)$/.test(resto)) {
    throw new ErroHabitoCmd("Per?odo inv?lido. Use dia, semana, dias ou sessoes.");
  }

  if (!Number.isFinite(valor) || valor <= 0) {
    throw new ErroHabitoCmd("A meta precisa ser um número maior que zero.");
  }

  return { valor, periodo, modo };
}

function fmtNumero(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function fmtMeta(meta: habitos.Meta | null, unit: string): string {
  if (!meta) return "sem meta";
  const v = fmtNumero(meta.valor);
  if (meta.modo === "sessions") return `${v} sessões/semana`;
  return meta.periodo === "week" ? `${v} ${unit}/semana` : `${v} ${unit}/dia`;
}

function resumoLinha(h: {
  emoji: string | null;
  label: string;
  alias: string | null;
  active: boolean;
  unit: string;
  meta: habitos.Meta | null;
}): string {
  const alias = h.alias ? ` (${h.alias})` : "";
  const status = h.active ? "" : " · desativado";
  return `${h.emoji ?? "•"} ${h.label}${alias} — ${fmtMeta(h.meta, h.unit)}${status}`;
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

async function abrir(env: Env, chatId: string, cq?: Callback): Promise<void> {
  const todos = await habitos.todos(env);
  const pais = todos.filter((h) => !h.parent_id);

  const linhas = ["🧭 Hábitos", ""];
  const botoes: tg.Botao[][] = [];

  for (const h of pais) {
    linhas.push(resumoLinha(h));
    botoes.push([
      {
        text: `${h.emoji ?? "•"} ${h.label}${h.active ? "" : " (off)"}`,
        callback_data: `hm:${h.id}`,
      },
    ]);
  }

  linhas.push(
    "",
    "Toque para ligar/desligar ou mudar a meta.",
    "Criar: /habito novo (não cria lembrete)."
  );

  botoes.push([{ text: "➕ novo hábito", callback_data: "hm:novo" }]);
  botoes.push([{ text: "🔄 atualizar", callback_data: "hm:lista" }]);

  await mostrar(env, chatId, linhas.join("\n"), { inline_keyboard: botoes }, cq);
}

async function detalhe(
  env: Env,
  chatId: string,
  habitId: string,
  cq?: Callback
): Promise<void> {
  const todos = await habitos.todos(env);
  const h = todos.find((x) => x.id === habitId);
  if (!h) {
    await mostrar(env, chatId, "Esse hábito não existe mais.", { inline_keyboard: [] }, cq);
    return;
  }

  const lembretes = await env.DB.prepare(
    "select count(*) as n from reminder where habit_id = ? and active = 1"
  )
    .bind(habitId)
    .first<{ n: number }>();

  const linhas = [
    `${h.emoji ?? "•"} ${h.label}${h.alias ? ` (${h.alias})` : ""}`,
    `Unidade: ${h.unit}`,
    `Meta: ${fmtMeta(h.meta, h.unit)}`,
    `Status: ${h.active ? "ativo" : "desativado"}`,
    `Lembretes ativos: ${Number(lembretes?.n ?? 0)} (veja /lembretes)`,
  ];

  if (!h.active) {
    linhas.push("", "Desativado: os lembretes não disparam até /habito on.");
  }

  const botoes: tg.Botao[][] = [
    [
      {
        text: h.active ? "⏸ desativar" : "▶️ ativar",
        callback_data: `hm:${habitId}:${h.active ? "off" : "on"}`,
      },
    ],
    [{ text: "🎯 mudar meta", callback_data: `hm:${habitId}:meta` }],
    [{ text: "⬅️ voltar", callback_data: "hm:lista" }],
  ];

  await mostrar(env, chatId, linhas.join("\n"), { inline_keyboard: botoes }, cq);
}

// -----------------------------------------------------------------------------
// Assistente de criacao
// -----------------------------------------------------------------------------

const BOTOES_CANCELAR: tg.Teclado = {
  inline_keyboard: [[{ text: "❌ cancelar", callback_data: "hm:cancelar" }]],
};

async function salvarPasso(
  env: Env,
  chatId: string,
  dados: Dados,
  passo: string
): Promise<void> {
  await db.salvarPendentePasso(env, chatId, {
    kind: KIND_NOVO,
    step: passo,
    payload: JSON.stringify(dados),
  });
}

async function pedirNome(env: Env, chatId: string, cq?: Callback): Promise<void> {
  await db.salvarPendentePasso(env, chatId, {
    kind: KIND_NOVO,
    step: "nome",
    payload: "{}",
  });
  await mostrar(
    env,
    chatId,
    ["➕ Novo hábito (1/4)", "Como se chama? Ex: Alongamento"].join("\n"),
    BOTOES_CANCELAR,
    cq
  );
}

export async function iniciar(env: Env, chatId: string, cq?: Callback): Promise<void> {
  await pedirNome(env, chatId, cq);
}

async function pedirUnidade(env: Env, chatId: string, dados: Dados): Promise<void> {
  await salvarPasso(env, chatId, dados, "unidade");
  await tg.enviar(
    env,
    chatId,
    [
      "➕ Novo hábito (2/4)",
      `Nome: ${dados.nome}`,
      "Qual a unidade? Ex: min, km, páginas, vezes, repetições, séries",
    ].join("\n"),
    BOTOES_CANCELAR
  );
}

async function pedirModo(env: Env, chatId: string, dados: Dados): Promise<void> {
  await salvarPasso(env, chatId, dados, "modo");
  await tg.enviar(
    env,
    chatId,
    [
      "?? Novo h?bito (3/6)",
      `Unidade: ${dados.unidade}`,
      "Modo de registro:",
      "1) valor normal",
      "2) por s?rie (cada toque = 1 s?rie)",
      "3) pergunta (sim ou n?o) ? 1 registro por dia",
      "Responda 1, 2 ou 3.",
    ].join("\n"),
    BOTOES_CANCELAR
  );
}

async function pedirPresets(env: Env, chatId: string, dados: Dados): Promise<void> {
  await salvarPasso(env, chatId, dados, "presets");
  await tg.enviar(
    env,
    chatId,
    [
      "🆕 Novo hábito (4/6)",
      "Botões de repetição (separados por vírgula).",
      "Ex: 10,12,15,20  — ou mande \"pular\" para usar 10,12,15,20.",
    ].join("\n"),
    BOTOES_CANCELAR
  );
}

async function pedirMeta(env: Env, chatId: string, dados: Dados): Promise<void> {
  await salvarPasso(env, chatId, dados, "meta");
  await tg.enviar(
    env,
    chatId,
    [
      `🆕 Novo hábito (${dados.log_mode === "set" ? "5/6" : "4/5"})`,
      `Unidade: ${dados.unidade}`,
      dados.log_mode === "set"
        ? "Meta semanal? Ex: 3 dias, 3. Mande \"pular\" para sem meta."
        : "Meta? Ex: 30, 3 sessoes, 20 semana, 3 dias. Mande \"pular\" para sem meta.",
    ].join("\n"),
    BOTOES_CANCELAR
  );
}

async function pedirAlias(env: Env, chatId: string, dados: Dados): Promise<void> {
  await salvarPasso(env, chatId, dados, "alias");
  const sugestao = sugerirAlias(dados.nome ?? "");
  await tg.enviar(
    env,
    chatId,
    [
      "➕ Novo hábito (4/4)",
      "Apelido curto para os comandos (a-z, 0-9, _).",
      `Sugestão: ${sugestao} — mande "pular" para usar essa.`,
    ].join("\n"),
    BOTOES_CANCELAR
  );
}

export async function continuar(
  env: Env,
  chatId: string,
  pend: db.Pendente,
  texto: string
): Promise<void> {
  const t = texto.trim();

  if (/^(cancelar|sair|parar)$/i.test(t)) {
    await db.limparPendente(env, chatId);
    await tg.enviar(env, chatId, "Criação cancelada.", { inline_keyboard: [] });
    return;
  }

  let dados: Dados = {};
  try {
    dados = JSON.parse(pend.payload ?? "{}") as Dados;
  } catch {
    // payload corrompido: recomeca
  }

  try {
    if (pend.step === "nome") {
      if (t.length < 2 || t.length > 40) {
        throw new ErroHabitoCmd("O nome precisa ter de 2 a 40 caracteres.");
      }
      dados.nome = t;
      await pedirUnidade(env, chatId, dados);
      return;
    }

    if (pend.step === "unidade") {
      if (t.length < 1 || t.length > 12) {
        throw new ErroHabitoCmd("A unidade precisa ter de 1 a 12 caracteres.");
      }
      dados.unidade = t;
      await pedirModo(env, chatId, dados);
      return;
    }

    if (pend.step === "modo") {
      const v = semAcento(t);
      if (/^(3|check|pergunta|simnao|sim nao|sim\/nao|s\/n)$/.test(v)) {
        dados.log_mode = "check";
        dados.rep_presets = [];
        dados.unidade = dados.unidade || "vez";
        await pedirMeta(env, chatId, dados);
      } else if (/^(2|serie|series|por serie|s)$/.test(v)) {
        dados.log_mode = "set";
        dados.rep_presets = [10, 12, 15, 20];
        await pedirPresets(env, chatId, dados);
      } else if (/^(1|valor|normal|v)$/.test(v)) {
        dados.log_mode = "value";
        dados.rep_presets = [];
        await pedirMeta(env, chatId, dados);
      } else {
        throw new ErroHabitoCmd("Responda 1 (valor), 2 (s?rie) ou 3 (pergunta sim/n?o).");
      }
      return;
    }

    if (pend.step === "presets") {
      if (/^(pular|auto|padrao|padrão)$/i.test(t)) {
        dados.rep_presets = [10, 12, 15, 20];
      } else {
        const nums = habitos.normalizarRepPresets(t);
        if (!nums.length) throw new ErroHabitoCmd("Informe números separados por vírgula. Ex: 10,12,15,20");
        dados.rep_presets = nums;
      }
      await pedirMeta(env, chatId, dados);
      return;
    }

    if (pend.step === "meta") {
      let meta = parseMeta(t);
      if (meta && dados.log_mode === "check") {
        if (meta.modo === "sum") meta = { ...meta, modo: "days", periodo: "week" };
      }
      dados.meta = meta;
      await pedirAlias(env, chatId, dados);
      return;
    }

    if (pend.step === "alias") {
      const alias = /^(pular|auto|sugestao|sugestão)$/i.test(t)
        ? sugerirAlias(dados.nome ?? "")
        : semAcento(t);

      if (!ALIAS_OK.test(alias)) {
        throw new ErroHabitoCmd(
          "O alias precisa começar com letra e usar só a-z, 0-9 e _ (2 a 20)."
        );
      }
      if (!dados.nome || !dados.unidade) {
        throw new ErroHabitoCmd("A criação expirou. Use /habito novo.");
      }

      const meta = dados.meta ?? null;
      const item = await habitos.criar(env, {
        label: dados.nome,
        unit: dados.unidade,
        alias,
        defaultValue: dados.log_mode === "set" ? (dados.rep_presets?.[dados.rep_presets.length - 1] ?? 20) : null,
        targetValue: meta?.valor ?? null,
        targetPeriod: meta?.periodo ?? null,
        targetMode: meta?.modo ?? null,
        logMode: dados.log_mode ?? "value",
        repPresets: dados.rep_presets ?? [],
      });

      await db.limparPendente(env, chatId);
      await tg.enviar(
        env,
        chatId,
        [
          `✅ Hábito criado: ${item.emoji ?? "•"} ${item.label} (${item.alias}).`,
          `Unidade: ${item.unit} · Meta: ${fmtMeta(item.meta, item.unit)}.`,
          "Nenhum lembrete foi criado.",
          `Para receber lembretes: /lembrete ${item.alias} 09:00`,
        ].join("\n"),
        { inline_keyboard: [] }
      );
      return;
    }

    await db.limparPendente(env, chatId);
    await tg.enviar(env, chatId, "A criação expirou. Use /habito novo.");
  } catch (e) {
    if (!(e instanceof habitos.ErroHabito) && !(e instanceof ErroHabitoCmd)) throw e;
    await tg.enviar(env, chatId, `${e.message}\n\nTenta de novo.`, BOTOES_CANCELAR);
  }
}

// -----------------------------------------------------------------------------
// Meta pedida por botao
// -----------------------------------------------------------------------------

export async function continuarMeta(
  env: Env,
  chatId: string,
  pend: db.Pendente,
  texto: string
): Promise<void> {
  let habitId: string | null = pend.habit_id;
  try {
    const p = JSON.parse(pend.payload ?? "{}") as { habitId?: string };
    habitId = p.habitId ?? habitId;
  } catch {
    // usa pend.habit_id
  }

  if (!habitId) {
    await db.limparPendente(env, chatId);
    await tg.enviar(env, chatId, "Essa mudança expirou. Use /habito.");
    return;
  }

  const todos = await habitos.todos(env);
  const h = todos.find((x) => x.id === habitId);
  if (!h) {
    await db.limparPendente(env, chatId);
    await tg.enviar(env, chatId, "Esse hábito não existe mais.");
    return;
  }

  try {
    const meta = parseMeta(texto);
    await habitos.definirMeta(env, habitId, meta);
    await db.limparPendente(env, chatId);
    await tg.enviar(
      env,
      chatId,
      `✅ ${h.emoji ?? "•"} ${h.label}: meta ${fmtMeta(meta, h.unit)}.`,
      { inline_keyboard: [] }
    );
  } catch (e) {
    if (!(e instanceof habitos.ErroHabito) && !(e instanceof ErroHabitoCmd)) throw e;
    await tg.enviar(
      env,
      chatId,
      `${e.message}\nManda a meta (ex: 30, 3 sessoes) ou "limpar".`
    );
  }
}

// -----------------------------------------------------------------------------
// Comando
// -----------------------------------------------------------------------------

export async function comando(env: Env, chatId: string, texto: string): Promise<void> {
  const m = /^\/habito(?:\s+(\S+))?(?:\s+(.+))?$/i.exec(texto.trim());
  const sub = (m?.[1] ?? "").toLowerCase();
  const resto = (m?.[2] ?? "").trim();

  // Qualquer /habito cancela um assistente em andamento.
  const pend = await db.pendente(env, chatId);
  if (pend && (pend.kind === KIND_NOVO || pend.kind === KIND_META)) {
    await db.limparPendente(env, chatId);
  }

  if (!sub || sub === "lista" || sub === "listar") {
    await abrir(env, chatId);
    return;
  }

  if (sub === "novo" || sub === "nova" || sub === "criar") {
    await iniciar(env, chatId);
    return;
  }

  if (sub === "cancelar") {
    await tg.enviar(env, chatId, "Nada em andamento.", { inline_keyboard: [] });
    return;
  }

  if (/^(off|desligar|parar|on|ligar|ativar)$/.test(sub)) {
    if (!resto) {
      await tg.enviar(env, chatId, `Qual hábito? Ex: /habito ${sub} agua`);
      return;
    }
    const h = await habitos.resolver(env, resto.split(/\s+/)[0]);
    if (!h) {
      await tg.enviar(env, chatId, `Não achei "${resto}". Use /habito para ver a lista.`);
      return;
    }
    const ativo = /^(on|ligar|ativar)$/.test(sub);
    await habitos.definirAtivo(env, h.id, ativo);
    await tg.enviar(
      env,
      chatId,
      ativo
        ? `▶️ ${h.label} reativado. Os lembretes continuam como estavam; ligue em /lembretes.`
        : `⏸ ${h.label} desativado. Os lembretes dele foram desligados.`,
      { inline_keyboard: [] }
    );
    return;
  }

  if (sub === "meta") {
    const partes = resto.split(/\s+/).filter(Boolean);
    const ref = partes.shift();
    if (!ref || !partes.length) {
      await tg.enviar(env, chatId, "Uso: /habito meta correr 3 sessoes");
      return;
    }
    const h = await habitos.resolver(env, ref);
    if (!h) {
      await tg.enviar(env, chatId, `Não achei "${ref}". Use /habito para ver a lista.`);
      return;
    }
    try {
      const meta = parseMeta(partes.join(" "));
      await habitos.definirMeta(env, h.id, meta);
      const todos = await habitos.todos(env);
      const unit = todos.find((x) => x.id === h.id)?.unit ?? "";
      await tg.enviar(
        env,
        chatId,
        `✅ ${h.label}: meta ${fmtMeta(meta, unit)}.`,
        { inline_keyboard: [] }
      );
    } catch (e) {
      if (!(e instanceof habitos.ErroHabito) && !(e instanceof ErroHabitoCmd)) throw e;
      await tg.enviar(env, chatId, e.message);
    }
    return;
  }

  await tg.enviar(env, chatId, USO);
}

// -----------------------------------------------------------------------------
// Callbacks
// -----------------------------------------------------------------------------

export async function tratarCallback(env: Env, cq: Callback): Promise<boolean> {
  const data = cq.data ?? "";
  if (!data.startsWith("hm:")) return false;

  await tg.responderCallback(env, cq.id);
  if (!cq.message) return true;

  const chatId = String(cq.message.chat.id);

  if (data === "hm:lista") {
    await abrir(env, chatId, cq);
    return true;
  }

  if (data === "hm:novo") {
    await pedirNome(env, chatId, cq);
    return true;
  }

  if (data === "hm:cancelar") {
    await db.limparPendente(env, chatId);
    await mostrar(env, chatId, "Criação cancelada.", { inline_keyboard: [] }, cq);
    return true;
  }

  const m = /^hm:([A-Za-z0-9_]+)(?::(off|on|meta))?$/.exec(data);
  if (!m) return true;

  const habitId = m[1];
  const acao = m[2];

  if (acao === "off" || acao === "on") {
    const ativo = acao === "on";
    await habitos.definirAtivo(env, habitId, ativo);
    await detalhe(env, chatId, habitId, cq);
    return true;
  }

  if (acao === "meta") {
    const todos = await habitos.todos(env);
    const h = todos.find((x) => x.id === habitId);
    if (!h) {
      await mostrar(env, chatId, "Esse hábito não existe mais.", { inline_keyboard: [] }, cq);
      return true;
    }
    await db.salvarPendentePasso(env, chatId, {
      habitId,
      kind: KIND_META,
      payload: JSON.stringify({ habitId }),
    });
    await mostrar(
      env,
      chatId,
      [
        `🎯 Meta de ${h.emoji ?? "•"} ${h.label}`,
        `Atual: ${fmtMeta(h.meta, h.unit)}.`,
        "Manda a nova meta (ex: 30, 3 sessoes, 20 semana) ou \"limpar\".",
      ].join("\n"),
      { inline_keyboard: [] },
      cq
    );
    return true;
  }

  await detalhe(env, chatId, habitId, cq);
  return true;
}
