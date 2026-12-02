/**
 * Cliente minimo da Bot API.
 *
 * Erros de rede/API viram `ErroTelegram`: o webhook os registra e devolve 200,
 * porque reenviar o update nao conserta um token errado. Erro de banco NAO e
 * engolido — ai o Telegram reentrega, e como toda escrita e idempotente isso e
 * seguro e desejavel.
 */

import type { Env } from "./env";

export class ErroTelegram extends Error {}

export interface Botao {
  text: string;
  callback_data: string;
}
export interface Teclado {
  inline_keyboard: Botao[][];
}

interface Resposta<T> {
  ok: boolean;
  result?: T;
  description?: string;
}

async function api<T>(env: Env, metodo: string, corpo: unknown): Promise<T> {
  if (!env.TELEGRAM_BOT_TOKEN) {
    throw new ErroTelegram("TELEGRAM_BOT_TOKEN nao configurado");
  }
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${metodo}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });
  const j = (await r.json()) as Resposta<T>;
  if (!j.ok) {
    throw new ErroTelegram(`${metodo}: ${j.description ?? "falhou"} (HTTP ${r.status})`);
  }
  return j.result as T;
}

export async function enviar(
  env: Env,
  chatId: string,
  texto: string,
  teclado?: Teclado
): Promise<{ message_id: number }> {
  return api<{ message_id: number }>(env, "sendMessage", {
    chat_id: chatId,
    text: texto,
    reply_markup: teclado,
    disable_web_page_preview: true,
  });
}

/**
 * Editar pode falhar com "message is not modified" quando o texto e igual ao
 * anterior (dois toques no mesmo botao, por exemplo). Isso nao e erro.
 */
export async function editar(
  env: Env,
  chatId: string,
  messageId: number,
  texto: string,
  teclado?: Teclado
): Promise<void> {
  try {
    await api(env, "editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: texto,
      reply_markup: teclado,
      disable_web_page_preview: true,
    });
  } catch (e) {
    if (e instanceof ErroTelegram && /message is not modified/i.test(e.message)) return;
    throw e;
  }
}

/**
 * Responder ao callback tira o "carregando" do botao. E cosmetico: falha aqui
 * (token, rede, query velha) nunca pode impedir a gravacao, entao nao propaga.
 */
export async function responderCallback(
  env: Env,
  id: string,
  texto?: string
): Promise<void> {
  try {
    await api(env, "answerCallbackQuery", { callback_query_id: id, text: texto });
  } catch (e) {
    console.warn(
      "telegram: answerCallbackQuery:",
      e instanceof Error ? e.message : String(e)
    );
  }
}

export async function definirComandos(env: Env): Promise<void> {
  await api(env, "setMyCommands", {
    commands: [
      { command: "registrar", description: "Registrar um habito (botoes)" },
      { command: "hoje", description: "Progresso e lembretes de hoje" },
      { command: "lembretes", description: "Ver e mudar horarios" },
      { command: "lembrete", description: "Mudar uma faixa ou horario" },
      { command: "habito", description: "Listar, criar e ajustar habitos" },
      { command: "semana", description: "Resumo da semana e horario" },
      { command: "stats", description: "Ultimos 7 dias (ou /stats 30)" },
      { command: "teste", description: "Envia um lembrete agora (teste)" },
      { command: "desfazer", description: "Apaga o ultimo registro" },
      { command: "ajuda", description: "Como o bot funciona" },
    ],
  });
}
