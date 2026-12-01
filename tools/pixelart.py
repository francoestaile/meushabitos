#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Arte pixel art do Lembretes do Francoestaile — modulo puro, sem PyQt.

Extraido de `lembretes_francoestaile.pyw` (v3.0): a paleta e as funcoes de
desenho sao as originais, copiadas linha a linha para nao depender de PyQt6.
Depende apenas de Pillow.

Nada aqui roda em producao. Este modulo existe para gerar os assets do PWA
em tempo de build (ver `gerar_assets.py`).
"""

import math
import struct
import wave

from PIL import Image, ImageDraw

# ==============================================================================
# PALETA (Stardew Valley) — vira tambem as variaveis CSS do PWA
# ==============================================================================

COR_PERGAMINHO = "#F5E6C8"
COR_PERG_BORDA = "#E3CC9E"
COR_PERG_MANCHA = "#EBD8B0"
COR_MADEIRA = "#5C3A21"
COR_MADEIRA_CLARA = "#7A4E2D"
COR_SOMBRA = "#3B2313"
COR_TEXTO = "#3B2313"
COR_TEXTO_SUAVE = "#8A6A45"
COR_VERDE = "#4E8A3E"
COR_VERMELHO = "#B84A39"
COR_OCRE = "#B8842F"
COR_BOTAO_TXT = "#FFF6DF"

# nome CSS -> hex. A ordem importa apenas para leitura do theme.css.
PALETA = {
    "pergaminho": COR_PERGAMINHO,
    "pergaminho-borda": COR_PERG_BORDA,
    "pergaminho-mancha": COR_PERG_MANCHA,
    "madeira": COR_MADEIRA,
    "madeira-clara": COR_MADEIRA_CLARA,
    "sombra": COR_SOMBRA,
    "texto": COR_TEXTO,
    "texto-suave": COR_TEXTO_SUAVE,
    "verde": COR_VERDE,
    "vermelho": COR_VERMELHO,
    "ocre": COR_OCRE,
    "botao-texto": COR_BOTAO_TXT,
}

# Nomes de exibicao, na ordem em que os sprites sao gerados.
PERSONAGENS = [
    ("etezinho", "Etezinho"),
    ("robo", "Robô"),
    ("eterrobo", "Eterrobô"),
    ("fera", "Fera (X-Men)"),
    ("drag_queen", "Drag Queen"),
    ("barbudo", "Barbudo"),
    ("pe_grande", "Pé Grande"),
    ("urso", "Urso"),
    ("mao_sistina", "Mão Sistina"),
]


def _rgba(hexcor):
    h = hexcor.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), 255)


def _nearest():
    return getattr(Image, "Resampling", Image).NEAREST


def ampliar_e_salvar(img, caminho, escala):
    """Salva com upscale nearest-neighbor, preservando o pixel duro."""
    img.resize((img.width * escala, img.height * escala), _nearest()).save(str(caminho))


# ==============================================================================
# PERSONAGENS (canvas 68x64)
# ==============================================================================

def _novo_canvas_personagem():
    W, H = 68, 64
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))

    def px(x, y, c):
        if 0 <= x < W and 0 <= y < H:
            img.putpixel((x, y), _rgba(c))

    def rect(x0, y0, x1, y1, c):
        for yy in range(y0, y1 + 1):
            for xx in range(x0, x1 + 1):
                px(xx, yy, c)

    def dither(x0, y0, x1, y1, c1, c2):
        for yy in range(y0, y1 + 1):
            for xx in range(x0, x1 + 1):
                px(xx, yy, c1 if (xx + yy) % 2 == 0 else c2)

    def oval(cx, cy, rx, ry, fill, out="#2B180C", hi=None, sh=None):
        for yy in range(int(cy - ry - 1), int(cy + ry + 2)):
            for xx in range(int(cx - rx - 1), int(cx + rx + 2)):
                d = ((xx - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2
                if d <= 1.0:
                    c = fill
                    if hi and xx < cx - rx * 0.35 and yy < cy:
                        c = hi
                    elif sh and xx > cx + rx * 0.35:
                        c = sh if (xx + yy) % 2 == 0 else fill
                    px(xx, yy, c)
                elif d <= 1.24 and out:
                    px(xx, yy, out)

    def maos_segurando(cor_pele, cor_luz, cor_sombra, out="#2B180C", garras=False):
        for lado in (-1, 1):
            bx = 14 if lado == -1 else 48
            rect(bx, 6, bx + 5, 24, out)
            rect(bx + 1, 6, bx + 4, 24, cor_pele)
            rect(bx + 1, 6, bx + 1, 24, cor_luz)
            rect(bx + 4, 6, bx + 4, 24, cor_sombra)
            hx = bx - 2
            rect(hx, 1, hx + 9, 7, out)
            rect(hx + 1, 2, hx + 8, 6, cor_pele)
            for f in range(4):
                fx = hx + 1 + f * 2
                px(fx, 2, cor_luz)
                if f < 3:
                    px(fx + 1, 2, out)
                    px(fx + 1, 3, out)
                if garras:
                    px(fx, 0, "#FFF6DF")

    return img, px, rect, dither, oval, maos_segurando


def desenhar_etezinho():
    img, px, rect, dither, oval, maos = _novo_canvas_personagem()
    OUT = "#1B2E1E"
    G, GL, GS = "#68D36E", "#A8F7AC", "#3B9C42"
    maos(G, GL, GS, OUT)
    rect(21, 36, 46, 63, OUT)
    rect(22, 37, 45, 63, "#54427A")
    dither(38, 37, 45, 63, "#54427A", "#3B2D59")
    rect(25, 36, 42, 39, "#B8C4D0")
    rect(30, 44, 37, 50, "#38E8FF")
    rect(31, 31, 36, 36, OUT)
    rect(32, 31, 35, 36, G)
    for ax in (25, 42):
        rect(ax, 4, ax + 1, 10, OUT)
        rect(ax - 1, 2, ax + 2, 5, "#A8F7AC")
    oval(34, 20, 13, 12, G, OUT, GL, GS)
    oval(28, 20, 4.2, 5.5, "#111622", None)
    oval(40, 20, 4.2, 5.5, "#111622", None)
    rect(26, 17, 27, 18, "#FFFFFF")
    rect(38, 17, 39, 18, "#FFFFFF")
    rect(32, 28, 35, 28, OUT)
    return img


def desenhar_robo():
    img, px, rect, dither, oval, maos = _novo_canvas_personagem()
    OUT = "#222933"
    M, ML, MS = "#9AA7B5", "#D6E1EC", "#5E6B78"
    maos(M, ML, MS, OUT)
    rect(19, 35, 48, 63, OUT)
    rect(20, 36, 47, 63, M)
    rect(20, 36, 22, 63, ML)
    dither(41, 36, 47, 63, M, MS)
    rect(25, 42, 42, 54, "#34404E")
    rect(27, 44, 31, 47, "#FF5252")
    rect(33, 44, 37, 47, "#FFD740")
    rect(27, 50, 40, 52, "#38E8FF")
    rect(33, 3, 34, 9, OUT)
    rect(31, 1, 36, 4, "#FF5252")
    rect(21, 9, 46, 32, OUT)
    rect(22, 10, 45, 31, M)
    rect(22, 10, 45, 11, ML)
    rect(18, 16, 20, 24, "#FFD740")
    rect(47, 16, 49, 24, "#FFD740")
    rect(25, 15, 42, 22, "#132230")
    rect(26, 16, 41, 21, "#38E8FF")
    rect(27, 17, 39, 18, "#B8F8FF")
    rect(27, 25, 40, 28, "#222933")
    for gx in range(29, 40, 3):
        rect(gx, 25, gx, 28, ML)
    return img


def desenhar_eterrobo():
    img, px, rect, dither, oval, _maos = _novo_canvas_personagem()
    OUT = "#1E222B"
    G, GL, GS = "#68D36E", "#A8F7AC", "#3B9C42"
    M, ML, MS = "#8E9AA8", "#CED9E5", "#566270"
    rect(12, 6, 17, 24, OUT)
    rect(13, 6, 16, 24, G)
    rect(10, 1, 19, 7, OUT)
    rect(11, 2, 18, 6, G)
    rect(50, 6, 55, 24, OUT)
    rect(51, 6, 54, 24, M)
    rect(48, 1, 57, 7, OUT)
    rect(49, 2, 56, 6, M)
    rect(20, 36, 47, 63, OUT)
    rect(21, 37, 33, 63, "#4A3B6E")
    rect(34, 37, 46, 63, M)
    rect(37, 43, 43, 49, "#FF3B3B")
    oval(34, 20, 13, 12, G, OUT, GL, None)
    for yy in range(9, 32):
        for xx in range(34, 48):
            if img.getpixel((xx, yy))[3] > 0:
                c = OUT if xx == 47 else (M if (xx + yy) % 2 == 0 else MS)
                px(xx, yy, c)
    rect(33, 9, 34, 31, "#3B4450")
    oval(28, 20, 3.8, 5.0, "#111622", None)
    px(27, 18, "#FFFFFF")
    rect(37, 17, 43, 21, "#1C1C24")
    rect(38, 18, 42, 20, "#FF2E2E")
    px(40, 19, "#FFD6D6")
    rect(44, 5, 45, 11, M)
    return img


def desenhar_fera():
    img, px, rect, dither, oval, maos = _novo_canvas_personagem()
    OUT = "#101C30"
    B, BL, BS = "#2D6EC4", "#5899EB", "#1B4682"
    HAIR = "#13233D"
    maos(B, BL, BS, OUT, garras=True)
    rect(17, 35, 50, 63, OUT)
    rect(18, 36, 49, 63, "#1C2430")
    rect(23, 36, 44, 52, "#F2C94C")
    for i in range(-3, 4):
        px(34 + i, 44 + i, "#1C2430")
        px(34 + i, 44 - i, "#1C2430")
    oval(34, 21, 13, 12, B, OUT, BL, BS)
    for dx in (-1, 1):
        cx = 34 + dx * 11
        rect(cx - 3, 7, cx + 3, 23, HAIR)
        rect(cx - 2, 5, cx + 2, 8, HAIR)
    rect(25, 8, 42, 12, HAIR)
    px(19, 15, B)
    px(48, 15, B)
    rect(27, 18, 31, 20, "#FFFFFF")
    rect(37, 18, 41, 20, "#FFFFFF")
    px(29, 19, "#101C30")
    px(39, 19, "#101C30")
    rect(28, 25, 39, 27, "#FFFFFF")
    px(29, 28, "#FFFFFF")
    px(38, 28, "#FFFFFF")
    return img


def desenhar_drag_queen():
    img, px, rect, dither, oval, maos = _novo_canvas_personagem()
    OUT = "#33172B"
    S, SL, SS = "#E8B48A", "#F7D3B5", "#C2875D"
    GOLD, GOLD_L, GOLD_S = "#F5CE5B", "#FFF0A6", "#C49129"
    DRESS, DRESS_L = "#DF3B8C", "#FF7AC0"
    maos(S, SL, SS, OUT)
    rect(19, 36, 48, 63, OUT)
    rect(20, 37, 47, 63, DRESS)
    dither(22, 39, 45, 62, DRESS, DRESS_L)
    rect(25, 35, 42, 38, "#FFF0A6")
    oval(34, 18, 18, 15, GOLD, OUT, GOLD_L, GOLD_S)
    oval(34, 21, 9, 10, S, OUT, SL, SS)
    rect(23, 8, 44, 13, GOLD)
    rect(26, 7, 41, 10, GOLD_L)
    rect(22, 23, 23, 30, "#38E8FF")
    rect(44, 23, 45, 30, "#38E8FF")
    rect(27, 17, 31, 19, "#B548C4")
    rect(37, 17, 41, 19, "#B548C4")
    rect(28, 19, 30, 20, "#1E1422")
    rect(38, 19, 40, 20, "#1E1422")
    px(27, 18, "#1E1422")
    px(41, 18, "#1E1422")
    rect(31, 26, 36, 28, "#D92648")
    px(33, 26, "#FF859D")
    return img


def desenhar_barbudo():
    img, px, rect, dither, oval, maos = _novo_canvas_personagem()
    OUT = "#2E1B10"
    S, SL, SS = "#EDBB8F", "#F7D5B2", "#C98B5E"
    BEARD, BEARD_L = "#59351E", "#7A4B2C"
    maos(S, SL, SS, OUT)
    rect(19, 36, 48, 63, OUT)
    dither(20, 37, 47, 63, "#B83A2D", "#7A2219")
    for xx in range(24, 46, 6):
        rect(xx, 37, xx + 1, 63, "#2B1B17")
    for yy in range(42, 62, 6):
        rect(20, yy, 47, yy + 1, "#2B1B17")
    oval(34, 20, 10, 11, S, OUT, SL, SS)
    rect(24, 9, 43, 14, BEARD)
    rect(26, 8, 41, 11, BEARD_L)
    rect(29, 17, 30, 19, OUT)
    rect(38, 17, 39, 19, OUT)
    oval(34, 26, 10, 8, BEARD, OUT, BEARD_L, "#3D2212")
    rect(31, 24, 36, 25, "#FFFFFF")
    return img


def desenhar_pe_grande():
    img, px, rect, dither, oval, maos = _novo_canvas_personagem()
    OUT = "#26150B"
    F, FL, FS = "#6E472B", "#916240", "#4A2E1A"
    maos(F, FL, FS, OUT)
    rect(15, 33, 52, 63, OUT)
    rect(16, 34, 51, 63, F)
    dither(18, 36, 49, 62, F, FL)
    dither(40, 34, 51, 63, F, FS)
    oval(34, 19, 12, 13, F, OUT, FL, FS)
    rect(28, 5, 39, 9, F)
    oval(34, 21, 8, 7, "#A67653", None)
    rect(26, 15, 41, 17, FS)
    rect(29, 18, 30, 19, "#1A110B")
    rect(38, 18, 39, 19, "#1A110B")
    rect(30, 24, 37, 25, "#26150B")
    return img


def desenhar_urso():
    img, px, rect, dither, oval, maos = _novo_canvas_personagem()
    OUT = "#2B180C"
    B, BL, BS = "#8C5832", "#B3774B", "#5C361B"
    SNOUT = "#E8C79E"
    maos(B, BL, BS, OUT)
    rect(17, 34, 50, 63, OUT)
    rect(18, 35, 49, 63, B)
    oval(34, 50, 10, 11, SNOUT, None)
    oval(22, 10, 4.5, 4.5, B, OUT, BL, BS)
    oval(46, 10, 4.5, 4.5, B, OUT, BL, BS)
    oval(22, 10, 2.2, 2.2, SNOUT, None)
    oval(46, 10, 2.2, 2.2, SNOUT, None)
    oval(34, 21, 13, 11, B, OUT, BL, BS)
    oval(34, 24, 6, 4.5, SNOUT, None)
    rect(32, 21, 35, 23, "#2B180C")
    rect(27, 17, 28, 19, "#2B180C")
    rect(39, 17, 40, 19, "#2B180C")
    return img


def desenhar_mao_sistina():
    img, px, rect, dither, oval, _maos = _novo_canvas_personagem()
    OUT = "#3B2313"
    ROBE, ROBE_S, ROBE_D = "#EFEAF6", "#C3BADB", "#8F84B5"
    SKIN, SKIN_L, SKIN_S, SKIN_D = "#EDBB8F", "#F7D5B2", "#C98B5E", "#9A5F3B"

    for i in range(4):
        fx = 26 + 4 * i
        rect(fx, 1, fx + 2, 7, SKIN)
        rect(fx, 1, fx, 7, SKIN_L)
        if i < 3:
            rect(fx + 3, 1, fx + 3, 7, OUT)
        rect(fx, 0, fx + 2, 0, OUT)
    for y in range(1, 8):
        px(25, y, OUT)
        px(42, y, OUT)
    rect(21, 5, 24, 12, OUT)
    rect(22, 6, 24, 11, SKIN_L)
    rect(25, 8, 42, 18, OUT)
    rect(26, 8, 41, 18, SKIN)
    rect(26, 8, 27, 18, SKIN_L)
    dither(38, 8, 41, 18, SKIN, SKIN_S)
    for y in range(19, 39):
        cx = 34 - (y - 19) // 6
        hw = 6 + (y - 19) // 10
        rect(cx - hw, y, cx + hw, y, SKIN)
        rect(cx - hw, y, cx - hw + 1, y, SKIN_L)
        dither(cx + hw - 3, y, cx + hw, y, SKIN, SKIN_S)
        px(cx - hw - 1, y, OUT)
        px(cx + hw + 1, y, OUT)
    rect(20, 39, 44, 40, OUT)
    rect(21, 41, 43, 42, ROBE_D)
    for y in range(43, 64):
        hw = min(16, 11 + (y - 43) // 4)
        cx = 32
        rect(cx - hw, y, cx + hw, y, ROBE)
        dither(cx + 4, y, cx + hw, y, ROBE, ROBE_S)
        dither(cx + 8, y, cx + hw, y, ROBE_S, ROBE_D)
        px(cx - hw - 1, y, OUT)
        px(cx + hw + 1, y, OUT)
    return img


GERADORES_PERSONAGENS = {
    "etezinho": desenhar_etezinho,
    "robo": desenhar_robo,
    "eterrobo": desenhar_eterrobo,
    "fera": desenhar_fera,
    "drag_queen": desenhar_drag_queen,
    "barbudo": desenhar_barbudo,
    "pe_grande": desenhar_pe_grande,
    "urso": desenhar_urso,
    "mao_sistina": desenhar_mao_sistina,
}


# ==============================================================================
# ICONES (canvas 16x16)
# ==============================================================================

def _desenhar_mapa_16(mapa, pal):
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    for y, linha in enumerate(mapa):
        for x, ch in enumerate(linha.ljust(16, ".")[:16]):
            if ch in pal:
                img.putpixel((x, y), _rgba(pal[ch]))
    return img


def icone_gota():
    mapa = [
        "................",
        ".......oo.......",
        ".......oo.......",
        "......obbo......",
        "......obbo......",
        ".....obbbbo.....",
        ".....oblbbo.....",
        "....obllbbbo....",
        "....oblbbbbo....",
        "...obllbbbbdo...",
        "...oblbbbbbdo...",
        "...obbbbbbddo...",
        "...obbbbbdddo...",
        "....obbbdddo....",
        ".....oddddo.....",
        "......oooo......",
    ]
    pal = {"o": "#1F3A5F", "b": "#4FA3E0", "l": "#A8DCFA", "d": "#2C6FB0"}
    return _desenhar_mapa_16(mapa, pal)


def icone_bicicleta():
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    roda, quadro = "#3B2313", "#B84A39"
    d.ellipse((0, 8, 6, 14), outline=roda)
    d.ellipse((9, 8, 15, 14), outline=roda)
    for a, b in [((3, 11), (6, 6)), ((6, 6), (11, 6)), ((6, 6), (7, 11)),
                 ((7, 11), (11, 6)), ((11, 6), (12, 11)), ((3, 11), (7, 11))]:
        d.line([a, b], fill=quadro)
    d.line([(4, 5), (7, 5)], fill=roda)
    d.line([(11, 4), (13, 4)], fill=roda)
    d.line([(11, 4), (11, 6)], fill=roda)
    d.point([(3, 11), (12, 11)], fill="#F2C94C")
    return img


def icone_estrela():
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pts = []
    for i in range(10):
        ang = -math.pi / 2 + i * math.pi / 5
        r = 7.2 if i % 2 == 0 else 3.1
        pts.append((7.5 + r * math.cos(ang), 7.5 + r * math.sin(ang)))
    d.polygon(pts, fill="#F2C94C", outline="#A8741A")
    d.point([(7, 4), (6, 6)], fill="#FFF3B0")
    return img


def icone_alongamento():
    mapa = [
        "....oo....oo....",
        "...osso..osso...",
        "....ossoosso....",
        ".....oossso.....",
        ".....osllso.....",
        "......oooo......",
        ".....oggggo.....",
        ".....ogllgo.....",
        ".....oggggo.....",
        "......oooo......",
        ".....obbbbo.....",
        "....obb..bbo....",
        "...obb....bbo...",
        "...oo......oo...",
        "..gggggggggggg..",
        "................",
    ]
    pal = {
        "o": "#3B2313",
        "s": "#EDBB8F",
        "l": "#F7D5B2",
        "g": "#4E8A3E",
        "b": "#3B6E8C",
    }
    return _desenhar_mapa_16(mapa, pal)


def icone_meditacao():
    mapa = [
        ".......oo.......",
        "......oppo......",
        ".....opllpo.....",
        "...ooopplpooo...",
        "..oppoppppoppo..",
        ".oplppoyyopplpo.",
        ".opppoyyyyopppo.",
        "oopppoyyyyopppoo",
        "opppppooyooppppo",
        ".oppppppppppppo.",
        "..ooppppppppoo..",
        "...oovvvvvvoo...",
        "....oooooooo....",
        "................",
        "................",
        "................",
    ]
    pal = {
        "o": "#3B2313",
        "p": "#B983D6",
        "l": "#E7C6F7",
        "v": "#8552A1",
        "y": "#F2C94C",
    }
    return _desenhar_mapa_16(mapa, pal)


def icone_pausa():
    mapa = [
        ".....w....w.....",
        "....w......w....",
        ".....w....w.....",
        "................",
        "...oooooooooo...",
        "..occcccccccco..",
        "..ocllcccccccooo",
        "..occcccccccco.o",
        "..occcccccccco.o",
        "..occccccccccooo",
        "..occcccccccco..",
        "...occcccccco...",
        "....oooooooo....",
        "..oooooooooooo..",
        ".oddddddddddddo.",
        "..oooooooooooo..",
    ]
    pal = {
        "o": "#3B2313",
        "w": "#FFF6DF",
        "c": "#B84A39",
        "l": "#E07A5F",
        "d": "#7A4E2D",
    }
    return _desenhar_mapa_16(mapa, pal)


def icone_bandeja():
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rectangle((1, 1, 14, 3), fill=COR_MADEIRA)
    d.rectangle((3, 4, 12, 12), fill=COR_PERGAMINHO, outline="#B88B5A")
    d.rectangle((1, 12, 14, 14), fill=COR_MADEIRA)
    for y in (6, 8, 10):
        d.line([(5, y), (10, y)], fill=COR_TEXTO_SUAVE)
    return img


GERADORES_ICONES = {
    "agua": icone_gota,
    "bicicleta": icone_bicicleta,
    "estrela": icone_estrela,
    "alongamento": icone_alongamento,
    "meditacao": icone_meditacao,
    "pausa": icone_pausa,
    "bandeja": icone_bandeja,
}


# ==============================================================================
# SOM 8-BIT
# ==============================================================================

def gerar_som(caminho, taxa=22050):
    """Arpejo curto de 4 notas, onda quadrada, sem dependencia externa."""
    notas = [(523.25, 0.07), (659.25, 0.07), (783.99, 0.07), (1046.50, 0.18)]
    dados = bytearray()
    for freq, dur in notas:
        n = int(taxa * dur)
        for i in range(n):
            fase = (freq * (i / taxa)) % 1.0
            onda = 1.0 if fase < 0.30 else -1.0
            ataque = min(1.0, i / 60.0)
            queda = (1.0 - i / n) ** 1.3
            dados += struct.pack("<h", int(32767 * 0.22 * onda * ataque * queda))
    with wave.open(str(caminho), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(taxa)
        w.writeframes(bytes(dados))
