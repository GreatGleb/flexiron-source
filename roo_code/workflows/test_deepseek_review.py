"""Тесты приёмщика на DeepSeek и теневой приёмки (план `ночь-без-опуса-план.md`, П1).

API не вызывается: цикл агента гоняется на подставленном `post`, сквозной прогон ночи — на
локальном HTTP-сервере, который отвечает как chat/completions DeepSeek. Проверяется то, что
ломается молча: право писать у приёмщика, утечка файлов за пределы checkout, тень, которая
меняет судьбу задачи или останавливает ночь.
"""

import importlib.util
import json
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import headless_backends as backends  # noqa: E402

_spec = importlib.util.spec_from_file_location("deepseek_review", HERE / "deepseek-review.py")
review_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(review_mod)
_spec = importlib.util.spec_from_file_location("hb_tests", HERE / "test_headless_backends.py")
_hb = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_hb)
_pilot = _hb._pilot
RUNNER = HERE / "codex-night.py"

VERDICT = {"status": "done", "summary": "ок", "evidence": ["дифф прочитан"], "findings": []}


def answer(content="", calls=(), reasoning="думаю"):
    message = {"role": "assistant", "content": content, "reasoning_content": reasoning}
    if calls:
        message["tool_calls"] = [{"id": f"c{i}", "type": "function",
                                  "function": {"name": name, "arguments": json.dumps(args)}}
                                 for i, (name, args) in enumerate(calls)]
    return {"choices": [{"message": message}],
            "usage": {"prompt_tokens": 1000, "prompt_cache_hit_tokens": 600, "completion_tokens": 50}}


class RepoCase(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="ds-review-")
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.root = self.base / "repo"
        self.run_dir = self.base / "run"
        self.root.mkdir()
        self.run_dir.mkdir()
        run = lambda *a: subprocess.run(["git", *a], cwd=self.root, check=True, capture_output=True)  # noqa: E731
        run("init", "-q")
        run("config", "user.email", "t@t")
        run("config", "user.name", "t")
        (self.root / "src").mkdir()
        (self.root / "src" / "a.ts").write_text("export const LIMIT = 5\n")
        run("add", ".")
        run("commit", "-qm", "base")
        (self.root / "src" / "new.ts").write_text("export const FRESH = 1\n")   # неотслеживаемый
        (self.run_dir / "x-check-verify.stdout.log").write_text("all green\n")
        (self.base / "secret.env").write_text("DEEPSEEK_API_KEY=k\n")
        self.reader = review_mod.Reader(self.root, self.run_dir)


class ReaderTest(RepoCase):
    def test_reads_checkout_and_run_logs_with_line_numbers(self):
        self.assertIn("1\texport const LIMIT = 5", self.reader.call("read_file", '{"path": "src/a.ts"}'))
        log = str(self.run_dir / "x-check-verify.stdout.log")
        self.assertIn("all green", self.reader.call("read_file", json.dumps({"path": log})))

    def test_nothing_outside_checkout_and_run_dir_reaches_the_model(self):
        for path in (str(self.base / "secret.env"), "../secret.env", ".git/config"):
            self.assertTrue(self.reader.call("read_file", json.dumps({"path": path})).startswith("ошибка"), path)
        self.assertTrue(self.reader.call("grep", json.dumps({"pattern": "KEY", "path": ".."})).startswith("ошибка"))

    def test_grep_sees_new_untracked_files(self):
        self.assertIn("src/new.ts:1:", self.reader.call("grep", '{"pattern": "FRESH"}'))
        self.assertIn("src/a.ts", self.reader.call("list_files", '{"path": "src", "glob": "*.ts"}'))

    def test_git_is_read_only(self):
        self.assertIn("base", self.reader.call("git", '{"args": ["log", "--oneline"]}'))
        for args in (["commit", "-m", "x"], ["add", "."], ["stash"], ["checkout", "."]):
            self.assertIn("разрешены только", self.reader.call("git", json.dumps({"args": args})), args)
        for args in (["diff", "--output=/tmp/x"], ["diff", "--no-index", "/etc/hostname", "src/a.ts"],
                     ["diff", "--ext-diff"], ["log", "-c", "x"], ["grep", "-Ovi", "x"]):
            reply = self.reader.call("git", json.dumps({"args": args}))
            self.assertTrue(reply.startswith(("опции запрещены", "разрешены только")), (args, reply))


