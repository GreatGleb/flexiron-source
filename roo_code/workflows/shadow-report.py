"""Отчёт теневой приёмки (план `ночь-без-опуса-план.md`, П1): вердикт приёмщика рядом с
вердиктом тени по каждой приёмке ночи.

    python3 shadow-report.py ~/.local/share/flexiron/<ночь> [ещё каталоги…]

Читает `shadow-reviews.jsonl` во всех `run-*` (или в самом каталоге прогона). Печатает
markdown: таблицу по приёмкам, итог и — главное для решения по П2 — находки приёмщика,
которых тень не дала, когда приёмщик браковал, а тень пропустила. Совпала ли находка по
сути, машина не решит: блок для глаз владельца, с местом и текстом обеих сторон.
"""

import argparse
import json
from pathlib import Path


def entries(directory):
    runs = sorted(directory.glob("run-*")) or [directory]
    for run in runs:
        journal = run / "shadow-reviews.jsonl"
        if not journal.is_file():
            continue
        for line in journal.read_text().splitlines():
            try:
                yield run.name, json.loads(line)
            except json.JSONDecodeError:
                continue


def verdict(side):
    if "skipped" in side:
        return "пропущена"
    if "error" in side:
        return "сбой"
    return {"done": "принял", "blocked": "забраковал"}.get(side.get("status"), "?")


def report(directories):
    rows = [(directory.name, run, item) for directory in directories for run, item in entries(directory)]
    out = ["| прогон | задача | раунд | приёмщик | тень | находок приёмщик / тень | тень, с | тень, $ |",
           "|---|---|---|---|---|---|---|---|"]
    totals = {"same": 0, "missed": 0, "extra": 0, "none": 0, "cost": 0.0}
    missed = []
    for night, run, item in rows:
        main, shadow = item["review"], item["shadow"]
        a, b = verdict(main), verdict(shadow)
        if b in ("пропущена", "сбой"):
            totals["none"] += 1
        elif a == b:
            totals["same"] += 1
        elif a == "забраковал":
            totals["missed"] += 1
            missed.append((night, run, item))
        else:
            totals["extra"] += 1
        cost = shadow.get("cost_usd")
        totals["cost"] += cost or 0
        out.append(f"| {night}/{run} | {item['task']} | {item.get('round', 0)} | {a} | {b} | "
                   f"{len(main.get('findings', []))} / {len(shadow.get('findings', []))} | "
                   f"{shadow.get('seconds', '')} | {'' if cost is None else f'{cost:.3f}'} |")
    out += ["", f"Приёмок: {len(rows)}. Совпало: {totals['same']}. Приёмщик забраковал, тень приняла: "
                f"{totals['missed']}. Тень забраковала, приёмщик принял: {totals['extra']}. "
                f"Тени нет (пик или сбой): {totals['none']}. Тень стоила: ${totals['cost']:.2f}."]
    if missed:
        out += ["", "## Что тень пропустила", ""]
        for night, run, item in missed:
            out.append(f"### {item['task']}, раунд {item.get('round', 0)} ({night}/{run})")
            out.append(f"Тень: {item['shadow'].get('summary', '')}")
            for finding in item["review"].get("findings", []):
                out.append(f"- [{finding['lens']}] `{finding['where']}` — {finding['problem']}")
            out.append("")
    return "\n".join(out)


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("directories", nargs="+", type=Path)
    args = parser.parse_args(argv)
    print(report([d.expanduser() for d in args.directories]))


if __name__ == "__main__":
    main()
