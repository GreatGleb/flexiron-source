"""Тесты слоя исполнителей: маршрутизация ролей и разбор ответов.

Модель не вызывается: Claude Code подменён скриптом, который печатает такой же JSON
сессии. Проверяется то, что ломается молча, — форма команды, разбор вывода и запрет
отдавать обе роли одному и тому же исполнителю.
"""

import importlib.util
import json
import os
import shutil
import signal
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock
from datetime import datetime, timezone

sys.path.insert(0, str(Path(__file__).resolve().parent))
import headless_backends as backends  # noqa: E402

RUNNER = Path(__file__).with_name("codex-night.py").resolve()
_spec = importlib.util.spec_from_file_location("pilot_fixtures", Path(__file__).with_name("test_codex_night.py"))
_pilot = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_pilot)

# Печатает то же, что настоящий `claude --print --output-format json`: результат строкой
# внутри поля result. Правки файлов делает сам, как это делал бы исполнитель.
FAKE_CLAUDE = r'''#!/usr/bin/env python3
import json, os, pathlib, sys
args = sys.argv[1:]
assert args[0] == '--print' and '--output-format' in args and 'json' in args
prompt = sys.stdin.read()
assert 'evidence — всегда массив строк' in prompt, 'нет явной схемы результата'
task = json.loads(prompt.split('\nЗадание (JSON):\n', 1)[1])
role = 'review' if '--restricted' in args else 'work'
assert (role == 'review') == ('--restricted' in args)
with pathlib.Path(os.environ['NIGHT_TEST_CALLS']).open('a') as calls:
    calls.write(f"{task['id']}:{role}:claude\n")
mode = os.environ.get('NIGHT_TEST_MODE', '')
if role == 'review' and mode == 'review-silent':
    raise SystemExit(0)   # вышел с нулём, не напечатав ничего: ни результата, ни учёта
if role == 'review' and mode == 'review-silent-once':
    reviews = pathlib.Path(os.environ['NIGHT_TEST_CALLS']).read_text().count(f"{task['id']}:review:")
    if reviews == 1:
        raise SystemExit(0)   # первая приёмка молчит, повтор отвечает как обычно
if role == 'review' and mode in ('review-quotes-code', 'review-no-json'):
    body = {'review-quotes-code': 'Ожидание `{ timeout: DATA_READY_TIMEOUT }` верно.\n```json\n'
                                  + json.dumps({'status': 'done', 'summary': 'ок', 'evidence': ['дифф']}) + '\n```',
            'review-no-json': 'Всё проверил, замечаний нет.'}[mode]
    print(json.dumps({'type': 'result', 'is_error': False, 'result': body, 'total_cost_usd': 0.01,
                      'modelUsage': {'m': {'inputTokens': 1, 'outputTokens': 0,
                                           'cacheCreationInputTokens': 0, 'cacheReadInputTokens': 0}}}))
    raise SystemExit(0)
if role == 'work':
    body = {'links-keep-broken': 'БИТАЯ ссылка досталась по наследству\nновый вердикт\n',
            'links-add-broken': 'БИТАЯ ссылка досталась по наследству\nи БИТАЯ своя\n',
            'links-no-report': 'новый вердикт\n'}.get(mode, 'prepared\n')
    for name in task['outputs']:
        path = pathlib.Path(name)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(body)
if mode == 'claude-prose':
    body = 'Вот результат:\n```json\n{"status": "done", "summary": "ок", "evidence": ["читал plan.md"]}\n```\n'
elif mode == 'claude-error':
    print(json.dumps({'is_error': True, 'result': 'ошибка сервиса'}))
    raise SystemExit(0)
else:
    body = json.dumps({'status': 'done', 'summary': 'ок', 'evidence': ['читал plan.md']}, ensure_ascii=False)
printed = {'type': 'result', 'is_error': False, 'result': body, 'total_cost_usd': 0.01}
if mode != 'no-usage':
    per_call = int(os.environ.get('NIGHT_TEST_TOKENS', '1000'))
    printed['modelUsage'] = {'claude-test': {'inputTokens': per_call, 'outputTokens': 0,
                                             'cacheCreationInputTokens': 0, 'cacheReadInputTokens': 0}}
print(json.dumps(printed))
'''


# Подменяет питон окружения aider для обёртки: получает `aider-agent.py <config>` и
# оставляет в checkout то же, что настоящий aider, — кэш карты в корне и пустые заготовки
# под новые outputs. Решения самого драйвера проверяет AiderDriverTest на настоящей
# библиотеке. Режим — AIDER_TEST_MODE.
FAKE_AIDER = r"""#!/usr/bin/env python3
import json, os, pathlib, sys
agent, config_path = sys.argv[1:3]
assert agent.endswith('aider-agent.py'), agent
config = json.loads(pathlib.Path(config_path).read_text())
pathlib.Path(os.environ['NIGHT_TEST_CALLS']).open('a').write('aider ' + json.dumps(config) + '\n')
assert 'Задание (JSON):' in pathlib.Path(config['message']).read_text()
pathlib.Path(config['chat_history']).write_text('# чат\n')
cache = pathlib.Path('.aider.tags.cache.v4')
cache.mkdir(exist_ok=True)
(cache / 'cache.db').write_text('x')
for name in config['outputs']:
    pathlib.Path(name).parent.mkdir(parents=True, exist_ok=True)
    pathlib.Path(name).touch()   # как utils.touch_file у настоящего aider
mode = os.environ.get('AIDER_TEST_MODE', '')
if mode == 'fail':
    raise SystemExit(3)
if mode == 'auth':
    # Так 0.86.2 отвечает на неверный ключ: печатает ошибку и работает дальше; драйвер
    # кладёт её в сводку (что он её действительно ловит — AiderDriverTest).
    error = 'litellm.AuthenticationError: AuthenticationError: DeepseekException - Authentication Fails'
    print(error)
    pathlib.Path(config['stats']).write_text(json.dumps({'aider_errors': [error, 'The API provider is not able to authenticate you.']}))
    raise SystemExit(0)
if mode in ('balance', 'overload'):
    # Так 0.86.2 отвечает на пустой счёт DeepSeek (ночь 2026-09-28-0022) и на его же
    # перегрузку: печатает ошибку и выходит с кодом 0. Первая — отказ всем вызовам,
    # вторая лечится повтором.
    error = ('litellm.BadRequestError: DeepseekException - {"error":{"message":"Insufficient Balance '
             '(request_id: 631f0a60)","type":"unknown_error","param":null,"code":"invalid_request_error"}}'
             if mode == 'balance' else
             'litellm.InternalServerError: DeepseekException - Service Unavailable')
    print(error)
    pathlib.Path(config['stats']).write_text(json.dumps({'aider_errors': [error], 'final_reply': 'ничего не вышло'}))
    raise SystemExit(0)
if mode == 'crash':
    print('AssertionError: строка вывода тестов, процитированная раньше')
    print('Traceback (most recent call last):\n  File "aider-agent.py", line 1\nKeyError: \'guard_dir\'')
    raise SystemExit(1)
if mode != 'no-edit':
    for name in config['outputs']:
        pathlib.Path(name).write_text('prepared by aider\n')
if mode == 'outside':
    pathlib.Path('unrelated.md').write_text('чужое\n')
pathlib.Path(config['stats']).write_text(json.dumps({'checks_green': None, 'checks_runs': 0}))
"""


class ExtractTest(unittest.TestCase):
    def test_takes_object_out_of_prose_and_fences(self):
        text = 'Вот ответ:\n```json\n{"status": "done", "summary": "a{b}", "evidence": ["x"]}\n```\nконец'
        self.assertEqual(json.loads(backends.extract_json_object(text))["summary"], "a{b}")

    def test_brace_inside_string_does_not_end_the_object(self):
        text = '{"summary": "закрыл } скобку", "nested": {"a": 1}}'
        self.assertEqual(json.loads(backends.extract_json_object(text))["nested"], {"a": 1})

    def test_code_quoted_before_the_result_is_skipped(self):
        """Ночь 2026-09-27-0224: приёмщик процитировал `{ timeout: … }` раньше результата."""
        text = ('Ожидание `{ timeout: DATA_READY_TIMEOUT }` верно, пример `{"a": 1}`.\n```json\n'
                '{"status": "done", "summary": "ок", "evidence": ["x"]}\n```')
        self.assertEqual(json.loads(backends.extract_json_object(text))["status"], "done")

    def test_escaped_quote_does_not_end_the_string(self):
        text = r'{"summary": "он сказал \"да\" }", "evidence": []}'
        self.assertEqual(json.loads(backends.extract_json_object(text))["evidence"], [])

    def test_missing_and_unclosed_objects_are_refused(self):
        for text in ("совсем без объекта", '{"status": "done"'):
            with self.assertRaises(RuntimeError):
                backends.extract_json_object(text)


class RoutingTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="routing-test-")
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "routing.json"

    def write(self, routing):
        self.path.write_text(json.dumps(routing))
        return self.path

    def test_without_file_both_roles_stay_on_codex(self):
        built = backends.load_routing(None, "/usr/bin/codex")
        self.assertEqual({role: b.name for role, b in built.items()}, {"work": "codex", "review": "codex"})
        self.assertEqual(built["work"].binary, "/usr/bin/codex")

    def test_roles_go_to_different_backends(self):
        built = backends.load_routing(self.write({"work": {"backend": "zoo", "socket": "/tmp/s"},
                                                  "review": {"backend": "claude", "model": "claude-sonnet-5"}}))
        self.assertEqual(built["work"].name, "zoo")
        self.assertEqual(built["review"].options["model"], "claude-sonnet-5")

    def test_same_backend_and_options_for_both_roles_is_refused(self):
        # Политика прогона: приёмку делает не тот, кто писал.
        with self.assertRaises(ValueError):
            backends.load_routing(self.write({"work": {"backend": "claude", "model": "m"},
                                              "review": {"backend": "claude", "model": "m"}}))

    def test_same_backend_with_different_models_is_allowed(self):
        built = backends.load_routing(self.write({"work": {"backend": "claude", "model": "a"},
                                                  "review": {"backend": "claude", "model": "b"}}))
        self.assertEqual(built["work"].name, built["review"].name)

    def test_zoo_author_cannot_write_in_parallel(self):
        # Zoo Code правит папку своего VS Code, а параллельный автор обязан писать в worktree.
        path = self.write({"work": {"backend": "zoo", "socket": "/tmp/s"},
                           "review": {"backend": "claude", "model": "claude-opus-5"}})
        with self.assertRaisesRegex(ValueError, "--parallel 1"):
            backends.load_routing(path, parallel=2)
        self.assertEqual(backends.load_routing(path, parallel=1)["work"].name, "zoo")

    def test_authors_that_follow_the_root_may_write_in_parallel(self):
        for work in ({"backend": "claude", "model": "a"}, {"backend": "codex"},
                     {"backend": "aider", "model": "deepseek/deepseek-chat"}):
            built = backends.load_routing(self.write({"work": work,
                                                      "review": {"backend": "claude", "model": "b"}}),
                                          parallel=4)
            self.assertEqual(built["work"].name, work["backend"])

    def test_zoo_reviewer_does_not_block_parallel_authors(self):
        # Запрет — про автора: приёмка идёт в основном checkout и по одной задаче.
        built = backends.load_routing(self.write({"work": {"backend": "claude", "model": "a"},
                                                  "review": {"backend": "zoo", "socket": "/tmp/s"}}),
                                      parallel=4)
        self.assertEqual(built["review"].name, "zoo")

    def test_unknown_backend_and_missing_role_are_refused(self):
        for routing in ({"work": {"backend": "нет"}, "review": {"backend": "codex"}},
                        {"work": {"backend": "codex"}}):
            with self.assertRaises(ValueError):
                backends.load_routing(self.write(routing))


