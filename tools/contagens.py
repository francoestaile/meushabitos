#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Contagens das tabelas principais, para comparar antes/depois de um deploy.

Uso:
    python tools/contagens.py            # producao (--remote)
    python tools/contagens.py --local    # banco local do wrangler dev
"""

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]

SQL = (
    "select "
    "(select count(*) from event where deleted_at is null) as event, "
    "(select count(*) from checkin) as checkin, "
    "(select count(*) from reminder_log) as reminder_log, "
    "(select count(*) from reminder) as reminder, "
    "(select count(*) from habit) as habit, "
    "(select count(*) from checkin_message) as checkin_message, "
    "(select count(*) from pending_input) as pending_input"
)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--local", action="store_true")
    args = ap.parse_args()

    alvo = "--local" if args.local else "--remote"
    cmd = f'npx wrangler d1 execute habitos {alvo} --json --command "{SQL}"'
    p = subprocess.run(
        cmd,
        cwd=RAIZ,
        shell=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    m = re.search(r'"results"\s*:\s*(\[.*?\])\s*,\s*"success"', p.stdout or "", re.S)
    if not m:
        print(p.stdout)
        print(p.stderr, file=sys.stderr)
        return 1

    linhas = json.loads(m.group(1))
    if not linhas:
        return 1
    print(f"{'tabela':<18} {'linhas':>7}")
    for nome, n in linhas[0].items():
        print(f"{nome:<18} {n:>7}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
