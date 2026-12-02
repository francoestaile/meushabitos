#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste do /lembretes e /lembrete, contra `wrangler dev` local.

Cobre: lista, horario unico, faixa com confirmacao por botao, cancelar,
ligar/desligar, faixa invalida, horario unico quando ha varios ativos, e o
fluxo "mudar horario" por texto.

O teste mexe na tabela `reminder`; ela e fotografada no inicio e restaurada no
fim (inclusive apagando as linhas criadas).

Uso:
    python tools/teste_lembretes_local.py

Pre-requisitos:
    .dev.vars com TELEGRAM_WEBHOOK_SECRET=segredo-de-teste
    wrangler dev rodando em http://127.0.0.1:8787
"""

import glob
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE = os.environ.get("BASE", "http://127.0.0.1:8787")
SEGREDO = os.environ.get("SEGREDO", "segredo-de-teste")
CHAT = 987654321

RUN = int(time.time()) % 1000000
BASE_MSG = RUN * 100

RAIZ = Path(__file__).resolve().parents[1]
D1_DIR = RAIZ / ".wrangler" / "state" / "v3" / "d1" / "miniflare-D1DatabaseObject"

falhas = []


def conferir(rotulo, obtido, esperado):
    ok = obtido == esperado
    if not ok:
        falhas.append(f"{rotulo}: esperado {esperado!r}, obtido {obtido!r}")
    print(f"  {'OK ' if ok else 'ERRO'}  {rotulo:<46} {obtido}")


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


def d1_sql(texto):
    """Escreve via wrangler (o .sqlite esta aberto pelo dev)."""
    arq = Path(tempfile.gettempdir()) / f"habitos_lembretes_{RUN}.sql"
    arq.write_text(texto, encoding="utf-8")
    cmd = f'npx wrangler d1 execute habitos --local --file="{arq}"'
    p = subprocess.run(
        cmd,
        cwd=RAIZ,
        shell=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    arq.unlink(missing_ok=True)
    if p.returncode != 0:
        print(p.stdout)
        print(p.stderr)
        sys.exit("falha no wrangler d1 execute")


def limpar_pendencia():
    d1_sql(f"delete from pending_input where chat_id = '{CHAT}';")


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
    return postar("/tg", corpo, {"X-Telegram-Bot-Api-Secret-Token": SEGREDO})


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


def pendencia():
    linhas = sql(
        "select kind, payload from pending_input where chat_id = ?", (str(CHAT),)
    )
    if not linhas:
        return None
    kind, payload = linhas[0]
    return kind, (json.loads(payload) if payload else None)


def slots_ativos(habit_id):
    return [
        r[0]
        for r in sql(
            "select slot from reminder where habit_id = ? and active = 1 order by slot",
            (habit_id,),
        )
    ]


def slot_unico(habit_id):
    return [r[0] for r in sql("select slot from reminder where habit_id = ?", (habit_id,))]


# -----------------------------------------------------------------------------
# Snapshot / restauracao de reminder
# -----------------------------------------------------------------------------

CAMPOS = ["id", "slot", "active", "cooldown_minutes", "additive", "max_skips"]


def fotografar():
    colunas = ", ".join(CAMPOS)
    return sql(f"select {colunas} from reminder order by id")


def valor_sql(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"


def restaurar(snapshot):
    ids = ", ".join("'" + r[0].replace("'", "''") + "'" for r in snapshot)
    partes = []
    if ids:
        partes.append(f"delete from reminder where id not in ({ids});")
    for linha in snapshot:
        sets = ", ".join(f"{c} = {valor_sql(v)}" for c, v in zip(CAMPOS, linha))
        partes.append(f"update reminder set {sets} where id = {valor_sql(linha[0])};")
    d1_sql("\n".join(partes))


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
    limpar_pendencia()

    snapshot = fotografar()
    total_reminders = len(snapshot)
    print(f"estado inicial: {total_reminders} lembretes")

    try:
        print("\n-- 1) /lembretes lista sem mexer em nada")
        status, _ = update(mensagem("/lembretes", 1))
        conferir("POST /lembretes", status, 200)
        conferir("nenhuma pendencia", pendencia(), None)
        conferir("total de lembretes igual", conta("select count(*) from reminder"), total_reminders)

        print("\n-- 2) horario unico do pedal pede confirmacao")
        status, _ = update(mensagem("/lembrete pedal 11:30", 2))
        conferir("POST /lembrete pedal 11:30", status, 200)
        p = pendencia()
        conferir("tipo da pendencia", p[0] if p else None, "lembrete_confirmar")
        conferir("acao", p[1].get("acao") if p else None, "horario")
        conferir("slot no plano", p[1].get("slot") if p else None, "11:30")
        conferir("anterior no plano", p[1].get("anterior") if p else None, "11:00")
        conferir("pedal ainda em 11:00", slot_unico("bike_min"), ["11:00"])

        status, _ = update(mensagem("sim", 3))
        conferir("confirmar por texto", status, 200)
        conferir("pedal movido para 11:30", slot_unico("bike_min"), ["11:30"])
        conferir("pendencia consumida", pendencia(), None)

        print("\n-- 3) faixa da agua: resumo e confirmacao por botao")
        status, _ = update(mensagem("/lembrete agua 07:00-21:00/60", 4))
        conferir("POST faixa", status, 200)
        p = pendencia()
        conferir("tipo da pendencia", p[0] if p else None, "lembrete_confirmar")
        conferir("acao", p[1].get("acao") if p else None, "faixa")
        conferir("15 horarios no plano", len(p[1].get("slots", [])) if p else None, 15)
        conferir(
            "resumo da faixa",
            p[1].get("resumo") if p else None,
            "07:00 a 21:00, de hora em hora (15 horários)",
        )
        conferir("nada aplicado antes do ok", len(slots_ativos("water")), 12)

        status, _ = update(callback(f"lmok{RUN}", "lm:ok", 5))
        conferir("POST lm:ok", status, 200)
        ativos = slots_ativos("water")
        conferir("15 ativos", len(ativos), 15)
        conferir("primeiro", ativos[0] if ativos else None, "07:00")
        conferir("ultimo", ativos[-1] if ativos else None, "21:00")

        print("\n-- 4) cancelar nao altera")
        limpar_pendencia()
        status, _ = update(mensagem("/lembrete agua off", 6))
        conferir("POST off", status, 200)
        p = pendencia()
        conferir("acao do plano", p[1].get("acao") if p else None, "ativo")
        conferir("desligar", p[1].get("ativo") if p else None, False)
        status, _ = update(callback(f"lmno{RUN}", "lm:no", 7))
        conferir("POST lm:no", status, 200)
        conferir("nada desligado", len(slots_ativos("water")), 15)
        conferir("pendencia limpa", pendencia(), None)

        print("\n-- 5) desligar e religar")
        status, _ = update(mensagem("/lembrete agua off", 8))
        conferir("POST off", status, 200)
        status, _ = update(callback(f"lmoff{RUN}", "lm:ok", 9))
        conferir("POST ok off", status, 200)
        conferir("nenhum ativo", len(slots_ativos("water")), 0)

        status, _ = update(mensagem("/lembrete agua on", 10))
        conferir("POST on", status, 200)
        status, _ = update(callback(f"lmon{RUN}", "lm:ok", 11))
        conferir("POST ok on", status, 200)
        conferir("15 religados", len(slots_ativos("water")), 15)

        print("\n-- 6) faixa invalida nao cria pendencia")
        limpar_pendencia()
        status, _ = update(mensagem("/lembrete agua 21:00-07:00/60", 12))
        conferir("POST faixa invertida", status, 200)
        conferir("sem pendencia", pendencia(), None)
        conferir("nada mudou", len(slots_ativos("water")), 15)

        status, _ = update(mensagem("/lembrete agua 07:00-21:00/1", 13))
        conferir("POST passo invalido", status, 200)
        conferir("sem pendencia (passo)", pendencia(), None)

        print("\n-- 7) horario unico com varios ativos e recusado")
        limpar_pendencia()
        status, _ = update(mensagem("/lembrete agua 11:30", 14))
        conferir("POST horario unico", status, 200)
        conferir("sem pendencia", pendencia(), None)

        print("\n-- 8) habito inexistente")
        limpar_pendencia()
        status, _ = update(mensagem("/lembrete naoexiste 10:00", 15))
        conferir("POST habito inexistente", status, 200)
        conferir("sem pendencia", pendencia(), None)

        print("\n-- 9) fluxo 'mudar horario' por texto")
        limpar_pendencia()
        status, _ = update(callback(f"lmhora{RUN}", "lm:water:hora", 16))
        conferir("POST lm:water:hora", status, 200)
        p = pendencia()
        conferir("aguardando horario", p[0] if p else None, "lembrete_hora")

        status, _ = update(mensagem("08:00-10:00/60", 17))
        conferir("POST faixa por texto", status, 200)
        p = pendencia()
        conferir("virou confirmacao", p[0] if p else None, "lembrete_confirmar")
        conferir("3 horarios", len(p[1].get("slots", [])) if p else None, 3)

        status, _ = update(callback(f"lmhoraok{RUN}", "lm:ok", 18))
        conferir("POST ok faixa por texto", status, 200)
        conferir("ativos 08,09,10", slots_ativos("water"), ["08:00", "09:00", "10:00"])

        print("\n-- 10) texto invalido nao aplica nada")
        limpar_pendencia()
        status, _ = update(callback(f"lmhora2{RUN}", "lm:water:hora", 19))
        conferir("POST lm:water:hora", status, 200)
        status, _ = update(mensagem("banana", 20))
        conferir("POST texto invalido", status, 200)
        p = pendencia()
        conferir("continua aguardando horario", p[0] if p else None, "lembrete_hora")
        conferir("nada mudou", slots_ativos("water"), ["08:00", "09:00", "10:00"])

        print("\n-- 11) pedal: segundo horario unico")
        limpar_pendencia()
        status, _ = update(mensagem("/lembrete pedal 12:00", 21))
        conferir("POST pedal 12:00", status, 200)
        p = pendencia()
        conferir("anterior 11:30", p[1].get("anterior") if p else None, "11:30")
        status, _ = update(callback(f"lmpedal{RUN}", "lm:ok", 22))
        conferir("POST ok pedal", status, 200)
        conferir("pedal em 12:00", slot_unico("bike_min"), ["12:00"])

    finally:
        print("\n-- restaurando lembretes")
        restaurar(snapshot)
        limpar_pendencia()
        conferir("total restaurado", conta("select count(*) from reminder"), total_reminders)
        conferir("pedal restaurado", slot_unico("bike_min"), ["11:00"])

    if falhas:
        print("\nFALHAS:")
        for f in falhas:
            print("  -", f)
        return 1
    print("\ntudo certo.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
