/**
 * Tela do PWA. Sem framework: um arquivo, DOM na mao.
 *
 * O token nunca fica aqui. O login troca o token por um cookie HttpOnly e
 * todas as chamadas usam `credentials: "same-origin"`.
 */

const $ = (seletor) => document.querySelector(seletor);

const estado = {
  tz: "America/Sao_Paulo",
  reportSlot: "22:00",
  aguaMeta: null,
  ocupado: false,
  semanaCarregada: false,
  progressoCarregada: false,
  hoje: null,
  habitos: [],
  lembretes: [],
  stats: null,
  statsHabito: null,
  diaDetalhe: null,
  treinos: [],
  treinoDetalhe: null,
  monitor: {
    ativo: false,
    status: "",
    erro: "",
    pontos: 0,
    distanciaM: 0,
    duracaoSec: 0,
    resultado: null,
    habitId: null,
    ultimoCheckpoint: 0,
    pendenteRecuperacao: false,
  },
  peso: null,
  pesoPeriodo: "8s",
  calMes: (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  })(),
  verAno: false,
  rastreador: null,
  timerMonitor: null,
  wakeLock: null,
};

const numero = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });
const HABITOS_FIXOS = new Set(["water", "run_min"]);
const CHAVE_TRENO_EM_ANDAMENTO = "treino_em_andamento";
const CHECKPOINT_MS = 10000;
const RAIO_RETORNO_M = 150;

function ehHabitoFixo(h) {
  if (!h) return false;
  return (
    HABITOS_FIXOS.has(h.id) ||
    h.medida === true ||
    h.kind === "medida" ||
    h.alias === "peso"
  );
}

function fmt(v) {
  const n = Number(v);
  return Number.isFinite(n) ? numero.format(n) : "0";
}

function esc(texto) {
  return String(texto ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);
}

function diaNumero(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return Math.floor(Date.now() / 86400000);
  return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
}

function emojiDoHabito(h) {
  const salvo = String(h?.emoji ?? "").trim();
  if (salvo && salvo !== "." && salvo !== "•") return salvo;
  return h?.log_mode === "check" || h?.inativo ? "❓" : "🎯";
}

function iconeHabitHtml(item, extraClass = "") {
  const emoji = emojiDoHabito(item);
  return `<span class="emoji ${extraClass}" aria-hidden="true">${esc(emoji)}</span>`;
}

function hora(epoch) {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: estado.tz,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(epoch * 1000));
}

function dataLonga(iso) {
  try {
    const s = new Intl.DateTimeFormat("pt-BR", {
      timeZone: estado.tz,
      weekday: "long",
      day: "2-digit",
      month: "2-digit",
    }).format(new Date(`${iso}T12:00:00Z`));
    return s.charAt(0).toLowerCase() + s.slice(1);
  } catch {
    return iso;
  }
}

/** "Pedal (min)" -> "Pedal". */
function rotulo(label) {
  const m = /^(.+?)\s*\([^)]*\)\s*$/.exec(String(label ?? ""));
  return m ? m[1].trim() : String(label ?? "");
}

async function api(caminho, opcoes = {}) {
  const r = await fetch(caminho, {
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    ...opcoes,
  });

  let corpo = {};
  try {
    corpo = await r.json();
  } catch {
    // resposta sem corpo tambem e resposta
  }

  if (r.status === 401) {
    mostrarLogin();
    throw new Error("nao autorizado");
  }
  if (!r.ok) throw new Error(corpo.erro || `erro ${r.status}`);
  return corpo;
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

function mostrarLogin() {
  $("#app").hidden = true;
  $("#login").hidden = false;
  const campo = $("#token");
  if (campo) setTimeout(() => campo.focus(), 50);
}

function mostrarApp() {
  $("#login").hidden = true;
  $("#app").hidden = false;
}

$("#form-login").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const campo = $("#token");
  const botao = ev.submitter ?? ev.target.querySelector("button[type=submit]");
  const erro = $("#login-erro");
  const token = campo.value.trim();
  if (!token) return;

  botao.disabled = true;
  erro.textContent = "";
  try {
    await api("/api/login", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
    campo.value = "";
    mostrarApp();
    await carregarTudo();
  } catch (e) {
    erro.textContent =
      e.message === "nao autorizado" ? "Token inválido." : e.message;
  } finally {
    botao.disabled = false;
  }
});

$("#sair").addEventListener("click", async () => {
  try {
    await api("/api/logout", { method: "POST", body: "{}" });
  } catch {
    // sair sempre funciona, mesmo sem rede
  }
  mostrarLogin();
});

// ---------------------------------------------------------------------------
// Abas
// ---------------------------------------------------------------------------

const abas = [...document.querySelectorAll("[data-aba]")];
for (const botao of abas) {
  botao.addEventListener("click", async () => {
    for (const b of abas) {
      const ativa = b === botao;
      b.setAttribute("aria-selected", String(ativa));
      $(`#aba-${b.dataset.aba}`).hidden = !ativa;
    }
    if (botao.dataset.aba === "semana") await carregarSemana();
    if (botao.dataset.aba === "progresso") await carregarProgresso();
    if (botao.dataset.aba === "ajustes") renderAjustes();
  });
}

$("#atualizar").addEventListener("click", () => carregarTudo());

// ---------------------------------------------------------------------------
// Dados
// ---------------------------------------------------------------------------

async function carregarTudo() {
  try {
    const config = await api("/api/config");
    estado.tz = config.timezone || estado.tz;
    estado.reportSlot = config.report_slot || "22:00";
    estado.aguaMeta = config.water_target ?? null;

    await Promise.all([carregarHoje(), carregarLembretes(), carregarHabitos(), carregarPeso()]);
    renderAjustes();
    estado.semanaCarregada = false;
    estado.progressoCarregada = false;
  } catch (e) {
    aviso(e.message, "erro");
  }
}

async function carregarHoje() {
  const dados = await api("/api/hoje");
  estado.hoje = dados;
  $("#titulo-data").textContent = "Hoje";
  $("#subtitulo").textContent = dataLonga(dados.data);
  renderHoje(dados);
}

async function carregarSemana() {
  if (estado.semanaCarregada) return;
  const dados = await api("/api/semana");
  renderSemana(dados);
  estado.semanaCarregada = true;
}

async function carregarLembretes() {
  const dados = await api("/api/lembretes");
  estado.lembretes = dados.lembretes ?? [];
}

async function carregarHabitos() {
  const dados = await api("/api/habitos");
  estado.habitos = dados.habitos ?? [];
}

async function carregarPeso() {
  estado.peso = await api("/api/peso");
}

async function carregarProgresso(forcar = false) {
  if (estado.progressoCarregada && !forcar) return;
  const [dados, dadosTreinos] = await Promise.all([
    api("/api/stats?days=365"),
    api("/api/treinos?days=365"),
  ]);
  estado.stats = dados;
  estado.treinos = dadosTreinos.treinos ?? [];

  const ativos = dados.habitos ?? [];
  let atual = estado.statsHabito;
  if (!(atual && ativos.some((h) => h.id === atual))) {
    atual = ativos[0]?.id ?? null;
  }
  estado.statsHabito = atual;

  const seletor = $("#seletor-habito");
  seletor.innerHTML = ativos
    .map(
      (h) =>
        `<option value="${esc(h.id)}"${h.id === atual ? " selected" : ""}>${esc(
          `${emojiDoHabito(h)} ${h.label}${h.inativo ? " (inativa)" : ""}`
        )}</option>`
    )
    .join("");
  seletor.disabled = !ativos.length;

  renderProgresso();
  estado.progressoCarregada = true;
}

async function recarregarAjustes() {
  await Promise.all([carregarHabitos(), carregarLembretes(), carregarHoje()]);
  renderAjustes();
  estado.semanaCarregada = false;
  estado.progressoCarregada = false;
}

// ---------------------------------------------------------------------------
// Render: hoje
// ---------------------------------------------------------------------------

function placar(linha) {
  const meta = linha.meta;
  if (!meta) return null;
  if (meta.modo === "sessions" || meta.modo === "days") {
    const unidade = meta.modo === "sessions"
      ? (meta.valor === 1 ? "sessão" : "sessões")
      : (meta.valor === 1 ? "dia" : "dias");
    return `${fmt(linha.meta_feita)} de ${fmt(meta.valor)} ${unidade} esta semana`;
  }
  // Pergunta Sim/Nao e binaria do dia: "1 vez" / "0 vez" nao informa nada.
  if (linha.item.log_mode === "check") return null;
  const principal = linha.valores[0] ?? { hoje: 0, semana: 0 };
  const feito = meta.periodo === "week" ? principal.semana : principal.hoje;
  return `${fmt(feito)} / ${fmt(meta.valor)} ${linha.item.unit}`;
}

function percentual(linha) {
  const meta = linha.meta;
  if (!meta || meta.valor <= 0) return null;
  if (meta.modo === "sessions" || meta.modo === "days") {
    return Math.min(100, Math.round((linha.meta_feita / meta.valor) * 100));
  }
  const principal = linha.valores[0] ?? { hoje: 0, semana: 0 };
  const feito = meta.periodo === "week" ? principal.semana : principal.hoje;
  return Math.min(100, Math.round((feito / meta.valor) * 100));
}

function eventosDoHabitoHoje(habitId) {
  return (estado.hoje?.eventos ?? []).filter((e) => e.habit_id === habitId && !e.deleted_at);
}

/**
 * Sessao de Corrida criada pelo treino de GPS hoje, se houver.
 *
 * O Worker grava min (pai) e km (filho) com `session_id = ses_gps_<treino>`.
 * Devolve a sessao mais recente com o id do evento de km (para corrigir).
 */
function sessaoGpsHoje(item) {
  const porId = new Map([[item.id, item], ...(item.filhos ?? []).map((f) => [f.id, f])]);
  const eventos = [item, ...(item.filhos ?? [])].flatMap((f) => eventosDoHabitoHoje(f.id));

  const sessoes = new Map();
  for (const e of eventos) {
    if (!e.session_id || !String(e.session_id).startsWith("ses_gps_")) continue;
    const g = sessoes.get(e.session_id) ?? {
      sessao: e.session_id,
      quando: 0,
      km: 0,
      eventoKmId: null,
    };
    g.quando = Math.max(g.quando, Number(e.occurred_at) || 0);
    const hab = porId.get(e.habit_id);
    if (hab?.unit === "km") {
      g.km += Number(e.value) || 0;
      g.eventoKmId = e.id;
    }
    sessoes.set(e.session_id, g);
  }

  const lista = [...sessoes.values()].sort((a, b) => b.quando - a.quando);
  return lista[0] ?? null;
}

function agruparSeries(eventos) {
  const grupos = new Map();
  const ordem = [];
  for (const ev of eventos) {
    const v = Number(ev.value);
    if (!Number.isFinite(v)) continue;
    const k = String(v);
    if (!grupos.has(k)) { grupos.set(k, { v, n: 0 }); ordem.push(k); }
    grupos.get(k).n += 1;
  }
  return { grupos: ordem.map((k) => grupos.get(k)), total: eventos.length };
}

function resumoSeries(linha) {
  const evs = eventosDoHabitoHoje(linha.item.id);
  if (!evs.length) return "";
  const { grupos, total } = agruparSeries(evs);
  const partes = grupos.map((g) => `${g.n} × ${fmt(g.v)}`);
  const sNome = total === 1 ? "série" : "séries";
  return `${partes.join(" + ")} · ${total} ${sNome}`;
}

function ehPedal(item) {
  return (
    Boolean(item) &&
    (item.id === "bike_km" ||
      item.alias === "pedalar" ||
      /^pedal/i.test(item.label || ""))
  );
}

function detalheHoje(linha) {
  if (linha.item.log_mode === "set") return resumoSeries(linha);
  // Sim/Nao ja aparece no estado dos botoes; o contador "1 vez" poluia o card.
  if (linha.item.log_mode === "check") return "";
  if (ehPedal(linha.item)) {
    const evs = eventosDoHabitoHoje(linha.item.id);
    const km = Number(linha.valores?.[0]?.hoje) || 0;
    if (km <= 0 && !evs.length) return "";
    const sessoes = new Set(evs.map((e) => e.session_id || e.id)).size;
    const partes = [];
    if (km > 0) partes.push(`${fmt(km)} km`);
    if (sessoes > 0) partes.push(`${sessoes} ${sessoes === 1 ? "sessão" : "sessões"}`);
    return partes.join(" · ");
  }
  return linha.valores
    .filter((v) => Number(v.hoje) > 0)
    .map((v) => `${fmt(v.hoje)} ${v.unit}`)
    .join(" · ");
}

