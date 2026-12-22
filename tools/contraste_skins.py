#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Contraste WCAG dos tokens da skin Diário (escuro e claro).

Calcula o raio de contraste de pares críticos (texto normal exige 4,5:1;
texto grande e componentes, 3:1) e imprime uma tabela. Fundos translúcidos
são compostos sobre a superfície antes da conta.

Uso: python tools/contraste_skins.py
"""

from __future__ import annotations


def hexa_rgb(cor: str) -> tuple[int, int, int]:
    c = cor.lstrip("#")
    return tuple(int(c[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def rgb_hexa(rgb: tuple[float, float, float]) -> str:
    return "#" + "".join(f"{max(0, min(255, round(v))):02X}" for v in rgb)


def compor(frente: tuple[int, int, int], alfa: float, fundo: tuple[int, int, int]):
    return tuple(frente[i] * alfa + fundo[i] * (1 - alfa) for i in range(3))


def luminancia(rgb: tuple[float, float, float]) -> float:
    canais = []
    for v in rgb:
        s = v / 255
        canais.append(s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4)
    r, g, b = canais
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contraste(a: tuple[float, float, float], b: tuple[float, float, float]) -> float:
    la, lb = luminancia(a), luminancia(b)
    alto, baixo = max(la, lb), min(la, lb)
    return (alto + 0.05) / (baixo + 0.05)


ESCURO = {
    "fundo": "#131A22",
    "card": "#1A242E",
    "card2": "#212D39",
    "trilho": "#243240",
    "texto": "#E1E6EA",
    "texto2": "#8B99A6",
    "acento": "#BF9068",
    "no_acento": "#24180F",
    "sucesso": "#9BD6B0",
    "alerta": "#F0DD8E",
    "erro": "#F4A6A6",
    "foco": "#CBA07A",
}

CLARO = {
    "fundo": "#E4E9EE",
    "card": "#F2F5F8",
    "card2": "#E9EDF1",
    "trilho": "#D7DEE5",
    "texto": "#1A2430",
    "texto2": "#566574",
    "acento": "#8A5A33",
    "no_acento": "#FBF3EA",
    "sucesso": "#2F6F4A",
    "alerta": "#7A5C00",
    "erro": "#A63A3A",
    "foco": "#764A28",
}

ACENTO_FRACO = {"escuro": (191, 144, 104, 0.10), "claro": (138, 90, 51, 0.10)}
SUCESSO_FUNDO = {"escuro": (155, 214, 176, 0.14), "claro": (47, 111, 74, 0.12)}
ERRO_FUNDO = {"escuro": (244, 166, 166, 0.14), "claro": (200, 70, 70, 0.12)}


def pares(pal, nome):
    card = hexa_rgb(pal["card"])
    fundo = hexa_rgb(pal["fundo"])
    acento_fraco = compor(ACENTO_FRACO[nome][:3], ACENTO_FRACO[nome][3], card)
    sucesso_fundo = compor(SUCESSO_FUNDO[nome][:3], SUCESSO_FUNDO[nome][3], card)
    erro_fundo = compor(ERRO_FUNDO[nome][:3], ERRO_FUNDO[nome][3], card)
    return [
        ("texto / fundo", pal["texto"], pal["fundo"], 4.5),
        ("texto / card", pal["texto"], pal["card"], 4.5),
        ("texto-2 / card", pal["texto2"], pal["card"], 4.5),
        ("texto-2 / fundo", pal["texto2"], pal["fundo"], 4.5),
        ("acento / card", pal["acento"], pal["card"], 4.5),
        ("acento / acento-fraco", pal["acento"], rgb_hexa(acento_fraco), 4.5),
        ("no-acento / acento", pal["no_acento"], pal["acento"], 4.5),
        ("sucesso / sucesso-fundo", pal["sucesso"], rgb_hexa(sucesso_fundo), 4.5),
        ("erro / erro-fundo", pal["erro"], rgb_hexa(erro_fundo), 4.5),
        ("alerta / card", pal["alerta"], pal["card"], 4.5),
        ("foco / card (componente)", pal["foco"], pal["card"], 3.0),
        ("acento / fundo (componente)", pal["acento"], pal["fundo"], 3.0),
    ]


def main():
    falhas = 0
    for nome, pal in (("escuro", ESCURO), ("claro", CLARO)):
        print(f"\n-- tema {nome}")
        print(f"{'par':<32} {'r?':>6}  {'m?n':>5}  {'ok':>3}")
        for rotulo, frente, fundo, minimo in pares(pal, nome):
            r = contraste(hexa_rgb(frente), hexa_rgb(fundo))
            ok = r >= minimo
            if not ok:
                falhas += 1
            print(f"{rotulo:<32} {r:6.2f}  {minimo:5.1f}  {'OK' if ok else 'BAIXO'}")
    print("\ntudo acima de AA." if not falhas else f"\n{falhas} par(es) abaixo de AA.")
    return 1 if falhas else 0


if __name__ == "__main__":
    raise SystemExit(main())
