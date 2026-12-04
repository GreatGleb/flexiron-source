"""Исполнители автономного прогона за одним контрактом.

Ядро (`codex-night.py`) не знает, кто именно делает задачу. Оно даёт адаптеру роль
(`work` или `review`), промпт и путь, по которому обязан появиться результат
`{"status","summary","evidence"}`. Всё остальное — дело адаптера.

Роли назначаются бэкендам файлом маршрутизации, поэтому связка меняется правкой JSON,
а не кода: всё на Claude Code, всё на Codex, автор Zoo Code или aider/DeepSeek с приёмкой
Claude Code.

Границы правок, неизменность Git, машинные проверки и коммиты остаются в ядре: адаптер
не имеет права ничего из этого решать, иначе новый бэкенд молча ослабит политику прогона.
"""

import json
import os
import re
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROLES = ("work", "review")
DEFAULT_ROUTING_PATH = HERE / "headless-routing.json"


# Схему результата Codex навязывает сам через --output-schema. Остальным её держать нечем,
# поэтому она проговаривается в промпте буквально, с типами: первая же проба вернула
# evidence строкой вместо массива, и ядро отвергло работу как невыполненную.
SCHEMA_INSTRUCTION = (
    "Верни ровно один JSON-объект: "
    '{"status": "done" | "blocked", "summary": "<строка, одно предложение>", '
    '"evidence": ["<строка>", ...]}. '
    "evidence — всегда массив строк, даже если доказательство одно; при status=done он непустой.\n"
)
# У приёмщика в ответе ещё и находки: по ним автор дорабатывает задачу (codex-night.py,
# раунд доработки), поэтому каждая — с линзой, местом и тем, что не так.
REVIEW_SCHEMA_INSTRUCTION = (
    "Верни ровно один JSON-объект: "
    '{"status": "done" | "blocked", "summary": "<строка, одно предложение>", '
    '"evidence": ["<строка>", ...], '
    '"findings": [{"lens": "<линза>", "where": "<файл:строка или файл + токен>", '
    '"problem": "<что не так и как должно быть>"}, ...]}. '
    "evidence — всегда массив строк, при status=done непустой; findings — всегда массив, "
    "при status=done пустой.\n"
)


def schema_instruction(role):
    return REVIEW_SCHEMA_INSTRUCTION if role == "review" else SCHEMA_INSTRUCTION


# Отказ провайдера, который повторится у следующей задачи слово в слово: кончились
# деньги на счёте, ключ не принят, квота исчерпана. Ночь 2026-09-28-0022: у DeepSeek
# обнулился баланс (замер: `total_balance: -0.01`, `is_available: false`), и aider
# отвечал «не изменил ни одного файла из outputs; aider сообщил: litellm.BadRequestError
# … Insufficient Balance» — то есть браковкой ОДНОЙ задачи. Порция шла пустой, а
# супервизор считает заблокированную задачу решённой и больше не предлагает её
# оператору: к утру так сгорела бы вся очередь. Это отказ СРЕДЫ, как упавший CLI, и
# обязан останавливать ночь — деньги на счёт кладёт владелец, а не прогон.
PROVIDER_REFUSAL_PREFIX = "исполнитель без доступа к модели"
# Ищется только в списке ошибок, который ведёт драйвер (сообщения aider и litellm), а не
# по всему логу: ответы модели цитируют вывод тестов и свои же команды. Временные сбои
# (перегрузка, обрыв потока, превышенный контекст) сюда НЕ входят — они лечатся повтором
# и бракуют одну задачу.
PROVIDER_REFUSALS = (
    "insufficient balance",
    "insufficient_quota",
    "exceeded your current quota",
    "credit balance is too low",
    "authenticationerror",
    "permissiondeniederror",
    "invalid api key",
    "invalid_api_key",
    "incorrect api key",
)


