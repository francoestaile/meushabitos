#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Contraste WCAG da paleta do Moderno (claro = Pixel, escuro = espelho).

Texto normal: 4,5:1. Texto grande e componentes (bordas, anel de foco): 3:1.
Fundos translúcidos são compostos sobre a superfície antes do cálculo.

Uso: python tools/contraste_paleta.py
"""

from __future__ import annotations


def rgb(cor: str) -> tuple[int, int, int]:
    c = cor.lstrip("#")
    return tuple(int(c[i : i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def hexa(v: tuple[float, float, float]) -> str:
    return "#" + "".join(f"{max(0, min(255, round(x))):02X}" for x in v)


def compor(frente: tuple[int, int, int], alfa: float, fundo: tuple[int, int, int]):
    return tuple(frente[i] * alfa + fundo[i] * (1 - alfa) for i in range(3))


def lum(v: tuple[float, float, float]) -> float:
    canais = []
    for x in v:
        s = x / 255
        canais.append(s / 12.92 if s <= 0.03928 else ((s + 0.055) / 1.055) ** 2.4)
    return 0.2126 * canais[0] + 0.7152 * canais[1] + 0.0722 * canais[2]


def razao(a, b) -> float:
    la, lb = lum(a), lum(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


CLARO = {
    "fundo": "#F5E6C8", "card": "#F5E6C8", "card2": "#EBD8B0", "trilho": "#EBD8B0",
    "campo": "#FFF9EC", "texto": "#3B2313", "texto2": "#6B4A28", "borda": "#5C3A21",
    "acento": "#5C3A21", "no_acento": "#FFF6DF", "sucesso": "#3C6B2F",
    "alerta": "#7F5610", "erro": "#A63A2A", "foco": "#7F5610",
    "info": "#EBD8B0", "info_borda": "#5C3A21", "caixa_alerta": "#F3E4BE",
    "caixa_alerta_borda": "#B8842F", "caixa_erro": "#F0D6D0",
    "caixa_erro_borda": "#B84A39", "caixa_sucesso": "#DCEBD0",
    "caixa_sucesso_borda": "#4E8A3E", "acento_alfa": 0.12,
}

ESCURO = {
    "fundo": "#1A120B", "card": "#241A10", "card2": "#2E2216", "trilho": "#3A2B1C",
    "campo": "#2E2216", "texto": "#F2E4C8", "texto2": "#C4A97F", "borda": "#A8835C",
    "acento": "#8A5E2C", "no_acento": "#F7E9CF", "sucesso": "#B8C98A",
    "alerta": "#F2DC86", "erro": "#E8A08A", "foco": "#E8BE78",
    "info": "#2E2216", "info_borda": "#8A6A45", "caixa_alerta": "#3A2E12",
    "caixa_alerta_borda": "#B8942F", "caixa_erro": "#3A1F18",
    "caixa_erro_borda": "#A85A45", "caixa_sucesso": "#2A3018",
    "caixa_sucesso_borda": "#7A8A4A", "acento_alfa": 0.14,
}


def pares(p):
    card = rgb(p["card"])
    af = hexa(compor(rgb(p["acento"]), p["acento_alfa"], card))
    return [
        ("texto / card", p["texto"], p["card"], 4.5),
        ("texto / fundo", p["texto"], p["fundo"], 4.5),
        ("texto-2 / card", p["texto2"], p["card"], 4.5),
        ("texto-2 / fundo", p["texto2"], p["fundo"], 4.5),
        ("texto / campo", p["texto"], p["campo"], 4.5),
        ("no-acento / acento", p["no_acento"], p["acento"], 4.5),
        ("texto / acento-fraco", p["texto"], af, 4.5),
        ("sucesso / card", p["sucesso"], p["card"], 4.5),
        ("alerta / card", p["alerta"], p["card"], 4.5),
        ("erro / card", p["erro"], p["card"], 4.5),
        ("foco / card (componente)", p["foco"], p["card"], 3.0),
        ("borda / card (componente)", p["borda"], p["card"], 3.0),
        ("borda / fundo (componente)", p["borda"], p["fundo"], 3.0),
        ("caixa info: texto", p["texto"], p["info"], 4.5),
        ("caixa info: apoio", p["texto2"], p["info"], 4.5),
        ("caixa alerta: texto", p["texto"], p["caixa_alerta"], 4.5),
        ("caixa alerta: título", p["alerta"], p["caixa_alerta"], 4.5),
        ("caixa erro: texto", p["texto"], p["caixa_erro"], 4.5),
        ("caixa erro: título", p["erro"], p["caixa_erro"], 4.5),
        ("caixa sucesso: texto", p["texto"], p["caixa_sucesso"], 4.5),
        ("caixa sucesso: título", p["sucesso"], p["caixa_sucesso"], 4.5),
    ]


def main() -> int:
    falhas = 0
    for nome, pal in (("claro (Pixel)", CLARO), ("escuro (espelho)", ESCURO)):
        print(f"\n-- Moderno {nome}")
        print(f"{'par':<36} {'fundo':>8} {'texto':>8} {'razão':>6} {'mín':>4}  ok")
        for rotulo, fundo, texto, minimo in pares(pal):
            r = razao(rgb(fundo), rgb(texto))
            ok = r >= minimo
            if not ok:
                falhas += 1
            print(f"{rotulo:<36} {fundo:>8} {texto:>8} {r:6.2f} {minimo:4.1f}  {'SIM' if ok else 'NÃO'}")

        print(f"\n-- separação de superfícies {nome}")
        for rotulo, a, b, minimo in (
            ("card / fundo", pal["card"], pal["fundo"], 1.2),
            ("borda / card", pal["borda"], pal["card"], 3.0),
        ):
            r = razao(rgb(a), rgb(b))
            ok = r >= minimo
            if not ok and rotulo == "card / fundo":
                # A regra aceita 1,2:1 OU contorno 3:1 contra fundo e card.
                ok = razao(rgb(pal["borda"]), rgb(pal["fundo"])) >= 3
            if not ok:
                falhas += 1
            print(f"{rotulo:<36} {a:>8} {b:>8} {r:6.2f} {minimo:4.1f}  {'SIM' if ok else 'NÃO'}")

    print("\ntudo em AA." if not falhas else f"\n{falhas} par(es) abaixo do limite.")
    return 1 if falhas else 0


if __name__ == "__main__":
    raise SystemExit(main())
