/**
 * Monitor de corrida/caminhada — logica pura, sem DOM.
 *
 * Fica separado do `app.js` de proposito: o rastreamento (watchPosition,
 * filtros e calculos) pode ser reaproveitado por um Foreground Service no APK
 * sem arrastar a tela junto.
 *
 * Regras:
 *   - `watchPosition` com `enableHighAccuracy: true`, sem pausar.
 *   - ignora pontos com accuracy > 30 m;
 *   - ignora deslocamento < 3 m (ruido de GPS parado);
 *   - distancia/ritmo sao recalculados no Worker ao salvar.
 *
 * Exposto em `window.MonitorTreino` para o script classico do PWA.
 */
(function () {
  "use strict";

  const RAIO_TERRA_M = 6371000;
  const ACCURACY_MAX_M = 30;
  const DESLOCAMENTO_MIN_M = 3;

  const rad = (graus) => (graus * Math.PI) / 180;

  /** Distancia em metros entre [lat, lng, t] (haversine). */
  function distanciaEntre(a, b) {
    const dLat = rad(b[0] - a[0]);
    const dLng = rad(b[1] - a[1]);
    const lat1 = rad(a[0]);
    const lat2 = rad(b[0]);
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    return 2 * RAIO_TERRA_M * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  function distanciaTotal(coords) {
    let total = 0;
    for (let i = 1; i < coords.length; i++) total += distanciaEntre(coords[i - 1], coords[i]);
    return total;
  }

  /** segundos por km; null quando a distancia e minima. */
  function ritmoSegPorKm(duracaoSec, distanciaM) {
    if (!Number.isFinite(duracaoSec) || !Number.isFinite(distanciaM) || distanciaM < 10) {
      return null;
    }
    return duracaoSec / (distanciaM / 1000);
  }

  /** 3725 -> "1:02:05"; 185 -> "3:05". */
  function formatarDuracao(seg) {
    const total = Math.max(0, Math.floor(Number(seg) || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(2, "0");
    const ss = String(s).padStart(2, "0");
    return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
  }

  /** 332 -> "5:32" (min/km). */
  function formatarRitmo(segPorKm) {
    if (segPorKm === null || !Number.isFinite(segPorKm) || segPorKm <= 0) return "—";
    const total = Math.round(segPorKm);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  /** 1234.5 -> "1,23" (km). */
  function formatarDistanciaKm(metros) {
    const km = Math.max(0, Number(metros) || 0) / 1000;
    return km.toLocaleString("pt-BR", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  /**
   * Desenha o trajeto num SVG normalizado, sem mapa externo.
   *
   * Usa projecao equirretangular (corrige a longitude pelo cosseno da latitude
   * media) e preserva a proporcao dentro da caixa. Devolve o `d` do path e as
   * posicoes de inicio/fim para as bolinhas.
   */
  function svgTrajeto(coords, largura = 320, altura = 180, margem = 14) {
    const pontos = Array.isArray(coords) ? coords : [];
    if (pontos.length < 2) return { d: "", inicio: null, fim: null };

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    for (const p of pontos) {
      if (!Array.isArray(p)) continue;
      const lat = Number(p[0]);
      const lng = Number(p[1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    }
    if (!Number.isFinite(minLat) || !Number.isFinite(minLng)) {
      return { d: "", inicio: null, fim: null };
    }

    const latMedia = ((minLat + maxLat) / 2) * (Math.PI / 180);
    const fatorLng = Math.cos(latMedia) || 1;
    const xs = pontos.map((p) => Number(p[1]) * fatorLng);
    const ys = pontos.map((p) => Number(p[0]));
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);

    const larguraUtil = Math.max(1, largura - margem * 2);
    const alturaUtil = Math.max(1, altura - margem * 2);
    const spanX = maxX - minX;
    const spanY = maxY - minY;
    const escalaX = spanX > 1e-12 ? larguraUtil / spanX : Infinity;
    const escalaY = spanY > 1e-12 ? alturaUtil / spanY : Infinity;
    const escala = Number.isFinite(Math.min(escalaX, escalaY))
      ? Math.min(escalaX, escalaY)
      : 1;

    const usadoX = spanX * escala;
    const usadoY = spanY * escala;
    const offX = margem + (larguraUtil - usadoX) / 2;
    const offY = margem + (alturaUtil - usadoY) / 2;

    const projetar = (i) => {
      const x = offX + (xs[i] - minX) * escala;
      // Norte para cima: inverte o eixo Y do SVG.
      const y = offY + (maxY - ys[i]) * escala;
      return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
    };

    let d = "";
    let dGap = "";
    let anterior = null;
    for (let i = 0; i < pontos.length; i++) {
      const [x, y] = projetar(i);
      if (i === 0) {
        d += `M${x} ${y}`;
      } else if (pontos[i][3]) {
        // Trecho sem GPS: liga os dois pontos com linha tracejada e recomeca
        // o trajeto solido no ponto de retomada.
        dGap += `${dGap ? " " : ""}M${anterior[0]} ${anterior[1]} L${x} ${y}`;
        d += ` M${x} ${y}`;
      } else {
        d += ` L${x} ${y}`;
      }
      anterior = [x, y];
    }

    return {
      d,
      dGap,
      inicio: projetar(0),
      fim: projetar(pontos.length - 1),
    };
  }

  function escXml(texto) {
    return String(texto ?? "").replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&apos;",
    })[c]);
  }

  function isoDeEpoch(seg) {
    return new Date(Number(seg) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
  }

  /** GPX 1.1 compativel com Strava (trkpt + time), preservando pausas em <trkseg> separados. */
  function gpx(opcoes = {}) {
    const nome = opcoes.nome || "Treino";
    const coords = Array.isArray(opcoes.coords) ? opcoes.coords : [];
    const segmentos = [];
    let atual = [];
    for (const p of coords) {
      if (!Array.isArray(p)) continue;
      const lat = Number(p[0]);
      const lng = Number(p[1]);
      const t = Number(p[2]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (p[3] && atual.length) {
        segmentos.push(atual);
        atual = [];
      }
      const hora = Number.isFinite(t) && t > 0 ? `<time>${isoDeEpoch(t)}</time>` : "";
      atual.push(`      <trkpt lat="${lat}" lon="${lng}">${hora}</trkpt>`);
    }
    if (atual.length) segmentos.push(atual);
    const corpoSegs = (segmentos.length ? segmentos : [[]])
      .map((seg) => `    <trkseg>\n${seg.join("\n")}\n    </trkseg>`)
      .join("\n");

    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="habitos-cloud" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata>
    <name>${escXml(nome)}</name>
    <time>${isoDeEpoch(opcoes.inicio || Date.now() / 1000)}</time>
  </metadata>
  <trk>
    <name>${escXml(nome)}</name>
${corpoSegs}
  </trk>
</gpx>
`;
  }

  /**
   * Rastreador: encapsula o watchPosition e a lista de pontos aceitos.
   *
   * Callbacks: `onStatus(texto)`, `onPonto(resumo)` e `onErro(mensagem)`.
   * `finalizar()` para o watch e devolve o payload aceito pela API.
   */
  class Rastreador {
    constructor(opcoes = {}) {
      this.onStatus = opcoes.onStatus || function () {};
      this.onPonto = opcoes.onPonto || function () {};
      this.onErro = opcoes.onErro || function () {};
      this.pontos = [];
      this.inicioMs = null;
      this.fimMs = null;
      this.distanciaM = 0;
      this.ultimo = null;
      this.watchId = null;
      this.ativo = false;
      this.recebeuPonto = false;
    }

    iniciar(opcoes = {}) {
      if (this.ativo) return true;
      if (!navigator.geolocation || typeof navigator.geolocation.watchPosition !== "function") {
        this.onErro("GPS indisponível neste navegador.");
        return false;
      }

      const pontos = Array.isArray(opcoes.pontos)
        ? opcoes.pontos
            .filter((p) => Array.isArray(p) && p.length >= 3)
            .map((p) => p.slice())
        : [];

      const distanciaCalculada = distanciaTotal(pontos);
      const distanciaOpc = Number(opcoes.distanciaM);
      this.ativo = true;
      this.inicioMs = Number(opcoes.inicioMs) > 0 ? Number(opcoes.inicioMs) : Date.now();
      this.fimMs = null;
      this.pontos = pontos;
      this.distanciaM =
        opcoes.distanciaM !== undefined && opcoes.distanciaM !== null && Number.isFinite(distanciaOpc)
          ? Math.max(distanciaOpc, distanciaCalculada)
          : distanciaCalculada;
      this.ultimo = this.pontos.length ? this.pontos[this.pontos.length - 1] : null;
      this.recebeuPonto = this.pontos.length > 0;
      // Ao retomar, o primeiro ponto novo fecha o buraco do GPS: a distancia
      // desde o ultimo ponto salvo continua sendo somada, o trecho e marcado
      // para aparecer tracejado no SVG e virar um novo <trkseg> no GPX.
      this.gapPendente = Boolean(opcoes.gapFromPrevious) && this.pontos.length > 0;
      this.onStatus("Buscando GPS...");

      this.watchId = navigator.geolocation.watchPosition(
        (pos) => this._receber(pos),
        (err) => this._erro(err),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
      );
      return true;
    }

    _receber(pos) {
      if (!this.ativo || !pos || !pos.coords) return;
      const { latitude, longitude, accuracy } = pos.coords;
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

      if (Number.isFinite(accuracy) && accuracy > ACCURACY_MAX_M) {
        this.onStatus(`Sinal fraco (precisão ${Math.round(accuracy)} m)...`);
        return;
      }

      const tBruto = Number.isFinite(pos.timestamp)
        ? Math.floor(pos.timestamp / 1000)
        : Math.floor(Date.now() / 1000);
      // Garante ordem cronologica mesmo se o Android devolver fix em cache ou
      // houver pequeno ajuste de relogio apos retomar o app.
      const t = this.ultimo ? Math.max(tBruto, Number(this.ultimo[2]) || 0) : tBruto;
      const ponto = [latitude, longitude, t];

      if (this.ultimo) {
        const deslocamento = distanciaEntre(this.ultimo, ponto);
        if (deslocamento < DESLOCAMENTO_MIN_M) return;
        this.distanciaM += deslocamento;
      }

      if (this.gapPendente) {
        ponto.push(1);
        this.gapPendente = false;
      }

      this.pontos.push(ponto);
      this.ultimo = ponto;
      this.recebeuPonto = true;
      this.onStatus("Monitorando");
      this.onPonto({
        ponto,
        pontos: this.pontos.length,
        distanciaM: this.distanciaM,
        duracaoSec: this.duracaoSec(),
      });
    }

    _erro(err) {
      const codigo = err && err.code;
      if (codigo === 1) {
        this.onErro("Permita o acesso à localização para monitorar.");
      } else if (codigo === 2) {
        this.onErro("GPS sem sinal. Vá para um lugar aberto.");
      } else {
        this.onErro("O GPS demorou a responder. Continuo tentando...");
      }
    }

    duracaoSec() {
      if (!this.inicioMs) return 0;
      const fim = this.fimMs || Date.now();
      return Math.max(0, Math.round((fim - this.inicioMs) / 1000));
    }

    /** Para o watch e devolve o payload; `null` se nem iniciou. */
    finalizar() {
      if (!this.inicioMs) return null;
      this.ativo = false;
      this.fimMs = Date.now();
      this._pararWatch();

      const inicio = Math.floor(this.inicioMs / 1000);
      const ultimoPontoSec = this.ultimo ? Number(this.ultimo[2]) || 0 : 0;
      const fim = Math.max(Math.floor(this.fimMs / 1000), ultimoPontoSec, inicio + 1);
      return {
        started_at: inicio,
        ended_at: fim,
        duration_sec: Math.max(this.duracaoSec(), fim - inicio),
        distance_m: Math.round(this.distanciaM * 10) / 10,
        coords: this.pontos.map((p) => p.slice()),
      };
    }

    /** Descarta sem salvar (usado em erro fatal / desistencia). */
    cancelar() {
      this.ativo = false;
      this._pararWatch();
      this.inicioMs = null;
      this.fimMs = null;
      this.pontos = [];
      this.distanciaM = 0;
      this.ultimo = null;
      this.recebeuPonto = false;
    }

    _pararWatch() {
      if (this.watchId !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(this.watchId);
      }
      this.watchId = null;
    }
  }

  window.MonitorTreino = {
    ACCURACY_MAX_M,
    DESLOCAMENTO_MIN_M,
    Rastreador,
    distanciaEntre,
    distanciaTotal,
    ritmoSegPorKm,
    formatarDuracao,
    formatarRitmo,
    formatarDistanciaKm,
    svgTrajeto,
    gpx,
  };
})();