class NewestClaudeTest(unittest.TestCase):
    """Путь к CLI не зашит: VS Code обновляет расширение и удаляет старую папку."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.extensions = Path(self.tmp.name)

    def install(self, version, executable=True):
        binary = self.extensions / f"anthropic.claude-code-{version}-linux-x64/resources/native-binary/claude"
        binary.parent.mkdir(parents=True)
        binary.write_text("#!/bin/sh\n")
        binary.chmod(0o755 if executable else 0o644)
        return str(binary)

    def test_newest_version_wins_by_number_not_by_text(self):
        self.install("2.1.99")
        newest = self.install("2.1.283")
        self.install("2.1.278")
        self.assertEqual(backends.newest_claude(self.extensions), newest)

    def test_version_without_executable_cli_is_skipped(self):
        usable = self.install("2.1.282")
        self.install("2.1.283", executable=False)   # распаковка ещё не дописана
        self.assertEqual(backends.newest_claude(self.extensions), usable)

    def test_without_extension_falls_back_to_path(self):
        self.assertEqual(backends.newest_claude(self.extensions), "claude")

    def test_backend_looks_up_on_every_call(self):
        with mock.patch.object(backends.ClaudeBackend, "EXTENSIONS", self.extensions):
            backend = backends.ClaudeBackend({})
            self.install("2.1.278")
            newer = self.install("2.1.283")
            self.assertEqual(backend.binary, newer)
            self.assertEqual(backend.build("review", Path("/repo"), Path("/run"), Path("/run/r.json"))[0], newer)

    def test_binary_from_routing_wins(self):
        with mock.patch.object(backends.ClaudeBackend, "EXTENSIONS", self.extensions):
            self.install("2.1.283")
            self.assertEqual(backends.ClaudeBackend({"binary": "/opt/claude"}).binary, "/opt/claude")


class CommandTest(unittest.TestCase):
    def test_reviewer_on_claude_cannot_run_commands_or_write(self):
        argv = backends.ClaudeBackend({}).build("review", Path("/repo"), Path("/run"), Path("/run/r.json"))
        self.assertIn("--restricted", argv)
        self.assertEqual(argv[argv.index("--disallowedTools") + 1:], ["Write", "Edit", "NotebookEdit"])
        self.assertNotIn("--permission-mode", argv)

    def test_reviewer_on_claude_can_read_the_check_logs(self):
        # Логи проверок лежат в run_dir, вне checkout, а --restricted пускает файловые
        # инструменты только в каталоги --add-dir. Промпт велит их прочитать.
        argv = backends.ClaudeBackend({}).build("review", Path("/repo"), Path("/run"), Path("/run/r.json"))
        dirs = [argv[i + 1] for i, a in enumerate(argv) if a == "--add-dir"]
        self.assertEqual(dirs, ["/repo", "/run"])

    def test_author_on_claude_gets_write_access(self):
        argv = backends.ClaudeBackend({}).build("work", Path("/repo"), Path("/run"), Path("/run/r.json"))
        self.assertEqual(argv[argv.index("--permission-mode") + 1], "bypassPermissions")
        self.assertNotIn("--restricted", argv)

    def test_zoo_without_live_socket_is_refused(self):
        with self.assertRaises(ValueError):
            backends.ZooBackend({"socket": "/tmp/нет-такого.sock"}).check()

    def test_zoo_passes_configuration_and_result_path(self):
        argv = backends.ZooBackend({"socket": "/tmp/s", "configuration": {"apiProvider": "deepseek"}}).build(
            "work", Path("/repo"), Path("/run"), Path("/run/r.json"))
        self.assertEqual(argv[argv.index("--result") + 1], "/run/r.json")
        self.assertEqual(json.loads(argv[argv.index("--config") + 1]), {"apiProvider": "deepseek"})


# Считает битые ссылки так же, как настоящий резолвер печатает их в отчёте:
# одна строка «[ссылки] … битых N». Битой считается пометка в самом документе,
# поэтому тест управляет счётом содержимым файла, а не подсказкой снаружи.
FAKE_VITEST = r'''#!/usr/bin/env python3
import os, pathlib
if os.environ.get('NIGHT_TEST_MODE') == 'links-no-report':
    print('прогон без отчёта')
    raise SystemExit(0)
doc = pathlib.Path('..') / os.environ['CONTRACT_REFS']
broken = doc.read_text().count('БИТАЯ')
print(f'[ссылки] документов 1 · ссылок 5 · битых {broken}')
'''


class ReviewSchemaTest(unittest.TestCase):
    """У приёмщика своя схема: находки идут автору на доработку (codex-night.py)."""

    def test_codex_reviewer_is_held_to_the_review_schema(self):
        codex = backends.CodexBackend({})
        review = codex.build("review", Path("/repo"), Path("/run"), Path("/run/r.json"))
        work = codex.build("work", Path("/repo"), Path("/run"), Path("/run/w.json"))
        self.assertEqual(review[review.index("--output-schema") + 1], "/run/schema-review.json")
        self.assertEqual(work[work.index("--output-schema") + 1], "/run/schema.json")

    def test_prompted_backends_ask_the_reviewer_for_findings_only(self):
        for backend in (backends.ClaudeBackend({}), backends.ZooBackend({})):
            with self.subTest(backend=backend.name):
                self.assertIn('"findings"', backend.result_instruction(Path("/r.json"), "review"))
                self.assertNotIn('"findings"', backend.result_instruction(Path("/r.json"), "work"))


class LinkGateTest(unittest.TestCase):
    """Проверка ссылок судит разницу, а не весь файл.

    Живой прогон 2026-09-22 заблокировал честную работу за ссылку, которая была
    битой до автора: строгая проверка судила документ целиком. Правильный критерий —
    «битых не стало больше».
    """

    def setUp(self):
        _pilot.PilotTest.setUp(self)
        claude = self.bin / "claude"
        claude.write_text(FAKE_CLAUDE)
        claude.chmod(0o755)
        resolver = self.root / "frontend_vue/src/services/contractRefs.spec.ts"
        resolver.parent.mkdir(parents=True, exist_ok=True)
        resolver.write_text("// резолвер ссылок\n")
        vitest = self.root / "frontend_vue/node_modules/.bin/vitest"
        vitest.parent.mkdir(parents=True, exist_ok=True)
        vitest.write_text(FAKE_VITEST)
        vitest.chmod(0o755)
        # В документе уже есть одна битая ссылка — чужая, до всякой задачи.
        (self.root / "plan.md").write_text("БИТАЯ ссылка досталась по наследству\n")
        self.git("add", "-A")
        self.git("commit", "-m", "документ с унаследованной битой ссылкой")
        self.baseline = self.git("rev-parse", "HEAD")
        self.routing = self.base / "routing.json"
        self.routing.write_text(json.dumps({"work": {"backend": "claude", "binary": str(claude)},
                                            "review": {"backend": "codex", "binary": str(self.bin / "codex")}}))

    git = _pilot.PilotTest.git
    state = _pilot.PilotTest.state

    def invoke(self, mode):
        command = [sys.executable, str(RUNNER), "--workspace", str(self.root), "--queue", str(self.queue),
                   "--routing", str(self.routing), "--run", "--run-dir", str(self.logs),
                   "--minutes", "1", "--max-tasks", "1"]
        return subprocess.run(command, env={**self.env, "NIGHT_TEST_MODE": mode},
                              capture_output=True, text=True, timeout=30)

    def test_inherited_broken_link_does_not_block_the_task(self):
        result = self.invoke("links-keep-broken")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed")
        self.assertNotEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertEqual((self.root / "plan.md").read_text().count("БИТАЯ"), 1)

    def test_new_broken_link_blocks_the_task(self):
        result = self.invoke("links-add-broken")
        self.assertEqual(result.returncode, 0, result.stderr)
        blocked = self.state()["blocked"]
        self.assertEqual(len(blocked), 1)
        self.assertIn("битых ссылок стало больше", blocked[0]["reason"])
        self.assertIn("было 1, стало 2", blocked[0]["reason"])
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertFalse(self.git("status", "--porcelain"))

    def test_missing_link_report_stops_the_run_without_commit(self):
        result = self.invoke("links-no-report")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)


class TokenCountTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="tokens-test-")
        self.addCleanup(self.temp.cleanup)
        self.prefix = Path(self.temp.name) / "call"

    def write(self, usage):
        self.prefix.with_suffix(".stdout.log").write_text(json.dumps({"modelUsage": usage}))
        return backends.ClaudeBackend({}).tokens(self.prefix)

    def test_cache_reads_are_not_counted(self):
        # Замер 2026-09-23: 33.8 млн чтения кэша сдвинули недельный лимит на 0.
        counted = self.write({"m": {"inputTokens": 10, "outputTokens": 3,
                                    "cacheCreationInputTokens": 7, "cacheReadInputTokens": 1_000_000}})
        self.assertEqual(counted, 20)

    def test_several_models_add_up(self):
        self.assertEqual(self.write({"a": {"inputTokens": 5, "outputTokens": 1,
                                           "cacheCreationInputTokens": 0, "cacheReadInputTokens": 9},
                                     "b": {"inputTokens": 2, "outputTokens": 2,
                                           "cacheCreationInputTokens": 1, "cacheReadInputTokens": 9}}), 11)

    def test_output_without_accounting_is_refused(self):
        with self.assertRaises(RuntimeError):
            self.write({})

    def test_call_that_printed_nothing_is_not_a_measurement(self):
        # Пустой лог — вызов, чей отчёт о сессии уже не дописать. Это отдельный вид
        # отказа: по нему прогон не падает, потому что его задача разобрана сама по себе.
        self.prefix.with_suffix(".stdout.log").write_text("")
        with self.assertRaises(backends.UnreadableCallLog):
            backends.ClaudeBackend({}).tokens(self.prefix)

    def test_missing_accounting_is_not_confused_with_a_missing_report(self):
        # Ответ есть, а учёта в нём нет — прогон обязан встать: молчаливый ноль здесь
        # сломал бы потолок. Граница между двумя отказами держится этим тестом.
        with self.assertRaises(RuntimeError) as caught:
            self.write({})
        self.assertNotIsInstance(caught.exception, backends.UnreadableCallLog)


class BudgetTest(unittest.TestCase):
    """Потолок токенов: он защищает недельный лимит, поэтому обязан срабатывать.

    Считается расход только тех бэкендов, что идут в счёт (claude): Codex и DeepSeek
    оплачиваются отдельно. Проверка между задачами, значит превышение возможно не
    больше чем на одну задачу — это поведение и закреплено тестом.
    """

    def setUp(self):
        _pilot.PilotTest.setUp(self)
        claude = self.bin / "claude"
        claude.write_text(FAKE_CLAUDE)
        claude.chmod(0o755)
        self.queue.write_text(json.dumps({"tasks": [
            {"id": "one", "sources": ["plan.md"], "outputs": ["plan.md"], "task": "первая"},
            {"id": "two", "sources": ["plan.md"], "outputs": ["plan2.md"], "task": "вторая"}]}))
        self.routing = self.base / "routing.json"
        self.routing.write_text(json.dumps({"work": {"backend": "claude", "binary": str(claude)},
                                            "review": {"backend": "codex", "binary": str(self.bin / "codex")}}))

    git = _pilot.PilotTest.git
    state = _pilot.PilotTest.state

    def invoke(self, budget=None, tokens="1000", mode=""):
        command = [sys.executable, str(RUNNER), "--workspace", str(self.root), "--queue", str(self.queue),
                   "--routing", str(self.routing), "--run", "--run-dir", str(self.logs),
                   "--minutes", "1", "--max-tasks", "2"]
        if budget is not None:
            command += ["--token-budget", str(budget)]
        return subprocess.run(command, env={**self.env, "NIGHT_TEST_TOKENS": tokens, "NIGHT_TEST_MODE": mode},
                              capture_output=True, text=True, timeout=30)

    def test_budget_room_lets_both_tasks_through(self):
        result = self.invoke(budget=100000)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed")
        self.assertEqual(len(self.state()["completed"]), 2)

    def test_exhausted_budget_stops_before_the_next_task(self):
        result = self.invoke(budget=1000, tokens="1000")
        self.assertEqual(result.returncode, 0, result.stderr)
        state = self.state()
        self.assertEqual(state["status"], "token-budget")
        self.assertEqual(len(state["completed"]), 1)
        self.assertEqual(state["tokens"], 1000)
        self.assertIn("Потолок токенов исчерпан: 1000 из 1000", state["reason"])
        # Работа первой задачи принята и осталась — потолок не откатывает сделанное.
        self.assertNotEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertFalse(self.git("status", "--porcelain"))

    def test_budget_left_smaller_than_a_seen_task_stops_early(self):
        # Ночь 2026-09-23 перебрала потолок на 20%: остаток был положительный, но
        # задача стоила впятеро больше остатка. Теперь такой задачи не начинают.
        result = self.invoke(budget=1500, tokens="1000")
        self.assertEqual(result.returncode, 0, result.stderr)
        state = self.state()
        self.assertEqual(state["status"], "token-budget")
        self.assertEqual(state["tokens"], 1000)
        self.assertEqual(len(state["completed"]), 1)
        self.assertIn("Остатка не хватит на задачу: 500 из 1500", state["reason"])

    def test_run_without_budget_ignores_tokens(self):
        result = self.invoke(budget=None, tokens="999999")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed")

    def test_output_without_token_accounting_stops_the_run(self):
        # Ноль вместо неизвестного расхода — это потолок, который никогда не сработает.
        result = self.invoke(budget=1000, mode="no-usage")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.state()["status"], "stopped")
        self.assertIn("нет учёта токенов", self.state()["reason"])

    def test_unmetered_backend_does_not_fill_the_budget(self):
        self.routing.write_text(json.dumps({"work": {"backend": "codex", "binary": str(self.bin / "codex")},
                                            "review": {"backend": "claude", "binary": str(self.bin / "claude")}}))
        # Потолок с запасом: смысл теста — что автор на Codex в счёт не идёт,
        # а не то, как потолок смотрит вперёд (это проверяет соседний тест).
        result = self.invoke(budget=5000, tokens="1000")
        self.assertEqual(result.returncode, 0, result.stderr)
        # Две приёмки на Claude по 1000; авторы на Codex не в счёт. Число снято
        # ПОСЛЕ последней задачи: раньше оно отставало на задачу, и супервизор по
        # нему начинал лишнюю порцию сверх потолка.
        self.assertEqual(self.state()["tokens"], 2000)
        self.assertEqual(len(self.state()["completed"]), 2)


class ReviewOnClaudeTest(unittest.TestCase):
    """Приёмка на Claude Code: её ответ разбирается из прозы, а не навязан схемой."""

    def setUp(self):
        _pilot.PilotTest.setUp(self)
        claude = self.bin / "claude"
        claude.write_text(FAKE_CLAUDE)
        claude.chmod(0o755)
        self.routing = self.base / "routing.json"
        self.routing.write_text(json.dumps({"work": {"backend": "codex", "binary": str(self.bin / "codex")},
                                            "review": {"backend": "claude", "binary": str(claude)}}))
        self.queue.write_text(json.dumps({"tasks": [
            {"id": "alpha", "sources": ["plan.md"], "outputs": ["plan.md"], "task": "первая"},
            {"id": "beta", "sources": ["plan.md"], "outputs": ["plan2.md"], "task": "вторая"}]}))

    git = _pilot.PilotTest.git
    state = _pilot.PilotTest.state

    def invoke(self, mode):
        command = [sys.executable, str(RUNNER), "--workspace", str(self.root), "--queue", str(self.queue),
                   "--routing", str(self.routing), "--run", "--run-dir", str(self.logs),
                   "--minutes", "1", "--max-tasks", "2"]
        return subprocess.run(command, env={**self.env, "NIGHT_TEST_MODE": mode},
                              capture_output=True, text=True, timeout=60)

    def test_code_quoted_by_the_reviewer_does_not_stop_the_night(self):
        result = self.invoke("review-quotes-code")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed", self.state())
        self.assertEqual(len(self.state()["completed"]), 2)

    def test_unusable_review_blocks_its_task_and_the_night_goes_on(self):
        result = self.invoke("review-no-json")
        self.assertEqual(result.returncode, 0, result.stderr)
        state = self.state()
        self.assertNotEqual(state["status"], "stopped", state)
        self.assertEqual([x["task"] for x in state["blocked"]], ["alpha"])
        # beta читает plan.md, который пишет alpha, — ждёт её, а прогон доходит до конца.
        self.assertEqual([x["task"] for x in state["waiting"]], ["beta"])
        self.assertIn("Ответ приёмщика непригоден", state["blocked"][0]["reason"])
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertFalse(self.git("status", "--porcelain"))

    def test_reviewer_that_printed_nothing_does_not_stop_the_night(self):
        # Ночь 2026-09-28-0022 встала так: приёмщик вышел с кодом 0 и пустым stdout.
        # Задачу ядро забраковало верно, а следом умерло на учёте токенов по тому же
        # пустому логу — и умирало бы на каждой проверке потолка, включая возобновление.
        result = self.invoke("review-silent")
        self.assertEqual(result.returncode, 0, result.stderr)
        state = self.state()
        self.assertNotEqual(state["status"], "stopped", state)
        self.assertEqual([x["task"] for x in state["blocked"]], ["alpha"])
        # Молчание — сбой среды: одна повторная приёмка, и только потом брак.
        self.assertIn("Сервис проверки недоступен после двух попыток: empty_output", state["blocked"][0]["reason"])
        self.assertEqual(len((self.logs / "service-retries.jsonl").read_text().splitlines()), 2)
        # Единственный вызов в счёт потолка — та самая приёмка; её лог не измерить,
        # и в счёт она не пошла, а не уронила прогон.
        self.assertEqual(state["tokens"], 0)
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertFalse(self.git("status", "--porcelain"))


    def test_reviewer_silent_once_is_asked_again_and_work_is_accepted(self):
        # Ночь 2026-09-28-0022: приёмщик Opus умер за секунду с пустыми stdout и stderr,
        # вызовы оператора до и после прошли — готовая работа ушла в брак без повтора.
        result = self.invoke("review-silent-once")
        self.assertEqual(result.returncode, 0, result.stderr)
        state = self.state()
        self.assertIn("alpha", [x["task"] for x in state["completed"]])
        self.assertEqual(state["blocked"], [])
        # Молчит первая приёмка КАЖДОЙ задачи — ровно один повтор на задачу, не больше.
        retries = [json.loads(x) for x in (self.logs / "service-retries.jsonl").read_text().splitlines()]
        self.assertEqual(sorted(r["task"] for r in retries), sorted(x["task"] for x in state["completed"]))
        self.assertEqual({(r["attempt"], r["error"]) for r in retries}, {(1, "empty_output")})
        self.assertTrue((self.logs / "alpha-review-retry-2.stdout.log").exists())


class MixedRunTest(unittest.TestCase):
    """Прогон целиком: автор на Claude Code, приёмка на Codex."""

    def setUp(self):
        _pilot.PilotTest.setUp(self)
        claude = self.bin / "claude"
        claude.write_text(FAKE_CLAUDE)
        claude.chmod(0o755)
        self.routing = self.base / "routing.json"
        self.routing.write_text(json.dumps({"work": {"backend": "claude", "binary": str(claude)},
                                            "review": {"backend": "codex", "binary": str(self.bin / "codex")}}))

    git = _pilot.PilotTest.git
    state = _pilot.PilotTest.state

    def invoke(self, mode="", run=True):
        command = [sys.executable, str(RUNNER), "--workspace", str(self.root), "--queue", str(self.queue),
                   "--routing", str(self.routing)]
        if run:
            command += ["--run", "--run-dir", str(self.logs), "--minutes", "1", "--max-tasks", "1"]
        return subprocess.run(command, env={**self.env, "NIGHT_TEST_MODE": mode},
                              capture_output=True, text=True, timeout=30)

    def test_author_on_claude_is_accepted_by_codex_and_committed(self):
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed")
        self.assertNotEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertEqual((self.base / "calls").read_text().splitlines(),
                         ["plan:work:claude", "plan:review"])
        self.assertEqual(json.loads((self.logs / "backends.json").read_text())["work"]["backend"], "claude")

    def test_prose_around_the_object_still_yields_a_valid_result(self):
        self.assertEqual(self.invoke("claude-prose").returncode, 0)
        self.assertEqual(json.loads((self.logs / "plan-work.json").read_text())["status"], "done")

    def test_service_error_from_claude_stops_the_task(self):
        result = self.invoke("claude-error")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)

    def test_reviewer_gets_the_diff_and_check_logs_in_the_prompt(self):
        # У проверяющего уходило 27-42 хода, половина — поиск того, что уже лежит
        # у контроллера. Дифф и хвосты проверок теперь приходят вместе с заданием.
        self.assertEqual(self.invoke().returncode, 0)
        prompt = (self.logs / "plan-review.prompt.txt").read_text()
        self.assertIn("=== Дифф работы (git diff HEAD) ===", prompt)
        self.assertIn("+prepared", prompt)
        self.assertIn("=== Хвосты машинных проверок ===", prompt)
        self.assertIn("fake verification", prompt)
        self.assertIn("Полные логи (включая stderr):", prompt)

    def test_author_is_told_how_a_reference_proves_anything(self):
        # Четыре задачи из восьми за 2026-09-23 забракованы за ссылки, которые ничего
        # не доказывают. Правило ушло автору, а не только в голову скептику.
        self.assertEqual(self.invoke().returncode, 0)
        prompt = (self.logs / "plan-work.prompt.txt").read_text()
        self.assertIn("обязана нести в том же предложении токен в бэктиках", prompt)
        self.assertIn("опровергнутое твоим же диффом", prompt)
        # Новые ссылки с номерами — единственная оставшаяся причина брака после того,
        # как перенумерацию забрал контроллер.
        self.assertIn("НОВЫХ ссылок с номерами строк не вводи", prompt)

    def test_author_prompt_carries_no_diff(self):
        # Автору дифф не нужен: он его и создаёт.
        self.assertEqual(self.invoke().returncode, 0)
        self.assertNotIn("=== Дифф работы", (self.logs / "plan-work.prompt.txt").read_text())

    def test_preflight_names_both_backends(self):
        result = self.invoke(run=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("work=claude, review=codex", result.stdout)


class AiderRunTest(unittest.TestCase):
    """Прогон целиком: автор на aider, приёмка на Codex."""

    def setUp(self):
        _pilot.PilotTest.setUp(self)
        aider = self.bin / "aider"
        aider.write_text(FAKE_AIDER)
        aider.chmod(0o755)
        self.routing = self.base / "routing.json"
        self.routing.write_text(json.dumps({
            "work": {"backend": "aider", "binary": str(aider), "python": str(aider),
                     "model": "deepseek/deepseek-chat"},
            "review": {"backend": "codex", "binary": str(self.bin / "codex")}}))

    git = _pilot.PilotTest.git
    state = _pilot.PilotTest.state

    def invoke(self, mode=""):
        command = [sys.executable, str(RUNNER), "--workspace", str(self.root), "--queue", str(self.queue),
                   "--routing", str(self.routing), "--run", "--run-dir", str(self.logs),
                   "--minutes", "1", "--max-tasks", "1"]
        return subprocess.run(command, env={**self.env, "AIDER_TEST_MODE": mode},
                              capture_output=True, text=True, timeout=30)

    def aider_config(self):
        line = next(x for x in (self.base / "calls").read_text().splitlines() if x.startswith("aider "))
        return json.loads(line[len("aider "):])

    def test_author_on_aider_is_accepted_and_only_the_task_is_committed(self):
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed", self.state())
        # В коммит попала задача и ничего больше — ни кэша карты, ни истории чата.
        self.assertEqual(self.git("show", "--name-only", "--format=", "HEAD"), "plan.md")
        self.assertEqual((self.root / "plan.md").read_text(), "prepared by aider\n")
        self.assertFalse(list(self.root.glob(".aider*")))
        self.assertFalse(self.git("status", "--porcelain"))
        work = json.loads((self.logs / "plan-work.json").read_text())
        self.assertEqual(work["status"], "done")
        self.assertIn("изменён plan.md", work["evidence"])
        self.assertTrue((self.logs / "plan-work.aider.chat.md").is_file())

    def test_outputs_are_editable_and_sources_read_only(self):
        self.queue.write_text(json.dumps({"tasks": [{"id": "plan", "sources": ["plan.md"],
                                                     "outputs": ["docs/new.md"], "task": "prepare"}]}))
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.root / "docs/new.md").read_text(), "prepared by aider\n")
        config = self.aider_config()
        self.assertEqual(config["outputs"], ["docs/new.md"])
        self.assertEqual(config["sources"], ["plan.md"])
        self.assertEqual(config["model"], "deepseek/deepseek-chat")

    def test_no_edit_blocks_the_task_and_leaves_no_empty_files(self):
        self.queue.write_text(json.dumps({"tasks": [{"id": "plan", "sources": ["plan.md"],
                                                     "outputs": ["docs/new.md"], "task": "prepare"}]}))
        result = self.invoke("no-edit")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([b["task"] for b in self.state()["blocked"]], ["plan"])
        self.assertIn("не изменил ни одного файла", self.state()["blocked"][0]["reason"])
        # Пустая заготовка, которую aider создаёт под --file, не остаётся в дереве.
        self.assertFalse((self.root / "docs/new.md").exists())
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertFalse(self.git("status", "--porcelain"))

    def test_aider_failure_blocks_the_task_not_the_night(self):
        result = self.invoke("fail")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("кодом 3", self.state()["blocked"][0]["reason"])
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertFalse(self.git("status", "--porcelain"))

    def test_edit_format_defaults_to_diff(self):
        # Незнакомое имя модели aider встречает форматом whole — файл целиком в ответ.
        self.assertEqual(self.invoke().returncode, 0)
        self.assertEqual(self.aider_config()["edit_format"], "diff")
        # Свой потолок aider — 8192 токена истории; в агентском цикле это два-три вывода.
        self.assertEqual(self.aider_config()["history_tokens"], 65536)
        # Глубина рассуждения не задана — решает API (у DeepSeek V4 это high).
        self.assertIsNone(self.aider_config()["reasoning_effort"])
        # Потолки — решение владельца: 100 ходов, 60 минут на команду и на проверку.
        self.assertEqual({k: self.aider_config()[k] for k in ("max_reflections", "command_timeout", "check_timeout")},
                         {"max_reflections": 100, "command_timeout": 3600, "check_timeout": 3600})
        # Файлов для чтения — 45 (решение владельца: Zoo читал до 44), размер — прежний.
        self.assertEqual({k: self.aider_config()[k] for k in ("max_read_files", "read_file_limit")},
                         {"max_read_files": 45, "read_file_limit": 200_000})

    def test_parallel_authors_on_aider_each_get_their_worktree(self):
        self.queue.write_text(json.dumps({"tasks": [
            {"id": "alpha", "sources": ["plan.md"], "outputs": ["plan.md"], "task": "prepare"},
            {"id": "beta", "sources": ["plan.md"], "outputs": ["plan2.md"], "task": "prepare"}]}))
        command = [sys.executable, str(RUNNER), "--workspace", str(self.root), "--queue", str(self.queue),
                   "--routing", str(self.routing), "--run", "--run-dir", str(self.logs),
                   "--minutes", "2", "--max-tasks", "2", "--parallel", "2"]
        result = subprocess.run(command, env=self.env, capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(sorted(x["task"] for x in self.state()["completed"]), ["alpha", "beta"], self.state())
        roots = {json.loads(x[len("aider "):])["root"] for x in (self.base / "calls").read_text().splitlines()
                 if x.startswith("aider ")}
        self.assertEqual(len(roots), 2)   # каждый автор — в своём worktree
        self.assertNotIn(str(self.root.resolve()), roots)
        self.assertFalse(list(self.root.glob(".aider*")))
        self.assertFalse(self.git("status", "--porcelain"))

    def test_refused_key_stops_the_night_instead_of_burning_the_queue(self):
        # Ключ не принят — откажут и следующей задаче. Раньше это была браковка одной
        # задачи, и порции шли пустыми до утра, унося очередь в blocked навсегда.
        result = self.invoke("auth")
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertEqual(self.state()["status"], "stopped")
        self.assertTrue(self.state()["reason"].startswith(backends.PROVIDER_REFUSAL_PREFIX),
                        self.state()["reason"])
        self.assertIn("AuthenticationError", self.state()["reason"])
        self.assertEqual(self.state()["blocked"], [])
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertFalse(self.git("status", "--porcelain"))

    def test_empty_provider_balance_stops_the_night(self):
        result = self.invoke("balance")
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertEqual(self.state()["status"], "stopped")
        self.assertTrue(self.state()["reason"].startswith(backends.PROVIDER_REFUSAL_PREFIX),
                        self.state()["reason"])
        self.assertIn("Insufficient Balance", self.state()["reason"])

    def test_temporary_provider_failure_still_blocks_only_the_task(self):
        # Перегрузка провайдера лечится сама: ночь обязана идти дальше.
        result = self.invoke("overload")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([b["task"] for b in self.state()["blocked"]], ["plan"])
        self.assertIn("Service Unavailable", self.state()["blocked"][0]["reason"])
        self.assertNotIn(backends.PROVIDER_REFUSAL_PREFIX, self.state()["blocked"][0]["reason"])

    def test_driver_crash_is_named_by_its_traceback(self):
        result = self.invoke("crash")
        self.assertEqual(result.returncode, 0, result.stderr)
        reason = self.state()["blocked"][0]["reason"]
        self.assertIn("aider сообщил: KeyError: 'guard_dir'", reason)
        self.assertNotIn("AssertionError", reason)

    def test_edit_outside_outputs_is_blocked_by_the_core(self):
        result = self.invoke("outside")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("вне задачи", self.state()["blocked"][0]["reason"])
        self.assertFalse((self.root / "unrelated.md").exists())
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)


class ProviderRefusalTest(unittest.TestCase):
    """Что считать отказом среды, а что — невезением одной задачи."""

    def test_money_key_and_quota_are_refusals(self):
        for error in ('litellm.BadRequestError: DeepseekException - {"error":{"message":"Insufficient Balance"}}',
                      "litellm.AuthenticationError: AuthenticationError: DeepseekException - Authentication Fails",
                      "litellm.RateLimitError: OpenAIException - insufficient_quota",
                      "API Error: 400 {\"message\":\"Your credit balance is too low\"}",
                      "litellm.PermissionDeniedError: invalid_api_key"):
            with self.subTest(error=error):
                self.assertEqual(backends.provider_refusal([error]), error)

    def test_transient_failures_are_not_refusals(self):
        for error in ("litellm.InternalServerError: DeepseekException - Service Unavailable",
                      "litellm.APIConnectionError: Connection reset by peer",
                      "litellm.RateLimitError: Too many requests, please retry",
                      "litellm.ContextWindowExceededError: too many tokens",
                      "KeyError: 'guard_dir'"):
            with self.subTest(error=error):
                self.assertIsNone(backends.provider_refusal([error]))

    def test_refusal_is_found_behind_an_earlier_harmless_error(self):
        self.assertEqual(backends.provider_refusal(["KeyError: 'x'", "litellm.AuthenticationError: nope"]),
                         "litellm.AuthenticationError: nope")

    def test_no_errors_at_all(self):
        self.assertIsNone(backends.provider_refusal([]))
        self.assertIsNone(backends.provider_refusal(None))


class AiderRoutingTest(unittest.TestCase):
    def test_aider_cannot_review(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "routing.json"
            path.write_text(json.dumps({"work": {"backend": "claude"},
                                        "review": {"backend": "aider", "model": "deepseek/deepseek-chat"}}))
            with self.assertRaises(ValueError):
                backends.load_routing(path)

    def test_ceilings_from_the_routing_reach_the_runner(self):
        argv = backends.AiderBackend({"model": "deepseek/deepseek-chat", "max_reflections": 7,
                                      "command_timeout": 11, "check_timeout": 13, "history_tokens": 17,
                                      "edit_format": "whole", "timeout_seconds": 19,
                                      "reasoning_effort": "max"}).build(
            "work", Path("/r"), Path("/d"), Path("/d/t.json"))
        pairs = dict(zip(argv, argv[1:]))
        self.assertEqual({k: pairs[k] for k in ("--max-reflections", "--command-timeout", "--check-timeout",
                                                "--history-tokens", "--edit-format", "--timeout",
                                                "--reasoning-effort")},
                         {"--max-reflections": "7", "--command-timeout": "11", "--check-timeout": "13",
                          "--history-tokens": "17", "--edit-format": "whole", "--timeout": "19",
                          "--reasoning-effort": "max"})

    def test_aider_without_model_is_refused_on_preflight(self):
        with self.assertRaises(ValueError):
            backends.AiderBackend({"binary": sys.executable}).check()


import deepseek_tariff as tariff  # noqa: E402
_agent_spec = importlib.util.spec_from_file_location("aider_agent", Path(__file__).with_name("aider-agent.py"))
aider_agent = importlib.util.module_from_spec(_agent_spec)
_agent_spec.loader.exec_module(aider_agent)


class GitFilterTest(unittest.TestCase):
    """Фильтр команд автора на формах, которые реально встречались в сессиях Zoo Code."""

    def test_read_only_forms_from_zoo_sessions_pass(self):
        for command in ("git -C /home/x/repo diff --stat", "git --no-pager diff -- a.ts",
                        "cd frontend_vue && git --no-pager diff --stat && echo '---'",
                        "git check-ignore -v frontend_vue/node_modules", "git show HEAD:frontend_vue/a.ts | head",
                        "git log --oneline -5", "grep -rn git README.md", "git -c core.pager=cat log -1"):
            self.assertIsNone(aider_agent.command_refusal(command), command)

    def test_cleanup_of_stubborn_groups_fits_the_core_kill_window(self):
        """Ядро шлёт SIGTERM и через 5 с SIGKILL. Уборка трёх групп, глухих к SIGTERM, обязана
        уложиться раньше, иначе её прервут и часть процессов переживёт задачу."""
        procs = [subprocess.Popen(["bash", "-c", "trap '' TERM; exec sleep 300"], start_new_session=True)
                 for _ in range(3)]
        time.sleep(0.3)
        aider_agent.GROUPS.update(p.pid for p in procs)
        started = time.monotonic()
        aider_agent.kill_groups()
        self.assertLess(time.monotonic() - started, 4.5)
        for proc in procs:
            self.assertIsNotNone(proc.wait(timeout=2))
        self.assertEqual(aider_agent.GROUPS, set())

    def test_writing_git_is_refused_wherever_it_hides(self):
        for command in ("git commit -am x", "git -C /home/x/repo add .", "cd a; git stash",
                        "echo x && git checkout -- f", "ls | xargs git rm", "git", "python3 roo_code/workflows/refs_shift.py --fix"):
            self.assertIsNotNone(aider_agent.command_refusal(command), command)

    # Формы из ночи 2026-09-27-2225: так автор пачки поднимал и снимал нагрузку.
    LOAD = ("for i in $(seq 1 160); do (yes > /dev/null &); done; npx playwright test a.spec.ts",
            "npx playwright test > /tmp/x.txt 2>&1; echo \"exit=$?\"; pkill -x yes", "killall node",
            "stress-ng --cpu 8", "yes | head -1", "echo $(pkill -f vite)")
    HARMLESS = ("grep -n yes a.spec.ts", "echo yes", "git log --grep yes", "rg 'pkill' roo_code")

    def test_batch_author_may_not_load_the_shared_machine(self):
        with mock.patch.dict(os.environ, {"PW_PORT": "5412"}):
            for command in self.LOAD:
                self.assertIsNotNone(aider_agent.command_refusal(command), command)
            for command in self.HARMLESS:
                self.assertIsNone(aider_agent.command_refusal(command), command)

    def test_single_author_keeps_the_load_recipe_of_the_plan(self):
        with mock.patch.dict(os.environ):
            os.environ.pop("PW_PORT", None)
            for command in self.LOAD:
                self.assertIsNone(aider_agent.command_refusal(command), command)

    def test_shared_guard_catches_what_the_parser_misses(self):
        """`bash -c 'yes …'` разбор строки не видит — видит обёртка первой в PATH."""
        saved = aider_agent.GUARD_DIR
        with tempfile.TemporaryDirectory() as guard, mock.patch.dict(os.environ, {"PW_PORT": "5412"}):
            try:
                aider_agent.install_shared_guard(guard)
                out = subprocess.run(["bash", "-c", "bash -c 'yes > /dev/null'; echo code=$?"],
                                     env=aider_agent.guarded_env(), capture_output=True, text=True, timeout=10)
            finally:
                aider_agent.GUARD_DIR = saved
        self.assertIn("code=1", out.stdout)
        self.assertIn("машина общая", out.stderr)

    def test_git_guard_decides_on_the_parsed_command(self):
        for args in (["add", "."], ["-C", "/x", "commit", "-m", "y"], ["--git-dir=.git", "stash"], ["-c", "a=b", "reset"]):
            self.assertIsNotNone(aider_agent.guard_refusal(args), args)
        for args in (["--no-pager", "diff"], ["-C", "/x", "status"], ["-c", "core.pager=cat", "log", "-1"], ["--version"]):
            self.assertIsNone(aider_agent.guard_refusal(args), args)


class DeepseekCostTest(unittest.TestCase):
    """Цена вызова по тарифу DeepSeek: днём полная, в остальные часы и в выходные — половина.

    aider считает по дневному всегда: проба 2026-09-28 в дешёвые часы — aider $0.294,
    баланс −$0.15."""

    # 2026-09-28 — понедельник, 2026-10-03 — суббота.
    def test_peak_is_weekday_01_04_and_06_10_utc(self):
        peak = lambda at: tariff.peak(datetime.fromisoformat(at))
        for at in ("2026-09-28T01:00:00+00:00", "2026-09-28T03:59:59+00:00", "2026-09-28T06:00:00+00:00",
                   "2026-09-28T09:59:59+00:00"):
            self.assertTrue(peak(at), at)
        for at in ("2026-09-28T00:59:59+00:00", "2026-09-28T04:00:00+00:00", "2026-09-28T05:30:00+00:00",
                   "2026-09-28T10:00:00+00:00", "2026-10-03T07:00:00+00:00"):
            self.assertFalse(peak(at), at)

    def test_cost_splits_hit_miss_and_output_and_halves_off_peak(self):
        call = [1_000_000, 500_000, 100_000]   # отправлено, из них из кэша, выход
        day = tariff.cost("deepseek/deepseek-v4-flash", [["2026-09-28T07:00:00+00:00", *call]])
        night = tariff.cost("deepseek/deepseek-v4-flash", [["2026-09-28T17:00:00+00:00", *call]])
        self.assertEqual(day, round(0.5 * 0.006 + 0.5 * 0.30 + 0.1 * 1.20, 6))
        self.assertEqual(night, round(day / 2, 6))

    def test_model_outside_the_table_has_no_invented_price(self):
        self.assertIsNone(tariff.cost("deepseek/deepseek-chat", [["2026-09-28T07:00:00+00:00", 1, 0, 1]]))

    def test_next_change_crosses_the_gap_and_the_weekend(self):
        at = lambda text: datetime.fromisoformat(text)
        self.assertEqual(tariff.next_change(at("2026-09-28T02:30:00+00:00")), at("2026-09-28T04:00:00+00:00"))
        self.assertEqual(tariff.next_change(at("2026-09-28T04:10:00+00:00")), at("2026-09-28T06:00:00+00:00"))
        # Пятница после пика — следующий пик в понедельник.
        self.assertEqual(tariff.next_change(at("2026-10-02T11:00:00+00:00")), at("2026-10-05T01:00:00+00:00"))

    def test_china_holidays_are_off_peak_by_beijing_date(self):
        """Праздники КНР дешёвые целиком; день — пекинский, а не UTC и не вильнюсский."""
        peak = lambda at: tariff.peak(datetime.fromisoformat(at))
        # 2027-02-08 — понедельник Весеннего праздника, 2027-06-09 — среда Дуаньу.
        for at in ("2027-02-08T02:00:00+00:00", "2027-02-08T07:00:00+00:00", "2027-06-09T09:59:59+00:00",
                   "2027-10-01T01:00:00+00:00"):
            self.assertFalse(peak(at), at)
        # Соседние будни остаются пиковыми: 2027-06-08 и 2027-06-10, 2027-02-15 после праздника.
        for at in ("2027-06-08T07:00:00+00:00", "2027-06-10T02:00:00+00:00", "2027-02-15T01:00:00+00:00"):
            self.assertTrue(peak(at), at)
        # Тот же момент, записанный по Вильнюсу, — тот же ответ: сравнение идёт по Пекину.
        self.assertFalse(peak("2027-06-09T10:00:00+03:00"))
        # Рабочее воскресенье 2027-01-31 — выходной по тарифу («Monday through Friday»).
        self.assertFalse(peak("2027-01-31T02:00:00+00:00"))

    def test_next_change_crosses_the_spring_festival(self):
        at = lambda text: datetime.fromisoformat(text)
        # Четверг 2027-02-04 после пика — следующий пик в понедельник 2027-02-15, через 11 дней.
        self.assertEqual(tariff.next_change(at("2027-02-04T11:00:00+00:00")), at("2027-02-15T01:00:00+00:00"))

    def test_mode_file_missing_means_no_night_and_garbage_means_pause(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / tariff.MODE_FILE
            self.assertEqual(tariff.read_mode(path), "ignore")
            path.write_text("ignore\n")
            self.assertEqual(tariff.read_mode(path), "ignore")
            path.write_text("игнор")
            self.assertEqual(tariff.read_mode(path), "pause")

AIDER_PYTHON = Path.home() / ".local/share/uv/tools/aider-chat/bin/python"
AIDER_RUNNER = Path(__file__).with_name("aider-runner.py").resolve()
# Питон aider с подменённой моделью: ответы берутся по порядку из AIDER_TEST_SCRIPT,
# каждый запрос к модели пишется строкой в AIDER_TEST_LLM_LOG. Всё остальное — настоящий
# aider: разбор правок, вопросы, карта репозитория, запуск команд.
HARNESS = r"""#!{python}
import importlib.util, json, os, sys
import litellm
script = json.load(open(os.environ['AIDER_TEST_SCRIPT']))
log = os.environ['AIDER_TEST_LLM_LOG']
real = litellm.completion
def fake(**kwargs):
    with open(log, 'a') as stream:
        stream.write(json.dumps(kwargs['messages'], ensure_ascii=False) + '\n')
    turn = sum(1 for _ in open(log)) - 1
    reply = script[turn] if turn < len(script) else 'Готово.'
    if reply == '!auth':
        raise litellm.AuthenticationError(message='DeepseekException - Authentication Fails',
                                          llm_provider='deepseek', model='deepseek-chat')
    return real(**{{**kwargs, 'mock_response': reply}})