def provider_refusal(errors):
    """Первая ошибка списка, означающая отказ провайдера ЛЮБОМУ вызову, или None."""
    for error in errors or ():
        lowered = str(error).lower()
        if any(mark in lowered for mark in PROVIDER_REFUSALS):
            return str(error)
    return None


class UnreadableCallLog(RuntimeError):
    """Вызов кончился, не напечатав отчёта о сессии: считать по нему нечего.

    Не то же самое, что вывод без `modelUsage`: там отчёт есть, и молчаливый ноль
    сломал бы потолок, поэтому такой вывод по-прежнему отвергается. Здесь вывода нет
    вовсе — процесс умер или был убит до печати, и лог уже не дописать никогда.
    """


class Backend:
    """Общий контракт. Реализация обязана оставить результат в result_path."""

    name = "?"
    # Только Codex печатает распознаваемые события сбоя сервиса, по которым ядро
    # повторяет приёмку. Для остальных повтор запрещён: причина сбоя неизвестна.
    supports_service_retry = False
    # Считается ли расход этого бэкенда в потолок прогона. Потолок защищает
    # недельный лимит Claude; Codex и DeepSeek оплачиваются отдельно и своими
    # лимитами, поэтому в общий счёт не идут.
    metered = False
    # Работает ли исполнитель в каталоге, который ему дало ядро. Параллельный автор
    # пишет в своём worktree (`wt-<задача>`), и исполнитель, который каталог выбрать
    # не может, будет править чужое дерево.
    follows_root = True

    def __init__(self, options=None):
        self.options = dict(options or {})

    def check(self):
        """Поднять ValueError, если бэкенд не может работать. Зовётся из preflight."""
        raise NotImplementedError

    def result_instruction(self, result_path, role="work"):
        """Добавка к промпту, если результат не забирается командой автоматически."""
        return ""

    def build(self, role, root, run_dir, result_path):
        raise NotImplementedError

    def finalize(self, role, prefix, result_path):
        """Зовётся после команды: превратить вывод в файл результата, если нужно."""
        return None

    def tokens(self, prefix):
        """Сколько токенов стоил вызов. Неизвестно — ноль, и бэкенд не metered."""
        return 0

    def failure_kind(self, prefix):
        """Вызов упал с ненулевым кодом: метка сбоя сервиса (повторяемого) или None — сбой среды."""
        return None


class CodexBackend(Backend):
    """Codex CLI. Схема результата навязана самим CLI через --output-schema."""

    name = "codex"
    supports_service_retry = True

    @property
    def binary(self):
        return self.options.get("binary", "codex")

    def check(self):
        if not shutil.which(self.binary):
            raise ValueError(f"Codex CLI не найден: {self.binary}")

    def build(self, role, root, run_dir, result_path):
        return [self.binary, "-a", "never", "exec", "--sandbox",
                "read-only" if role == "review" else "workspace-write", "--json",
                "--output-schema", str(run_dir / ("schema-review.json" if role == "review" else "schema.json")),
                "--output-last-message", str(result_path), "-"]


def newest_claude(extensions):
    """CLI из самой свежей версии расширения Claude Code; без расширения — `claude` из PATH.

    Путь с зашитой версией устаревал молча: VS Code обновляет расширение и со временем
    удаляет старую папку, и в ту же ночь приёмка, оператор и сторож не находили CLI.
    Ищется на каждый вызов — обновление посреди ночи подхватывается следующим вызовом.
    """
    found = []
    for binary in Path(extensions).glob("anthropic.claude-code-*/resources/native-binary/claude"):
        match = re.match(r"anthropic\.claude-code-(\d+(?:\.\d+)*)", binary.parents[2].name)
        if match and os.access(binary, os.X_OK):
            found.append((tuple(int(part) for part in match.group(1).split(".")), str(binary)))
    return max(found)[1] if found else "claude"


