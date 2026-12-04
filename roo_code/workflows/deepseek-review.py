"""Приёмщик на DeepSeek: прямой вызов API с инструментами только для чтения.

План `ночь-без-опуса-план.md`, П1. Получает на stdin тот же промпт приёмки, что Claude
(дифф, хвосты проверок, критерии, линзы), ходит по checkout своими инструментами и
кладёт в --result тот же JSON `{"status","summary","evidence","findings"}`.

Почему не aider в режиме ask: aider сам по репозиторию не ходит — файл попадает к модели,
только если его упомянуть, а команды в агентском цикле `aider-agent.py` — это оболочка, то
есть право писать. Здесь права писать нет ПО ПОСТРОЕНИЮ: у модели есть только чтение файла,
поиск, список файлов и читающие подкоманды git без опций, которые пишут или запускают
внешние программы. Только stdlib — ставить нечего.

stdout — журнал вызовов, по строке JSON на вызов модели (время UTC, токены), из него
`deepseek_tariff.cost` считает деньги. stderr — ход работы и ошибки.
"""

import argparse
import fnmatch
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import deepseek_tariff as tariff  # noqa: E402
from headless_backends import PROVIDER_REFUSAL_PREFIX, PROVIDER_REFUSALS, extract_json_object  # noqa: E402

API = "https://api.deepseek.com/chat/completions"
READ_LIMIT = 40_000        # символов на один ответ инструмента
GREP_LIMIT = 200           # строк на один поиск
LIST_LIMIT = 500           # путей на один список
GIT_COMMANDS = {"diff", "show", "log", "blame", "ls-files", "status"}
# Опции git, которые пишут файл (`--output`) или запускают чужую программу (внешний diff,
# textconv, пейджер, `-c` с любой настройкой), и `--no-index`, которым `git diff` читает
# любой файл диска — ключ в ~/.config ушёл бы провайдеру. Модель их не получает.
GIT_FORBIDDEN = re.compile(r"^(--output|--ext-diff|--textconv|-O|--open-files-in-pager|-c$|--exec|--config|--no-index)")

TOOLS = [
    {"type": "function", "function": {
        "name": "read_file",
        "description": "Прочитать файл с номерами строк. Путь — от корня checkout или абсолютный "
                       "путь лога проверки из промпта.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string"},
            "offset": {"type": "integer", "description": "первая строка, с 1"},
            "limit": {"type": "integer", "description": "сколько строк, по умолчанию 400"}},
            "required": ["path"]}}},
    {"type": "function", "function": {
        "name": "grep",
        "description": "Поиск регулярного выражения (Python re) по файлам checkout, включая новые "
                       "неотслеживаемые. Ответ — файл:строка:текст.",
        "parameters": {"type": "object", "properties": {
            "pattern": {"type": "string"},
            "path": {"type": "string", "description": "каталог или файл от корня, по умолчанию весь checkout"},
            "glob": {"type": "string", "description": "маска имени файла, например *.ts"},
            "ignore_case": {"type": "boolean"}},
            "required": ["pattern"]}}},
    {"type": "function", "function": {
        "name": "list_files",
        "description": "Список файлов checkout под каталогом, с маской.",
        "parameters": {"type": "object", "properties": {
            "path": {"type": "string"}, "glob": {"type": "string"}}}}},
    {"type": "function", "function": {
        "name": "git",
        "description": "Читающая команда git: " + ", ".join(sorted(GIT_COMMANDS)) +
                       ". Аргументы — массив, без оболочки.",
        "parameters": {"type": "object", "properties": {
            "args": {"type": "array", "items": {"type": "string"}}},
            "required": ["args"]}}},
]

GUIDE = ("\n\nИнструменты: read_file, grep, list_files, git (только чтение). Файлы менять нечем — "
         "и не нужно. Пройди дифф и критерии, проверь чтением исходников то, что машинные проверки "
         "не видят: ослабленные или удалённые проверки в тестах, утверждения документов против кода, "
         "ссылки `файл:строка` — несёт ли целевая строка названный токен. Закончив, ответь без вызова "
         "инструментов одним JSON-объектом результата.\n")


class Refused(RuntimeError):
    """Провайдер отказал так, что повтор не поможет: деньги, ключ, квота."""


class OverBudget(RuntimeError):
    """Следующий вызов вывел бы приёмку за потолок денег: вердикта нет, «не уложилась»."""


def log(message):
    print(message, file=sys.stderr, flush=True)