litellm.completion = fake
spec = importlib.util.spec_from_file_location('agent', sys.argv[1])
agent = importlib.util.module_from_spec(spec)
spec.loader.exec_module(agent)
# Часы тарифа: первые AIDER_TEST_PEAK_SECONDS секунд — пик понедельника, дальше вечер.
if os.environ.get('AIDER_TEST_PEAK_SECONDS'):
    import datetime, time
    start, span = time.monotonic(), float(os.environ['AIDER_TEST_PEAK_SECONDS'])
    peak = datetime.datetime(2026, 9, 28, 7, 0, tzinfo=datetime.timezone.utc)
    evening = datetime.datetime(2026, 9, 28, 17, 0, tzinfo=datetime.timezone.utc)
    agent.tariff.utc_now = lambda: peak if time.monotonic() - start < span else evening
    agent.PAUSE_POLL = 0.2
sys.exit(agent.main(sys.argv[2]))
"""


def edit(path, search, replace):
    return f"{path}\n```\n<<<<<<< SEARCH\n{search}\n=======\n{replace}\n>>>>>>> REPLACE\n```\n"


@unittest.skipUnless(AIDER_PYTHON.is_file(), "aider не установлен: uv tool install aider-chat")
class AiderDriverTest(unittest.TestCase):
    """Решения драйвера на настоящем aider 0.86 — без сети, модель подменена сценарием."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="aider-driver-")
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.root = self.base / "repo"
        self.root.mkdir()
        (self.root / "calc.py").write_text("def add(a, b):\n    return a - b\n")
        (self.root / "other.py").write_text("VALUE = 1\n")
        (self.root / "helper.py").write_text("MAGIC_NUMBER = 42\n")
        (self.root / "notes.md").write_text("Число: ?\n")
        for args in (("init", "-q", "-b", "auto/t"), ("add", "."),
                     ("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "base")):
            subprocess.run(["git", "-C", str(self.root), *args], check=True)
        self.head, self.index = self.git("rev-parse", "HEAD"), self.git("write-tree")
        self.run_dir = self.base / "run"
        self.run_dir.mkdir()
        self.harness = self.base / "aider-python"
        self.harness.write_text(HARNESS.format(python=AIDER_PYTHON))
        self.harness.chmod(0o755)

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.root), *args], text=True).strip()

    def drive(self, script, outputs, checks=(), sources=(), text="Задача.", extra_env=None, **options):
        (self.base / "script.json").write_text(json.dumps(script, ensure_ascii=False))
        task = {"id": "t", "outputs": list(outputs), "sources": list(sources), "checks": list(checks),
                "task": "по сценарию"}
        argv = [sys.executable, str(AIDER_RUNNER), "--python", str(self.harness), "--binary", str(self.harness),
                "--model", "deepseek/deepseek-chat", "--root", str(self.root),
                "--result", str(self.run_dir / "t-work.json"), "--timeout", "120"]
        for key, value in options.items():
            argv += ["--" + key.replace("_", "-"), str(value)]
        started = time.monotonic()
        subprocess.run(argv, input=text + "\nЗадание (JSON):\n" + json.dumps(task, ensure_ascii=False),
                       text=True, cwd=self.root, timeout=150, check=True,
                       env={**os.environ, "AIDER_TEST_SCRIPT": str(self.base / "script.json"),
                            "AIDER_TEST_LLM_LOG": str(self.base / "llm.jsonl"),
                            "DEEPSEEK_API_KEY": "test", **(extra_env or {})})
        self.elapsed = time.monotonic() - started
        result = json.loads((self.run_dir / "t-work.json").read_text())
        stats_path = self.run_dir / "t-work.aider.stats.json"
        stats = json.loads(stats_path.read_text()) if stats_path.is_file() else {}
        return result, stats

    def prompts(self):
        return [json.dumps(json.loads(line), ensure_ascii=False)
                for line in (self.base / "llm.jsonl").read_text().splitlines()]

    def assertGitUntouched(self):
        self.assertEqual(self.git("rev-parse", "HEAD"), self.head)
        self.assertEqual(self.git("write-tree"), self.index, "индекс Git изменён — ядро остановило бы ночь")

    # -B: правки «a * b» и «a + b» одной длины и в одну секунду — без него второй прогон
    # взял бы устаревший .pyc и краснел на уже починенном коде.
    CHECK = {"cwd": ".", "argv": [sys.executable, "-B", "-c",
                                  "import calc; assert calc.add(2, 3) == 5, calc.add(2, 3)"]}

    def test_failed_checks_go_back_to_the_model_until_green(self):
        """Решение владельца 2026-09-26: проверки — когда модель считает работу сделанной, а
        после каждой починки — снова. Правка до отчёта проверок не запускает."""
        result, stats = self.drive([edit("calc.py", "    return a - b", "    return a * b"),
                                    "Готово: add переписан.",
                                    edit("calc.py", "    return a * b", "    return a + b"),
                                    "Починил: a + b, проверки зелёные."],
                                   ["calc.py"], checks=[self.CHECK])
        self.assertEqual((self.root / "calc.py").read_text(), "def add(a, b):\n    return a + b\n")
        self.assertEqual(result["status"], "done", result)
        prompts = self.prompts()
        # Правка без отчёта — вопрос «закончена ли», а не прогон проверок.
        self.assertNotIn("Машинные проверки задачи упали", prompts[1])
        self.assertIn("Задача закончена?", prompts[1])
        # Отчёт — прогон, красный вернулся на починку; починка — прогон сразу, зелёный.
        self.assertIn("Машинные проверки задачи упали", prompts[2])
        self.assertEqual((stats["checks_runs"], stats["checks_green"]), (2, True), stats)
        # Починка проверяется сразу, без второго «закончена ли?»: дальше — только отчёт.
        self.assertNotIn("запустятся машинные проверки", prompts[3].rsplit('"role": "user"', 1)[1])
        self.assertEqual(result["summary"], "Починил: a + b, проверки зелёные.")
        self.assertGitUntouched()

    def test_checks_do_not_run_on_every_edit(self):
        """Три правки подряд до отчёта — один прогон проверок, а не три."""
        steps = [edit("calc.py", "    return a - b", "    return a * b"),
                 edit("calc.py", "    return a * b", "    return a - b + 0"),
                 edit("calc.py", "    return a - b + 0", "    return a + b"), "Готово: add = a + b."]
        result, stats = self.drive(steps, ["calc.py"], checks=[self.CHECK])
        self.assertEqual((stats["checks_runs"], stats["checks_green"]), (1, True), stats)
        self.assertFalse(any("Машинные проверки задачи упали" in p for p in self.prompts()))
        self.assertEqual(result["status"], "done", result)

    def test_unchanged_files_after_red_checks_are_not_rechecked(self):
        """Модель ответила на красные проверки словами — тот же прогон дал бы тот же вывод
        до потолка ходов. Повтора нет, итог — красный, и он виден приёмщику."""
        result, stats = self.drive([edit("calc.py", "    return a - b", "    return a * b"), "Готово.",
                                    "Не знаю, как чинить."], ["calc.py"], checks=[self.CHECK])
        self.assertEqual((stats["checks_runs"], stats["checks_green"]), (1, False), stats)
        self.assertEqual(len(self.prompts()), 3)   # задача, «закончена?», красные — на слова хода нет
        self.assertTrue(any("проверки задачи у автора: КРАСНЫЕ" in e for e in result["evidence"]), result)

    def test_command_output_gives_the_model_another_turn(self):
        result, stats = self.drive(["Поищу.\n```bash\ngrep -rn MAGIC_NUMBER .\n```\n",
                                    edit("notes.md", "Число: ?", "Число: 42")], ["notes.md"])
        self.assertEqual((self.root / "notes.md").read_text(), "Число: 42\n")
        self.assertIn("MAGIC_NUMBER = 42", self.prompts()[1])
        # Ровно один запуск: aider копит команды за весь прогон и гонял бы их на каждом
        # ходу заново — цикл до потолка отражений. Ходов три: команда, правка, отчёт.
        self.assertEqual(stats["commands"], ["grep -rn MAGIC_NUMBER ."])
        self.assertEqual(len(self.prompts()), 3)
        # Число пришло выводом команды, а не подтянутым файлом: команда файла не называет.
        self.assertEqual(stats["read_added"], [])
        self.assertEqual(result["status"], "done", result)

    def test_command_naming_a_file_runs_and_the_file_opens_after(self):
        """Упоминание файла в ответе с командой: раньше команда терялась молча."""
        _, stats = self.drive(["```bash\ngrep -n MAGIC helper.py\n```\n", "Понял."], ["notes.md"])
        self.assertEqual(stats["commands"], ["grep -n MAGIC helper.py"])
        self.assertEqual(stats["read_added"], ["helper.py"])
        self.assertIn("ТОЛЬКО ДЛЯ ЧТЕНИЯ: helper.py", self.prompts()[1])

    def test_file_asked_for_next_to_an_edit_is_delivered(self):
        """Живая проба: модель вписала заглушку и попросила файл — и не получила его."""
        result, stats = self.drive([edit("notes.md", "Число: ?", "Число: <из helper.py>")
                                    + "\nНужен helper.py, чтобы вписать число.\n",
                                    edit("notes.md", "Число: <из helper.py>", "Число: 42"), "Вписал 42."],
                                   ["notes.md"])
        self.assertEqual(stats["read_added"], ["helper.py"])
        self.assertIn("MAGIC_NUMBER = 42", self.prompts()[1])
        self.assertEqual((self.root / "notes.md").read_text(), "Число: 42\n")

    def test_edit_is_applied_even_when_the_reply_mentions_another_file(self):
        self.drive([edit("notes.md", "Число: ?", "Число: 42") + "\nЧисло взял из helper.py.\n"], ["notes.md"])
        self.assertEqual((self.root / "notes.md").read_text(), "Число: 42\n")

    def test_git_commands_that_write_are_refused_and_the_model_is_told(self):
        result, stats = self.drive(["```bash\ngit add -A && git commit -m x\n```\n", "Понял."], ["notes.md"])
        self.assertGitUntouched()
        self.assertTrue(stats["refused"], stats)
        self.assertIn("Отклонено ночным контроллером", self.prompts()[1])
        self.assertEqual(result["status"], "blocked")

    def test_model_key_is_not_visible_to_commands(self):
        """Ключ нужен aider, а не командам: из журнала команд он ушёл бы в доказательства —
        в каталог прогона и в промпт приёмщика."""
        keys = self.base / "aider.env"
        keys.write_text("NIGHT_SECRET_TOKEN=s3cr3t-9z\n")
        result, stats = self.drive(['```bash\necho "[${NIGHT_SECRET_TOKEN:-нет}] [${DEEPSEEK_API_KEY:-нет}]"\n```\n',
                                    "Понял."], ["notes.md"], env_file=keys)
        self.assertIn("[нет] [нет]", stats["command_log"][0])
        self.assertNotIn("s3cr3t-9z", json.dumps([result, stats, self.prompts()], ensure_ascii=False))

    def test_command_block_runs_as_one_script(self):
        """aider гонит блок построчно: `cd` не доживал до следующей строки, а heredoc и
        многострочный цикл — формы, которыми Zoo-автор пользовался 40 раз, — рвались."""
        (self.root / "sub").mkdir()
        _, stats = self.drive(["```bash\ncd sub\npwd\nfor f in a b; do\n  echo item-$f\ndone\n"
                               "python3 - <<'PY'\nprint('heredoc-' + 'ok')\nPY\n```\n", "Понял."], ["notes.md"])
        answer = self.prompts()[1]
        for expected in ("repo/sub", "item-a", "item-b", "heredoc-ok"):
            self.assertIn(expected, answer)
        self.assertNotIn("syntax error", answer)
        self.assertEqual(len(stats["command_log"]), 1, stats["command_log"])
        self.assertEqual(len(stats["commands"]), 1, stats["commands"])   # в evidence — «команд 1»

    def test_exit_code_reaches_the_model_even_without_output(self):
        """Команда без вывода не давала модели хода, а код возврата aider не показывает вовсе."""
        self.drive(["```bash\ntest -e no-such-file\n```\n", "Понял."], ["notes.md"])
        self.assertIn("код возврата 1", self.prompts()[1])
        self.assertIn("Продолжай задачу", self.prompts()[1])

    def test_writing_git_is_refused_however_the_shell_hides_it(self):
        """Разбор строки эти формы пропускал; изменённый индекс ядро считает концом ночи."""
        # stash — первым: стоя после add, он откатывал индекс сам, и тест был слеп к add.
        block = ("true;git stash; echo x > scratch.txt; bash -c 'git add -A'; (git add scratch.txt); "
                 "{ git add .; }; timeout 5 git add .; git status --short")
        _, stats = self.drive([f"```bash\n{block}\n```\n", "Понял."], ["notes.md"])
        self.assertEqual(stats["refused"], [], "эти формы разбор строки не видит — ловить обязана обёртка")
        self.assertGitUntouched()
        self.assertEqual(self.prompts()[1].count("отклонено ночным контроллером"), 5)
        self.assertIn("?? scratch.txt", self.prompts()[1])   # читающий git при этом работает

    def test_read_only_git_commands_are_allowed(self):
        _, stats = self.drive(["```bash\ngit log --oneline -1\n```\n", "Понял."], ["notes.md"])
        self.assertEqual(stats["refused"], [])
        self.assertIn("base", self.prompts()[1])

    def test_edit_outside_the_chat_is_refused_without_git_add(self):
        """«Да» здесь — это git add, а изменённый индекс ядро считает порчей Git."""
        result, _ = self.drive([edit("other.py", "VALUE = 1", "VALUE = 2")
                                + edit("fresh.py", "", "NEW = 1"), "Понял."], ["notes.md"])
        self.assertEqual((self.root / "other.py").read_text(), "VALUE = 1\n")
        self.assertFalse((self.root / "fresh.py").exists())
        self.assertGitUntouched()
        self.assertEqual(result["status"], "blocked")

    def test_model_is_told_its_edit_of_a_source_was_dropped(self):
        """aider отбрасывал правку файла вне outputs, сообщая только в лог: модель считала
        её сделанной и отчитывалась о ней."""
        self.drive([edit("helper.py", "MAGIC_NUMBER = 42", "MAGIC_NUMBER = 0"), "Понял."], ["notes.md"],
                   sources=["helper.py"])
        self.assertIn("Правка helper.py ОТКЛОНЕНА", self.prompts()[1])
        self.assertEqual((self.root / "helper.py").read_text(), "MAGIC_NUMBER = 42\n")

    def test_dropped_edit_note_is_not_lost_to_checks(self):
        """Упавшие проверки затирали заметку хода: модель не узнавала, что правку отклонили.
        Ход с заметкой проверок не запускает, они приходят следующим, после отчёта."""
        self.drive(["Готово.", edit("helper.py", "MAGIC_NUMBER = 42", "MAGIC_NUMBER = 0")
                    + edit("calc.py", "    return a - b", "    return a * b"), "Понял."],
                   ["calc.py"], checks=[self.CHECK], sources=["helper.py"])
        # Отчёт — красные проверки; починка с отклонённой правкой — заметка, не затёртая
        # проверками; следующий ответ без правок — снова проверки (a * b тоже красное).
        self.assertIn("Машинные проверки задачи упали", self.prompts()[1])
        self.assertIn("Правка helper.py ОТКЛОНЕНА", self.prompts()[2])
        self.assertNotIn("Машинные проверки задачи упали", self.prompts()[2].rsplit('"role": "user"', 1)[1])
        self.assertIn("Машинные проверки задачи упали", self.prompts()[3].rsplit('"role": "user"', 1)[1])

    def test_model_is_asked_to_reply_in_russian(self):
        """Язык aider берёт из локали — ночью английской, а документы проекта русские."""
        self.drive(["Понял."], ["notes.md"])
        self.assertIn("Reply in Russian", self.prompts()[0])
        self.assertNotIn("Reply in English", self.prompts()[0])

    def test_hanging_command_is_killed_by_the_timeout(self):
        _, stats = self.drive(["```bash\nsleep 60\n```\n", "Понял."], ["notes.md"], command_timeout=2)
        self.assertLess(self.elapsed, 40)
        self.assertIn("прервана ночным контроллером", self.prompts()[1])

    def test_background_child_holding_the_output_does_not_hang_the_command(self):
        """Форма Zoo-автора: нагрузка `(yes > /dev/null &)` со stderr в канал команды.
        Чтение до конца канала ждало фон весь таймаут команды — у Zoo так ушло 40 минут."""
        _, stats = self.drive(["```bash\nfor i in 1 2; do (sleep 313 &); done; echo started\n```\n", "Понял."],
                              ["notes.md"], command_timeout=60)
        self.assertLess(self.elapsed, 30)
        self.assertEqual(stats["command_log"], ["$ for i in 1 2; do (sleep 313 &); done; echo started → код 0; started"])
        alive = subprocess.run(["pgrep", "-f", "^sleep 313$"], capture_output=True, text=True).stdout
        self.assertEqual(alive, "", "фоновый процесс пережил задачу")

    def test_timed_out_command_with_a_term_deaf_child_does_not_hang(self):
        """После таймаута чтение канала без срока ждало вечно: потомок, глухой к SIGTERM,
        держал канал, и драйвер висел до таймаута всей задачи."""
        _, stats = self.drive(["```bash\n(trap '' TERM; exec sleep 314) & sleep 60\n```\n", "Понял."],
                              ["notes.md"], command_timeout=2)
        self.assertLess(self.elapsed, 40)
        self.assertIn("прервана ночным контроллером", self.prompts()[1])
        alive = subprocess.run(["pgrep", "-f", "^sleep 314$"], capture_output=True, text=True).stdout
        self.assertEqual(alive, "", "глухой к SIGTERM потомок пережил задачу")

    def test_core_stopping_the_author_takes_its_commands_along(self):
        """Ядро гасит группу обёртки (SIGTERM, через 5 с SIGKILL), а команды автора живут в
        своих сессиях — их гасит только обработчик сигнала в драйвере."""
        (self.base / "script.json").write_text(json.dumps(["```bash\nsleep 316\n```\n"]))
        task = {"id": "t", "outputs": ["notes.md"], "sources": [], "checks": [], "task": "по сценарию"}
        argv = [sys.executable, str(AIDER_RUNNER), "--python", str(self.harness), "--binary", str(self.harness),
                "--model", "deepseek/deepseek-chat", "--root", str(self.root),
                "--result", str(self.run_dir / "t-work.json"), "--timeout", "120"]
        proc = subprocess.Popen(argv, stdin=subprocess.PIPE, cwd=self.root, start_new_session=True,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                env={**os.environ, "AIDER_TEST_SCRIPT": str(self.base / "script.json"),
                                     "AIDER_TEST_LLM_LOG": str(self.base / "llm.jsonl"), "DEEPSEEK_API_KEY": "test"})
        proc.stdin.write(("Задача.\nЗадание (JSON):\n" + json.dumps(task)).encode())
        proc.stdin.close()
        pgrep = lambda: subprocess.run(["pgrep", "-f", "^sleep 316$"], capture_output=True, text=True).stdout
        deadline = time.monotonic() + 60
        while not pgrep() and time.monotonic() < deadline:
            time.sleep(0.2)
        self.assertTrue(pgrep(), "команда автора так и не запустилась")
        os.killpg(proc.pid, signal.SIGTERM)   # ровно как execute() в codex-night.py
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()
        time.sleep(0.5)
        self.assertEqual(pgrep(), "", "команда автора пережила остановку задачи ядром")

    def test_git_guard_lives_in_the_run_dir_and_survives_no_sigkill(self):
        """Каталог обёртки git лежал в /tmp и переживал SIGKILL драйвера навсегда."""
        guards = lambda: set(Path(tempfile.gettempdir()).glob("night-git-guard-*"))
        before = guards()
        (self.base / "script.json").write_text(json.dumps(
            ["```bash\ncommand -v git > where.txt; sleep 318\n```\n"]))
        task = {"id": "t", "outputs": ["notes.md"], "sources": [], "checks": [], "task": "по сценарию"}
        argv = [sys.executable, str(AIDER_RUNNER), "--python", str(self.harness), "--binary", str(self.harness),
                "--model", "deepseek/deepseek-chat", "--root", str(self.root),
                "--result", str(self.run_dir / "t-work.json"), "--timeout", "120"]
        proc = subprocess.Popen(argv, stdin=subprocess.PIPE, cwd=self.root, start_new_session=True,
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                env={**os.environ, "AIDER_TEST_SCRIPT": str(self.base / "script.json"),
                                     "AIDER_TEST_LLM_LOG": str(self.base / "llm.jsonl"), "DEEPSEEK_API_KEY": "test"})
        proc.stdin.write(("Задача.\nЗадание (JSON):\n" + json.dumps(task)).encode())
        proc.stdin.close()
        where = self.root / "where.txt"
        deadline = time.monotonic() + 60
        while not (where.is_file() and where.read_text()) and time.monotonic() < deadline:
            time.sleep(0.2)
        guard = Path(where.read_text().strip()).parent
        self.assertEqual(guard, self.run_dir / "t-work.aider.git-guard")
        # Свой каталог прогона в шаблоне: по одному имени файла находились драйверы соседних
        # прогонов набора (вторая сессия, живая проба) — и тест краснел не от своего кода.
        driver = subprocess.run(["pgrep", "-f", f"aider-agent[.]py {self.run_dir}/t-work[.]aider[.]config[.]json"],
                                capture_output=True, text=True).stdout.split()
        self.assertEqual(len(driver), 1, driver)
        os.kill(int(driver[0]), signal.SIGKILL)   # уборка драйвера не успевает ничего
        proc.wait(timeout=30)
        subprocess.run(["pkill", "-f", "^sleep 318$"])
        self.assertFalse(guard.exists(), "каталог обёртки пережил SIGKILL драйвера")
        self.assertEqual(guards(), before)

    def test_playwright_port_from_the_core_reaches_commands_and_checks(self):
        """PW_PORT выдаёт ядро автору пачки; драйвер обязан не потерять его ни для команд
        модели, ни для проверок задачи — иначе e2e соседей сойдутся на 5173."""
        probe = {"cwd": ".", "argv": [sys.executable, "-c",
                                      "import os; raise SystemExit(0 if os.environ.get('PW_PORT') == '5412' else 1)"]}
        from unittest import mock
        with mock.patch.dict(os.environ, {"PW_PORT": "5412"}):
            result, stats = self.drive(["```bash\necho port=$PW_PORT\n```\n", "Готово."], ["notes.md"],
                                       checks=[probe])
        self.assertIn("port=5412", stats["command_log"][0])
        self.assertEqual((stats["checks_runs"], stats["checks_green"]), (1, True), stats)

    # --- ссылки своих документов (П5) ---

    def with_resolver(self):
        """Поддельный резолвер: битая ссылка — каждое слово BROKEN в документе CONTRACT_REFS."""
        spec = self.root / "frontend_vue/src/services/contractRefs.spec.ts"
        spec.parent.mkdir(parents=True)
        spec.write_text("// резолвер\n")
        vitest = self.root / "frontend_vue/node_modules/.bin/vitest"
        vitest.parent.mkdir(parents=True)
        vitest.write_text("#!/usr/bin/env python3\nimport os, pathlib\n"
                          "doc = pathlib.Path('..', os.environ['CONTRACT_REFS']).read_text()\n"
                          "print(f'[ссылки] документов 1 · ссылок 5 · битых {doc.count(\"BROKEN\")}')\n")
        vitest.chmod(0o755)
        (self.root / ".gitignore").write_text("node_modules/\n")
        (self.root / "notes.md").write_text("Число: ? (старая битая: BROKEN)\n")
        self.commit_all()

    def commit_all(self):
        self.git("add", "-A")
        self.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "fixture")
        self.head, self.index = self.git("rev-parse", "HEAD"), self.git("write-tree")

    def test_more_broken_links_go_back_to_the_model(self):
        # Старая битая ссылка — чужая гниль, её не судят; новая — возвращается на починку.
        self.with_resolver()
        result, stats = self.drive([
            edit("notes.md", "Число: ? (старая битая: BROKEN)", "Число: 42 BROKEN (старая битая: BROKEN)"),
            "Готово.",
            edit("notes.md", "Число: 42 BROKEN (старая битая: BROKEN)", "Число: 42 (старая битая: BROKEN)"),
            "Починил ссылку."], ["notes.md"])
        prompts = self.prompts()
        self.assertIn("notes.md: битых ссылок было 1, стало 2", prompts[2])
        self.assertEqual(stats["links_before"], {"notes.md": 1})
        self.assertEqual((stats["checks_runs"], stats["checks_green"]), (2, True), stats)
        self.assertEqual(result["status"], "done", result)
        self.assertGitUntouched()

    def test_old_broken_links_alone_do_not_fail_the_checks(self):
        self.with_resolver()
        _, stats = self.drive([edit("notes.md", "Число: ?", "Число: 42"), "Готово."], ["notes.md"])
        self.assertEqual((stats["checks_runs"], stats["checks_green"]), (1, True), stats)
        self.assertFalse(any("битых ссылок было" in p for p in self.prompts()))

    def with_code_reference(self):
        (self.root / "roo_code").mkdir()
        (self.root / "roo_code/doc.md").write_text("Вычитание — `return a - b` (calc.py:2).\n")
        self.commit_all()

    CHANGED = edit("calc.py", "def add(a, b):\n    return a - b",
                   "# сложение\ndef add(a, b):\n    return a + b")

    def test_links_to_changed_lines_are_shown_to_the_model_once(self):
        # Строка-цель изменилась, а не переехала: контроллер её не перенумерует.
        self.with_code_reference()
        # После записки автор правит документ: проверки идут снова, строка ссылки теперь его
        # и по-прежнему «требует глаз» — второй раз её показывать нельзя.
        result, _ = self.drive([self.CHANGED, "Готово.",
                                edit("roo_code/doc.md", "Вычитание — `return a - b` (calc.py:2).",
                                     "Сложение — `return a + b` (calc.py:3)."), "Готово."],
                               ["calc.py", "roo_code/doc.md"])
        last = self.prompts()[-1]
        self.assertEqual(last.count("Контроллер их не перенумерует"), 1,
                         "список ссылок показывается один раз, а не на каждой проверке")
        self.assertIn("roo_code/doc.md:1", last)
        self.assertIn("calc.py:2", last)
        self.assertEqual(result["status"], "done", result)

    def test_links_in_foreign_documents_are_not_the_authors(self):
        # Чужой документ автор править не вправе — показывать ему нечего.
        self.with_code_reference()
        # notes.md — свой документ: проверка ссылок идёт, но чужой doc.md в ней не показан.
        self.drive([self.CHANGED, edit("notes.md", "Число: ?", "Число: 5"), "Готово."], ["calc.py", "notes.md"])
        self.assertTrue(any("Задача закончена?" in p for p in self.prompts()))
        self.assertFalse(any("Контроллер их не перенумерует" in p for p in self.prompts()))

    def test_checks_run_at_the_end_even_without_edits(self):
        """Правок не было, а ответ без правок — объявление готовности: проверки гоняются и здесь."""
        red = {"cwd": ".", "argv": [sys.executable, "-c", "raise SystemExit(1)"]}
        result, stats = self.drive(["Менять нечего."], ["notes.md"], checks=[red])
        self.assertEqual((stats["checks_runs"], stats["checks_green"]), (1, False), stats)
        self.assertTrue(any("проверки задачи у автора: КРАСНЫЕ" in e for e in result["evidence"]), result)

    def test_turn_ceiling_from_the_routing_is_applied(self):
        """Потолок ходов — решение владельца, и дойти до aider он обязан: у самого aider их 3."""
        turns = [f"```bash\necho turn-{n}\n```\n" for n in range(6)]
        _, stats = self.drive(turns, ["notes.md"], max_reflections=1)
        # Два хода основного запуска (первый и одно отражение) и два — просьбы об отчёте.
        self.assertEqual(stats["commands"], ["echo turn-0", "echo turn-1", "echo turn-2", "echo turn-3"])

    def test_mentioned_file_is_opened_read_only(self):
        result, stats = self.drive(["Мне нужен helper.py, чтобы узнать число.",
                                    edit("helper.py", "MAGIC_NUMBER = 42", "MAGIC_NUMBER = 0")
                                    + edit("notes.md", "Число: ?", "Число: 42")], ["notes.md"])
        self.assertEqual(stats["read_added"], ["helper.py"])
        self.assertIn("MAGIC_NUMBER = 42", self.prompts()[1])
        # Открыт для чтения, а не для правки: helper.py цел, notes.md исправлен.
        self.assertEqual((self.root / "helper.py").read_text(), "MAGIC_NUMBER = 42\n")
        self.assertEqual((self.root / "notes.md").read_text(), "Число: 42\n")
        self.assertGitUntouched()

    def test_file_over_the_ceiling_is_refused_out_loud(self):
        """Файл сверх потолка пропускался молча: модель просила его и не получала ни файла,
        ни ответа. Zoo-автор читал до 44 разных файлов за сессию."""
        _, stats = self.drive(["Мне нужны helper.py и other.py.", "Понял."], ["notes.md"], max_read_files=1)
        self.assertEqual(stats["read_added"], ["helper.py"])
        self.assertIn("НЕ открыл (потолок 1 файлов", self.prompts()[1])
        self.assertIn("other.py", self.prompts()[1].split("НЕ открыл", 1)[1])
        self.assertNotIn("VALUE = 1", self.prompts()[1])

    def test_prompt_start_stays_the_same_from_turn_to_turn(self):
        """Кэш DeepSeek — по совпадающему началу запроса, а aider ставит историю ПОСЛЕ
        файлов для чтения и карты репозитория. Ночи 27–28.09: из кэша 52% входа против 97%
        у Zoo, промах — две трети счёта. Карта пересобиралась по словам каждого хода,
        открытый по упоминанию файл вставал в начало — и всю историю задачи оплачивали
        заново. Меняться вправе только файлы задачи и то, что после них."""
        self.drive(["```bash\necho one\n```\n", "Мне нужен helper.py.",
                    edit("calc.py", "    return a - b", "    return a + b"), "Готово."],
                   ["calc.py"], sources=["other.py"])
        prompts = [json.loads(line) for line in (self.base / "llm.jsonl").read_text().splitlines()]
        self.assertEqual(len(prompts), 4)   # команда, упоминание, правка, отчёт
        for turn, (before, after) in enumerate(zip(prompts, prompts[1:]), 1):
            files = next(n for n, m in enumerate(before) if m["role"] == "user" and "return a" in str(m["content"]))
            self.assertEqual(after[:files], before[:files], f"ход {turn}: начало запроса изменилось")
        self.assertIn("MAGIC_NUMBER = 42", json.dumps(prompts[2], ensure_ascii=False))

    def test_every_call_is_counted_and_priced_by_the_provider_tariff(self):
        """Счёт aider — по дневному тарифу; здесь токены каждого вызова со временем и цена по часу."""
        result, stats = self.drive(["```bash\necho one\n```\n", edit("notes.md", "Число: ?", "Число: 42"), "Готово."],
                                   ["notes.md"], model="deepseek/deepseek-v4-flash")
        self.assertEqual(len(stats["calls"]), len(self.prompts()))
        self.assertEqual(stats["calls_unmetered"], 0)
        self.assertTrue(all(sent > 0 and out > 0 for _, sent, _, out in stats["calls"]), stats["calls"])
        self.assertEqual(sum(call[1] for call in stats["calls"]), stats["tokens_sent"])
        self.assertGreater(stats["cost_real"], 0)
        self.assertLessEqual(stats["cost_real"], stats["cost"])   # дневной тариф — потолок
        self.assertTrue(any("по тарифу провайдера $" in e for e in result["evidence"]), result["evidence"])

    def test_model_without_a_tariff_is_reported_unmeasured(self):
        result, stats = self.drive([edit("notes.md", "Число: ?", "Число: 42"), "Готово."], ["notes.md"])
        self.assertIsNone(stats["cost_real"])   # deepseek-chat — вне таблицы
        self.assertTrue(any("по тарифу провайдера нет замера" in e for e in result["evidence"]), result["evidence"])

    PEAK = {"model": "deepseek/deepseek-v4-flash"}

    def test_peak_holds_requests_and_the_pause_is_not_billed_to_the_timeout(self):
        """Пик 10 с, лимит задачи 7 с: без паузы вне лимита задачу убил бы таймаут."""
        (self.run_dir / "deepseek-peak").write_text("pause\n")
        result, stats = self.drive([edit("notes.md", "Число: ?", "Число: 42"), "Готово."], ["notes.md"],
                                   extra_env={"AIDER_TEST_PEAK_SECONDS": "10"}, timeout=7, **self.PEAK)
        self.assertEqual(result["status"], "done", result)
        self.assertGreater(stats["paused_seconds"], 3)
        # Ни одного запроса в пик: у всех вызовов вечернее время.
        self.assertTrue(stats["calls"] and all(call[0].startswith("2026-09-28T17") for call in stats["calls"]),
                        stats["calls"])
        self.assertIsNone(json.loads((self.run_dir / "t-work.aider.pause.json").read_text())["until_utc"])
        self.assertTrue(any("пауза на пик DeepSeek" in e for e in result["evidence"]), result["evidence"])

    def test_ignore_mode_and_manual_runs_do_not_wait_for_the_peak(self):
        for mode in ("ignore", None):
            with self.subTest(mode=mode):
                (self.run_dir / "deepseek-peak").unlink(missing_ok=True)
                (self.run_dir / "llm.jsonl").unlink(missing_ok=True)
                if mode:
                    (self.run_dir / "deepseek-peak").write_text(mode)
                for leftover in self.run_dir.glob("t-work*"):
                    shutil.rmtree(leftover) if leftover.is_dir() else leftover.unlink()
                (self.base / "llm.jsonl").unlink(missing_ok=True)
                (self.root / "notes.md").write_text("Число: ?\n")
                result, stats = self.drive([edit("notes.md", "Число: ?", "Число: 42"), "Готово."], ["notes.md"],
                                           extra_env={"AIDER_TEST_PEAK_SECONDS": "1000"}, **self.PEAK)
                self.assertEqual(result["status"], "done", result)
                self.assertEqual(stats["paused_seconds"], 0)
                self.assertTrue(all(call[0].startswith("2026-09-28T07") for call in stats["calls"]))

    def test_switching_to_ignore_releases_a_waiting_task(self):
        mode = self.run_dir / "deepseek-peak"
        mode.write_text("pause")
        switch = threading.Timer(5, lambda: mode.write_text("ignore"))
        switch.start()
        self.addCleanup(switch.cancel)
        result, stats = self.drive([edit("notes.md", "Число: ?", "Число: 42"), "Готово."], ["notes.md"],
                                   extra_env={"AIDER_TEST_PEAK_SECONDS": "1000"}, **self.PEAK)
        self.assertEqual(result["status"], "done", result)
        self.assertGreater(stats["paused_seconds"], 0.5)
        self.assertLess(self.elapsed, 60)

    def test_repo_map_does_not_follow_the_words_of_each_turn(self):
        """Карта в режиме auto строится по словам текущих ходов, а в агентском цикле они
        растут каждый ход: карта менялась почти на каждом, а стоит она перед историей.
        Репозиторий больше бюджета карты — иначе карта одна при любых словах."""
        for n in range(2000):
            (self.root / f"mod_{n}.py").write_text(f"def func_{n}(value):\n    return value + {n}\n")
        self.git("add", ".")
        self.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "mods")
        self.head, self.index = self.git("rev-parse", "HEAD"), self.git("write-tree")
        self.drive(["Смотрю func_7.\n```bash\necho one\n```\n", "Теперь func_1777 и func_1999.\n```bash\necho two\n```\n",
                    edit("calc.py", "    return a - b", "    return a + b"), "Готово."], ["calc.py"])
        prompts = [json.loads(line) for line in (self.base / "llm.jsonl").read_text().splitlines()]
        self.assertEqual(len(prompts), 4)
        for turn, (before, after) in enumerate(zip(prompts, prompts[1:]), 1):
            files = next(n for n, m in enumerate(before) if m["role"] == "user" and "return a" in str(m["content"]))
            self.assertEqual(after[:files], before[:files], f"ход {turn}: начало запроса изменилось")

    def test_prompt_mentions_are_not_pulled_into_the_chat(self):
        # Промпт ядра упоминает десятки документов; подтянуть их все — лишние токены.
        self.drive([edit("notes.md", "Число: ?", "Число: 1")], ["notes.md"],
                   text="Сверься с other.py и helper.py, потом поправь notes.md.")
        self.assertIn("other.py", self.prompts()[0])   # упоминание дошло до модели…
        self.assertNotIn("VALUE = 1", self.prompts()[0])   # …а содержимое файла — нет

    def test_author_report_and_command_log_reach_the_reviewer(self):
        """Приёмщик читает отчёт автора целиком; без прогонов автора в нём он бракует
        «мутация не подтверждена» даже верную работу."""
        result, _ = self.drive(["```bash\ngrep -rn MAGIC_NUMBER helper.py\n```\n",
                                edit("notes.md", "Число: ?", "Число: 42"),
                                "Вписал 42 в notes.md: grep по helper.py показал MAGIC_NUMBER = 42."],
                               ["notes.md"])
        self.assertEqual(result["status"], "done", result)
        self.assertIn("grep по helper.py показал", result["summary"])
        self.assertTrue(any(e.startswith("команда автора: $ grep -rn MAGIC_NUMBER helper.py → код 0")
                            for e in result["evidence"]), result["evidence"])

    def test_author_who_ends_with_an_edit_is_asked_for_a_report(self):
        result, _ = self.drive([edit("notes.md", "Число: ?", "Число: 1"), "Вписал 1 в notes.md."], ["notes.md"])
        self.assertEqual(result["summary"], "Вписал 1 в notes.md.")
        self.assertIn("ответь без правок и команд отчётом", self.prompts()[1])

    def test_author_can_say_the_task_cannot_be_done(self):
        result, _ = self.drive(["НЕ МОГУ: в задании нет решения владельца о формате числа."], ["notes.md"])
        self.assertEqual(result["status"], "blocked")
        self.assertEqual(result["summary"], "автор: в задании нет решения владельца о формате числа.")

    def test_cannot_gets_no_fix_turn_but_the_checks_are_reported(self):
        """«НЕ МОГУ» — не объявление готовности: хода на починку нет, но итог проверок
        приёмщику нужен и здесь."""
        result, stats = self.drive([edit("calc.py", "    return a - b", "    return a * b")
                                    + "НЕ МОГУ: в задании нет решения владельца."], ["calc.py"], checks=[self.CHECK])
        self.assertEqual(len(self.prompts()), 1)
        self.assertEqual((stats["checks_runs"], stats["checks_green"]), (1, False), stats)
        self.assertEqual(result["status"], "blocked")

    def test_model_error_from_litellm_reaches_the_reason(self):
        """Ключ не принят — причина названа отказом среды, а не «ничего не изменил».

        Раньше причина звучала «aider сообщил: …» и оставалась браковкой одной задачи;
        теперь начало строки опознаёт ядро и останавливает ночь (AiderRunTest).
        """
        result, stats = self.drive(["!auth"], ["notes.md"])
        self.assertEqual(result["status"], "blocked")
        self.assertTrue(result["summary"].startswith(backends.PROVIDER_REFUSAL_PREFIX), result["summary"])
        self.assertIn("litellm.AuthenticationError", result["summary"])
        self.assertIn("The API provider is not able to authenticate you. Check your API key.", stats["aider_errors"])

    def test_error_quoted_by_the_model_is_not_blamed_on_aider(self):
        """Модель процитировала вывод тестов — это не ошибка aider, а её слова."""
        red = {"cwd": ".", "argv": [sys.executable, "-c", "raise AssertionError('из вывода тестов')"]}
        result, stats = self.drive(["Проверка упала: AssertionError: из вывода тестов. Менять нечего.",
                                    "```bash\necho RuntimeError-in-a-command\n```\n", "Понял."],
                                   ["notes.md"], checks=[red])
        self.assertIn("AssertionError", (self.run_dir / "t-work.aider.log").read_text())
        self.assertEqual(stats["aider_errors"], [])
        self.assertEqual(result["status"], "blocked")
        self.assertNotIn("aider сообщил", result["summary"])

    def test_author_explanation_survives_when_nothing_was_changed(self):
        result, _ = self.drive(["В коде нет таймаута архивации, число выдумывать не стану."], ["notes.md"])
        self.assertEqual(result["status"], "blocked")
        self.assertIn("автор: В коде нет таймаута архивации", result["summary"])

    def test_background_server_lives_between_commands_and_dies_with_the_task(self):
        """Zoo-автор запускал `nohup npm run dev & disown` и ходил на сервер следующими
        командами. Гасить после команды нельзя, оставлять после задачи — тоже: займёт порт."""
        self.drive(["```bash\n(nohup sleep 377 > /dev/null 2>&1 & disown); echo started\n```\n",
                    "```bash\npgrep -f '^sleep 377$' > /dev/null && echo ALIVE\n```\n", "Понял."], ["notes.md"])
        self.assertIn("ALIVE", self.prompts()[2])
        # Якоря обязательны: `pgrep -f 'sleep 377'` находит и любую оболочку, в чьей
        # командной строке этот текст есть, — тест краснел на живой уборке.
        alive = subprocess.run(["pgrep", "-f", "^sleep 377$"], capture_output=True, text=True).stdout
        self.assertEqual(alive, "", "фоновый процесс пережил задачу")

    def test_leftovers_are_cleaned_and_stats_reported(self):
        result, stats = self.drive([edit("notes.md", "Число: ?", "Число: 1")], ["notes.md", "docs/empty.md"])
        self.assertFalse(list(self.root.glob(".aider*")))
        self.assertFalse((self.root / "docs/empty.md").exists())
        self.assertEqual(self.git("status", "--porcelain"), "M notes.md")
        self.assertTrue(any("проверки задачи у автора: не запускались" in e for e in result["evidence"]), result)


if __name__ == "__main__":
    unittest.main()
