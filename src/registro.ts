/**
 * Registro livre: `/registrar`, atalhos (`/correr`, `/ler`, ...) e o
 * "esse número é km ou min?".
 *
 * Tudo sai de `habit` (via `src/habitos.ts`): nenhum hábito é conhecido pelo
 * nome aqui. O que este módulo sabe é o formato dos pares (um hábito pai e um
 * filho, ex.: minutos e km) e as unidades que aceita.
 *
 * Regras de leitura do texto:
 *   - "5km", "30min", "25 páginas" -> grava direto, na unidade escrita.
 *   - um número solto num hábito de duas unidades -> NÃO grava; pergunta com
 *     botões (`pending_input` kind = "unidade").
 *   - dois números soltos -> o primeiro é a unidade do filho (km) e o segundo
 *     a do pai (min), na ordem que o dono pediu: `/correr 5 30`.
 */

import type { Env } from "./env";
import { agoraSeg, horaLocal, partesLocais } from "./tempo";
import * as db from "./dados";
import * as tg from "./telegram";
import * as habitos from "./habitos";
import { novoId } from "./ids";

interface Callback {
  id: string;
  data?: string;
  message?: { message_id: number; chat: { id: number } };
}

// -----------------------------------------------------------------------------
// Unidades
// -----------------------------------------------------------------------------

const LIMITES: Record<string, number> = {
  km: 300,
  min: 600,
  ml: 5000,
  pag: 2000,
};

const APELIDOS: Array<[RegExp, string]> = [
  [/^km$/, "km"],
  [/^min(uto)?s?$/, "min"],
  [/^ml$/, "ml"],
  [/^p(a|á)g(s|inas?)?$/, "pag"],
];

function normalizarUnidade(bruto: string): string {
  const t = bruto.trim().toLowerCase();
  for (const [re, nome] of APELIDOS) if (re.test(t)) return nome;
  return t;
}

function formatar(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace(/\.0$/, "");
}

interface Pedaco {
  valor: number;
  unidade: string | null;
}

const UNIDADES_CONHECIDAS = new Set(["km", "min", "ml", "pag", "vezes", "vez", "repeticoes", "repetição", "repeticoes", "repeticao", "serie", "series", "série", "séries"]);

function pareceUnidade(bruto: string): boolean {
  const n = normalizarUnidade(bruto);
  if (UNIDADES_CONHECIDAS.has(n)) return true;
  // aceita a forma normalizada por APELIDOS (km/min/ml/pag)
  return ["km", "min", "ml", "pag"].includes(n);
}

/** Lê "5,2km e 30 min" como [{5.2, km}, {30, min}], mais uma nota opcional no fim. */
function lerPedacos(texto: string): { pedacos: Pedaco[]; nota: string | null } {
  const re = /(\d+(?:[.,]\d+)?)\s*([a-zà-ú]+)?/gi;
  const saida: Pedaco[] = [];
  let m: RegExpExecArray | null;
  let fim = 0;
  while ((m = re.exec(texto)) !== null) {
    const valor = Number(m[1].replace(",", "."));
    const bruto = (m[2] ?? "").toLowerCase();
    const restoDepois = texto.slice(re.lastIndex).trim();
    const ehUnidade = bruto ? (pareceUnidade(bruto) || restoDepois.length === 0) : false;
    if (bruto && !ehUnidade) {
      // "20 Nome do Livro": "Nome" nao e unidade, vira nota junto com o resto.
      saida.push({ valor, unidade: null });
      fim = m.index + m[1].length;
      const nota = texto.slice(fim).trim();
      return { pedacos: saida, nota: nota.length > 0 ? nota.slice(0, 500) : null };
    }
    saida.push({ valor, unidade: bruto ? normalizarUnidade(bruto) : null });
    fim = re.lastIndex;
  }
  const resto = texto.slice(fim).trim();
  const nota = resto.length > 0 ? resto.slice(0, 500) : null;
  return { pedacos: saida, nota };
}

function erroDeValor(valor: number, unidade: string): string | null {
  if (!Number.isFinite(valor) || valor <= 0) return "O valor precisa ser maior que zero.";
  const max = LIMITES[unidade] ?? 10000;
  if (valor > max) return `Valor acima do limite (${max} ${unidade}).`;
  return null;
}

// -----------------------------------------------------------------------------
// Menu do /registrar
// -----------------------------------------------------------------------------

