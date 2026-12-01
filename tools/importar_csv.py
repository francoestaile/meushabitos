#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Converte historico_habitos.csv em SQL idempotente para o D1.

Uso:
    python tools/importar_csv.py                    # gera build/import.sql
    python tools/importar_csv.py --dry-run          # so o relatorio, nao escreve
    python tools/importar_csv.py --csv OUTRO.csv --out OUTRO.sql

Regras de mapeamento (decididas na revisao do app antigo):

  Hidratação              + SIM        -> event  water, 250 ml
  Hidratação              + NAO        -> nada (voce nao bebeu)
  Pedalar                 + SIM        -> event  bike_min, 40 min  (sessao)
  Pedalar                 + NAO        -> nada
  Pedalar (Compromisso)   + SIM/NAO    -> checkin (passo 1), SEM evento
  qualquer                + IGNORADO   -> nada (pop-up expirou, nao e habito)

  "Pedalar (Compromisso)" e o compromisso das 11:00 ("vou pedalar"), nao o
  pedal concluido. Tratar como evento dobraria a contagem de treinos.

Distancia nao era registrada pelo app antigo (ia como 0 km para o Fit), entao
o historico de bike_km comeca vazio. So bike_min e importado.

A chave `imp:{data}:{hora}:{rotina}` e deterministica: rodar o script duas
vezes nao duplica nada.
"""

import argparse
import csv
import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
CSV_PADRAO = RAIZ.parent / "lembretes_diarios" / "historico_habitos.csv"

# Brasil sem horario de verao desde 2019: offset fixo e seguro para esta base.
TZ_SP = timezone(timedelta(hours=-3))

# rotina do CSV -> (habit_id, valor)
EVENTOS = {
    "Hidratação": ("water", 250.0),
    "Pedalar": ("bike_min", 40.0),
}

# rotina do CSV -> (habit_id, reminder_id) para check-ins historicos
CHECKINS = {
    "Pedalar (Compromisso)": ("bike_min", "bike-11"),
}

IGNORAR = {"IGNORADO", "IGNORADA", ""}

CABECALHO = ["Data", "Hora", "Rotina", "Resposta"]


def ler_hora(texto):
    texto = (texto or "").strip()
    for fmt in ("%H:%M:%S", "%H:%M"):
        try:
            return datetime.strptime(texto, fmt).time()
        except ValueError:
            continue
    return None


def montar_epoch(data_s, hora_s):
    """Data/hora local de Sao Paulo -> epoch UTC."""
    d = None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y"):
        try:
            d = datetime.strptime(data_s.strip(), fmt).date()
            break
        except ValueError:
            continue
    if d is None:
        return None
    h = ler_hora(hora_s)
    if h is None:
        return None
    return datetime(d.year, d.month, d.day, h.hour, h.minute, h.second, tzinfo=TZ_SP)


def lit(valor):
    """Literal SQL. None vira NULL; texto tem aspas dobradas."""
    if valor is None:
        return "NULL"
    if isinstance(valor, (int, float)):
        return str(valor)
    return "'" + str(valor).replace("'", "''") + "'"


def main():
    ap = argparse.ArgumentParser(description="CSV do app antigo -> SQL para o D1.")
    ap.add_argument("--csv", default=str(CSV_PADRAO))
    ap.add_argument("--out", default=str(RAIZ / "build" / "import.sql"))
    ap.add_argument("--dry-run", action="store_true", help="nao escreve o SQL")
    args = ap.parse_args()

    origem = Path(args.csv)
    if not origem.exists():
        print(f"erro: CSV nao encontrado em {origem}", file=sys.stderr)
        return 2

    with open(origem, "r", newline="", encoding="utf-8-sig") as f:
        linhas = [r for r in csv.reader(f, delimiter=";") if any(c.strip() for c in r)]

    if linhas and [c.strip() for c in linhas[0][:4]] == CABECALHO:
        linhas = linhas[1:]

    eventos, checkins = [], []
    ignorados = 0
    negativos = 0
    nao_mapeados = Counter()
    chaves = Counter()
    por_habito = defaultdict(float)
    dias = set()
    datas = []

    for n, row in enumerate(linhas, start=2):  # +2: header e base 1
        if len(row) < 4:
            nao_mapeados[f"linha {n} incompleta"] += 1
            continue

        data_s, hora_s, rotina, resposta = (c.strip() for c in row[:4])
        rotina = rotina.lstrip("\ufeff")
        resposta_u = resposta.upper()

        dt = montar_epoch(data_s, hora_s)
        if dt is None:
            nao_mapeados[f"data/hora invalida: {data_s} {hora_s}"] += 1
            continue
        epoch = int(dt.timestamp())

        if resposta_u in IGNORAR:
            ignorados += 1
            continue

        if resposta_u not in ("SIM", "NAO"):
            nao_mapeados[f"resposta desconhecida: {resposta!r}"] += 1
            continue

        local_date = f"{dt:%Y-%m-%d}"
        local_hour = dt.hour
        dias.add(local_date)
        datas.append(local_date)

        if rotina in CHECKINS:
            habit_id, reminder_id = CHECKINS[rotina]
            checkins.append({
                "id": f"chk_imp_{epoch}_{habit_id}",
                "reminder_id": reminder_id,
                "habit_id": habit_id,
                "local_date": local_date,
                "epoch": epoch,
                "answer": resposta_u,
            })
            continue

        if rotina not in EVENTOS:
            nao_mapeados[rotina] += 1
            continue

        if resposta_u == "NAO":
            negativos += 1
            continue

        habit_id, valor = EVENTOS[rotina]
        # chave em ASCII, baseada no habito e nao no rotulo acentuado
        chave = f"imp:{data_s}:{hora_s}:{habit_id}"
        chaves[chave] += 1
        if chaves[chave] > 1:
            chave = f"{chave}#{chaves[chave]}"  # colisao real no CSV

        base_id = f"evt_imp_{epoch}_{habit_id}"
        eventos.append({
            "id": base_id,
            "habit_id": habit_id,
            "value": valor,
            "occurred_at": epoch,
            "local_date": local_date,
            "local_hour": local_hour,
            "session_id": f"ses_imp_{epoch}" if habit_id.startswith("bike_") else None,
            "source_id": "import",
            "idempotency_key": chave,
        })
        por_habito[habit_id] += valor

    # --- relatorio -----------------------------------------------------------
    print(f"\norigem : {origem}")
    print(f"linhas lidas      : {len(linhas)}")
    print(f"eventos           : {len(eventos)}")
    print(f"check-ins         : {len(checkins)}")
    print(f"ignorados (pulo)  : {ignorados}")
    print(f"respostas NAO     : {negativos}")
    if datas:
        print(f"periodo           : {min(datas)} a {max(datas)}  ({len(dias)} dias com registro)")
    if por_habito:
        print("totais            :")
        for habit_id, total in sorted(por_habito.items()):
            if habit_id == "water":
                print(f"  {habit_id:<10} {total:>8.0f} ml  ({int(total // 250)} doses)")
            else:
                print(f"  {habit_id:<10} {total:>8.0f} min")
    if chaves and max(chaves.values()) > 1:
        print("\naviso: chaves repetidas no CSV (renumeradas com #n):")
        for chave, qtd in chaves.items():
            if qtd > 1:
                print(f"  {chave} x{qtd}")
    if nao_mapeados:
        print("\nnao mapeado (confira antes de aplicar):")
        for item, qtd in nao_mapeados.most_common():
            print(f"  {item} x{qtd}")

    if args.dry_run:
        print("\n[dry-run] nenhum arquivo escrito.")
        return 0

    # --- SQL -----------------------------------------------------------------
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)

    partes = [
        "-- Gerado por tools/importar_csv.py - nao editar a mao.",
        f"-- origem: {origem.name}   periodo: {min(datas) if datas else '-'} a {max(datas) if datas else '-'}",
        "-- Aplicar: npx wrangler d1 execute habitos --remote --file build/import.sql",
        "-- Reexecutar e seguro: ON CONFLICT na idempotency_key.",
        "-- Sem instrucao de sessao: o D1 ja aplica FK e recusa ajustes de sessao.",
        "",
    ]

    for e in eventos:
        partes.append(
            "INSERT INTO event (id, habit_id, value, occurred_at, local_date, local_hour,"
            " session_id, source_id, idempotency_key)\n"
            f"VALUES ({lit(e['id'])}, {lit(e['habit_id'])}, {e['value']}, {e['occurred_at']},"
            f" {lit(e['local_date'])}, {e['local_hour']}, {lit(e['session_id'])},"
            f" {lit(e['source_id'])}, {lit(e['idempotency_key'])})\n"
            "ON CONFLICT(idempotency_key) DO NOTHING;"
        )

    for c in checkins:
        partes.append(
            "INSERT INTO checkin (id, reminder_id, habit_id, local_date, slot, step,"
            " due_at, sent_at, answer, answered_at, answered_via)\n"
            f"VALUES ({lit(c['id'])}, {lit(c['reminder_id'])}, {lit(c['habit_id'])},"
            f" {lit(c['local_date'])}, NULL, 1, {c['epoch']}, {c['epoch']},"
            f" {lit(c['answer'])}, {c['epoch']}, 'import')\n"
            "ON CONFLICT DO NOTHING;"
        )

    out.write_text("\n\n".join(partes) + "\n", encoding="utf-8")

    total_comandos = len(eventos) + len(checkins)
    print(f"\nescrito: {out}  ({total_comandos} comandos, {out.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
