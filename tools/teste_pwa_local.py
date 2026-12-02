#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste da tela (PWA) e dos endpoints que ela usa, contra `wrangler dev`.

Cobre: login/cookie, /api/hoje, /api/habitos, /api/lembretes,
/api/stats, /api/export.csv, criar/apagar/restaurar evento e sessao, logout e
arquivos estaticos (manifest, sw, icones).

Os eventos criados sao apagados de verdade no fim, pela chave de teste.

Uso:
    python tools/teste_pwa_local.py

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
CHAVE = f"teste-pwa-{RUN}"
SESSAO = f"ses_teste{RUN}"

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
    arq = Path(tempfile.gettempdir()) / f"habitos_pwa_{RUN}.sql"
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


def requisitar(metodo, caminho, corpo=None, token=None, cookie=None):
    dados = None
    cabecalhos = {}
    if corpo is not None:
        dados = json.dumps(corpo).encode()
        cabecalhos["content-type"] = "application/json"
    if token:
        cabecalhos["authorization"] = f"Bearer {token}"
    if cookie:
        cabecalhos["cookie"] = cookie

    req = urllib.request.Request(
        BASE + caminho, data=dados, headers=cabecalhos, method=metodo
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            texto = r.read().decode()
            try:
                corpo_json = json.loads(texto)
            except json.JSONDecodeError:
                corpo_json = texto
            cabecalhos_resp = {k.lower(): v for k, v in r.headers.items()}
            return r.status, cabecalhos_resp, corpo_json
    except urllib.error.HTTPError as e:
        texto = e.read().decode()
        try:
            corpo_json = json.loads(texto)
        except json.JSONDecodeError:
            corpo_json = texto
        cabecalhos_resp = {k.lower(): v for k, v in e.headers.items()}
        return e.code, cabecalhos_resp, corpo_json


def estatico(caminho):
    try:
        with urllib.request.urlopen(BASE + caminho, timeout=20) as r:
            return r.status, r.headers.get("content-type", ""), r.read()
    except urllib.error.HTTPError as e:
        return e.code, "", e.read()


def main():
    print(f"\nbase: {BASE}   run: {RUN}")
    token = ler_token()
    hoje = datetime.now(timezone(timedelta(hours=-3))).date().isoformat()

    print("\n-- esperando o servidor")
    for _ in range(40):
        try:
            urllib.request.urlopen(BASE + "/health", timeout=3).read()
            break
        except Exception:
            time.sleep(2)
    else:
        sys.exit("servidor nao respondeu")

    try:
        print("\n-- 1) sem login")
        status, _, _ = requisitar("GET", "/api/me")
        conferir("GET /api/me sem cookie", status, 401)
        status, _, _ = requisitar("GET", "/api/hoje")
        conferir("GET /api/hoje sem cookie", status, 401)
        status, _, _ = requisitar("GET", "/api/hoje", token="errado")
        conferir("GET /api/hoje com Bearer errado", status, 401)

        print("\n-- 2) login")
        status, _, _ = requisitar("POST", "/api/login", {"token": "errado"})
        conferir("login com token errado", status, 401)

        status, cab, corpo = requisitar("POST", "/api/login", {"token": token})
        conferir("login com token certo", status, 200)
        set_cookie = cab.get("set-cookie", "")
        conferir("cookie de sessao", set_cookie.startswith("habitos_sessao="), True)
        conferir("cookie HttpOnly", "HttpOnly" in set_cookie, True)
        conferir("cookie SameSite=Lax", "SameSite=Lax" in set_cookie, True)
        cookie = set_cookie.split(";", 1)[0]

        status, _, corpo = requisitar("GET", "/api/me", cookie=cookie)
        conferir("GET /api/me com cookie", status, 200)
        conferir("autenticado", corpo.get("autenticado"), True)

        status, _, _ = requisitar("GET", "/api/me", token=token)
        conferir("GET /api/me com Bearer", status, 200)

        print("\n-- 3) config e leitura")
        status, _, cfg = requisitar("GET", "/api/config", cookie=cookie)
        conferir("GET /api/config", status, 200)
        conferir("timezone", cfg.get("timezone"), "America/Sao_Paulo")
        conferir("water_target", cfg.get("water_target"), 2500)
        conferir("tem report_slot", bool(cfg.get("report_slot")), True)

        status, _, hoje_json = requisitar("GET", "/api/hoje", cookie=cookie)
        conferir("GET /api/hoje", status, 200)
        conferir("data de hoje", hoje_json.get("data"), hoje)
        conferir("marcado como hoje", hoje_json.get("hoje"), True)
        ids = [h["item"]["id"] for h in hoje_json.get("habitos", [])]
        conferir("tem agua", "water" in ids, True)
        conferir("tem corrida", "run_min" in ids, True)
        conferir("eventos e lista", isinstance(hoje_json.get("eventos"), list), True)

        agua = next((h for h in hoje_json["habitos"] if h["item"]["id"] == "water"), None)
        conferir("agua tem meta 2500/dia", agua and agua["meta"]["valor"], 2500)
        conferir("agua tem default 250", agua and agua["item"]["default_value"], 250)

        status, _, lembretes = requisitar("GET", "/api/lembretes", cookie=cookie)
        conferir("GET /api/lembretes", status, 200)
        por_habito = {}
        for l in lembretes.get("lembretes", []):
            por_habito[l["habit_id"]] = por_habito.get(l["habit_id"], 0) + 1
        conferir("12 lembretes de agua", por_habito.get("water"), 12)
        conferir("1 lembrete de pedal", por_habito.get("bike_min"), 1)

        print("\n-- 4) evento: criar, duplicar, apagar, restaurar")
        chave = f"{CHAVE}-agua"
        status, _, criado = requisitar(
            "POST",
            "/api/events",
            {"habit_id": "water", "value": 250, "idempotency_key": chave, "note": "teste nota"},
            token=token,
        )
        conferir("POST evento", status, 201)
        evento_id = criado.get("id")
        conferir("evento tem id", bool(evento_id), True)

        status, _, dup = requisitar(
            "POST",
            "/api/events",
            {"habit_id": "water", "value": 250, "idempotency_key": chave},
            token=token,
        )
        conferir("mesmo idempotency_key", status, 200)
        conferir("marcado duplicado", dup.get("duplicado"), True)
        conferir(
            "so 1 evento no banco",
            sql("select count(*) from event where idempotency_key = ?", (chave,))[0][0],
            1,
        )

        status, _, hoje_json = requisitar("GET", "/api/hoje", cookie=cookie)
        conferir("evento aparece na tela", evento_id in [e["id"] for e in hoje_json["eventos"]], True)
        ev_nota = next((e for e in hoje_json["eventos"] if e["id"] == evento_id), {})
        conferir("nota volta no /api/hoje", ev_nota.get("note"), "teste nota")

        status, _, _ = requisitar(
            "PATCH", f"/api/events/{evento_id}", {"deleted": True}, token=token
        )
        conferir("PATCH apagar evento", status, 200)
        conferir(
            "soft delete marcado",
            sql("select deleted_at is not null from event where id = ?", (evento_id,))[0][0],
            1,
        )
        status, _, _ = requisitar(
            "PATCH", f"/api/events/{evento_id}", {"deleted": True}, token=token
        )
        conferir("apagar de novo", status, 404)
        status, _, _ = requisitar(
            "PATCH", f"/api/events/{evento_id}", {"deleted": False}, token=token
        )
        conferir("restaurar evento", status, 200)
        status, _, _ = requisitar(
            "PATCH", f"/api/events/{evento_id}", {"deleted": False}, token=token
        )
        conferir("restaurar de novo", status, 404)

        print("\n-- 5) sessao de par")
        for habit_id, valor in (("run_min", 50), ("run_km", 5)):
            status, _, _ = requisitar(
                "POST",
                "/api/events",
                {
                    "habit_id": habit_id,
                    "value": valor,
                    "session_id": SESSAO,
                    "idempotency_key": f"{CHAVE}-{habit_id}",
                },
                token=token,
            )
            conferir(f"POST {habit_id}", status, 201)
        conferir(
            "2 eventos na sessao",
            sql("select count(*) from event where session_id = ?", (SESSAO,))[0][0],
            2,
        )

        status, _, apagados = requisitar(
            "PATCH", f"/api/sessoes/{SESSAO}", {"deleted": True}, token=token
        )
        conferir("apagar sessao", status, 200)
        conferir("2 eventos apagados", apagados.get("eventos"), 2)
        status, _, restaurados = requisitar(
            "PATCH", f"/api/sessoes/{SESSAO}", {"deleted": False}, token=token
        )
        conferir("restaurar sessao", status, 200)
        conferir("2 eventos restaurados", restaurados.get("eventos"), 2)

        print("\n-- 6) habitos via API")
        alias = f"t{RUN}"
        status, _, criado_h = requisitar(
            "POST",
            "/api/habitos",
            {"label": "Teste PWA", "unit": "vezes", "target_value": 3, "target_period": "day", "target_mode": "sum"},
            token=token,
        )
        conferir("POST /api/habitos", status, 201)
        hid = criado_h.get("habito", {}).get("id")
        conferir("habito tem id", bool(hid), True)
        conferir("habito label", criado_h.get("habito", {}).get("label"), "Teste PWA")

        status, _, lista_h = requisitar("GET", "/api/habitos", cookie=cookie)
        conferir("GET /api/habitos", status, 200)
        conferir("habito na lista", any(h["id"] == hid for h in lista_h.get("habitos", [])), True)

        status, _, des = requisitar(
            "PATCH", f"/api/habitos/{hid}", {"active": False}, token=token
        )
        conferir("desativa habito", status, 200)
        conferir("habito desativado", des.get("habito", {}).get("active"), False)

        status, _, reat = requisitar(
            "PATCH", f"/api/habitos/{hid}", {"active": True}, token=token
        )
        conferir("reativa habito", status, 200)
        conferir("habito ativo", reat.get("habito", {}).get("active"), True)

        status, _, meta = requisitar(
            "PATCH", f"/api/habitos/{hid}", {"meta": {"valor": 5, "periodo": "day", "modo": "sum"}}, token=token
        )
        conferir("muda meta", status, 200)
        conferir("nova meta", meta.get("habito", {}).get("meta", {}).get("valor"), 5)

        status, _, editado = requisitar(
            "PATCH",
            f"/api/habitos/{hid}",
            {"label": "Teste PWA 2", "unit": "rep", "default_value": 10, "emoji": "🏋️", "meta": {"valor": 3, "periodo": "week", "modo": "days"}},
            token=token,
        )
        conferir("edita habito", status, 200)
        conferir("editou label", editado.get("habito", {}).get("label"), "Teste PWA 2")
        conferir("editou default", editado.get("habito", {}).get("default_value"), 10)
        conferir("meta weekly days", editado.get("habito", {}).get("meta", {}).get("modo"), "days")

        # excluir sem historico: deve funcionar
        status, _, _ = requisitar(
            "POST", "/api/habitos", {"label": "Apagar Sem Historico", "unit": "vezes"}, token=token
        )
        conferir("cria habito apagavel", status, 201)
        hid_del = _.get("habito", {}).get("id")
        status, _, _ = requisitar("DELETE", f"/api/habitos/{hid_del}", token=token)
        conferir("exclui sem historico", status, 200)

        # excluir com historico: deve recusar
        status, _, evh = requisitar(
            "POST", "/api/events",
            {"habit_id": hid, "value": 1, "idempotency_key": f"{CHAVE}-hist"},
            token=token,
        )
        conferir("cria evento para historico", status, 201)
        status, _, recusa = requisitar("DELETE", f"/api/habitos/{hid}", token=token)
        conferir("recusa excluir com historico", status, 409)
        conferir("mensagem de recusa", "registros anteriores" in str(recusa.get("erro", "")), True)

        print("\n-- 7) lembretes via API")
        status, _, lemb_h = requisitar(
            "PUT", f"/api/lembretes/{hid}", {"faixa": "08:00-10:00/60"}, token=token
        )
        conferir("PUT faixa", status, 200)
        status, _, lembs = requisitar("GET", "/api/lembretes", cookie=cookie)
        slots_h = sorted([l["slot"] for l in lembs.get("lembretes", []) if l["habit_id"] == hid and l["active"]])
        conferir("slots criados", slots_h, ["08:00", "09:00", "10:00"])

        status, _, _ = requisitar(
            "PUT", f"/api/lembretes/{hid}", {"ativo": False}, token=token
        )
        conferir("desliga lembretes", status, 200)
        status, _, lembs = requisitar("GET", "/api/lembretes", cookie=cookie)
        ativos_h = [l for l in lembs.get("lembretes", []) if l["habit_id"] == hid and l["active"]]
        conferir("lembretes desligados", len(ativos_h), 0)

        status, _, _ = requisitar(
            "PUT", f"/api/lembretes/{hid}", {"slot": "07:30"}, token=token
        )
        conferir("liga por slot unico", status, 200)
        status, _, lembs = requisitar("GET", "/api/lembretes", cookie=cookie)
        ativos_h = sorted([l["slot"] for l in lembs.get("lembretes", []) if l["habit_id"] == hid and l["active"]])
        conferir("slot unico ativo", ativos_h, ["07:30"])

        print("\n-- 8) stats e export")
        status, _, stats = requisitar("GET", "/api/stats?days=7", cookie=cookie)
        conferir("GET /api/stats", status, 200)
        conferir("stats tem 7 dias", len(stats.get("dias", [])), 7)
        conferir("stats tem habitos", len(stats.get("habitos", [])) >= 1, True)

        status, tipo_csv, corpo_csv = estatico("/api/export.csv?days=7")
        # estatico nao manda auth; export exige auth
        conferir("export sem auth", status, 401)
        status, cab_csv, corpo_csv = requisitar("GET", "/api/export.csv?days=7", token=token)
        # requisitar espera json; export.csv retorna csv - vai cair como texto
        conferir("export com auth", status, 200)

        print("\n-- 9) logout")
        status, cab, _ = requisitar("POST", "/api/logout", {}, cookie=cookie)
        conferir("POST /api/logout", status, 200)
        conferir("cookie expirado", "Max-Age=0" in cab.get("set-cookie", ""), True)

        print("\n-- 10) arquivos estaticos")
        status, tipo, corpo = estatico("/")
        conferir("GET /", status, 200)
        conferir("html", "text/html" in tipo, True)
        conferir("tem formulario de login", b'id="form-login"' in corpo, True)
        conferir("carrega app.js", b"/app.js" in corpo, True)

        status, tipo, corpo = estatico("/app.js")
        conferir("GET /app.js", status, 200)
        conferir("js", "javascript" in tipo, True)

        status, tipo, corpo = estatico("/styles/app.css")
        conferir("GET /styles/app.css", status, 200)
        conferir("css", "text/css" in tipo, True)

        status, _, corpo = estatico("/manifest.webmanifest")
        conferir("GET manifest", status, 200)
        manifest = json.loads(corpo.decode())
        tamanhos = [i["sizes"] for i in manifest.get("icons", [])]
        conferir("icone 192 no manifest", "192x192" in tamanhos, True)
        conferir("icone 512 no manifest", "512x512" in tamanhos, True)
        conferir("display standalone", manifest.get("display"), "standalone")

        for caminho in ("/sw.js", "/assets/icone_192.png", "/assets/icone_512.png"):
            status, _, _ = estatico(caminho)
            conferir(f"GET {caminho}", status, 200)

    finally:
        print("\n-- limpando eventos de teste")
        d1_sql(
            "delete from event where idempotency_key like "
            f"'{CHAVE}-%' or session_id = '{SESSAO}';"
        )
        d1_sql(
            f"delete from reminder where habit_id in (select id from habit where label like 'Teste PWA%' and id like 'hb_%');"
        )
        d1_sql(
            f"delete from habit where label like 'Teste PWA%' and id like 'hb_%';"
        )
        conferir(
            "eventos de teste removidos",
            sql(
                "select count(*) from event where idempotency_key like ? or session_id = ?",
                (f"{CHAVE}-%", SESSAO),
            )[0][0],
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
