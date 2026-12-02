#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Gera os assets do PWA a partir das funcoes de pixel art.

Uso:
    python tools/gerar_assets.py            # gera o que falta
    python tools/gerar_assets.py --force    # regera tudo
    python tools/gerar_assets.py --out DIR  # muda o destino

Saida padrao:
    pwa/assets/personagem_<nome>.png   272x256  (68x64 em 4x)
    pwa/assets/icone_<nome>.png         64x64   (16x16 em 4x)
    pwa/assets/favicon.png              32x32
    pwa/assets/icone_192.png           192x192  (manifest)
    pwa/assets/icone_512.png           512x512  (manifest)
    pwa/assets/som_pergaminho.wav
    pwa/styles/theme.css               variaveis CSS da paleta

Nao toca em nada do app antigo. So le `tools/pixelart.py`.
"""

import argparse
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))

import pixelart  # noqa: E402  (precisa do sys.path acima)

ESCALA_PERSONAGEM = 4
ESCALA_ICONE = 4


def gerar_theme_css(destino):
    linhas = [
        "/* Gerado por tools/gerar_assets.py - nao editar a mao. */",
        ":root {",
    ]
    for nome, hexcor in pixelart.PALETA.items():
        linhas.append(f"  --cor-{nome}: {hexcor};")
    linhas.append("}")
    linhas.append("")
    linhas.append("/* Pixel art sem borrar em telas de alta densidade. */")
    linhas.append("img.pixel, canvas.pixel {")
    linhas.append("  image-rendering: pixelated;")
    linhas.append("  image-rendering: crisp-edges;")
    linhas.append("}")
    linhas.append("")
    destino.write_text("\n".join(linhas), encoding="utf-8")


def main():
    ap = argparse.ArgumentParser(description="Gera os assets pixel art do PWA.")
    ap.add_argument("--out", default=str(RAIZ / "pwa" / "assets"), help="pasta de saida dos PNG/WAV")
    ap.add_argument("--force", action="store_true", help="sobrescreve arquivos existentes")
    ap.add_argument("--quiet", action="store_true", help="nao imprime a tabela final")
    args = ap.parse_args()

    saida = Path(args.out)
    saida.mkdir(parents=True, exist_ok=True)
    styles = saida.parent / "styles"
    styles.mkdir(parents=True, exist_ok=True)

    feitos, pulados, falhas = [], [], []

    def emitir(caminho, escritor, escala=None, img=None):
        if caminho.exists() and not args.force:
            pulados.append(caminho)
            return
        try:
            if img is not None:
                pixelart.ampliar_e_salvar(img, caminho, escala)
            else:
                escritor(caminho)
            feitos.append(caminho)
        except Exception as e:  # noqa: BLE001 - queremos seguir gerando o resto
            falhas.append((caminho, e))

    # personagens
    for nome, _rotulo in pixelart.PERSONAGENS:
        gerador = pixelart.GERADORES_PERSONAGENS[nome]
        emitir(saida / f"personagem_{nome}.png", None,
               escala=ESCALA_PERSONAGEM, img=gerador())

    # icones (a bandeja vira favicon separado)
    for nome, gerador in pixelart.GERADORES_ICONES.items():
        emitir(saida / f"icone_{nome}.png", None,
               escala=ESCALA_ICONE, img=gerador())

    # favicon 32x32: a bandeja em 2x fica mais legivel que a 16x16 crua
    emitir(saida / "favicon.png", None, escala=2, img=pixelart.icone_bandeja())

    # icones do manifest: 16x16 em 12x = 192, em 32x = 512
    emitir(saida / "icone_192.png", None, escala=12, img=pixelart.icone_bandeja())
    emitir(saida / "icone_512.png", None, escala=32, img=pixelart.icone_bandeja())

    # som
    emitir(saida / "som_pergaminho.wav", pixelart.gerar_som)

    # tema
    css = styles / "theme.css"
    if css.exists() and not args.force:
        pulados.append(css)
    else:
        try:
            gerar_theme_css(css)
            feitos.append(css)
        except Exception as e:  # noqa: BLE001
            falhas.append((css, e))

    if not args.quiet:
        print(f"\ndestino: {saida}")
        print(f"gerados: {len(feitos)}   ja existiam: {len(pulados)}   falhas: {len(falhas)}")
        if feitos:
            print("\n  arquivo                                    bytes")
            print("  " + "-" * 54)
            for caminho in feitos:
                print(f"  {caminho.name:<42} {caminho.stat().st_size:>7}")
        if falhas:
            print("\nfalhas:")
            for caminho, erro in falhas:
                print(f"  {caminho.name}: {erro}")
        if pulados and not args.force:
            print("\n(dica: use --force para regerar os que ja existiam)")

    return 1 if falhas else 0


if __name__ == "__main__":
    sys.exit(main())
