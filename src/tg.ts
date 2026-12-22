/**
 * Webhook do Telegram.
 *
 * Regras que vieram da revisao do app antigo:
 *   1. O segredo do webhook e conferido antes de qualquer outra coisa.
 *   2. O toque duplo e barrado por `answered_at is null` no proprio UPDATE.
 *   3. Reentrega do mesmo update e barrada pela chave `tg:cb:{callback_id}`.
 *   4. O passo 2 ("pedalou?") vive no banco com `due_at`, nunca em memoria.
 *   5. Nada de estado em RAM: o ajuste do pedal usa a tabela `pending_input`.
 */

import type { Env } from "./env";
import { iguaisSeguro } from "./seguranca";
import { agoraSeg, partesLocais, horaLocal } from "./tempo";
import * as db from "./dados";
import * as tg from "./telegram";
import { executar, type ResultadoCron } from "./scheduler";
import { soltarDevidos, tecladoAgua, tecladoAguaMais } from "./fila";
import * as habitos from "./habitos";
import * as registro from "./registro";
import * as lembretes from "./lembretes";
import * as habitoCmd from "./habito_cmd";
import * as resumo from "./resumo";
import * as estatisticas from "./estatisticas";
import * as resposta from "./resposta";

interface Mensagem {
  message_id: number;
  chat: { id: number };
  text?: string;
  reply_to_message?: { message_id: number };
}

interface Callback {
  id: string;
  data?: string;
  message?: Mensagem;
}

interface Update {
  update_id: number;
  message?: Mensagem;
  callback_query?: Callback;
}

const AJUDA = [
  "Comandos:",
  "/registrar - abre os botões de registro",
  "/correr 5 30 - atalhos: /correr, /ler, /meditar, /agua, /pedalar",
  "/hoje - progresso de hoje",
  "/lembretes - horários, ligar/desligar e mudar",
  "/lembrete agua 07:00-21:00/60 - muda uma faixa",
  "/lembrete pedal 11:30 - muda um horário único",
  "/habito - lista, criar, ligar/desligar e meta",
  "/habito novo - cria um hábito (não cria lembrete)",
  "/semana - resumo da semana; /semana 21:30 muda o horário",
  "/stats - últimos 7 dias; /stats 30 muda o período",
  "/teste agua - envia um lembrete de água agora",
  "/teste pedal - envia a pergunta do pedal agora",
  "/teste cron - roda o agendador agora (opcional: 14:00)",
  "/teste adiado - antecipa um +30 para testar agora",
  "/desfazer - apaga o último registro",
  "",
  "Nos atalhos, use 5km, 30min ou os dois: 5 30 (km e min).",
  "Um número solto pergunta se é km ou min. Sem resposta = sem registro.",
].join("\n");

// -----------------------------------------------------------------------------
// Entrada
// -----------------------------------------------------------------------------

export async function webhook(req: Request, env: Env): Promise<Response> {
  if (!env.TELEGRAM_WEBHOOK_SECRET) {
    return new Response("webhook sem segredo configurado", { status: 500 });
  }
  const recebido = req.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!(await iguaisSeguro(recebido, env.TELEGRAM_WEBHOOK_SECRET))) {
    return new Response("nao autorizado", { status: 401 });
  }

  let update: Update;
  try {
    update = (await req.json()) as Update;
  } catch {
    return new Response("json invalido", { status: 400 });
  }

  try {
    await processar(env, update);
  } catch (e) {
    // Erro de Telegram nao melhora com reentrega (token errado, chat bloqueado).
    // Erro de banco melhora: devolve 500 e o Telegram tenta de novo.
    if (e instanceof tg.ErroTelegram) {
      console.error("telegram:", e.message);
      return new Response("ok");
    }
    console.error("update", update.update_id, e);
    return new Response("erro interno", { status: 500 });
  }
  return new Response("ok");
}

async function processar(env: Env, update: Update): Promise<void> {
  if (update.callback_query) {
    console.log(
      "tg callback",
      update.update_id,
      update.callback_query.data ?? "(sem data)",
      "chat",
      update.callback_query.message?.chat.id ?? "?"
    );
    await tratarCallback(env, update.callback_query);
  } else if (update.message) {
    console.log(
      "tg mensagem",
      update.update_id,
      JSON.stringify(update.message.text ?? ""),
      "chat",
      update.message.chat.id
    );
    await tratarMensagem(env, update.message);
  }

  // Rede de seguranca da fase 1: enquanto o cron nao existe, qualquer interacao
  // empurra os check-ins vencidos. Na fase 2 o mesmo codigo roda no scheduled.
  try {
    await soltarDevidos(env);
  } catch (e) {
    if (!(e instanceof tg.ErroTelegram)) throw e;
    console.error("fila:", e.message);
  }
}

