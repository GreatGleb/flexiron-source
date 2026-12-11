"""Супервизор ночи: держит прогон занятым, пока есть время и лимит.

Ядро (`codex-night.py`) проходит одну очередь и заканчивается. Ночь кончалась вместе с
ней: восемь задач — полтора часа, дальше тишина до утра. Супервизор замыкает цикл —
очередь опустела, зовём оператора нарезать следующую порцию по планам, гоним, повторяем.

Чего супервизор НЕ делает: не трогает границы задач, не коммитит сам, не мержит и не
пушит. Всё это остаётся в ядре и в политике прогона; здесь только «чем занять ночь».
"""

import argparse
import json
import os
import re
import subprocess
import sys
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from headless_backends import ClaudeBackend, load_routing  # noqa: E402

RUNNER = HERE / "codex-night.py"


def rejection_note(stderr, queue):
    """Отказ preflight — в виде, из которого оператор может исправить очередь.

    Ядро отвергает очередь целиком и называет правило, но не всегда виновника:
    «Некорректный id задачи» не говорит, какой. Поэтому рядом кладём id самой
    отвергнутой очереди — ночью 2026-09-25/26 порция из пяти годных задач ушла за
    четыре заглавные буквы в одном id, и оператор, не узнав причины, выдал то же снова.
    """
    ids = ", ".join(str(t.get("id")) for t in queue.get("tasks", []) if isinstance(t, dict))
    return ("\nПРЕДЫДУЩАЯ ОЧЕРЕДЬ ОТВЕРГНУТА ЦЕЛИКОМ на preflight — ни одна задача из неё не "
            "запускалась. Ответ ядра:\n" + (stderr.strip()[-2000:] or "(ядро не объяснило)")
            + "\nid в отвергнутой очереди: " + (ids or "нет") + "\n"
            "Найди в своей очереди то, на что указывает эта ошибка, и исправь именно это, "
            "прежде чем отдавать ответ. Очередь с той же ошибкой будет отвергнута снова "
            "и сожжёт ещё одну порцию.\n")


def blocked_note(blocked):
    """Задачи, которые ядро забраковало этой ночью, с причинами браковки.

    Их id уже в списке сделанного, но оператор повторял саму ФОРМУ неудачной задачи
    под другим id. Причина браковки — единственное, что говорит, что в форме не так.
    """
    if not blocked:
        return ""
    lines = [f"- {b['task']} ({b.get('phase', '?')}): {str(b.get('reason', '')).strip()[:300]}"
             for b in blocked[-10:]]
    return ("\nЗАБРАКОВАНО ядром этой ночью — прочитай причины и не выдавай задач, которые "
            "упадут так же; если задача нужна, измени в ней то, на что указывает причина:\n"
            + "\n".join(lines) + "\n")


def opus_binary(args):
    """CLI для оператора и финальной приёмки.

    Флаг `--operator-binary`, если задан. Иначе — бинарь текущей маршрутизации ночи, роль
    `review`, а если приёмщик не Claude — `work`; так же выбирает свою сессию сторож
    (`night-watchdog.py` `ask_claude`). В режиме аккаунтов маршрутизацию перед каждой порцией
    переписывает привратник, и оператор с финалом должны идти на тот же аккаунт. Иначе при исчерпанном первом аккаунте ночь стояла бы на
    вызове оператора, хотя у второго запас есть (план night-two-accounts-timer-plan.md).
    """
    if args.operator_binary:
        return args.operator_binary
    try:
        routing = json.loads(Path(args.routing).read_text())
    except (OSError, ValueError):
        return None
    for role in ("review", "work"):
        entry = routing.get(role) or {}
        if entry.get("backend") == "claude" and entry.get("binary"):
            return entry["binary"]
    return None


def call_operator(root, prompt, model, binary, out_dir, index, done_ids, feedback="", in_work=(),
                  on_start=None):
    """Одна read-only сессия оператора: вернуть очередь задач JSON-ом."""
    history = ("\nУЖЕ СДЕЛАНО этой ночью — не предлагай снова и не переделывай: "
               + (", ".join(sorted(done_ids)) if done_ids else "ничего") + "\n")
    if in_work:
        history += ("В РАБОТЕ прямо сейчас — порция ещё идёт, их коммиты появятся после твоего ответа. "
                    "Не предлагай их и не бери задач с теми же файлами: "
                    + ", ".join(sorted(in_work)) + "\n")
    prefix = out_dir / f"operator-{index}"
    backend = ClaudeBackend({"model": model, **({"binary": binary} if binary else {})})
    # Оператор читает checkout, а не каталог, из которого его запустили.
    argv = backend.build("review", root, out_dir, prefix.with_suffix(".json"))
    full_prompt = prompt + history + feedback
    # Что именно оператору сказали — утром это первое, что хочется увидеть.
    prefix.with_suffix(".prompt.txt").write_text(full_prompt)
    with prefix.with_suffix(".stdout.log").open("wb") as out, prefix.with_suffix(".stderr.log").open("wb") as err:
        proc = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=out, stderr=err, cwd=root)
        if on_start:
            on_start(proc)
        proc.communicate(full_prompt.encode())
        if proc.returncode:
            raise subprocess.CalledProcessError(proc.returncode, argv)
    backend.finalize("review", prefix, prefix.with_suffix(".json"))
    queue = json.loads(prefix.with_suffix(".json").read_text())
    spent = backend.tokens(prefix)
    if not isinstance(queue, dict) or not queue.get("tasks"):
        raise ValueError("Оператор вернул пустую очередь")
    path = out_dir / f"queue-{index}.json"
    path.write_text(json.dumps(queue, ensure_ascii=False, indent=2))
    return path, queue, spent


