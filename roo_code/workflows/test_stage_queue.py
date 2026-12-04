"""Режим этапа супервизора (план «ночь без Опуса», П3): оператор режет этап один раз.

Модель не вызывается: оператор — скрипт, отдающий очереди из файла по номеру вызова; автор
правит outputs, кроме задач с `bad` в id (их ядро бракует: «done без изменений»). Проверяется
то, ради чего режим сделан, — оператора зовут на этап, а не на порцию, — и то, что ломается
молча: забракованная задача снова раздаётся как готовая, зависимость от закоммиченного валит
preflight, следующая ночь начинает этап заново.
"""

import importlib.util
import json
import subprocess
import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("supervisor_tests", HERE / "test_night_supervisor.py")
_sup = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_sup)
_pilot = _sup._pilot
_spec = importlib.util.spec_from_file_location("supervisor_stage", HERE / "night-supervisor.py")
supervisor = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(supervisor)

FAKE = _sup.FAKE_CLAUDE.replace("if 'no-edit' not in mode:", "if 'no-edit' not in mode and 'bad' not in task['id']:")
assert FAKE != _sup.FAKE_CLAUDE


def task(task_id, depends_on=(), output=None, plan=None):
    item = {"id": task_id, "depends_on": list(depends_on), "sources": ["plan.md"],
            "outputs": [output or f"{task_id}.md"], "checks": [], "task": "подготовить", "acceptance": ["готово"]}
    return {**item, "plan_task": plan} if plan else item


def queue(*tasks):
    return json.dumps({"description": "этап", "baseline_checks": [], "tasks": list(tasks)}, ensure_ascii=False)


class PortionTest(unittest.TestCase):
    def test_chain_inside_a_portion_and_committed_deps_are_dropped(self):
        tasks = [task("a"), task("b", ["a"]), task("c", ["b"]), task("d", ["x"])]
        picked = supervisor.next_portion(tasks, committed={"x"}, blocked=set(), size=2)
        self.assertEqual([(t["id"], t["depends_on"]) for t in picked], [("a", []), ("b", ["a"])])
        self.assertEqual(supervisor.next_portion(tasks, {"x"}, set(), 3)[2]["id"], "c")
        # d зависит от закоммиченного x — зависимость снята, задача готова.
        self.assertEqual([t["id"] for t in supervisor.next_portion(tasks, {"x", "a", "b", "c"}, set(), 2)], ["d"])

    def test_blocked_task_and_its_dependents_are_not_handed_out(self):
        tasks = [task("a"), task("b", ["a"]), task("e")]
        self.assertEqual([t["id"] for t in supervisor.next_portion(tasks, set(), {"a"}, 3)], ["e"])