function cartao(linha) {
  const item = linha.item;
  if (item.medida) return cartaoPeso(linha);
  const pct = percentual(linha);
  const placarTxt = placar(linha);
  const detalhe = detalheHoje(linha);
  let acoes = "";
  if (item.kind === "pair" && item.filhos.length) {
    const partes = [item, ...item.filhos].map(
      (f) => `${fmt(f.default_value ?? 0)} ${f.unit}`
    );
    const gps = sessaoGpsHoje(item);
    if (ehCorrida(item)) {
      if (gps) {
        acoes = `<div class="sessao-gps">
          <span class="confirmado" role="status"><span aria-hidden="true">✅</span> GPS: ${fmt(gps.km)} km</span>
          <form class="outro" data-gps-edit="${esc(gps.eventoKmId ?? "")}">
            <input type="number" min="0.01" step="0.01" inputmode="decimal" value="${gps.km}"
                   aria-label="Corrigir a distância do GPS (km)" />
            <button class="botao-fantasma" type="submit" title="Salvar distância corrigida">salvar</button>
          </form>
          <span class="suave">hoje já conta na meta semanal</span>
        </div>`;
      } else {
        const kmPadrao = Number(kmAlvo(item)?.default_value) > 0 ? Number(kmAlvo(item).default_value) : 5;
        acoes = `<button class="botao" type="button" data-corrida="${esc(item.id)}" data-valor="${kmPadrao}">${fmt(
          kmPadrao
        )} km</button>
        <form class="outro" data-sessao-form="${esc(item.id)}">
          <input type="number" min="0.1" step="0.1" inputmode="decimal" placeholder="km"
                 aria-label="Distância da corrida em km" />
          <button class="botao-fantasma" type="submit" title="Registrar corrida com esta distância">+</button>
        </form>`;
      }
    } else {
      acoes = `<button class="botao" type="button" data-sessao="${esc(item.id)}">Sessão (${esc(
        partes.join(" · ")
      )})</button>`;
    }
  } else if (item.log_mode === "set") {
    const presets = Array.isArray(item.rep_presets) ? item.rep_presets : [10, 12, 15, 20];
    const evs = eventosDoHabitoHoje(item.id);
    const ultimo = evs.length ? Number(evs[evs.length - 1].value) : (Number(item.default_value) > 0 ? Number(item.default_value) : null);
    acoes = presets.map((v) => {
      const cls = ultimo !== null && Number(v) === Number(ultimo) ? " botao botao-ultimo" : "botao";
      return `<button class="${cls}" type="button" data-add="${esc(item.id)}" data-valor="${v}" aria-label="Série de ${fmt(v)} ${esc(item.unit)}">${fmt(v)}</button>`;
    }).join("");
    acoes += `<form class="outro" data-add-form="${esc(item.id)}">
      <input type="number" min="1" step="1" inputmode="numeric" placeholder="outro"
             aria-label="Outro valor para ${esc(item.label)}" />
      <button class="botao-fantasma" type="submit" title="Adicionar série">+</button>
    </form>`;
  } else if (item.log_mode === "check") {
    const evs = eventosDoHabitoHoje(item.id);
    const naoHoje = evs.some((e) => e.resposta === "nao");
    const feito = (linha.valores?.[0]?.hoje ?? 0) > 0 || linha.bateu;
    if (naoHoje || feito) {
      // Respondida: os dois botoes continuam visiveis. O escolhido fica em
      // destaque; o outro fica apagado e desabilitado (a resposta do dia trava).
      const sim = feito && !naoHoje;
      acoes = `<button class="botao${sim ? " botao-respondido" : ""}" type="button" disabled aria-pressed="${sim}">
          <span aria-hidden="true">${sim ? "✅ " : ""}</span>Sim</button>
        <button class="botao botao-nao${naoHoje ? " botao-respondido" : ""}" type="button" disabled aria-pressed="${naoHoje}">
          <span aria-hidden="true">${naoHoje ? "❌ " : ""}</span>Não</button>`;
    } else {
      acoes = `<button class="botao" type="button" data-add="${esc(item.id)}" data-valor="1">Sim</button>
        <button class="botao botao-nao" type="button" data-add="${esc(item.id)}" data-valor="1" data-resposta="nao">Não</button>`;
    }
  } else if (ehPedal(item)) {
    acoes = `<form class="outro form-pedal-km" data-add-form="${esc(item.id)}">
      <input type="number" min="0.1" step="any" inputmode="decimal" placeholder="km"
             aria-label="Quilômetros pedalados" />
      <button class="botao" type="submit">KM</button>
    </form>`;
  } else {
    const padrao = Number(item.default_value) > 0 ? Number(item.default_value) : 1;
    const valores = [...new Set([padrao, padrao * 2])];
    acoes = valores
      .map(
        (v) =>
          `<button class="botao" type="button" data-add="${esc(item.id)}" data-valor="${v}">+${fmt(
            v
          )} ${esc(item.unit)}</button>`
      )
      .join("");
    acoes += `<form class="outro" data-add-form="${esc(item.id)}">
      <input type="number" min="0.1" step="any" inputmode="decimal" placeholder="outro"
             aria-label="Outro valor para ${esc(item.label)}" />
      <button class="botao-fantasma" type="submit" title="Adicionar">+</button>
    </form>`;
  }

  const linhaPlacar = placarTxt ?? detalhe;
  const seloMeta = "";

  return `<article class="cartao-habito${linha.bateu ? " bateu" : ""}" data-habit-card="${esc(item.id)}" data-bateu="${linha.bateu ? "1" : "0"}">
    <header>
      ${iconeHabitHtml(item)}
      <div class="rotulo">
        <h3>${esc(item.label)}</h3>
        ${linhaPlacar ? `<p class="placar">${esc(linhaPlacar)}</p>` : ""}
        ${placarTxt && detalhe ? `<p class="suave detalhe">${esc(detalhe)}</p>` : ""}
      </div>
      ${pct !== null ? `<span class="selo">${seloMeta}${pct}%</span>` : ""}
    </header>
    ${
      pct !== null
        ? `<div class="barra" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>`
        : ""
    }
    <div class="acoes">${acoes}</div>
    <div class="nota-bloco">
      <button type="button" class="nota-toggle" data-nota-toggle="${esc(item.id)}" aria-expanded="false">▸ nota</button>
      <input class="nota-input" data-nota="${esc(item.id)}" type="text" maxlength="500" placeholder="Título / nota (opcional)" hidden />
    </div>
  </article>`;
}