class LoopTest(RepoCase):
    def run_loop(self, answers, max_turns=10, **caps):
        sent = []

        def fake_post(body, key, timeout, api=None):
            sent.append(json.loads(json.dumps(body)))
            return answers.pop(0)
        with mock.patch.object(review_mod, "post", fake_post):
            result = review_mod.review("ПРОМПТ", self.reader, "deepseek-v4-pro", "k", "max",
                                       review_mod.time.monotonic() + 600, max_turns, 1000, **caps)
        return result, sent

    def test_money_cap_stops_before_the_call_that_would_exceed_it(self):
        # Цена подменена: $0.1 за вызов, чтобы тест не зависел от пика DeepSeek.
        grep = answer(calls=[("grep", {"pattern": "x"})])
        flat = mock.patch.object(review_mod.tariff, "cost", lambda model, calls: 0.1 * len(calls))
        with flat, self.assertRaises(review_mod.OverBudget):
            # Два вызова — $0.2, третий прикинут в $0.1 и в $0.25 не влезает.
            self.run_loop([grep, grep, grep, answer(json.dumps(VERDICT))], max_cost=0.25)
        with flat:
            result, sent = self.run_loop([grep, answer(json.dumps(VERDICT))], max_cost=0.25)
        self.assertEqual(json.loads(result), VERDICT)

    def test_money_cap_projects_the_dearest_call_not_the_last(self):
        # Вызовы по $0.2, $0.01, $0.2: после двух потрачено $0.21. Прикидка по последнему ($0.01)
        # пустила бы третий и вышла за $0.4; по самому дорогому ($0.2) — стоп перед ним.
        prices = [0.2, 0.01, 0.2, 0.01]
        grep = answer(calls=[("grep", {"pattern": "x"})])
        sent = []

        def fake_post(body, key, timeout, api=None):
            sent.append(body)
            return grep
        cost = mock.patch.object(review_mod.tariff, "cost", lambda model, calls: sum(prices[:len(calls)]))
        with cost, mock.patch.object(review_mod, "post", fake_post), self.assertRaises(review_mod.OverBudget):
            review_mod.review("ПРОМПТ", self.reader, "deepseek-v4-pro", "k", "max",
                              review_mod.time.monotonic() + 600, 10, 1000, max_cost=0.4)
        self.assertEqual(len(sent), 2)

    def test_tool_cap_forbids_calls_by_choice_and_keeps_the_tools_described(self):
        """Описания инструментов остаются, звать их запрещено выбором.

        Ночь 2026-12-04-1529 встала дважды подряд именно на том, что `tools` убирали из
        запроса: без грамматики модель всё равно звала инструменты, но вызов выпадал в
        текст сырой разметкой, JSON в ответе не находился — `no_verdict`.
        """
        grep = answer(calls=[("grep", {"pattern": "x"}), ("grep", {"pattern": "y"})])
        result, sent = self.run_loop([grep, answer(json.dumps(VERDICT))], max_tools=2)
        self.assertEqual(json.loads(result), VERDICT)
        self.assertIn("tools", sent[0])
        self.assertNotIn("tool_choice", sent[0])
        self.assertIn("tools", sent[1])
        self.assertEqual(sent[1]["tool_choice"], "none")

    def test_forced_verdict_without_json_gets_a_second_try(self):
        """Принудительный ход — самый хрупкий: там модель молчит или пишет разметку текстом.

        Раньше он был одноразовым (`if nudged or last: raise`), и один такой ответ
        браковал задачу, к коду которой претензий не было.
        """
        grep = answer(calls=[("grep", {"pattern": "x"})])
        leak = answer("<｜｜DSML｜｜tool_calls><｜｜DSML｜｜invoke name=\"read_file\">")
        result, _ = self.run_loop([grep, leak, answer(json.dumps(VERDICT))], max_tools=1)
        self.assertEqual(json.loads(result), VERDICT)
        # И пустой текст — тот самый ответ, которым ночь 2026-12-04-1529 забраковала первую
        # попытку: все токены ушли в рассуждение, содержимого не осталось.
        result, _ = self.run_loop([grep, answer("", reasoning="молчу"),
                                   answer(json.dumps(VERDICT))], max_tools=1)
        self.assertEqual(json.loads(result), VERDICT)
        # Подталкивание одно: второй ответ без JSON подряд — уже отказ, деньги не жжём.
        with self.assertRaises(RuntimeError):
            self.run_loop([grep, leak, answer("")], max_tools=1)

    def test_nudge_spent_before_the_cap_does_not_disarm_the_forced_turn(self):
        grep = answer(calls=[("grep", {"pattern": "x"})])
        result, _ = self.run_loop([answer("всё хорошо"), grep, answer(""),
                                   answer(json.dumps(VERDICT))], max_tools=1)
        self.assertEqual(json.loads(result), VERDICT)

    def test_forced_turn_drops_unanswerable_tool_calls_from_history(self):
        grep = answer(calls=[("grep", {"pattern": "x"})])
        stray = answer("не JSON", calls=[("grep", {"pattern": "z"})])
        _, sent = self.run_loop([grep, stray, answer(json.dumps(VERDICT))], max_tools=1)
        tail = sent[-1]["messages"]
        self.assertTrue(all("tool_calls" not in m for m in tail[-3:]), tail[-3:])
        self.assertTrue(all(m["role"] != "tool" for m in tail[-2:]), tail[-2:])

    def test_endpoint_that_rejects_tool_choice_falls_back_to_no_tools(self):
        grep = answer(calls=[("grep", {"pattern": "x"})])
        sent, replies = [], [grep, answer(json.dumps(VERDICT))]

        def fake_post(body, key, timeout, api=None):
            sent.append(json.loads(json.dumps(body)))
            if "tool_choice" in body:
                raise RuntimeError("HTTP 400: tool_choice is not supported")
            return replies.pop(0)
        with mock.patch.object(review_mod, "post", fake_post):
            result = review_mod.review("ПРОМПТ", self.reader, "deepseek-v4-pro", "k", "max",
                                       review_mod.time.monotonic() + 600, 10, 1000, max_tools=1)
        self.assertEqual(json.loads(result), VERDICT)
        self.assertNotIn("tools", sent[-1])

    def test_other_http_errors_on_the_forced_turn_are_not_swallowed(self):
        grep = answer(calls=[("grep", {"pattern": "x"})])

        def fake_post(body, key, timeout, api=None):
            if "tool_choice" in body:
                raise RuntimeError("HTTP 500: сервер лёг")
            return grep
        with mock.patch.object(review_mod, "post", fake_post), \
                self.assertRaisesRegex(RuntimeError, "HTTP 500"):
            review_mod.review("ПРОМПТ", self.reader, "deepseek-v4-pro", "k", "max",
                              review_mod.time.monotonic() + 600, 10, 1000, max_tools=1)

    def test_tool_call_then_verdict(self):
        result, sent = self.run_loop([answer(calls=[("grep", {"pattern": "LIMIT"})]),
                                      answer("вот:\n" + json.dumps(VERDICT))])
        self.assertEqual(json.loads(result), VERDICT)
        self.assertEqual(sent[0]["reasoning_effort"], "max")
        second = sent[1]["messages"]
        # Рассуждение хода возвращается в историю, результат инструмента — к своему вызову.
        self.assertEqual(second[1]["reasoning_content"], "думаю")
        self.assertEqual(second[2]["role"], "tool")
        self.assertEqual(second[2]["tool_call_id"], "c0")
        self.assertIn("src/a.ts:1:", second[2]["content"])

    def test_answer_without_json_gets_one_nudge(self):
        result, _ = self.run_loop([answer("всё хорошо"), answer(json.dumps(VERDICT))])
        self.assertEqual(json.loads(result)["status"], "done")
        with self.assertRaises(RuntimeError):
            self.run_loop([answer("всё хорошо"), answer("правда хорошо")])

    def test_turn_limit_takes_tools_away_and_asks_for_a_verdict(self):
        grep = answer(calls=[("grep", {"pattern": "x"})])
        result, sent = self.run_loop([grep, grep, answer(json.dumps(VERDICT))], max_turns=2)
        self.assertEqual(json.loads(result), VERDICT)
        self.assertEqual(sent[-1]["tool_choice"], "none")
        self.assertIn("Ходы кончились", sent[-1]["messages"][-1]["content"])