class StageNightTest(unittest.TestCase):
    def setUp(self):
        _sup.SupervisorTest.setUp(self)
        (self.bin / "claude").write_text(FAKE)
        self.stage = self.base / "stage1-queue.json"

    git = _pilot.PilotTest.git

    def night(self, queues, batches, out="night", extra=()):
        self.out = self.base / out
        return _sup.SupervisorTest.run_supervisor(self, queues, batches=batches,
                                                  extra=["--stage-queue", str(self.stage), *extra])

    report = _sup.SupervisorTest.report

    def operator_calls(self):
        calls = self.base / "calls"
        return calls.read_text().count("operator") if calls.exists() else 0

    def commits(self):
        return self.git("log", "--format=%s", f"{self.baseline}..HEAD").split("\n")

    def test_operator_cuts_the_stage_once_for_all_portions(self):
        # Одна задача плана из трёх звеньев: закрывается последним, перерезке не с чего.
        result = self.night([queue(task("a", plan="1"), task("b", ["a"], plan="1"),
                                   task("c", ["b"], plan="1"))], batches=5)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.commits(), ["night: c", "night: b", "night: a"])
        self.assertEqual(self.operator_calls(), 1)
        report = self.report()
        self.assertEqual([b["tasks"] for b in report["batches"]], [["a"], ["b"], ["c"]])
        self.assertEqual(report["batches"][0]["operator"], "нарезка этапа")
        self.assertEqual(report["stopped"], "этап исполнен: все задачи очереди этапа закоммичены")
        self.assertIn("РЕЖИМ ЭТАПА", (self.out / "operator-1.prompt.txt").read_text())

    def test_next_night_continues_the_stage_without_the_operator(self):
        self.night([queue(task("a"), task("b", ["a"]))], batches=1)
        self.assertEqual(self.commits(), ["night: a"])
        result = self.night([queue(task("never"))], batches=3, out="night2")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.commits(), ["night: b", "night: a"])
        self.assertEqual(self.operator_calls(), 1)

    def test_rejection_leads_to_one_recut_and_blocked_id_is_never_reissued(self):
        first = queue(task("a-bad"), task("b", ["a-bad"]), task("e"))
        # Перерезка повторяет забракованный id — он выброшен; новые id идут.
        second = queue(task("a-bad"), task("a2"), task("b", ["a2"]))
        result = self.night([first, second], batches=6)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.commits(), ["night: b", "night: a2", "night: e"])
        self.assertEqual(self.operator_calls(), 2)
        batches = self.report()["batches"]
        self.assertEqual([b["tasks"] for b in batches], [[], ["e"], ["a2"], ["b"]])
        self.assertEqual(batches[2]["operator"],
                         f"перерезка этапа v2 ({supervisor.BLOCKED_REASON}), без plan_task: a2, b, "
                         "выброшены повторённые id: a-bad")
        recut = (self.out / "operator-3.prompt.txt").read_text()
        self.assertIn("ПЕРЕРЕЗКА ЭТАПА", recut)
        self.assertIn("a-bad", recut.split("ЗАБРАКОВАНО ядром")[1])
        self.assertEqual(json.loads(self.stage.read_text())["version"], 2)
        self.assertTrue(self.stage.with_name("stage1-queue.v1.json").is_file())
        blocked = [json.loads(x) for x in self.stage.with_name("stage1-queue.json.blocked.jsonl").read_text().splitlines()]
        self.assertEqual([(b["task"], b["version"]) for b in blocked], [("a-bad", 1)])

    def test_closed_plan_task_triggers_a_recut_on_fresh_code(self):
        first = queue(task("a1", plan="1"), task("a2", ["a1"], plan="1"), task("b1", ["a2"], plan="2"))
        second = queue(task("b1x", plan="2"))
        result = self.night([first, second], batches=5, extra=["--recut-hours", "0"])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.commits(), ["night: b1x", "night: a2", "night: a1"])
        self.assertEqual(self.operator_calls(), 2)
        batches = self.report()["batches"]
        self.assertEqual(batches[2]["operator"], "перерезка этапа v2 (закрыта задача плана 1)")
        recut = (self.out / "operator-3.prompt.txt").read_text()
        self.assertIn("ПЕРЕРЕЗКА ЭТАПА: закрыта задача плана 1.", recut)
        self.assertIn("РЕЖИМ ЭТАПА", recut)          # правила нарезки — и при перерезке
        self.assertIn('"b1"', recut.split("Оставшаяся очередь этапа")[1])

    def test_hours_since_the_cut_trigger_a_recut_and_zero_turns_it_off(self):
        chain = [queue(task("a", plan="1"), task("b", ["a"], plan="1")), queue(task("b2", plan="1"))]
        self.night(chain, batches=4, extra=["--recut-hours", "0.0001"])   # 0.36 с — меньше порции
        self.assertEqual(self.commits(), ["night: b2", "night: a"])
        self.assertIn("прошло 0.0001 ч с прошлой нарезки", self.report()["batches"][1]["operator"])
        self.assertEqual(self.operator_calls(), 2)

    def test_without_hours_the_chain_runs_on_the_first_cut(self):
        self.night([queue(task("a", plan="1"), task("b", ["a"], plan="1"))], batches=4,
                   extra=["--recut-hours", "0"])
        self.assertEqual(self.commits(), ["night: b", "night: a"])
        self.assertEqual(self.operator_calls(), 1)

    def test_failed_progress_recut_keeps_the_old_queue_and_is_not_retried_each_portion(self):
        first = queue(task("a1", plan="1"), task("b1", ["a1"], plan="2"), task("b2", ["b1"], plan="2"))
        empty = json.dumps({"tasks": []})
        result = self.night([first, empty], batches=5, extra=["--recut-hours", "0"])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.commits(), ["night: b2", "night: b1", "night: a1"])
        self.assertEqual(self.operator_calls(), 2)
        self.assertIn("не удалась, идём по старой очереди", self.report()["batches"][1]["operator"])
        self.assertEqual(json.loads(self.stage.read_text())["closed_seen"], ["1"])

    def test_committed_task_and_dependency_on_it_are_cut_out(self):
        (self.root / "zero.md").write_text("x\n")
        self.git("add", "zero.md")
        self.git("commit", "-m", "night: zero")
        self.baseline = self.git("rev-parse", "HEAD")
        result = self.night([queue(task("zero"), task("a", ["zero"]))], batches=3)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.commits(), ["night: a"])
        self.assertEqual([t["id"] for t in json.loads(self.stage.read_text())["tasks"]], ["a"])

    def test_stage_queue_inside_the_checkout_is_refused(self):
        self.stage = self.root / "stage.json"
        result = self.night([queue(task("a"))], batches=1)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("вне checkout", result.stderr)


if __name__ == "__main__":
    unittest.main()
