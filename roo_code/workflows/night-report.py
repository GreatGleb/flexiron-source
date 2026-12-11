"""Сводка прогона: что принято, что забраковано, чем это стоило.

Читает каталог ночи (супервизорский, с порциями, или одиночный каталог прогона) и
печатает короткий отчёт. Ничего не меняет: сводка не имеет права трогать ни репозиторий,
ни журналы, по которым её составляют.
"""

import argparse
import json
import re
from pathlib import Path


def read(path, default=None):
    try:
        return json.loads(path.read_text())
    except (OSError, json.JSONDecodeError):
        return default


def run_money(run_dir):
    """Деньги авторов на aider по тарифу провайдера: [$, задач без замера, отправлено, из кэша,
    секунд паузы на пик].

    Счёт aider (`cost`) здесь не складывается: он по дневному тарифу, а ночь дешевле вдвое."""
    money = [0.0, 0, 0, 0, 0.0]
    for path in sorted(run_dir.glob("*-work.aider.stats.json")):
        stats = read(path, {})
        if stats.get("cost_real") is None:
            money[1] += 1
        else:
            money[0] += stats["cost_real"]
        for call in stats.get("calls", []):
            money[2] += call[1]
            money[3] += call[2]
        money[4] += stats.get("paused_seconds", 0)
    return money


def money_text(money):
    cost, unmetered, sent, hit, paused = money
    parts = [f"DeepSeek ${cost:.2f}"] if cost or sent else []
    if sent:
        parts.append(f"из кэша {hit / sent:.0%}")
    if unmetered:
        parts.append(f"задач без замера цены {unmetered}")
    if paused:
        parts.append(f"пауза на пик {paused / 60:.0f} мин")
    return (", " + ", ".join(parts)) if parts else ""


def run_lines(run_dir, repo):
    state = read(run_dir / "state.json")
    if state is None:
        return [f"- {run_dir.name}: прогон не оставил состояния — смотреть логи вручную"], 0, 0, 0
    lines = []
    for item in state["completed"]:
        subject = ""
        if repo:
            import subprocess
            try:
                subject = subprocess.check_output(
                    ["git", "-C", str(repo), "show", "-s", "--format=%h %s", item["commit"]],
                    text=True, stderr=subprocess.DEVNULL).strip()
            except subprocess.CalledProcessError:
                subject = item["commit"][:9]
        lines.append(f"  - ✅ {item['task']} — {subject or item['commit'][:9]}")
    for item in state.get("blocked", []):
        reason = (item.get("reason") or "").strip().replace("\n", " ")
        lines.append(f"  - ⛔ {item['task']} (этап {item.get('phase')}) — {reason[:160]}")
        if item.get("archive"):
            lines.append(f"       черновик: {item['archive']}")
    for item in state.get("waiting", []):
        lines.append(f"  - ⏸ {item['task']} — ждёт: {', '.join(item['dependencies'])}")
    journal = (run_dir / "journal.jsonl")
    batches = []
    if journal.is_file():
        for line in journal.read_text().splitlines():
            event = json.loads(line)
            if event.get("event") == "batch":
                batches.append(event.get("batch"))
    if batches:
        lines.append(f"  - пачки авторов: {'; '.join(', '.join(b) for b in batches)}")
    if state.get("reason"):
        lines.append(f"  - остановка: {state['reason'][:200]}")
    return lines, len(state["completed"]), len(state.get("blocked", [])), state.get("tokens", 0)


# Имя файла вердикта финальной приёмки: final-<слаг задачи плана>-<попытка>-review.json.
FINAL_NAME = re.compile(r"^final-(?P<plan>.+)-(?P<attempt>\d+)-review\.json$")


def final_verdicts(out_dir):
    """Вердикты финальной приёмки задач плана: [(задача плана, попытка, вердикт)]."""
    found = []
    for path in sorted(out_dir.glob("final-*-review.json")):
        match = FINAL_NAME.match(path.name)
        verdict = read(path)
        if match and isinstance(verdict, dict):
            found.append((match["plan"], int(match["attempt"]), verdict))
    return sorted(found, key=lambda item: (item[0], item[1]))


