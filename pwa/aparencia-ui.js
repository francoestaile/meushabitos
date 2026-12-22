(function () {
  "use strict";

  var A = window.Aparencia;
  if (!A) return;

  var raiz = document.documentElement;
  var radiosModo = Array.prototype.slice.call(document.querySelectorAll('input[name="modo"]'));

  function refletir() {
    var st = A.obter();
    radiosModo.forEach(function (r) {
      r.checked = r.value === st.modo;
    });
  }

  radiosModo.forEach(function (r) {
    r.addEventListener("change", function () {
      if (!r.checked) return;
      A.definirModo(r.value);
      refletir();
    });
  });

  refletir();

  document.addEventListener("aparencia:mudou", refletir);

  var timer = null;
  document.addEventListener("focusin", function (ev) {
    var alvo = ev.target;
    if (!alvo || !alvo.tagName) return;
    if (!/^(INPUT|TEXTAREA|SELECT)$/.test(alvo.tagName)) return;
    clearTimeout(timer);
    raiz.classList.add("digitando");
  });
  document.addEventListener("focusout", function () {
    clearTimeout(timer);
    timer = setTimeout(function () {
      raiz.classList.remove("digitando");
    }, 120);
  });
})();
