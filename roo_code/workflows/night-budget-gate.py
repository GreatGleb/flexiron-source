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


def learn_estimate(out, batch, plan, state, last, week):
    """Оценка порции автора `last["mode"]` по росту недели с её начала. Одна на оба режима.

    Общий лимит владельца в рост тоже попадает — оценка выходит с запасом, это в пользу лимита.
    Рост с вызовами супервизора (финалы, оператор — Opus при любом авторе) не учит ничего.
    """
    spent = week - last["week"]
    foreign = overhead_since(out, last["time"])
    if foreign:
        log(out, f"порция {batch}: оценку {last['mode']} не учу — рост "
                 f"{spent:.1f}% включает вызовы супервизора: {', '.join(foreign)}")
    else:
        old = state["estimate"][last["mode"]]
        floor = plan.get("estimate_floor_pct", 0.5)
        state["estimate"][last["mode"]] = round(max(floor, (old + spent) / 2), 2)
    last["week"] = None  # учтена; повторный вызов без порции не учится дважды


# ─── Режим аккаунтов ─────────────────────────────────────────────────────────────────────
# План `night-two-accounts-timer-plan.md`, решения владельца 2026-12-11:
# - два аккаунта Claude, Opus и автор, и приёмщик; DeepSeek в этом режиме нет вовсе;
# - первым всегда идёт первый аккаунт плана (€200): главное — не оставить его неиспользованным;
#   второй (€100) берёт порции, на которые у первого нет допуска;
# - у каждого своя ровная линия: `target_pct` недели к сроку — это доля НОЧИ, а не счётчика;
# - догон: если по темпу владельца видно, что свободное к сроку не съесть при скорости ночи,
#   допуск поднимается до всего, что владелец, судя по темпу, не потратит (не меньше `keep_pct`).
# Окно недели берётся из `resetsAt` замера, а не из дат плана — план годится для таймера навсегда.

WEEK = 7 * 86400
#: Порция дольше этого — значит ночь стояла (упала, ждала сторожа); рост за это время ночи не
#: приписываем: в нём может быть работа владельца за часы, а не минуты.
ATTRIBUTE_MAX_SECONDS = 3 * 3600
#: Сброс недели «тот же», если `resetsAt` сдвинулся меньше чем на час.
SAME_RESET_SECONDS = 3600


def same_reset(a, b):
    return a is not None and b is not None and abs(float(a) - float(b)) < SAME_RESET_SECONDS


def account_head(account, usage, ledger, now, plan):
    """Запас аккаунта на порцию в процентах недели и пояснение. Чистая функция.

    `usage` — замер {week, five, week_reset}; `ledger` — {night}: сколько этой недели потратила ночь.
    """
    reset = float(usage["week_reset"])
    start = reset - WEEK
    deadline = reset - 3600 * plan.get("deadline_hours", 2)
    if now >= deadline:
        return 0.0, "срок аккаунта прошёл — до сброса не трогаем"
    total = usage["week"]
    night = min(ledger.get("night", 0.0), total)
    owner = total - night
    keep = account.get("keep_pct", 0.0)
    hours_left = (deadline - now) / 3600
    hours_gone = max(1.0, (now - start) / 3600)
    owner_future = max(keep, owner / hours_gone * hours_left)
    lead = 60 * plan.get("lead_minutes", 0)
    share = min(1.0, max(0.0, (now + lead - start) / (deadline - start)))
    paced = account["target_pct"] * share
    if account.get("catch_up"):
        free = 100 - total - owner_future
        rate = max(account.get("rate_floor", 0.2), ledger.get("rate", account.get("rate", 1.0)))
        need = free / rate * account.get("safety", 1.5)
        if free > 0 and need >= hours_left:
            return (100 - owner_future) - total, (f"догон: свободно {free:.1f}%, нужно {need:.0f} ч "
                                                   f"при {rate:.2f}%/ч, до срока {hours_left:.0f} ч")
    head = min(paced - night, (100 - keep) - total)
    return head, f"линия {paced:.1f}% ночи, ночь {night:.1f}%, владелец {owner:.1f}%"


def choose_account(accounts, heads, estimate, five_ok):
    """Первый по порядку плана, у кого запас на порцию и не исчерпано пятичасовое окно."""
    for account in accounts:
        name = account["name"]
        if name in heads and five_ok.get(name) and heads[name] >= estimate[name]:
            return name
    return None


def probe_account(account):
    fake = os.environ.get("FLEXIRON_GATE_PROBE")
    if fake:
        data = json.loads(Path(fake).read_text())
        if account["name"] not in data:
            raise RuntimeError(f"в подмене нет аккаунта {account['name']}")
        return data[account["name"]]
    return probe(str(Path(account["binary"]).expanduser()))