class ClaudeBackend(Backend):
    """Claude Code в режиме --print.

    Файла результата у него нет: он печатает JSON сессии в stdout. Адаптер достаёт
    оттуда поле result и сам кладёт его туда, где результат ждёт ядро, — просить
    модель записать файл нельзя, у проверяющего нет права записи по построению.
    """

    name = "claude"
    metered = True
    EXTENSIONS = Path.home() / ".vscode/extensions"

    @property
    def binary(self):
        return self.options.get("binary") or newest_claude(self.EXTENSIONS)

    def check(self):
        if not shutil.which(self.binary):
            raise ValueError(f"Claude Code CLI не найден: {self.binary}")

    def result_instruction(self, result_path, role="work"):
        return schema_instruction(role) + "Это твой последний вывод: ни пояснений вокруг, ни разметки.\n"

    def build(self, role, root, run_dir, result_path):
        argv = [self.binary, "--print", "--output-format", "json", "--add-dir", str(root)]
        model = self.options.get("model")
        if model:
            argv += ["--model", model]
        if role == "review":
            # Проверяющий не выполняет команд и не пишет файлов. Ядро всё равно
            # сверит снимок файлов после него — это второй рубеж, а не первый.
            # --restricted ограничивает и ЧТЕНИЕ каталогами --add-dir, а логи проверок,
            # которые промпт велит прочитать, лежат в run_dir вне checkout. Без него
            # в 43 приёмках из 55 (все ночи по 2026-09-26) приёмщику отказали в Read
            # на собственные логи, и он браковал «зелёный прогон не подтверждается».
            argv += ["--add-dir", str(run_dir),
                     "--restricted", "--disallowedTools", "Write", "Edit", "NotebookEdit"]
        else:
            argv += ["--permission-mode", self.options.get("permission_mode", "bypassPermissions")]
        return argv

    def tokens(self, prefix):
        """То, что засчитает недельный лимит: вход, выход и запись кэша.

        Чтение кэша сюда НЕ входит — замер 2026-09-23: прогоны сожгли 35.8 млн сырых
        токенов, из них 33.8 млн чтения кэша, а счётчик недельного лимита сдвинулся
        на 2%, то есть на 2.4 млн из 120. Совпадает с суммой без чтения кэша (2.07 млн).
        Первая версия считала чтение и завышала расход в семнадцать раз — потолок,
        который врёт в эту сторону, останавливает работу, которой хватало лимита.
        В деньгах чтение кэша платное, но предел владельца — лимит, а не счёт.
        Молча вернуть ноль нельзя: потолок, который не срабатывает, хуже отсутствующего.
        """
        printed = prefix.with_suffix(".stdout.log").read_text()
        try:
            printed = json.loads(printed)
        except json.JSONDecodeError as error:
            raise UnreadableCallLog(f"{prefix.name}: отчёта о сессии нет ({error})") from None
        usage = printed.get("modelUsage")
        if not isinstance(usage, dict) or not usage:
            raise RuntimeError(f"В выводе {prefix.name} нет учёта токенов (modelUsage)")
        return sum(int(model.get("inputTokens", 0)) + int(model.get("outputTokens", 0))
                   + int(model.get("cacheCreationInputTokens", 0))
                   for model in usage.values())

    def finalize(self, role, prefix, result_path):
        printed = json.loads(prefix.with_suffix(".stdout.log").read_text())
        if printed.get("is_error"):
            raise RuntimeError(f"Claude Code вернул ошибку: {printed.get('result', '')[:400]}")
        result_path.write_text(extract_json_object(printed.get("result", "")))


