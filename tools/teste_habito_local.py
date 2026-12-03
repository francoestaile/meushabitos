#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste do /habito (lista, assistente, off/on e meta), contra `wrangler dev`.

Confere o efeito no banco: criacao em 4 passos, alias sugerido, criacao sem
lembrete, alias repetido recusado, meta diaria/semanal/sessoes, limpar meta e
botoes de ligar/desligar/meta.

A tabela `habit` e fotografada e restaurada no fim (inclusive apagando os
habitos criados).

Uso:
    python tools/teste_habito_local.py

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
    print(f"  {'OK ' if ok else 'ERRO'}  {rotulo:<48} {obtido}")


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
    arq = Path(tempfile.gettempdir()) / f"habitos_habito_{RUN}.sql"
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
        "select kind, step, habit_id, payload from pending_input where chat_id = ?",
        (str(CHAT),),
    )
    if not linhas:
        return None
    kind, step, habit_id, payload = linhas[0]
    return kind, step, habit_id, (json.loads(payload) if payload else None)


def habito_por_alias(alias):
    linhas = sql(
        "select id, label, unit, active, target_value, target_period, target_mode"
        " from habit where alias = ?",
        (alias,),
    )
    return linhas[0] if linhas else None


def lembretes_do_habito(habit_id):
    return conta("select count(*) from reminder where habit_id = ?", (habit_id,))


def snapshot_habit():
    campos = [r[1] for r in sql("pragma table_info(habit)")]
    linhas = sql(f"select {', '.join(campos)} from habit order by id")
    return campos, linhas


def valor_sql(v):
    if v is None:
        return "NULL"
    if isinstance(v, (int, float)):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"


def restaurar_habit(campos, linhas):
    ids = ", ".join("'" + r[0].replace("'", "''") + "'" for r in linhas)
    partes = [f"delete from pending_input where chat_id = '{CHAT}';"]
    if ids:
        partes.append(f"delete from habit where id not in ({ids});")
    for linha in linhas:
        sets = ", ".join(
            f"{c} = {valor_sql(v)}" for c, v in zip(campos, linha) if c != "id"
        )
        partes.append(f"update habit set {sets} where id = {valor_sql(linha[0])};")
    d1_sql("\n".join(partes))


