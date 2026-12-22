#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste do emoji nas perguntas Sim/Não, contra `wrangler dev` em :8787.

Cobre: criar pergunta com e sem emoji; editar só o emoji (mesmo ID, histórico
intacto); editar o texto (novo ID herdando o emoji escolhido, antigo desativado,
eventos preservados); e emoji grande demais recusado.

Uso:
    python tools/teste_emoji_check_local.py

Pré-requisitos:
    .dev.vars com APP_TOKEN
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
    arq = Path(tempfile.gettempdir()) / f"habitos_emoji_{RUN}.sql"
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


def req(metodo, caminho, corpo=None, token=None):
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
            return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        bruto = e.read()
        try:
            return e.code, json.loads(bruto.decode())
        except Exception:
            return e.code, bruto.decode(errors="replace")


def esperar():
    for _ in range(40):
        try:
            urllib.request.urlopen(BASE + "/health", timeout=3).read()
            return
        except Exception:
            time.sleep(2)
    sys.exit("servidor nao respondeu")


def criar(token, label, emoji):
    return req(
        "POST",
        "/api/habitos",
        {
            "label": label,
            "unit": "vez",
            "log_mode": "check",
            "default_value": 1,
            "rep_presets": [],
            "meta": None,
            "emoji": emoji,
        },
        token=token,
    )


def main():
    print(f"\nbase: {BASE}   run: {RUN}")
    token = ler_token()
    esperar()

    criados = []
    try:
        print("\n-- 1) criar com e sem emoji")
        status, a = criar(token, f"Emoji A {RUN}", "🧘")
        conferir("cria com emoji", status, 201)
        id_a = (a.get("habito") or {}).get("id")
        criados.append(id_a)
        status, b = criar(token, f"Emoji B {RUN}", "")
        conferir("cria sem emoji", status, 201)
        id_b = (b.get("habito") or {}).get("id")
        criados.append(id_b)

        status, lista = req("GET", "/api/habitos", token=token)
        ha = next((h for h in lista.get("habitos", []) if h["id"] == id_a), {})
        hb = next((h for h in lista.get("habitos", []) if h["id"] == id_b), {})
        conferir("emoji A gravado", ha.get("emoji") == "🧘", True)
        conferir("emoji B nulo", hb.get("emoji") is None, True)

        print("\n-- 2) editar só o emoji: mesmo hábito")
        status, ev = req(
            "POST", "/api/events", {"habit_id": id_a, "value": 1}, token=token
        )
        conferir("registra resposta", status, 201)
        status, r = req("PATCH", f"/api/habitos/{id_a}", {"emoji": "🏃"}, token=token)
        conferir("PATCH emoji", status, 200)
        conferir("mesmo ID", (r.get("habito") or {}).get("id"), id_a)
        conferir("emoji novo", (r.get("habito") or {}).get("emoji") == "🏃", True)
        conferir("evento preservado", sql(
            "select count(*) from event where habit_id = ?", (id_a,))[0][0], 1)

        print("\n-- 3) editar o texto: novo hábito herda o emoji")
        status, r = req(
            "PATCH",
            f"/api/habitos/{id_a}",
            {"label": f"Emoji A novo {RUN}", "emoji": "🧠"},
            token=token,
        )
        conferir("PATCH texto", status, 200)
        conferir("marcou substituição", r.get("substituido"), True)
        id_novo = (r.get("habito") or {}).get("id")
        criados.append(id_novo)
        conferir("ID novo", id_novo != id_a, True)
        conferir("emoji do mesmo envio", r.get("habito", {}).get("emoji") == "🧠", True)
        conferir("antigo desativado", sql(
            "select active from habit where id = ?", (id_a,))[0][0], 0)
        conferir("evento do antigo intacto", sql(
            "select count(*) from event where habit_id = ?", (id_a,))[0][0], 1)

        print("\n-- 4) emoji grande demais")
        status, _ = criar(token, f"Emoji grande {RUN}", "123456789")
        conferir("criar com 9 recusado", status, 400)
        status, _ = req("PATCH", f"/api/habitos/{id_b}", {"emoji": "123456789"}, token=token)
        conferir("editar com 9 recusado", status, 400)

    finally:
        print("\n-- limpando")
        ids = [i for i in criados if i]
        if ids:
            lista = ",".join(f"'{i}'" for i in ids)
            d1_sql(
                f"delete from event where habit_id in ({lista});"
                f"delete from reminder where habit_id in ({lista});"
                f"delete from habit where id in ({lista});"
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
