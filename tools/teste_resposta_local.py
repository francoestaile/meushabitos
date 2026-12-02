#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Teste das respostas por texto e por botao, contra `wrangler dev` local.

Cobre o mapa aprovado (1/2/sim/nao/500/+30), a precedencia reply > pendencia >
texto solto, a janela de validade (60 min ou proximo lembrete), o pedal em dois
passos, o ajuste `35 12`, o adiamento (limite de 2 e corte das 20:30) e a
paridade dos botoes antigos passando por `aplicar`.

O envio real do Telegram falha de proposito no ambiente local (token falso).
O que se confere e o banco: eventos, claims, `checkin_message` e `snoozes`.

Uso:
    python tools/teste_resposta_local.py

Pre-requisitos:
    npx wrangler d1 migrations apply habitos --local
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
from datetime import datetime, timedelta, timezone
from pathlib import Path

BASE = os.environ.get("BASE", "http://127.0.0.1:8787")
SEGREDO = os.environ.get("SEGREDO", "segredo-de-teste")
CHAT = 987654321

RUN = int(time.time()) % 1000000
MSG_BASE = 800000000 + RUN * 100
CB_BASE = f"cbr{RUN}"

RAIZ = Path(__file__).resolve().parents[1]
D1_DIR = RAIZ / ".wrangler" / "state" / "v3" / "d1" / "miniflare-D1DatabaseObject"

AGORA = int(time.time())
HOJE = datetime.now(timezone(timedelta(hours=-3))).strftime("%Y-%m-%d")
LOCAL_AGORA = datetime.now(timezone(timedelta(hours=-3)))
HORA_LOCAL = LOCAL_AGORA.hour
LIMITE_ADIAR = LOCAL_AGORA.replace(hour=20, minute=30, second=0, microsecond=0)
PODE_ADIAR = LOCAL_AGORA + timedelta(minutes=30) <= LIMITE_ADIAR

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


def escrever(consulta, parametros=()):
    db = sqlite3.connect(arquivo_d1(), timeout=15)
    try:
        db.execute(consulta, parametros)
        db.commit()
    finally:
        db.close()


def conta(consulta, parametros=()) -> int:
    return int(sql(consulta, parametros)[0][0] or 0)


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


def mensagem(texto, n, reply_to=None):
    mid = MSG_BASE + n
    m = {"message_id": mid, "chat": {"id": CHAT}, "text": texto}
    if reply_to is not None:
        m["reply_to_message"] = {"message_id": reply_to}
    return {"update_id": mid, "message": m}


def toque(cb_id, checkin, acao, n):
    mid = MSG_BASE + n
    return {
        "update_id": mid,
        "callback_query": {
            "id": cb_id,
            "data": f"c:{checkin}:{acao}",
            "message": {"message_id": mid, "chat": {"id": CHAT}},
        },
    }


def criar_checkin(
    sufixo,
    habit_id,
    n,
    step=1,
    reminder_id=None,
    sent_at=None,
    answer=None,
    snoozes=0,
    last_snooze_key=None,
):
    cid = f"chk_t{RUN}{sufixo}"
    msg_id = MSG_BASE + n
    if sent_at is None:
        sent_at = AGORA - 10
    escrever(
        "insert into checkin"
        " (id, reminder_id, habit_id, local_date, slot, step, parent_id, due_at,"
        "  sent_at, tg_message_id, answer, answered_at, answered_via, snoozes, last_snooze_key)"
        " values (?, ?, ?, ?, null, ?, null, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            cid,
            reminder_id,
            habit_id,
            HOJE,
            step,
            AGORA,
            sent_at,
            msg_id,
            answer,
            AGORA if answer else None,
            "telegram" if answer else None,
            snoozes,
            last_snooze_key,
        ),
    )
    escrever(
        "insert into checkin_message (chat_id, message_id, checkin_id, created_at)"
        " values (?, ?, ?, ?) on conflict(chat_id, message_id) do nothing",
        (str(CHAT), msg_id, cid, AGORA),
    )
    return cid, msg_id


def linha_checkin(cid):
    linhas = sql(
        "select answer, answered_at, sent_at, due_at, snoozes, last_snooze_key"
        " from checkin where id = ?",
        (cid,),
    )
    return linhas[0] if linhas else None