def criar_pelo_assistente(nome, unidade, meta, alias, n0, modo="1", presets="pular"):
    """Passa pelo wizard e devolve o status final."""
    passos = [("/habito novo", n0), (nome, n0 + 1), (unidade, n0 + 2), (modo, n0 + 3)]
    if str(modo).strip() in ("2", "serie", "séries"):
        passos.append((presets, n0 + 4))
        passos.extend([(meta, n0 + 5), (alias, n0 + 6)])
    else:
        passos.extend([(meta, n0 + 4), (alias, n0 + 5)])
    for texto, n in passos:
        status, _ = update(mensagem(texto, n))
        if status != 200:
            return status
    return 200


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

    campos, snapshot = snapshot_habit()
    total_habitos = len(snapshot)
    print(f"estado inicial: {total_habitos} habitos")

    try:
        print("\n-- 1) /habito lista sem criar nada")
        status, _ = update(mensagem("/habito", 1))
        conferir("POST /habito", status, 200)
        conferir("nenhuma pendencia", pendencia(), None)
        conferir("total de habitos igual", conta("select count(*) from habit"), total_habitos)

        print("\n-- 2) assistente cria sem lembrete")
        status, _ = update(mensagem("/habito novo", 2))
        conferir("POST /habito novo", status, 200)
        p = pendencia()
        conferir("tipo", p[0] if p else None, "habito_novo")
        conferir("passo nome", p[1] if p else None, "nome")

        status, _ = update(mensagem("Teste Alongamento", 3))
        conferir("nome aceito", status, 200)
        p = pendencia()
        conferir("passo unidade", p[1] if p else None, "unidade")

        status, _ = update(mensagem("min", 4))
        conferir("unidade aceita", status, 200)
        p = pendencia()
        conferir("passo modo", p[1] if p else None, "modo")

        status, _ = update(mensagem("1", 5))
        conferir("modo aceito", status, 200)
        p = pendencia()
        conferir("passo meta", p[1] if p else None, "meta")

        status, _ = update(mensagem("15", 6))
        conferir("meta aceita", status, 200)
        p = pendencia()
        conferir("passo alias", p[1] if p else None, "alias")

        status, _ = update(mensagem("pular", 7))
        conferir("alias sugerido", status, 200)
        conferir("pendencia consumida", pendencia(), None)
        h = habito_por_alias("teste_alongamento")
        conferir("habito criado", h is not None, True)
        conferir("nome", h[1] if h else None, "Teste Alongamento")
        conferir("unidade", h[2] if h else None, "min")
        conferir("ativo", h[3] if h else None, 1)
        conferir("meta 15 dia soma", h[4:7] if h else None, (15.0, "day", "sum"))
        conferir("sem lembrete", lembretes_do_habito(h[0]) if h else None, 0)

        print("\n-- 3) off e on por comando")
        status, _ = update(mensagem("/habito off teste_alongamento", 7))
        conferir("POST off", status, 200)
        conferir("desativado", habito_por_alias("teste_alongamento")[3], 0)

        status, _ = update(mensagem("/habito on teste_alongamento", 8))
        conferir("POST on", status, 200)
        conferir("reativado", habito_por_alias("teste_alongamento")[3], 1)

        print("\n-- 4) meta por comando")
        status, _ = update(mensagem("/habito meta teste_alongamento 3 sessoes", 9))
        conferir("POST meta sessoes", status, 200)
        h = habito_por_alias("teste_alongamento")
        conferir("3 sessoes semana", h[4:7] if h else None, (3.0, "week", "sessions"))

        status, _ = update(mensagem("/habito meta teste_alongamento 20 semana", 10))
        conferir("POST meta semana", status, 200)
        h = habito_por_alias("teste_alongamento")
        conferir("20 por semana", h[4:7] if h else None, (20.0, "week", "sum"))

        status, _ = update(mensagem("/habito meta teste_alongamento limpar", 11))
        conferir("POST meta limpar", status, 200)
        h = habito_por_alias("teste_alongamento")
        conferir("sem meta", h[4:7] if h else None, (None, None, None))

        print("\n-- 5) meta por botao")
        hid = habito_por_alias("teste_alongamento")[0]
        status, _ = update(callback(f"hmmeta{RUN}", f"hm:{hid}:meta", 12))
        conferir("POST hm:meta", status, 200)
        p = pendencia()
        conferir("tipo", p[0] if p else None, "habito_meta")
        conferir("habito da pendencia", p[2] if p else None, hid)

        status, _ = update(mensagem("20 semana", 13))
        conferir("POST meta por texto", status, 200)
        h = habito_por_alias("teste_alongamento")
        conferir("20 por semana", h[4:7] if h else None, (20.0, "week", "sum"))
        conferir("pendencia consumida", pendencia(), None)

        print("\n-- 6) botoes off e on")
        status, _ = update(callback(f"hmoff{RUN}", f"hm:{hid}:off", 14))
        conferir("POST hm:off", status, 200)
        conferir("desativado", habito_por_alias("teste_alongamento")[3], 0)

        status, _ = update(callback(f"hmon{RUN}", f"hm:{hid}:on", 15))
        conferir("POST hm:on", status, 200)
        conferir("ativado", habito_por_alias("teste_alongamento")[3], 1)

        print("\n-- 7) alias repetido e recusado")
        status = criar_pelo_assistente("Outro Teste", "km", "pular", "agua", 16)
        conferir("POST ate o alias", status, 200)
        p = pendencia()
        conferir("continua no passo alias", p[1] if p else None, "alias")
        conferir("nada criado", conta("select count(*) from habit"), total_habitos + 1)

        status, _ = update(mensagem("outro_teste_2", 31))
        conferir("alias novo aceito", status, 200)
        conferir("segundo habito criado", habito_por_alias("outro_teste_2") is not None, True)
        conferir("segundo sem lembrete", lembretes_do_habito(habito_por_alias("outro_teste_2")[0]), 0)

        print("\n-- 8) entradas invalidas mantem o passo")
        limpar_pendencia()
        status, _ = update(mensagem("/habito novo", 32))
        status, _ = update(mensagem("x", 33))
        conferir("nome curto recusado", status, 200)
        p = pendencia()
        conferir("continua no nome", p[1] if p else None, "nome")

        status, _ = update(mensagem("Teste Meta Ruim", 34))
        status, _ = update(mensagem("min", 35))
        status, _ = update(mensagem("1", 36))
        status, _ = update(mensagem("banana", 37))
        conferir("meta invalida recusada", status, 200)
        p = pendencia()
        conferir("continua na meta", p[1] if p else None, "meta")

        status, _ = update(mensagem("cancelar", 38))
        conferir("cancelar", status, 200)
        conferir("pendencia limpa", pendencia(), None)
        conferir("nada criado", conta("select count(*) from habit"), total_habitos + 2)

        print("\n-- 9) cancelar por botao")
        status, _ = update(mensagem("/habito novo", 39))
        status, _ = update(callback(f"hmcancel{RUN}", "hm:cancelar", 40))
        conferir("POST hm:cancelar", status, 200)
        conferir("pendencia limpa", pendencia(), None)
        conferir("nada criado", conta("select count(*) from habit"), total_habitos + 2)

        print("\n-- 10) meta em habito existente")
        status, _ = update(mensagem("/habito meta pedal 40", 41))
        conferir("POST meta pedal", status, 200)
        linha = sql(
            "select target_value, target_period, target_mode from habit where id = 'bike_min'"
        )[0]
        conferir("pedal 40 dia soma", linha, (40.0, "day", "sum"))

        status, _ = update(mensagem("/habito meta pedal limpar", 42))
        conferir("POST limpar pedal", status, 200)
        linha = sql(
            "select target_value, target_period, target_mode from habit where id = 'bike_min'"
        )[0]
        conferir("pedal sem meta", linha, (None, None, None))

        print("\n-- 11) habito inexistente")
        status, _ = update(mensagem("/habito off naoexiste", 43))
        conferir("POST off inexistente", status, 200)
        status, _ = update(mensagem("/habito meta naoexiste 10", 44))
        conferir("POST meta inexistente", status, 200)

    finally:
        print("\n-- restaurando habitos")
        restaurar_habit(campos, snapshot)
        limpar_pendencia()
        conferir("total restaurado", conta("select count(*) from habit"), total_habitos)
        conferir("alias de teste sumiu", habito_por_alias("teste_alongamento"), None)

    if falhas:
        print("\nFALHAS:")
        for f in falhas:
            print("  -", f)
        return 1
    print("\ntudo certo.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
