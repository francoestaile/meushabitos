#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste do registro livre (/registrar, atalhos e "e km ou min?"), contra
`wrangler dev` local.

Confere o efeito no banco: pendencia criada, gravacao com sessao unica,
idempotencia por message_id, pergunta de unidade com botoes, unidade errada
recusada e /desfazer apagando a sessao inteira.

Uso:
    python tools/teste_registro_local.py

Pre-requisitos:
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
CHAT = 987654321

# Ids unicos por execucao: message_id fixo cairia na idempotencia da execucao
# anterior (comportamento correto do bot, mas nao o que este teste mede).
RUN = int(time.time()) % 1000000
BASE_MSG = RUN * 100

RAIZ = Path(__file__).resolve().parents[1]
D1_DIR = RAIZ / ".wrangler" / "state" / "v3" / "d1" / "miniflare-D1DatabaseObject"

falhas = []


def conferir(rotulo, obtido, esperado):
    ok = obtido == esperado
    if not ok:
        falhas.append(f"{rotulo}: esperado {esperado!r}, obtido {obtido!r}")
    print(f"  {'OK ' if ok else 'ERRO'}  {rotulo:<44} {obtido}")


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
    db = sqlite3.connect(f"file:{arquivo_d1()}?mode=ro", uri=True)
    try:
        return db.execute(consulta, parametros).fetchall()
    finally:
        db.close()


def conta(consulta, parametros=()) -> int:
    return int(sql(consulta, parametros)[0][0] or 0)


def d1(consulta):
    """Escrita de limpeza via wrangler (nao mexe no .sqlite aberto pelo dev)."""
    import subprocess

    cmd = f'npx wrangler d1 execute habitos --local --command "{consulta}"'
    p = subprocess.run(
        cmd, cwd=RAIZ, shell=True, capture_output=True, text=True,
        encoding="utf-8", errors="replace",
    )
    if p.returncode != 0:
        print(p.stdout)
        print(p.stderr)
        sys.exit(f"limpeza falhou: {consulta}")