export async function abrirMenu(env: Env, chatId: string): Promise<void> {
  const itens = await habitos.menu(env);
  if (!itens.length) {
    await tg.enviar(env, chatId, "Nenhum hábito ativo para registrar.");
    return;
  }
  const teclado: tg.Teclado = {
    inline_keyboard: itens.map((i) => [
      { text: `${i.emoji ?? "•"} ${i.label}`, callback_data: `r:${i.id}` },
    ]),
  };
  await tg.enviar(env, chatId, "O que você quer registrar?", teclado);
}

function tecladoDose(): tg.Teclado {
  return {
    inline_keyboard: [
      [
        { text: "💧 250 ml", callback_data: "r:water:w250" },
        { text: "💧 500 ml", callback_data: "r:water:w500" },
      ],
    ],
  };
}

async function ultimoValorSet(env: Env, habitId: string): Promise<number | null> {
  const r = await env.DB.prepare(
    `select value from event where habit_id = ? and deleted_at is null order by rowid desc limit 1`
  ).bind(habitId).first<{ value: number }>();
  return r ? Number(r.value) : null;
}

function tecladoSet(item: habitos.ItemMenu, ultimo: number | null): tg.Teclado {
  const presets = item.rep_presets?.length ? item.rep_presets : [10, 12, 15, 20];
  const botoes = presets.map((v) => ({
    text: ultimo !== null && Number(v) === Number(ultimo) ? `• ${formatar(v)} •` : `${formatar(v)}`,
    callback_data: `r:set:${item.id}:${v}`,
  }));
  const linhas: tg.Botao[][] = [];
  for (let i = 0; i < botoes.length; i += 4) linhas.push(botoes.slice(i, i + 4));
  return { inline_keyboard: linhas };
}

function textoAgua(total: number, alvo: number): string {
  const pct = alvo > 0 ? Math.round((total / alvo) * 100) : 0;
  return `💧 Água: ${total} / ${alvo} ml (${pct}%)`;
}

async function mostrarAgua(env: Env, chatId: string, messageId: number): Promise<void> {
  const p = partesLocais(agoraSeg(), env.TIMEZONE);
  const total = await db.totalHoje(env, "water", p.data);
  const alvo = Number(env.WATER_TARGET);
  await tg.editar(env, chatId, messageId, textoAgua(total, alvo), tecladoDose());
}

/** Exemplo coerente com o hábito, sem citar km/min no código. */
function exemplo(item: habitos.ItemMenu): string {
  const filho = item.filhos[0];
  if (!filho) return `um número em ${item.unit}`;
  return `"5 30" (${filho.unit} e ${item.unit}), "5${filho.unit}" ou "30${item.unit}"`;
}

async function pedirValor(
  env: Env,
  chatId: string,
  item: habitos.ItemMenu,
  editar?: Callback
): Promise<void> {
  await db.salvarPendenteRegistro(env, chatId, item.id, "valor", null);
  if (item.log_mode === "set" && !item.filhos.length) {
    const ultimo = await ultimoValorSet(env, item.id);
    const sugestao = ultimo ?? (Number(item.default_value) > 0 ? Number(item.default_value) : 20);
    const texto = `${item.emoji ?? "🏋️"} ${item.label}\nQuantas repetições na série? Toque um botão ou mande o número.`;
    const teclado = tecladoSet(item, sugestao);
    if (editar?.message) await tg.editar(env, chatId, editar.message.message_id, texto, teclado);
    else await tg.enviar(env, chatId, texto, teclado);
    return;
  }
  const texto = item.filhos.length
    ? `${item.emoji ?? "📌"} ${item.label}\nManda os valores: ${exemplo(item)}.`
    : `${item.emoji ?? "📌"} ${item.label}\nQuanto? Manda o número em ${item.unit}.`;

  if (editar?.message) {
    await tg.editar(env, chatId, editar.message.message_id, texto);
  } else {
    await tg.enviar(env, chatId, texto);
  }
}

// -----------------------------------------------------------------------------
// Callbacks
// -----------------------------------------------------------------------------

