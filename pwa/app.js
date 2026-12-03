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
};

const numero = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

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

const MASCOTES = [
  "/assets/personagem_urso.png",
  "/assets/personagem_robo.png",
  "/assets/personagem_etezinho.png",
  "/assets/personagem_fera.png",
  "/assets/personagem_barbudo.png",
  "/assets/personagem_pe_grande.png",
  "/assets/personagem_eterrobo.png",
  "/assets/personagem_mao_sistina.png",
  "/assets/personagem_drag_queen.png",
];

function diaNumero(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  if (!m) return Math.floor(Date.now() / 86400000);
  return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
}

function mascoteDoDia(iso) {
  const idx = ((diaNumero(iso) % MASCOTES.length) + MASCOTES.length) % MASCOTES.length;
  return MASCOTES[idx];
}

function aplicarMascote(iso) {
  const img = $("#mascote");
  if (img) img.src = mascoteDoDia(iso);
}

function iconeHabitHtml(item, extraClass = "") {
  const emoji = item.emoji || "•";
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

    await Promise.all([carregarHoje(), carregarLembretes(), carregarHabitos()]);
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

async function carregarProgresso(forcar = false) {
  if (estado.progressoCarregada && !forcar) return;
  const dados = await api("/api/stats?days=365");
  estado.stats = dados;

  const ativos = dados.habitos ?? [];
  const atual =
    estado.statsHabito && ativos.some((h) => h.id === estado.statsHabito)
      ? estado.statsHabito
      : ativos[0]?.id ?? null;
  estado.statsHabito = atual;

  const seletor = $("#seletor-habito");
  seletor.innerHTML = ativos
    .map(
      (h) =>
        `<option value="${esc(h.id)}"${h.id === atual ? " selected" : ""}>${esc(
          `${h.emoji ? h.emoji + " " : ""}${h.label}`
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
      : (meta.valor === 1 ? "vez" : "vezes");
    return `${fmt(linha.meta_feita)} de ${fmt(meta.valor)} ${unidade} esta semana`;
  }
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

function detalheHoje(linha) {
  if (linha.item.log_mode === "set") return resumoSeries(linha);
  return linha.valores
    .filter((v) => Number(v.hoje) > 0)
    .map((v) => `${fmt(v.hoje)} ${v.unit}`)
    .join(" · ");
}

function cartao(linha) {
  const item = linha.item;
  const pct = percentual(linha);
  const placarTxt = placar(linha);
  const detalhe = detalheHoje(linha);
  let acoes = "";
  if (item.kind === "pair" && item.filhos.length) {
    const partes = [item, ...item.filhos].map(
      (f) => `${fmt(f.default_value ?? 0)} ${f.unit}`
    );
    acoes = `<button class="botao" type="button" data-sessao="${esc(item.id)}">Sessão (${esc(
      partes.join(" · ")
    )})</button>`;
  } else if (item.log_mode === "set") {
    const presets = Array.isArray(item.rep_presets) && item.rep_presets.length ? item.rep_presets : [10, 12, 15, 20];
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

  const linhaPlacar = placarTxt ?? (detalhe || "sem meta");
  const seloMeta = "";

  return `<article class="cartao-habito${linha.bateu ? " bateu" : ""}" data-habit-card="${esc(item.id)}">
    <header>
      ${iconeHabitHtml(item)}
      <div class="rotulo">
        <h3>${esc(item.label)}</h3>
        <p class="placar">${esc(linhaPlacar)}</p>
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
    ${linha.bateu ? '<img class="pixel feito-marca" src="/assets/icone_estrela.png" alt="Concluído" width="22" height="22" />' : ""}
  </article>`;
}

function renderHoje(dados) {
  const cartoes = (dados.habitos ?? []).map(cartao).join("");
  $("#cartoes").innerHTML = cartoes || `<p class="suave vazio-estado"><img class="pixel" src="${esc(personagemAleatorio())}" alt="" width="48" height="48" /> Nenhum hábito ativo.</p>`;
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
    porRotulo.get(r).push(`${fmt(e.value)} ${e.unit}`);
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
    $("#eventos").innerHTML = `<li class="vazio suave"><img class="pixel" src="${esc(personagemAleatorio())}" alt="" width="40" height="40" /> Nada registrado ainda hoje.</li>`;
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
// Render: semana e lembretes
// ---------------------------------------------------------------------------

function renderSemana(dados) {
  const enviado = dados.enviado
    ? `<span class="selo verde">enviado</span>`
    : `<span class="selo">ainda não enviado</span>`;

  $("#semana").innerHTML = `
    <div class="semana-topo">
      <strong>${esc(dados.semana ?? "")}</strong>
      ${enviado}
    </div>
    <div class="texto-semana-linhas">${esc(dados.texto ?? "").replace(/\n/g, "<br />")}</div>
    <p class="suave dica">Envio automático: domingo às ${esc(estado.reportSlot)}.</p>
  `;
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
    const unidade = hab.meta.modo === "sessions" ? "sessões" : "vezes";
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
  const dias = estado.stats?.dias ?? [];
  if (!dias.length) {
    $("#heatmap").innerHTML = "";
    return;
  }

  const primeiro = dias[0].data;
  const dow = (new Date(`${primeiro}T12:00:00Z`).getUTCDay() + 6) % 7;
  const celulas = [];
  for (let i = 0; i < dow; i++) {
    celulas.push(`<span class="dia dia-vazio" aria-hidden="true"></span>`);
  }
  for (const dia of dias) {
    const nivel = nivelDia(hab, dia);
    const titulo = tituloDia(hab, dia);
    celulas.push(
      `<button type="button" class="dia nivel-${nivel}" data-data="${esc(dia.data)}" title="${esc(
        titulo
      )}" aria-label="${esc(titulo)}"></button>`
    );
  }

  $("#heatmap").innerHTML = `
    <div class="heatmap-topo">
      <span class="suave">${fmtDataCurta(primeiro)} a ${fmtDataCurta(dias[dias.length - 1].data)}</span>
      <span class="legenda suave">menos
        <i class="dia nivel-0"></i><i class="dia nivel-1"></i><i class="dia nivel-2"></i><i class="dia nivel-3"></i><i class="dia nivel-4"></i>
      mais</span>
    </div>
    <div class="heatmap-grade">${celulas.join("")}</div>`;
}