def postar(caminho, corpo, cabecalhos=None):
    dados = json.dumps(corpo).encode()
    req = urllib.request.Request(
        BASE + caminho,
        data=dados,
        headers={"content-type": "application/json", **(cabecalhos or {})},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, r.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()


def update(corpo):
    return postar(
        "/tg", corpo, {"X-Telegram-Bot-Api-Secret-Token": SEGREDO}
    )


def mensagem(texto, n):
    uid = BASE_MSG + n
    return {
        "update_id": uid,
        "message": {
            "message_id": uid,
            "chat": {"id": CHAT},
            "text": texto,
        },
    }


def callback(cb_id, data, n):
    uid = BASE_MSG + n
    return {
        "update_id": uid,
        "callback_query": {
            "id": cb_id,
            "data": data,
            "message": {"message_id": uid, "chat": {"id": CHAT}},
        },
    }


def eventos(prefixo):
    return sql(
        "select habit_id, value, session_id from event"
        " where idempotency_key like ? order by rowid",
        (prefixo + "%",),
    )


def main():
    print(f"\nbase: {BASE}   run: {RUN}")

    print("\n-- esperando o servidor")
    for _ in range(40):
        try:
            urllib.request.urlopen(BASE + "/health", timeout=3).read()
            break
        except Exception:
            time.sleep(2)
    else:
        sys.exit("servidor nao respondeu")

    status, _ = update(mensagem("/start", 0))
    conferir("POST /start", status, 200)

    base = {
        "eventos": conta("select count(*) from event"),
        "run": conta("select count(*) from event where habit_id like 'run%'"),
        "sessoes": conta(
            "select count(distinct session_id) from event"
            " where session_id is not null"
        ),
    }
    print(f"\nestado inicial: {base['eventos']} eventos")

    print("\n-- 1) /registrar abre o menu sem gravar nada")
    status, _ = update(mensagem("/registrar", 1))
    conferir("POST /registrar", status, 200)
    conferir(
        "nenhuma pendencia",
        conta("select count(*) from pending_input where chat_id = ?", (str(CHAT),)),
        0,
    )
    conferir(
        "nenhum evento novo",
        conta("select count(*) from event") - base["eventos"],
        0,
    )

    print("\n-- 2) /correr 30 pergunta a unidade")
    status, _ = update(mensagem("/correr 30", 2))
    conferir("POST /correr 30", status, 200)
    pend = sql(
        "select habit_id, kind, payload from pending_input where chat_id = ?",
        (str(CHAT),),
    )
    conferir("pendencia criada", len(pend), 1)
    conferir("habito da pendencia", pend[0][0] if pend else None, "run_min")
    conferir("tipo da pendencia", pend[0][1] if pend else None, "unidade")
    conferir(
        "valor guardado no payload",
        json.loads(pend[0][2])["valor"] if pend else None,
        30,
    )
    conferir(
        "nada gravado ainda",
        conta("select count(*) from event") - base["eventos"],
        0,
    )

    print("\n-- 3) botao '30 min' grava e reivindica a pendencia")
    status, _ = update(callback(f"pmin{RUN}", "p:run_min:min", 3))
    conferir("POST callback 30 min", status, 200)
    linhas = eventos(f"tg:msg:{BASE_MSG + 2}")
    conferir("um evento", len(linhas), 1)
    conferir("habito e valor", linhas[0][:2] if linhas else None, ("run_min", 30.0))
    conferir(
        "pendencia consumida",
        conta("select count(*) from pending_input where chat_id = ?", (str(CHAT),)),
        0,
    )

    status, _ = update(callback(f"pminb{RUN}", "p:run_min:min", 4))
    conferir("segundo toque no botao", status, 200)
    conferir(
        "nao duplicou",
        len(eventos(f"tg:msg:{BASE_MSG + 2}")),
        1,
    )

    print("\n-- 4) /correr 5 30 grava a sessao (km e min)")
    status, _ = update(mensagem("/correr 5 30", 5))
    conferir("POST /correr 5 30", status, 200)
    linhas = eventos(f"tg:msg:{BASE_MSG + 5}")
    conferir("dois eventos", len(linhas), 2)
    conferir(
        "valores",
        sorted((h, v) for h, v, _ in linhas),
        [("run_km", 5.0), ("run_min", 30.0)],
    )
    sessoes = {s for _, _, s in linhas}
    conferir("mesma sessao", len(sessoes), 1)
    conferir("sessao preenchida", None in sessoes, False)

    status, _ = update(mensagem("/correr 5 30", 5))
    conferir("reentrega do mesmo update", status, 200)
    conferir(
        "reentrega nao duplicou",
        len(eventos(f"tg:msg:{BASE_MSG + 5}")),
        2,
    )

    print("\n-- 5) /correr 5km grava so km")
    status, _ = update(mensagem("/correr 5km", 6))
    conferir("POST /correr 5km", status, 200)
    linhas = eventos(f"tg:msg:{BASE_MSG + 6}")
    conferir("um evento", len(linhas), 1)
    conferir("km", linhas[0][:2] if linhas else None, ("run_km", 5.0))
    conferir("sem sessao", linhas[0][2] if linhas else None, None)

    print("\n-- 6) /ler 25 e unidade errada")
    status, _ = update(mensagem("/ler 25", 7))
    conferir("POST /ler 25", status, 200)
    linhas = eventos(f"tg:msg:{BASE_MSG + 7}")
    conferir("paginas", linhas[0][:2] if linhas else None, ("reading_pages", 25.0))

    status, _ = update(mensagem("/ler 25km", 8))
    conferir("POST /ler 25km", status, 200)
    conferir(
        "unidade errada nao grava",
        len(eventos(f"tg:msg:{BASE_MSG + 8}")),
        0,
    )

    print("\n-- 7) /agua 250 e /meditar 12")
    status, _ = update(mensagem("/agua 250", 9))
    conferir("POST /agua 250", status, 200)
    linhas = eventos(f"tg:msg:{BASE_MSG + 9}")
    conferir("agua", linhas[0][:2] if linhas else None, ("water", 250.0))

    status, _ = update(mensagem("/meditar 12", 10))
    conferir("POST /meditar 12", status, 200)
    linhas = eventos(f"tg:msg:{BASE_MSG + 10}")
    conferir(
        "meditacao", linhas[0][:2] if linhas else None, ("meditation_min", 12.0)
    )

    print("\n-- 8) /pedalar 40min 10km grava a sessao do pedal")
    status, _ = update(mensagem("/pedalar 40min 10km", 11))
    conferir("POST /pedalar", status, 200)
    linhas = eventos(f"tg:msg:{BASE_MSG + 11}")
    conferir("dois eventos", len(linhas), 2)
    conferir(
        "valores",
        sorted((h, v) for h, v, _ in linhas),
        [("bike_km", 10.0), ("bike_min", 40.0)],
    )
    conferir("mesma sessao", len({s for _, _, s in linhas}), 1)

    print("\n-- 9) /hoje continua respondendo")
    status, _ = update(mensagem("/hoje", 12))
    conferir("POST /hoje", status, 200)

    print("\n-- 10) /desfazer apaga a sessao inteira")
    status, _ = update(mensagem("/desfazer", 13))
    conferir("POST /desfazer", status, 200)
    conferir(
        "sessao do pedal apagada",
        conta(
            "select count(*) from event where idempotency_key like ?"
            " and deleted_at is null",
            (f"tg:msg:{BASE_MSG + 11}%",),
        ),
        0,
    )
    conferir(
        "linhas continuam no banco",
        len(eventos(f"tg:msg:{BASE_MSG + 11}")),
        2,
    )

    print("\n-- 11) pendencia orfa nao trava o chat")
    status, _ = update(callback(f"porfa{RUN}", "p:run_min:km", 14))
    conferir("callback sem pendencia", status, 200)
    conferir(
        "nada gravado",
        len(eventos(f"tg:msg:{BASE_MSG + 14}")),
        0,
    )

    print("\n-- limpando os eventos deste teste")
    d1("delete from event where idempotency_key like 'tg:msg:%'")
    d1(f"delete from pending_input where chat_id = '{CHAT}'")
    conferir(
        "eventos do teste removidos",
        conta(
            "select count(*) from event"
            " where idempotency_key like 'tg:msg:%' and idempotency_key like ?",
            (f"tg:msg:{BASE_MSG}%",),
        ),
        0,
    )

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