function fmtPeso(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "0,0";
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

function dataHojeIso() {
  if (estado.hoje?.data) return estado.hoje.data;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: estado.tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function diasDesde(iso) {
  return diaNumero(dataHojeIso()) - diaNumero(iso);
}

/** Chave da semana ISO (segunda a domingo) de uma data YYYY-MM-DD. */
function semanaIsoDe(iso) {
  const [a, m, d] = String(iso).split("-").map(Number);
  const data = new Date(Date.UTC(a, m - 1, d));
  const dow = (data.getUTCDay() + 6) % 7;
  data.setUTCDate(data.getUTCDate() - dow + 3);
  const ano = data.getUTCFullYear();
  const primeira = new Date(Date.UTC(ano, 0, 4));
  const offset = (primeira.getUTCDay() + 6) % 7;
  primeira.setUTCDate(primeira.getUTCDate() - offset + 3);
  const semana = 1 + Math.round((data.getTime() - primeira.getTime()) / (7 * 86400000));
  return `${ano}-W${String(semana).padStart(2, "0")}`;
}

/** +0,3 / −0,6 (sinal de menos tipografico). */
function formatarVariacao(delta) {
  const d = Math.round(Number(delta) * 10) / 10;
  if (!Number.isFinite(d) || d === 0) return "0,0";
  return (d > 0 ? "+" : "−") + fmtPeso(Math.abs(d));
}

/** 1=segunda ... 7=domingo. */
function diaDaSemanaDe(iso) {
  return ((new Date(`${iso}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
}

function cartaoPeso(linha) {
  const item = linha.item;
  const hoje = dataHojeIso();
  const leituras = estado.peso?.leituras ?? [];
  const ultima = leituras[leituras.length - 1] ?? null;
  const semanaHoje = semanaIsoDe(hoje);
  const pesouSemana = leituras.some((l) => semanaIsoDe(l.data) === semanaHoje);

  let status = "Nenhum registro ainda";
  if (ultima) {
    const dias = diasDesde(ultima.data);
    const quando = dias <= 0 ? "hoje" : dias === 1 ? "há 1 dia" : `há ${dias} dias`;
    status = `Último registro: ${fmtPeso(ultima.valor)} kg, ${quando}`;
  }
  const semanaTxt = pesouSemana ? "Pesagem desta semana: feita" : "Sem pesagem nesta semana";
  const sugerido =
    estado.peso?.dia_sugerido &&
    diaDaSemanaDe(hoje) === Number(estado.peso.dia_sugerido);

  return `<article class="cartao-habito cartao-peso${sugerido ? " sugerido" : ""}" data-habit-card="${esc(item.id)}" data-bateu="0">
    <header>
      <span class="emoji" aria-hidden="true">⚖️</span>
      <div class="rotulo">
        <h3>${esc(item.label)}</h3>
        <p class="placar">${esc(status)}</p>
        <p class="suave detalhe">${esc(semanaTxt)}</p>
      </div>
    </header>
    ${sugerido ? `<p class="peso-sugerido">Hoje é o dia sugerido para se pesar.</p>` : ""}
    <form class="peso-form" data-peso-form="${esc(item.id)}">
      <input type="text" inputmode="decimal" autocomplete="off" data-peso-valor
             placeholder="kg" aria-label="Peso em kg" />
      <input type="date" data-peso-data max="${hoje}" aria-label="Data da pesagem (opcional)" />
      <button class="botao" type="submit">Registrar</button>
    </form>
    <p class="suave peso-apoio">${ultima ? `Último: ${fmtPeso(ultima.valor)} kg · ` : ""}Digite em kg (ex.: 82,4)</p>
  </article>`;
}

function mt() {
  return window.MonitorTreino;
}

function cartaoMonitor() {
  const m = estado.monitor;
  const ativo = Boolean(m.ativo);
  const resultado = m.resultado;
  const status = m.erro || m.status || "Pronto para começar.";
  const mostrarNumeros = ativo || Boolean(resultado);
  const duracao = mt()?.formatarDuracao(ativo ? m.duracaoSec : resultado?.duration_sec ?? 0) ?? "0:00";
  const distancia = mt()?.formatarDistanciaKm(ativo ? m.distanciaM : resultado?.distance_m ?? 0) ?? "0,00";
  const ritmo = mt()?.formatarRitmo(
    mt()?.ritmoSegPorKm(
      ativo ? m.duracaoSec : resultado?.duration_sec ?? 0,
      ativo ? m.distanciaM : resultado?.distance_m ?? 0
    )
  ) ?? "—";
  // Depois de finalizar, o resumo fica na tela: o botao precisa dizer que o
  // proximo toque comeca do zero, e nao que reaproveita aqueles numeros.
  const rotuloBotao = ativo ? "Finalizar" : resultado ? "Iniciar nova corrida" : "Iniciar";

  return `<article class="cartao-habito cartao-monitor${ativo ? " monitorando" : ""}" id="cartao-monitor">
    <header>
      <span class="emoji" aria-hidden="true">🏃</span>
      <div class="rotulo">
        <h3>Monitorar corrida/caminhada!</h3>
        <p class="placar" id="monitor-status">${esc(status)}</p>
      </div>
    </header>
    ${
      mostrarNumeros
        ? `<div class="monitor-numeros">
            <div class="monitor-num"><span class="monitor-valor" id="monitor-tempo">${esc(duracao)}</span><span class="monitor-rotulo">tempo</span></div>
            <div class="monitor-num"><span class="monitor-valor" id="monitor-distancia"><span id="monitor-distancia-valor">${esc(distancia)}</span><span class="monitor-unidade"> km</span></span><span class="monitor-rotulo">distância</span></div>
            <div class="monitor-num"><span class="monitor-valor" id="monitor-ritmo">${esc(ritmo)}</span><span class="monitor-rotulo">min/km</span></div>
          </div>`
        : ""
    }
    <div class="acoes">
      <button class="botao${ativo ? " botao-finalizar" : ""}" type="button" id="monitor-btn"
              data-monitor="${ativo ? "finalizar" : "iniciar"}">${rotuloBotao}</button>
    </div>
  </article>`;
}

function renderHoje(dados) {
  const lista = [...(dados.habitos ?? [])].sort((a,b) => {
    const ac = a.item?.log_mode === "check" ? 0 : 1;
    const bc = b.item?.log_mode === "check" ? 0 : 1;
    return ac - bc;
  });
  const checks = lista.filter((l) => l.item?.log_mode === "check");
  const normais = lista.filter((l) => l.item?.log_mode !== "check");
  const blocos = [
    ...checks.map(cartao),
    cartaoMonitor(),
    ...normais.map(cartao),
  ];
  // Convite discreto: com apenas os 3 hábitos fixos, sugere criar outro.
  const convite =
    lista.length <= 3
      ? `<article class="cartao-habito convite-habito">
           <span class="emoji" aria-hidden="true">➕</span>
           <div class="rotulo">
             <h3>Quer acompanhar outra coisa?</h3>
             <p class="suave">Crie um hábito em Ajustes.</p>
           </div>
           <div class="acoes">
             <button class="botao" type="button" data-ir-ajustes>Abrir Ajustes</button>
           </div>
         </article>`
      : "";
  $("#cartoes").innerHTML = [...blocos, convite].join("") || `<p class="suave vazio-estado">Nenhum hábito ativo.</p>`;
  renderEventos(dados.eventos ?? []);
}

function gruposDe(eventos) {
  const mapa = new Map();
  for (const e of eventos) {
    const chave = e.session_id || e.id;
    let grupo = mapa.get(chave);
    if (!grupo) {
      grupo = { chave, session_id: e.session_id, quando: e.occurred_at, itens: [] };
      mapa.set(chave, grupo);
    }
    grupo.itens.push(e);
    if (e.occurred_at > grupo.quando) grupo.quando = e.occurred_at;
  }
  return [...mapa.values()].sort((a, b) => b.quando - a.quando);
}

function descricaoGrupo(grupo) {
  const porRotulo = new Map();
  for (const e of grupo.itens) {
    const r = rotulo(e.label);
    if (!porRotulo.has(r)) porRotulo.set(r, []);
    porRotulo.get(r).push(e.resposta === "nao" ? "Não" : `${fmt(e.value)} ${e.unit}`);
  }
  const base = [...porRotulo]
    .map(([r, valores]) => `${r}: ${valores.join(" + ")}`)
    .join(" · ");
  const nota = (grupo.itens.find((e) => e.note)?.note || "").trim();
  return nota ? `${base} — ${nota}` : base;
}

function renderEventos(eventos) {
  const grupos = gruposDe(eventos);
  if (!grupos.length) {
    $("#eventos").innerHTML = `<li class="vazio suave">Nada registrado ainda hoje.</li>`;
    return;
  }

  $("#eventos").innerHTML = grupos
    .map((g) => {
      const descricao = descricaoGrupo(g);
      const alvo = g.session_id ? `s:${g.session_id}` : `e:${g.itens[0].id}`;
      return `<li class="evento">
        <span class="hora">${hora(g.quando)}</span>
        <span class="descricao">${esc(descricao)}</span>
        <button class="remover" type="button" data-remover="${esc(alvo)}"
                title="Apagar registro" aria-label="Apagar ${esc(descricao)}">×</button>
      </li>`;
    })
    .join("");
}

// ---------------------------------------------------------------------------
// Monitor de corrida/caminhada
// ---------------------------------------------------------------------------

function atualizarMonitorDom() {
  const m = estado.monitor;
  const status = document.getElementById("monitor-status");
  if (status) status.textContent = m.erro || m.status || "Pronto para começar.";

  const tempo = document.getElementById("monitor-tempo");
  if (tempo) tempo.textContent = mt()?.formatarDuracao(m.duracaoSec) ?? "0:00";
  const distancia = document.getElementById("monitor-distancia-valor");
  if (distancia) {
    distancia.textContent = mt()?.formatarDistanciaKm(m.distanciaM) ?? "0,00";
  }
  const ritmo = document.getElementById("monitor-ritmo");
  if (ritmo) {
    ritmo.textContent = mt()?.formatarRitmo(mt()?.ritmoSegPorKm(m.duracaoSec, m.distanciaM)) ?? "—";
  }
  const btn = document.getElementById("monitor-btn");
  if (btn) {
    btn.dataset.monitor = m.ativo ? "finalizar" : "iniciar";
    btn.textContent = m.ativo ? "Finalizar" : m.resultado ? "Iniciar nova corrida" : "Iniciar";
    btn.classList.toggle("botao-finalizar", m.ativo);
  }
  const card = document.getElementById("cartao-monitor");
  if (card) card.classList.toggle("monitorando", m.ativo);
}

function iniciarTimerMonitor() {
  clearInterval(estado.timerMonitor);
  estado.timerMonitor = setInterval(() => {
    if (!estado.monitor.ativo) return;
    if (estado.rastreador) {
      estado.monitor.duracaoSec = estado.rastreador.duracaoSec();
    }
    if (Date.now() - (estado.monitor.ultimoCheckpoint || 0) >= CHECKPOINT_MS) {
      salvarCheckpoint();
    }
    atualizarMonitorDom();
  }, 1000);
}

async function pedirWakeLock() {
  try {
    if (!("wakeLock" in navigator) || estado.wakeLock) return;
    estado.wakeLock = await navigator.wakeLock.request("screen");
    estado.wakeLock.addEventListener("release", () => {
      estado.wakeLock = null;
    });
  } catch {
    // Sem Wake Lock (iOS/contexto inseguro): o monitor continua funcionando.
  }
}

async function liberarWakeLock() {
  try {
    await estado.wakeLock?.release();
  } catch {
    // ja liberado
  }
  estado.wakeLock = null;
}

// --- Rascunho continuo e recuperacao -----------------------------------------

function lerCheckpoint() {
  try {
    const bruto = localStorage.getItem(CHAVE_TRENO_EM_ANDAMENTO);
    if (!bruto) return null;
    const dados = JSON.parse(bruto);
    if (!dados || typeof dados !== "object") return null;
    if (!Array.isArray(dados.points)) dados.points = [];
    return dados;
  } catch {
    return null;
  }
}

function limparCheckpoint() {
  try {
    localStorage.removeItem(CHAVE_TRENO_EM_ANDAMENTO);
  } catch {
    // localStorage indisponivel
  }
  estado.monitor.ultimoCheckpoint = 0;
}

function distanciaDoCheckpoint(dados) {
  if (!dados) return 0;
  const exata = Number(dados.distanceM);
  const pontos = Array.isArray(dados.points) ? dados.points : [];
  const calculada = pontos.length >= 2 && mt() ? mt().distanciaTotal(pontos) : 0;
  if (Number.isFinite(exata) && exata > 0) return Math.max(exata, calculada);
  if (calculada > 0) return calculada;
  const km = Number(dados.distanceKm);
  return Number.isFinite(km) && km > 0 ? km * 1000 : 0;
}

/**
 * Fotografia do treino ativo no localStorage. Roda a cada ponto aceito, a
 * cada 10 s, em visibilitychange e em pagehide: se o navegador fechar ou
 * suspender, todos os pontos e trechos voltam na proxima abertura.
 */
function salvarCheckpoint() {
  const r = estado.rastreador;
  if (!r || !estado.monitor.ativo) return;
  const pontos = Array.isArray(r.pontos) ? r.pontos.map((p) => p.slice()) : [];
  const distanciaM = Math.max(
    Number(r.distanciaM) || 0,
    pontos.length >= 2 && mt() ? mt().distanciaTotal(pontos) : 0
  );
  const dados = {
    habitId: estado.monitor.habitId || "run_min",
    startTime: r.inicioMs,
    lastUpdateTime: Date.now(),
    distanceM: Math.round(distanciaM * 10) / 10,
    distanceKm: Math.round((distanciaM / 1000) * 100) / 100,
    points: pontos,
    startPoint: pontos[0] ?? null,
  };
  try {
    localStorage.setItem(CHAVE_TRENO_EM_ANDAMENTO, JSON.stringify(dados));
    estado.monitor.ultimoCheckpoint = dados.lastUpdateTime;
  } catch {
    // Sem espaco ou localStorage bloqueado: o treino segue em memoria.
  }
}

/** Posicao atual com timeout curto; resolve `null` se nao vier a tempo. */
function posicaoAtual(timeoutMs = 5000) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve(null);
      return;
    }
    let terminou = false;
    let timer = null;
    const encerrar = (valor) => {
      if (terminou) return;
      terminou = true;
      if (timer !== null) clearTimeout(timer);
      resolve(valor);
    };
    timer = setTimeout(() => encerrar(null), timeoutMs);
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        encerrar([
          pos.coords.latitude,
          pos.coords.longitude,
          Math.floor(pos.timestamp / 1000),
        ]),
      () => encerrar(null),
      { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs }
    );
  });
}

function fecharDialogoRetomar() {
  const dlg = document.getElementById("retomar-treino");
  if (!dlg) return;
  if (typeof dlg.close === "function") dlg.close();
  else dlg.removeAttribute("open");
}

function abrirDialogoRetomar(dados, perto) {
  const dlg = document.getElementById("retomar-treino");
  const alvo = document.getElementById("retomar-conteudo");
  if (!dlg || !alvo) return;

  const M = mt();
  const duracao = M?.formatarDuracao(
    (Number(dados.lastUpdateTime) - Number(dados.startTime)) / 1000
  ) ?? "0:00";
  const distancia = M?.formatarDistanciaKm(distanciaDoCheckpoint(dados)) ?? "0,00";
  const pontos = Array.isArray(dados.points) ? dados.points.length : 0;

  let texto;
  let botoes;
  if (perto === true) {
    texto =
      "Você parece estar de volta ao ponto de partida. Pode salvar o que já foi percorrido ou continuar de onde parou.";
    botoes = `
      <button class="botao" type="button" data-retomar="salvar">Salvar treino agora</button>
      <button class="botao-fantasma" type="button" data-retomar="continuar">Continuar correndo</button>
      <button class="botao-fantasma perigo" type="button" data-retomar="descartar">Descartar</button>`;
  } else if (perto === false) {
    texto =
      "Você ainda está longe do ponto de partida. Continue o treino ou salve o que já foi percorrido.";
    botoes = `
      <button class="botao" type="button" data-retomar="continuar">Continuar treino</button>
      <button class="botao-fantasma" type="button" data-retomar="salvar">Finalizar e salvar até aqui</button>
      <button class="botao-fantasma perigo" type="button" data-retomar="descartar">Descartar</button>`;
  } else {
    texto =
      "Não consegui confirmar sua posição atual. Você pode continuar, salvar o que já foi percorrido ou descartar.";
    botoes = `
      <button class="botao" type="button" data-retomar="continuar">Continuar treino</button>
      <button class="botao-fantasma" type="button" data-retomar="salvar">Salvar até aqui</button>
      <button class="botao-fantasma perigo" type="button" data-retomar="descartar">Descartar</button>`;
  }

  alvo.innerHTML = `
    <h2 id="retomar-titulo" class="titulo-secao">Treino interrompido</h2>
    <p>${esc(texto)}</p>
    <div class="stats retomar-stats">
      <div class="stat"><span class="stat-valor">${esc(duracao)}</span><span class="stat-rotulo">tempo salvo</span></div>
      <div class="stat"><span class="stat-valor">${esc(distancia)} km</span><span class="stat-rotulo">distância salva</span></div>
    </div>
    <p class="suave">${pontos} ponto${pontos === 1 ? "" : "s"} de GPS guardado${pontos === 1 ? "" : "s"}.</p>
    <div class="acoes">${botoes}</div>`;

  if (pontos < 2) {
    alvo.querySelectorAll('[data-retomar="salvar"]').forEach((b) => {
      b.disabled = true;
      b.title = "Poucos pontos para salvar";
    });
  }

  if (typeof dlg.showModal === "function") {
    if (!dlg.open) dlg.showModal();
  } else {
    dlg.setAttribute("open", "");
  }
}

async function enviarTreino(payload) {
  const dados = await api("/api/treinos", {
    method: "POST",
    body: JSON.stringify({
      started_at: payload.started_at,
      ended_at: payload.ended_at,
      coords: payload.coords,
    }),
  });
  return dados.treino;
}

async function salvarCheckpointAgora(dados) {
  const pontos = Array.isArray(dados.points) ? dados.points : [];
  if (pontos.length < 2) {
    aviso("Poucos pontos de GPS para salvar.", "erro");
    return;
  }

  fecharDialogoRetomar();
  const inicio = Math.floor(Number(dados.startTime) / 1000);
  const ultimoPontoSec = Number(pontos[pontos.length - 1]?.[2]) || 0;
  const fim = Math.max(Math.floor(Number(dados.lastUpdateTime) / 1000), ultimoPontoSec, inicio + 1);
  const t = await enviarTreino({ started_at: inicio, ended_at: fim, coords: pontos });
  limparCheckpoint();
  estado.monitor.pendenteRecuperacao = false;

  const m = estado.monitor;
  m.resultado = t;
  m.distanciaM = t.distance_m;
  m.duracaoSec = t.duration_sec;
  m.pontos = pontos.length;
  m.status = `Salvo · ${mt()?.formatarDistanciaKm(t.distance_m) ?? "0,00"} km · ${mt()?.formatarDuracao(t.duration_sec) ?? "0:00"}`;
  aviso(`Treino salvo: ${mt()?.formatarDistanciaKm(t.distance_m) ?? "0,00"} km.`);
  estado.progressoCarregada = false;
  await carregarHoje();
}

function descartarCheckpoint() {
  fecharDialogoRetomar();
  limparCheckpoint();
  estado.monitor.pendenteRecuperacao = false;
  aviso("Treino descartado.");
}

/** Na abertura do app: retoma o rascunho salvo, se houver. */
async function retomarTreinoSeHouver() {
  const dados = lerCheckpoint();
  if (!dados) {
    estado.monitor.pendenteRecuperacao = false;
    return;
  }

  estado.monitor.pendenteRecuperacao = true;
  let perto = null;
  const partida = Array.isArray(dados.startPoint) ? dados.startPoint : (dados.points[0] ?? null);
  if (partida && mt()) {
    const pos = await posicaoAtual(5000);
    if (pos) {
      const d = mt().distanciaEntre(partida, pos);
      if (Number.isFinite(d)) perto = d <= RAIO_RETORNO_M;
    }
  }
  // Se o usuario ja retomou ou descartou enquanto aguardava o GPS, nao reabre.
  if (estado.monitor.ativo || !lerCheckpoint()) return;
  abrirDialogoRetomar(lerCheckpoint() || dados, perto);
}

function iniciarMonitor(dados = null) {
  const M = mt();
  if (!M) {
    aviso("Monitor indisponível. Recarregue a página.", "erro");
    return;
  }
  if (estado.monitor.ativo) return;

  // Nunca sobrescreve um treino interrompido ainda nao decidido.
  if (!dados) {
    const salvo = lerCheckpoint();
    if (salvo) {
      estado.monitor.pendenteRecuperacao = true;
      abrirDialogoRetomar(salvo, null);
      return;
    }
  }

  const m = estado.monitor;
  const pontosSalvos =
    dados && Array.isArray(dados.points)
      ? dados.points.filter((p) => Array.isArray(p) && p.length >= 3).map((p) => p.slice())
      : [];
  const distanciaInicial = dados ? distanciaDoCheckpoint({ ...dados, points: pontosSalvos }) : 0;
  const inicioMs = dados && Number(dados.startTime) > 0 ? Number(dados.startTime) : Date.now();

  m.pendenteRecuperacao = false;
  m.ativo = true;
  m.erro = "";
  m.status = "Buscando GPS...";
  m.pontos = pontosSalvos.length;
  m.distanciaM = distanciaInicial;
  m.duracaoSec = dados ? Math.max(0, Math.round((Date.now() - inicioMs) / 1000)) : 0;
  m.resultado = null;
  m.habitId =
    dados?.habitId ||
    (estado.hoje?.habitos ?? []).find((l) => ehCorrida(l.item))?.item.id ||
    "run_min";

  const rastreador = new M.Rastreador({
    onStatus: (texto) => {
      estado.monitor.status = texto;
      atualizarMonitorDom();
    },
    onPonto: (resumo) => {
      estado.monitor.pontos = resumo.pontos;
      estado.monitor.distanciaM = resumo.distanciaM;
      estado.monitor.duracaoSec = resumo.duracaoSec;
      salvarCheckpoint();
      atualizarMonitorDom();
    },
    onErro: (mensagem) => {
      estado.monitor.erro = mensagem;
      atualizarMonitorDom();
      aviso(mensagem, "erro");
    },
  });

  estado.rastreador = rastreador;
  const semente = dados
    ? {
        pontos: pontosSalvos,
        distanciaM: distanciaInicial,
        inicioMs,
        gapFromPrevious: true,
      }
    : {};
  if (!rastreador.iniciar(semente)) {
    m.ativo = false;
    estado.rastreador = null;
    atualizarMonitorDom();
    return;
  }

  renderHoje(estado.hoje ?? {});
  salvarCheckpoint();
  pedirWakeLock();
  iniciarTimerMonitor();
  aviso(dados ? "Treino retomado." : "Monitor iniciado. Pode guardar o celular.", "ok");
}

async function finalizarMonitor() {
  const rastreador = estado.rastreador;
  if (!rastreador) return;

  const payload = rastreador.finalizar();
  estado.rastreador = null;
  clearInterval(estado.timerMonitor);
  estado.timerMonitor = null;
  await liberarWakeLock();

  const m = estado.monitor;
  m.ativo = false;

  if (!payload || payload.coords.length < 2) {
    m.status = "Sem trajeto";
    m.erro = "Nenhum ponto de GPS válido foi capturado. Nada foi salvo.";
    renderHoje(estado.hoje ?? {});
    aviso(m.erro, "erro");
    return;
  }

  m.duracaoSec = payload.duration_sec;
  m.distanciaM = payload.distance_m;
  m.pontos = payload.coords.length;
  m.status = "Salvando treino...";
  m.erro = "";
  renderHoje(estado.hoje ?? {});

  try {
    const t = await enviarTreino(payload);
    limparCheckpoint();
    m.resultado = t;
    m.distanciaM = t.distance_m;
    m.duracaoSec = t.duration_sec;
    m.status = `Salvo · ${mt()?.formatarDistanciaKm(t.distance_m) ?? "0,00"} km · ${mt()?.formatarDuracao(t.duration_sec) ?? "0:00"}`;
    aviso(`Treino salvo: ${mt()?.formatarDistanciaKm(t.distance_m) ?? "0,00"} km em ${mt()?.formatarDuracao(t.duration_sec) ?? "0:00"}.`);
    estado.progressoCarregada = false;
    await carregarHoje();
  } catch (e) {
    m.erro = e.message;
    m.status = "Treino não salvo";
    renderHoje(estado.hoje ?? {});
    if (e.message !== "nao autorizado") aviso(e.message, "erro");
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden" && estado.monitor.ativo) {
    salvarCheckpoint();
  }
  if (document.visibilityState === "visible" && estado.monitor.ativo) {
    pedirWakeLock();
  }
});

window.addEventListener("pagehide", () => {
  if (estado.monitor.ativo) salvarCheckpoint();
});

// ---------------------------------------------------------------------------
// Render: semana e lembretes
// ---------------------------------------------------------------------------

function formatarSemana(chave) {
  const m = /^(\d{4})-W(\d{1,2})$/.exec(String(chave ?? "").trim());
  if (!m) return String(chave ?? "");
  return `${m[1]} - Semana ${Number(m[2])}`;
}

const CHAVE_OCULTOS_SEMANA = "habitos.semana_ocultos";

function lerOcultosSemana() {
  try {
    const bruto = localStorage.getItem(CHAVE_OCULTOS_SEMANA);
    const lista = bruto ? JSON.parse(bruto) : [];
    return new Set(Array.isArray(lista) ? lista.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

function salvarOcultosSemana(conjunto) {
  try {
    localStorage.setItem(CHAVE_OCULTOS_SEMANA, JSON.stringify([...conjunto]));
  } catch {
    // armazenamento indisponivel
  }
}

function renderSemana(dados) {
  estado.semanaDados = dados;
  const temItens = Array.isArray(dados.itens) && dados.itens.length > 0;
  const periodo = window.SemanaImagem?.textoPeriodo
    ? window.SemanaImagem.textoPeriodo(dados)
    : formatarSemana(dados.semana);

  $("#semana").innerHTML = `
    <div class="semana-topo">
      <strong>${esc(periodo)}</strong>
    </div>
    <div class="texto-semana-linhas">${esc(dados.texto ?? "").replace(/\n/g, "<br />")}</div>
    <div class="semana-compartilhar">
      <button id="btn-compartilhar-semana" class="botao" type="button"${temItens ? "" : " disabled"}>
        Compartilhar resumo da semana
      </button>
      <p class="suave dica">Melhor compartilhar no domingo</p>
    </div>
  `;

  const btn = $("#btn-compartilhar-semana");
  if (btn) btn.addEventListener("click", () => abrirCompartilharSemana(dados));
}

function abrirCompartilharSemana(dados) {
  const dialog = $("#dialogo-compartilhar-semana");
  const container = $("#compartilhar-conteudo");
  if (!dialog || !container || !window.SemanaImagem) return;

  const itens = Array.isArray(dados?.itens) ? dados.itens : [];
  if (!itens.length) {
    avisar("Nenhum hábito disponível para compartilhar.", true);
    return;
  }

  const ocultos = lerOcultosSemana();
  const linhasHtml = itens
    .map((item) => {
      const temAtividade = (Number(item.dias) || 0) > 0 || (Number(item.dias_total) || 0) > 0;
      const marcado = temAtividade && !ocultos.has(item.id);
      const frase = window.SemanaImagem.fraseDoHabito(item);
      return `
        <label class="item-privacidade">
          <input type="checkbox" name="habito" value="${esc(item.id)}"${marcado ? " checked" : ""} />
          <span class="priv-emoji emoji" aria-hidden="true">${esc(item.emoji || "🎯")}</span>
          <span class="priv-texto">
            <strong>${esc(item.label)}</strong>
            <span class="suave">${esc(frase)}</span>
          </span>
        </label>
      `;
    })
    .join("");

  container.innerHTML = `
    <h2 id="compartilhar-titulo" class="titulo-secao">Compartilhar resumo da semana</h2>
    <p class="suave dica">Escolha quais hábitos aparecem na imagem. Os desmarcados ficam ocultos.</p>
    <div class="lista-privacidade">${linhasHtml}</div>
    <p class="suave dica">Melhor compartilhar no domingo</p>
    <div class="acoes-form acoes-privacidade">
      <button id="btn-gerar-png-semana" class="botao" type="button">Gerar imagem</button>
      <button id="btn-cancelar-png-semana" class="botao-fantasma" type="button">Cancelar</button>
    </div>
  `;

  const btnGerar = $("#btn-gerar-png-semana");
  const btnCancelar = $("#btn-cancelar-png-semana");
  const atualizarBotao = () => {
    const marcados = container.querySelectorAll('input[name="habito"]:checked').length;
    btnGerar.disabled = marcados === 0;
  };
  atualizarBotao();

  container.querySelectorAll('input[name="habito"]').forEach((chk) => {
    chk.addEventListener("change", atualizarBotao);
  });

  btnCancelar.addEventListener("click", () => {
    if (dialog.open) dialog.close();
  });

  btnGerar.addEventListener("click", async () => {
    const idsMarcados = new Set(
      [...container.querySelectorAll('input[name="habito"]:checked')].map((el) => el.value)
    );
    const selecionados = itens.filter((item) => idsMarcados.has(item.id));
    if (!selecionados.length) return;

    const novosOcultos = new Set(ocultos);
    for (const item of itens) {
      const temAtividade = (Number(item.dias) || 0) > 0 || (Number(item.dias_total) || 0) > 0;
      if (idsMarcados.has(item.id)) novosOcultos.delete(item.id);
      else if (temAtividade) novosOcultos.add(item.id);
    }
    salvarOcultosSemana(novosOcultos);

    const rotuloOriginal = btnGerar.textContent;
    btnGerar.disabled = true;
    btnGerar.textContent = "Gerando…";
    try {
      const resultado = await window.SemanaImagem.compartilhar(dados, selecionados);
      if (dialog.open) dialog.close();
      if (resultado === "baixado") {
        avisar("Imagem PNG salva no dispositivo.");
      } else if (resultado === "compartilhado") {
        avisar("Resumo compartilhado.");
      }
    } catch (err) {
      avisar(err?.message || "Não foi possível gerar a imagem.", true);
    } finally {
      btnGerar.textContent = rotuloOriginal;
      atualizarBotao();
    }
  });

  if (typeof dialog.showModal === "function") {
    dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
}

// ---------------------------------------------------------------------------
// Render: progresso (stats + heatmap)
// ---------------------------------------------------------------------------

function fmtDataCurta(iso) {
  const [, mes, dia] = String(iso).split("-");
  return `${dia}/${mes}`;
}

function habitoStats() {
  return (estado.stats?.habitos ?? []).find((h) => h.id === estado.statsHabito) ?? null;
}

/** Corrida e o habito fixo que tambem recebe os treinos de GPS. */
function ehCorrida(h) {
  return Boolean(h) && (h.id === "run_min" || /corrida/i.test(h.label || ""));
}

/** O habito de km do par (o proprio, se ele ja for km). */
function kmAlvo(item) {
  if (!item) return null;
  if (item.unit === "km") return item;
  return (item.filhos ?? []).find((f) => f.unit === "km") ?? null;
}

function treinosPorDia() {
  const mapa = new Map();
  for (const t of estado.treinos ?? []) {
    const lista = mapa.get(t.local_date) ?? [];
    lista.push(t);
    mapa.set(t.local_date, lista);
  }
  return mapa;
}

function valorDoDia(hab, dia) {
  return Number(dia.valores?.[hab.id] ?? 0);
}

function sessoesDoDia(hab, dia) {
  return Number(dia.sessoes?.[hab.id] ?? 0);
}

function nivelDia(hab, dia) {
  const valor = valorDoDia(hab, dia);
  const sessoes = sessoesDoDia(hab, dia);
  const meta = hab.meta;
  let pct = 0;

  if (!meta) {
    pct = valor > 0 || sessoes > 0 ? 100 : 0;
  } else if (meta.modo === "sessions") {
    const alvoDia = Math.max(1, Number(meta.valor) / 7);
    pct = (sessoes / alvoDia) * 100;
  } else if (meta.modo === "days") {
    pct = valor > 0 ? 100 : 0;
  } else if (meta.periodo === "week") {
    pct = (valor / Math.max(1, Number(meta.valor) / 7)) * 100;
  } else {
    pct = (valor / Math.max(1, Number(meta.valor))) * 100;
  }

  if (pct <= 0) return 0;
  if (pct < 50) return 1;
  if (pct < 100) return 2;
  if (pct < 150) return 3;
  return 4;
}

function tituloDia(hab, dia) {
  const valor = valorDoDia(hab, dia);
  const sessoes = sessoesDoDia(hab, dia);
  const partes = [fmtDataCurta(dia.data)];
  if (valor > 0) partes.push(`${fmt(valor)} ${hab.unit}`);
  if (sessoes > 0) partes.push(`${sessoes} ${sessoes === 1 ? "sessão" : "sessões"}`);
  if (valor <= 0 && sessoes <= 0) partes.push("sem registro");
  return partes.join(" · ");
}

function renderStatsHabito(hab) {
  const dias = estado.stats?.dias?.length ?? 0;
  const tiles = [];

  if (hab.meta?.modo === "sessions" || hab.meta?.modo === "days") {
    const unidade = hab.meta.modo === "sessions" ? "sessões" : "dias";
    tiles.push([`${fmt(hab.sessoes_semana)} / ${fmt(hab.meta.valor)}`, `${unidade} esta semana`]);
    tiles.push([fmt(hab.meta.modo === "sessions" ? hab.sessoes : hab.dias_na_meta), hab.meta.modo === "sessions" ? "sessões no período" : "dias com registro"]);
    tiles.push([fmt(hab.sequencia), "semanas na meta"]);
    tiles.push([`${hab.semanas_na_meta} / 4`, "das últimas 4 semanas"]);
  } else if (hab.meta?.periodo === "week") {
    tiles.push([`${fmt(hab.total)} ${hab.unit}`, "total no período"]);
    tiles.push([`${fmt(hab.meta.valor)} ${hab.unit}`, "meta por semana"]);
    tiles.push([fmt(hab.sequencia), "semanas na meta"]);
    tiles.push([`${hab.semanas_na_meta} / 4`, "das últimas 4 semanas"]);
  } else if (hab.meta) {
    tiles.push([`${fmt(hab.total)} ${hab.unit}`, "total no período"]);
    tiles.push([`${fmt(hab.meta.valor)} ${hab.unit}`, "meta por dia"]);
    tiles.push([`${hab.dias_na_meta} / ${dias}`, "dias na meta"]);
    tiles.push([fmt(hab.sequencia), `sequência (recorde ${fmt(hab.recorde)})`]);
  } else {
    tiles.push([`${fmt(hab.total)} ${hab.unit}`, "total no período"]);
    tiles.push([`${hab.dias_na_meta} / ${dias}`, "dias com registro"]);
    tiles.push([fmt(hab.sequencia), `sequência (recorde ${fmt(hab.recorde)})`]);
  }

  $("#stats-habito").innerHTML = tiles
    .map(
      ([valor, rotulo]) =>
        `<div class="stat"><span class="stat-valor">${esc(valor)}</span><span class="stat-rotulo">${esc(
          rotulo
        )}</span></div>`
    )
    .join("");
}

function renderHeatmap(hab) {
  const mapa = new Map((estado.stats?.dias ?? []).map((d) => [d.data, d]));
  const treinos = ehCorrida(hab) ? treinosPorDia() : new Map();

  const celula = (data) => {
    const dia = mapa.get(data) ?? { data, valores: {}, sessoes: {} };
    const lista = treinos.get(data) ?? [];
    const distancia = lista.reduce((s, t) => s + Number(t.distance_m || 0), 0);
    const nivel = Math.max(nivelDia(hab, dia), lista.length ? 4 : 0);
    const partes = [tituloDia(hab, dia)];
    if (lista.length) partes.push(`🏃 ${fmt(distancia / 1000)} km no GPS`);
    const titulo = partes.join(" · ");
    const treinoId = lista[0]?.id;
    return `<button type="button" class="dia nivel-${nivel}" data-data="${esc(data)}" data-dia="${Number(
      data.slice(-2)
    )}"${treinoId ? ` data-treino="${esc(treinoId)}"` : ""} title="${esc(titulo)}" aria-label="${esc(
      titulo
    )}"></button>`;
  };

  const ym = mesAtual();
  $("#heatmap").innerHTML = `
    ${topoCalendario(ym, [0, 1, 2, 3, 4])}
    ${navCalendario(ym)}
    ${
      estado.verAno
        ? gradeAno(ym.slice(0, 4), celula)
        : cabecalhoSemana() + gradeMes(datasDoMes(ym), celula)
    }`;
}

function datasDoMes(ym) {
  const [ano, mes] = String(ym ?? "").split("-").map(Number);
  const primeiro = new Date(Date.UTC(ano, mes - 1, 1));
  const ultimo = new Date(Date.UTC(ano, mes, 0));
  const dias = [];
  for (let d = new Date(primeiro); d <= ultimo; d = new Date(d.getTime() + 86400000)) {
    dias.push(d.toISOString().slice(0, 10));
  }
  return dias;
}

function moverMes(delta) {
  const base = estado.calMes ?? new Date().toISOString().slice(0, 7);
  const d = new Date(`${base}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + delta);
  estado.calMes = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function mesAtual() {
  if (estado.calMes) return estado.calMes;
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function nomeMes(ym) {
  const [ano, mes] = String(ym ?? "").split("-").map(Number);
  if (!ano || !mes) return String(ym ?? "");
  return new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" }).format(
    new Date(Date.UTC(ano, mes - 1, 1, 12))
  );
}

function topoCalendario(ym, niveis) {
  const titulo = estado.verAno ? ym.slice(0, 4) : nomeMes(ym);
  return `<div class="heatmap-topo">
    <span class="suave">${esc(titulo)}</span>
    <span class="legenda suave">menos
      ${niveis.map((n) => `<i class="dia nivel-${n}"></i>`).join("")}
    mais</span>
  </div>`;
}

function navCalendario(ym) {
  const titulo = estado.verAno ? ym.slice(0, 4) : nomeMes(ym);
  return `<div class="nav-cal">
    <button type="button" class="botao-fantasma" id="cal-prev" aria-label="${
      estado.verAno ? "Ano anterior" : "Mês anterior"
    }">&lt;</button>
    <span class="suave nav-titulo">${esc(titulo)}</span>
    <button type="button" class="botao-fantasma" id="cal-next" aria-label="${
      estado.verAno ? "Próximo ano" : "Próximo mês"
    }">&gt;</button>
    <button type="button" class="botao-fantasma" id="cal-ver-ano" aria-label="${
      estado.verAno ? "Ver mês" : "Ver ano"
    }">${estado.verAno ? "Ver mês" : "Ver ano"}</button>
  </div>`;
}

function cabecalhoSemana() {
  return `<div class="cal-semana suave" aria-hidden="true">
    <span>seg</span><span>ter</span><span>qua</span><span>qui</span><span>sex</span><span>sáb</span><span>dom</span>
  </div>`;
}

/** Grade de um mes; `mini` e a versao compacta usada na visao anual. */
function gradeMes(dias, celula, opcoes = {}) {
  if (!dias.length) return "";
  const dow = (new Date(`${dias[0]}T12:00:00Z`).getUTCDay() + 6) % 7;
  const celulas = [];
  for (let i = 0; i < dow; i++) {
    celulas.push(`<span class="dia dia-vazio" aria-hidden="true"></span>`);
  }
  for (const data of dias) celulas.push(celula(data));
  return `<div class="heatmap-grade ${opcoes.mini ? "mini" : "mensal"}">${celulas.join("")}</div>`;
}

/** Os 12 meses do ano em blocos compactos: nada rola para o lado. */
function gradeAno(ano, celula) {
  const meses = [];
  for (let m = 1; m <= 12; m++) {
    const ym = `${ano}-${String(m).padStart(2, "0")}`;
    const rotulo = new Intl.DateTimeFormat("pt-BR", { month: "short" }).format(
      new Date(`${ym}-01T12:00:00Z`)
    );
    meses.push(`<section class="mes-cal">
      <h3 class="mes-titulo">${esc(rotulo.replace(".", ""))}</h3>
      ${gradeMes(datasDoMes(ym), celula, { mini: true })}
    </section>`);
  }
  return `<div class="ano-cal">${meses.join("")}</div>`;
}

function renderTreinoDetalhe() {
  const alvo = $("#dia-detalhe");
  const t = estado.treinoDetalhe;
  if (!t) {
    alvo.innerHTML = "";
    return;
  }

  const M = mt();
  const svg = M?.svgTrajeto(t.coords ?? []);
  const desenho =
    svg && svg.d
      ? `<svg class="treino-svg" viewBox="0 0 320 180" role="img" aria-label="Trajeto do treino">
           ${
             svg.dGap
               ? `<path d="${svg.dGap}" fill="none" stroke="currentColor" stroke-width="3"
                        stroke-dasharray="4 4" stroke-opacity="0.45" stroke-linecap="round" />`
               : ""
           }
           <path d="${svg.d}" fill="none" stroke="currentColor" stroke-width="4"
                 stroke-linecap="round" stroke-linejoin="round" />
           ${svg.inicio ? `<circle cx="${svg.inicio[0]}" cy="${svg.inicio[1]}" r="5" class="treino-inicio" />` : ""}
           ${svg.fim ? `<circle cx="${svg.fim[0]}" cy="${svg.fim[1]}" r="5" class="treino-fim" />` : ""}
         </svg>`
      : `<p class="suave">Este treino não tem pontos suficientes para desenhar o trajeto.</p>`;

  const duracao = M?.formatarDuracao(t.duration_sec) ?? "0:00";
  const distancia = M?.formatarDistanciaKm(t.distance_m) ?? "0,00";
  const ritmo = M?.formatarRitmo(t.avg_pace_sec_per_km) ?? "—";

  alvo.innerHTML = `<article class="treino-resumo">
    <header class="treino-cabecalho">
      <div>
        <h2 class="titulo-secao">Treino de ${esc(dataLonga(t.local_date))}</h2>
        <p class="suave">${esc(hora(t.started_at))} às ${esc(hora(t.ended_at))}</p>
      </div>
      <span class="selo verde">salvo</span>
    </header>
    <div class="treino-desenho">${desenho}</div>
    <div class="stats treino-stats">
      <div class="stat"><span class="stat-valor">${esc(duracao)}</span><span class="stat-rotulo">tempo</span></div>
      <div class="stat"><span class="stat-valor">${esc(distancia)} km</span><span class="stat-rotulo">distância</span></div>
      <div class="stat"><span class="stat-valor">${esc(ritmo)}</span><span class="stat-rotulo">ritmo (min/km)</span></div>
    </div>
    <div class="acoes">
      <button class="botao" type="button" data-gpx="${esc(t.id)}">Exportar Rota / Strava (GPX)</button>
    </div>
  </article>`;
}

function renderDiaDetalhe() {
  const alvo = $("#dia-detalhe");
  const hab = habitoStats();

  if (ehCorrida(hab) && estado.treinoDetalhe) {
    renderTreinoDetalhe();
    if (estado.diaDetalhe) {
      alvo.insertAdjacentHTML(
        "beforeend",
        `<h2 class="titulo-secao">Registros do dia</h2>${htmlEventosDia(estado.diaDetalhe)}`
      );
    }
    return;
  }

  const dia = estado.diaDetalhe;
  if (!dia) {
    alvo.innerHTML = "";
    return;
  }

  alvo.innerHTML = `<h2 class="titulo-secao">${esc(dataLonga(dia.data))}</h2>${htmlEventosDia(dia)}`;
}

function htmlEventosDia(dia) {
  const eventos = dia.eventos ?? [];
  if (!eventos.length) return `<p class="suave">Nada registrado nesse dia.</p>`;
  return `<ul class="eventos">${gruposDe(eventos)
    .map(
      (g) => `<li class="evento">
        <span class="hora">${hora(g.quando)}</span>
        <span class="descricao">${esc(descricaoGrupo(g))}</span>
      </li>`
    )
    .join("")}</ul>`;
}

function renderProgresso() {
  const dica = document.getElementById("dica-progresso");
  if (dica) {
    dica.textContent = "Cada quadradinho é um dia. Toque para ver os registros.";
  }

  const hab = habitoStats();
  const preview = document.getElementById("preview-habito");
  if (preview) preview.textContent = emojiDoHabito(hab);
  const botaoExportar = document.getElementById("exportar-habito");
  if (botaoExportar) {
    botaoExportar.disabled = !hab;
    botaoExportar.textContent = hab
      ? `Exportar histórico de ${hab.label}`
      : "Exportar histórico";
  }

  if (!hab) {
    $("#stats-habito").innerHTML = `<p class="suave">Nenhum hábito ativo.</p>`;
    $("#heatmap").innerHTML = "";
    renderDiaDetalhe();
    return;
  }
  if (hab.medida) {
    renderPesoView(hab);
    $("#dia-detalhe").innerHTML = "";
    return;
  }
  renderStatsHabito(hab);
  renderHeatmap(hab);
  renderDiaDetalhe();
}

// ---------------------------------------------------------------------------
// Peso: visão de Progresso (média semanal, gráfico SVG e tabela)
// ---------------------------------------------------------------------------

const PESO_PERIODOS = [
  ["8s", "8 semanas"],
  ["6m", "6 meses"],
  ["1a", "1 ano"],
  ["tudo", "Tudo"],
];

function limitePesoPeriodo(periodo) {
  if (periodo === "tudo") return null;
  const [a, m, d] = dataHojeIso().split("-").map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  if (periodo === "8s") dt.setUTCDate(dt.getUTCDate() - 55);
  else if (periodo === "6m") dt.setUTCMonth(dt.getUTCMonth() - 6);
  else dt.setUTCFullYear(dt.getUTCFullYear() - 1);
  return dt.toISOString().slice(0, 10);
}

/** Agrupa leituras por semana ISO (média e número de pesagens). */
function semanasDePeso(leituras) {
  const mapa = new Map();
  for (const l of leituras) {
    const chave = semanaIsoDe(l.data);
    const g = mapa.get(chave) ?? {
      chave,
      inicio: l.data,
      fim: l.data,
      soma: 0,
      n: 0,
      media: 0,
    };
    if (l.data < g.inicio) g.inicio = l.data;
    if (l.data > g.fim) g.fim = l.data;
    g.soma += Number(l.valor) || 0;
    g.n += 1;
    mapa.set(chave, g);
  }
  for (const g of mapa.values()) g.media = g.soma / g.n;
  return [...mapa.values()].sort((a, b) => a.chave.localeCompare(b.chave));
}

function intervaloCurto(inicio, fim) {
  const meses = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const [ai, mi, di] = inicio.split("-").map(Number);
  const [af, mf, df] = fim.split("-").map(Number);
  if (inicio === fim) return `${di} ${meses[mi - 1]}`;
  if (mi === mf && ai === af) return `${di} a ${df} ${meses[mi - 1]}`;
  return `${di} ${meses[mi - 1]} a ${df} ${meses[mf - 1]}`;
}

/** Gráfico de linha em SVG puro: X no tempo real, Y sem começar em zero. */
function svgPeso(leituras, semanas, alvo) {
  const L = 320;
  const A = 190;
  const m = { e: 42, d: 10, t: 12, b: 28 };
  const uw = L - m.e - m.d;
  const ua = A - m.t - m.b;

  const ts = leituras.map((l) => Date.parse(`${l.data}T12:00:00Z`));
  const vs = leituras.map((l) => Number(l.valor));
  const xMin = Math.min(...ts);
  const xMax = Math.max(...ts);
  let yMin = Math.min(...vs) - 1;
  let yMax = Math.max(...vs) + 1;
  if (alvo !== null && alvo !== undefined) {
    yMin = Math.min(yMin, Number(alvo) - 1);
    yMax = Math.max(yMax, Number(alvo) + 1);
  }
  if (yMax - yMin < 2) {
    yMin -= 1;
    yMax += 1;
  }

  const x = (t) => m.e + (xMax === xMin ? uw / 2 : ((t - xMin) / (xMax - xMin)) * uw);
  const y = (v) => m.t + (1 - (v - yMin) / (yMax - yMin)) * ua;

  // Passos "bonitos" no eixo Y (0,5 / 1 / 2 / 5 × 10^n).
  const bruto = (yMax - yMin) / 4;
  const magnitude = Math.pow(10, Math.floor(Math.log10(bruto)));
  const passo = [0.5, 1, 2, 5, 10].map((k) => k * magnitude).find((p) => p >= bruto) ?? magnitude * 10;
  const marcasY = [];
  for (let v = Math.ceil(yMin / passo) * passo; v <= yMax + 1e-9; v += passo) {
    marcasY.push(Math.round(v * 10) / 10);
  }

  // Um rótulo por mês (ou a cada 2/3 meses quando aperta).
  const marcasX = [];
  const d0 = new Date(xMin);
  const cursor = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), 1, 12));
  for (; cursor.getTime() <= xMax; cursor.setUTCMonth(cursor.getUTCMonth() + 1)) {
    marcasX.push([
      cursor.getTime(),
      cursor.toLocaleDateString("pt-BR", { month: "short", timeZone: "UTC" }).replace(".", ""),
    ]);
  }
  const cada = marcasX.length > 9 ? 3 : marcasX.length > 6 ? 2 : 1;
  const rotulosX = marcasX.filter((_, i) => i % cada === 0);

  const medias = semanas
    .map((w) => [
      (Date.parse(`${w.inicio}T12:00:00Z`) + Date.parse(`${w.fim}T12:00:00Z`)) / 2,
      w.media,
    ])
    .filter(([t]) => t >= xMin && t <= xMax);

  const primeiro = Number(leituras[0].valor);
  const ultimo = Number(leituras[leituras.length - 1].valor);
  const resumo = `Gráfico de peso: de ${fmtPeso(primeiro)} kg para ${fmtPeso(ultimo)} kg em ${leituras.length} pesagens.`;

  return `<svg class="peso-svg" viewBox="0 0 ${L} ${A}" role="img" aria-label="${esc(resumo)}">
    ${marcasY
      .map(
        (v) =>
          `<line class="peso-grade" x1="${m.e}" x2="${L - m.d}" y1="${y(v)}" y2="${y(v)}" />
           <text class="peso-rotulo" x="${m.e - 6}" y="${y(v) + 3}" text-anchor="end">${fmt(v)}</text>`
      )
      .join("")}
    ${rotulosX
      .map(
        ([t, r]) => `<text class="peso-rotulo" x="${x(t)}" y="${A - 8}" text-anchor="middle">${esc(r)}</text>`
      )
      .join("")}
    ${
      alvo !== null && alvo !== undefined
        ? `<line class="peso-alvo" x1="${m.e}" x2="${L - m.d}" y1="${y(Number(alvo))}" y2="${y(
            Number(alvo)
          )}" />`
        : ""
    }
    <polyline class="peso-media" points="${medias.map(([t, v]) => `${x(t)},${y(v)}`).join(" ")}" />
    ${leituras
      .map(
        (l, i) =>
          `<circle class="peso-ponto" cx="${x(ts[i])}" cy="${y(vs[i])}" r="3"><title>${esc(
            l.data.split("-").reverse().join("/")
          )}: ${fmtPeso(l.valor)} kg</title></circle>`
      )
      .join("")}
  </svg>`;
}

/** Tabela semanal, mais recente primeiro, com semanas sem pesagem. */
function tabelaPeso(semanas, limite) {
  const asc = semanas.filter((w) => !limite || w.fim >= limite);
  let anterior = null;
  const comVar = asc.map((w) => {
    const variacao = w.n && anterior !== null ? w.media - anterior : null;
    if (w.n) anterior = w.media;
    return { ...w, variacao };
  });

  const linhas = comVar
    .slice()
    .reverse()
    .map((w) =>
      w.n
        ? `<tr>
             <td>${esc(intervaloCurto(w.inicio, w.fim))}</td>
             <td>${fmtPeso(w.media)} kg</td>
             <td>${w.n}</td>
             <td>${w.variacao === null ? "—" : formatarVariacao(w.variacao)}</td>
           </tr>`
        : `<tr class="sem-pesagem">
             <td>${esc(intervaloCurto(w.inicio, w.fim))}</td>
             <td colspan="3">sem pesagem</td>
           </tr>`
    )
    .join("");

  return `<div class="peso-tabela-bloco">
    <h3 class="titulo-secao">Semana a semana</h3>
    <table class="peso-tabela">
      <thead><tr><th>Semana</th><th>Média</th><th>Pesagens</th><th>Variação</th></tr></thead>
      <tbody>${linhas}</tbody>
    </table>
  </div>`;
}

function renderPesoView(hab) {
  const dados = estado.peso;
  const leituras = dados?.leituras ?? [];

  if (!leituras.length) {
    $("#stats-habito").innerHTML = "";
    $("#heatmap").innerHTML = `<div class="peso-vazio">
      <span class="emoji" aria-hidden="true">⚖️</span>
      <p>Registre seu primeiro peso para começar a ver a tendência.</p>
      <button class="botao" type="button" data-ir-hoje>Abrir Hoje</button>
    </div>`;
    return;
  }

  const semanas = semanasDePeso(leituras);
  const atual = Number(leituras[leituras.length - 1].valor);
  const ultimas4 = semanas.slice(-4);
  const media4 = ultimas4.reduce((s, w) => s + w.media, 0) / ultimas4.length;
  const semanaAtual = semanas[semanas.length - 1];
  const anterior = [...semanas].reverse().find((w) => w.chave !== semanaAtual.chave);
  const varSemana = anterior ? semanaAtual.media - anterior.media : 0;
  const primeira = Number(leituras[0].valor);

  const limite = limitePesoPeriodo(estado.pesoPeriodo);
  const noPeriodo = limite ? leituras.filter((l) => l.data >= limite) : leituras;
  const vals = noPeriodo.map((l) => Number(l.valor));
  const minimo = vals.length ? Math.min(...vals) : atual;
  const maximo = vals.length ? Math.max(...vals) : atual;

  const alvo = dados?.alvo;
  const tiles = [
    [`${fmtPeso(atual)} kg`, "peso atual"],
    [`${fmtPeso(media4)} kg`, "média das últimas 4 semanas"],
    [`${formatarVariacao(varSemana)} kg`, "variação na semana"],
    [`${formatarVariacao(atual - primeira)} kg`, "desde a primeira pesagem"],
    [`${fmtPeso(minimo)} / ${fmtPeso(maximo)}`, "mínimo / máximo do período"],
  ];
  if (alvo !== null && alvo !== undefined) {
    const diff = Math.round((atual - Number(alvo)) * 10) / 10;
    tiles.push([
      `${fmtPeso(Math.abs(diff))} kg`,
      diff > 0 ? "até o alvo" : "abaixo do alvo",
    ]);
  }

  $("#stats-habito").innerHTML = tiles
    .map(
      ([valor, rotulo]) =>
        `<div class="stat"><span class="stat-valor">${esc(valor)}</span><span class="stat-rotulo">${esc(
          rotulo
        )}</span></div>`
    )
    .join("");

  const periodos = PESO_PERIODOS.map(
    ([id, rot]) =>
      `<button type="button" class="botao-fantasma${estado.pesoPeriodo === id ? " ativo" : ""}" data-peso-periodo="${id}" aria-pressed="${
        estado.pesoPeriodo === id
      }">${rot}</button>`
  ).join("");

  const semanasPeriodo = semanas.filter((w) => !limite || w.fim >= limite);
  const grafico =
    noPeriodo.length >= 3
      ? svgPeso(noPeriodo, semanasPeriodo, alvo)
      : `<ul class="peso-lista">${noPeriodo
          .slice()
          .reverse()
          .map(
            (l) =>
              `<li><span>${l.data.split("-").reverse().slice(0, 2).join("/")}</span><strong>${fmtPeso(
                l.valor
              )} kg</strong></li>`
          )
          .join("")}</ul>`;

  $("#heatmap").innerHTML = `
    <div class="peso-periodos" role="group" aria-label="Período do gráfico">${periodos}</div>
    ${grafico}
    ${tabelaPeso(semanas, limite)}`;
}

