#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Verifica schema + import sem tocar no Cloudflare.

Aplica `migrations/0001_init.sql` e `build/import.sql` num SQLite em memoria e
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
SCHEMA = RAIZ / "migrations" / "0001_init.sql"
IMPORT = RAIZ / "build" / "import.sql"


def main():
    ap = argparse.ArgumentParser(description="Confere schema + import num SQLite local.")
    ap.add_argument("--db", default=":memory:", help="caminho do .db; padrao em memoria")
    args = ap.parse_args()

    for arq in (SCHEMA, IMPORT):
        if not arq.exists():
            print(f"erro: {arq} nao existe. Rode tools/importar_csv.py antes.", file=sys.stderr)
            return 2

    db = sqlite3.connect(args.db)
    db.executescript(SCHEMA.read_text(encoding="utf-8"))
    db.executescript(IMPORT.read_text(encoding="utf-8"))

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