def measure(out_dir):
    """Фактический расход всей ночи по логам: вызовы оператора плюс вызовы ядра.

    Первый прогон показал, чем плоха вера в чужое число: ядро писало в state расход,
    снятый ПЕРЕД задачей, и супервизор начинал лишнюю порцию сверх потолка владельца.
    """
    total = 0
    for path in sorted(out_dir.rglob("*.stdout.log")):
        if not re.fullmatch(r".*-(?:work|review)(?:-retry-\d+)?\.stdout\.log|operator-\d+(?:-discarded)?\.stdout\.log",
                            path.name):
            continue
        try:
            usage = json.loads(path.read_text()).get("modelUsage") or {}
        except (OSError, json.JSONDecodeError):
            continue
        total += sum(int(m.get("inputTokens", 0)) + int(m.get("outputTokens", 0))
                     + int(m.get("cacheCreationInputTokens", 0)) for m in usage.values())
    return total


def runner(args_list):
    return subprocess.run([sys.executable, str(RUNNER), *args_list], capture_output=True, text=True)


# Как часто супервизор заглядывает в журнал ядра, не пора ли звать следующего оператора.
EARLY_POLL_SECONDS = float(os.environ.get("NIGHT_EARLY_POLL_SECONDS", "5"))


def portion_handed_out(run_dir, max_tasks):
    """Ядро раздало авторам всё, что раздаст в этой порции: id задач в работе, иначе None.

    Дальше порция только дописывается и принимается, новых задач она не возьмёт — самое
    время звать оператора следующей. Признак по журналу ядра: каждая нерешённая задача
    уже побывала в событии `batch`, либо роздано `max_tasks`. Журнал дописывается на
    ходу, поэтому оборванная последняя строка — не ошибка, а «ещё не записано».
    """
    try:
        lines = (run_dir / "journal.jsonl").read_text().splitlines()
    except OSError:
        return None
    started, last = set(), None
    for line in lines:
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        last = event
        if event.get("event") == "batch":
            started.update(event.get("batch") or [])
    if last is None or not started:
        return None
    pending = set(last.get("pending", []))
    if pending <= started or len(started) >= max_tasks:
        return sorted(pending & started)
    return None


class EarlyOperator:
    """Оператор следующей порции, позванный, пока текущая ещё идёт.

    Замер ночей 2026-09-28: вызов оператора — 8–16 мин, за ночь 42–46 мин, и всё это
    время оба автора стоят. Здесь он режет порцию N+1, пока авторы дописывают хвост
    порции N. Очередь, собранная на устаревших сведениях, не берётся: браковка после
    вызова — зовём заново, чтобы причина дошла до оператора; сделанные тем временем
    задачи из очереди выбрасываются.
    """

    def __init__(self, run_dir, max_tasks, call):
        self.run_dir, self.max_tasks, self.call = run_dir, max_tasks, call
        self.stop = threading.Event()
        self.proc = None
        self.launched = False
        self.seen_blocked = set()
        self.result = self.error = None
        self.thread = threading.Thread(target=self.watch, daemon=True)
        self.thread.start()

    def watch(self):
        while not self.stop.is_set():
            in_work = portion_handed_out(self.run_dir, self.max_tasks)
            if in_work is not None:
                break
            self.stop.wait(EARLY_POLL_SECONDS)
        else:
            return
        state = json.loads((self.run_dir / "state.json").read_text())
        self.seen_blocked = {b["task"] for b in state.get("blocked", [])}
        self.launched = True
        try:
            self.result = self.call(state, in_work, self.started)
        except (subprocess.CalledProcessError, ValueError, RuntimeError, json.JSONDecodeError, OSError) as error:
            self.error = error

    def started(self, proc):
        self.proc = proc

    def core_done(self):
        """Порция кончилась: не начатый вызов уже не нужен, начатый пусть доработает."""
        self.stop.set()
        if not self.launched:
            self.thread.join()

    def cancel(self):
        self.stop.set()
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
        self.thread.join(timeout=30)

    def take(self, run_state, done_ids):
        """Готовая очередь или (None, почему не годится)."""
        self.thread.join()
        if not self.launched:
            return None, "порция кончилась раньше, чем была роздана"
        if self.error is not None:
            return None, f"вызов не удался: {self.error}"
        fresh = sorted({b["task"] for b in run_state.get("blocked", [])} - self.seen_blocked)
        if fresh:
            return None, "после вызова забракованы: " + ", ".join(fresh)
        path, queue, spent = self.result
        tasks = [t for t in queue["tasks"] if t.get("id") not in done_ids]
        if not tasks:
            return None, "все задачи очереди сделаны, пока оператор думал"
        if len(tasks) < len(queue["tasks"]):
            queue = {**queue, "tasks": tasks}
            path.write_text(json.dumps(queue, ensure_ascii=False, indent=2))
        return (path, queue, spent), None


def discard_operator(out_dir, index):
    """Файлы отброшенного вызова — в сторону: номер нужен следующему, расход остаётся в счёте."""
    for path in [*out_dir.glob(f"operator-{index}.*"), out_dir / f"queue-{index}.json"]:
        if path.exists():
            head, _, tail = path.name.partition(".")
            path.rename(path.with_name(f"{head}-discarded.{tail}"))


# Параметры ночи, которые продолжение берёт из `night.json`, а не из командной строки:
# сторож поднимает ночь, не зная, с какими флагами её запускал владелец.
NIGHT_PARAMS = ("workspace", "routing", "operator_prompt", "token_budget", "operator_model",
                "operator_binary", "max_tasks", "parallel", "max_batches", "idle_limit", "finish_minutes",
                "gate", "stage_queue", "recut_hours", "final_review", "final_model")
PATH_PARAMS = ("workspace", "routing", "operator_prompt", "gate", "stage_queue")