def load_env(path):
    for line in Path(path).expanduser().read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            os.environ.setdefault(key.strip(), value.strip())


class Reader:
    """Всё, что модель может сделать с диском. Ни одной записи."""

    def __init__(self, root, run_dir):
        self.root = Path(root).resolve()
        self.run_dir = Path(run_dir).resolve()

    def resolve(self, name):
        path = Path(name)
        path = (path if path.is_absolute() else self.root / path).resolve()
        if not (path.is_relative_to(self.root) or path.is_relative_to(self.run_dir)):
            raise ValueError(f"вне checkout и каталога прогона: {name}")
        if path.is_relative_to(self.root) and ".git" in path.relative_to(self.root).parts:
            raise ValueError("каталог .git не читается напрямую — есть инструмент git")
        return path

    def files(self, under=""):
        """Файлы checkout: отслеживаемые и новые неотслеживаемые, без игнорируемых."""
        out = subprocess.run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard",
                              "--", under or "."], cwd=self.root, capture_output=True, check=True,
                             env={**os.environ, "GIT_OPTIONAL_LOCKS": "0"}).stdout
        return sorted({name for name in out.decode(errors="replace").split("\0") if name})

    def read_file(self, path, offset=1, limit=400):
        target = self.resolve(path)
        if not target.is_file():
            return f"нет файла: {path}"
        lines = target.read_text(errors="replace").splitlines()
        offset = max(1, int(offset or 1))
        chunk = lines[offset - 1: offset - 1 + max(1, int(limit or 400))]
        text = "".join(f"{offset + i}\t{line}\n" for i, line in enumerate(chunk))
        tail = f"\n… всего строк {len(lines)}" if offset - 1 + len(chunk) < len(lines) else ""
        return (text[:READ_LIMIT] + ("\n… обрезано" if len(text) > READ_LIMIT else "")) + tail

    def grep(self, pattern, path="", glob=None, ignore_case=False):
        regex = re.compile(pattern, re.I if ignore_case else 0)
        target = self.resolve(path or ".")
        if target.is_relative_to(self.run_dir) and not target.is_relative_to(self.root):
            names = [target] if target.is_file() else sorted(p for p in target.rglob("*") if p.is_file())
            shown = lambda p: str(p)  # noqa: E731
        else:
            rel = "" if target == self.root else str(target.relative_to(self.root))
            names = [self.root / name for name in self.files(rel)]
            shown = lambda p: str(p.relative_to(self.root))  # noqa: E731
        hits = []
        for file in names:
            if glob and not fnmatch.fnmatch(file.name, glob):
                continue
            try:
                text = file.read_text(errors="strict")
            except (UnicodeDecodeError, OSError):
                continue
            for number, line in enumerate(text.splitlines(), 1):
                if regex.search(line):
                    hits.append(f"{shown(file)}:{number}:{line[:300]}")
                    if len(hits) >= GREP_LIMIT:
                        return "\n".join(hits) + f"\n… больше {GREP_LIMIT} совпадений, сузь поиск"
        return "\n".join(hits) or "совпадений нет"

    def list_files(self, path="", glob=None):
        target = self.resolve(path or ".")
        rel = "" if target == self.root else str(target.relative_to(self.root))
        names = [n for n in self.files(rel) if not glob or fnmatch.fnmatch(Path(n).name, glob)]
        more = f"\n… всего {len(names)}" if len(names) > LIST_LIMIT else ""
        return "\n".join(names[:LIST_LIMIT]) + more or "пусто"

    def git(self, args):
        if not args or args[0] not in GIT_COMMANDS:
            return f"разрешены только: {', '.join(sorted(GIT_COMMANDS))}"
        bad = [a for a in args[1:] if GIT_FORBIDDEN.match(a)]
        if bad:
            return f"опции запрещены: {bad}"
        done = subprocess.run(["git", "--no-pager", *args], cwd=self.root, capture_output=True, timeout=60,
                              env={**os.environ, "GIT_OPTIONAL_LOCKS": "0", "GIT_PAGER": "cat",
                                   "GIT_EXTERNAL_DIFF": "", "GIT_CONFIG_NOSYSTEM": "1"})
        text = done.stdout.decode(errors="replace") + done.stderr.decode(errors="replace")
        return text[:READ_LIMIT] + ("\n… обрезано" if len(text) > READ_LIMIT else "") or "(пусто)"

    def call(self, name, arguments):
        try:
            args = json.loads(arguments or "{}")
            if name == "read_file":
                return self.read_file(args["path"], args.get("offset", 1), args.get("limit", 400))
            if name == "grep":
                return self.grep(args["pattern"], args.get("path", ""), args.get("glob"),
                                 bool(args.get("ignore_case")))
            if name == "list_files":
                return self.list_files(args.get("path", ""), args.get("glob"))
            if name == "git":
                return self.git([str(a) for a in args.get("args", [])])
            return f"нет инструмента {name}"
        except (ValueError, KeyError, TypeError, re.error, subprocess.SubprocessError, OSError) as error:
            return f"ошибка: {error}"