function renderDiaDetalhe() {
  const alvo = $("#dia-detalhe");
  const dia = estado.diaDetalhe;
  if (!dia) {
    alvo.innerHTML = "";
    return;
  }

  const eventos = dia.eventos ?? [];
  const lista = eventos.length
    ? `<ul class="eventos">${gruposDe(eventos)
        .map(
          (g) => `<li class="evento">
            <span class="hora">${hora(g.quando)}</span>
            <span class="descricao">${esc(descricaoGrupo(g))}</span>
          </li>`
        )
        .join("")}</ul>`
    : `<p class="suave">Nada registrado nesse dia.</p>`;

  alvo.innerHTML = `<h2 class="titulo-secao">${esc(dataLonga(dia.data))}</h2>${lista}`;
}

function renderProgresso() {
  const hab = habitoStats();
  if (!hab) {
    $("#stats-habito").innerHTML = `<p class="suave">Nenhum hábito ativo.</p>`;
    $("#heatmap").innerHTML = "";
    renderDiaDetalhe();
    return;
  }
  renderStatsHabito(hab);
  renderHeatmap(hab);
  renderDiaDetalhe();
}

// ---------------------------------------------------------------------------
// Render: ajustes (habitos e lembretes)
// ---------------------------------------------------------------------------

function metaTexto(h) {
  if (!h.meta) return "sem meta";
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
  if (!pais.length) {
    $("#habitos-lista").innerHTML = `<li class="vazio suave">Nenhum hábito.</li>`;
    return;
  }

  $("#habitos-lista").innerHTML = pais
    .map(
      (h) => `<li class="gestao-item${h.active ? "" : " off"}">
        <div class="gestao-texto">
          <strong>${iconeHabitHtml(h, "icone-inline")} ${esc(h.label)}</strong>
          <span class="suave">${esc(h.alias ? `/${h.alias}` : h.id)} · ${esc(
        h.unit
      )}${h.default_value ? ` · padrão ${fmt(h.default_value)}` : ""} · ${esc(metaTexto(h))}</span>
        </div>
        <div class="acoes-linha">
          <button class="botao-fantasma" type="button" data-habito-editar="${esc(h.id)}">editar</button>
          <button class="botao-fantasma" type="button"
                  data-habito-toggle="${esc(h.id)}" data-ativo="${h.active ? "1" : "0"}">
            ${h.active ? "desativar" : "ativar"}
          </button>
          <button class="botao-fantasma perigo" type="button" data-habito-del="${esc(h.id)}">excluir</button>
        </div>
      </li>`
    )
    .join("");
}