# Режим этапа (план «ночь без Опуса», П3). Замер ночи 2026-12-03-2002: оператор звался перед
# каждой порцией — 10 вызовов по 0.14–0.30 млн токенов лимита, ~17% расхода ночи, по 7–11
# минут каждый, — и всякий раз заново читал план, чтобы отрезать одну-две задачи. Здесь он
# режет весь оставшийся этап ОДИН раз, в файл вне checkout; порции набирает супервизор по
# готовности depends_on, а сделанное узнаёт по коммитам `night: <id>` — так очередь переживает
# ночи. Перерезка — по прогрессу, а не по часам ночи (решение владельца 2026-12-04): задачи
# устаревают от кода, написанного после нарезки. Поводы: (1) закрыта задача плана целиком —
# звенья следующей опираются на только что написанный код; (2) прошло `--recut-hours` (6) с
# прошлой нарезки — страховка на длинную задачу плана; (3) из-за браковок не осталось готовых.
STAGE_CUT = """
РЕЖИМ ЭТАПА. Сейчас ты режешь ВЕСЬ оставшийся этап одной очередью, а не порцию: правила о размере
порции и «если доступна одна — дай одну» не действуют. Порции ночи набирает супервизор из твоей
очереди по готовности depends_on, поэтому порядок плана выражай ТОЛЬКО через depends_on: каждая
задача называет все задачи этой очереди, без которых её нельзя начинать. Уже закоммиченные задачи
(по git log) в очередь не включай и в depends_on не называй. Задача будет запущена через часы или
дни после нарезки: называй места в коде функциями и токенами, а не номерами строк, и не описывай
код, который появится после предыдущих задач, подробнее, чем это делает план.
У каждой задачи — поле "plan_task": номер задачи плана, звеном которой она является, строкой
("5", "8"). Когда приняты все звенья задачи плана, супервизор перерезает этап по свежему коду.
"""
STAGE_RECUT = """
ПЕРЕРЕЗКА ЭТАПА: {reason}. Верни НОВУЮ оставшуюся очередь этапа целиком, в режиме этапа. Код ушёл
вперёд с прошлой нарезки: перечитай то, на что опираются оставшиеся задачи, и поправь их тексты
по коду, который есть сейчас. Забракованные задачи (если причины есть выше) — заново, НОВЫМИ id, с
разделом «Прошлые браковки»; задачи, которые от них зависели, — с depends_on на новые id. id
забракованных задач повторять нельзя: такие задачи будут выброшены.
Оставшаяся очередь этапа (ещё не закоммиченные задачи):
"""
BLOCKED_REASON = "готовых к запуску задач не осталось — всё упирается в забракованные"


def closed_plan_tasks(tasks, committed):
    """Задачи плана, все звенья которых в очереди этапа приняты."""
    groups = {}
    for task in tasks:
        if task.get("plan_task"):
            groups.setdefault(str(task["plan_task"]), []).append(task["id"])
    return sorted(plan for plan, ids in groups.items() if set(ids) <= committed)


def progress_reason(stage, committed, hours, now, closed_trigger=True):
    """Повод перерезать этап по прогрессу или None. С финальной приёмкой повод «закрыта задача
    плана» даёт она сама — после приёмки, а не после последнего звена."""
    closed = [p for p in closed_plan_tasks(stage["tasks"], committed)
              if p not in stage.get("closed_seen", [])] if closed_trigger else []
    if closed:
        return "закрыта задача плана " + ", ".join(closed)
    if hours and now - stage.get("cut_at", now) >= hours * 3600:
        return f"прошло {hours:g} ч с прошлой нарезки"
    return None


def committed_ids(root):
    """id задач, принятых на этой ветке: ядро коммитит каждую как `night: <id>`."""
    log = subprocess.check_output(["git", "-C", str(root), "log", "--format=%s", "HEAD"], text=True)
    return {line[len("night: "):].strip() for line in log.splitlines() if line.startswith("night: ")}


def stage_blocked_path(stage_path):
    return stage_path.with_name(stage_path.name + ".blocked.jsonl")


def stage_blocked(stage_path):
    path = stage_blocked_path(stage_path)
    if not path.is_file():
        return []
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def note_stage_blocked(stage_path, items, version):
    """Браковки — рядом с очередью этапа, а не только в ночи: следующая ночь не возьмёт их снова."""
    known = {b["task"] for b in stage_blocked(stage_path)}
    with stage_blocked_path(stage_path).open("a") as stream:
        for item in items:
            if item["task"] not in known:
                known.add(item["task"])
                stream.write(json.dumps({**item, "version": version}, ensure_ascii=False) + "\n")


# П2 (решение владельца 2026-12-04): звенья принимает DeepSeek, а задачу плана целиком — Opus,
# один раз, когда приняты все её звенья. Брак Opus — звено доработки с его находками; два брака
# на задачу плана — она и всё, что от неё зависит, ждут владельца.
FINAL_REJECT_LIMIT = 2
FINAL_REVIEW = """Ты — финальная приёмка ЗАДАЧИ ПЛАНА {plan} целиком. Её звенья уже приняты по одному
приёмщиком DeepSeek; твоя приёмка — единственная, которую делает Opus, поэтому смотри то, что
пропускает приёмка по звеньям: выполнена ли задача плана ЦЕЛИКОМ (все пункты, критерии,
«Инверсия»), не противоречат ли звенья друг другу, не ослаблены ли тесты, говорят ли документы
домена правду о коде (коды отказа, ссылки `файл:строка`). Ничего не меняй — только читай.
Правила этапа и путь к плану — в промпте оператора в конце.

Коммиты звеньев по порядку (полный дифф — `git show <коммит>`): {commits}
=== Звенья, как их нарезал оператор ===
{links}
=== Дифф звеньев ===
{diff}
Находки уйдут автору звеном доработки; его примет DeepSeek, затем задачу плана снова посмотришь
ты. Каждая находка — с доказательством из диффа или исходников; стиль и то, чего план не требует, —
не находки. status=done — задача плана принята, findings пуст.
"""
FINAL_DIFF_LIMIT = 120_000


def plan_slug(plan):
    return re.sub(r"[^a-z0-9]+", "-", str(plan).lower()).strip("-") or "x"


def ledger_path(stage_path):
    return stage_path.with_name(stage_path.name + ".plans.json")


def load_ledger(stage_path):
    path = ledger_path(stage_path)
    return json.loads(path.read_text()) if path.is_file() else {}


def save_ledger(stage_path, ledger):
    ledger_path(stage_path).write_text(json.dumps(ledger, ensure_ascii=False, indent=2))