// -----------------------------------------------------------------------------
// Mensagens (comandos)
// -----------------------------------------------------------------------------

async function tratarMensagem(env: Env, m: Mensagem): Promise<void> {
  const chatId = String(m.chat.id);
  const texto = (m.text ?? "").trim();
  if (!texto) return;

  const cfg = await db.carregarConfig(env);
  if (!cfg) throw new Error("linha de settings ausente");

  if (!cfg.tg_chat_id) {
    if (/^\/start\b/.test(texto)) {
      await db.vincularChat(env, chatId);
      try {
        await tg.definirComandos(env);
      } catch (e) {
        if (!(e instanceof tg.ErroTelegram)) throw e;
      }
      await tg.enviar(env, chatId, `Chat vinculado.\n\n${AJUDA}`);
    } else {
      await tg.enviar(env, chatId, "Manda /start para vincular este chat.");
    }
    return;
  }

  if (chatId !== cfg.tg_chat_id) {
    // Silencio proposital: nao confirma que o bot existe para estranhos.
    console.warn("chat nao autorizado:", chatId);
    return;
  }

  // 1. Reply explicito vence pendencia e texto solto.
  if (!texto.startsWith("/") && m.reply_to_message) {
    const c = await db.checkinPorMensagem(env, chatId, m.reply_to_message.message_id);
    if (c) {
      console.log("tg reply_to", m.reply_to_message.message_id, "checkin", c.id);
      if (await responderTexto(env, m, c, m.reply_to_message.message_id)) return;
    } else {
      console.log("tg reply_to", m.reply_to_message.message_id, "sem checkin");
    }
  }

  // 2. Pendencia do /registrar vence texto solto.
  const pend = await db.pendente(env, chatId);
  if (pend && !texto.startsWith("/")) {
    if (pend.kind === "bike") {
      await concluirAjuste(env, chatId, pend, texto, m.message_id);
      return;
    }
    if (pend.kind === "lembrete_hora") {
      await lembretes.continuarHora(env, chatId, pend, texto);
      return;
    }
    if (pend.kind === "habito_novo") {
      await habitoCmd.continuar(env, chatId, pend, texto);
      return;
    }
    if (pend.kind === "habito_meta") {
      await habitoCmd.continuarMeta(env, chatId, pend, texto);
      return;
    }
    if (pend.kind === "lembrete_confirmar") {
      // "sim/nao" fecha a confirmacao; qualquer outro texto segue como
      // resposta de lembrete (a pendencia continua aberta).
      if (await lembretes.continuarConfirmacao(env, chatId, texto)) return;
    } else {
      await registro.continuar(env, chatId, m.message_id, pend, texto);
      return;
    }
  }

  if (/^\/start\b/.test(texto)) {
    // Reenvia a lista de comandos: o menu do Telegram so e atualizado quando
    // isto roda, e o chat ja vinculado nunca passava por aqui.
    try {
      await tg.definirComandos(env);
    } catch (e) {
      if (!(e instanceof tg.ErroTelegram)) throw e;
    }
    await tg.enviar(env, chatId, AJUDA);
    return;
  }
  if (/^\/ajuda\b/.test(texto)) {
    await tg.enviar(env, chatId, AJUDA);
    return;
  }
  if (/^\/registrar\b/.test(texto)) {
    await registro.abrirMenu(env, chatId);
    return;
  }
  if (/^\/hoje\b/.test(texto)) {
    await tg.enviar(env, chatId, await textoHoje(env));
    return;
  }
  if (/^\/desfazer\b/.test(texto)) {
    await desfazer(env, chatId);
    return;
  }
  if (/^\/lembretes\b/.test(texto)) {
    await lembretes.abrir(env, chatId);
    return;
  }
  if (/^\/lembrete\b/.test(texto)) {
    await lembretes.comando(env, chatId, texto);
    return;
  }
  if (/^\/habito\b/.test(texto)) {
    await habitoCmd.comando(env, chatId, texto);
    return;
  }
  if (/^\/semana\b/.test(texto)) {
    await resumo.comando(env, chatId, texto);
    return;
  }
  if (/^\/stats\b/.test(texto)) {
    await estatisticas.comando(env, chatId, texto);
    return;
  }
  if (/^\/teste\b/.test(texto)) {
    const partes = texto.split(/\s+/);
    const alvo = (partes[1] ?? "agua").toLowerCase();
    if (alvo === "cron") {
      const hora = partes[2];
      const slot = hora && /^\d{1,2}:\d{2}$/.test(hora) ? hora.padStart(5, "0") : undefined;
      const r = await executar(env, { slot });
      await tg.enviar(env, chatId, resumoCron(r));
      return;
    }
    if (alvo === "adiado" || alvo === "snooze") {
      const n = await db.anteciparAdiados(env, agoraSeg());
      try {
        await soltarDevidos(env);
      } catch (e) {
        if (!(e instanceof tg.ErroTelegram)) throw e;
        console.error("fila:", e.message);
      }
      await tg.enviar(
        env,
        chatId,
        n
          ? `⏩ ${n} lembrete${n > 1 ? "s" : ""} adiado${n > 1 ? "s" : ""} antecipado${n > 1 ? "s" : ""}.`
          : "Nenhum lembrete adiado esperando."
      );
      return;
    }
    await enviarTeste(env, chatId, alvo.startsWith("ped") ? "bike_min" : "water");
    return;
  }

  if (await registro.atalho(env, chatId, texto, m.message_id)) return;

  // 3. Texto solto: so vira resposta se existir lembrete ativo. Sem nenhum,
  //    mantem o comportamento antigo ("Nao entendi") ou avisa que expirou.
  if (!texto.startsWith("/")) {
    const intencao = resposta.interpretar(texto);
    if (intencao) {
      const agora = agoraSeg();
      const c = await resposta.checkinAtivoMaisRecente(env, agora);
      if (c) {
        await responderTexto(env, m, c, c.tg_message_id);
        return;
      }
      const p = partesLocais(agora, env.TIMEZONE);
      if (await db.ultimoCheckinDoDia(env, p.data)) {
        await tg.enviar(env, chatId, "⏰ esse lembrete expirou");
        return;
      }
    }
  }

  await tg.enviar(env, chatId, `Não entendi.\n\n${AJUDA}`);
}