function renderLembretesGestao(pais) {
  if (!pais.length) {
    $("#lembretes").innerHTML = `<li class="vazio suave">Nenhum hábito.</li>`;
    return;
  }

  const porHabito = new Map();
  for (const l of estado.lembretes ?? []) {
    const lista = porHabito.get(l.habit_id) ?? [];
    lista.push(l);
    porHabito.set(l.habit_id, lista);
  }

  $("#lembretes").innerHTML = pais
    .map((h) => {
      const rows = porHabito.get(h.id) ?? [];
      const ativos = rows
        .filter((r) => r.active)
        .map((r) => r.slot)
        .sort();
      const resumo = !rows.length
        ? "sem lembrete"
        : !ativos.length
        ? `desligado (${rows.length} horário${rows.length === 1 ? "" : "s"})`
        : `${ativos.length} horário${ativos.length === 1 ? "" : "s"} · ${listaSlots(ativos)}`;

      const botaoAtivo = rows.length
        ? `<button class="botao-fantasma" type="button"
             data-lembrete-ativo="${esc(h.id)}" data-ativo="${ativos.length ? "1" : "0"}">
             ${ativos.length ? "desligar" : "ligar"}
           </button>`
        : "";

      const avisoHabito = h.active
        ? ""
        : `<span class="suave"> · hábito desativado</span>`;

      return `<li class="gestao-item">
        <div class="gestao-texto">
          <strong>${iconeHabitHtml(h, "icone-inline")} ${esc(h.label)}${avisoHabito}</strong>
          <span class="suave">${esc(resumo)}</span>
        </div>
        ${botaoAtivo}
        <form class="linha-form" data-lembrete-form="${esc(h.id)}">
          <input name="spec" placeholder="07:00-21:00/60 ou 11:30"
                 aria-label="Novo horário de ${esc(h.label)}" />
          <button class="botao-fantasma" type="submit">salvar</button>
        </form>
      </li>`;
    })
    .join("");
}

function renderAjustes() {
  const pais = (estado.habitos ?? []).filter((h) => !h.parent_id);
  renderHabitos(pais);
  renderLembretesGestao(pais);
}

// ---------------------------------------------------------------------------
// Escritas
// ---------------------------------------------------------------------------

function personagemAleatorio() {
  return MASCOTES[Math.floor(Math.random() * MASCOTES.length)];
}

