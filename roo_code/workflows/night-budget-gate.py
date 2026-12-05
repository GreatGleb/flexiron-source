#!/usr/bin/env python3
"""Привратник порции: кто пишет следующую порцию — Claude или DeepSeek — по недельному лимиту.

Зовёт его супервизор перед каждой порцией (`--gate`). Привратник:
1. меряет лимит счётчиком самого Claude: короткий вызов CLI печатает `rate_limit_event`
   с долей недельного и пятичасового окна (замер 2026-12-03: 0.77 недели, сброс в 04:00);
2. находит фазу ночи по плану `<каталог ночи>/budget-plan.json` и считает, сколько процентов
   недели к этому часу уже можно было потратить («допуск»);
3. выбирает маршрутизацию и переписывает файл, который ядро прочтёт на эту порцию.

Правило владельца (2026-12-03): лимит тратится равномерно — к каждому часу не больше
допуска, а не «весь запас фазы сразу». Хватает допуска на порцию Claude — пишет Claude; не
хватает — DeepSeek, если не пик; в пик — ждать, пока допуск подрастёт: порция, начатая без
лимита, пропадёт зря. Фаза с `prefer: claude-only` DeepSeek не берёт вовсе — ждёт допуска на
Claude. Фаза с `prefer: deepseek` наоборот: DeepSeek, а Claude — только в пик
и только в пределах допуска.

Оценка порции учится на замерах: доля недели после порции минус доля до неё. Но только
когда этот рост — дело автора порции: между двумя вызовами привратника супервизор сам
зовёт Opus — финальную приёмку задачи плана и оператора. Их расход ложился на автора
порции, и ночь 2026-12-04-2050 приписала DeepSeek-порции 3.2% финалов Opus: оценка
DeepSeek выросла 0.7 → 1.93, и ночь простояла восемь часов с положительным запасом.

Выход: 0 — начинать, 3 — до конца ночи порцию не начать (причина последней строкой).
"""

import argparse
from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
import deepseek_tariff as tariff  # noqa: E402
from headless_backends import ClaudeBackend  # noqa: E402

WAIT_SECONDS = float(os.environ.get("FLEXIRON_GATE_WAIT", "600"))
PROBE_FAIL_LIMIT = 3


def log(out, text):
    with (out / "budget-gate.log").open("a") as stream:
        stream.write(f"{datetime.now():%F %T} {text}\n")


def probe(binary):
    """Доли недельного и пятичасового окна в процентах — из `rate_limit_event` CLI.

    Подмена для тестов — FLEXIRON_GATE_PROBE: файл с готовым JSON {week, five}.
    """
    fake = os.environ.get("FLEXIRON_GATE_PROBE")
    if fake:
        return json.loads(Path(fake).read_text())
    with tempfile.TemporaryDirectory() as cwd:
        printed = subprocess.run(
            [binary, "-p", "Ответь одним словом: ок", "--model", "haiku", "--output-format",
             "stream-json", "--verbose", "--max-turns", "1"],
            cwd=cwd, capture_output=True, text=True, timeout=180, stdin=subprocess.DEVNULL).stdout
    for line in printed.splitlines():
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        if event.get("type") != "rate_limit_event":
            continue
        info = event["rate_limit_info"]
        windows = info.get("unifiedWindows") or {}
        week = windows.get("seven_day") or (info if info.get("rateLimitType") == "seven_day" else None)
        if not week:
            continue
        five = windows.get("five_hour") or {}
        return {"week": 100 * float(week["utilization"]), "week_reset": week.get("resetsAt"),
                "five": 100 * float(five.get("utilization", 0)), "five_reset": five.get("resetsAt")}
    raise RuntimeError("в выводе CLI нет rate_limit_event с недельным окном")


def moment(text):
    return datetime.fromisoformat(text).timestamp()


def phase_at(plan, now):
    for phase in plan["phases"]:
        if moment(phase["start"]) <= now < moment(phase["end"]):
            return phase
    return None


def allowance(phase, base, base_time, now):
    """Сколько процентов недели к этой минуте разрешено израсходовать всего."""
    cap = phase["cap"]
    target = cap["abs"] if "abs" in cap else base + cap["add"]
    if not phase.get("pace"):
        return target
    end = moment(phase["end"])
    share = min(1.0, max(0.0, (now - base_time) / max(1.0, end - base_time)))
    return base + (target - base) * share


#: Вызовы Claude, которые супервизор делает сам между порциями (`night-supervisor.py`:
#: `call_final` → `final-<задача>-<попытка>-review.json`, оператор → `operator-<N>.json`).
OVERHEAD = ("final-*-review.json", "operator-*.json")


def overhead_since(out, moment):
    """Файлы вызовов Claude супервизора, завершённых после `moment` (время прошлой порции)."""
    return sorted(path.name for pattern in OVERHEAD for path in out.glob(pattern)
                  if path.stat().st_mtime > moment)