def remember_links(stage_path, tasks):
    """Звенья каждой задачи плана — за все нарезки: перерезка выбрасывает принятые из очереди,
    а финальной приёмке нужен дифф всех звеньев."""
    ledger = load_ledger(stage_path)
    for task in tasks:
        if task.get("plan_task"):
            entry = ledger.setdefault(str(task["plan_task"]), {"links": {}, "status": "open",
                                                              "rejections": 0, "errors": 0})
            entry["links"][task["id"]] = task
    save_ledger(stage_path, ledger)
    return ledger


def held_links(ledger):
    """{id звена: задача плана} — звенья, на которые другим задачам плана опираться рано.

    Не принята финально — зависящие из других задач плана ждут; ушла владельцу — ждут всегда
    (метка `__owner__` не совпадёт ни с одной задачей плана)."""
    held = {}
    for plan, entry in ledger.items():
        if entry["status"] != "accepted":
            mark = "__owner__" if entry["status"] == "owner" else plan
            held.update({link: mark for link in entry["links"]})
    return held


def next_portion(tasks, committed, blocked, size, held=None):
    """До `size` задач, готовых к запуску, в порядке очереди этапа.

    Готова — каждая зависимость закоммичена или уже взята в эту порцию раньше неё (цепочка:
    ядро не начнёт зависимую, пока не принята предшественница). Звено из `held` — чужой задачи
    плана без финальной приёмки — зависимость не закрывает, даже закоммиченное. Зависимости от закоммиченных
    из depends_on убираются: ядро отвергает очередь, где depends_on называет id вне неё.
    """
    picked, ids = [], set()
    for task in tasks:
        if len(picked) >= size:
            break
        if task["id"] in committed or task["id"] in blocked:
            continue
        deps = set(task.get("depends_on", []))
        own = str(task.get("plan_task", ""))
        waiting = {d for d in deps if (held or {}).get(d) not in (None, own)}
        unmet = (deps - committed) | waiting
        if unmet <= ids:
            picked.append({**task, "depends_on": sorted(unmet)})
            ids.add(task["id"])
    return picked


def pass_gate(gate, out, routing, index, minutes_left):
    """Привратник порции: решает, кто пишет следующую порцию, и вправе подождать.

    Скрипт сам переписывает файл маршрутизации (ядро читает его заново на каждую порцию)
    и возвращает: 0 — порцию начинать, 3 — ночь кончать (причина в последней строке
    stdout), иное — сбой. Сбой привратника ночь ЗАКАНЧИВАЕТ: он стережёт лимит владельца,
    и порция без него может съесть то, что владелец оставил себе.
    """
    result = subprocess.run([sys.executable, str(gate), "--out", str(out), "--routing", str(routing),
                             "--batch", str(index), "--minutes-left", f"{minutes_left:.1f}"],
                            capture_output=True, text=True)
    lines = result.stdout.strip().splitlines()
    return result.returncode, (lines[-1] if lines else result.stderr.strip()[-400:])


def number(path):
    match = re.fullmatch(r"(?:run|queue|operator)-(\d+)(?:\..*)?", path.name)
    return int(match.group(1)) if match else 0


