#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Contraste WCAG por componente do tema Moderno (escuro e claro).

Cobre os pares de fundo/texto das caixas informativas, chips, campos, abas
ativas e do card, nos dois modos. Também confere a razão de luminância entre
o fundo da página e o card no modo claro (mínimo 1,2:1).

Uso: python tools/contraste_moderno.py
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


def razao(a: tuple[float, float, float], b: tuple[float, float, float]) -> float:
    la, lb = luminancia(a), luminancia(b)
    alto, baixo = max(la, lb), min(la, lb)
    return (alto + 0.05) / (baixo + 0.05)


BASE_ESCURO = {
    "fundo": "#131A22", "card": "#1A242E", "card2": "#212D39", "trilho": "#243240",
    "texto": "#E1E6EA", "texto2": "#8B99A6", "acento": "#BF9068", "no_acento": "#24180F",
    "sucesso": "#9BD6B0", "alerta": "#F0DD8E", "erro": "#F4A6A6", "foco": "#CBA07A",
    "info": "#2A2622", "info_borda": "#4A3F34", "caixa_alerta": "#2E2A1A",
    "caixa_alerta_borda": "#554B22", "caixa_erro": "#33201F", "caixa_erro_borda": "#5A3434",
    "caixa_sucesso": "#1D2B24", "caixa_sucesso_borda": "#2F5040",
}

BASE_CLARO = {
    "fundo": "#D9E0E7", "card": "#F4F6F8", "card2": "#E8EDF1", "trilho": "#CDD5DD",
    "texto": "#1A2430", "texto2": "#4D5C6B", "acento": "#8A5A33", "no_acento": "#FBF3EA",
    "sucesso": "#2F6F4A", "alerta": "#7A5C00", "erro": "#A63A3A", "foco": "#764A28",
    "info": "#EFE6DC", "info_borda": "#D6C4B0", "caixa_alerta": "#F6EFD2",
    "caixa_alerta_borda": "#DCCB8A", "caixa_erro": "#F8E4E4", "caixa_erro_borda": "#E2B8B8",
    "caixa_sucesso": "#E1F0E7", "caixa_sucesso_borda": "#B3D6C0",
}


def pares(p: dict) -> list[tuple[str, str, str, float]]:
    acento_fraco = rgb_hexa(compor(hexa_rgb(p["acento"]), 0.10, hexa_rgb(p["card"])))
    return [
        ("card: texto", p["card"], p["texto"], 4.5),
        ("card: texto de apoio", p["card"], p["texto2"], 4.5),
        ("card-2: texto de apoio", p["card2"], p["texto2"], 4.5),
        ("campo: placeholder / desabilitado", p["card2"], p["texto2"], 3.0),
        ("trilho: texto (pílula)", p["trilho"], p["texto"], 4.5),
        ("primário: no-acento no acento", p["acento"], p["no_acento"], 4.5),
        ("aba ativa: acento no acento-fraco", acento_fraco, p["acento"], 4.5),
        ("caixa info: texto", p["info"], p["texto"], 4.5),
        ("caixa info: título/emoji", p["info"], p["acento"], 4.5),
        ("caixa alerta: texto", p["caixa_alerta"], p["texto"], 4.5),
        ("caixa alerta: título/emoji", p["caixa_alerta"], p["alerta"], 4.5),
        ("caixa erro: texto", p["caixa_erro"], p["texto"], 4.5),
        ("caixa erro: título/emoji", p["caixa_erro"], p["erro"], 4.5),
        ("caixa sucesso: texto", p["caixa_sucesso"], p["texto"], 4.5),
        ("caixa sucesso: título/emoji", p["caixa_sucesso"], p["sucesso"], 4.5),
        ("foco: anel no card (componente)", p["card"], p["foco"], 3.0),
        ("acento no fundo (componente)", p["fundo"], p["acento"], 3.0),
    ]


def main() -> int:
    falhas = 0
    for nome, pal in (("escuro", BASE_ESCURO), ("claro", BASE_CLARO)):
        print(f"\n-- Moderno {nome}")
        print(f"{'componente':<40} {'fundo':>8} {'texto':>8} {'razão':>6} {'mín':>4}  ok")
        for rotulo, fundo, texto, minimo in pares(pal):
            r = razao(hexa_rgb(fundo), hexa_rgb(texto))
            ok = r >= minimo
            if not ok:
                falhas += 1
            print(
                f"{rotulo:<40} {fundo:>8} {texto:>8} {r:6.2f} {minimo:4.1f}  "
                f"{'SIM' if ok else 'NÃO'}"
            )

        if nome == "claro":
            r = razao(hexa_rgb(pal["fundo"]), hexa_rgb(pal["card"]))
            ok = r >= 1.2
            if not ok:
                falhas += 1
            print(
                f"{'luminância fundo/card':<40} {pal['fundo']:>8} {pal['card']:>8} "
                f"{r:6.2f} {1.2:4.1f}  {'SIM' if ok else 'NÃO'}"
            )

    print("\ntodos os componentes em AA." if not falhas else f"\n{falhas} par(es) abaixo do limite.")
    return 1 if falhas else 0


if __name__ == "__main__":
    raise SystemExit(main())