function aviso(texto, tipo = "ok", opcoes = {}) {
  const caixa = $("#aviso");
  const sprite = opcoes.sprite || (tipo === "ok" ? personagemAleatorio() : null);
  caixa.className = `aviso ${tipo}${sprite ? " aviso-pixel" : ""}`;
  caixa.hidden = false;
  clearTimeout(aviso.timer);
  if (sprite) {
    caixa.innerHTML = `<img class="pixel aviso-sprite" src="${esc(sprite)}" alt="" width="48" height="48" /><span class="aviso-texto">${esc(texto)}</span>`;
    aviso.timer = setTimeout(() => { caixa.hidden = true; }, 2500);
  } else {
    caixa.textContent = texto;
    aviso.timer = setTimeout(() => { caixa.hidden = true; }, 3200);
  }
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

async function registrar(habitId, valor, nota) {
  const corpo = {
    habit_id: habitId,
    value: valor,
    idempotency_key: `pwa:${crypto.randomUUID()}`,
  };
  if (nota) corpo.note = nota;
  return api("/api/events", { method: "POST", body: JSON.stringify(corpo) });
}

async function registrarSessao(item, nota) {
  const sessao = `ses_${crypto.randomUUID()}`;
  // O pai carrega a primeira unidade (min) e os filhos o resto (km).
  for (const alvo of [item, ...item.filhos]) {
    const corpo = {
      habit_id: alvo.id,
      value: Number(alvo.default_value) > 0 ? Number(alvo.default_value) : 1,
      session_id: sessao,
      idempotency_key: `pwa:${crypto.randomUUID()}`,
    };
    if (nota) corpo.note = nota;
    await api("/api/events", { method: "POST", body: JSON.stringify(corpo) });
  }
}

function notaDoCartao(habitId) {
  const campo = $(`#cartoes [data-nota="${CSS.escape(habitId)}"]`);
  const valor = campo ? String(campo.value || "").trim() : "";
  return valor || null;
}

$("#cartoes").addEventListener("click", (ev) => {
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

  const botao = ev.target.closest("[data-add], [data-sessao]");
  if (!botao) return;

  if (botao.dataset.add) {
    const id = botao.dataset.add;
    const valor = Number(botao.dataset.valor);
    const nota = notaDoCartao(id);
    comTrava(async () => {
      await registrar(id, valor, nota);
      const antes = (estado.hoje?.habitos ?? []).find((l) => l.item.id === id);
      const unidade = antes?.item?.unit || "";
      let msg = `+${fmt(valor)} ${unidade}`.trim();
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
  renderProgresso();
});

$("#exportar").addEventListener("click", () => {
  window.location.href = "/api/export.csv?days=365";
});

$("#heatmap").addEventListener("click", (ev) => {
  const dia = ev.target.closest("[data-data]");
  if (!dia) return;
  const data = dia.dataset.data;
  comTrava(async () => {
    const dados = await api(`/api/hoje?date=${encodeURIComponent(data)}`);
    estado.diaDetalhe = dados;
    renderDiaDetalhe();
    $("#dia-detalhe").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
});



function limparFormHabito() {
  const form = $("#form-habito");
  if (!form) return;
  form.reset();
  form.querySelector("input[name=id]").value = "";
  const sel = form.querySelector("select[name=meta_tipo]");
  if (sel) sel.value = "days";
  $("#titulo-form-habito").textContent = "Novo hábito";
  $("#btn-salvar-habito").textContent = "Criar hábito";
  const btn = $("#cancelar-edicao-habito");
  if (btn) btn.hidden = true;
}

$("#cancelar-edicao-habito").addEventListener("click", () => {
  limparFormHabito();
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
    const form = $("#form-habito");
    form.querySelector("input[name=id]").value = h.id;
    form.querySelector("input[name=label]").value = h.label || "";
    form.querySelector("input[name=unit]").value = h.unit || "";
    form.querySelector("input[name=default_value]").value =
      h.default_value != null ? String(h.default_value) : "";
    form.querySelector("input[name=meta]").value =
      h.meta && h.meta.valor != null ? String(h.meta.valor) : "";
    const sel = form.querySelector("select[name=meta_tipo]");
    if (sel) {
      if (!h.meta) sel.value = "none";
      else if (h.meta.modo === "days") sel.value = "days";
      else if (h.meta.modo === "sessions") sel.value = "sessions";
      else if (h.meta.periodo === "day") sel.value = "sum_day";
      else sel.value = "sum_week";
    }
    form.querySelector("input[name=emoji]").value = h.emoji || "";
    const lm = form.querySelector("select[name=log_mode]");
    if (lm) lm.value = h.log_mode === "set" ? "set" : "value";
    const rp = form.querySelector("input[name=rep_presets]");
    if (rp) rp.value = Array.isArray(h.rep_presets) && h.rep_presets.length ? h.rep_presets.join(", ") : "10, 12, 15, 20";
    $("#titulo-form-habito").textContent = "Editar hábito";
    $("#btn-salvar-habito").textContent = "Salvar alterações";
    $("#cancelar-edicao-habito").hidden = false;
    form.scrollIntoView({ behavior: "smooth", block: "start" });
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
  const logMode = String(dados.get("log_mode") || "value") === "set" ? "set" : "value";
  const repPresetsRaw = String(dados.get("rep_presets") || "");
  const repPresets = repPresetsRaw
    .split(/[,\s]+/)
    .map((x) => Number(x.replace(",", ".")))
    .filter((x) => Number.isFinite(x) && x > 0);
  if (!label || !unit) return;

  const corpo = { label, unit, log_mode: logMode, rep_presets: [...new Set(repPresets)].slice(0, 12) };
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

  const metaTipo = String(dados.get("meta_tipo") || "days");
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

$("#lembretes").addEventListener("click", (ev) => {
  const botao = ev.target.closest("[data-lembrete-ativo]");
  if (!botao) return;
  const id = botao.dataset.lembreteAtivo;
  const ativo = botao.dataset.ativo !== "1";
  comTrava(async () => {
    await api(`/api/lembretes/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify({ ativo }),
    });
    aviso(ativo ? "Lembretes ligados." : "Lembretes desligados.");
    await recarregarAjustes();
  });
});

$("#lembretes").addEventListener("submit", (ev) => {
  const form = ev.target.closest("[data-lembrete-form]");
  if (!form) return;
  ev.preventDefault();
  const id = form.dataset.lembreteForm;
  const spec = String(form.querySelector("input[name=spec]").value || "").trim();
  if (!spec) return;

  const corpo = /[-\/]/.test(spec) ? { faixa: spec } : { slot: spec };
  comTrava(async () => {
    await api(`/api/lembretes/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(corpo),
    });
    form.reset();
    aviso("Horário atualizado.");
    await recarregarAjustes();
  });
});

// ---------------------------------------------------------------------------
// Inicio
// ---------------------------------------------------------------------------

const TEMAS = ["original", "sky", "blush"];
const TEMA_KEY = "habitos_tema";

function temaAtual() {
  const t = localStorage.getItem(TEMA_KEY);
  return TEMAS.includes(t) ? t : "original";
}

function corNeveDoTema(tema) {
  if (tema === "sky") return "#8EAAF0";
  if (tema === "blush") return "#FDA5F0";
  return "#8C6240";
}

function aplicarTema(tema, opts = {}) {
  const t = TEMAS.includes(tema) ? tema : "original";
  document.documentElement.dataset.theme = t;
  if (opts.persist !== false) localStorage.setItem(TEMA_KEY, t);
  const btn = document.getElementById("tema");
  if (btn) {
    const nomes = { original: "Original", sky: "Sky", blush: "Blush" };
    btn.title = `Paleta: ${nomes[t]} (clique para trocar)`;
    btn.setAttribute("aria-label", `Paleta: ${nomes[t]}. Clique para trocar.`);
  }
  if (opts.reiniciarSnow) iniciarPixelSnow({ force: true });
}

function ciclarTema() {
  const atual = temaAtual();
  const i = TEMAS.indexOf(atual);
  const prox = TEMAS[(i + 1) % TEMAS.length];
  aplicarTema(prox, { reiniciarSnow: true });
}

function iniciarPixelSnow(opts = {}) {
  const el = document.getElementById("pixel-snow");
  if (!el) return;
  const params = new URLSearchParams(location.search);
  const modo = params.get("snow");
  if (modo === "off") { el.innerHTML = ""; el.dataset.ok = "off"; return; }
  if (el.dataset.ok === "1" && !opts.force) return;
  if (!window.initPixelSnow) {
    window.addEventListener("load", () => iniciarPixelSnow(opts), { once: true });
    return;
  }
  if (opts.force) { el.innerHTML = ""; delete el.dataset.ok; }
  const debug = modo === "debug";
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  el.dataset.ok = "1";
  const ctl = window.initPixelSnow(el, {
    color: corNeveDoTema(temaAtual()),
    variant: "square",
    density: debug ? 0.2 : 0.14,
    speed: debug ? 0.55 : 0.4,
    wind: 0.04,
    sway: 0.18,
    flakeSize: 0.75,
    pixelSize: 4,
    depth: 0.4,
    brightness: debug ? 1 : 0.9,
    glow: 0.08,
    twinkle: 0.06,
    accumulate: false,
    mouseInteraction: false,
    intro: !opts.force,
    fade: 0.06,
    opacity: debug ? 0.62 : 0.42,
    lightMode: true,
  });
  if (debug) {
    const ativo = !!ctl;
    const motivo = !ativo ? (reduce ? "prefers-reduced-motion" : "webgl2-indisponivel") : "ok";
    const n = ctl?.count?.() ?? 0;
    setTimeout(() => aviso(`snow ${motivo} · flocos ${n}`, ativo ? "ok" : "erro"), 600);
    console.info("[pixel-snow]", { ativo, motivo, flocos: n, reduce });
  }
}

(async function iniciar() {
  aplicarTema(temaAtual(), { persist: false });
  const temaBtn = document.getElementById("tema");
  if (temaBtn) temaBtn.addEventListener("click", ciclarTema);
  iniciarPixelSnow();
  try {
    await api("/api/me");
    mostrarApp();
    await carregarTudo();
  } catch {
    mostrarLogin();
  }
})();

if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
