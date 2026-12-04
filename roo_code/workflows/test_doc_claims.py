"""Утверждения документов о кодах отказа против кода (doc_claims.py).

На деревьях прошлых приёмок проверка поймала находки Opus 05bu (коды на чужих строках) и
05bh («пустой массив» и «ни одной» при throw в целевых строках) и три ссылки, сломанные
сдвигом кода в принятой 05bs. Здесь — то, что ломается молча: правдивая половина предложения
прячет лживую, отрицание отрицания краснеет, унаследованная ложь валит чужую задачу,
перенумерация делает старое утверждение «новым».
"""

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("doc_claims_t", HERE / "doc_claims.py")
dc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dc)

MOCK = """\
export function assertVersion(order, version) {
  if (order.version !== version) throw refuse('ORDER_VERSION_CONFLICT')
}

// Reads the log of one movement.
export function readLog(id) {
  if (!id) throw deny(404, 'MOVEMENT_NOT_FOUND')
  return []
}

export function patchOrder(id, version) {
  const order = find(id)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, version)
  return order
}

export function listAll() {
  return []
}
"""


class Repo:
    def __init__(self):
        self.temp = tempfile.TemporaryDirectory(prefix="doc-claims-")
        self.root = Path(self.temp.name)
        self.git("init", "-q")
        self.git("config", "user.email", "t@t")
        self.git("config", "user.name", "t")
        (self.root / "frontend_vue/src/services/mocks").mkdir(parents=True)

    def git(self, *args):
        subprocess.run(["git", "-C", str(self.root), *args], check=True, capture_output=True)

    def write(self, path, text):
        (self.root / path).parent.mkdir(parents=True, exist_ok=True)
        (self.root / path).write_text(text)

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "base")

    def red(self, doc="doc.md"):
        return [(kind, token) for _, _, kind, token, _ in dc.check(self.root, [doc])]


class ClaimsTest(unittest.TestCase):
    def setUp(self):
        self.repo = Repo()
        self.addCleanup(self.repo.temp.cleanup)
        self.repo.write("frontend_vue/src/services/mocks/orders.ts", MOCK)
        self.repo.write("doc.md", "старый текст\n")
        self.repo.commit()

    def doc(self, text):
        self.repo.write("doc.md", text)
        return self.repo.red()

    def test_code_must_stand_on_its_line_or_in_the_function_or_helper_there(self):
        self.assertEqual(self.doc("Коды: `ORDER_NOT_FOUND` (`mocks/orders.ts:13`).\n"), [])
        self.assertEqual(self.doc("Коды: `ORDER_NOT_FOUND` (`mocks/orders.ts:11`).\n"), [])     # объявление
        self.assertEqual(self.doc("Коды: `ORDER_VERSION_CONFLICT` (`mocks/orders.ts:14`).\n"), [])  # хелпер
        self.assertEqual(self.doc("Коды: `ORDER_NOT_FOUND` (`mocks/orders.ts:13`), "
                                  "`ORDER_VERSION_CONFLICT` (`:13`).\n"),
                         [("код", "ORDER_VERSION_CONFLICT")])   # путь `:13` унаследован

    def test_negation_against_throw_in_its_own_clause_only(self):
        self.assertEqual(self.doc("Ошибки: ни одной (`mocks/orders.ts:7`).\n"), [("отрицание", "ни одной")])
        # Комментарий над функцией — ссылка на функцию целиком.
        self.assertEqual(self.doc("Ошибок нет: мок отдаёт пустой массив (`mocks/orders.ts:5`).\n"),
                         [("отрицание", "Ошибок нет")])
        self.assertEqual(self.doc("Ошибок нет (`mocks/orders.ts:18`), тогда как patch бросает (`:13`).\n"), [])
        self.assertEqual(self.doc("Чтение больше не отвечает пустым массивом (`mocks/orders.ts:7`).\n"), [])

    def test_closing_brace_stands_for_its_function(self):
        self.assertEqual(self.doc("Ни одного кода (`mocks/orders.ts:9`).\n"), [("отрицание", "Ни одного кода")])

    def test_inherited_lie_does_not_fail_the_task_even_renumbered(self):
        self.repo.write("doc.md", "Ошибки: ни одной (`mocks/orders.ts:7`).\n")
        self.repo.commit()
        self.assertEqual(self.doc("Ошибки: ни одной (`mocks/orders.ts:7`).\n"), [])
        self.repo.write("frontend_vue/src/services/mocks/orders.ts", "\n" + MOCK)
        self.assertEqual(self.doc("Ошибки: ни одной (`mocks/orders.ts:8`).\n"), [])

    def test_true_claim_broken_by_a_code_shift_is_red(self):
        self.repo.write("doc.md", "Коды: `ORDER_NOT_FOUND` (`mocks/orders.ts:13`).\n")
        self.repo.commit()
        # Сдвиг на 6: строка 13 — теперь бывшая 7-я, `throw deny(404, 'MOVEMENT_NOT_FOUND')`.
        self.repo.write("frontend_vue/src/services/mocks/orders.ts", "\n" * 6 + MOCK)
        self.assertEqual(self.repo.red(), [("код", "ORDER_NOT_FOUND")])

    def test_cli_exit_code_and_marked_lines(self):
        self.repo.write("doc.md", "Ошибки: ни одной (`mocks/orders.ts:7`).\n")
        done = subprocess.run([sys.executable, str(HERE / "doc_claims.py"), "--root", str(self.repo.root), "doc.md"],
                              capture_output=True, text=True)
        self.assertEqual(done.returncode, 1)
        self.assertIn("✗ doc.md:1", done.stdout)