class BackendTest(unittest.TestCase):
    def test_reviewer_only_and_no_write_flags(self):
        backend = backends.DeepSeekReviewBackend({"env_file": "~/k.env", "api_url": "http://x"})
        argv = backend.build("review", Path("/r"), Path("/run"), Path("/run/r.json"))
        self.assertIn("deepseek-review.py", argv[1])
        self.assertEqual(argv[argv.index("--model") + 1], "deepseek-v4-pro")
        self.assertEqual(argv[argv.index("--reasoning-effort") + 1], "max")
        self.assertEqual(argv[argv.index("--api") + 1], "http://x")
        with self.assertRaises(ValueError):
            backend.build("work", Path("/r"), Path("/run"), Path("/run/r.json"))

    def test_cost_from_call_journal(self):
        with tempfile.TemporaryDirectory() as temp:
            prefix = Path(temp) / "t-review-shadow"
            # Суббота — не пик: цена вдвое ниже табличной.
            prefix.with_suffix(".stdout.log").write_text(
                json.dumps({"time": "2026-12-05T12:00:00+00:00", "sent": 1_000_000, "hit": 0, "out": 0})
                + "\nне JSON\n")
            self.assertAlmostEqual(backends.DeepSeekReviewBackend({}).cost(prefix), 0.66)