def eventos(prefixo):
    return sql(
        "select habit_id, value, session_id, idempotency_key from event"
        " where idempotency_key like ? order by rowid",
        (prefixo + "%",),
    )


def limpar():
    escrever("delete from pending_input where chat_id = ?", (str(CHAT),))
    escrever("delete from checkin where parent_id like 'chk_t%'")
    escrever("delete from checkin where id like 'chk_t%'")
    escrever(
        "delete from event where idempotency_key like ? or idempotency_key like ?",
        (f"tg:msg:{MSG_BASE}%", f"tg:cb:{CB_BASE}%"),
    )


def main():
    print(f"\nbase: {BASE}   run: {RUN}   hoje: {HOJE}   hora local: {HORA_LOCAL}h")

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
    status, _ = update(mensagem("/start", 0))
    conferir("POST /start", status, 200)
    conferir(
        "chat vinculado",
        sql("select tg_chat_id from settings where id = 1")[0][0],
        str(CHAT),
    )

    # -------------------------------------------------------------------------
    print("\n-- 1) agua por texto: 500, 1 e aditividade")
    agua, msg_agua = criar_checkin("a", "water", 1, reminder_id="water-09")
    status, _ = update(mensagem("500", 1, reply_to=msg_agua))
    conferir("reply 500", status, 200)
    linhas = eventos(f"tg:msg:{msg_agua}:agua")
    conferir("500 ml gravado", linhas[0][:2] if linhas else None, ("water", 500.0))
    conferir("check-in respondido", linha_checkin(agua)[0], "SIM")

    status, _ = update(mensagem("1", 2, reply_to=msg_agua))
    conferir("reply 1", status, 200)
    conferir(
        "1 soma 250 mesmo ja respondido",
        eventos(f"tg:msg:{MSG_BASE + 2}:agua")[0][:2],
        ("water", 250.0),
    )

    status, _ = update(mensagem("300", 3, reply_to=msg_agua))
    conferir("reply 300", status, 200)
    conferir("300 nao grava", len(eventos(f"tg:msg:{MSG_BASE + 3}:agua")), 0)

    print("\n-- 2) agua: 2 pula, 3 pergunta e 250 grava")
    agua2, msg2 = criar_checkin("b", "water", 4, reminder_id="water-09")
    status, _ = update(mensagem("2", 4, reply_to=msg2))
    conferir("reply 2", status, 200)
    conferir("2 marca NAO", linha_checkin(agua2)[0], "NAO")
    conferir("2 nao grava agua", len(eventos(f"tg:msg:{msg2}:agua")), 0)

    agua3, msg3 = criar_checkin("c", "water", 5, reminder_id="water-09")
    status, _ = update(mensagem("3", 5, reply_to=msg3))
    conferir("reply 3", status, 200)
    conferir("3 nao responde", linha_checkin(agua3)[0], None)
    conferir("3 nao grava", len(eventos(f"tg:msg:{msg3}:agua")), 0)

    agua4, msg4 = criar_checkin("d", "water", 6, reminder_id="water-09")
    status, _ = update(mensagem("250", 6, reply_to=msg4))
    conferir("reply 250", status, 200)
    conferir(
        "250 gravado",
        eventos(f"tg:msg:{msg4}:agua")[0][:2],
        ("water", 250.0),
    )

    print("\n-- 3) texto solto escolhe o lembrete ativo mais recente")
    agua_livre, _ = criar_checkin(
        "e", "water", 7, reminder_id="water-09", sent_at=AGORA + 5000
    )
    status, _ = update(mensagem("500", 7))
    conferir("texto solto 500", status, 200)
    conferir(
        "gravou no lembrete ativo",
        eventos(f"tg:msg:{MSG_BASE + 7}:agua")[0][:2],
        ("water", 500.0),
    )
    conferir("check-in do texto solto", linha_checkin(agua_livre)[0], "SIM")

    # -------------------------------------------------------------------------
    print("\n-- 4) precedencia: reply > pendencia > texto solto")
    agua_p, msg_p = criar_checkin(
        "f", "water", 8, reminder_id="water-09", sent_at=AGORA + 6000
    )
    status, _ = update(mensagem("/ler", 8))
    conferir("POST /ler sem valor", status, 200)
    conferir(
        "pendencia de leitura",
        conta(
            "select count(*) from pending_input where chat_id = ? and kind = 'valor'",
            (str(CHAT),),
        ),
        1,
    )

    status, _ = update(mensagem("2", 9, reply_to=msg_p))
    conferir("reply 2 com pendencia aberta", status, 200)
    conferir("reply venceu a pendencia", linha_checkin(agua_p)[0], "NAO")
    conferir(
        "pendencia continua aberta",
        conta("select count(*) from pending_input where chat_id = ?", (str(CHAT),)),
        1,
    )

    status, _ = update(mensagem("2", 10))
    conferir("texto solto 2 com pendencia", status, 200)
    linhas = eventos(f"tg:msg:{MSG_BASE + 10}")
    conferir("pendencia virou 2 paginas", linhas[0][:2] if linhas else None, ("reading_pages", 2.0))
    conferir(
        "pendencia consumida",
        conta("select count(*) from pending_input where chat_id = ?", (str(CHAT),)),
        0,
    )

    # -------------------------------------------------------------------------
    print("\n-- 5) pedal: compromisso")
    p1, msg_p1 = criar_checkin(
        "g", "bike_min", 11, reminder_id="bike-11", sent_at=AGORA - 10
    )
    status, _ = update(mensagem("1", 11, reply_to=msg_p1))
    conferir("compromisso com 1", status, 200)
    conferir("compromisso aceito", linha_checkin(p1)[0], "SIM")
    passo2 = sql(
        "select id, due_at from checkin where parent_id = ?", (p1,)
    )
    conferir("passo 2 criado", len(passo2), 1)
    if passo2:
        respondido = linha_checkin(p1)[1]
        conferir(
            "passo 2 em +60 min",
            3595 <= passo2[0][1] - respondido <= 3610,
            True,
        )
    conferir(
        "compromisso nao gerou evento",
        len(eventos(f"tg:msg:{msg_p1}")),
        0,
    )

    p2, msg_p2 = criar_checkin(
        "h", "bike_min", 12, reminder_id="bike-11", sent_at=AGORA - 10
    )
    status, _ = update(mensagem("2", 12, reply_to=msg_p2))
    conferir("compromisso com 2", status, 200)
    conferir("compromisso recusado", linha_checkin(p2)[0], "NAO")
    conferir(
        "recusa nao cria passo 2",
        conta("select count(*) from checkin where parent_id = ?", (p2,)),
        0,
    )

    print("\n-- 6) pedal: passo 2 (sim, 35 12, 2)")
    p3, msg_p3 = criar_checkin(
        "i", "bike_min", 13, step=2, reminder_id="bike-11", sent_at=AGORA - 10
    )
    status, _ = update(mensagem("sim", 13, reply_to=msg_p3))
    conferir("passo 2 sim", status, 200)
    linhas = eventos(f"tg:msg:{msg_p3}")
    conferir(
        "padrao 40 min / 10 km",
        sorted((h, v) for h, v, _, _ in linhas),
        [("bike_km", 10.0), ("bike_min", 40.0)],
    )
    conferir("uma sessao", len({s for _, _, s, _ in linhas}), 1)

    p4, msg_p4 = criar_checkin(
        "j", "bike_min", 14, step=2, reminder_id="bike-11", sent_at=AGORA - 10
    )
    status, _ = update(mensagem("35 12", 14, reply_to=msg_p4))
    conferir("passo 2 35 12", status, 200)
    linhas = eventos(f"tg:msg:{msg_p4}")
    conferir(
        "ajuste 35 min / 12 km",
        sorted((h, v) for h, v, _, _ in linhas),
        [("bike_km", 12.0), ("bike_min", 35.0)],
    )

    p5, msg_p5 = criar_checkin(
        "k", "bike_min", 15, step=2, reminder_id="bike-11", sent_at=AGORA - 10
    )
    status, _ = update(mensagem("2", 15, reply_to=msg_p5))
    conferir("passo 2 com 2", status, 200)
    conferir("passo 2 recusado", linha_checkin(p5)[0], "NAO")
    conferir("recusa nao grava pedal", len(eventos(f"tg:msg:{msg_p5}")), 0)

    print("\n-- 7) pedal: botoes antigos e ajuste por texto")
    p6, _ = criar_checkin(
        "l", "bike_min", 16, step=2, reminder_id="bike-11", sent_at=AGORA - 10
    )
    status, _ = update(toque(f"{CB_BASE}b40", p6, "b40", 16))
    conferir("botao b40", status, 200)
    linhas = eventos(f"tg:cb:{CB_BASE}b40")
    conferir(
        "b40 grava 40/10",
        sorted((h, v) for h, v, _, _ in linhas),
        [("bike_km", 10.0), ("bike_min", 40.0)],
    )

    p7, _ = criar_checkin(
        "m", "bike_min", 17, step=2, reminder_id="bike-11", sent_at=AGORA - 10
    )
    status, _ = update(toque(f"{CB_BASE}badj", p7, "badj", 17))
    conferir("botao badj", status, 200)
    conferir(
        "pendencia de ajuste",
        sql(
            "select checkin_id, kind from pending_input where chat_id = ?",
            (str(CHAT),),
        )[0],
        (p7, "bike"),
    )
    status, _ = update(mensagem("35 12", 18))
    conferir("texto do ajuste", status, 200)
    linhas = eventos(f"tg:msg:{MSG_BASE + 18}")
    conferir(
        "ajuste do botao grava 35/12",
        sorted((h, v) for h, v, _, _ in linhas),
        [("bike_km", 12.0), ("bike_min", 35.0)],
    )
    conferir(
        "pendencia de ajuste consumida",
        conta("select count(*) from pending_input where chat_id = ?", (str(CHAT),)),
        0,
    )

    # -------------------------------------------------------------------------
    print("\n-- 8) validade: 60 min, proximo lembrete e botao expirado")
    velho, msg_velho = criar_checkin(
        "n", "water", 19, reminder_id="water-09", sent_at=AGORA - 7200
    )
    status, _ = update(mensagem("500", 19, reply_to=msg_velho))
    conferir("reply em lembrete velho", status, 200)
    conferir("lembrete velho nao grava", len(eventos(f"tg:msg:{msg_velho}:agua")), 0)
    conferir("lembrete velho segue sem resposta", linha_checkin(velho)[0], None)

    a, msg_a = criar_checkin(
        "o", "reading_pages", 20, sent_at=AGORA - 120
    )
    b, msg_b = criar_checkin(
        "p", "reading_pages", 21, sent_at=AGORA - 10
    )
    status, _ = update(mensagem("sim", 20, reply_to=msg_a))
    conferir("reply no anterior ao proximo", status, 200)
    conferir(
        "proximo lembrete cortou o anterior",
        linha_checkin(a)[0],
        None,
    )
    status, _ = update(mensagem("sim", 21, reply_to=msg_b))
    conferir("reply no lembrete atual", status, 200)
    conferir(
        "lembrete atual responde",
        linha_checkin(b)[0],
        "SIM",
    )

    status, _ = update(toque(f"{CB_BASE}velho", velho, "w250", 22))
    conferir("botao em lembrete velho", status, 200)
    conferir(
        "botao velho nao grava",
        len(eventos(f"tg:cb:{CB_BASE}velho")),
        0,
    )

    # -------------------------------------------------------------------------
    print("\n-- 9) adiamento (+30)")
    s1, msg_s1 = criar_checkin(
        "q", "reading_pages", 23, sent_at=AGORA + 5
    )
    status, _ = update(mensagem("+30", 23, reply_to=msg_s1))
    conferir("reply +30", status, 200)
    linha = linha_checkin(s1)
    if PODE_ADIAR:
        conferir("snoozes = 1", linha[4], 1)
        conferir("sent_at limpo para reenvio", linha[2], None)
        conferir("due_at em +30 min", 1780 <= linha[3] - AGORA <= 1820, True)
        conferir(
            "chave do adiamento",
            linha[5],
            f"tg:msg:{msg_s1}",
        )
    else:
        print("  (pulado: depois das 20:00, o reenvio passaria das 20:30)")

    s2, msg_s2 = criar_checkin(
        "r", "reading_pages", 24, sent_at=AGORA + 5, snoozes=2
    )
    status, _ = update(mensagem("+30", 24, reply_to=msg_s2))
    conferir("reply +30 no limite", status, 200)
    linha = linha_checkin(s2)
    conferir("limite de 2 mantido", linha[4], 2)
    conferir("limite nao reagenda", linha[3], AGORA)

    s3, msg_s3 = criar_checkin(
        "s", "reading_pages", 25, sent_at=AGORA + 5
    )
    status, _ = update(mensagem("+30", 25, reply_to=msg_s3))
    conferir("primeiro +30", status, 200)
    antes = linha_checkin(s3)
    status, _ = update(mensagem("+30", 25, reply_to=msg_s3))
    conferir("mesmo update reentregue", status, 200)
    depois = linha_checkin(s3)
    conferir("reentrega nao adia duas vezes", depois[4], antes[4])
    conferir("reentrega nao muda due_at", depois[3], antes[3])

    # -------------------------------------------------------------------------
    print("\n-- 9b) atalho /teste adiado antecipa o +30")
    s4, _ = criar_checkin("s4", "reading_pages", 251, snoozes=1)
    escrever(
        "update checkin set sent_at = null, due_at = ? where id = ?",
        (AGORA + 1800, s4),
    )
    status, _ = update(mensagem("/teste adiado", 251))
    conferir("POST /teste adiado", status, 200)
    linha = linha_checkin(s4)
    conferir("due_at antecipado para agora", AGORA <= linha[3] <= AGORA + 120, True)
    conferir("snoozes preservado", linha[4], 1)

    # -------------------------------------------------------------------------
    print("\n-- 10) lembrete simples")
    r1, msg_r1 = criar_checkin(
        "t", "reading_pages", 26, sent_at=AGORA + 7000
    )
    status, _ = update(mensagem("sim", 26, reply_to=msg_r1))
    conferir("simples sim", status, 200)
    conferir("simples respondido", linha_checkin(r1)[0], "SIM")
    conferir("simples nao gera evento", len(eventos(f"tg:msg:{msg_r1}")), 0)

    r2, msg_r2 = criar_checkin(
        "u", "reading_pages", 27, sent_at=AGORA + 7000
    )
    status, _ = update(mensagem("2", 27, reply_to=msg_r2))
    conferir("simples nao", status, 200)
    conferir("simples recusado", linha_checkin(r2)[0], "NAO")

    r3, _ = criar_checkin("v", "reading_pages", 28, sent_at=AGORA + 9000)
    status, _ = update(mensagem("sim", 28))
    conferir("simples por texto solto", status, 200)
    conferir("texto solto respondeu o simples", linha_checkin(r3)[0], "SIM")

    # -------------------------------------------------------------------------
    print("\n-- 11) botoes de agua e skip")
    w1, _ = criar_checkin("w", "water", 29, reminder_id="water-09", sent_at=AGORA - 10)
    status, _ = update(toque(f"{CB_BASE}w250", w1, "w250", 29))
    conferir("botao w250", status, 200)
    conferir(
        "botao w250 grava",
        eventos(f"tg:cb:{CB_BASE}w250:agua")[0][:2],
        ("water", 250.0),
    )
    conferir("botao w250 responde", linha_checkin(w1)[0], "SIM")

    w2, _ = criar_checkin("x", "water", 30, reminder_id="water-09", sent_at=AGORA - 10)
    status, _ = update(toque(f"{CB_BASE}skip", w2, "skip", 30))
    conferir("botao skip", status, 200)
    conferir("botao skip responde NAO", linha_checkin(w2)[0], "NAO")
    conferir("botao skip nao grava", len(eventos(f"tg:cb:{CB_BASE}skip")), 0)

    # -------------------------------------------------------------------------
    print("\n-- 12) checkin_message liga mensagens e check-ins")
    conferir(
        "mensagem de reply mapeada",
        conta(
            "select count(*) from checkin_message where chat_id = ? and message_id = ?",
            (str(CHAT), msg_agua),
        ),
        1,
    )
    conferir(
        "mapeamento aponta para o check-in",
        sql(
            "select checkin_id from checkin_message where chat_id = ? and message_id = ?",
            (str(CHAT), msg_agua),
        )[0][0],
        agua,
    )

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