// ---------------------------------------------------------------------------
// Render: ajustes (habitos e lembretes)
// ---------------------------------------------------------------------------

function metaTexto(h) {
  if (!h.meta) return "";
  if (h.meta.modo === "sessions") return `${fmt(h.meta.valor)} sessões/semana`;
  if (h.meta.modo === "days") return `${fmt(h.meta.valor)} dias/semana`;
  return h.meta.periodo === "week"
    ? `${fmt(h.meta.valor)} ${h.unit}/semana`
    : `${fmt(h.meta.valor)} ${h.unit}/dia`;
}

function listaSlots(slots) {
  if (slots.length <= 8) return slots.join(" · ");
  return `${slots.slice(0, 4).join(" · ")} … ${slots.slice(-2).join(" · ")}`;
}

function renderHabitos(pais) {
  const checks = pais.filter((h) => h.log_mode === "check" && h.active);
  const normais = pais.filter((h) => h.log_mode !== "check");

  $("#habitos-check-lista").innerHTML = checks.length
    ? checks.map((h) => `<li class="gestao-item${h.active ? "" : " off"}">
        <div class="gestao-texto">
          <strong>${iconeHabitHtml(h, "icone-inline")} ${esc(h.label)}</strong>
          <span class="suave">${h.active ? "ativo" : "inativo"} · pergunta sim/não</span>
        </div>
        <div class="acoes-linha">
          <button class="botao-fantasma" type="button" data-check-editar="${esc(h.id)}">editar</button>
          ${
            ehHabitoFixo(h)
              ? `<span class="selo">fixo</span>`
              : `<button class="botao-fantasma" type="button"
                  data-habito-toggle="${esc(h.id)}" data-ativo="${h.active ? "1" : "0"}">
            ${h.active ? "desativar" : "ativar"}
          </button>
          <button class="botao-fantasma perigo" type="button" data-habito-del="${esc(h.id)}">excluir</button>`
          }
        </div>
      </li>`).join("")
    : `<li class="vazio suave">Nenhuma pergunta ainda.</li>`;

  $("#habitos-lista").innerHTML = normais.length
    ? normais.map((h) => {
        const detalhes = [
          h.alias ? `/${h.alias}` : h.id,
          h.unit,
          h.default_value ? `padrão ${fmt(h.default_value)}` : "",
          metaTexto(h),
        ].filter(Boolean).join(" · ");
        return `<li class="gestao-item${h.active ? "" : " off"}">
        <div class="gestao-texto">
          <strong>${iconeHabitHtml(h, "icone-inline")} ${esc(h.label)}</strong>
          <span class="suave">${esc(detalhes)}</span>
        </div>
        <div class="acoes-linha">
          <button class="botao-fantasma" type="button" data-habito-editar="${esc(h.id)}">editar</button>
          ${
            ehHabitoFixo(h)
              ? `<span class="selo">fixo</span>`
              : `<button class="botao-fantasma" type="button"
                  data-habito-toggle="${esc(h.id)}" data-ativo="${h.active ? "1" : "0"}">
            ${h.active ? "desativar" : "ativar"}
          </button>
          <button class="botao-fantasma perigo" type="button" data-habito-del="${esc(h.id)}">excluir</button>`
          }
        </div>
      </li>`;
      }).join("")
    : `<li class="vazio suave">Nenhum hábito.</li>`;
}