_spec = importlib.util.spec_from_file_location("hb_claims", HERE / "test_headless_backends.py")
_hb = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_hb)
_pilot = _hb._pilot

# Автор, который пишет в outputs текст из NIGHT_TEST_BODIES ({путь: текст}).
FAKE_AUTHOR = _hb.FAKE_CLAUDE.replace(
    "        path.write_text(body)",
    "        path.write_text(json.loads(os.environ.get('NIGHT_TEST_BODIES', '{}')).get(name, body))")
assert FAKE_AUTHOR != _hb.FAKE_CLAUDE


class NightTest(unittest.TestCase):
    def setUp(self):
        _pilot.PilotTest.setUp(self)
        claude = self.bin / "claude"
        claude.write_text(FAKE_AUTHOR)
        claude.chmod(0o755)
        mock = self.root / "frontend_vue/src/services/mocks/orders.ts"
        mock.parent.mkdir(parents=True)
        mock.write_text(MOCK)
        self.git("add", "-A")
        self.git("commit", "-m", "mock")
        self.queue.write_text(json.dumps({"tasks": [{"id": "plan", "sources": ["plan.md"],
                                                   "outputs": ["plan.md"], "task": "prepare"}]}))
        self.routing = self.base / "routing.json"
        self.routing.write_text(json.dumps({"work": {"backend": "claude", "binary": str(claude)},
                                            "review": {"backend": "codex", "binary": str(self.bin / "codex")}}))

    git = _pilot.PilotTest.git
    state = _pilot.PilotTest.state

    def night(self, text):
        command = [sys.executable, str(_hb.RUNNER), "--workspace", str(self.root), "--queue", str(self.queue),
                   "--routing", str(self.routing), "--run", "--run-dir", str(self.logs),
                   "--minutes", "1", "--max-tasks", "1", "--fix-rounds", "0"]
        env = {**self.env, "NIGHT_TEST_BODIES": json.dumps({"plan.md": text})}
        return subprocess.run(command, env=env, capture_output=True, text=True, timeout=60)

    def test_lie_about_refusals_fails_the_task_as_a_machine_check(self):
        self.night("Ошибки: ни одной (`mocks/orders.ts:7`).\n")
        state = self.state()
        self.assertEqual([b["task"] for b in state["blocked"]], ["plan"])
        self.assertIn("plan-check-claims", state["blocked"][0]["reason"])
        self.assertIn("✗ plan.md:1", (self.logs / "plan-check-claims.stdout.log").read_text())

    def test_true_claim_passes(self):
        self.night("Коды: `ORDER_NOT_FOUND` (`mocks/orders.ts:13`).\n")
        self.assertEqual([c["task"] for c in self.state()["completed"]], ["plan"])
        self.assertIn("ставших ложью: 0", (self.logs / "plan-check-claims.stdout.log").read_text())


if __name__ == "__main__":
    unittest.main()
