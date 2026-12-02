#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste do scheduler (fase 2), contra `wrangler dev` local.

Exercita as regras no banco de verdade: dedupe por slot, cooldown, teto de
pulos, ultimo slot sempre envia, dry-run e a conversao data+slot -> epoch.

O envio falso de Telegram falha de proposito (token de teste), entao
`enviados` fica 0 e o que se confere sao as decisoes e o `reminder_log`.

Uso:
    python tools/teste_cron_local.py

Pre-requisitos:
    .dev.vars com TELEGRAM_WEBHOOK_SECRET=segredo-de-teste
    wrangler dev rodando em http://127.0.0.1:8787
"""

import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = os.environ.get("BASE", "http://127.0.0.1:8787")
SEGREDO = os.environ.get("SEGREDO", "segredo-de-teste")
APP_TOKEN = os.environ.get("APP_TOKEN", "token-de-teste")
CHAT = 987654321

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOJE = datetime.now(timezone(timedelta(hours=-3))).strftime("%Y-%m-%d")

falhas = []


def conferir(rotulo, obtido, esperado):
    ok = obtido == esperado
    if not ok:
        falhas.append(f"{rotulo}: esperado {esperado!r}, obtido {obtido!r}")
    print(f"  {'OK ' if ok else 'ERRO'}  {rotulo:<46} {obtido}")


def d1(sql):
    """Roda SQL no D1 local e devolve a lista de linhas."""
    cmd = f'npx wrangler d1 execute habitos --local --json --command "{sql}"'
    p = subprocess.run(
        cmd, cwd=RAIZ, shell=True, capture_output=True, text=True,
        encoding="utf-8", errors="replace",
    )
    saida = p.stdout or ""
    i, j = saida.find("["), saida.rfind("]")
    if i < 0 or j < 0:
        sys.exit(f"D1 nao respondeu:\n{saida}\n{p.stderr}")
    return json.loads(saida[i : j + 1])[0]["results"]


def postar(caminho, corpo, cabecalhos=None):
    dados = json.dumps(corpo).encode()
    req = urllib.request.Request(
        BASE + caminho,
        data=dados,
        headers={"content-type": "application/json", **(cabecalhos or {})},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            texto = r.read().decode()
            try:
                return r.status, json.loads(texto)
            except json.JSONDecodeError:
                return r.status, texto
    except urllib.error.HTTPError as e:
        texto = e.read().decode()
        try:
            return e.code, json.loads(texto)
        except json.JSONDecodeError:
            return e.code, texto


def update(corpo):
    return postar(
        "/tg",
        corpo,
        {"X-Telegram-Bot-Api-Secret-Token": SEGREDO},
    )


def mensagem(texto, update_id):
    return {
        "update_id": update_id,
        "message": {
            "message_id": update_id * 10,
            "chat": {"id": CHAT},
            "text": texto,
        },
    }


def cron(slot, dry_run=None, data=None):
    corpo = {"slot": slot}
    if dry_run is not None:
        corpo["dry_run"] = dry_run
    if data:
        corpo["date"] = data
    status, r = postar(
        "/api/scheduler", corpo, {"authorization": f"Bearer {APP_TOKEN}"}
    )
    if status != 200:
        sys.exit(f"POST /api/scheduler {slot} falhou: {status} {r}")
    return r


def decisao(r, habit_id):
    for d in r["decisoes"]:
        if d["habit_id"] == habit_id:
            return d
    return None


def limpar():
    d1("delete from reminder_log")
    d1("delete from checkin where slot is not null")
    # Eventos criados pelos testes locais. O historico importado usa 'imp:'.
    d1(
        "delete from event where idempotency_key like 'tg:%'"
        " or idempotency_key like 'teste:%'"
        " or idempotency_key like 'ajuste:%'"
        " or idempotency_key like 'web:%'"
    )
    d1("delete from pending_input")
    d1("update settings set tg_chat_id = null where id = 1")


def main():
    print(f"\nbase: {BASE}   hoje local: {HOJE}")

    print("\n-- esperando o servidor")
    for _ in range(40):
        try:
            urllib.request.urlopen(BASE + "/health", timeout=3).read()
            break
        except Exception:
            time.sleep(2)
    else:
        sys.exit("servidor nao respondeu")

    print("\n-- limpando estado de testes anteriores")
    limpar()

    # O webhook so aceita /teste cron de chat vinculado.
    status, _ = update(mensagem("/start", 1))
    conferir("POST /start", status, 200)

    print("\n-- 1) sem evento recente: envia")
    r = cron("10:00")
    d = decisao(r, "water")
    conferir("decisao agua 10:00", d["acao"] if d else None, "enviado")
    conferir("motivo", d["reason"] if d else None, "ok")
    conferir(
        "check-in criado",
        d1("select count(*) as n from checkin where slot = '10:00'")[0]["n"],
        1,
    )
    conferir(
        "log gravado",
        d1("select status from reminder_log where slot = '10:00'")[0]["status"],
        "sent",
    )

    print("\n-- 2) mesmo slot de novo: nao processa")
    r = cron("10:00")
    d = decisao(r, "water")
    conferir("decisao", d["acao"] if d else None, "ignorado")
    conferir("motivo", d["reason"] if d else None, "ja_processado")
    conferir(
        "continua um check-in",
        d1("select count(*) as n from checkin where slot = '10:00'")[0]["n"],
        1,
    )

    print("\n-- 3) agua agora + slot 11:00: cooldown (pedal envia)")
    status, _ = postar(
        "/api/events",
        {"habit_id": "water", "value": 250, "idempotency_key": "teste:cron:agora"},
        {"authorization": f"Bearer {APP_TOKEN}"},
    )
    conferir("POST /api/events", status, 201)
    r = cron("11:00")
    d = decisao(r, "water")
    conferir("agua pulada", d["acao"] if d else None, "pulado")
    conferir("motivo", d["reason"] if d else None, "cooldown")
    db = decisao(r, "bike_min")
    conferir("pedal enviado", db["acao"] if db else None, "enviado")

    print("\n-- 4) 12:00: segundo pulo seguido")
    r = cron("12:00")
    d = decisao(r, "water")
    conferir("agua pulada", d["acao"] if d else None, "pulado")
    conferir(
        "pulos por cooldown",
        d1(
            "select count(*) as n from reminder_log"
            " where reminder_id in ('water-11','water-12')"
            " and status = 'skipped' and reason = 'cooldown'"
        )[0]["n"],
        2,
    )

    print("\n-- 5) 13:00: teto de pulos, envia mesmo no cooldown")
    r = cron("13:00")
    d = decisao(r, "water")
    conferir("agua enviada", d["acao"] if d else None, "enviado")
    conferir("motivo", d["reason"] if d else None, "max_skips")

    print("\n-- 6) 20:00: ultimo slot sempre envia")
    r = cron("20:00")
    d = decisao(r, "water")
    conferir("agua enviada", d["acao"] if d else None, "enviado")
    conferir("motivo", d["reason"] if d else None, "ok")

    print("\n-- 7) evento recente some do calculo (soft delete) e dry-run nao grava")
    d1(
        "update event set deleted_at = strftime('%s','now')"
        " where idempotency_key = 'teste:cron:agora'"
    )
    r = cron("15:00", dry_run=True)
    d = decisao(r, "water")
    conferir("simulou envio", d["acao"] if d else None, "enviado")
    conferir(
        "nenhum log de 15:00",
        d1("select count(*) as n from reminder_log where slot = '15:00'")[0]["n"],
        0,
    )
    conferir(
        "nenhum check-in de 15:00",
        d1("select count(*) as n from checkin where slot = '15:00'")[0]["n"],
        0,
    )

    print("\n-- 8) data + slot explicito viram epoch local")
    r = cron("15:00", data=HOJE)
    antes = d1("select count(*) as n from reminder_log where slot = '15:00'")[0]["n"]
    checkin = d1(
        "select due_at, strftime('%H:%M', due_at, 'unixepoch', '-3 hours') as hora"
        " from checkin where slot = '15:00'"
    )
    conferir("log escrito", antes, 1)
    conferir("hora local do due_at", checkin[0]["hora"] if checkin else None, "15:00")
    conferir("data do check-in", d1("select local_date from checkin where slot = '15:00'")[0]["local_date"], HOJE)

    print("\n-- 9) comando /teste cron do Telegram")
    status, _ = update(mensagem("/teste cron 16:00", 2))
    conferir("POST /teste cron", status, 200)
    conferir(
        "log de 16:00 escrito",
        d1("select count(*) as n from reminder_log where slot = '16:00'")[0]["n"],
        1,
    )

    print("\n-- 10) slot invalido e recusado")
    status, _ = postar(
        "/api/scheduler", {"slot": "25:00"}, {"authorization": f"Bearer {APP_TOKEN}"}
    )
    conferir("slot fora de faixa", status, 400)
    status, _ = postar("/api/scheduler", {"slot": "10:00"}, {"authorization": "Bearer errado"})
    conferir("sem token", status, 401)

    print("\n-- limpando")
    limpar()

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