function renderLembretesGestao() {
  const seletor = $("#seletor-lembrete-habito");
  const habitosAtivos = (estado.habitos ?? []).filter((h) => h.active && !h.parent_id);
  if (seletor) {
    const atual = seletor.value || habitosAtivos[0]?.id || "";
    seletor.innerHTML = habitosAtivos
      .map(
        (h) =>
          `<option value="${esc(h.id)}"${h.id === atual ? " selected" : ""}>${esc(
            `${h.emoji ? h.emoji + " " : ""}${h.label}`
          )}</option>`
      )
      .join("");
    seletor.disabled = !habitosAtivos.length;
  }

  const habitId = seletor?.value || "";
  const h = (estado.habitos ?? []).find((x) => x.id === habitId) || null;
  const filtrados = (estado.lembretes ?? []).filter((l) => l.habit_id === habitId);

  if (!h) {
    $("#lembretes").innerHTML = `<li class="vazio suave">Nenhum hábito.</li>`;
    return;
  }

  const horas = [];
  for (let i = 7; i <= 22; i++) horas.push(`${String(i).padStart(2, "0")}:00`);

  const rows = filtrados;
  const ativos = new Set(rows.filter((r) => r.active).map((r) => r.slot));
  const resumo = !ativos.size
    ? "sem lembrete ligado"
    : `${ativos.size} horário${ativos.size === 1 ? "" : "s"} ligado${ativos.size === 1 ? "" : "s"}`;

  const grade = horas.map((slot) => {
    const on = ativos.has(slot);
    return `<button type="button" class="hora-btn${on ? " ativa" : ""}" data-lembrete-slot="${esc(h.id)}" data-slot="${slot}" aria-pressed="${on ? "true" : "false"}">${slot}</button>`;
  }).join();

  $("#lembretes").innerHTML = `<li class="gestao-item lembrete-card">
    <div class="gestao-texto">
      <strong>${iconeHabitHtml(h, "icone-inline")} ${esc(h.label)}</strong>
      <span class="suave">${esc(resumo)}</span>
    </div>
    <div class="grade-horas" aria-label="Horários de ${esc(h.label)}">${grade}</div>
    <div class="acoes-linha">
      <button class="botao-fantasma" type="button" data-lembrete-limpar="${esc(h.id)}">Desmarcar todos</button>
    </div>
  </li>`;
}