class ZooBackend(Backend):
    """Zoo Code через IPC-сокет расширения.

    Управление снято с dist расширения и проверено вживую 2026-09-22: терминальное
    событие — taskIdle, а не taskCompleted. Разбор потока и запись результата — в
    zoo-ipc-client.mjs; здесь только сборка команды и проверка доступности.
    """

    name = "zoo"
    # `StartNewTask` папку не принимает: Zoo Code правит ту, на которой открыт его
    # VS Code (headless-24-7-plan.md §3.3), то есть основной checkout, а не worktree.
    follows_root = False

    @property
    def socket(self):
        return self.options.get("socket", os.environ.get("ROO_CODE_IPC_SOCKET_PATH", ""))

    def check(self):
        if not shutil.which(self.options.get("node", "node")):
            raise ValueError("Не найден node для клиента Zoo Code")
        if not self.socket:
            raise ValueError("Не задан сокет Zoo Code: routing.socket или ROO_CODE_IPC_SOCKET_PATH")
        if not Path(self.socket).is_socket():
            raise ValueError(f"Сокет Zoo Code недоступен: {self.socket}. "
                             "VS Code должен быть запущен с ROO_CODE_IPC_SOCKET_PATH")

    def result_instruction(self, result_path, role="work"):
        return schema_instruction(role) + "Отдай его через attempt_completion, без текста вокруг.\n"

    def build(self, role, root, run_dir, result_path):
        argv = [self.options.get("node", "node"), str(HERE / "zoo-ipc-client.mjs"),
                "--socket", self.socket, "--result", str(result_path),
                "--timeout", str(int(self.options.get("timeout_seconds", 3600)))]
        configuration = self.options.get("configuration")
        if configuration:
            argv += ["--config", json.dumps(configuration, ensure_ascii=False)]
        return argv


class AiderBackend(Backend):
    """aider-chat как автор. Разбор задания и сборка результата — в aider-runner.py,
    агентский цикл (проверки, команды, поиск файлов) — в aider-agent.py.

    Только роль `work`: приёмщик, который правит файлы, — противоречие.
    Модель и ключ задаются маршрутизацией: `model` в формате litellm
    (`deepseek/deepseek-chat`), `env_file` — файл с ключом вне checkout. Потолки
    цикла — `max_reflections`, `command_timeout`, `check_timeout` (секунды).
    """

    name = "aider"
    roles = ("work",)

    @property
    def binary(self):
        return self.options.get("binary", "aider")

    def check(self):
        if not shutil.which(self.binary):
            raise ValueError(f"aider не найден: {self.binary}. Установка: uv tool install aider-chat")
        if not self.options.get("model"):
            raise ValueError("Для aider нужна модель: routing.work.model, например deepseek/deepseek-chat")
        env_file = self.options.get("env_file")
        if env_file and not Path(env_file).expanduser().is_file():
            raise ValueError(f"Файл ключей aider не найден: {env_file}")

    def result_instruction(self, result_path, role="work"):
        return ("Ты работаешь через aider. JSON-результат не пиши — его соберёт обёртка по "
                "изменённым файлам. Править можно только файлы, открытые тебе для правки (outputs "
                "задания). Нужен другой файл — назови его путь в ответе, и он откроется для чтения. "
                "Команды (греп, чтение логов, тесты) предлагай блоком ```bash```: они выполнятся, "
                "и ты увидишь вывод. Git — только читающие подкоманды. Машинные проверки задачи "
                "запускаются сами, когда ты ответишь без правок и команд — то есть сочтёшь работу "
                "сделанной; упавшие вернутся к тебе на починку и после каждой починки запустятся "
                "снова. Прогнать их раньше можешь сам командой. Если критерий "
                "требует мутации или прогона — сделай его командой: журнал команд с кодами возврата "
                "уйдёт приёмщику. Последним ответом дай отчёт без команд: что изменил, что гонял и с "
                "каким итогом. Если задачу выполнить нельзя (нет решения владельца, противоречие в "
                "задании) — последний ответ начни строкой «НЕ МОГУ: <точная причина>».\n")

    def build(self, role, root, run_dir, result_path):
        if role not in self.roles:
            raise ValueError(f"aider не может быть в роли {role}")
        argv = [sys.executable, str(HERE / "aider-runner.py"), "--binary", self.binary,
                "--model", self.options["model"], "--root", str(root), "--result", str(result_path),
                "--timeout", str(int(self.options.get("timeout_seconds", 3600)))]
        if self.options.get("env_file"):
            argv += ["--env-file", str(Path(self.options["env_file"]).expanduser())]
        for key in ("python", "edit_format", "max_reflections", "command_timeout", "check_timeout",
                    "history_tokens", "reasoning_effort"):
            if self.options.get(key) is not None:
                argv += ["--" + key.replace("_", "-"), str(self.options[key])]
        return argv