class RoutingTest(unittest.TestCase):
    def load(self, routing):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "r.json"
            path.write_text(json.dumps(routing))
            return backends.load_routing(path)

    BASE = {"work": {"backend": "codex"}, "review": {"backend": "claude"}}

    def test_shadow_is_optional_and_routed(self):
        self.assertNotIn(backends.SHADOW_ROLE, self.load(self.BASE))
        loaded = self.load({**self.BASE, "shadow_review": {"backend": "deepseek", "model": "deepseek-v4-pro"}})
        self.assertEqual(loaded["shadow_review"].name, "deepseek")

    def test_deepseek_cannot_write_and_a_writer_cannot_shadow(self):
        with self.assertRaises(ValueError):
            self.load({"work": {"backend": "deepseek"}, "review": {"backend": "claude"}})
        with self.assertRaises(ValueError):
            self.load({**self.BASE, "shadow_review": {"backend": "aider", "model": "deepseek/x"}})


class FakeDeepSeek(BaseHTTPRequestHandler):
    """chat/completions: первым ходом греп, вторым — вердикт из класса."""
    verdict = {"status": "blocked", "summary": "тень против", "evidence": ["src"],
               "findings": [{"lens": "Л1", "where": "plan.md", "problem": "не так"}]}
    requests = []
    status = 200

    def do_POST(self):  # noqa: N802
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        type(self).requests.append(body)
        if self.status != 200:
            self.send_response(self.status)
            self.end_headers()
            self.wfile.write(b'{"error": {"message": "bad request"}}')
            return
        if len(body["messages"]) == 1:
            reply = answer(calls=[("grep", {"pattern": "prepared"})])
        else:
            reply = answer(json.dumps(self.verdict, ensure_ascii=False))
        data = json.dumps(reply).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