function renderAjustes() {
  const pais = (estado.habitos ?? []).filter((h) => !h.parent_id);
  renderHabitos(pais);
  renderLembretesGestao();
  preencherFormPeso();
}

function preencherFormPeso() {
  const form = document.getElementById("form-peso");
  if (!form) return;
  const p = estado.peso;
  if (form.ativo) form.ativo.value = "1";
  form.dia_semana.value = p?.dia_sugerido ? String(p.dia_sugerido) : "";
  form.lembrete.value = p?.lembrete ? "1" : "0";
  form.horario.value = p?.horario || "07:30";
  form.alvo.value = p?.alvo !== null && p?.alvo !== undefined ? fmtPeso(p.alvo) : "";
}

// ---------------------------------------------------------------------------
// Escritas
// ---------------------------------------------------------------------------

function aviso(texto, tipo = "ok") {
  const caixa = $("#aviso");
  caixa.className = `aviso ${tipo}`;
  caixa.textContent = texto;
  caixa.hidden = false;
  clearTimeout(aviso.timer);
  aviso.timer = setTimeout(() => {
    caixa.hidden = true;
  }, tipo === "erro" ? 3200 : 2500);
}

async function comTrava(acao) {
  if (estado.ocupado) return;
  estado.ocupado = true;
  document.body.classList.add("ocupado");
  try {
    await acao();
  } catch (e) {
    if (e.message !== "nao autorizado") aviso(e.message, "erro");
  } finally {
    estado.ocupado = false;
    document.body.classList.remove("ocupado");
  }
}

async function registrar(habitId, valor, nota, resposta = null) {
  const corpo = {
    habit_id: habitId,
    value: valor,
    idempotency_key: `pwa:${crypto.randomUUID()}`,
  };
  if (nota) corpo.note = nota;
  if (resposta) corpo.resposta = resposta;
  return api("/api/events", { method: "POST", body: JSON.stringify(corpo) });
}

async function registrarSessao(item, nota, kmPersonalizado = null) {
  const sessao = `ses_${crypto.randomUUID()}`;
  // O pai carrega a primeira unidade (min) e os filhos o resto (km).
  for (const alvo of [item, ...item.filhos]) {
    let valor = Number(alvo.default_value) > 0 ? Number(alvo.default_value) : 1;
    if (kmPersonalizado !== null && alvo.unit === "km") valor = kmPersonalizado;
    const corpo = {
      habit_id: alvo.id,
      value: valor,
      session_id: sessao,
      idempotency_key: `pwa:${crypto.randomUUID()}`,
    };
    if (nota) corpo.note = nota;
    await api("/api/events", { method: "POST", body: JSON.stringify(corpo) });
  }
}

async function registrarCorrida(item, km, nota) {
  const alvo = kmAlvo(item);
  if (!alvo) throw new Error("hábito de distância não encontrado");
  const corpo = {
    habit_id: alvo.id,
    value: km,
    session_id: `ses_${crypto.randomUUID()}`,
    idempotency_key: `pwa:${crypto.randomUUID()}`,
  };
  if (nota) corpo.note = nota;
  return api("/api/events", { method: "POST", body: JSON.stringify(corpo) });
}

function notaDoCartao(habitId) {
  const campo = $(`#cartoes [data-nota="${CSS.escape(habitId)}"]`);
  const valor = campo ? String(campo.value || "").trim() : "";
  return valor || null;
}

$("#cartoes").addEventListener("click", (ev) => {
  const irAjustes = ev.target.closest("[data-ir-ajustes]");
  if (irAjustes) {
    document.querySelector('[data-aba="ajustes"]')?.click();
    return;
  }

  const monitor = ev.target.closest("[data-monitor]");
  if (monitor) {
    if (monitor.dataset.monitor === "finalizar") {
      comTrava(finalizarMonitor);
    } else {
      iniciarMonitor();
    }
    return;
  }

  const toggle = ev.target.closest("[data-nota-toggle]");
  if (toggle) {
    const id = toggle.dataset.notaToggle;
    const campo = $(`#cartoes [data-nota="${CSS.escape(id)}"]`);
    if (!campo) return;
    const aberto = campo.hidden;
    campo.hidden = !aberto;
    toggle.setAttribute("aria-expanded", String(aberto));
    toggle.textContent = aberto ? "▾ nota" : "▸ nota";
    if (aberto) campo.focus();
    return;
  }

  const botao = ev.target.closest("[data-add], [data-sessao], [data-corrida]");
  if (!botao) return;

  if (botao.dataset.corrida) {
    const id = botao.dataset.corrida;
    const km = Number(botao.dataset.valor) || 5;
    const nota = notaDoCartao(id);
    comTrava(async () => {
      const linha = (estado.hoje?.habitos ?? []).find((l) => l.item.id === id);
      if (!linha) throw new Error("hábito não encontrado");
      await registrarCorrida(linha.item, km, nota);
      aviso(`Corrida registrada: ${fmt(km)} km`);
      await carregarHoje();
      estado.semanaCarregada = false;
      estado.progressoCarregada = false;
    });
    return;
  }

  if (botao.dataset.add) {
    const id = botao.dataset.add;
    const valor = Number(botao.dataset.valor);
    const resposta = botao.dataset.resposta || null;
    const nota = notaDoCartao(id);
    comTrava(async () => {
      try {
        await registrar(id, valor, nota, resposta);
      } catch (e) {
        if (String(e.message || "").includes("já registrado")) {
          aviso(e.message);
          await carregarHoje();
          return;
        }
        throw e;
      }
      const antes = (estado.hoje?.habitos ?? []).find((l) => l.item.id === id);
      const unidade = antes?.item?.unit || "";
      let msg = resposta === "nao" ? "Resposta: Não" : `+${fmt(valor)} ${unidade}`.trim();
      await carregarHoje();
      const depois = (estado.hoje?.habitos ?? []).find((l) => l.item.id === id);
      if (depois?.bateu && !antes?.bateu) msg += " · meta batida!";
      aviso(msg);
      estado.semanaCarregada = false;
      estado.progressoCarregada = false;
    });
    return;
  }

  if (botao.dataset.sessao) {
    const id = botao.dataset.sessao;
    const nota = notaDoCartao(id);
    comTrava(async () => {
      const linha = (estado.hoje?.habitos ?? []).find((l) => l.item.id === id);
      if (!linha) throw new Error("hábito não encontrado");
      await registrarSessao(linha.item, nota);
      const partes = [linha.item, ...(linha.item.filhos || [])].map((f) => `+${fmt(f.default_value ?? 0)} ${f.unit}`);
      aviso(partes.join(" · "));
      await carregarHoje();
      estado.semanaCarregada = false;
      estado.progressoCarregada = false;
    });
  }
});