class DeepSeekReviewBackend(Backend):
    """Приёмщик на DeepSeek: `deepseek-review.py`, прямой вызов API с инструментами только
    для чтения (план `ночь-без-опуса-план.md`, П1). Только роль `review`.

    Маршрутизация: `model` (по умолчанию `deepseek-v4-pro`), `env_file` с DEEPSEEK_API_KEY,
    `reasoning_effort` (по умолчанию `max`), `timeout_seconds`, `max_turns`, `max_cost` ($ на
    приёмку), `max_tools` (вызовов инструментов), `api_url`. Результат
    скрипт пишет сам. Деньги считаются по журналу вызовов в stdout — `cost()`.
    """

    name = "deepseek"
    roles = ("review",)

    def check(self):
        env_file = self.options.get("env_file")
        if env_file and not Path(env_file).expanduser().is_file():
            raise ValueError(f"Файл ключей DeepSeek не найден: {env_file}")
        if not env_file and not os.environ.get("DEEPSEEK_API_KEY"):
            raise ValueError("Для приёмщика DeepSeek нужен env_file или DEEPSEEK_API_KEY")

    @property
    def model(self):
        return self.options.get("model", "deepseek-v4-pro")

    def result_instruction(self, result_path, role="review"):
        return schema_instruction(role) + "Это твой последний вывод: ни пояснений вокруг, ни разметки.\n"

    def build(self, role, root, run_dir, result_path):
        if role not in self.roles:
            raise ValueError(f"deepseek не может быть в роли {role}")
        argv = [sys.executable, str(HERE / "deepseek-review.py"), "--root", str(root),
                "--run-dir", str(run_dir), "--result", str(result_path), "--model", self.model,
                "--reasoning-effort", str(self.options.get("reasoning_effort", "max")),
                "--timeout", str(int(self.options.get("timeout_seconds", 1800)))]
        if self.options.get("env_file"):
            argv += ["--env-file", str(Path(self.options["env_file"]).expanduser())]
        if self.options.get("max_turns") is not None:
            argv += ["--max-turns", str(int(self.options["max_turns"]))]
        if self.options.get("max_cost") is not None:
            argv += ["--max-cost", str(float(self.options["max_cost"]))]
        if self.options.get("max_tools") is not None:
            argv += ["--max-tools", str(int(self.options["max_tools"]))]
        if self.options.get("api_url"):
            argv += ["--api", self.options["api_url"]]
        return argv

    def failure_kind(self, prefix):
        """Нет вердикта или потолок денег — сбой сервиса приёмки, а не среды: ядро повторит
        приёмку раз и, если снова, забракует одну задачу. Без этого ненулевой код приёмщика
        DeepSeek останавливал бы ночь (П2: он теперь основной приёмщик звеньев)."""
        try:
            tail = prefix.with_suffix(".stderr.log").read_text(errors="replace")[-2000:]
        except OSError:
            return None
        if "не уложилась" in tail:
            return "over_budget"
        if "приёмка не дала вердикта" in tail:
            return "no_verdict"
        return None

    def cost(self, prefix):
        """Деньги вызова по журналу в stdout; None — журнала нет или цены модели нет."""
        import deepseek_tariff
        try:
            lines = prefix.with_suffix(".stdout.log").read_text().splitlines()
        except OSError:
            return None
        calls = []
        for line in lines:
            try:
                item = json.loads(line)
                calls.append([item["time"], item["sent"], item["hit"], item["out"]])
            except (ValueError, KeyError, TypeError):
                continue
        return deepseek_tariff.cost(self.model, calls)