/** Devolve true quando o callback era deste modulo (e ja foi respondido). */
export async function tratarCallback(env: Env, cq: Callback): Promise<boolean> {
  if (!cq.message) return false;
  const chatId = String(cq.message.chat.id);
  const data = cq.data ?? "";

  const dose = /^r:water:(w250|w500)$/.exec(data);
  if (dose) {
    await registrarDose(env, cq, chatId, dose[1] === "w500" ? 500 : 250);
    return true;
  }

  const setCb = /^r:set:([a-z0-9_]+):([0-9]+(?:\.[0-9]+)?)$/.exec(data);
  if (setCb) {
    await registrarSet(env, cq, chatId, setCb[1], Number(setCb[2]));
    return true;
  }

  const chk = /^r:check:([a-z0-9_]+):yes$/.exec(data);
  if (chk) {
    await registrarCheck(env, cq, chatId, chk[1]);
    return true;
  }

  const unidade = /^p:([a-z0-9_]+):([a-z]{2,4})$/.exec(data);
  if (unidade) {
    await concluirUnidade(env, cq, chatId, unidade[1], unidade[2]);
    return true;
  }

  const abrir = /^r:([a-z0-9_]+)$/.exec(data);
  if (abrir) {
    await abrirItem(env, cq, chatId, abrir[1]);
    return true;
  }

  return false;
}

async function abrirItem(
  env: Env,
  cq: Callback,
  chatId: string,
  habitId: string
): Promise<void> {
  const itens = await habitos.menu(env);
  const item = itens.find((i) => i.id === habitId);
  if (!item || !cq.message) {
    await tg.responderCallback(env, cq.id, "Esse hábito não está ativo.");
    return;
  }

  if (item.id === "water") {
    await tg.responderCallback(env, cq.id);
    await mostrarAgua(env, chatId, cq.message.message_id);
    return;
  }

  if (item.log_mode === "check") {
    await tg.responderCallback(env, cq.id);
    await mostrarCheck(env, chatId, cq.message.message_id, item);
    return;
  }

  await tg.responderCallback(env, cq.id);
  await pedirValor(env, chatId, item, cq);
}

function tecladoCheck(habitId: string): tg.Teclado {
  return { inline_keyboard: [[{ text: "? Sim", callback_data: `r:check:${habitId}:yes` }]] };
}

async function mostrarCheck(env: Env, chatId: string, messageId: number, item: habitos.ItemMenu): Promise<void> {
  const p = partesLocais(agoraSeg(), env.TIMEZONE);
  const ja = await db.eventoDoDia(env, item.id, p.data);
  if (ja) {
    const h = horaLocal(ja.occurred_at, env.TIMEZONE);
    await tg.editar(env, chatId, messageId, `? ${item.label}\nJ? registrado hoje ?s ${h}.`);
    return;
  }
  await tg.editar(env, chatId, messageId, `${item.emoji ?? "?"} ${item.label}`, tecladoCheck(item.id));
}

async function registrarCheck(env: Env, cq: Callback, chatId: string, habitId: string): Promise<void> {
  const item = (await habitos.menu(env)).find((i) => i.id === habitId);
  if (!item) {
    await tg.responderCallback(env, cq.id, "H?bito n?o encontrado.");
    return;
  }
  if (item.log_mode !== "check") {
    await tg.responderCallback(env, cq.id, "Este h?bito n?o ? de sim/n?o.");
    return;
  }
  const p = partesLocais(agoraSeg(), env.TIMEZONE);
  const ja = await db.eventoDoDia(env, habitId, p.data);
  if (ja) {
    const h = horaLocal(ja.occurred_at, env.TIMEZONE);
    await tg.responderCallback(env, cq.id, `j? registrado ?s ${h}`);
    if (cq.message) await tg.editar(env, chatId, cq.message.message_id, `? ${item.label}\nJ? registrado hoje ?s ${h}.`);
    return;
  }
  const criado = await db.inserirEvento(env, {
    habitId,
    valor: 1,
    origem: "telegram",
    chave: `check:${habitId}:${p.data}`,
  });
  if (!criado) {
    const ja2 = await db.eventoDoDia(env, habitId, p.data);
    const h = ja2 ? horaLocal(ja2.occurred_at, env.TIMEZONE) : horaLocal(agoraSeg(), env.TIMEZONE);
    await tg.responderCallback(env, cq.id, `j? registrado ?s ${h}`);
    if (cq.message) await tg.editar(env, chatId, cq.message.message_id, `? ${item.label}\nJ? registrado hoje ?s ${h}.`);
    return;
  }
  const h = `${String(p.hora).padStart(2,"0")}:${String(p.minuto).padStart(2,"0")}`;
  await tg.responderCallback(env, cq.id, "registrado");
  if (cq.message) await tg.editar(env, chatId, cq.message.message_id, `? ${item.label}\nRegistrado hoje ?s ${h}.`);
}