def post(body, key, timeout, api=API):
    """Один запрос с повтором временных сбоев. Отказ деньгами или ключом — Refused сразу."""
    data = json.dumps(body).encode()
    for attempt in range(4):
        request = urllib.request.Request(api, data=data, headers={
            "Authorization": f"Bearer {key}", "Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(request, timeout=timeout) as response:
                return json.loads(response.read())
        except urllib.error.HTTPError as error:
            text = error.read().decode(errors="replace")[:500]
            if error.code in (401, 402, 403) or any(m in text.lower() for m in PROVIDER_REFUSALS):
                raise Refused(f"HTTP {error.code}: {text}") from None
            if error.code not in (429, 500, 502, 503, 504) or attempt == 3:
                raise RuntimeError(f"HTTP {error.code}: {text}") from None
        except (urllib.error.URLError, TimeoutError, ConnectionError) as error:
            if attempt == 3:
                raise RuntimeError(f"сеть: {error}") from None
        log(f"повтор запроса через {5 * 2 ** attempt} с")
        time.sleep(5 * 2 ** attempt)


def post_verdict(body, key, timeout, api=API):
    """Принудительный вердикт: `tool_choice: "none"` при описанных инструментах.

    Не всякий совместимый с OpenAI адрес (`--api`) знает `tool_choice`. Отказ разбором
    запроса — единственный случай, когда возвращаемся к старому поведению без инструментов:
    хуже, чем сейчас, не будет, а ночь не встанет на чужом прокси.
    """
    try:
        return post(body, key, timeout=timeout, api=api)
    except RuntimeError as error:
        if "HTTP 400" not in str(error):
            raise
        log(f"адрес не принял tool_choice, повтор без инструментов: {error}")
        plain = {k: v for k, v in body.items() if k not in ("tools", "tool_choice")}
        return post(plain, key, timeout=timeout, api=api)


def review(prompt, reader, model, key, effort, deadline, max_turns, max_tokens, api=API,
           max_cost=None, max_tools=None):
    """max_cost — потолок денег приёмки в $: перед каждым вызовом прикидывается, что он
    обойдётся как самый дорогой из уже сделанных; не влезает — OverBudget. Прикидка по
    прошлому вызову не держала потолок: повтор 2026-12-04 — $0.33–0.44 при потолке $0.3,
    потому что принудительный вердикт с рассуждением дороже дешёвого хода с грепом.
    max_tools — потолок вызовов инструментов: исчерпан — вызывать нечего, нужен вердикт."""
    messages = [{"role": "user", "content": prompt + GUIDE}]
    nudged = forced = False
    spent_calls, spent, dearest, tools_used = [], 0.0, 0.0, 0
    for turn in range(max_turns + 2):
        left = deadline - time.monotonic()
        if left <= 30:
            raise TimeoutError("время приёмки вышло")
        if max_cost is not None and spent + dearest > max_cost:
            raise OverBudget(f"потрачено ${spent:.3f}, следующий вызов ~${dearest:.3f}, потолок ${max_cost:.2f}")
        body = {"model": model, "messages": messages, "max_tokens": max_tokens}
        if effort:
            body["reasoning_effort"] = effort
        last = turn >= max_turns or (max_tools is not None and tools_used >= max_tools)
        body["tools"] = TOOLS
        if last:
            # Потолок ходов: вызовы запрещены ВЫБОРОМ, а описания инструментов остаются в
            # запросе. Убрать сам `tools`, когда в истории уже есть вызовы, нельзя: ночь
            # 2026-12-04-1529 встала на этом дважды подряд. Модель продолжала звать
            # инструменты, но без грамматики вызов вываливался в текст сырой разметкой
            # `<｜｜DSML｜｜tool_calls>` (а один раз текст пришёл пустым вовсе) — JSON в таком
            # ответе не находился, приёмка кончалась `no_verdict`, и задача браковалась
            # ни за что.
            body["tool_choice"] = "none"
            if not forced:
                # Подталкивание, потраченное на обычном ходу, не должно лишать его
                # принудительный ход: счёт попыток начинается здесь заново.
                forced, nudged = True, False
                messages.append({"role": "user", "content": "Ходы кончились. Дай вердикт сейчас: только "
                                                            "JSON-объект результата, без инструментов."})
        answer = post_verdict(body, key, timeout=min(left, 900), api=api) if last \
            else post(body, key, timeout=min(left, 900), api=api)
        usage = answer.get("usage") or {}
        message = answer["choices"][0]["message"]
        calls = message.get("tool_calls") or []
        record = {"time": datetime.now(timezone.utc).isoformat(), "sent": usage.get("prompt_tokens", 0),
                  "hit": usage.get("prompt_cache_hit_tokens", 0), "out": usage.get("completion_tokens", 0),
                  "tools": [c["function"]["name"] for c in calls]}
        print(json.dumps(record), flush=True)
        spent_calls.append([record["time"], record["sent"], record["hit"], record["out"]])
        total = tariff.cost(model, spent_calls) or 0.0
        dearest, spent = max(dearest, total - spent), total
        tools_used += len(calls)
        # reasoning_content отдаётся обратно: в режиме размышлений с инструментами DeepSeek
        # ждёт его в истории хода, иначе рассуждение начинается заново.
        kept = {k: message[k] for k in ("role", "content", "reasoning_content", "tool_calls") if message.get(k)}
        kept.setdefault("content", "")
        if last:
            # Отвечать на эти вызовы нечем — ходов нет. Оставить их в истории значит послать
            # следующим запросом вызов без ответа, то есть сломанную переписку.
            kept.pop("tool_calls", None)
        messages.append(kept)
        if calls and not last:
            for call in calls:
                result = reader.call(call["function"]["name"], call["function"].get("arguments"))
                log(f"ход {turn + 1}: {call['function']['name']} {call['function'].get('arguments', '')[:200]}")
                messages.append({"role": "tool", "tool_call_id": call["id"], "content": result})
            continue
        try:
            return extract_json_object(message.get("content") or "")
        except RuntimeError:
            if nudged:
                raise
            nudged = True
            # Подталкивание работает и на принудительном ходу: именно он самый хрупкий —
            # там модель либо молчит, либо пишет разметку вызова текстом.
            messages.append({"role": "user", "content": "Ответ без JSON. Инструменты закрыты, звать их "
                                                        "нечем. Дай только JSON-объект результата."})
    raise RuntimeError("нет вердикта")


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, required=True)
    parser.add_argument("--run-dir", type=Path, required=True)
    parser.add_argument("--result", type=Path, required=True)
    parser.add_argument("--model", default="deepseek-v4-pro")
    parser.add_argument("--env-file", type=Path)
    parser.add_argument("--reasoning-effort", default="max")
    parser.add_argument("--timeout", type=int, default=1800)
    parser.add_argument("--max-turns", type=int, default=40)
    parser.add_argument("--max-tokens", type=int, default=64000)
    parser.add_argument("--api", default=API, help="адрес chat/completions, совместимый с OpenAI")
    parser.add_argument("--max-cost", type=float, help="потолок денег приёмки, $")
    parser.add_argument("--max-tools", type=int, help="потолок вызовов инструментов")
    args = parser.parse_args(argv)
    if args.env_file:
        load_env(args.env_file)
    key = os.environ.get("DEEPSEEK_API_KEY")
    if not key:
        log("нет DEEPSEEK_API_KEY")
        return 2
    prompt = sys.stdin.read()
    deadline = time.monotonic() + args.timeout
    model = args.model.split("/")[-1]
    try:
        verdict = review(prompt, Reader(args.root, args.run_dir), model, key, args.reasoning_effort,
                         deadline, args.max_turns, args.max_tokens, args.api, args.max_cost, args.max_tools)
    except Refused as error:
        # Та же строка, что у автора на aider: ядро по ней останавливает ночь, а не бракует задачу.
        verdict = json.dumps({"status": "blocked", "summary": f"{PROVIDER_REFUSAL_PREFIX}: {error}"[:500],
                              "evidence": [str(error)[:500]], "findings": []}, ensure_ascii=False)
    except OverBudget as error:
        log(f"не уложилась: {error}")
        return 3
    except (RuntimeError, TimeoutError, KeyError, IndexError) as error:
        log(f"приёмка не дала вердикта: {error}")
        return 1
    args.result.write_text(verdict)
    return 0


if __name__ == "__main__":
    sys.exit(main())