$("#cartoes").addEventListener("submit", (ev) => {
  const pesoForm = ev.target.closest("[data-peso-form]");
  if (pesoForm) {
    ev.preventDefault();
    const id = pesoForm.dataset.pesoForm;
    const campo = pesoForm.querySelector("[data-peso-valor]");
    const campoData = pesoForm.querySelector("[data-peso-data]");
    const valor = Number(String(campo.value).replace(",", ".").trim());
    if (!Number.isFinite(valor) || valor < 20 || valor > 400) {
      // Mantém o que foi digitado para a pessoa corrigir.
      aviso("Digite um peso entre 20 e 400 kg.", "erro");
      return;
    }
    const hoje = dataHojeIso();
    const dataEscolhida = campoData && campoData.value ? campoData.value : null;
    if (dataEscolhida && dataEscolhida > hoje) {
      aviso("A data não pode ser no futuro.", "erro");
      return;
    }
    const anterior = (estado.peso?.leituras ?? []).slice(-1)[0] ?? null;
    comTrava(async () => {
      const corpo = {
        habit_id: id,
        value: valor,
        idempotency_key: `pwa:${crypto.randomUUID()}`,
      };
      if (dataEscolhida && dataEscolhida !== hoje) {
        corpo.occurred_at = Math.floor(
          Date.parse(`${dataEscolhida}T12:00:00-03:00`) / 1000
        );
      }
      try {
        await api("/api/events", {
          method: "POST",
          body: JSON.stringify(corpo),
        });
      } catch (e) {
        aviso(e.message, "erro");
        return;
      }
      campo.value = "";
      if (campoData) campoData.value = "";
      await carregarPeso();
      await carregarHoje();
      estado.progressoCarregada = false;
      if (dataEscolhida && dataEscolhida !== hoje) {
        aviso(
          `${fmtPeso(valor)} kg registrado em ${dataEscolhida.split("-").reverse().join("/")}`
        );
        return;
      }
      let msg = `${fmtPeso(valor)} kg registrado`;
      if (anterior) {
        const diff = Math.round((valor - Number(anterior.valor)) * 10) / 10;
        msg +=
          diff === 0
            ? " · igual à pesagem anterior"
            : ` · ${fmtPeso(Math.abs(diff))} kg ${diff > 0 ? "a mais" : "a menos"} que a pesagem anterior`;
      }
      aviso(msg);
    });
    return;
  }

  const gpsEdit = ev.target.closest("[data-gps-edit]");
  if (gpsEdit) {
    ev.preventDefault();
    const id = gpsEdit.dataset.gpsEdit;
    const campo = gpsEdit.querySelector("input");
    const valor = Number(String(campo.value).replace(",", "."));
    if (!id) return;
    if (!Number.isFinite(valor) || valor <= 0) {
      aviso("Digite uma distância maior que zero.", "erro");
      return;
    }
    comTrava(async () => {
      await api(`/api/events/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ value: valor }),
      });
      aviso(`Distância corrigida: ${fmt(valor)} km`);
      await carregarHoje();
      estado.semanaCarregada = false;
      estado.progressoCarregada = false;
    });
    return;
  }

  const sessaoForm = ev.target.closest("[data-sessao-form]");
  if (sessaoForm) {
    ev.preventDefault();
    const id = sessaoForm.dataset.sessaoForm;
    const campo = sessaoForm.querySelector("input");
    const km = Number(String(campo.value).replace(",", "."));
    if (!Number.isFinite(km) || km <= 0) {
      aviso("Digite a distância em km.", "erro");
      return;
    }
    const nota = notaDoCartao(id);
    comTrava(async () => {
      const linha = (estado.hoje?.habitos ?? []).find((l) => l.item.id === id);
      if (!linha) throw new Error("hábito não encontrado");
      await registrarCorrida(linha.item, km, nota);
      aviso(`Corrida registrada: ${fmt(km)} km`);
      await carregarHoje();
      estado.semanaCarregada = false;
      estado.progressoCarregada = false;
    });
    return;
  }

  const form = ev.target.closest("[data-add-form]");
  if (!form) return;
  ev.preventDefault();
  const id = form.dataset.addForm;
  const campo = form.querySelector("input");
  const valor = Number(String(campo.value).replace(",", "."));
  if (!Number.isFinite(valor) || valor <= 0) {
    aviso("Digite um número maior que zero.", "erro");
    return;
  }
  const nota = notaDoCartao(id);
  comTrava(async () => {
    await registrar(id, valor, nota);
    campo.value = "";
    const linha = (estado.hoje?.habitos ?? []).find((l) => l.item.id === id);
    const unidade = linha?.item?.unit || "";
    aviso(`+${fmt(valor)} ${unidade}`.trim());
    await carregarHoje();
    estado.semanaCarregada = false;
    estado.progressoCarregada = false;
  });
});

$("#eventos").addEventListener("click", (ev) => {
  const botao = ev.target.closest("[data-remover]");
  if (!botao) return;
  const [tipo, id] = botao.dataset.remover.split(":");
  comTrava(async () => {
    if (tipo === "s") {
      await api(`/api/sessoes/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ deleted: true }),
      });
    } else {
      await api(`/api/events/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ deleted: true }),
      });
    }
    aviso("Apagado.");
    await carregarHoje();
    estado.semanaCarregada = false;
    estado.progressoCarregada = false;
  });
});

$("#seletor-habito").addEventListener("change", (ev) => {
  estado.statsHabito = ev.target.value;
  estado.diaDetalhe = null;
  estado.treinoDetalhe = null;
  renderProgresso();
});

$("#exportar").addEventListener("click", () => {
  window.location.href = "/api/export.csv?days=3650";
});

$("#backup-exportar")?.addEventListener("click", async () => {
  const modo = window.Aparencia?.obter?.().modo || "auto";
  const statusEl = $("#backup-status");
  try {
    const r = await fetch(`/api/backup?modo=${encodeURIComponent(modo)}`, {
      credentials: "same-origin",
    });
    if (r.status === 401) {
      mostrarLogin();
      return;
    }
    if (!r.ok) {
      let msg = `erro ${r.status}`;
      try {
        const j = await r.json();
        if (j?.erro) msg = j.erro;
      } catch {
        // usa mensagem padrao
      }
      throw new Error(msg);
    }
    const cd = r.headers.get("content-disposition") || "";
    const match = /filename="([^"]+)"/.exec(cd);
    const nome = match ? match[1] : `habitos-backup-${dataHojeIso()}.json`;
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = nome;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    if (statusEl) {
      statusEl.textContent = `Backup salvo: ${nome}`;
      statusEl.hidden = false;
    }
    aviso("Backup baixado.");
  } catch (e) {
    aviso(e.message || "Falha ao gerar backup.", "erro");
  }
});

$("#backup-restaurar")?.addEventListener("click", () => {
  const input = $("#arquivo-backup");
  if (input) input.click();
});

$("#arquivo-backup")?.addEventListener("change", async (ev) => {
  const input = ev.target;
  const arquivo = input.files?.[0];
  if (!arquivo) return;
  const statusEl = $("#backup-status");
  try {
    if (arquivo.size > 15 * 1024 * 1024) {
      aviso("Arquivo acima do limite de 15 MB.", "erro");
      return;
    }
    const texto = await arquivo.text();
    let dados;
    try {
      dados = JSON.parse(texto);
    } catch {
      aviso("O arquivo selecionado não é um JSON válido.", "erro");
      return;
    }
    if (
      !dados ||
      typeof dados !== "object" ||
      (dados.formato && dados.formato !== "habitos-backup")
    ) {
      aviso("Este arquivo não é um backup do app Hábitos.", "erro");
      return;
    }
    const nHab = Array.isArray(dados.habitos) ? dados.habitos.length : 0;
    const nReg = Array.isArray(dados.registros) ? dados.registros.length : 0;
    const nTr = Array.isArray(dados.treinos) ? dados.treinos.length : 0;
    const ok = confirm(
      `Restaurar backup com ${nHab} hábito(s), ${nReg} registro(s) e ${nTr} treino(s)?\nOs 3 hábitos fixos serão mesclados e dados já existentes não serão duplicados.`
    );
    if (!ok) return;

    await comTrava(async () => {
      const resp = await api("/api/backup/restore", {
        method: "POST",
        body: texto,
      });
      if (resp?.preferencias?.modo && window.Aparencia?.definirModo) {
        window.Aparencia.definirModo(resp.preferencias.modo);
      }
      const res = resp?.resumo || {};
      const msg = `Restaurado: ${res.habitos_mesclados || 0} hábito(s) mesclado(s), ${res.habitos_criados || 0} criado(s), ${res.registros_restaurados || 0} registro(s) e ${res.treinos_restaurados || 0} treino(s) adicionado(s).`;
      if (statusEl) {
        statusEl.textContent = msg;
        statusEl.hidden = false;
      }
      await carregarTudo();
      estado.semanaCarregada = false;
      estado.progressoCarregada = false;
      aviso("Backup restaurado.");
    });
  } finally {
    input.value = "";
  }
});

$("#exportar-habito").addEventListener("click", () => {
  const id = estado.statsHabito;
  if (!id) return;
  window.location.href = `/api/export.csv?days=3650&habit=${encodeURIComponent(id)}`;
});

function ligarToggleDica(idBotao, idDica) {
  const btn = document.getElementById(idBotao);
  const dica = document.getElementById(idDica);
  if (!btn || !dica) return;
  btn.addEventListener("click", () => {
    const abrir = dica.hidden;
    dica.hidden = !abrir;
    btn.setAttribute("aria-expanded", String(abrir));
  });
}

ligarToggleDica("btn-toggle-explicacao-exportar", "explicacao-exportar");
ligarToggleDica("btn-toggle-explicacao-backup", "explicacao-backup");
ligarToggleDica("btn-toggle-explicacao-peso", "explicacao-peso");

$("#form-peso").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const f = ev.target;
  const corpo = {
    ativo: true,
    dia_semana: f.dia_semana.value === "" ? null : Number(f.dia_semana.value),
    lembrete: f.lembrete.value === "1",
    horario: f.horario.value || "07:30",
    alvo:
      String(f.alvo.value).trim() === ""
        ? null
        : Number(String(f.alvo.value).replace(",", ".")),
  };
  comTrava(async () => {
    estado.peso = await api("/api/peso/config", {
      method: "PUT",
      body: JSON.stringify(corpo),
    });
    aviso("Configuração de peso salva.");
    await carregarHoje();
    estado.progressoCarregada = false;
    renderAjustes();
  });
});

$("#btn-toggle-eventos").addEventListener("click", (ev) => {
  const btn = ev.target.closest("#btn-toggle-eventos");
  if (!btn) return;
  const eventos = document.getElementById("eventos");
  const aberto = eventos ? eventos.hidden !== true : false;
  const novo = !aberto;
  if (eventos) eventos.hidden = !novo;
  btn.textContent = novo ? "▾" : "▸";
  btn.setAttribute("aria-expanded", String(novo));
});

$("#retomar-treino").addEventListener("click", (ev) => {
  const botao = ev.target.closest("[data-retomar]");
  if (!botao) return;
  const dados = lerCheckpoint();
  if (!dados) {
    fecharDialogoRetomar();
    return;
  }
  if (botao.dataset.retomar === "continuar") {
    comTrava(async () => {
      fecharDialogoRetomar();
      iniciarMonitor(dados);
    });
  } else if (botao.dataset.retomar === "salvar") {
    comTrava(() => salvarCheckpointAgora(dados));
  } else {
    descartarCheckpoint();
  }
});

$("#heatmap").addEventListener("click", (ev) => {
  const periodo = ev.target.closest("[data-peso-periodo]");
  if (periodo) {
    estado.pesoPeriodo = periodo.dataset.pesoPeriodo;
    renderProgresso();
    return;
  }
  const irHoje = ev.target.closest("[data-ir-hoje]");
  if (irHoje) {
    document.querySelector('[data-aba="hoje"]')?.click();
    return;
  }
  const dia = ev.target.closest("[data-data]");
  if (!dia) {
    const prev = ev.target.closest("#cal-prev");
    const next = ev.target.closest("#cal-next");
    const ver = ev.target.closest("#cal-ver-ano");
    if (prev || next) {
      moverMes((prev ? -1 : 1) * (estado.verAno ? 12 : 1));
      renderProgresso();
      return;
    }
    if (ver) {
      estado.verAno = !estado.verAno;
      renderProgresso();
    }
    return;
  }
  const data = dia.dataset.data;
  const hab = habitoStats();

  if (ehCorrida(hab)) {
    const treinoId = dia.dataset.treino;
    if (treinoId) {
      comTrava(async () => {
        const [dados, diaDados] = await Promise.all([
          api(`/api/treinos/${encodeURIComponent(treinoId)}`),
          api(`/api/hoje?date=${encodeURIComponent(data)}`),
        ]);
        estado.treinoDetalhe = dados.treino;
        estado.diaDetalhe = diaDados;
        renderDiaDetalhe();
        $("#dia-detalhe").scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
      return;
    }
    estado.treinoDetalhe = null;
  }

  comTrava(async () => {
    const dados = await api(`/api/hoje?date=${encodeURIComponent(data)}`);
    estado.diaDetalhe = dados;
    renderDiaDetalhe();
    $("#dia-detalhe").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
});

$("#dia-detalhe").addEventListener("click", (ev) => {
  const botao = ev.target.closest("[data-gpx]");
  if (!botao) return;
  const treino = estado.treinoDetalhe;
  if (!treino || treino.id !== botao.dataset.gpx) return;
  const M = mt();
  if (!M) return;

  const nome = `Treino ${treino.local_date}`;
  const texto = M.gpx({ nome, coords: treino.coords ?? [], inicio: treino.started_at });
  const blob = new Blob([texto], { type: "application/gpx+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `treino-${treino.local_date}.gpx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  aviso("GPX exportado.");
});


$("#btn-toggle-dica-treino").addEventListener("click", (ev) => {
  const btn = ev.target.closest("#btn-toggle-dica-treino");
  if (!btn) return;
  const dica = document.getElementById("dica-progresso");
  const visivel = dica ? dica.hidden !== true : false;
  const novo = !visivel;
  if (dica) dica.hidden = !novo;
  btn.setAttribute("aria-expanded", String(novo));
});

$("#btn-toggle-explicacao-quant").addEventListener("click", (ev) => {
  const btn = ev.target.closest("#btn-toggle-explicacao-quant");
  if (!btn) return;
  const dica = document.querySelector("#explicacao-quant");
  const visivel = dica ? dica.hidden !== true : false;
  const novo = !visivel;
  if (dica) dica.hidden = !novo;
  btn.setAttribute("aria-expanded", String(novo));
});

$("#btn-toggle-explicacao-lembretes").addEventListener("click", (ev) => {
  const btn = ev.target.closest("#btn-toggle-explicacao-lembretes");
  if (!btn) return;
  const dica = document.querySelector("#explicacao-lembretes");
  const visivel = dica ? dica.hidden !== true : false;
  const novo = !visivel;
  if (dica) dica.hidden = !novo;
  btn.setAttribute("aria-expanded", String(novo));
});

$("#seletor-lembrete-habito").addEventListener("change", (ev) => {
  renderLembretesGestao();
});



function limparFormHabito() {
  const form = $("#form-habito");
  if (!form) return;
  form.reset();
  form.querySelector("input[name=id]").value = "";
  const sel = form.querySelector("select[name=meta_tipo]");
  if (sel) sel.value = "none";
  $("#titulo-form-habito").textContent = "Novo hábito";
  $("#btn-salvar-habito").textContent = "Criar hábito";
  const btn = $("#cancelar-edicao-habito");
  if (btn) btn.hidden = true;
  syncFormHabito();
}

function limparFormCheck() {
  const form = $("#form-check");
  if (!form) return;
  form.reset();
  form.querySelector("input[name=id]").value = "";
  $("#btn-salvar-check").textContent = "Salvar pergunta";
  const btn = $("#cancelar-edicao-check");
  if (btn) btn.hidden = true;
}

function preencherFormHabito(h) {
  const form = $("#form-habito");
  if (!form) return;
  form.querySelector("input[name=id]").value = h.id || "";
  form.querySelector("input[name=label]").value = h.label || "";
  const unitSel = form.querySelector("select[name=unit]");
  if (unitSel) unitSel.value = h.unit || "min";
  form.querySelector("input[name=default_value]").value = h.default_value ?? "";
  const repRepeat = form.querySelector("select[name=rep_repeat]");
  if (repRepeat) repRepeat.value = (Array.isArray(h.rep_presets) && h.rep_presets.length === 0) ? "0" : "1";
  form.querySelector("input[name=emoji]").value = h.emoji || "";
  const metaTipo = form.querySelector("select[name=meta_tipo]");
  const metaVal = form.querySelector("input[name=meta]");
  if (h.meta) {
    if (h.meta.modo === "sum" && h.meta.periodo === "day") metaTipo.value = "sum_day";
    else if (h.meta.modo === "sum" && h.meta.periodo === "week") metaTipo.value = "sum_week";
    else if (h.meta.modo === "sessions") metaTipo.value = "sessions";
    else metaTipo.value = "days";
    metaVal.value = h.meta.valor;
  } else {
    metaTipo.value = "none";
    metaVal.value = "";
  }
  $("#titulo-form-habito").textContent = "Editar hábito";
  $("#btn-salvar-habito").textContent = "Salvar";
  $("#cancelar-edicao-habito").hidden = false;
  syncFormHabito();
  form.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function preencherFormCheck(h) {
  const form = $("#form-check");
  if (!form) return;
  form.querySelector("input[name=id]").value = h.id || "";
  form.querySelector("input[name=label]").value = h.label || "";
  const emojiCheck = form.querySelector("input[name=emoji]");
  if (emojiCheck) emojiCheck.value = h.emoji || "";
  const active = form.querySelector("select[name=active]");
  if (active) active.value = h.active ? "1" : "0";
  $("#btn-salvar-check").textContent = "Salvar";
  $("#cancelar-edicao-check").hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function unidadeModoRegistro(unit) {
  const u = String(unit || "").trim().toLowerCase();
  return (u === "séries" || u === "series" || u === "repetições" || u === "repeticoes" || u === "reps" || u === "rep") ? "set" : "value";
}
function labelDefaultPorUnidade(unit) {
  const u = String(unit || "").trim().toLowerCase();
  if (u === "min" || u === "minuto" || u === "minutos") return "Quantos minutos";
  if (u === "páginas" || u === "paginas" || u === "página" || u === "pagina") return "Quantas páginas";
  if (u === "ml") return "Quantos ml";
  if (u === "séries" || u === "series") return "Quantas séries";
  if (u === "repetições" || u === "repeticoes" || u === "reps" || u === "rep") return "Quantas repetições";
  if (u === "km") return "Quantos km";
  if (u === "vezes" || u === "vez") return "Quantas vezes";
  return u ? `Quantidade (${unit})` : "Quantidade";
}
function syncFormHabito() {
  const form = $("#form-habito");
  if (!form) return;
  const unit = form.querySelector('[name="unit"]')?.value || "";
  const setMode = unidadeModoRegistro(unit) === "set";
  const lbl = $("#label-default-value");
  if (lbl) lbl.textContent = setMode ? "Valor padrão (repetições)" : labelDefaultPorUnidade(unit);
  const campoRep = $("#campo-rep-presets");
  if (campoRep) campoRep.hidden = !setMode;
  const metaTipo = form.querySelector('[name="meta_tipo"]')?.value || "none";
  const campoMeta = $("#campo-meta-valor");
  if (campoMeta) campoMeta.hidden = metaTipo === "none";
}
$("#form-habito")?.querySelector('[name="unit"]')?.addEventListener("change", syncFormHabito);
$("#form-habito")?.querySelector('[name="meta_tipo"]')?.addEventListener("change", syncFormHabito);

$("#cancelar-edicao-habito").addEventListener("click", () => {
  limparFormHabito();
});
$("#cancelar-edicao-check")?.addEventListener("click", () => {
  limparFormCheck();
});

$("#form-check")?.addEventListener("submit", (ev) => {
  ev.preventDefault();
  const form = ev.target;
  const dados = new FormData(form);
  const id = String(dados.get("id") || "").trim();
  const label = String(dados.get("label") || "").trim();
  const active = String(dados.get("active") || "1") === "1";
  const emoji = String(dados.get("emoji") || "").trim();
  if (!label) return;
  const corpo = { label, unit: "vez", log_mode: "check", default_value: 1, rep_presets: [], meta: null, emoji };
  comTrava(async () => {
    if (id) {
      await api(`/api/habitos/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ label, active, emoji }) });
      aviso("Pergunta atualizada.");
    } else {
      const r = await api("/api/habitos", { method: "POST", body: JSON.stringify(corpo) });
      // active default is 1; if user chose inactive, patch
      if (!active && r?.id) {
        await api(`/api/habitos/${encodeURIComponent(r.id)}`, { method: "PATCH", body: JSON.stringify({ active: false }) });
      }
      aviso("Pergunta criada.");
    }
    limparFormCheck();
    await recarregarAjustes();
  });
});

$("#habitos-check-lista")?.addEventListener("click", (ev) => {
  const btnDel = ev.target.closest("[data-habito-del]");
  if (btnDel) {
    const id = btnDel.dataset.habitoDel;
    if (!confirm("Excluir esta pergunta definitivamente? Só funciona se não houver registros.")) return;
    comTrava(async () => {
      try {
        await api(`/api/habitos/${encodeURIComponent(id)}`, { method: "DELETE" });
        aviso("Pergunta excluída.");
        await recarregarAjustes();
      } catch (e) {
        if (e.message !== "nao autorizado") aviso(e.message, "erro");
      }
    });
    return;
  }
  const botao = ev.target.closest("[data-habito-toggle]");
  if (botao) {
    const id = botao.dataset.habitoToggle;
    const ativo = botao.dataset.ativo !== "1";
    comTrava(async () => {
      await api(`/api/habitos/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ active: ativo }) });
      aviso(ativo ? "Pergunta ativada." : "Pergunta desativada.");
      await recarregarAjustes();
    });
    return;
  }
  const btnEdit = ev.target.closest("[data-check-editar]");
  if (btnEdit) {
    const id = btnEdit.dataset.checkEditar;
    const h = (estado.habitos || []).find((x) => x.id === id);
    if (!h) return;
    preencherFormCheck(h);
    return;
  }
});

