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
  hoje: null,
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

function hora(epoch) {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: estado.tz,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(epoch * 1000));
}

function dataLonga(iso) {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: estado.tz,
      weekday: "long",
      day: "2-digit",
      month: "2-digit",
    }).format(new Date(`${iso}T12:00:00Z`));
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

    await Promise.all([carregarHoje(), carregarLembretes()]);
    estado.semanaCarregada = false;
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
  renderLembretes(dados.lembretes ?? []);
}

// ---------------------------------------------------------------------------
// Render: hoje
// ---------------------------------------------------------------------------

function placar(linha) {
  const meta = linha.meta;
  if (!meta) return null;
  if (meta.modo === "sessions") {
    return `${fmt(linha.meta_feita)} de ${fmt(meta.valor)} ${
      meta.valor === 1 ? "sessão" : "sessões"
    } esta semana`;
  }
  const principal = linha.valores[0] ?? { hoje: 0, semana: 0 };
  const feito = meta.periodo === "week" ? principal.semana : principal.hoje;
  return `${fmt(feito)} / ${fmt(meta.valor)} ${linha.item.unit}`;
}

function percentual(linha) {
  const meta = linha.meta;
  if (!meta || meta.valor <= 0) return null;
  if (meta.modo === "sessions") {
    return Math.min(100, Math.round((linha.meta_feita / meta.valor) * 100));
  }
  const principal = linha.valores[0] ?? { hoje: 0, semana: 0 };
  const feito = meta.periodo === "week" ? principal.semana : principal.hoje;
  return Math.min(100, Math.round((feito / meta.valor) * 100));
}

