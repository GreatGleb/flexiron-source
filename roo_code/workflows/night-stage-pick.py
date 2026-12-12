#!/usr/bin/env python3
"""Какой этап суточный прогон гонит следующим (night-auto.sh, FLEXIRON_STAGES).

Этап — пара «очередь этапа | промпт оператора». Берётся первый по списку, который ещё не
исполнен и не застрял:
- очереди нет — этап не начат, оператор нарежет его сам;
- исполнен — все задачи очереди закоммичены на текущей ветке и ни одна задача плана в журнале
  финальной приёмки не открыта (принята или ушла владельцу). Это то же условие, на котором
  супервизор останавливает ночь словами «этап исполнен»: признаки берутся из него же;
- застрял — рядом с очередью лежит `<очередь>.stuck`: его кладёт night-auto.sh, когда ночь этапа
  встала на решении владельца. Снимает владелец, удалив файл после решения.

Печатает «очередь<TAB>промпт» и выходит с 0; все этапы исполнены или застряли — пишет их
состояние в stderr и выходит с 3.
"""

import argparse
import importlib.util
from pathlib import Path
import json
import sys

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("night_supervisor", HERE / "night-supervisor.py")
supervisor = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(supervisor)

NOTHING = 3


def stuck_path(queue):
    return queue.with_name(queue.name + ".stuck")


def state(queue, committed):
    """«не начат», «идёт», «исполнен» или «застрял: <почему>»."""
    if stuck_path(queue).is_file():
        return "застрял: " + stuck_path(queue).read_text().strip()
    if not queue.is_file():
        return "не начат"
    tasks = json.loads(queue.read_text())["tasks"]
    if any(task["id"] not in committed for task in tasks):
        return "идёт"
    if any(entry["status"] not in ("accepted", "owner") for entry in supervisor.load_ledger(queue).values()):
        return "идёт"
    return "исполнен"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--repo", type=Path, required=True)
    parser.add_argument("stages", nargs="+", help="очередь|промпт, в порядке этапов")
    args = parser.parse_args(argv)
    committed = supervisor.committed_ids(args.repo)
    seen = []
    for stage in args.stages:
        queue, _, prompt = stage.partition("|")
        if not prompt:
            parser.error(f"этап без промпта: {stage}")
        now = state(Path(queue), committed)
        if now in ("не начат", "идёт"):
            print(f"{queue}\t{prompt}")
            return 0
        seen.append(f"{Path(queue).name}: {now}")
    print("Нечего гнать — " + "; ".join(seen), file=sys.stderr)
    return NOTHING


if __name__ == "__main__":
    sys.exit(main())
