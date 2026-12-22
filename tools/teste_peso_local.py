#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste do acompanhamento de peso contra `wrangler dev` em http://127.0.0.1:8787.

Cobre: criar/ativar o hábito de peso; registrar com ponto e vírgula (a UI
converte a vírgula, a API recebe número); rejeitar fora de 20..400 e não
numérico; duas pesagens no mesmo dia (a última vale, a primeira fica no
histórico); série efetiva; peso-alvo; idempotência; CSV com decimais; pausar e
reativar sem perder histórico; e nenhuma agregação somando peso (hoje, stats,
texto da semana), enquanto hábitos de acúmulo continuam somando.

Uso:
    python tools/teste_peso_local.py

Pré-requisitos:
    .dev.vars com APP_TOKEN
    wrangler dev rodando em http://127.0.0.1:8787
    migração 0009 aplicada no D1 local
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
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE = os.environ.get("BASE", "http://127.0.0.1:8787")
RUN = int(time.time()) % 1000000

RAIZ = Path(__file__).resolve().parents[1]
D1_DIR = RAIZ / ".wrangler" / "state" / "v3" / "d1" / "miniflare-D1DatabaseObject"
falhas = []


def conferir(rotulo, obtido, esperado):
    ok = obtido == esperado
    if not ok:
        falhas.append(f"{rotulo}: esperado {esperado!r}, obtido {obtido!r}")
    print(f"  {'OK ' if ok else 'ERRO'}  {rotulo:<48} {obtido}")


def ler_token():
    for linha in (RAIZ / ".dev.vars").read_text(encoding="utf-8").splitlines():
        if linha.startswith("APP_TOKEN="):
            return linha.split("=", 1)[1].strip()
    sys.exit("APP_TOKEN nao encontrado em .dev.vars")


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


def d1_sql(texto):
    arq = Path(tempfile.gettempdir()) / f"habitos_peso_{RUN}.sql"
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


def req(metodo, caminho, corpo=None, token=None, accept_json=True):
    dados = None
    cab = {}
    if corpo is not None:
        dados = json.dumps(corpo).encode()
        cab["content-type"] = "application/json"
    if token:
        cab["authorization"] = f"Bearer {token}"
    r = urllib.request.Request(BASE + caminho, data=dados, headers=cab, method=metodo)
    try:
        with urllib.request.urlopen(r, timeout=25) as resp:
            bruto = resp.read()
            tipo = resp.headers.get("content-type", "")
            status = resp.status
    except urllib.error.HTTPError as e:
        bruto = e.read()
        tipo = e.headers.get("content-type", "")
        status = e.code

    if accept_json:
        try:
            return status, json.loads(bruto.decode())
        except Exception:
            return status, bruto.decode(errors="replace")
    return status, tipo, bruto


def esperar():
    for _ in range(40):
        try:
            urllib.request.urlopen(BASE + "/health", timeout=3).read()
            return
        except Exception:
            time.sleep(2)
    sys.exit("servidor nao respondeu")