BACKENDS = {backend.name: backend
            for backend in (CodexBackend, ClaudeBackend, ZooBackend, AiderBackend, DeepSeekReviewBackend)}
# Необязательная роль: теневой приёмщик. Ядро гоняет его рядом с настоящим, на том же
# дереве и том же промпте, и только пишет вердикт в журнал — решения он не принимает.
SHADOW_ROLE = "shadow_review"


def extract_json_object(text):
    """Достать объект результата из текста модели: она любит обрамить его разметкой.

    Берётся ПОСЛЕДНИЙ объект, который разбирается как JSON и несёт `status`, а не первая
    фигурная скобка: ночь 2026-09-27-0224 умерла в 05:27, потому что приёмщик процитировал
    код `{ timeout: DATA_READY_TIMEOUT }` раньше своего результата. Результат — последний
    вывод по инструкции, значит и искать его с конца.
    """
    decoder = json.JSONDecoder()
    found = parsed = None
    index = text.find("{")
    if index < 0:
        raise RuntimeError(f"В ответе нет JSON-объекта: {text[:400]}")
    while index >= 0:
        try:
            value, end = decoder.raw_decode(text, index)
        except ValueError:
            index = text.find("{", index + 1)
            continue
        if isinstance(value, dict):
            parsed = text[index:end]
            if "status" in value:
                found = parsed
        index = text.find("{", end)
    found = found or parsed
    if found is None:
        raise RuntimeError(f"В ответе нет JSON-объекта результата: {text[:400]}")
    return found


def load_routing(path, codex_binary=None, parallel=1):
    """Собрать исполнителей по ролям. Без файла — обе роли на Codex, как было до адаптеров.

    `parallel` — сколько авторов пишут разом; больше одного допустимо, только если автор
    работает в каталоге, который ему даёт ядро.
    """
    if path is None:
        options = {"binary": codex_binary} if codex_binary else {}
        return {role: CodexBackend(options) for role in ROLES}
    routing = json.loads(Path(path).read_text())
    backends = {}
    for role in ROLES:
        if role not in routing:
            raise ValueError(f"В маршрутизации нет роли {role}")
        options = dict(routing[role])
        name = options.pop("backend", None)
        if name not in BACKENDS:
            raise ValueError(f"Неизвестный бэкенд для роли {role}: {name}")
        if role not in getattr(BACKENDS[name], "roles", ROLES):
            raise ValueError(f"Бэкенд {name} не может быть в роли {role}")
        backends[role] = BACKENDS[name](options)
    if SHADOW_ROLE in routing:
        options = dict(routing[SHADOW_ROLE])
        name = options.pop("backend", None)
        if name not in BACKENDS or "review" not in getattr(BACKENDS[name], "roles", ROLES):
            raise ValueError(f"Теневой приёмщик должен уметь роль review: {name}")
        backends[SHADOW_ROLE] = BACKENDS[name](options)
    if backends["work"].name == backends["review"].name and backends["work"].options == backends["review"].options:
        # Политика прогона: приёмку делает не тот, кто писал. Один и тот же бэкенд
        # с одной и той же моделью превращает приёмку в самопроверку.
        raise ValueError("Автор и проверяющий заданы одинаково: приёмка станет самопроверкой")
    if parallel > 1 and not backends["work"].follows_root:
        # Ядро ждёт правок автора в его worktree, а автор правит основной checkout —
        # под ногами у приёмки и коммитов. `night-run.sh` по умолчанию ставит четыре автора,
        # поэтому отказ обязан быть здесь, до первой задачи, а не в памяти владельца.
        raise ValueError(f'Автор {backends["work"].name} не выбирает рабочий каталог и не может '
                         f"писать параллельно (--parallel {parallel}): нужен --parallel 1")
    return backends