def night_so_far(out):
    """Что ночь уже сделала — для продолжения в том же каталоге.

    Сделанное и забракованное собираются по `state.json` всех прогонов, а не по памяти
    упавшего супервизора: её нет. Номер следующей порции — после самого большого из уже
    занятых, иначе ядро откажется писать в существующий `run-N`.
    """
    report = json.loads((out / "supervisor.json").read_text()) if (out / "supervisor.json").is_file() else {}
    report = {"batches": report.get("batches", []), "stopped": None, "resumes": report.get("resumes", [])}
    done, blocked, seen = set(), [], set()
    recorded = {b["batch"] for b in report["batches"]}
    for path in sorted(out.glob("run-*/state.json"), key=lambda p: number(p.parent)):
        state = json.loads(path.read_text())
        done.update(c["task"] for c in state["completed"])
        if number(path.parent) and number(path.parent) not in recorded:
            # Супервизор умер, пока ядро гнало эту порцию, и итога не записал: ядро её
            # дописало само. Без этой строки принятые задачи порции исчезли бы из отчёта
            # ночи, хотя их коммиты в ветке (живая проба сторожа, 2026-09-27).
            report["batches"].append({
                "batch": number(path.parent), "completed": len(state["completed"]),
                "tasks": [c["task"] for c in state["completed"]],
                "blocked": [b["task"] for b in state.get("blocked", [])],
                "status": state["status"], "tokens": state.get("tokens", 0), "restored": True})
        for item in state.get("blocked", []):
            done.add(item["task"])
            if item["task"] not in seen:
                seen.add(item["task"])
                blocked.append(item)
    report["batches"].sort(key=lambda b: b["batch"])
    start = 1 + max((number(p) for p in out.iterdir()), default=0)
    return report, done, blocked, start


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path)
    parser.add_argument("--routing", type=Path)
    parser.add_argument("--operator-prompt", type=Path)
    parser.add_argument("--out", type=Path, required=True, help="Каталог ночи, вне checkout")
    parser.add_argument("--hours", type=float)
    parser.add_argument("--token-budget", type=int)
    parser.add_argument("--operator-model", default="claude-opus-5")
    parser.add_argument("--operator-binary")
    parser.add_argument("--max-tasks", type=int, default=8, help="Задач в одной порции")
    parser.add_argument("--parallel", type=int, default=1,
                        help="Сколько авторов писать одновременно внутри порции")
    parser.add_argument("--max-batches", type=int, default=20)
    parser.add_argument("--idle-limit", type=int, default=3,
                        help="Сколько порций подряд без принятых задач заканчивают ночь; 0 — не "
                             "заканчивать вовсе")
    parser.add_argument("--finish-minutes", type=float, default=0,
                        help="Запас после срока начатым задачам на доделку: срок ночи — последний "
                             "момент, когда задача НАЧИНАЕТСЯ, а не когда её обрывают")
    parser.add_argument("--gate", type=Path,
                        help="Скрипт-привратник перед каждой порцией: выбирает маршрутизацию по "
                             "лимиту и может ждать (см. pass_gate)")
    parser.add_argument("--stage-queue", type=Path,
                        help="Режим этапа: очередь всего этапа в этом файле (вне checkout). Нет файла — "
                             "оператор режет этап один раз; порции набираются из очереди")
    parser.add_argument("--final-review", action="store_true",
                        help="Режим этапа: задачу плана целиком принимает Opus, когда приняты все её звенья")
    parser.add_argument("--final-model", help="Модель финальной приёмки; по умолчанию — модель оператора")
    parser.add_argument("--recut-hours", type=float, default=6,
                        help="Режим этапа: перерезать, если с прошлой нарезки прошло столько часов; 0 — нет")
    parser.add_argument("--resume", action="store_true",
                        help="Продолжить ночь в --out: параметры и срок — из её night.json")
    parser.add_argument("--retry-review", type=Path,
                        help="При продолжении: сначала повторить приёмку остановленного прогона")
    args = parser.parse_args()

    if args.resume:
        night = json.loads((args.out / "night.json").read_text())
        for key in NIGHT_PARAMS:
            # Ночь, начатая до появления параметра, его не хранит — тогда умолчание.
            value = night[key] if key in night else getattr(args, key)
            setattr(args, key, Path(value) if key in PATH_PARAMS and value else value)
        # Срок ночи — тот, что назначил владелец при старте: продолжение его не продлевает.
        deadline_wall = night["deadline"]
        resumes = night.get("resumes", 0) + 1
    else:
        missing = [name for name in ("workspace", "routing", "operator_prompt", "hours", "token_budget")
                   if getattr(args, name) is None]
        if missing:
            parser.error("обязательны: " + ", ".join("--" + m.replace("_", "-") for m in missing))
        if args.retry_review:
            parser.error("--retry-review — только вместе с --resume")
        deadline_wall = time.time() + args.hours * 3600
        resumes = 0

    root = args.workspace.resolve()
    if args.stage_queue:
        args.stage_queue = args.stage_queue.expanduser().resolve()
        if args.stage_queue.is_relative_to(root):
            # Файл в checkout сделал бы дерево грязным, и ядро отвергло бы каждую порцию.
            parser.error("--stage-queue должен лежать вне checkout")
    args.out.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + (deadline_wall - time.time())
    prompt = args.operator_prompt.read_text()
    load_routing(args.routing, parallel=args.parallel)  # падаем сразу, если маршрутизация негодна
    # По этому файлу сторож узнаёт, жива ли ночь, до какого часа она должна идти и с
    # какими параметрами её поднимать.
    (args.out / "night.json").write_text(json.dumps({
        "pid": os.getpid(), "deadline": deadline_wall, "resumes": resumes,
        "branch": subprocess.check_output(["git", "-C", str(root), "branch", "--show-current"],
                                          text=True).strip(),
        **{key: str(getattr(args, key)) if isinstance(getattr(args, key), Path) else getattr(args, key)
           for key in NIGHT_PARAMS}}, ensure_ascii=False, indent=2))

    if args.resume:
        report, done_ids, blocked, start = night_so_far(args.out)
        report["resumes"].append({"time": time.time(), "from_batch": start,
                                  "retry_review": str(args.retry_review) if args.retry_review else None})
    else:
        report, done_ids, blocked, start = {"batches": [], "stopped": None, "resumes": []}, set(), [], 1
    spent = measure(args.out)
    idle_batches = 0
    for batch in reversed(report["batches"]):
        if batch["completed"]:
            break
        idle_batches += 1
    rejection = ""

    def persist():
        report["tokens"] = spent
        (args.out / "supervisor.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))

    def finish(reason):
        report["stopped"] = reason
        persist()
        print(f"Ночь закончена: {reason}. Порций: {len(report['batches'])}, "
              f"задач принято: {sum(b['completed'] for b in report['batches'])}, токенов: {spent}")
        return 0

    def absorb(index, run_dir, result, extra=None):
        """Итог прогона ядра — в отчёт ночи; причина конца ночи или None."""
        nonlocal spent, idle_batches
        if not (run_dir / "state.json").is_file():
            # Ядро не дошло даже до первой записи состояния — прогон не запустился.
            return f"ядро не запустилось: {result.stderr.strip()[-200:]}"
        state = json.loads((run_dir / "state.json").read_text())
        spent = measure(args.out)
        completed = [c["task"] for c in state["completed"]]
        known = {b["task"] for b in blocked}
        done_ids.update(completed)
        done_ids.update(b["task"] for b in state.get("blocked", []))
        blocked.extend(b for b in state.get("blocked", []) if b["task"] not in known)
        if args.stage_queue:
            note_stage_blocked(args.stage_queue, state.get("blocked", []), stage_version())
        report["batches"].append({"batch": index, "completed": len(completed), "tasks": completed,
                                  "blocked": [b["task"] for b in state.get("blocked", [])],
                                  "status": state["status"], "tokens": state.get("tokens", 0),
                                  **(extra or {})})
        persist()
        idle_batches = 0 if completed else idle_batches + 1
        if args.idle_limit and idle_batches >= args.idle_limit:
            return f"порций подряд без принятых задач: {idle_batches}"
        if result.returncode:
            return f"ядро остановилось: {state.get('reason', '')[:200]}"
        return None

    persist()
    if args.retry_review:
        # Повтор приёмки идёт ПЕРВЫМ: он требует HEAD ровно как при остановке, а любая
        # новая порция его сдвинет.
        previous = args.retry_review.resolve()
        run_dir = args.out / f"run-{start}"
        queue = json.loads((previous / "queue.json").read_text())
        minutes_left = (deadline - time.monotonic()) / 60
        result = runner(["--workspace", str(root), "--queue", str(previous / "queue.json"),
                         "--routing", str(args.routing), "--run", "--run-dir", str(run_dir),
                         "--minutes", f"{minutes_left - 5:.1f}", "--finish-minutes", str(args.finish_minutes),
                         "--max-tasks", str(len(queue["tasks"])),
                         "--parallel", str(args.parallel), "--token-budget", str(args.token_budget - spent),
                         "--retry-review", str(previous)])
        stop = absorb(start, run_dir, result, {"retry_of": previous.name})
        if stop:
            return finish(stop)
        start += 1

    early = None
    last_state = {}
    operator_note = {}

    def stage_version():
        return json.loads(args.stage_queue.read_text()).get("version", 1) if args.stage_queue.is_file() else 1

    def stage_operator(index, addendum, committed, banned=frozenset(), feedback=""):
        """Вызов оператора в режиме этапа: (очередь, выброшенные id).

        До проверки ядром из очереди уходит закоммиченное и запрещённое (id забракованных), а из
        depends_on — ссылки на закоммиченное: ядро отвергает зависимость от id вне очереди.
        Затем очередь проверяется ядром целиком, как порция.
        """
        path, queue, _ = call_operator(root, prompt + addendum, args.operator_model, opus_binary(args),
                                       args.out, index, done_ids, feedback)
        dropped = [t["id"] for t in queue["tasks"] if t["id"] in committed or t["id"] in banned]
        queue["tasks"] = [t for t in queue["tasks"] if t["id"] not in dropped]
        if not queue["tasks"]:
            raise ValueError("оператор не дал ни одной незакоммиченной задачи этапа")
        # Ядру — копия без зависимостей от закоммиченного (оно отвергает id вне очереди); в очереди
        # этапа они остаются: по ним задача ждёт финальной приёмки чужой задачи плана (П2).
        path.write_text(json.dumps({**queue, "tasks": [
            {**t, "depends_on": [d for d in t.get("depends_on", []) if d not in committed]}
            for t in queue["tasks"]]}, ensure_ascii=False, indent=2))
        checked = runner(["--workspace", str(root), "--queue", str(path), "--routing", str(args.routing)])
        if checked.returncode:
            raise ValueError("очередь этапа не прошла preflight: " + checked.stderr.strip()[-400:])
        return queue, dropped

    def write_stage(queue, version):
        stage = {**queue, "version": version, "cut_at": time.time()}
        if args.stage_queue.is_file():
            args.stage_queue.rename(args.stage_queue.with_name(f"{args.stage_queue.stem}.v{version - 1}.json"))
        args.stage_queue.write_text(json.dumps(stage, ensure_ascii=False, indent=2))
        remember_links(args.stage_queue, queue["tasks"])
        unlabeled = [t["id"] for t in queue["tasks"] if not t.get("plan_task")]
        return stage, (f", без plan_task: {', '.join(unlabeled)}" if unlabeled else "")

    def recut(index, stage, reason, remaining, committed, known, fresh):
        """Перерезка этапа; (новая очередь этапа, заметка) — исключения отдаёт наверх."""
        nonlocal spent
        version = stage.get("version", 1)
        queue, dropped = stage_operator(
            index, STAGE_CUT + STAGE_RECUT.format(reason=reason)
            + json.dumps(remaining, ensure_ascii=False, indent=2) + "\n",
            committed, {b["task"] for b in known}, blocked_note(fresh))
        spent = measure(args.out)
        stage, unlabeled = write_stage(queue, version + 1)
        return stage, (f"перерезка этапа v{version + 1} ({reason})" + unlabeled
                       + (f", выброшены повторённые id: {', '.join(dropped)}" if dropped else ""))

    def call_final(plan, entry, committed):
        """Один вызов финальной приёмки Opus; вердикт {status, summary, evidence, findings}."""
        nonlocal spent
        attempt = entry["rejections"] + entry["errors"] + 1
        log = subprocess.check_output(["git", "-C", str(root), "log", "--reverse", "--format=%H %s", "HEAD"], text=True)
        commits = [line.split(" ", 1)[0] for line in log.splitlines()
                   if line.split(" ", 1)[-1] in {f"night: {link}" for link in entry["links"] if link in committed}]
        diff = "".join(subprocess.check_output(["git", "-C", str(root), "show", "--format=== %H %s", c], text=True)
                       for c in commits)
        if len(diff) > FINAL_DIFF_LIMIT:
            diff = diff[:FINAL_DIFF_LIMIT] + f"\n… обрезано на {FINAL_DIFF_LIMIT} символах — `git show` по коммитам выше\n"
        prefix = args.out / f"final-{plan_slug(plan)}-{attempt}-review"
        result_path = prefix.with_suffix(".json")
        backend = ClaudeBackend({"model": args.final_model or args.operator_model,
                                 **({"binary": opus_binary(args)} if opus_binary(args) else {})})
        text = (FINAL_REVIEW.format(plan=plan, commits=", ".join(c[:10] for c in commits),
                                    links=json.dumps(list(entry["links"].values()), ensure_ascii=False, indent=2),
                                    diff=diff)
                + "\n=== Правила этапа (промпт оператора) ===\n" + prompt + "\n"
                + backend.result_instruction(result_path, "review"))
        prefix.with_suffix(".prompt.txt").write_text(text)
        try:
            with prefix.with_suffix(".stdout.log").open("wb") as out, prefix.with_suffix(".stderr.log").open("wb") as err:
                done = subprocess.run(backend.build("review", root, args.out, result_path), input=text.encode(),
                                      stdout=out, stderr=err, cwd=root)
            if done.returncode:
                raise RuntimeError(f"финальная приёмка завершилась с кодом {done.returncode}")
            backend.finalize("review", prefix, result_path)
        finally:
            spent = measure(args.out)
        verdict = json.loads(result_path.read_text())
        findings = verdict.get("findings", [])
        if verdict.get("status") not in ("done", "blocked") or not isinstance(findings, list) or not all(
                isinstance(f, dict) and {"lens", "where", "problem"} <= set(f) for f in findings):
            raise ValueError(f"вердикт не по схеме: {str(verdict)[:300]}")
        return verdict

    def final_reviews(committed):
        """Финальная приёмка закрытых задач плана; повод перерезки или None.

        Закрыта — в очереди этапа не осталось её незакоммиченных звеньев, и хоть одно принято.
        Принята — повод перерезать этап по свежему коду. Брак — звено доработки в очередь
        (`depends_on` пуст: звенья задачи плана уже в ветке). Второй брак или вторая
        неудача вызова — задача плана владельцу, в сводку рядом с очередью этапа.
        """
        stage = json.loads(args.stage_queue.read_text())
        ledger = remember_links(args.stage_queue, stage["tasks"])
        open_now = {str(t.get("plan_task")) for t in stage["tasks"] if t["id"] not in committed}
        accepted, notes = [], []
        for plan, entry in ledger.items():
            if entry["status"] in ("accepted", "owner") or plan in open_now \
                    or not any(link in committed for link in entry["links"]):
                continue
            verdict, from_error, tries = None, False, 0
            while verdict is None:
                # Сбой вызова повторяется сразу: всё, что зависит от задачи плана, ждёт её, и
                # «повтор на следующей порции» мог не наступить вовсе — порции не из чего набрать.
                try:
                    verdict = call_final(plan, entry, committed)
                except (subprocess.CalledProcessError, ValueError, RuntimeError, json.JSONDecodeError,
                        OSError) as error:
                    entry["errors"] += 1
                    tries += 1
                    if tries >= FINAL_REJECT_LIMIT:
                        verdict = {"status": "blocked", "findings": [],
                                   "summary": f"финальная приёмка дважды не дала вердикта: {error}"[:400]}
                        from_error = True
            if verdict["status"] == "done":
                entry["status"] = "accepted"
                accepted.append(plan)
                notes.append(f"задача плана {plan} принята финально")
                continue
            if not verdict["findings"]:
                verdict["findings"] = [{"lens": "итог", "where": f"задача плана {plan}", "problem": verdict["summary"]}]
            if not from_error:
                entry["rejections"] += 1
            if from_error or entry["rejections"] >= FINAL_REJECT_LIMIT:
                entry["status"] = "owner"
                with args.stage_queue.with_name(args.stage_queue.name + ".owner.md").open("a") as stream:
                    stream.write(f"## Задача плана {plan} — ждёт владельца\n\n{verdict['summary']}\n\n"
                                 + "".join(f"- [{f['lens']}] `{f['where']}` — {f['problem']}\n"
                                           for f in verdict.get("findings", [])) + "\n")
                notes.append(f"задача плана {plan} ушла владельцу: финальная приёмка дважды не приняла")
                continue
            links = list(entry["links"].values())
            rework = {
                "id": f"plan-{plan_slug(plan)}-final-fix{entry['rejections']}", "plan_task": plan, "depends_on": [],
                "sources": sorted({s for t in links for s in t.get("sources", [])}),
                "outputs": sorted({o for t in links for o in t.get("outputs", [])}),
                "checks": [json.loads(c) for c in sorted({json.dumps(c, sort_keys=True) for t in links
                                                          for c in t.get("checks", [])})],
                "task": (f"Доработка задачи плана {plan} по финальной приёмке Opus. Её звенья уже в ветке; "
                         f"устрани каждую находку ниже и только их.\nИтог приёмки: {verdict['summary']}\n"
                         + "".join(f"- [{f['lens']}] {f['where']} — {f['problem']}\n" for f in verdict["findings"])),
                "acceptance": ["Каждая находка финальной приёмки устранена или опровергнута доказательством "
                               "(файл, строка, команда)."]}
            stage["tasks"].append(rework)
            entry["links"][rework["id"]] = rework
            entry["status"] = "rework"
            notes.append(f"задача плана {plan} не принята финально ({entry['rejections']}): звено {rework['id']}")
        save_ledger(args.stage_queue, ledger)
        args.stage_queue.write_text(json.dumps(stage, ensure_ascii=False, indent=2))
        if notes:
            operator_note["final"] = "; ".join(notes)
        return ("закрыта задача плана " + ", ".join(accepted)) if accepted else None

    def stage_portion(index):
        """Очередь порции из очереди этапа: (путь, очередь) или (None, причина конца ночи)."""
        nonlocal spent
        committed = committed_ids(root)
        cut_now = False
        if not args.stage_queue.is_file():
            queue, _ = stage_operator(index, STAGE_CUT, committed)
            _, unlabeled = write_stage(queue, 1)
            operator_note["operator"] = "нарезка этапа" + unlabeled
            spent = measure(args.out)
            cut_now = True
        final_reason = final_reviews(committed) if args.final_review and not cut_now else None
        stage = json.loads(args.stage_queue.read_text())
        stage.setdefault("cut_at", args.stage_queue.stat().st_mtime)
        remaining = [t for t in stage["tasks"] if t["id"] not in committed]
        if not remaining:
            return None, "этап исполнен: все задачи очереди этапа закоммичены"
        known = stage_blocked(args.stage_queue)
        fresh = [b for b in known if b.get("version", 1) == stage.get("version", 1)]
        reason = None if cut_now else (final_reason or progress_reason(
            stage, committed, args.recut_hours, time.time(), closed_trigger=not args.final_review))
        if reason:
            try:
                stage, operator_note["operator"] = recut(index, stage, reason, remaining, committed, known, fresh)
            except (subprocess.CalledProcessError, ValueError, RuntimeError, json.JSONDecodeError) as error:
                # Перерезка по прогрессу — улучшение, а не условие работы: старая очередь
                # годна. Повод гасится до следующего, иначе Opus звали бы на каждой порции.
                stage = {**stage, "cut_at": time.time(),
                         "closed_seen": closed_plan_tasks(stage["tasks"], committed)}
                args.stage_queue.write_text(json.dumps(stage, ensure_ascii=False, indent=2))
                operator_note["operator"] = f"перерезка ({reason}) не удалась, идём по старой очереди: {error}"[:400]
        held = held_links(load_ledger(args.stage_queue)) if args.final_review else {}
        tasks = next_portion(stage["tasks"], committed, {b["task"] for b in known}, args.max_tasks, held)
        if not tasks:
            fresh = [b for b in known if b.get("version", 1) == stage.get("version", 1)]
            owners = sorted({p for p, e in load_ledger(args.stage_queue).items() if e["status"] == "owner"}) \
                if args.final_review else []
            if not fresh and owners:
                return None, ("готовых задач нет: остальное ждёт владельца — задачи плана "
                              + ", ".join(owners) + f" (сводка: {args.stage_queue.name}.owner.md)")
            if not fresh:
                return None, "очередь этапа стоит: готовых задач нет, а браковок после нарезки нет"
            if cut_now:
                return None, "очередь этапа стоит сразу после нарезки"
            remaining = [t for t in stage["tasks"] if t["id"] not in committed]
            stage, operator_note["operator"] = recut(index, stage, BLOCKED_REASON, remaining, committed, known, fresh)
            tasks = next_portion(stage["tasks"], committed, {b["task"] for b in known}, args.max_tasks, held)
            if not tasks:
                return None, "перерезка этапа не дала готовых задач"
        portion = {key: value for key, value in stage.items()
                   if key not in ("tasks", "version", "cut_at", "closed_seen")}
        path = args.out / f"queue-{index}.json"
        path.write_text(json.dumps({**portion, "tasks": tasks}, ensure_ascii=False, indent=2))
        return path, None

    if args.stage_queue:
        # Браковки ночи, которые супервизор не успел записать к очереди этапа (умер посреди
        # порции), — туда же до первой порции: иначе их снова раздадут как готовые.
        note_stage_blocked(args.stage_queue, blocked, stage_version())

    def stop_early():
        if early:
            early.cancel()

    for index in range(start, args.max_batches + 1):
        minutes_left = (deadline - time.monotonic()) / 60
        if minutes_left <= 10:
            stop_early()
            return finish("время вышло")
        if spent >= args.token_budget:
            stop_early()
            return finish(f"потолок токенов исчерпан: {spent} из {args.token_budget}")

        if args.gate:
            code, said = pass_gate(args.gate, args.out, args.routing, index, minutes_left)
            if code == 3:
                stop_early()
                return finish(f"привратник: {said}")
            if code:
                stop_early()
                return finish(f"привратник упал ({code}): {said}")
            operator_note = {**operator_note, "gate": said}
            minutes_left = (deadline - time.monotonic()) / 60
            if minutes_left <= 10:
                stop_early()
                return finish("время вышло")

        ready = None
        if args.stage_queue:
            try:
                queue_path, why = stage_portion(index)
            except (subprocess.CalledProcessError, ValueError, RuntimeError, json.JSONDecodeError) as error:
                return finish(f"оператор не дал очередь этапа: {error}")
            if queue_path is None:
                return finish(why)
            queue = json.loads(queue_path.read_text())
            ready = (queue_path, queue, 0)
        if early:
            ready, why = early.take(last_state, done_ids)
            early = None
            if ready:
                operator_note = {**operator_note, "operator": "заранее"}
            else:
                discard_operator(args.out, index)
                operator_note = {**operator_note, "operator": f"после порции: {why}"}
                spent = measure(args.out)
        try:
            queue_path, queue, operator_spent = ready or call_operator(
                root, prompt, args.operator_model, opus_binary(args), args.out, index, done_ids,
                rejection + blocked_note(blocked))
        # RuntimeError сюда попадает от разбора ответа: оператор, не сумевший выдать
        # очередь, заканчивает ночь отчётом, а не трассировкой в лог.
        except (subprocess.CalledProcessError, ValueError, RuntimeError, json.JSONDecodeError) as error:
            return finish(f"оператор не дал очередь: {error}")
        spent = measure(args.out)

        run_dir = args.out / f"run-{index}"
        checked = runner(["--workspace", str(root), "--queue", str(queue_path), "--routing", str(args.routing)])
        if checked.returncode:
            # Негодная очередь не стоит ночи: следующая порция может быть годной.
            report["batches"].append({"batch": index, "completed": 0, "preflight": checked.stderr.strip()[:400],
                                      **operator_note})
            if args.stage_queue:
                # Порция из очереди этапа отвергнута — та же порция наберётся снова. Её задачи
                # — в браковки этапа: их перережет оператор вместе с причиной.
                note_stage_blocked(args.stage_queue, [{"task": t["id"], "phase": "preflight",
                                                       "reason": checked.stderr.strip()[-300:]}
                                                      for t in queue["tasks"]], stage_version())
            operator_note = {}
            persist()
            # Причина обязана дойти до следующего оператора: без неё он повторяет ту же ошибку.
            rejection = rejection_note(checked.stderr, queue)
            idle_batches += 1
            if args.idle_limit and idle_batches >= args.idle_limit:
                return finish(f"порций подряд без принятых задач: {idle_batches}")
            continue

        rejection = ""
        if args.parallel > 1 and index < args.max_batches and not args.stage_queue:
            # Без параллели ядро не пишет событий `batch`, и признака «порция роздана» нет.
            # Снимок сделанного — до ядра: главный поток меняет эти списки после порции,
            # а фоновый вызов в это время может их читать.
            def early_call(state, in_work, on_start, index=index, done=frozenset(done_ids),
                           earlier=tuple(blocked)):
                return call_operator(
                    root, prompt, args.operator_model, opus_binary(args), args.out, index + 1,
                    done | {c["task"] for c in state["completed"]} | {b["task"] for b in state["blocked"]},
                    blocked_note([*earlier, *(b for b in state["blocked"] if b["task"] not in done)]),
                    in_work=in_work, on_start=on_start)
            early = EarlyOperator(run_dir, args.max_tasks, early_call)
        result = runner(["--workspace", str(root), "--queue", str(queue_path), "--routing", str(args.routing),
                         "--run", "--run-dir", str(run_dir), "--minutes", f"{minutes_left - 5:.1f}",
                         "--finish-minutes", str(args.finish_minutes),
                         "--max-tasks", str(args.max_tasks), "--parallel", str(args.parallel),
                         "--token-budget", str(args.token_budget - spent)])
        if early:
            early.core_done()
        last_state = json.loads((run_dir / "state.json").read_text()) if (run_dir / "state.json").is_file() else {}
        stop = absorb(index, run_dir, result, operator_note)
        operator_note = {}
        if stop:
            stop_early()
            return finish(stop)
    stop_early()
    return finish("порции кончились")


if __name__ == "__main__":
    sys.exit(main())