def main():
    print(f"\nbase: {BASE}   run: {RUN}")
    token = ler_token()
    esperar()

    agora = int(datetime.now(timezone.utc).timestamp())
    dia = 86400
    hab_id = None
    ids_evento = []

    def registrar(valor, quando, chave=None):
        corpo = {"habit_id": hab_id, "value": valor, "occurred_at": quando}
        corpo["idempotency_key"] = chave or f"peso-teste-{RUN}-{len(ids_evento) + 1}"
        status, resp = req("POST", "/api/events", corpo, token=token)
        if isinstance(resp, dict) and resp.get("id"):
            ids_evento.append(resp["id"])
        return status, resp

    try:
        print("\n-- 1) configuração")
        status, cfg = req(
            "PUT",
            "/api/peso/config",
            {"ativo": True, "dia_semana": 1, "horario": "07:30", "lembrete": True, "alvo": 82},
            token=token,
        )
        conferir("PUT config", status, 200)
        hab_id = cfg.get("habito_id")
        conferir("habito criado", bool(hab_id), True)
        conferir("ativo", cfg.get("ativo"), True)
        conferir("dia sugerido", cfg.get("dia_sugerido"), 1)
        conferir("horario", cfg.get("horario"), "07:30")
        conferir("lembrete", cfg.get("lembrete"), True)
        conferir("peso-alvo", cfg.get("alvo"), 82.0)
        conferir("tipo medida no banco", sql(
            "select kind from habit where id = ?", (hab_id,))[0][0], "medida")
        conferir("lembrete semanal", sql(
            "select weekdays from reminder where habit_id = ? and active = 1",
            (hab_id,))[0][0], "1")

        print("\n-- 2) registros e série efetiva")
        status, _ = registrar(82.4, agora - 20 * dia)
        conferir("registra 82.4", status, 201)
        status, _ = registrar(82.1, agora - 13 * dia)
        conferir("registra 82.1", status, 201)
        status, _ = registrar(81.9, agora - 6 * dia)
        conferir("registra 81.9", status, 201)
        status, _ = registrar(81.5, agora - 6 * dia + 3600)
        conferir("segunda pesagem no mesmo dia", status, 201)
        status, _ = registrar(81.2, agora - 60)
        conferir("registra 81.2", status, 201)

        status, serie = req("GET", "/api/peso", token=token)
        conferir("GET /api/peso", status, 200)
        leituras = serie.get("leituras", [])
        conferir("uma leitura efetiva por dia", len(leituras), 4)
        dia_repetido = next(
            (l for l in leituras if l["data"] == leituras[2]["data"]), None
        )
        conferir("a última do dia vale", dia_repetido and dia_repetido["valor"], 81.5)
        conferir("eventos do dia seguem no histórico", sql(
            "select count(*) from event where habit_id = ? and local_date = ?",
            (hab_id, leituras[2]["data"]))[0][0], 2)
        conferir("série em ordem", [l["data"] for l in leituras],
                 sorted(l["data"] for l in leituras))

        print("\n-- 3) validação")
        status, _ = registrar(10, agora - 30)
        conferir("abaixo de 20 recusado", status, 400)
        status, _ = registrar(500, agora - 30)
        conferir("acima de 400 recusado", status, 400)
        status, _ = req(
            "POST", "/api/events",
            {"habit_id": hab_id, "value": "abc", "idempotency_key": f"peso-ruim-{RUN}"},
            token=token,
        )
        conferir("não numérico recusado", status, 400)

        print("\n-- 4) idempotência")
        chave = f"peso-idem-{RUN}"
        status, primeiro = registrar(82.0, agora - 2 * dia, chave)
        conferir("primeiro envio", status, 201)
        status, segundo = registrar(82.0, agora - 2 * dia, chave)
        conferir("reenvio não duplica", status, 200)
        conferir("marcado duplicado", segundo.get("duplicado"), True)
        conferir("uma linha no banco", sql(
            "select count(*) from event where idempotency_key = ?", (chave,))[0][0], 1)

        print("\n-- 5) CSV")
        status, tipo, bruto = req(
            "GET", f"/api/export.csv?days=3650&habit={hab_id}", token=token, accept_json=False
        )
        conferir("GET CSV do hábito", status, 200)
        conferir("content-type csv", "text/csv" in tipo, True)
        texto = bruto.decode("utf-8-sig")
        conferir("decimal preservado", "81.5" in texto, True)
        conferir("só o hábito", all(
            "Peso" in l for l in texto.splitlines()[1:] if l.strip()), True)

        print("\n-- 6) pausar e reativar")
        status, pausado = req(
            "PUT", "/api/peso/config", {"ativo": False}, token=token)
        conferir("PUT pausar", status, 200)
        conferir("ativo false", pausado.get("ativo"), False)
        conferir("histórico preservado", len(pausado.get("leituras", [])), 5)
        status, reativado = req(
            "PUT", "/api/peso/config", {"ativo": True}, token=token)
        conferir("reativado", reativado.get("ativo"), True)
        conferir("histórico após reativar", len(reativado.get("leituras", [])), 5)

        print("\n-- 7) nenhuma agregação soma peso")
        ultimo = reativado["leituras"][-1]["valor"]
        status, hoje = req("GET", "/api/hoje", token=token)
        linha = next(
            (l for l in hoje.get("habitos", []) if l["item"]["id"] == hab_id), None)
        conferir("linha no Hoje", bool(linha), True)
        conferir("hoje = última leitura", linha["valores"][0]["hoje"], ultimo)

        status, stats = req("GET", "/api/stats?days=365", token=token)
        h_stats = next(
            (h for h in stats.get("habitos", []) if h["id"] == hab_id), None)
        conferir("stats total = última leitura", h_stats and h_stats.get("total"), ultimo)
        conferir("stats marca medida", h_stats and h_stats.get("medida"), True)

        status, semana = req("GET", "/api/semana", token=token)
        texto_semana = semana.get("texto", "")
        conferir("texto mostra última", "81,2 kg" in texto_semana, True)
        conferir("texto não soma", "491" in texto_semana, False)

        print("\n-- 8) hábito de acúmulo continua somando")
        antes = next(
            (h for h in stats.get("habitos", []) if h["id"] == "water"), {}).get("total", 0)
        for i in range(2):
            req(
                "POST", "/api/events",
                {"habit_id": "water", "value": 250,
                 "idempotency_key": f"agua-peso-{RUN}-{i}"},
                token=token,
            )
        status, stats2 = req("GET", "/api/stats?days=365", token=token)
        depois = next(
            (h for h in stats2.get("habitos", []) if h["id"] == "water"), {}).get("total", 0)
        conferir("água somou 500", round(depois - antes, 3), 500)

    finally:
        print("\n-- limpando")
        if hab_id:
            d1_sql(
                f"delete from event where habit_id = '{hab_id}';"
                f"delete from reminder where habit_id = '{hab_id}';"
                f"delete from habit where id = '{hab_id}';"
            )
        d1_sql(
            f"delete from event where idempotency_key like 'agua-peso-{RUN}-%';"
        )
        conferir("hábito de peso removido", sql(
            "select count(*) from habit where id = ?", (hab_id or "",))[0][0], 0)

    if falhas:
        print("\nFALHAS:")
        for f in falhas:
            print("  -", f)
        return 1
    print("\ntudo certo.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
