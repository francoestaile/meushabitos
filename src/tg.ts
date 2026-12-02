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
import { novoId } from "./ids";
import { executar, type ResultadoCron } from "./scheduler";
import { soltarDevidos, tecladoAgua } from "./fila";
import * as habitos from "./habitos";
import * as registro from "./registro";

interface Mensagem {
  message_id: number;
  chat: { id: number };
  text?: string;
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
  "/teste agua - envia um lembrete de água agora",
  "/teste pedal - envia a pergunta do pedal agora",
  "/teste cron - roda o agendador agora (opcional: 14:00)",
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
    update = await req.json<Update>();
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

  const pend = await db.pendente(env, chatId);
  if (pend && !texto.startsWith("/")) {
    if (pend.kind === "bike") {
      await concluirAjuste(env, chatId, pend, texto);
    } else {
      await registro.continuar(env, chatId, m.message_id, pend, texto);
    }
    return;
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
    await enviarTeste(env, chatId, alvo.startsWith("ped") ? "bike_min" : "water");
    return;
  }

  if (await registro.atalho(env, chatId, texto, m.message_id)) return;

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

    if (item.id === "bike_min") {
      if (r.sessoes > 0) {
        const plural = r.sessoes === 1 ? "sessão" : "sessões";
        linhas.push(
          `🚴 Pedal: ${numero(r.bikeMin)} min, ${numero(r.bikeKm)} km (${r.sessoes} ${plural})`
        );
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

  if (!cfg?.tg_chat_id || chatId !== cfg.tg_chat_id) {
    await tg.responderCallback(env, cq.id);
    return;
  }

  if (await registro.tratarCallback(env, cq)) return;

  const m = /^c:([A-Za-z0-9_]+):([a-z0-9]+)$/.exec(cq.data ?? "");
  if (!m) {
    await tg.responderCallback(env, cq.id);
    return;
  }

  const checkinId = m[1];
  const acao = m[2];
  const c = await db.carregarCheckin(env, checkinId);
  if (!c) {
    await tg.responderCallback(env, cq.id, "Esse lembrete expirou.");
    return;
  }

  switch (acao) {
    case "w250":
      return registrarAgua(env, cq, c, 250);
    case "w500":
      return registrarAgua(env, cq, c, 500);
    case "skip":
      return pular(env, cq, c);
    case "sim":
      return concluirSimples(env, cq, c);
    case "cyes":
      return aceitarCompromisso(env, cq, c);
    case "cno":
      return recusarCompromisso(env, cq, c);
    case "b40":
      return registrarPedal(env, cq, c, 40, 10);
    case "badj":
      return pedirAjuste(env, cq, c);
    default:
      await tg.responderCallback(env, cq.id);
  }
}

/**
 * Água é aditiva: cada toque vale. A chave por `callback_id` protege contra a
 * reentrega do MESMO toque, sem atrapalhar dois toques de verdade.
 */
async function registrarAgua(
  env: Env,
  cq: Callback,
  c: db.Checkin,
  ml: number
): Promise<void> {
  const criado = await db.inserirEvento(env, {
    habitId: "water",
    valor: ml,
    origem: "telegram",
    chave: `tg:cb:${cq.id}`,
  });
  if (!criado) {
    await tg.responderCallback(env, cq.id, "já registrado");
    return;
  }

  // Bookkeeping do check-in; numa água já respondida isso é no-op.
  await db.reivindicarCheckin(env, c.id, "SIM", "telegram");

  const p = partesLocais(agoraSeg(), env.TIMEZONE);
  const total = await db.totalHoje(env, "water", p.data);
  const alvo = Number(env.WATER_TARGET);
  const pct = alvo > 0 ? Math.round((total / alvo) * 100) : 0;

  await tg.responderCallback(env, cq.id, `+${ml} ml`);

  let texto: string;
  if (alvo > 0 && total >= alvo) {
    texto = `🎉 Meta batida: ${total} ml de ${alvo}.\n\nAinda quer registrar mais?`;
  } else {
    const falta = alvo > 0 ? alvo - total : 0;
    texto = `💧 +${ml} ml · hoje ${total} / ${alvo} ml (${pct}%)\nfaltam ${falta} ml`;
  }
  await editarSePuder(env, cq, texto, tecladoAgua(c.id));
}

async function pular(env: Env, cq: Callback, c: db.Checkin): Promise<void> {
  const ok = await db.reivindicarCheckin(env, c.id, "NAO", "telegram");
  await tg.responderCallback(env, cq.id, ok ? "ok" : "já respondido");
  await editarSePuder(env, cq, "Ok, fica pra próxima 👋");
}

async function concluirSimples(env: Env, cq: Callback, c: db.Checkin): Promise<void> {
  const ok = await db.reivindicarCheckin(env, c.id, "SIM", "telegram");
  if (!ok) {
    await tg.responderCallback(env, cq.id, "já registrado");
    return;
  }
  const hab = await db.carregarHabito(env, c.habit_id);
  await tg.responderCallback(env, cq.id, "anotado");
  await editarSePuder(env, cq, `✅ ${hab?.label ?? c.habit_id} registrado.`);
}

/**
 * Compromisso (pedal das 11h): o SIM NÃO gera evento. Agenda a segunda
 * pergunta, que é a única que pode virar pedal de verdade.
 */
async function aceitarCompromisso(env: Env, cq: Callback, c: db.Checkin): Promise<void> {
  const ok = await db.reivindicarCheckin(env, c.id, "SIM", "telegram");
  if (!ok) {
    await tg.responderCallback(env, cq.id, "já registrado");
    return;
  }

  const espera = (c.follow_up_minutes ?? 60) * 60;
  const p = partesLocais(agoraSeg(), env.TIMEZONE);
  const devido = agoraSeg() + espera;

  await db.criarCheckin(env, {
    reminderId: c.reminder_id,
    habitId: c.habit_id,
    localDate: p.data,
    slot: c.slot,
    step: 2,
    parentId: c.id,
    dueAt: devido,
  });

  await tg.responderCallback(env, cq.id, "combinado");
  await editarSePuder(
    env,
    cq,
    `✅ Combinado. Te pergunto às ${horaLocal(devido, env.TIMEZONE)}.`
  );
}

async function recusarCompromisso(env: Env, cq: Callback, c: db.Checkin): Promise<void> {
  const ok = await db.reivindicarCheckin(env, c.id, "NAO", "telegram");
  await tg.responderCallback(env, cq.id, ok ? "ok" : "já respondido");
  await editarSePuder(env, cq, "Beleza, hoje não 🚴");
}

/**
 * Pedal concluído: um toque grava DOIS eventos com o mesmo `session_id`.
 * O claim vem antes para impedir que dois toques virem dois treinos; se o
 * batch falhar, o claim é devolvido para o Telegram poder reentregar.
 */
async function registrarPedal(
  env: Env,
  cq: Callback,
  c: db.Checkin,
  minutos: number,
  km: number
): Promise<void> {
  const ok = await db.reivindicarCheckin(env, c.id, "SIM", "telegram");
  if (!ok) {
    await tg.responderCallback(env, cq.id, "já registrado");
    return;
  }

  const sessao = novoId("ses");
  const lote = [
    db.eventoStmt(env, {
      habitId: "bike_min",
      valor: minutos,
      origem: "telegram",
      chave: `tg:cb:${cq.id}:min`,
      sessaoId: sessao,
    }),
  ];
  if (km > 0) {
    lote.push(
      db.eventoStmt(env, {
        habitId: "bike_km",
        valor: km,
        origem: "telegram",
        chave: `tg:cb:${cq.id}:km`,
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

  await tg.responderCallback(env, cq.id, "pedal registrado");
  await editarSePuder(env, cq, `🚴 Pedal registrado: ${minutos} min e ${km} km.`);
}

async function pedirAjuste(env: Env, cq: Callback, c: db.Checkin): Promise<void> {
  const chatId = String(cq.message?.chat.id);
  await db.salvarPendente(env, chatId, c.id, "bike");
  await tg.responderCallback(env, cq.id, "manda os números");
  await editarSePuder(
    env,
    cq,
    "Manda os minutos e os km, separados por espaço.\nEx: 35 12\n\nSem os km? Manda só os minutos."
  );
}

async function concluirAjuste(
  env: Env,
  chatId: string,
  pend: db.Pendente,
  texto: string
): Promise<void> {
  const nums = (texto.match(/\d+/g) ?? []).map(Number);
  if (!nums.length) {
    await tg.enviar(env, chatId, "Não achei número nenhum. Ex: 35 12");
    return;
  }

  const minutos = nums[0];
  const km = nums.length > 1 ? nums[1] : 0;

  if (minutos <= 0 || minutos > 600) {
    await tg.enviar(env, chatId, "Minutos fora de faixa (1 a 600).");
    return;
  }
  if (km > 300) {
    await tg.enviar(env, chatId, "Quilômetros fora de faixa (até 300).");
    return;
  }

  const c = pend.checkin_id
    ? await db.carregarCheckin(env, pend.checkin_id)
    : null;
  if (!c) {
    await db.limparPendente(env, chatId);
    await tg.enviar(env, chatId, "Esse lembrete expirou.");
    return;
  }

  const ok = await db.reivindicarCheckin(env, c.id, "SIM", "telegram");
  if (!ok) {
    await db.limparPendente(env, chatId);
    await tg.enviar(env, chatId, "Esse pedal já estava registrado.");
    return;
  }

  const sessao = novoId("ses");
  const lote = [
    db.eventoStmt(env, {
      habitId: "bike_min",
      valor: minutos,
      origem: "telegram",
      chave: `ajuste:${c.id}:min`,
      sessaoId: sessao,
    }),
  ];
  if (km > 0) {
    lote.push(
      db.eventoStmt(env, {
        habitId: "bike_km",
        valor: km,
        origem: "telegram",
        chave: `ajuste:${c.id}:km`,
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

  await db.limparPendente(env, chatId);
  await tg.enviar(
    env,
    chatId,
    `🚴 Anotado: ${minutos} min${km > 0 ? ` e ${km} km` : ""}.`
  );
}

async function editarSePuder(
  env: Env,
  cq: Callback,
  texto: string,
  teclado?: tg.Teclado
): Promise<void> {
  if (!cq.message) return;
  await tg.editar(
    env,
    String(cq.message.chat.id),
    cq.message.message_id,
    texto,
    teclado
  );
}