def final_lines(out_dir):
    """Что финальная приёмка нашла СВЕРХ приёмки звеньев.

    Каждое звено задачи плана принимает отдельная сессия приёмщика, и только после этого
    задача целиком уходит на финал. Значит любая находка финала — то, что приёмка звеньев
    пропустила, и считать её надо отдельно: по этому числу за две-три ночи видно, окупает ли
    финал свой вызов Opus, или при схеме A он повторяет уже сделанную работу.

    Вердикты, которых вызов не дал вовсе (двойной сбой), в файлах не лежат и в счёт не идут:
    иначе оборванная связь выглядела бы как польза приёмки.
    """
    verdicts = final_verdicts(out_dir)
    if not verdicts:
        return []
    accepted = [plan for plan, _, verdict in verdicts if verdict.get("status") == "done"]
    lenses = {}
    findings = 0
    for _, _, verdict in verdicts:
        for finding in verdict.get("findings") or []:
            findings += 1
            lens = finding.get("lens") or "без линзы"
            lenses[lens] = lenses.get(lens, 0) + 1
    lines = ["", "## Финальная приёмка задач плана", "",
             f"**Вердиктов {len(verdicts)}: принято {len(accepted)}, "
             f"не принято {len(verdicts) - len(accepted)}. "
             f"Находок сверх приёмки звеньев: {findings}.**"]
    if lenses:
        lines.append("По линзам: " + ", ".join(
            f"{lens} {count}" for lens, count in sorted(lenses.items(), key=lambda pair: (-pair[1], pair[0]))) + ".")
    lines.append("")
    for plan, attempt, verdict in verdicts:
        items = verdict.get("findings") or []
        mark = "✅" if verdict.get("status") == "done" else "❌"
        summary = (verdict.get("summary") or "").strip().replace("\n", " ")
        lines.append(f"- {mark} {plan} (попытка {attempt}) — находок {len(items)}: {summary[:160]}")
        for finding in items:
            lines.append(f"  - [{finding.get('lens')}] `{finding.get('where')}` — {finding.get('problem')}")
    return lines


def account_lines(out_dir):
    """Режим аккаунтов: сколько каждый аккаунт отдал этому прогону и сколько недели у ночи.

    Числа — из `budget-gate.json` привратника: первый и последний замер недели за прогон,
    доля ночи за неделю по книге, число порций. По ним владелец видит, что €200 идёт первым
    и ровно, а €100 — в своей доле (план night-two-accounts-timer-plan.md).
    """
    state = read(out_dir / "budget-gate.json")
    if not isinstance(state, dict) or not state.get("seen"):
        return []
    portions = {}
    for entry in state.get("history", []):
        portions[entry["mode"]] = portions.get(entry["mode"], 0) + 1
    lines = ["", "## Аккаунты Claude", ""]
    for name, seen in state["seen"].items():
        rate = f", скорость ночи {seen['rate']}%/ч" if seen.get("rate") else ""
        lines.append(f"- **{name}**: порций {portions.get(name, 0)}, неделя {seen['first']:.0f}% → "
                     f"{seen['last']:.0f}%, доля ночи за неделю {seen.get('night', 0):.1f}%{rate}")
    return lines


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="Каталог ночи или одного прогона")
    parser.add_argument("--repo", type=Path, help="Checkout, чтобы подписать коммиты")
    args = parser.parse_args()

    supervisor = read(args.out / "supervisor.json")
    runs = sorted(args.out.glob("run-*")) or ([args.out] if (args.out / "state.json").is_file() else [])
    if not runs:
        print(f"В {args.out} нет ни одного прогона")
        return 1

    print(f"# Сводка прогона — {args.out.name}\n")
    accepted = blocked = tokens = 0
    total = [0.0, 0, 0, 0, 0.0]
    body = []
    for run_dir in runs:
        lines, ok, bad, spent = run_lines(run_dir, args.repo)
        accepted += ok
        blocked += bad
        tokens += spent
        money = run_money(run_dir)
        total = [a + b for a, b in zip(total, money)]
        body.append(f"- **{run_dir.name}**: принято {ok}, забраковано {bad}, токенов {spent:,}{money_text(money)}")
        body.extend(lines)

    print(f"**Итого: принято {accepted}, забраковано {blocked}, токенов {tokens:,}{money_text(total)}**")
    if supervisor:
        print(f"**Порций оператора: {len(supervisor.get('batches', []))}. "
              f"Остановка: {supervisor.get('stopped')}**")
    print()
    print("\n".join(body))
    accounts = account_lines(args.out)
    if accounts:
        print("\n".join(accounts))
    final = final_lines(args.out)
    if final:
        print("\n".join(final))
    watchdog = args.out / "watchdog.jsonl"
    if watchdog.is_file():
        # Что сторож увидел и сделал: без этого утром подъём ночи неотличим от ровной ночи.
        import time
        print("\n## Сторож\n")
        for line in watchdog.read_text().splitlines():
            if not line.strip():
                continue
            entry = json.loads(line)
            stamp = time.strftime("%H:%M", time.localtime(entry.get("time", 0)))
            reason = f" (причина: {entry['причина']})" if entry.get("причина") else ""
            print(f"- {stamp} — {entry.get('увидел')} → {entry.get('сделал')}{reason}")
    if blocked:
        print("\nЗабракованное не потеряно: черновик каждой задачи лежит в архиве прогона "
              "и в git stash — смотреть по путям выше.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
