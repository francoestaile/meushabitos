#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste de fumaÃ§a do webhook, contra `wrangler dev` local.

Simula updates do Telegram (sem token de verdade) e confere o efeito no D1.
Os `sendMessage` falham de propÃ³sito â€” o que importa aqui Ã© o banco: claim,
idempotÃªncia, pedal com dois eventos e soft delete.

As contagens sÃ£o sempre por DIFERENÃ‡A em relaÃ§Ã£o ao estado inicial, para o
teste poder rodar vÃ¡rias vezes no mesmo banco (que jÃ¡ tem o histÃ³rico
importado do app antigo).

Uso:
    python tools/teste_webhook_local.py

PrÃ©-requisitos:
    .dev.vars com TELEGRAM_WEBHOOK_SECRET=segredo-de-teste
    wrangler dev rodando em http://127.0.0.1:8787
"""

import glob
import json
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE = os.environ.get("BASE", "http://127.0.0.1:8787")
SEGREDO = os.environ.get("SEGREDO", "segredo-de-teste")
APP_TOKEN = os.environ.get("APP_TOKEN", "token-de-teste")
CHAT = 987654321

# O Telegram gera um id novo por toque. Fixos aqui, a segunda execucao cairia
# no ON CONFLICT da primeira â€” comportamento correto, mas nao o que este teste
# quer medir. RUN torna cada execucao um "toque" diferente.
RUN = str(int(time.time()))

RAIZ = Path(__file__).resolve().parents[1]
D1_DIR = RAIZ / ".wrangler" / "state" / "v3" / "d1" / "miniflare-D1DatabaseObject"

falhas = []


def conferir(rotulo, obtido, esperado):
    ok = obtido == esperado
    if not ok:
        falhas.append(f"{rotulo}: esperado {esperado!r}, obtido {obtido!r}")
    print(f"  {'OK ' if ok else 'ERRO'}  {rotulo:<40} {obtido}")


def arquivo_d1():
    candidatos = [
        c
        for c in glob.glob(str(D1_DIR / "*.sqlite"))
        if not c.endswith("metadata.sqlite")
    ]
    if not candidatos:
        sys.exit("nao achei o .sqlite do D1 local; rode o wrangler dev primeiro")
    return max(candidatos, key=os.path.getmtime)


def sql(consulta, parametros=()):
    caminho = arquivo_d1()
    db = sqlite3.connect(f"file:{caminho}?mode=ro", uri=True)
    try:
        return db.execute(consulta, parametros).fetchall()
    finally:
        db.close()


def escrever(consulta, parametros=()):
    """Escrita de teste (o envio real do Telegram falha no ambiente local)."""
    db = sqlite3.connect(arquivo_d1(), timeout=10)
    try:
        db.execute(consulta, parametros)
        db.commit()
    finally:
        db.close()


def conta(consulta, parametros=()) -> int:
    return int(sql(consulta, parametros)[0][0] or 0)


def postar(caminho, corpo, cabecalhos=None):
    dados = json.dumps(corpo).encode()
    req = urllib.request.Request(
        BASE + caminho,
        data=dados,
        headers={"content-type": "application/json", **(cabecalhos or {})},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def update(corpo, segredo=SEGREDO):
    return postar("/tg", corpo, {"X-Telegram-Bot-Api-Secret-Token": segredo})


def mensagem(texto, update_id):
    return {
        "update_id": update_id,
        "message": {"message_id": update_id * 10, "chat": {"id": CHAT}, "text": texto},
    }


def callback(cb_id, checkin, acao, update_id):
    return {
        "update_id": update_id,
        "callback_query": {
            "id": cb_id,
            "data": f"c:{checkin}:{acao}",
            "message": {"message_id": 500, "chat": {"id": CHAT}},
        },
    }


def main():
    print(f"\nbase: {BASE}")

    print("\n-- esperando o servidor")
    for _ in range(40):
        try:
            urllib.request.urlopen(BASE + "/health", timeout=3).read()
            break
        except Exception:
            time.sleep(2)
    else:
        sys.exit("servidor nao respondeu")

    # Estado inicial: o banco local pode (e deve) ter o historico importado.
    base = {
        "eventos": conta("select count(*) from event"),
        "visiveis": conta("select count(*) from event where deleted_at is null"),
        "agua_n": conta("select count(*) from event where habit_id = 'water'"),
        "agua_ml": conta("select coalesce(sum(value),0) from event where habit_id = 'water'"),
        "pedal_n": conta("select count(*) from event where habit_id like 'bike%'"),
        "sessoes": conta(
            "select count(distinct session_id) from event where session_id is not null"
        ),
    }
    print(
        f"\nestado inicial: {base['eventos']} eventos, "
        f"{base['agua_ml']} ml de agua, {base['pedal_n']} linhas de pedal"
    )

    print("\n-- segredo errado")
    status, _ = update(mensagem("/start", 1), segredo="errado")
    conferir("POST /tg com segredo errado", status, 401)

    print("\n-- /start vincula o chat")
    status, _ = update(mensagem("/start", 2))
    conferir("POST /start", status, 200)
    conferir(
        "chat gravado em settings",
        sql("select tg_chat_id from settings where id = 1")[0][0],
        str(CHAT),
    )

    print("\n-- /teste agua cria um check-in")
    status, _ = update(mensagem("/teste agua", 3))
    conferir("POST /teste agua", status, 200)
    linhas = sql(
        "select id from checkin where habit_id = 'water' "
        "order by created_at desc limit 1"
    )
    if not linhas:
        sys.exit("nenhum check-in de agua criado")
    checkin_agua = linhas[0][0]
    print(f"  check-in: {checkin_agua}")
    escrever(
        "update checkin set sent_at = strftime('%s','now'), tg_message_id = 500 where id = ?",
        (checkin_agua,),
    )

    print("\n-- agua aditiva")
    status, _ = update(callback(f"cb250{RUN}", checkin_agua, "w250", 4))
    conferir("toque 250", status, 200)
    conferir(
        "novo evento de agua",
        conta("select count(*) from event where habit_id = 'water'") - base["agua_n"],
        1,
    )
    conferir(
        "valor gravado",
        conta("select value from event where habit_id = 'water' order by rowid desc limit 1"),
        250,
    )

    status, _ = update(callback(f"cb250{RUN}", checkin_agua, "w250", 5))
    conferir("mesmo callback reentregue", status, 200)
    conferir(
        "reentrega nao duplicou",
        conta("select count(*) from event where habit_id = 'water'") - base["agua_n"],
        1,
    )

    status, _ = update(callback(f"cb500{RUN}", checkin_agua, "w500", 6))
    conferir("segundo toque (500)", status, 200)
    conferir(
        "dois eventos",
        conta("select count(*) from event where habit_id = 'water'") - base["agua_n"],
        2,
    )
    conferir(
        "agua somada",
        conta("select coalesce(sum(value),0) from event where habit_id = 'water'")
        - base["agua_ml"],
        750,
    )
    conferir(
        "check-in respondido",
        sql("select answer from checkin where id = ?", (checkin_agua,))[0][0],
        "SIM",
    )

    print("\n-- pedal: compromisso e confirmacao")
    status, _ = update(mensagem("/teste pedal", 7))
    conferir("POST /teste pedal", status, 200)
    checkin_pedal = sql(
        "select id from checkin where habit_id = 'bike_min' and step = 1 "
        "order by created_at desc limit 1"
    )[0][0]
    escrever(
        "update checkin set sent_at = strftime('%s','now'), tg_message_id = 600 where id = ?",
        (checkin_pedal,),
    )
    status, _ = update(callback(f"cbcyes{RUN}", checkin_pedal, "cyes", 8))
    conferir("aceitar compromisso", status, 200)
    conferir(
        "compromisso nao gerou evento",
        conta("select count(*) from event where habit_id like 'bike%'") - base["pedal_n"],
        0,
    )

    passo2 = sql(
        "select id, due_at from checkin where step = 2 order by created_at desc limit 1"
    )
    conferir("passo 2 criado", len(passo2), 1)
    respondido = sql("select answered_at from checkin where id = ?", (checkin_pedal,))[0][0]
    conferir("passo 2 agendado +60min", passo2[0][1] - respondido >= 3600, True)
    checkin_passo2 = passo2[0][0]
    escrever(
        "update checkin set sent_at = strftime('%s','now'), tg_message_id = 601 where id = ?",
        (checkin_passo2,),
    )

    status, _ = update(callback(f"cbb40{RUN}", checkin_passo2, "b40", 9))
    conferir("confirmar pedal", status, 200)
    conferir(
        "duas linhas de pedal",
        conta("select count(*) from event where habit_id like 'bike%'") - base["pedal_n"],
        2,
    )
    conferir(
        "uma sessao nova",
        conta("select count(distinct session_id) from event where session_id is not null")
        - base["sessoes"],
        1,
    )

    status, _ = update(callback(f"cbb40b{RUN}", checkin_passo2, "b40", 10))
    conferir("segundo toque no pedal", status, 200)
    conferir(
        "pedal nao duplicou",
        conta("select count(*) from event where habit_id like 'bike%'") - base["pedal_n"],
        2,
    )

    print("\n-- /hoje e /desfazer")
    status, _ = update(mensagem("/hoje", 11))
    conferir("POST /hoje", status, 200)
    status, _ = update(mensagem("/desfazer", 12))
    conferir("POST /desfazer", status, 200)
    conferir(
        "sessao inteira apagada (par min+km)",
        conta("select count(*) from event where deleted_at is null") - base["visiveis"],
        2,
    )
    conferir(
        "as 4 linhas continuam no banco",
        conta("select count(*) from event") - base["eventos"],
        4,
    )

    print("\n-- API do PWA")
    status, _ = postar(
        "/api/events",
        {"habit_id": "water", "value": 250, "idempotency_key": f"teste:api:{RUN}"},
        {"authorization": f"Bearer {APP_TOKEN}"},
    )
    conferir("POST /api/events", status, 201)
    status, _ = postar(
        "/api/events",
        {"habit_id": "water", "value": 250, "idempotency_key": f"teste:api:{RUN}"},
        {"authorization": f"Bearer {APP_TOKEN}"},
    )
    conferir("mesma chave", status, 200)
    status, _ = postar(
        "/api/events",
        {"habit_id": "water", "value": 250},
        {"authorization": "Bearer errado"},
    )
    conferir("token errado", status, 401)

    print()
    if falhas:
        print("FALHAS:")
        for f in falhas:
            print("  -", f)
        return 1
    print("tudo certo.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