$("#habitos-lista").addEventListener("click", (ev) => {
  const btnDel = ev.target.closest("[data-habito-del]");
  if (btnDel) {
    const id = btnDel.dataset.habitoDel;
    if (!confirm("Excluir este hábito definitivamente? Só funciona se não houver registros.")) return;
    comTrava(async () => {
      try {
        await api(`/api/habitos/${encodeURIComponent(id)}`, { method: "DELETE" });
        aviso("Hábito excluído.");
        limparFormHabito();
        await recarregarAjustes();
      } catch (e) {
        if (e.message !== "nao autorizado") aviso(e.message, "erro");
      }
    });
    return;
  }

  const botao = ev.target.closest("[data-habito-toggle]");
  if (botao) {
    const id = botao.dataset.habitoToggle;
    const ativo = botao.dataset.ativo !== "1";
    comTrava(async () => {
      await api(`/api/habitos/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify({ active: ativo }),
      });
      aviso(ativo ? "Hábito ativado." : "Hábito desativado.");
      await recarregarAjustes();
    });
    return;
  }

  const btnEdit = ev.target.closest("[data-habito-editar]");
  if (btnEdit) {
    const id = btnEdit.dataset.habitoEditar;
    const h = (estado.habitos || []).find((x) => x.id === id);
    if (!h) return;
    preencherFormHabito(h);
    return;
  }
});

$("#form-habito").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const form = ev.target;
  const dados = new FormData(form);
  const id = String(dados.get("id") || "").trim();
  const label = String(dados.get("label") || "").trim();
  const unit = String(dados.get("unit") || "").trim();
  const metaRaw = String(dados.get("meta") || "").replace(",", ".").trim();
  const defRaw = String(dados.get("default_value") || "").replace(",", ".").trim();
  const emoji = String(dados.get("emoji") || "").trim();
  if (!label || !unit) return;

  const logMode = unidadeModoRegistro(unit);
  const repRepeat = String(dados.get("rep_repeat") || "1") === "1";
  const repPresets = logMode === "set" ? (repRepeat ? [10, 12, 15, 20] : []) : [];

  const corpo = { label, unit, log_mode: logMode, rep_presets: repPresets };
  if (emoji) corpo.emoji = emoji;
  else corpo.emoji = "";

  if (defRaw) {
    const v = Number(defRaw);
    if (!Number.isFinite(v) || v <= 0) {
      aviso("O valor padrão precisa ser maior que zero.", "erro");
      return;
    }
    corpo.default_value = v;
  } else {
    corpo.default_value = null;
  }

  const metaTipo = String(dados.get("meta_tipo") || "none");
  if (metaTipo === "none" || !metaRaw) {
    corpo.meta = null;
  } else {
    const valor = Number(metaRaw);
    if (!Number.isFinite(valor) || valor <= 0) {
      aviso("A meta precisa ser maior que zero.", "erro");
      return;
    }
    if (metaTipo === "sum_day") corpo.meta = { valor, periodo: "day", modo: "sum" };
    else if (metaTipo === "sum_week") corpo.meta = { valor, periodo: "week", modo: "sum" };
    else if (metaTipo === "sessions") corpo.meta = { valor, periodo: "week", modo: "sessions" };
    else corpo.meta = { valor, periodo: "week", modo: "days" };
  }

  comTrava(async () => {
    if (id) {
      await api(`/api/habitos/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: JSON.stringify(corpo),
      });
      aviso("Hábito atualizado.");
    } else {
      await api("/api/habitos", { method: "POST", body: JSON.stringify(corpo) });
      aviso("Hábito criado.");
    }
    limparFormHabito();
    await recarregarAjustes();
  });
});

const _lembretePend = new Map();

function _aplicarSlotsLocal(habitId, slots) {
  const set = new Set(slots);
  const outros = (estado.lembretes ?? []).filter((l) => l.habit_id !== habitId);
  const atuais = (estado.lembretes ?? []).filter((l) => l.habit_id === habitId);
  const porSlot = new Map(atuais.map((r) => [r.slot, r]));
  const base = atuais[0] || { habit_id: habitId, prompt: "", weekdays: "1234567", kind: "simple", follow_up_minutes: null, cooldown_minutes: 45, max_skips: 2, additive: 0 };
  const novas = [];
  for (const slot of slots) {
    const ex = porSlot.get(slot);
    if (ex) novas.push({ ...ex, active: 1 });
    else novas.push({ ...base, id: `tmp-${habitId}-${slot}`, habit_id: habitId, slot, active: 1 });
  }
  // keep inactive rows we know about (not needed for UI, but preserve)
  for (const r of atuais) {
    if (!set.has(r.slot)) novas.push({ ...r, active: 0 });
  }
  estado.lembretes = [...outros, ...novas];
}

function _renderCardLembrete(habitId) {
  const card = Array.from(document.querySelectorAll('#lembretes [data-lembrete-slot]')).find((b) => b.dataset.lembreteSlot === habitId)?.closest('.lembrete-card');
  const rows = (estado.lembretes ?? []).filter((l) => l.habit_id === habitId);
  const ativos = new Set(rows.filter((r) => r.active).map((r) => r.slot));
  // update buttons
  document.querySelectorAll('#lembretes [data-lembrete-slot]').forEach((btn) => {
    if (btn.dataset.lembreteSlot !== habitId) return;
    const on = ativos.has(btn.dataset.slot);
    btn.classList.toggle("ativa", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
  });
  // update resumo
  if (card) {
    const resumo = card.querySelector(".gestao-texto .suave");
    if (resumo) resumo.textContent = ativos.size ? `${ativos.size} horário${ativos.size === 1 ? "" : "s"} ligado${ativos.size === 1 ? "" : "s"}` : "sem lembrete ligado";
  }
}

function _agendarSalvarLembrete(habitId, slots) {
  const prev = _lembretePend.get(habitId);
  if (prev?.timer) clearTimeout(prev.timer);
  const snapshot = prev?.snapshot ?? (estado.lembretes ?? []).filter((l) => l.habit_id === habitId).map((r) => ({ ...r }));
  const versao = (prev?.versao ?? 0) + 1;
  const timer = setTimeout(async () => {
    const pend = _lembretePend.get(habitId);
    if (!pend || pend.versao !== versao) return;
    pend.timer = null;
    pend.emVoo = true;
    try {
      await api(`/api/lembretes/${encodeURIComponent(habitId)}`, {
        method: "PUT",
        body: JSON.stringify({ slots: pend.slots }),
      });
      const cur = _lembretePend.get(habitId);
      if (cur && cur.versao === versao && !cur.timer) _lembretePend.delete(habitId);
    } catch (e) {
      const cur = _lembretePend.get(habitId);
      if (cur && cur.versao === versao) {
        const outros = (estado.lembretes ?? []).filter((l) => l.habit_id !== habitId);
        estado.lembretes = [...outros, ...snapshot];
        _renderCardLembrete(habitId);
        _lembretePend.delete(habitId);
      }
      if (e.message !== "nao autorizado") aviso(e.message, "erro");
    }
  }, 300);
  _lembretePend.set(habitId, { slots: [...slots], timer, snapshot, versao, emVoo: false });
}

$("#lembretes").addEventListener("click", (ev) => {
  const slotBtn = ev.target.closest("[data-lembrete-slot]");
  if (slotBtn) {
    const habitId = slotBtn.dataset.lembreteSlot;
    const slot = slotBtn.dataset.slot;
    const rows = (estado.lembretes ?? []).filter((l) => l.habit_id === habitId);
    const ativos = new Set(rows.filter((r) => r.active).map((r) => r.slot));
    if (ativos.has(slot)) ativos.delete(slot); else ativos.add(slot);
    const lista = [...ativos].sort();
    _aplicarSlotsLocal(habitId, lista);
    _renderCardLembrete(habitId);
    _agendarSalvarLembrete(habitId, lista);
    return;
  }

  const limpar = ev.target.closest("[data-lembrete-limpar]");
  if (limpar) {
    const id = limpar.dataset.lembreteLimpar;
    _aplicarSlotsLocal(id, []);
    _renderCardLembrete(id);
    _agendarSalvarLembrete(id, []);
    return;
  }
});

// ---------------------------------------------------------------------------
// Inicio
// ---------------------------------------------------------------------------

// Limpa chaves antigas da skin Pixel/skins de treino removidas.
try {
  localStorage.removeItem("habitos_tema");
  localStorage.removeItem("habitos_skin_treino");
} catch {
  // localStorage indisponivel
}

(async function iniciar() {
  try {
    await api("/api/me");
    mostrarApp();
    await carregarTudo();
    retomarTreinoSeHouver();
  } catch {
    mostrarLogin();
  }
})();

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
