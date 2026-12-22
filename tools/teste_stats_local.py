#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste de /stats e /api/export.csv contra `wrangler dev`.

Cria eventos de teste, confere totais/sequencia/heatmap e limpa no fim.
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
CHAVE = f"teste-stats-{RUN}"

RAIZ = Path(__file__).resolve().parents[1]
D1_DIR = RAIZ / ".wrangler" / "state" / "v3" / "d1" / "miniflare-D1DatabaseObject"
falhas = []


def conferir(rotulo, obtido, esperado):
    ok = obtido == esperado
    if not ok:
        falhas.append(f"{rotulo}: esperado {esperado!r}, obtido {obtido!r}")
    print(f"  {'OK ' if ok else 'ERRO'}  {rotulo:<44} {obtido}")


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
    arq = Path(tempfile.gettempdir()) / f"habitos_stats_{RUN}.sql"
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
        with urllib.request.urlopen(r, timeout=20) as resp:
            bruto = resp.read()
            if accept_json:
                return resp.status, json.loads(bruto.decode())
            return resp.status, resp.headers.get("content-type", ""), bruto
    except urllib.error.HTTPError as e:
        bruto = e.read()
        try:
            corpo_json = json.loads(bruto.decode())
        except Exception:
            corpo_json = bruto.decode(errors="replace")
        return e.code, corpo_json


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
    tz_sp = timezone(timedelta(hours=-3))
    # Usa uma janela antiga fixa para nao colidir com dados reais do D1 local.
    fim = datetime(2026, 6, 10, tzinfo=tz_sp).date()
    dia2 = fim - timedelta(days=1)
    dia3 = fim - timedelta(days=2)
    fim_s = fim.isoformat()
    dia2_s = dia2.isoformat()
    dia3_s = dia3.isoformat()

    esperar()

    try:
        print("\n-- 1) eventos de teste")
        # fim: 2500 (na meta), dia2: 500 (abaixo), dia3: 2500 (na meta)
        for data, valor, sufixo in [
            (fim_s, 2500, "d1"),
            (dia2_s, 500, "d2"),
            (dia3_s, 2500, "d3"),
        ]:
            ocorrido = int(datetime.fromisoformat(data + "T12:00:00-03:00").timestamp())
            status, corpo = req(
                "POST",
                "/api/events",
                {
                    "habit_id": "water",
                    "value": valor,
                    "occurred_at": ocorrido,
                    "idempotency_key": f"{CHAVE}-{sufixo}",
                },
                token=token,
            )
            conferir(f"cria agua {sufixo}", status, 201)
            conferir(f"id agua {sufixo}", bool(corpo.get("id")), True)

        print("\n-- 2) /api/stats")
        status, stats = req("GET", f"/api/stats?days=7&date={fim_s}", token=token)
        conferir("GET /api/stats", status, 200)
        conferir("tem 7 dias", len(stats.get("dias", [])), 7)
        conferir("fim correto", stats.get("fim"), fim_s)
        conferir("inicio correto", stats.get("inicio"), (fim - timedelta(days=6)).isoformat())

        agua = next((h for h in stats.get("habitos", []) if h["id"] == "water"), None)
        conferir("agua presente", bool(agua), True)
        conferir("agua total 5500", agua and agua["total"], 5500)
        conferir("agua dias na meta 2", agua and agua["dias_na_meta"], 2)
        conferir("agua sequencia 1", agua and agua["sequencia"], 1)
        conferir("agua recorde 1", agua and agua["recorde"], 1)

        dia_fim = next((d for d in stats["dias"] if d["data"] == fim_s), None)
        conferir("valor no fim", dia_fim and dia_fim["valores"].get("water"), 2500)

        status, stats365 = req("GET", f"/api/stats?days=365&date={fim_s}", token=token)
        conferir("GET 365 dias", status, 200)
        conferir("tem 365 dias", len(stats365.get("dias", [])), 365)

        status, _ = req("GET", "/api/stats?days=0", token=token)
        conferir("days invalido rejeitado", status, 400)
        status, _ = req("GET", "/api/stats?date=errado", token=token)
        conferir("date invalida rejeitada", status, 400)

        print("\n-- 3) /api/export.csv")
        status, tipo, bruto = req("GET", f"/api/export.csv?days=7&date={fim_s}", token=token, accept_json=False)
        conferir("GET export.csv", status, 200)
        conferir("content-type csv", "text/csv" in tipo, True)
        texto = bruto.decode("utf-8-sig")
        linhas = [l for l in texto.splitlines() if l.strip()]
        conferir("tem cabecalho", linhas[0].startswith("data,hora,habito"), True)
        linhas_teste = [l for l in linhas[1:] if fim_s in l or dia2_s in l or dia3_s in l]
        conferir("tem eventos no periodo", len(linhas_teste) >= 3, True)

        status, tipo, bruto = req(
            "GET", f"/api/export.csv?days=7&date={fim_s}&habit=water", token=token, accept_json=False
        )
        conferir("export por habito", status, 200)
        linhas_h = [l for l in bruto.decode("utf-8-sig").splitlines() if l.strip()]
        conferir("so o habito selecionado", len(linhas_h) > 1 and all("gua" in l for l in linhas_h[1:]), True)

    finally:
        print("\n-- limpando")
        d1_sql(
            f"delete from event where idempotency_key like '{CHAVE}-%';"
        )
        conferir(
            "eventos removidos",
            sql("select count(*) from event where idempotency_key like ?", (f"{CHAVE}-%",))[0][0],
            0,
        )

    if falhas:
        print("\nFALHAS:")
        for f in falhas:
            print("  -", f)
        return 1
    print("\ntudo certo.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
