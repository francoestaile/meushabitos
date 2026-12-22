#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste de /api/treinos e do historico independente das perguntas sim/nao.

Contra `wrangler dev` em http://127.0.0.1:8787.

Cobre:
  * POST /api/treinos recalcula distancia/ritmo e grava os pontos;
  * GET /api/treinos lista e GET /api/treinos/:id devolve o trajeto;
  * payload invalido e recusado;
  * PATCH de pergunta com texto novo cria ID novo, desativa a antiga e
    mantem o evento antigo ligado ao ID original (aparece como inativa).

Uso:
    python tools/teste_treino_local.py

Pre-requisitos:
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
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE = os.environ.get("BASE", "http://127.0.0.1:8787")
RUN = int(time.time()) % 1000000
CHAVE = f"teste-treino-{RUN}"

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
    arq = Path(tempfile.gettempdir()) / f"habitos_treino_{RUN}.sql"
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


def main():
    print(f"\nbase: {BASE}   run: {RUN}")
    token = ler_token()
    esperar()

    treino_id = None
    treino2_id = None
    pergunta_id = None
    pergunta_nova = None

    try:
        print("\n-- 1) treino valido")
        # ~111 m de latitude em 10 minutos: ritmo de ~90 min/km (bem lento),
        # mas o importante e a conta fechar.
        inicio = int(datetime.now(timezone.utc).timestamp()) - 600
        coords = [
            [-23.5500, -46.6330, inicio],
            [-23.5510, -46.6330, inicio + 600, 1],
        ]
        status, corpo = req(
            "POST",
            "/api/treinos",
            {"started_at": inicio, "ended_at": inicio + 600, "coords": coords},
            token=token,
        )
        conferir("POST /api/treinos", status, 201)
        treino = corpo.get("treino") or {}
        treino_id = treino.get("id")
        conferir("id do treino", bool(treino_id), True)
        conferir("duracao", treino.get("duration_sec"), 600)
        dist = treino.get("distance_m") or 0
        conferir("distancia entre 100 e 120 m", 100 <= dist <= 120, True)
        conferir("ritmo calculado", isinstance(treino.get("avg_pace_sec_per_km"), (int, float)), True)

        print("\n-- 1b) treino alimenta a Corrida")
        status, hoje = req("GET", "/api/hoje", token=token)
        conferir("GET /api/hoje", status, 200)
        sessao = f"ses_gps_{treino_id}"
        evs = [e for e in hoje.get("eventos", []) if e.get("session_id") == sessao]
        conferir("evento de corrida criado", len(evs), 1)
        km_ev = next((e for e in evs if e.get("unit") == "km"), None)
        conferir("km do GPS", km_ev and km_ev.get("value"), round(dist / 1000, 2))
        if km_ev:
            status, editado = req(
                "PATCH", f"/api/events/{km_ev['id']}", {"value": 1.5}, token=token
            )
            conferir("corrige km do GPS", status, 200)
            conferir("novo km", editado.get("value"), 1.5)

        print("\n-- 1c) habitos fixos")
        status, _ = req("PATCH", "/api/habitos/water", {"active": False}, token=token)
        conferir("agua nao desativa", status, 409)
        status, _ = req("PATCH", "/api/habitos/run_min", {"active": False}, token=token)
        conferir("corrida nao desativa", status, 409)
        status, _ = req("DELETE", "/api/habitos/run_min", token=token)
        conferir("corrida nao exclui", status, 409)

        print("\n-- 1d) dois registros no mesmo dia contam 1 dia")
        status, antes = req("GET", "/api/hoje", token=token)
        corrida_antes = next(
            (l for l in antes.get("habitos", []) if l["item"]["id"] == "run_min"), None
        )
        conferir("meta da corrida em dias", corrida_antes and corrida_antes["meta"]["modo"], "days")
        dias_antes = corrida_antes["meta_feita"]
        km_antes = sum(v["hoje"] for v in corrida_antes["valores"])

        inicio2 = inicio + 120
        coords2 = [[-23.55, -46.633, inicio2], [-23.549, -46.633, inicio2 + 300]]
        status, segundo = req(
            "POST",
            "/api/treinos",
            {"started_at": inicio2, "ended_at": inicio2 + 300, "coords": coords2},
            token=token,
        )
        conferir("segundo treino", status, 201)
        treino2_id = (segundo.get("treino") or {}).get("id")

        status, depois = req("GET", "/api/hoje", token=token)
        corrida_depois = next(
            (l for l in depois.get("habitos", []) if l["item"]["id"] == "run_min"), None
        )
        km_depois = sum(v["hoje"] for v in corrida_depois["valores"])
        conferir("meta de dias nao soma 2 no mesmo dia", corrida_depois["meta_feita"], dias_antes)
        conferir("km do dia somou", km_depois > km_antes, True)

        print("\n-- 2) listagem e detalhe")
        status, lista = req("GET", "/api/treinos?days=365", token=token)
        conferir("GET /api/treinos", status, 200)
        encontrado = next((t for t in lista.get("treinos", []) if t["id"] == treino_id), None)
        conferir("treino na lista", bool(encontrado), True)
        conferir("lista sem coords", "coords" not in (encontrado or {}), True)

        status, detalhe = req("GET", f"/api/treinos/{treino_id}", token=token)
        conferir("GET /api/treinos/:id", status, 200)
        conferir("coords no detalhe", len((detalhe.get("treino") or {}).get("coords", [])), 2)
        conferir(
            "primeiro ponto",
            (detalhe.get("treino") or {}).get("coords", [None])[0],
            coords[0],
        )
        conferir(
            "flag de intervalo persistida",
            (detalhe.get("treino") or {}).get("coords", [None, None])[1],
            coords[1],
        )

        print("\n-- 3) payload invalido")
        status, _ = req(
            "POST",
            "/api/treinos",
            {"coords": [[-23.55, -46.63, inicio]]},
            token=token,
        )
        conferir("1 ponto recusado", status, 400)
        status, _ = req(
            "POST",
            "/api/treinos",
            {"coords": [[-999, -46.63, inicio], [-23.55, -46.63, inicio + 10]]},
            token=token,
        )
        conferir("latitude invalida recusada", status, 400)

        print("\n-- 4) historico independente da pergunta")
        status, criada = req(
            "POST",
            "/api/habitos",
            {
                "label": f"Pergunta teste {RUN}",
                "unit": "vez",
                "log_mode": "check",
                "default_value": 1,
                "rep_presets": [],
                "meta": None,
                "emoji": "",
            },
            token=token,
        )
        conferir("cria pergunta", status, 201)
        pergunta_id = (criada.get("habito") or {}).get("id")
        conferir("id da pergunta", bool(pergunta_id), True)

        status, evento = req(
            "POST",
            "/api/events",
            {
                "habit_id": pergunta_id,
                "value": 1,
                "occurred_at": int(datetime.now(timezone.utc).timestamp()),
                "idempotency_key": f"{CHAVE}-evento",
            },
            token=token,
        )
        conferir("responde sim", status, 201)
        evento_id = evento.get("id")
        conferir("id do evento", bool(evento_id), True)

        status, trocada = req(
            "PATCH",
            f"/api/habitos/{pergunta_id}",
            {"label": f"Pergunta nova {RUN}", "active": True},
            token=token,
        )
        conferir("PATCH texto novo", status, 200)
        conferir("resposta marca substituicao", trocada.get("substituido"), True)
        pergunta_nova = (trocada.get("habito") or {}).get("id")
        conferir("ID novo", pergunta_nova != pergunta_id, True)

        status, habitos = req("GET", "/api/habitos", token=token)
        antiga = next((h for h in habitos.get("habitos", []) if h["id"] == pergunta_id), None)
        nova = next((h for h in habitos.get("habitos", []) if h["id"] == pergunta_nova), None)
        conferir("antiga desativada", antiga and antiga.get("active"), False)
        conferir("nova ativa", nova and nova.get("active"), True)
        conferir("texto da nova", nova and nova.get("label"), f"Pergunta nova {RUN}")

        status, stats = req("GET", "/api/stats?days=365", token=token)
        conferir("GET stats", status, 200)
        antiga_stats = next((h for h in stats.get("habitos", []) if h["id"] == pergunta_id), None)
        nova_stats = next((h for h in stats.get("habitos", []) if h["id"] == pergunta_nova), None)
        conferir("historico da antiga preservado", antiga_stats and antiga_stats.get("total"), 1)
        conferir("antiga aparece como inativa", antiga_stats and antiga_stats.get("inativo"), True)
        conferir("nova sem historico", nova_stats and nova_stats.get("total"), 0)

        print("\n-- 5) resposta nao grava linha")
        status, nao = req(
            "POST",
            "/api/events",
            {"habit_id": pergunta_nova, "value": 1, "resposta": "nao"},
            token=token,
        )
        conferir("responde nao", status, 201)
        status, hoje = req("GET", "/api/hoje", token=token)
        ev_nao = next(
            (e for e in hoje.get("eventos", []) if e.get("id") == nao.get("id")), None
        )
        conferir("resposta nao gravada", ev_nao and ev_nao.get("resposta"), "nao")
        status, _ = req(
            "POST",
            "/api/events",
            {"habit_id": "water", "value": 250, "resposta": "nao"},
            token=token,
        )
        conferir("nao em habito comum recusado", status, 400)

    finally:
        print("\n-- limpando")
        ids_treino = [i for i in (treino_id, treino2_id) if i]
        if ids_treino:
            limpeza = ""
            for i in ids_treino:
                limpeza += f"delete from event where session_id = 'ses_gps_{i}';"
                limpeza += f"delete from treino where id = '{i}';"
            d1_sql(limpeza)
        if pergunta_id or pergunta_nova:
            ids = [i for i in (pergunta_id, pergunta_nova) if i]
            lista_ids = ",".join(f"'{i}'" for i in ids)
            d1_sql(
                f"delete from event where habit_id in ({lista_ids});"
                f"delete from checkin where habit_id in ({lista_ids});"
                f"delete from reminder where habit_id in ({lista_ids});"
                f"delete from habit where id in ({lista_ids});"
            )
        conferir(
            "treino removido",
            sql("select count(*) from treino where id = ?", (treino_id or "",))[0][0],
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
