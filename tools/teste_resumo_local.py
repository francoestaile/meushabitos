#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste do resumo de domingo, contra `wrangler dev`.

Cobre: /semana manual, mudanca de horario, validacao, montagem do texto,
dry-run no domingo, recusa em outro dia, dedupe por semana e falha do Telegram
sem marcar como enviado.

Uso:
    python tools/teste_resumo_local.py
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
DOMINGO = "2026-12-06"
SEGUNDA = "2026-12-07"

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
    arq = Path(tempfile.gettempdir()) / f"habitos_resumo_{RUN}.sql"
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
            texto = r.read().decode()
            try:
                return r.status, json.loads(texto)
            except json.JSONDecodeError:
                return r.status, {}
    except urllib.error.HTTPError as e:
        texto = e.read().decode()
        try:
            return e.code, json.loads(texto)
        except json.JSONDecodeError:
            return e.code, {}


def get(caminho, token):
    req = urllib.request.Request(
        BASE + caminho,
        headers={"authorization": f"Bearer {token}"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status, json.loads(r.read().decode())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read().decode() or "{}")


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


def semana_iso(data):
    from datetime import date

    ano, semana, _ = date.fromisoformat(data).isocalendar()
    return f"{ano}-W{semana:02d}"


def main():
    print(f"\nbase: {BASE}   run: {RUN}")
    token = ler_token()

    print("\n-- esperando o servidor")
    for _ in range(40):
        try:
            urllib.request.urlopen(BASE + "/health", timeout=3).read()
            break
        except Exception:
            time.sleep(2)
    else:
        sys.exit("servidor nao respondeu")

    original = sql("select report_slot from settings where id = 1")[0][0]
    print(f"report_slot inicial: {original}")

    try:
        print("\n-- 1) /semana monta o texto sem gravar")
        status, _ = update(mensagem("/semana", 1))
        conferir("POST /semana", status, 200)
        conferir("nenhuma linha nova", sql("select count(*) from relatorio_semanal")[0][0], 0)

        print("\n-- 2) /semana HH:MM muda o horario")
        status, _ = update(mensagem("/semana 21:30", 2))
        conferir("POST /semana 21:30", status, 200)
        conferir("slot salvo", sql("select report_slot from settings where id = 1")[0][0], "21:30")

        status, _ = update(mensagem("/semana 21:35", 3))
        conferir("POST minuto invalido", status, 200)
        conferir("slot nao muda", sql("select report_slot from settings where id = 1")[0][0], "21:30")

        status, _ = update(mensagem("/semana 25:00", 4))
        conferir("POST hora invalida", status, 200)
        conferir("slot nao muda", sql("select report_slot from settings where id = 1")[0][0], "21:30")

        print("\n-- 3) /api/semana exige auth")
        status, corpo = get("/api/semana", "errado")
        conferir("token errado", status, 401)

        status, corpo = get("/api/semana", token)
        conferir("GET /api/semana", status, 200)
        conferir("tem semana", bool(corpo.get("semana")), True)
        conferir("tem texto", "Semana" in corpo.get("texto", ""), True)
        conferir("tem agua", "Água" in corpo.get("texto", ""), True)
        conferir("nao enviado ainda", corpo.get("enviado"), False)

        print("\n-- 4) dry-run no domingo monta o texto")
        status, corpo = postar(
            "/api/summary",
            {"date": DOMINGO, "dry_run": True},
            {"authorization": f"Bearer {token}"},
        )
        conferir("POST /api/summary", status, 200)
        conferir("motivo", corpo.get("motivo"), "dry_run")
        conferir("semana", corpo.get("semana"), semana_iso(DOMINGO))
        conferir("texto com cabecalho", corpo.get("texto", "").startswith("📊 Semana"), True)
        conferir("nada gravado", sql("select count(*) from relatorio_semanal")[0][0], 0)

        print("\n-- 5) outro dia nao envia")
        status, corpo = postar(
            "/api/summary",
            {"date": SEGUNDA, "dry_run": True},
            {"authorization": f"Bearer {token}"},
        )
        conferir("POST segunda", status, 200)
        conferir("motivo", corpo.get("motivo"), "nao_e_domingo")

        print("\n-- 6) telegram fora do ar nao marca como enviado")
        status, corpo = postar(
            "/api/summary",
            {"date": DOMINGO, "dry_run": False},
            {"authorization": f"Bearer {token}"},
        )
        conferir("POST envio real", status, 200)
        conferir("motivo", corpo.get("motivo"), "telegram_falhou")
        conferir("nada gravado", sql("select count(*) from relatorio_semanal")[0][0], 0)

        print("\n-- 7) dedupe por semana")
        semana = semana_iso(DOMINGO)
        d1_sql(
            "insert or replace into relatorio_semanal (semana, local_date, sent_at, resumo)"
            f" values ('{semana}', '{DOMINGO}', 1, 'teste');"
        )
        status, corpo = postar(
            "/api/summary",
            {"date": DOMINGO, "dry_run": True},
            {"authorization": f"Bearer {token}"},
        )
        conferir("POST com semana ja enviada", status, 200)
        conferir("motivo", corpo.get("motivo"), "ja_enviado")

        status, corpo = get("/api/semana", token)
        conferir("api marca enviado", corpo.get("enviado"), True)

    finally:
        print("\n-- limpando")
        d1_sql(
            f"delete from relatorio_semanal where semana = '{semana_iso(DOMINGO)}';"
            f" update settings set report_slot = '{original}' where id = 1;"
        )
        conferir("linhas de teste removidas", sql("select count(*) from relatorio_semanal")[0][0], 0)
        conferir("slot restaurado", sql("select report_slot from settings where id = 1")[0][0], original)

    if falhas:
        print("\nFALHAS:")
        for f in falhas:
            print("  -", f)
        return 1
    print("\ntudo certo.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
