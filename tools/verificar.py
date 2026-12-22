#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Verifica schema + import sem tocar no Cloudflare.

Aplica `migrations/0001..0003` e `build/import.sql` num SQLite em memoria e
confere se os numeros batem. Serve de rede de seguranca antes de qualquer
`wrangler d1 execute` no banco real.

Uso:
    python tools/verificar.py
    python tools/verificar.py --db dados.db    # aplica num arquivo .db (inspecionavel)
"""

import argparse
import sqlite3
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
MIGRACOES = [
    RAIZ / "migrations" / "0001_init.sql",
    RAIZ / "migrations" / "0002_agua_aditiva.sql",
    RAIZ / "migrations" / "0003_habitos_livres.sql",
    RAIZ / "migrations" / "0004_resposta_texto.sql",
    RAIZ / "migrations" / "0005_log_mode.sql",
    RAIZ / "migrations" / "0006_treinos.sql",
    RAIZ / "migrations" / "0007_corrida_dias.sql",
    RAIZ / "migrations" / "0008_event_resposta.sql",
    RAIZ / "migrations" / "0009_peso.sql",
]
IMPORT = RAIZ / "build" / "import.sql"


def main():
    ap = argparse.ArgumentParser(description="Confere schema + import num SQLite local.")
    ap.add_argument("--db", default=":memory:", help="caminho do .db; padrao em memoria")
    args = ap.parse_args()

    for arq in (*MIGRACOES, IMPORT):
        if not arq.exists():
            print(f"erro: {arq} nao existe. Rode tools/importar_csv.py antes.", file=sys.stderr)
            return 2

    db = sqlite3.connect(args.db)
    # O D1 liga FK por padrao; aqui tambem, para o teste valer.
    db.execute("pragma foreign_keys = on")
    for arq in MIGRACOES[:2]:
        db.executescript(arq.read_text(encoding="utf-8"))

    # O 0003 recria `pending_input`, que pode estar em uso (ajuste do pedal).
    # Prova de verdade: uma linha antiga tem que sobreviver a recriacao.
    db.execute(
        "insert into checkin (id, habit_id, local_date, step, due_at)"
        " values ('chk_migracao', 'bike_min', '2026-12-01', 1, 0)")
    db.execute(
        "insert into pending_input (chat_id, checkin_id, kind, created_at)"
        " values ('teste_migracao', 'chk_migracao', 'bike', 1)")

    db.executescript(MIGRACOES[2].read_text(encoding="utf-8"))
    db.executescript(IMPORT.read_text(encoding="utf-8"))

    # 0004 roda depois do import: o backfill precisa enxergar os check-ins
    # historicos com `tg_message_id`.
    db.execute(
        "insert into checkin (id, habit_id, local_date, step, due_at, sent_at, tg_message_id)"
        " values ('chk_msg', 'water', '2026-12-01', 1, 0, 0, 999)")
    db.execute("update settings set tg_chat_id = '123' where id = 1")
    db.executescript(MIGRACOES[3].read_text(encoding="utf-8"))
    db.executescript(MIGRACOES[4].read_text(encoding="utf-8"))
    db.executescript(MIGRACOES[5].read_text(encoding="utf-8"))
    db.executescript(MIGRACOES[6].read_text(encoding="utf-8"))
    db.executescript(MIGRACOES[7].read_text(encoding="utf-8"))
    db.executescript(MIGRACOES[8].read_text(encoding="utf-8"))

    def q(sql):
        return db.execute(sql).fetchall()

    falhas = []

    def conferir(rotulo, obtido, esperado=None):
        if esperado is None:
            print(f"  {rotulo:<38} {obtido}")
            return
        ok = obtido == esperado
        if not ok:
            falhas.append(f"{rotulo}: esperado {esperado}, obtido {obtido}")
        print(f"  {'OK ' if ok else 'ERRO'}  {rotulo:<34} {obtido}")

    print("\n-- catalogo")
    conferir("habitos", q("select count(*) from habit")[0][0], 7)
    conferir("lembretes", q("select count(*) from reminder")[0][0], 13)
    conferir("origens", q("select count(*) from source")[0][0], 4)

    print("\n-- habitos livres (0003)")
    conferir("aliases definidos", q(
        "select count(*) from habit where alias is not null")[0][0], 5)
    conferir("alias correr -> run_min", q(
        "select id from habit where alias = 'correr'")[0][0], "run_min")
    conferir("run_km e filho de run_min", q(
        "select parent_id from habit where id = 'run_km'")[0][0], "run_min")
    conferir("bike_km e filho de bike_min", q(
        "select parent_id from habit where id = 'bike_km'")[0][0], "bike_min")
    conferir("agua 2500 dia soma", q(
        "select target_value, target_period, target_mode from habit"
        " where id = 'water'")[0], (2500.0, "day", "sum"))
    conferir("corrida 3 semana dias", q(
        "select target_value, target_period, target_mode from habit"
        " where id = 'run_min'")[0], (3.0, "week", "days"))
    conferir("leitura 20 dia soma", q(
        "select target_value, target_period, target_mode from habit"
        " where id = 'reading_pages'")[0], (20.0, "day", "sum"))
    conferir("meditacao sem meta", q(
        "select target_value from habit where id = 'meditation_min'")[0][0], None)
    conferir("eventos intactos apos 0003", q("select count(*) from event")[0][0], 41)

    print("\n-- resposta por texto (0004)")
    conferir("janela padrao da agua", q(
        "select reply_window_minutes from habit where id = 'water'")[0][0], 60)
    conferir("tabela checkin_message", q(
        "select count(*) from checkin_message")[0][0], 1)
    conferir("backfill da mensagem", q(
        "select checkin_id from checkin_message"
        " where chat_id = '123' and message_id = 999")[0][0], "chk_msg")
    conferir("snoozes padrao", q(
        "select snoozes from checkin where id = 'chk_msg'")[0][0], 0)
    colunas_checkin = {r[1] for r in q("pragma table_info(checkin)")}
    conferir("coluna last_snooze_key", "last_snooze_key" in colunas_checkin, True)
    db.execute("delete from checkin_message where checkin_id = 'chk_msg'")
    db.execute("delete from checkin where id = 'chk_msg'")
    db.execute("update settings set tg_chat_id = null where id = 1")

    print("\n-- resposta sim/nao (0008)")
    colunas_evento = {r[1] for r in q("pragma table_info(event)")}
    conferir("coluna resposta", "resposta" in colunas_evento, True)

    print("\n-- entrada pendente generalizada")
    preservada = q(
        "select checkin_id, habit_id, kind from pending_input"
        " where chat_id = 'teste_migracao'")
    conferir("0003 preservou a linha antiga",
             tuple(preservada[0]) if preservada else None,
             ("chk_migracao", None, "bike"))
    db.execute("delete from pending_input where chat_id = 'teste_migracao'")
    db.execute("delete from checkin where id = 'chk_migracao'")
    cols = {r[1]: r for r in q("pragma table_info(pending_input)")}
    conferir("colunas", ",".join(sorted(cols)),
             "chat_id,checkin_id,created_at,habit_id,kind,payload,step")
    conferir("checkin_id aceita nulo", cols["checkin_id"][3], 0)
    db.execute(
        "insert into pending_input (chat_id, kind, created_at) values ('teste', 'valor', 0)")
    conferir("linha sem check-in", q(
        "select count(*) from pending_input where chat_id = 'teste'")[0][0], 1)
    db.execute("delete from pending_input where chat_id = 'teste'")

    print("\n-- resumo semanal")
    conferir("tabela relatorio_semanal", q(
        "select count(*) from relatorio_semanal")[0][0], 0)
    conferir("report_slot padrao", q(
        "select report_slot from settings where id = 1")[0][0], "22:00")

    print("\n-- treinos (0006)")
    colunas_treino = {r[1] for r in q("pragma table_info(treino)")}
    conferir(
        "colunas",
        ",".join(sorted(colunas_treino)),
        "avg_pace_sec_per_km,coords,created_at,distance_m,duration_sec,ended_at,id,local_date,started_at",
    )
    conferir("indice por dia", q(
        "select count(*) from sqlite_master"
        " where type = 'index' and name = 'idx_treino_local_date'")[0][0], 1)
    db.execute(
        "insert into treino (id, local_date, started_at, ended_at, duration_sec,"
        " distance_m, avg_pace_sec_per_km, coords)"
        " values ('tr_teste', '2026-12-08', 1, 1801, 1800, 5000, 360,"
        " '[[-23.5,-46.6,1],[-23.51,-46.61,1801]]')")
    conferir("linha de treino", q(
        "select distance_m from treino where id = 'tr_teste'")[0][0], 5000.0)
    db.execute("delete from treino where id = 'tr_teste'")

    print("\n-- peso (0009)")
    colunas_habit = {r[1] for r in q("pragma table_info(habit)")}
    conferir("coluna kind", "kind" in colunas_habit, True)
    conferir("coluna weigh_weekday", "weigh_weekday" in colunas_habit, True)
    conferir("todo habito antigo e acumulo", q(
        "select count(*) from habit where kind <> 'acumulo'")[0][0], 0)

    print("\n-- dados importados")
    total = q("select count(*) from event where deleted_at is null")[0][0]
    conferir("eventos", total)
    conferir("check-ins", q("select count(*) from checkin")[0][0])
    conferir("sessoes distintas (pedal)", q(
        "select count(distinct session_id) from event where session_id is not null")[0][0], 1)
    conferir("agua total (ml)", int(q(
        "select sum(value) from event where habit_id = 'water'")[0][0] or 0))
    conferir("pedal total (min)", int(q(
        "select sum(value) from event where habit_id = 'bike_min'")[0][0] or 0))
    # 28/11 tem "Pedalar (Compromisso) SIM" as 11:00 e "Pedalar SIM" as 12:00.
    # So o segundo pode virar evento; o primeiro e check-in.
    conferir("eventos de pedal no 28/11", q(
        "select count(*) from event where habit_id = 'bike_min'"
        " and local_date = '2026-11-28'")[0][0], 1)
    conferir("compromissos como check-in", q(
        "select count(*) from checkin where answer is not null")[0][0], 2)

    print("\n-- idempotencia (reexecutando so o import, como num deploy repetido)")
    antes = total
    db.executescript(IMPORT.read_text(encoding="utf-8"))
    depois = q("select count(*) from event")[0][0]
    conferir("eventos apos reexecutar", depois, antes)
    conferir("check-ins apos reexecutar", q("select count(*) from checkin")[0][0], 2)

    print("\n-- por dia (a consulta que vira o heatmap)")
    linhas = q("""
        select local_date,
               sum(case when habit_id = 'water' then value else 0 end) as ml,
               count(case when habit_id = 'water' then 1 end)           as doses,
               count(distinct session_id)                               as sessoes
          from event
         where deleted_at is null
      group by local_date
      order by local_date
    """)
    print(f"  {'dia':<12}{'agua':>8}{'doses':>7}{'sessoes':>9}")
    for dia, ml, doses, sessoes in linhas:
        print(f"  {dia:<12}{int(ml):>6}ml{doses:>7}{sessoes:>9}")

    print("\n-- soft delete")
    eid = q("select id from event limit 1")[0][0]
    db.execute("update event set deleted_at = 1 where id = ?", (eid,))
    conferir("visiveis apos apagar 1", q(
        "select count(*) from event where deleted_at is null")[0][0], total - 1)
    conferir("linha ainda existe", db.execute(
        "select count(*) from event where id = ?", (eid,)).fetchone()[0], 1)
    db.execute("update event set deleted_at = null where id = ?", (eid,))
    conferir("visiveis apos restaurar", q(
        "select count(*) from event where deleted_at is null")[0][0], total)

    db.close()

    if falhas:
        print("\nFALHAS:")
        for f in falhas:
            print("  -", f)
        return 1
    print("\ntudo confere.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