function guardAguaSegundos(env: Env): number {
  const n = Number(env.WATER_TAP_GUARD_SECONDS ?? "60");
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 60;
}

function tecladoDoseMais(): tg.Teclado {
  return { inline_keyboard: [[{ text: "? +250 ml", callback_data: "r:water:w250" }]] };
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

/**
 * ?gua no /registrar ou /agua: grava direto, sem check-in. A chave por callback
 * protege contra reentrega; toques repetidos r?pidos s?o bloqueados por guarda.
 */
async function registrarDose(
  env: Env,
  cq: Callback,
  chatId: string,
  ml: number
): Promise<void> {
  const agora = agoraSeg();
  const guarda = guardAguaSegundos(env);
  const recente = await db.ultimoEventoRecente(env, "water", guarda, agora);
  const p = partesLocais(agora, env.TIMEZONE);
  const alvo = Number(env.WATER_TARGET);

  if (recente) {
    const ha = Math.max(1, agora - recente.created_at);
    const total = await db.totalHoje(env, "water", p.data);
    await tg.responderCallback(env, cq.id, `j? registrado h? ${ha} s`);
    if (cq.message) {
      await tg.editar(
        env,
        chatId,
        cq.message.message_id,
        textoAguaConfirmado(recente.value, total, alvo, horaLocal(recente.created_at, env.TIMEZONE)),
        tecladoDoseMais()
      );
    }
    return;
  }

  const criado = await db.inserirEvento(env, {
    habitId: "water",
    valor: ml,
    origem: "telegram",
    chave: `tg:cb:${cq.id}`,
  });
  if (!criado) {
    const total = await db.totalHoje(env, "water", p.data);
    await tg.responderCallback(env, cq.id, "j? registrado");
    if (cq.message) {
      await tg.editar(env, chatId, cq.message.message_id,
        textoAguaConfirmado(ml, total, alvo, `${String(p.hora).padStart(2,"0")}:${String(p.minuto).padStart(2,"0")}`),
        tecladoDoseMais());
    }
    return;
  }

  await tg.responderCallback(env, cq.id, `+${ml} ml`);

  const total = await db.totalHoje(env, "water", p.data);
  const hora = `${String(p.hora).padStart(2, "0")}:${String(p.minuto).padStart(2, "0")}`;

  if (cq.message) {
    await tg.editar(
      env,
      chatId,
      cq.message.message_id,
      textoAguaConfirmado(ml, total, alvo, hora),
      tecladoDoseMais()
    );
  }
}

async function registrarSet(
  env: Env,
  cq: Callback,
  chatId: string,
  habitId: string,
  reps: number
): Promise<void> {
  const item = (await habitos.menu(env)).find((i) => i.id === habitId);
  if (!item) {
    await tg.responderCallback(env, cq.id, "Hábito não encontrado.");
    return;
  }
  if (!Number.isFinite(reps) || reps <= 0) {
    await tg.responderCallback(env, cq.id, "Valor inválido.");
    return;
  }
  const criado = await db.inserirEvento(env, {
    habitId,
    valor: reps,
    origem: "telegram",
    chave: `tg:cb:${cq.id}`,
  });
  if (!criado) {
    await tg.responderCallback(env, cq.id, "já registrado");
    return;
  }
  await tg.responderCallback(env, cq.id, `+1 série (${formatar(reps)})`);
  const p = partesLocais(agoraSeg(), env.TIMEZONE);
  const eventos = await env.DB.prepare(
    `select value from event where habit_id=? and local_date=? and deleted_at is null order by rowid asc`
  ).bind(habitId, p.data).all<{ value: number }>();
  const vals = eventos.results.map((r) => Number(r.value));
  const grupos = new Map<string, { v: number; n: number }>();
  const ordem: string[] = [];
  for (const v of vals) { const k = String(v); if (!grupos.has(k)) { grupos.set(k, { v, n: 0 }); ordem.push(k); } grupos.get(k)!.n++; }
  const resumo = ordem.map((k) => { const g = grupos.get(k)!; return `${g.n} × ${formatar(g.v)}`; }).join(" + ");
  const total = vals.length;
  const sNome = total === 1 ? "série" : "séries";
  const texto = `${item.emoji ?? "🏋️"} ${item.label}\n${resumo} · ${total} ${sNome} hoje`;
  if (cq.message) {
    await tg.editar(env, chatId, cq.message.message_id, texto, tecladoSet(item, reps));
  }
}

async function concluirUnidade(
  env: Env,
  cq: Callback,
  chatId: string,
  habitId: string,
  unidade: string
): Promise<void> {
  const pend = await db.consumirPendente(env, chatId, "unidade");
  if (!pend || pend.habit_id !== habitId) {
    await tg.responderCallback(env, cq.id, "Essa pergunta expirou.");
    return;
  }

  let payload: { valor?: unknown; message_id?: unknown } = {};
  try {
    payload = JSON.parse(pend.payload ?? "{}");
  } catch {
    // payload corrompido cai no "expirou" abaixo
  }
  const valor = Number(payload.valor);
  const messageId = Number(payload.message_id);

  const itens = await habitos.menu(env);
  const item = itens.find((i) => i.id === habitId);
  if (!item || !Number.isFinite(valor) || !Number.isFinite(messageId)) {
    await tg.responderCallback(env, cq.id, "Essa pergunta expirou.");
    return;
  }

  const filho = item.filhos[0];
  const unidadePai = normalizarUnidade(item.unit);
  let alvo: { habitId: string; valor: number; unidade: string };

  if (unidade === normalizarUnidade(item.unit)) {
    alvo = { habitId: item.id, valor, unidade: unidadePai };
  } else if (filho && unidade === normalizarUnidade(filho.unit)) {
    alvo = { habitId: filho.id, valor, unidade: normalizarUnidade(filho.unit) };
  } else {
    await tg.responderCallback(env, cq.id, "Unidade desconhecida.");
    return;
  }

  const problema = erroDeValor(alvo.valor, alvo.unidade);
  if (problema) {
    await tg.responderCallback(env, cq.id, problema);
    return;
  }

  await tg.responderCallback(env, cq.id, "anotado");
  await gravar(env, chatId, item, [alvo], {
    chaveBase: `tg:msg:${messageId}`,
    editar: cq,
  });
}

// -----------------------------------------------------------------------------
// Texto
// -----------------------------------------------------------------------------

/** Continua um fluxo que estava esperando texto (`pending_input` kind=valor). */
export async function continuar(
  env: Env,
  chatId: string,
  messageId: number,
  pend: db.Pendente,
  texto: string
): Promise<void> {
  if (pend.kind === "unidade") {
    await tg.enviar(
      env,
      chatId,
      "Escolhe nos botões acima, ou manda o comando de novo."
    );
    return;
  }

  if (pend.kind !== "valor" || !pend.habit_id) {
    await db.limparPendente(env, chatId);
    await tg.enviar(env, chatId, "Não entendi. Manda /registrar.");
    return;
  }

  const itens = await habitos.menu(env);
  const item = itens.find((i) => i.id === pend.habit_id);
  if (!item) {
    await db.limparPendente(env, chatId);
    await tg.enviar(env, chatId, "Esse hábito não está mais ativo.");
    return;
  }

  await interpretar(env, chatId, item, texto, { messageId });
}

/** Interpreta o texto e grava — ou pergunta a unidade quando falta sufixo. */
async function interpretar(
  env: Env,
  chatId: string,
  item: habitos.ItemMenu,
  texto: string,
  origem: { messageId: number }
): Promise<void> {
  const { pedacos, nota } = lerPedacos(texto);
  if (!pedacos.length) {
    await tg.enviar(env, chatId, "Não achei número nenhum. Ex: 5 30, 5km, 30min.");
    return;
  }

  const unidadePai = normalizarUnidade(item.unit);
  const filho = item.filhos[0];
  const unidadeFilho = filho ? normalizarUnidade(filho.unit) : null;

  const alvos: Array<{ habitId: string; valor: number; unidade: string }> = [];

  if (!filho || !unidadeFilho) {
    if (pedacos.length !== 1) {
      await tg.enviar(env, chatId, `Manda um número só, em ${item.unit}.`);
      return;
    }
    const p = pedacos[0];
    if (p.unidade && p.unidade !== unidadePai) {
      await tg.enviar(env, chatId, `Esse hábito usa ${item.unit}, não ${p.unidade}.`);
      return;
    }
    alvos.push({ habitId: item.id, valor: p.valor, unidade: unidadePai });
  } else if (pedacos.length === 1) {
    const p = pedacos[0];
    if (!p.unidade) {
      await perguntarUnidade(env, chatId, item, p.valor, origem.messageId);
      return;
    }
    if (p.unidade !== unidadePai && p.unidade !== unidadeFilho) {
      await tg.enviar(
        env,
        chatId,
        `Unidade desconhecida. Usa ${filho.unit} ou ${item.unit}.`
      );
      return;
    }
    alvos.push({
      habitId: p.unidade === unidadeFilho ? filho.id : item.id,
      valor: p.valor,
      unidade: p.unidade,
    });
  } else if (pedacos.length === 2) {
    const mapa = new Map<string, number>();
    let semUnidade = 0;
    for (const p of pedacos) {
      if (!p.unidade) {
        semUnidade++;
        continue;
      }
      if (p.unidade !== unidadePai && p.unidade !== unidadeFilho) {
        await tg.enviar(
          env,
          chatId,
          `Unidade desconhecida. Usa ${filho.unit} ou ${item.unit}.`
        );
        return;
      }
      if (mapa.has(p.unidade)) {
        await tg.enviar(env, chatId, `Dois valores em ${p.unidade}.`);
        return;
      }
      mapa.set(p.unidade, p.valor);
    }

    if (semUnidade === 2) {
      // Sem sufixo: primeiro a unidade do filho (km), depois a do pai (min),
      // na ordem pedida pelo dono: /correr 5 30 = 5 km e 30 min.
      alvos.push({
        habitId: filho.id,
        valor: pedacos[0].valor,
        unidade: unidadeFilho,
      });
      alvos.push({
        habitId: item.id,
        valor: pedacos[1].valor,
        unidade: unidadePai,
      });
    } else {
      if (semUnidade === 1) {
        const falta = mapa.has(unidadePai) ? unidadeFilho : unidadePai;
        mapa.set(falta, pedacos.find((p) => !p.unidade)!.valor);
      }
      for (const [unidade, valor] of mapa) {
        alvos.push({
          habitId: unidade === unidadeFilho ? filho.id : item.id,
          valor,
          unidade,
        });
      }
    }
  } else {
    await tg.enviar(env, chatId, "Números demais. Manda no máximo dois.");
    return;
  }

  for (const a of alvos) {
    const problema = erroDeValor(a.valor, a.unidade);
    if (problema) {
      await tg.enviar(env, chatId, problema);
      return;
    }
  }

  await gravar(env, chatId, item, alvos, {
    chaveBase: `tg:msg:${origem.messageId}`,
    nota,
  });
}

async function perguntarUnidade(
  env: Env,
  chatId: string,
  item: habitos.ItemMenu,
  valor: number,
  messageId: number
): Promise<void> {
  const filho = item.filhos[0];
  const unidadeFilho = normalizarUnidade(filho.unit);
  const unidadePai = normalizarUnidade(item.unit);

  await db.salvarPendenteRegistro(
    env,
    chatId,
    item.id,
    "unidade",
    JSON.stringify({ valor, message_id: messageId })
  );

  await tg.enviar(env, chatId, `Esse número é ${filho.unit} ou ${item.unit}?`, {
    inline_keyboard: [
      [
        {
          text: `${formatar(valor)} ${filho.unit}`,
          callback_data: `p:${item.id}:${unidadeFilho}`,
        },
        {
          text: `${formatar(valor)} ${item.unit}`,
          callback_data: `p:${item.id}:${unidadePai}`,
        },
      ],
    ],
  });
}

// -----------------------------------------------------------------------------
// Gravacao
// -----------------------------------------------------------------------------

interface Alvo {
  habitId: string;
  valor: number;
  unidade: string;
}

async function gravar(
  env: Env,
  chatId: string,
  item: habitos.ItemMenu,
  alvos: Alvo[],
  ctx: { chaveBase: string; editar?: Callback; nota?: string | null }
): Promise<void> {
  if (item.log_mode === "check") {
    const p = partesLocais(agoraSeg(), env.TIMEZONE);
    const ja = await db.eventoDoDia(env, item.id, p.data);
    if (ja) {
      const h = horaLocal(ja.occurred_at, env.TIMEZONE);
      const msg = `? ${item.label}\nJ? registrado hoje ?s ${h}.`;
      if (ctx.editar) {
        await tg.responderCallback(env, ctx.editar.id, `j? registrado ?s ${h}`);
        if (ctx.editar.message) await tg.editar(env, chatId, ctx.editar.message.message_id, msg);
      } else {
        await tg.enviar(env, chatId, msg);
      }
      return;
    }
    const criado = await db.inserirEvento(env, {
      habitId: item.id,
      valor: 1,
      origem: "telegram",
      chave: `check:${item.id}:${p.data}`,
      nota: ctx.nota ?? null,
    });
    if (!criado) {
      const ja2 = await db.eventoDoDia(env, item.id, p.data);
      const h = ja2 ? horaLocal(ja2.occurred_at, env.TIMEZONE) : `${String(p.hora).padStart(2,"0")}:${String(p.minuto).padStart(2,"0")}`;
      const msg = `? ${item.label}\nJ? registrado hoje ?s ${h}.`;
      if (ctx.editar) {
        await tg.responderCallback(env, ctx.editar.id, `j? registrado ?s ${h}`);
        if (ctx.editar.message) await tg.editar(env, chatId, ctx.editar.message.message_id, msg);
      } else {
        await tg.enviar(env, chatId, msg);
      }
      return;
    }
    await db.limparPendente(env, chatId);
    const data = p.data;
    const texto = await textoRegistro(env, item, [{ habitId: item.id, valor: 1, unidade: item.unit }], data, ctx.nota ?? null);
    if (ctx.editar?.message) {
      await tg.editar(env, chatId, ctx.editar.message.message_id, texto);
    } else {
      await tg.enviar(env, chatId, texto);
    }
    return;
  }

  const sessao = alvos.length > 1 ? novoId("ses") : null;
  const eventos: db.NovoEvento[] = alvos.map((a) => ({
    habitId: a.habitId,
    valor: a.valor,
    origem: "telegram",
    // Em sessao de par a chave precisa ser distinta por unidade.
    chave: alvos.length > 1 ? `${ctx.chaveBase}:${a.unidade}` : ctx.chaveBase,
    sessaoId: sessao,
    nota: ctx.nota ?? null,
  }));

  const criados = await db.inserirSessao(env, eventos);
  if (!criados) {
    if (ctx.editar) {
      await tg.responderCallback(env, ctx.editar.id, "j? registrado");
      if (ctx.editar.message) {
        await tg.editar(
          env,
          chatId,
          ctx.editar.message.message_id,
          "Esse registro j? tinha sido anotado."
        );
      }
    } else {
      await tg.enviar(env, chatId, "Esse registro j? tinha sido anotado.");
    }
    return;
  }

  await db.limparPendente(env, chatId);

  const data = partesLocais(agoraSeg(), env.TIMEZONE).data;
  const texto = await textoRegistro(env, item, alvos, data, ctx.nota ?? null);
  const teclado = item.id === "water" ? tecladoDose() : undefined;

  if (ctx.editar?.message) {
    await tg.editar(env, chatId, ctx.editar.message.message_id, texto, teclado);
  } else {
    await tg.enviar(env, chatId, texto, teclado);
  }
}

async function textoRegistro(
  env: Env,
  item: habitos.ItemMenu,
  alvos: Alvo[],
  data: string,
  nota?: string | null
): Promise<string> {
  const partes = alvos
    .slice()
    .sort((a, b) => (a.unidade === "km" ? -1 : 0) - (b.unidade === "km" ? -1 : 0))
    .map((a) => `${formatar(a.valor)} ${a.unidade}`);
  const sufixo = nota ? ` — ${nota}` : "";

  if (item.id === "water") {
    const p = partesLocais(agoraSeg(), env.TIMEZONE);
    const total = await db.totalHoje(env, "water", p.data);
    const alvo = Number(env.WATER_TARGET);
    const pct = alvo > 0 ? Math.round((total / alvo) * 100) : 0;
    return `💧 +${alvos[0].valor} ml · hoje ${total} / ${alvo} ml (${pct}%)${sufixo}`;
  }

  if (item.log_mode === "check") {
    const p = partesLocais(agoraSeg(), env.TIMEZONE);
    const h = `${String(p.hora).padStart(2,"0")}:${String(p.minuto).padStart(2,"0")}`;
    let cabeca = `? ${item.label}\nRegistrado hoje ?s ${h}.${sufixo}`;
    const linha = (await habitos.progresso(env, data)).find((l) => l.item.id === item.id);
    if (linha?.meta?.modo === "days") {
      cabeca += `\nSemana: ${formatar(linha.meta_feita)} de ${formatar(linha.meta.valor)} dias`;
    }
    return cabeca;
  }

  if (item.log_mode === "set" && !item.filhos.length) {
    const p = partesLocais(agoraSeg(), env.TIMEZONE);
    const eventos = await env.DB.prepare(
      `select value from event where habit_id=? and local_date=? and deleted_at is null order by rowid asc`
    ).bind(item.id, p.data).all<{ value: number }>();
    const vals = eventos.results.map((r) => Number(r.value));
    const grupos = new Map<string, { v: number; n: number }>();
    const ordem: string[] = [];
    for (const v of vals) { const k = String(v); if (!grupos.has(k)) { grupos.set(k, { v, n: 0 }); ordem.push(k); } grupos.get(k)!.n++; }
    const resumo = ordem.map((k) => { const g = grupos.get(k)!; return `${g.n} × ${formatar(g.v)}`; }).join(" + ");
    const total = vals.length;
    const sNome = total === 1 ? "série" : "séries";
    let cabeca = `✅ ${item.emoji ?? "🏋️"} ${item.label}: série de ${formatar(alvos[0].valor)} ${item.unit}${sufixo}`;
    cabeca += `\nHoje: ${resumo} · ${total} ${sNome}`;
    const linha = (await habitos.progresso(env, data)).find((l) => l.item.id === item.id);
    if (linha?.meta?.modo === "days") {
      cabeca += `\nSemana: ${formatar(linha.meta_feita)} de ${formatar(linha.meta.valor)} dias`;
    }
    return cabeca;
  }

  const cabeca = `✅ ${item.emoji ?? "📌"} ${item.label}: ${partes.join(" + ")}${sufixo}`;
  const linha = (await habitos.progresso(env, data)).find((l) => l.item.id === item.id);
  if (!linha) return cabeca;

  if (linha.meta?.modo === "sessions" || linha.meta?.modo === "days") {
    const unidade = linha.meta.modo === "sessions" ? "sessões" : "dias";
    return `${cabeca}\nEsta semana: ${formatar(linha.meta_feita)} de ${formatar(
      linha.meta.valor
    )} ${unidade}`;
  }
  if (linha.meta?.periodo === "day") {
    return `${cabeca}\nHoje: ${formatar(linha.valores[0].hoje)} / ${formatar(
      linha.meta.valor
    )} ${item.unit}`;
  }
  return `${cabeca}\nHoje: ${formatar(linha.valores[0].hoje)} ${item.unit}`;
}

// -----------------------------------------------------------------------------
// Atalhos /correr, /ler, /meditar, /agua, /pedalar
// -----------------------------------------------------------------------------

/**
 * Trata `/alias ...`. Devolve false quando a palavra nao e um habito, para o
 * chamador seguir com os comandos fixos.
 */
export async function atalho(
  env: Env,
  chatId: string,
  texto: string,
  messageId: number
): Promise<boolean> {
  const m = /^\/([a-z0-9_]+)\b\s*(.*)$/i.exec(texto);
  if (!m) return false;

  const h = await habitos.resolver(env, m[1]);
  if (!h) return false;

  if (!h.active) {
    await tg.enviar(env, chatId, `O hábito ${h.label} está desativado.`);
    return true;
  }

  const item = (await habitos.menu(env)).find((i) => i.id === h.id);
  if (!item) {
    await tg.enviar(env, chatId, `O hábito ${h.label} está desativado.`);
    return true;
  }

  const resto = m[2].trim();

  if (item.id === "water") {
    if (!resto) {
      const p = partesLocais(agoraSeg(), env.TIMEZONE);
      const total = await db.totalHoje(env, "water", p.data);
      const alvo = Number(env.WATER_TARGET);
      await tg.enviar(env, chatId, textoAgua(total, alvo), tecladoDose());
      return true;
    }
    await interpretar(env, chatId, item, resto, { messageId });
    return true;
  }

  if (item.log_mode === "check") {
    const n = resto.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (!n || n === "sim" || n === "1" || n === "s" || n === "ok") {
      await gravar(env, chatId, item, [{ habitId: item.id, valor: 1, unidade: item.unit }], { chaveBase: `tg:msg:${messageId}` });
      return true;
    }
    if (n === "nao" || n === "2" || n === "n") {
      await tg.enviar(env, chatId, `Ok, ${item.label} n?o registrado.`);
      return true;
    }
    await gravar(env, chatId, item, [{ habitId: item.id, valor: 1, unidade: item.unit }], { chaveBase: `tg:msg:${messageId}` });
    return true;
  }

  if (!resto) {
    await pedirValor(env, chatId, item);
    return true;
  }

  await interpretar(env, chatId, item, resto, { messageId });
  return true;
}