async function enviarTeste(env: Env, chatId: string, habitId: string): Promise<void> {
  const rem = await db.primeiraReminder(env, habitId);
  const p = partesLocais(agoraSeg(), env.TIMEZONE);
  const id = await db.criarCheckin(env, {
    reminderId: rem?.id ?? null,
    habitId,
    localDate: p.data,
    slot: null,
    step: 1,
    parentId: null,
    dueAt: agoraSeg(),
  });
  console.log("teste: checkin", id, habitId, "reminder", rem?.id ?? "-");
  await soltarDevidos(env);
}

/** Texto de resposta do `/teste cron`: o que o scheduler decidiu e por quê. */
function resumoCron(r: ResultadoCron): string {
  const linhas = [`⏰ Cron ${r.slot} · ${r.data}`];
  if (!r.decisoes.length) {
    linhas.push("", "Nenhum lembrete ativo neste horário.");
  }
  for (const d of r.decisoes) {
    const icone = d.acao === "enviado" ? "✅" : d.acao === "pulado" ? "⏭" : "↩️";
    const gap =
      d.gap_minutes === null ? "sem registro anterior" : `${d.gap_minutes} min desde o último`;
    linhas.push(`${icone} ${d.habit_id} — ${d.acao} (${d.reason}, ${gap})`);
  }
  linhas.push("", `Mensagens enviadas: ${r.enviados}`);
  return linhas.join("\n");
}

function numero(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(/\.0$/, "");
}