class ShadowRunTest(unittest.TestCase):
    """Ночь целиком: автор Claude, приёмка Codex, тень DeepSeek на подставном сервере."""

    def setUp(self):
        _pilot.PilotTest.setUp(self)
        claude = self.bin / "claude"
        claude.write_text(_hb.FAKE_CLAUDE)
        claude.chmod(0o755)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), FakeDeepSeek)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        FakeDeepSeek.requests = []
        FakeDeepSeek.status = 200
        self.routing = self.base / "routing.json"
        self.key = self.base / "ds.env"
        self.key.write_text("DEEPSEEK_API_KEY=test\n")

    git = _pilot.PilotTest.git
    state = _pilot.PilotTest.state

    def invoke(self, shadow):
        self.routing.write_text(json.dumps({
            "work": {"backend": "claude", "binary": str(self.bin / "claude")},
            "review": {"backend": "codex", "binary": str(self.bin / "codex")},
            "shadow_review": shadow}))
        command = [sys.executable, str(RUNNER), "--workspace", str(self.root), "--queue", str(self.queue),
                   "--routing", str(self.routing), "--run", "--run-dir", str(self.logs),
                   "--minutes", "1", "--max-tasks", "1"]
        return subprocess.run(command, env=self.env, capture_output=True, text=True, timeout=60)

    def journal(self):
        return [json.loads(x) for x in (self.logs / "shadow-reviews.jsonl").read_text().splitlines()]

    def test_shadow_verdict_is_logged_and_does_not_decide(self):
        result = self.invoke({"backend": "deepseek", "env_file": str(self.key),
                              "api_url": f"http://127.0.0.1:{self.server.server_port}/chat/completions"})
        self.assertEqual(result.returncode, 0, result.stderr)
        # Тень сказала «нет», приёмщик «да» — задача принята по приёмщику.
        self.assertEqual(self.state()["status"], "completed")
        self.assertNotEqual(self.git("rev-parse", "HEAD"), self.baseline)
        [entry] = self.journal()
        self.assertEqual(entry["task"], "plan")
        self.assertEqual(entry["review"]["status"], "done")
        self.assertEqual(entry["shadow"]["status"], "blocked")
        self.assertEqual(entry["shadow"]["findings"][0]["lens"], "Л1")
        self.assertIsNotNone(entry["shadow"]["cost_usd"])
        # Тот же промпт, что у настоящего приёмщика: отличается только хвост о форме ответа.
        shadow_prompt = (self.logs / "plan-review-shadow.prompt.txt").read_text()
        self.assertIn("=== Дифф работы (git diff HEAD) ===", shadow_prompt)
        self.assertIn("+prepared", shadow_prompt)
        self.assertEqual(FakeDeepSeek.requests[0]["model"], "deepseek-v4-pro")
        # Грепом тень видела работу автора в checkout.
        tool_reply = FakeDeepSeek.requests[1]["messages"][2]["content"]
        self.assertIn("prepared", tool_reply)
        # Её расход не попадает в потолок Claude.
        self.assertEqual(json.loads((self.logs / "backends.json").read_text())["shadow_review"]["backend"],
                         "deepseek")

    def test_broken_shadow_does_not_touch_the_night(self):
        # Сервер отвечает ошибкой — тень падает, ночь не замечает.
        FakeDeepSeek.status = 400
        result = self.invoke({"backend": "deepseek", "env_file": str(self.key),
                              "api_url": f"http://127.0.0.1:{self.server.server_port}/chat/completions"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed")
        [entry] = self.journal()
        self.assertIn("error", entry["shadow"])
        self.assertNotIn("status", entry["shadow"])


class MainReviewerTest(unittest.TestCase):
    """П2: DeepSeek — основной приёмщик звеньев. Его сбой бракует задачу, а не ночь."""

    def setUp(self):
        ShadowRunTest.setUp(self)
        original = FakeDeepSeek.verdict
        self.addCleanup(setattr, FakeDeepSeek, "verdict", original)

    git = _pilot.PilotTest.git
    state = _pilot.PilotTest.state

    def run_main(self):
        self.routing.write_text(json.dumps({
            "work": {"backend": "claude", "binary": str(self.bin / "claude")},
            "review": {"backend": "deepseek", "env_file": str(self.key),
                       "api_url": f"http://127.0.0.1:{self.server.server_port}/chat/completions"}}))
        command = [sys.executable, str(RUNNER), "--workspace", str(self.root), "--queue", str(self.queue),
                   "--routing", str(self.routing), "--run", "--run-dir", str(self.logs),
                   "--minutes", "1", "--max-tasks", "1", "--fix-rounds", "0"]
        return subprocess.run(command, env=self.env, capture_output=True, text=True, timeout=60)

    def test_reviewer_without_verdict_is_retried_once_then_blocks_one_task(self):
        FakeDeepSeek.status = 400
        result = self.run_main()
        self.assertEqual(result.returncode, 0, result.stderr)
        state = self.state()
        self.assertNotEqual(state["status"], "stopped", state)
        self.assertEqual([b["task"] for b in state["blocked"]], ["plan"])
        self.assertIn("Сервис проверки недоступен после двух попыток: no_verdict", state["blocked"][0]["reason"])
        self.assertEqual(len(FakeDeepSeek.requests), 2)

    def test_reviewer_verdict_decides(self):
        FakeDeepSeek.verdict = {"status": "done", "summary": "ок", "evidence": ["дифф"], "findings": []}
        result = self.run_main()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([c["task"] for c in self.state()["completed"]], ["plan"])


_spec = importlib.util.spec_from_file_location("shadow_report", HERE / "shadow-report.py")
report_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(report_mod)


class ReportTest(unittest.TestCase):
    def test_missed_rejection_is_listed_with_the_reviewers_findings(self):
        finding = {"lens": "Л4", "where": "a.spec.ts", "problem": "ослаблен тест"}
        lines = [
            {"task": "t1", "round": 0, "review": {"status": "done", "findings": []},
             "shadow": {"status": "done", "findings": [], "cost_usd": 0.1, "seconds": 60}},
            {"task": "t2", "round": 0, "review": {"status": "blocked", "findings": [finding]},
             "shadow": {"status": "done", "summary": "всё верно", "findings": [], "cost_usd": 0.2}},
            {"task": "t3", "round": 1, "review": {"status": "done", "findings": []},
             "shadow": {"skipped": "пик"}},
        ]
        with tempfile.TemporaryDirectory() as temp:
            run = Path(temp) / "night" / "run-1"
            run.mkdir(parents=True)
            (run / "shadow-reviews.jsonl").write_text("\n".join(json.dumps(x, ensure_ascii=False) for x in lines))
            text = report_mod.report([run.parent])
        self.assertIn("Приёмок: 3. Совпало: 1. Приёмщик забраковал, тень приняла: 1.", text)
        self.assertIn("Тени нет (пик или сбой): 1. Тень стоила: $0.30.", text)
        self.assertIn("### t2, раунд 0", text)
        self.assertIn("- [Л4] `a.spec.ts` — ослаблен тест", text)


_spec = importlib.util.spec_from_file_location("shadow_replay", HERE / "shadow-replay.py")
replay_mod = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(replay_mod)


class ReplayTest(unittest.TestCase):
    def test_diff_is_cut_out_of_the_prompt_and_truncation_is_seen(self):
        # Как в ядре: DIFF_START + дифф + "\n", следом "\n=== Хвосты…"; дифф git кончается "\n".
        whole = "x" + replay_mod.DIFF_START + "diff --git a b\n+1\n" + "\n" + "\n=== Хвосты машинных проверок ===\nлоги"
        self.assertEqual(replay_mod.prompt_diff(whole), ("diff --git a b\n+1\n", False))
        cut = ("x" + replay_mod.DIFF_START + "diff --git a b\n+1" + replay_mod.TRUNCATED + "120000 символах, полностью — git diff HEAD\n"
               + "\n" + "\n=== Хвосты машинных проверок ===")
        self.assertEqual(replay_mod.prompt_diff(cut), ("diff --git a b\n+1", True))

    def test_only_the_last_round_has_a_saved_tree(self):
        with tempfile.TemporaryDirectory() as temp:
            run = Path(temp)
            for name in ("t-review.json", "t-fix1-review.json", "t-fix2-review.json"):
                (run / name).write_text("{}")
            self.assertTrue(replay_mod.last_round(run, "t", "-fix2"))
            self.assertFalse(replay_mod.last_round(run, "t", "-fix1"))
            self.assertFalse(replay_mod.last_round(run, "t", ""))
            (run / "u-review.json").write_text("{}")
            self.assertTrue(replay_mod.last_round(run, "u", ""))


if __name__ == "__main__":
    unittest.main()
