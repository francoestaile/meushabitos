(function () {
  "use strict";

  var MODO_PADRAO = "auto";
  var MODOS = ["auto", "claro", "escuro"];
  var CHAVE_MODO = "habitos.modo";

  function ler(chave) {
    try { return localStorage.getItem(chave); } catch (e) { return null; }
  }
  function gravar(chave, valor) {
    try { localStorage.setItem(chave, valor); } catch (e) {}
  }

  var modo = ler(CHAVE_MODO);
  if (MODOS.indexOf(modo) < 0) modo = MODO_PADRAO;

  try {
    var params = new URLSearchParams(location.search);
    var qModo = params.get("modo") || params.get("tema");
    if (MODOS.indexOf(qModo) >= 0) {
      modo = qModo;
      gravar(CHAVE_MODO, modo);
      params.delete("modo");
      params.delete("tema");
      params.delete("skin");
      var qs = params.toString();
      history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
    }
  } catch (e) {}

  var sistemaEscuro = false;
  try {
    sistemaEscuro = window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch (e) {}

  function modoEfetivo() {
    if (modo === "claro" || modo === "escuro") return modo;
    return sistemaEscuro ? "escuro" : "claro";
  }

  function aplicar() {
    var raiz = document.documentElement;
    var efetivo = modoEfetivo();
    raiz.setAttribute("data-modo", efetivo);
    raiz.style.colorScheme = efetivo;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute("content", efetivo === "escuro" ? "#131A22" : "#E4E9EE");
    }
    try {
      document.dispatchEvent(
        new CustomEvent("aparencia:mudou", {
          detail: { modo: modo, efetivo: efetivo },
        })
      );
    } catch (e) {}
  }

  aplicar();

  try {
    var mq = window.matchMedia("(prefers-color-scheme: dark)");
    var aoMudar = function () {
      sistemaEscuro = mq.matches;
      if (modo === "auto") aplicar();
    };
    if (mq.addEventListener) mq.addEventListener("change", aoMudar);
    else if (mq.addListener) mq.addListener(aoMudar);
  } catch (e) {}

  window.Aparencia = {
    obter: function () {
      return { modo: modo, efetivo: modoEfetivo() };
    },
    definirModo: function (valor) {
      if (MODOS.indexOf(valor) < 0) return;
      modo = valor;
      gravar(CHAVE_MODO, modo);
      aplicar();
    },
  };
})();