async function textoHoje(env: Env): Promise<string> {
  const p = partesLocais(agoraSeg(), env.TIMEZONE);
  const r = await db.resumoDoDia(env, p.data);
  const progresso = await habitos.progresso(env, p.data);

  const linhas = [`📅 ${p.data}`, ""];

  for (const linha of progresso) {
    const item = linha.item;
    const emoji = item.emoji ?? "•";

    if (item.id === "water") {
      const alvo = linha.meta?.valor ?? Number(env.WATER_TARGET);
      const total = linha.valores[0]?.hoje ?? 0;
      const pct = alvo > 0 ? Math.round((total / alvo) * 100) : 0;
      linhas.push(`💧 Água: ${numero(total)} / ${numero(alvo)} ml (${pct}%)`);
      if (r.slots.length) {
        const simbolos = r.slots.map((s) => {
          const icone = s.answer === "SIM" ? "✅" : s.answer === "NAO" ? "⏭" : "⏳";
          return `${s.slot} ${icone}`;
        });
        linhas.push("   " + simbolos.join("  "));
      }
      continue;
    }

    if (item.id === "bike_km" || item.id === "bike_min") {
      if (r.sessoes > 0) {
        const plural = r.sessoes === 1 ? "sessão" : "sessões";
        const partes: string[] = [];
        if (r.bikeKm > 0) partes.push(`${numero(r.bikeKm)} km`);
        if (r.bikeMin > 0) partes.push(`${numero(r.bikeMin)} min`);
        linhas.push(`🚴 Pedal: ${partes.join(", ")} (${r.sessoes} ${plural})`);
      } else {
        linhas.push("🚴 Pedal: nada hoje");
      }
      continue;
    }

    if (linha.meta?.modo === "sessions") {
      linhas.push(
        `${emoji} ${item.label}: ${numero(linha.meta_feita)} de ${numero(
          linha.meta.valor
        )} esta semana`
      );
      const hoje = linha.valores.filter((v) => v.hoje > 0);
      if (hoje.length) {
        linhas.push(
          "   hoje: " + hoje.map((v) => `${numero(v.hoje)} ${v.unit}`).join(" + ")
        );
      }
      continue;
    }

    if (linha.meta?.periodo === "day") {
      const total = linha.valores[0]?.hoje ?? 0;
      linhas.push(
        `${emoji} ${item.label}: ${numero(total)} / ${numero(linha.meta.valor)} ${item.unit}`
      );
      continue;
    }

    const total = linha.valores[0]?.hoje ?? 0;
    linhas.push(
      `${emoji} ${item.label}: ${
        total > 0 ? `${numero(total)} ${item.unit}` : "nada hoje"
      }`
    );
  }

  return linhas.join("\n");
}

async function desfazer(env: Env, chatId: string): Promise<void> {
  const ev = await db.ultimoEvento(env);
  if (!ev) {
    await tg.enviar(env, chatId, "Não há nada para desfazer.");
    return;
  }

  const hab = await db.carregarHabito(env, ev.habit_id);
  const nome = hab?.label ?? ev.habit_id;

  // Corrida/pedal gravam dois eventos com o mesmo `session_id`: desfazer meia
  // sessao deixaria min sem km no historico.
  if (ev.session_id) {
    const total = await db.apagarSessao(env, ev.session_id);
    if (!total) {
      await tg.enviar(env, chatId, "Esse registro já estava apagado.");
      return;
    }
    const plural = total === 1 ? "registro" : "registros";
    await tg.enviar(env, chatId, `Desfeito: ${nome} (${total} ${plural}).`);
    return;
  }

  const ok = await db.apagarEvento(env, ev.id);
  if (!ok) {
    await tg.enviar(env, chatId, "Esse registro já estava apagado.");
    return;
  }
  const hora = horaLocal(ev.occurred_at, env.TIMEZONE);
  await tg.enviar(
    env,
    chatId,
    `Desfeito: ${ev.value} ${hab?.unit ?? ""} de ${nome} às ${hora}.`
  );
}

// -----------------------------------------------------------------------------
// Callbacks
// -----------------------------------------------------------------------------

async function tratarCallback(env: Env, cq: Callback): Promise<void> {
  const cfg = await db.carregarConfig(env);
  const chatId = cq.message ? String(cq.message.chat.id) : null;

  if (!chatId || !cfg?.tg_chat_id || chatId !== cfg.tg_chat_id) {
    await tg.responderCallback(env, cq.id);
    return;
  }

  if (await registro.tratarCallback(env, cq)) return;
  if (await lembretes.tratarCallback(env, cq)) return;
  if (await habitoCmd.tratarCallback(env, cq)) return;

  const m = /^c:([A-Za-z0-9_]+):([a-z0-9]+)$/.exec(cq.data ?? "");
  if (!m) {
    await tg.responderCallback(env, cq.id);
    return;
  }

  const intencao = intencaoDoBotao(m[2]);
  if (!intencao) {
    await tg.responderCallback(env, cq.id);
    return;
  }

  const r = await resposta.aplicar(env, {
    checkinId: m[1],
    chatId,
    intencao,
    chave: `tg:cb:${cq.id}`,
    via: "telegram",
  });
  await mostrarCallback(env, cq, chatId, r);
}

function intencaoDoBotao(acao: string): resposta.Intencao | null {
  switch (acao) {
    case "w250":
      return { tipo: "agua", ml: 250 };
    case "w500":
      return { tipo: "agua", ml: 500 };
    case "skip":
      return { tipo: "nao" };
    case "sim":
      return { tipo: "sim" };
    case "cyes":
      return { tipo: "sim" };
    case "cno":
      return { tipo: "nao" };
    case "b40":
      // Legado: pede os km livres em vez de gravar 40 min / 10 km fixos.
      return { tipo: "ajustar" };
    case "badj":
      return { tipo: "ajustar" };
    default:
      return null;
  }
}

