/**
 * Gerador 100% client-side da imagem PNG compartilhável do resumo semanal.
 *
 * Formato vertical 1080×1920 (Stories/Status), usando a identidade visual
 * ativa do app (Claro ou Escuro), frases em primeira pessoa sem % nem metas,
 * e compartilhamento nativo via Web Share API com fallback para download.
 */
(function () {
  "use strict";

  const LARGURA = 1080;
  const ALTURA = 1920;

  function fmtNumero(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return "0";
    if (Math.abs(n - Math.round(n)) < 0.005) {
      return Math.round(n).toLocaleString("pt-BR");
    }
    return n.toLocaleString("pt-BR", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
  }

  function plural(n, singular, plur) {
    return n === 1 ? singular : plur;
  }

  function dataCurta(iso) {
    const partes = String(iso || "").split("-");
    if (partes.length !== 3) return String(iso || "");
    return `${partes[2]}/${partes[1]}`;
  }

  function textoPeriodo(dados) {
    const m = /^(\d{4})-W(\d{1,2})$/.exec(String(dados?.semana ?? "").trim());
    const numSemana = m ? `Semana ${Number(m[2])}` : String(dados?.semana ?? "");
    if (dados?.inicio && dados?.fim) {
      return `${dataCurta(dados.inicio)} a ${dataCurta(dados.fim)} • ${numSemana}`;
    }
    return numSemana;
  }

  function valorPorUnidade(item, unidade) {
    const lista = Array.isArray(item?.valores) ? item.valores : [];
    const achado = lista.find(
      (v) => String(v.unit || "").toLowerCase() === unidade.toLowerCase()
    );
    return achado ? Number(achado.semana) || 0 : 0;
  }

  /** Frase natural em primeira pessoa para um hábito na semana (sem % nem metas). */
  function fraseDoHabito(item) {
    const id = String(item?.id || "").toLowerCase();
    const alias = String(item?.alias || "").toLowerCase();
    const label = String(item?.label || "");
    const unit = String(item?.unit || "");
    const dias = Math.max(0, Number(item?.dias) || 0);
    const diasTotal = Math.max(0, Number(item?.dias_total) || 0);
    const sessoes = Math.max(0, Number(item?.sessoes) || 0);
    const principal = Number(item?.valores?.[0]?.semana) || 0;

    // Água
    if (id === "water" || alias === "agua" || /água|agua/i.test(label)) {
      const ml = valorPorUnidade(item, "ml") || principal;
      if (ml <= 0 || dias <= 0) return "Nenhum registro esta semana";
      const d = dias || 1;
      return `Bebi ${fmtNumero(ml)} ml em ${d} ${plural(d, "dia", "dias")}`;
    }

    // Corrida & Caminhada
    if (id === "run_min" || alias === "correr" || /corrida|correr|caminhada/i.test(label)) {
      const km = valorPorUnidade(item, "km");
      const min = valorPorUnidade(item, "min") || (unit === "min" ? principal : 0);
      if (km > 0) {
        const d = dias || 1;
        return d === 1
          ? `Corri ${fmtNumero(km)} km em 1 dia`
          : `Corri ${fmtNumero(km)} km divididos em ${d} dias`;
      }
      if (min > 0) {
        const d = dias || 1;
        return d === 1
          ? `Corri ${fmtNumero(min)} min em 1 dia`
          : `Corri ${fmtNumero(min)} min divididos em ${d} dias`;
      }
      return "Nenhum registro esta semana";
    }

    // Pedal / Bicicleta
    if (
      id === "bike_km" ||
      id === "bike_min" ||
      alias === "pedalar" ||
      /pedal|bicicleta|bike|ciclismo/i.test(label)
    ) {
      const km = valorPorUnidade(item, "km");
      const min = valorPorUnidade(item, "min") || (unit === "min" ? principal : 0);
      const n = sessoes > 0 ? sessoes : dias;
      if (km > 0) {
        const s = n || 1;
        return s === 1
          ? `Pedalei ${fmtNumero(km)} km em 1 sessão`
          : `Pedalei ${fmtNumero(km)} km divididos em ${s} sessões`;
      }
      if (min > 0) {
        const s = n || 1;
        return s === 1
          ? `Pedalei ${fmtNumero(min)} min em 1 sessão`
          : `Pedalei ${fmtNumero(min)} min divididos em ${s} sessões`;
      }
      return "Nenhum registro esta semana";
    }

    // Leitura
    if (
      id === "reading_pages" ||
      alias === "leitura" ||
      /leitura|livro|páginas|paginas/i.test(label) ||
      /^p[aá]ginas?$/i.test(unit)
    ) {
      const pags =
        valorPorUnidade(item, "páginas") ||
        valorPorUnidade(item, "paginas") ||
        valorPorUnidade(item, "pág") ||
        principal;
      if (pags <= 0 || dias <= 0) return "Nenhum registro esta semana";
      const d = dias || 1;
      const un = Math.abs(pags - 1) < 0.005 ? "página" : "páginas";
      return `Li ${fmtNumero(pags)} ${un} em ${d} ${plural(d, "dia", "dias")}`;
    }

    // Peso (medida) — mantém descrição discreta em primeira pessoa
    if (item?.medida || alias === "peso") {
      if (diasTotal <= 0) return "Nenhum registro esta semana";
      return `Registrei meu peso em ${diasTotal} ${plural(diasTotal, "dia", "dias")}`;
    }

    // Hábitos Sim/Não (check)
    if (item?.log_mode === "check") {
      if (dias <= 0) return "Nenhum registro esta semana";
      return `Pratiquei em ${dias} ${plural(dias, "dia", "dias")}`;
    }

    // Outros hábitos quantitativos / séries / repetições
    if (principal > 0 && dias > 0) {
      if (/^min(utos?)?$/i.test(unit)) {
        return `Pratiquei ${fmtNumero(principal)} min em ${dias} ${plural(dias, "dia", "dias")}`;
      }
      if (/^vez(es)?$/i.test(unit)) {
        const un = Math.abs(principal - 1) < 0.005 ? "vez" : "vezes";
        return `Fiz ${fmtNumero(principal)} ${un} em ${dias} ${plural(dias, "dia", "dias")}`;
      }
      return `Fiz ${fmtNumero(principal)} ${unit} em ${dias} ${plural(dias, "dia", "dias")}`;
    }

    if (dias > 0) {
      return `Pratiquei em ${dias} ${plural(dias, "dia", "dias")}`;
    }

    return "Nenhum registro esta semana";
  }

  function paletaAtiva() {
    const modo = document.documentElement.getAttribute("data-modo");
    if (modo === "escuro") {
      return {
        fundo: "#131A22",
        card: "#1A242E",
        trilho: "#243240",
        pilula: "#243240",
        texto: "#E1E6EA",
        texto2: "#8B99A6",
        acento: "#BF9068",
      };
    }
    return {
      fundo: "#D8E0E8",
      card: "#F8FAFC",
      trilho: "#E5EBF1",
      pilula: "#D2DCE6",
      texto: "#141C24",
      texto2: "#475569",
      acento: "#8A5A33",
    };
  }

  function retanguloArredondado(ctx, x, y, w, h, r) {
    const raio = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + raio, y);
    ctx.arcTo(x + w, y, x + w, y + h, raio);
    ctx.arcTo(x + w, y + h, x, y + h, raio);
    ctx.arcTo(x, y + h, x, y, raio);
    ctx.arcTo(x, y, x + w, y, raio);
    ctx.closePath();
  }

  function quebrarLinhas(ctx, texto, maxLargura, maxLinhas) {
    const palavras = String(texto || "").split(/\s+/).filter(Boolean);
    if (!palavras.length) return [""];
    const linhas = [];
    let atual = palavras[0];
    for (let i = 1; i < palavras.length; i++) {
      const teste = `${atual} ${palavras[i]}`;
      if (ctx.measureText(teste).width <= maxLargura) {
        atual = teste;
      } else {
        linhas.push(atual);
        atual = palavras[i];
        if (linhas.length === maxLinhas - 1) {
          for (let j = i + 1; j < palavras.length; j++) atual += ` ${palavras[j]}`;
          break;
        }
      }
    }
    linhas.push(atual);
    if (linhas.length > maxLinhas) {
      linhas.length = maxLinhas;
    }
    const ultima = linhas[linhas.length - 1];
    if (ctx.measureText(ultima).width > maxLargura) {
      let cortada = ultima;
      while (cortada.length > 1 && ctx.measureText(`${cortada}…`).width > maxLargura) {
        cortada = cortada.slice(0, -1);
      }
      linhas[linhas.length - 1] = `${cortada}…`;
    }
    return linhas;
  }

  function carregarImagem(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  async function renderizarCanvas(dados, itensSelecionados) {
    if (document.fonts && document.fonts.ready) {
      try {
        await document.fonts.ready;
      } catch {
        // segue com fonte de fallback
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = LARGURA;
    canvas.height = ALTURA;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Não foi possível inicializar o canvas.");

    const cor = paletaAtiva();
    const fonteBase =
      '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
    const fonteEmoji =
      '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

    // Fundo sólido tonal
    ctx.fillStyle = cor.fundo;
    ctx.fillRect(0, 0, LARGURA, ALTURA);

    const margemX = 84;
    const larguraConteudo = LARGURA - margemX * 2;

    // 1. Topo: logo + "Hábitos"
    const logo = await carregarImagem("/assets/icone_512.png");
    const logoSize = 84;
    const topoY = 128;
    const nomeApp = "Hábitos";
    ctx.font = `700 54px ${fonteBase}`;
    const larguraNome = ctx.measureText(nomeApp).width;
    const gapLogo = 24;
    const larguraTopo = logoSize + gapLogo + larguraNome;
    const topoX = (LARGURA - larguraTopo) / 2;

    if (logo) {
      ctx.save();
      retanguloArredondado(ctx, topoX, topoY, logoSize, logoSize, 22);
      ctx.clip();
      ctx.drawImage(logo, topoX, topoY, logoSize, logoSize);
      ctx.restore();
    } else {
      ctx.fillStyle = cor.acento;
      retanguloArredondado(ctx, topoX, topoY, logoSize, logoSize, 22);
      ctx.fill();
    }

    ctx.fillStyle = cor.texto;
    ctx.font = `700 54px ${fonteBase}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(nomeApp, topoX + logoSize + gapLogo, topoY + logoSize / 2 + 2);

    // 2. Pílula do período
    const periodo = textoPeriodo(dados);
    ctx.font = `600 28px ${fonteBase}`;
    const wPeriodo = ctx.measureText(periodo).width + 64;
    const hPeriodo = 58;
    const xPeriodo = (LARGURA - wPeriodo) / 2;
    const yPeriodo = 264;
    ctx.fillStyle = cor.pilula;
    retanguloArredondado(ctx, xPeriodo, yPeriodo, wPeriodo, hPeriodo, hPeriodo / 2);
    ctx.fill();
    ctx.fillStyle = cor.texto2;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(periodo, LARGURA / 2, yPeriodo + hPeriodo / 2 + 1);

    // 3. Título principal (sem subtítulo)
    ctx.fillStyle = cor.texto;
    ctx.font = `700 66px ${fonteBase}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText("Uma semana de evolução", LARGURA / 2, 368);

    // 4. Corpo: apenas os hábitos selecionados
    const lista = Array.isArray(itensSelecionados) ? itensSelecionados : [];
    const n = lista.length;
    const areaTopo = 500;
    const areaBase = 1756;
    const areaAltura = areaBase - areaTopo;

    let cardAltura = 148;
    let cardGap = 24;
    let tileSize = 92;
    let tamNome = 35;
    let tamFrase = 28;
    let tamEmoji = 44;

    if (n > 0) {
      const alturaNecessaria = n * cardAltura + (n - 1) * cardGap;
      if (alturaNecessaria > areaAltura) {
        const escala = Math.max(0.58, areaAltura / alturaNecessaria);
        cardGap = Math.max(12, Math.floor(cardGap * escala));
        cardAltura = Math.floor((areaAltura - (n - 1) * cardGap) / n);
        tileSize = Math.max(60, Math.min(92, cardAltura - 38));
        tamNome = Math.max(25, Math.min(35, Math.round(35 * escala)));
        tamFrase = Math.max(21, Math.min(28, Math.round(28 * escala)));
        tamEmoji = Math.max(30, Math.min(44, Math.round(tileSize * 0.48)));
      }
    }

    const alturaTotal = n > 0 ? n * cardAltura + (n - 1) * cardGap : 0;
    let y = areaTopo + Math.max(0, Math.floor((areaAltura - alturaTotal) / 2));

    for (const item of lista) {
      ctx.fillStyle = cor.card;
      retanguloArredondado(ctx, margemX, y, larguraConteudo, cardAltura, 28);
      ctx.fill();

      // Ladrilho do emoji
      const padX = Math.max(24, Math.round(cardAltura * 0.2));
      const tileX = margemX + padX;
      const tileY = y + (cardAltura - tileSize) / 2;
      ctx.fillStyle = cor.trilho;
      retanguloArredondado(ctx, tileX, tileY, tileSize, tileSize, 22);
      ctx.fill();

      ctx.font = `${tamEmoji}px ${fonteEmoji}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = cor.texto;
      ctx.fillText(item.emoji || "🎯", tileX + tileSize / 2, tileY + tileSize / 2 + 2);

      // Texto: nome + frase em primeira pessoa
      const textoX = tileX + tileSize + 28;
      const maxTextoW = margemX + larguraConteudo - textoX - padX;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";

      ctx.font = `600 ${tamNome}px ${fonteBase}`;
      const nomeLinhas = quebrarLinhas(ctx, item.label || "Hábito", maxTextoW, 1);

      const frase = fraseDoHabito(item);
      ctx.font = `400 ${tamFrase}px ${fonteBase}`;
      const fraseLinhas = quebrarLinhas(ctx, frase, maxTextoW, 2);

      const hNome = tamNome * 1.18;
      const hFrase = tamFrase * 1.28;
      const gapTexto = Math.max(6, Math.round(tamFrase * 0.24));
      const blocoH = hNome + gapTexto + fraseLinhas.length * hFrase;
      let ty = y + (cardAltura - blocoH) / 2;

      ctx.fillStyle = cor.texto;
      ctx.font = `600 ${tamNome}px ${fonteBase}`;
      ctx.fillText(nomeLinhas[0], textoX, ty);
      ty += hNome + gapTexto;

      ctx.fillStyle = cor.texto2;
      ctx.font = `400 ${tamFrase}px ${fonteBase}`;
      for (const fl of fraseLinhas) {
        ctx.fillText(fl, textoX, ty);
        ty += hFrase;
      }

      y += cardAltura + cardGap;
    }

    // 5. Rodapé: marca d'água discreta
    ctx.save();
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = cor.texto2;
    ctx.font = `600 32px ${fonteBase}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText("Hábitos", LARGURA / 2, ALTURA - 78);
    ctx.restore();

    return canvas;
  }

  function canvasParaBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error("Falha ao gerar imagem PNG."));
        },
        "image/png"
      );
    });
  }

  function baixarBlob(blob, nomeArquivo) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = nomeArquivo;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function compartilhar(dados, itensSelecionados) {
    const canvas = await renderizarCanvas(dados, itensSelecionados);
    const blob = await canvasParaBlob(canvas);
    const chave = String(dados?.semana || "resumo").replace(/[^0-9A-Za-z_-]/g, "");
    const nomeArquivo = `habitos-semana-${chave}.png`;

    if (typeof File === "function" && navigator.canShare) {
      try {
        const arquivo = new File([blob], nomeArquivo, { type: "image/png" });
        if (navigator.canShare({ files: [arquivo] })) {
          await navigator.share({
            files: [arquivo],
            title: "Hábitos",
          });
          return "compartilhado";
        }
      } catch (err) {
        if (err && err.name === "AbortError") {
          return "cancelado";
        }
        // Fallback para download caso a folha nativa falhe
      }
    }

    baixarBlob(blob, nomeArquivo);
    return "baixado";
  }

  window.SemanaImagem = {
    fraseDoHabito,
    textoPeriodo,
    renderizarCanvas,
    compartilhar,
  };
})();