def attribute(ledger, usages, now):
    """Рост недели аккаунта с начала его открытой порции — ночи: в долю `night` и в скорость `rate`.

    Открытая порция хранится по аккаунту (`ledger["open"]`), а не одна на книгу: если замер
    аккаунта не удался, его порция ждёт следующего замера, и выбор другого аккаунта её не
    затирает. Иначе её рост лёг бы на владельца и раздул бы допуск ночи.
    """
    said = []
    opened = ledger.setdefault("open", {})
    for name in [n for n in opened if n in usages]:
        last = opened.pop(name)
        usage = usages[name]
        book = ledger["accounts"].setdefault(name, {})
        if not same_reset(last.get("week_reset"), usage.get("week_reset")):
            continue
        seconds = now - last["time"]
        spent = max(0.0, usage["week"] - last["week"])
        if seconds > ATTRIBUTE_MAX_SECONDS:
            said.append(f"{name}: порция шла {seconds / 3600:.1f} ч — рост {spent:.1f}% ночи не приписан")
            continue
        book["night"] = book.get("night", 0.0) + spent
        if seconds >= 600 and spent > 0:
            measured = spent / (seconds / 3600)
            book["rate"] = round((book.get("rate", measured) + measured) / 2, 3)
        said.append(f"{name}: ночь +{spent:.1f}%")
    return "; ".join(said)


def run_accounts(args, plan):
    accounts = plan["accounts"]
    ledger_path = Path(plan.get("ledger", args.out / "accounts-ledger.json")).expanduser()
    ledger = json.loads(ledger_path.read_text()) if ledger_path.is_file() else {"accounts": {}}
    state_path = args.out / "budget-gate.json"
    state = json.loads(state_path.read_text()) if state_path.is_file() else {
        "estimate": dict(plan["estimate_pct"]), "history": []}
    started = time.time()

    while True:
        now = time.time()
        left = args.minutes_left - (now - started) / 60
        if left < plan.get("min_minutes", 25):
            print(f"до конца ночи {left:.0f} мин — порцию не начать")
            return 3
        usages = {}
        for account in accounts:
            try:
                usages[account["name"]] = probe_account(account)
            except (OSError, RuntimeError, subprocess.SubprocessError, ValueError, KeyError) as error:
                log(args.out, f"порция {args.batch}: замер {account['name']} не удался: {error}")
        said = attribute(ledger, usages, now)
        if said:
            log(args.out, f"порция {args.batch}: {said}")
        last = state["history"][-1] if state["history"] else None
        if last and last.get("week") is not None and last["mode"] in usages and same_reset(
                last.get("week_reset"), usages[last["mode"]].get("week_reset")):
            learn_estimate(args.out, args.batch, plan, state, last, usages[last["mode"]]["week"])
        heads, notes, five_ok = {}, [], {}
        for account in accounts:
            name = account["name"]
            if name not in usages:
                continue
            usage = usages[name]
            book = ledger["accounts"].setdefault(name, {})
            if not same_reset(book.get("week_reset"), usage.get("week_reset")):
                # Новая неделя аккаунта (или первый запуск): доля ночи с нуля, скорость сохраняется.
                book.update({"week_reset": usage.get("week_reset"), "night": 0.0})
            seen = state.setdefault("seen", {}).setdefault(name, {"first": usage["week"]})
            seen.update({"last": usage["week"], "night": book.get("night", 0.0), "rate": book.get("rate")})
            heads[name], why = account_head(account, usage, book, now, plan)
            five_ok[name] = usage.get("five", 0) < plan.get("five_hour_max_pct", 95)
            notes.append(f"{name}: неделя {usage['week']:.0f}%, 5ч {usage.get('five', 0):.0f}%, "
                         f"запас {heads[name]:.1f}% / оценка {state['estimate'][name]}% — {why}")
        mode = choose_account(accounts, heads, state["estimate"], five_ok)
        note = "; ".join(notes) or "ни один аккаунт не замерен"
        ledger_path.parent.mkdir(parents=True, exist_ok=True)
        if mode is None:
            ledger_path.write_text(json.dumps(ledger, ensure_ascii=False, indent=2))
            state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2))
            log(args.out, f"порция {args.batch}: жду — {note}")
            time.sleep(WAIT_SECONDS)
            continue
        account = next(a for a in accounts if a["name"] == mode)
        source = Path(account["routing"]).expanduser()
        temporary = args.routing.with_name(args.routing.name + ".gate")
        temporary.write_text(source.read_text())
        temporary.replace(args.routing)
        usage = usages[mode]
        ledger.setdefault("open", {})[mode] = {"time": now, "week": usage["week"],
                                               "week_reset": usage.get("week_reset")}
        ledger_path.write_text(json.dumps(ledger, ensure_ascii=False, indent=2))
        state["history"].append({"batch": args.batch, "time": now, "mode": mode,
                                 "week": usage["week"], "week_reset": usage.get("week_reset")})
        state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2))
        log(args.out, f"порция {args.batch}: автор {mode}; {note}")
        print(f"автор {mode}")
        return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--routing", type=Path, required=True)
    parser.add_argument("--batch", type=int, required=True)
    parser.add_argument("--minutes-left", type=float, required=True)
    args = parser.parse_args()

    plan = json.loads((args.out / "budget-plan.json").read_text())
    if "accounts" in plan:
        return run_accounts(args, plan)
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
                learn_estimate(args.out, args.batch, plan, state, last, usage["week"])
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