/** Resposta vinda de um toque: toast no botao + edicao da mensagem. */
async function mostrarCallback(
  env: Env,
  cq: Callback,
  chatId: string,
  r: resposta.Resultado
): Promise<void> {
  await tg.responderCallback(env, cq.id, r.toast);
  if (!cq.message) return;

  const teclado: tg.Teclado =
    r.manterBotaoAguaMais && r.checkin
      ? tecladoAguaMais(r.checkin.id)
      : r.manterBotoesAgua && r.checkin
        ? tecladoAgua(r.checkin.id)
        : { inline_keyboard: [] };

  try {
    await tg.editar(env, chatId, cq.message.message_id, r.texto, teclado);
  } catch (e) {
    if (!(e instanceof tg.ErroTelegram)) throw e;
    console.warn("telegram: editar:", e.message);
    await enviarComVinculo(env, chatId, r);
  }
}

/** Resposta vinda de texto: edita o lembrete original e tira os botoes. */
async function mostrarTexto(
  env: Env,
  chatId: string,
  messageId: number | null,
  r: resposta.Resultado
): Promise<void> {
  if (r.editarOriginal && messageId !== null) {
    try {
      await tg.editar(env, chatId, messageId, r.texto, { inline_keyboard: [] });
      return;
    } catch (e) {
      if (!(e instanceof tg.ErroTelegram)) throw e;
      console.warn("telegram: editar:", e.message);
    }
  }
  await enviarComVinculo(env, chatId, r);
}

/**
 * Fallback quando o Telegram recusa a edicao (mensagem antiga, por exemplo).
 * A mensagem nova tambem entra em `checkin_message`, para um reply nela
 * continuar apontando para o mesmo check-in.
 */
async function enviarComVinculo(
  env: Env,
  chatId: string,
  r: resposta.Resultado
): Promise<void> {
  try {
    const msg = await tg.enviar(env, chatId, r.texto);
    if (r.checkin) {
      await db.registrarMensagemCheckin(env, chatId, msg.message_id, r.checkin.id);
    }
  } catch (e) {
    if (!(e instanceof tg.ErroTelegram)) throw e;
    console.warn("telegram: enviar:", e.message);
  }
}

async function responderTexto(
  env: Env,
  m: Mensagem,
  c: db.Checkin,
  editarMsgId: number | null
): Promise<boolean> {
  const intencao = resposta.interpretar(m.text ?? "");
  if (!intencao) return false;

  const chatId = String(m.chat.id);
  const r = await resposta.aplicar(env, {
    checkinId: c.id,
    chatId,
    intencao,
    chave: `tg:msg:${m.message_id}`,
    via: "telegram",
  });
  await mostrarTexto(env, chatId, editarMsgId, r);
  return true;
}

/**
 * Ajuste do pedal por texto (depois do botao "ajustar"). A gravacao tambem
 * passa por `aplicar`; aqui so ficam a leitura dos numeros e a pendencia.
 */
async function concluirAjuste(
  env: Env,
  chatId: string,
  pend: db.Pendente,
  texto: string,
  messageId: number
): Promise<void> {
  const nums = (texto.match(/\d+/g) ?? []).map(Number);
  if (!nums.length) {
    await tg.enviar(env, chatId, "Não achei número nenhum. Ex: 35 12");
    return;
  }

  const minutos = nums[0];
  const km = nums.length > 1 ? nums[1] : 0;

  const c = pend.checkin_id
    ? await db.carregarCheckin(env, pend.checkin_id)
    : null;
  if (!c) {
    await db.limparPendente(env, chatId);
    await tg.enviar(env, chatId, "Esse lembrete expirou.");
    return;
  }

  const r = await resposta.aplicar(env, {
    checkinId: c.id,
    chatId,
    intencao: { tipo: "ajuste", minutos, km },
    chave: `tg:msg:${messageId}`,
    via: "telegram",
  });

  // Erro de faixa mantem a pendencia para o dono tentar de novo. Os erros
  // terminais (expirou, ja respondido) limpam.
  if (
    r.ok ||
    r.motivo === "expirado" ||
    r.motivo === "ja_registrado" ||
    r.motivo === "ja_respondido" ||
    r.motivo === "sem_checkin"
  ) {
    await db.limparPendente(env, chatId);
  }

  await mostrarTexto(env, chatId, c.tg_message_id, r);
}