function detalheHoje(linha) {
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
  const emoji = item.emoji || "•";

  let acoes = "";
  if (item.kind === "pair" && item.filhos.length) {
    const partes = [item, ...item.filhos].map(
      (f) => `${fmt(f.default_value ?? 0)} ${f.unit}`
    );
    acoes = `<button class="botao" type="button" data-sessao="${esc(item.id)}">Sessão (${esc(
      partes.join(" · ")
    )})</button>`;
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

  return `<article class="cartao-habito${linha.bateu ? " bateu" : ""}">
    <header>
      <span class="emoji" aria-hidden="true">${esc(emoji)}</span>
      <div class="rotulo">
        <h3>${esc(item.label)}</h3>
        <p class="placar">${esc(linhaPlacar)}</p>
        ${placarTxt && detalhe ? `<p class="suave detalhe">${esc(detalhe)}</p>` : ""}
      </div>
      ${pct !== null ? `<span class="selo">${pct}%</span>` : ""}
    </header>
    ${
      pct !== null
        ? `<div class="barra" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div>`
        : ""
    }
    <div class="acoes">${acoes}</div>
  </article>`;
}

function renderHoje(dados) {
  const cartoes = (dados.habitos ?? []).map(cartao).join("");
  $("#cartoes").innerHTML = cartoes || `<p class="suave">Nenhum hábito ativo.</p>`;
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

function renderEventos(eventos) {
  const grupos = gruposDe(eventos);
  if (!grupos.length) {
    $("#eventos").innerHTML = `<li class="vazio suave">Nada registrado ainda hoje.</li>`;
    return;
  }

  $("#eventos").innerHTML = grupos
    .map((g) => {
      const porRotulo = new Map();
      for (const e of g.itens) {
        const r = rotulo(e.label);
        if (!porRotulo.has(r)) porRotulo.set(r, []);
        porRotulo.get(r).push(`${fmt(e.value)} ${e.unit}`);
      }
      const descricao = [...porRotulo]
        .map(([r, valores]) => `${r}: ${valores.join(" + ")}`)
        .join(" · ");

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

function renderLembretes(lembretes) {
  if (!lembretes.length) {
    $("#lembretes").innerHTML = `<li class="vazio suave">Nenhum lembrete ativo.</li>`;
    return;
  }

  const porHabito = new Map();
  for (const l of lembretes) {
    let grupo = porHabito.get(l.habit_id);
    if (!grupo) {
      grupo = { label: rotulo(l.label), slots: [], cooldown: l.cooldown_minutes, itens: [] };
      porHabito.set(l.habit_id, grupo);
    }
    grupo.slots.push(l.slot);
    grupo.itens.push(l);
  }

  const cartoes = [...porHabito.values()].map((g) => {
    const slots = [...new Set(g.slots)].sort();
    const intervalos = [];
    for (let i = 1; i < slots.length; i++) {
      const [h1, m1] = slots[i - 1].split(":").map(Number);
      const [h2, m2] = slots[i].split(":").map(Number);
      intervalos.push(h2 * 60 + m2 - (h1 * 60 + m1));
    }
    const mesmoPasso =
      intervalos.length > 0 && intervalos.every((v) => v === intervalos[0]);
    const cadencia = mesmoPasso ? `a cada ${intervalos[0]} min` : "horários variados";

    const passos = g.itens
      .filter((l) => l.follow_up_minutes)
      .map((l) => `passo 2 em ${l.follow_up_minutes} min`);

    return `<li class="lembrete">
      <div class="lembrete-topo">
        <strong>${esc(g.label)}</strong>
        <span class="suave">${slots.length} ${slots.length === 1 ? "horário" : "horários"} · ${cadencia}</span>
      </div>
      <p class="slots">${slots.map(esc).join(" · ")}</p>
      ${passos.length ? `<p class="suave detalhe">${esc([...new Set(passos)].join(" · "))}</p>` : ""}
    </li>`;
  });

  $("#lembretes").innerHTML = cartoes.join("");
}

// ---------------------------------------------------------------------------
// Escritas
// ---------------------------------------------------------------------------

function aviso(texto, tipo = "ok") {
  const caixa = $("#aviso");
  caixa.textContent = texto;
  caixa.className = `aviso ${tipo}`;
  caixa.hidden = false;
  clearTimeout(aviso.timer);
  aviso.timer = setTimeout(() => {
    caixa.hidden = true;
  }, 3200);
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

async function registrar(habitId, valor) {
  return api("/api/events", {
    method: "POST",
    body: JSON.stringify({
      habit_id: habitId,
      value: valor,
      idempotency_key: `pwa:${crypto.randomUUID()}`,
    }),
  });
}

async function registrarSessao(item) {
  const sessao = `ses_${crypto.randomUUID()}`;
  // O pai carrega a primeira unidade (min) e os filhos o resto (km).
  for (const alvo of [item, ...item.filhos]) {
    await api("/api/events", {
      method: "POST",
      body: JSON.stringify({
        habit_id: alvo.id,
        value: Number(alvo.default_value) > 0 ? Number(alvo.default_value) : 1,
        session_id: sessao,
        idempotency_key: `pwa:${crypto.randomUUID()}`,
      }),
    });
  }
}

$("#cartoes").addEventListener("click", (ev) => {
  const botao = ev.target.closest("[data-add], [data-sessao]");
  if (!botao) return;

  if (botao.dataset.add) {
    const id = botao.dataset.add;
    const valor = Number(botao.dataset.valor);
    comTrava(async () => {
      await registrar(id, valor);
      aviso("Registrado.");
      await carregarHoje();
      estado.semanaCarregada = false;
    });
    return;
  }

  if (botao.dataset.sessao) {
    const id = botao.dataset.sessao;
    comTrava(async () => {
      const linha = (estado.hoje?.habitos ?? []).find((l) => l.item.id === id);
      if (!linha) throw new Error("hábito não encontrado");
      await registrarSessao(linha.item);
      aviso("Sessão registrada.");
      await carregarHoje();
      estado.semanaCarregada = false;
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
  comTrava(async () => {
    await registrar(id, valor);
    campo.value = "";
    aviso("Registrado.");
    await carregarHoje();
    estado.semanaCarregada = false;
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
  });
});

// ---------------------------------------------------------------------------
// Inicio
// ---------------------------------------------------------------------------

(async function iniciar() {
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