def choose(phase, head, five_ok, peak, estimate):
    claude_ok = five_ok and head >= estimate["claude"]
    deepseek_ok = five_ok and not peak and head >= estimate["deepseek"]
    if phase.get("prefer") == "claude-only":
        # Решение владельца 2026-12-03, 22:40: порция DeepSeek съела ~3% недели на приёмках
        # своих раундов доработки и ничего не сдала — дешевле подождать допуск на Opus.
        return "claude" if claude_ok else None
    if phase.get("prefer", "claude") == "claude":
        return "claude" if claude_ok else "deepseek" if deepseek_ok else None
    return "deepseek" if deepseek_ok else "claude" if peak and claude_ok else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--routing", type=Path, required=True)
    parser.add_argument("--batch", type=int, required=True)
    parser.add_argument("--minutes-left", type=float, required=True)
    args = parser.parse_args()

    plan = json.loads((args.out / "budget-plan.json").read_text())
    state_path = args.out / "budget-gate.json"
    state = json.loads(state_path.read_text()) if state_path.is_file() else {
        "estimate": dict(plan["estimate_pct"]), "bases": {}, "history": []}
    binary = ClaudeBackend({}).binary
    started = time.time()
    failures = 0

    while True:
        now = time.time()
        left = args.minutes_left - (now - started) / 60
        if left < plan.get("min_minutes", 25):
            print(f"до конца ночи {left:.0f} мин — порцию не начать")
            return 3
        phase = phase_at(plan, now)
        if phase is None:
            print("время вне фаз плана — ночь кончена")
            return 3
        peak = tariff.peak(tariff.utc_now())
        try:
            usage = probe(binary)
            failures = 0
        except (OSError, RuntimeError, subprocess.SubprocessError, ValueError, KeyError) as error:
            failures += 1
            log(args.out, f"порция {args.batch}: замер не удался ({failures}): {error}")
            if failures >= PROBE_FAIL_LIMIT and not peak:
                # Без счётчика Claude не берём совсем: DeepSeek пишет, приёмка — та же,
                # её доля мала, а ночь не стоит из-за сбоя замера.
                mode, usage = "deepseek", None
            else:
                time.sleep(min(WAIT_SECONDS, 120))
                continue
        else:
            last = state["history"][-1] if state["history"] else None
            if last and last.get("week_reset") == usage.get("week_reset") and last.get("week") is not None:
                # Сколько съела прошлая порция; общий лимит владельца сюда тоже попадает —
                # оценка выходит с запасом, это в пользу лимита.
                spent = usage["week"] - last["week"]
                foreign = overhead_since(args.out, last["time"])
                if foreign:
                    # Рост недели не только автора: финалы и оператор — Opus при любом авторе.
                    log(args.out, f"порция {args.batch}: оценку {last['mode']} не учу — рост "
                                  f"{spent:.1f}% включает вызовы супервизора: {', '.join(foreign)}")
                else:
                    old = state["estimate"][last["mode"]]
                    floor = plan.get("estimate_floor_pct", 0.5)
                    state["estimate"][last["mode"]] = round(max(floor, (old + spent) / 2), 2)
                last["week"] = None  # учтена; повторный вызов без порции не учится дважды
            key = phase["name"]
            if key not in state["bases"]:
                state["bases"][key] = {"week": usage["week"], "time": now}
            base = state["bases"][key]
            # Допуск — на конец ближайшего окна вперёд (`lead_minutes`), иначе первая порция
            # фазы ждала бы час, пока равномерный допуск дорастёт до одной порции.
            allowed = allowance(phase, base["week"], base["time"], now + 60 * plan.get("lead_minutes", 0))
            head = allowed - usage["week"]
            five_ok = usage["five"] < plan.get("five_hour_max_pct", 95)
            mode = choose(phase, head, five_ok, peak, state["estimate"])
            note = (f"фаза «{key}», неделя {usage['week']:.0f}%, допуск {allowed:.1f}%, запас {head:.1f}%, "
                    f"5ч {usage['five']:.0f}%, пик {'да' if peak else 'нет'}, оценка порции "
                    f"Claude {state['estimate']['claude']}% / DeepSeek {state['estimate']['deepseek']}%")
            if mode is None:
                state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2))
                log(args.out, f"порция {args.batch}: жду — {note}")
                time.sleep(WAIT_SECONDS)
                continue
        source = Path(plan["routing"][mode]).expanduser()
        temporary = args.routing.with_name(args.routing.name + ".gate")
        temporary.write_text(source.read_text())
        temporary.replace(args.routing)
        state["history"].append({"batch": args.batch, "time": now, "mode": mode,
                                 "week": usage and usage["week"], "week_reset": usage and usage.get("week_reset")})
        state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2))
        said = f"автор {mode}" + (f"; {note}" if usage else "; без замера лимита")
        log(args.out, f"порция {args.batch}: {said}")
        print(said)
        return 0


if __name__ == "__main__":
    sys.exit(main())
