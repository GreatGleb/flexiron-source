"""Тесты привратника порции: выбор автора по недельному лимиту Claude.

Счётчик лимита подменяется файлом (FLEXIRON_GATE_PROBE), CLI не вызывается.
"""

from datetime import datetime, timedelta
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

GATE = Path(__file__).with_name("night-budget-gate.py").resolve()
_spec = importlib.util.spec_from_file_location("night_budget_gate", GATE)
gate = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(gate)


class ChooseTest(unittest.TestCase):
    estimate = {"claude": 3.0, "deepseek": 1.0}

    def test_claude_first_phase(self):
        phase = {"prefer": "claude"}
        self.assertEqual(gate.choose(phase, 5, True, False, self.estimate), "claude")
        # Допуска на Claude нет — DeepSeek, если не пик.
        self.assertEqual(gate.choose(phase, 2, True, False, self.estimate), "deepseek")
        # В пик DeepSeek не берём: ждать, пока допуск подрастёт.
        self.assertIsNone(gate.choose(phase, 2, True, True, self.estimate))
        # Пятичасовое окно на исходе — ждать даже с запасом недели.
        self.assertIsNone(gate.choose(phase, 9, False, False, self.estimate))

    def test_claude_only_phase_waits_instead_of_deepseek(self):
        phase = {"prefer": "claude-only"}
        self.assertEqual(gate.choose(phase, 5, True, False, self.estimate), "claude")
        self.assertIsNone(gate.choose(phase, 2, True, False, self.estimate))
        self.assertIsNone(gate.choose(phase, 9, False, False, self.estimate))

    def test_deepseek_first_phase(self):
        phase = {"prefer": "deepseek"}
        self.assertEqual(gate.choose(phase, 5, True, False, self.estimate), "deepseek")
        # Пик: Claude, если допуск позволяет, иначе ждать.
        self.assertEqual(gate.choose(phase, 5, True, True, self.estimate), "claude")
        self.assertIsNone(gate.choose(phase, 2, True, True, self.estimate))
        self.assertIsNone(gate.choose(phase, 0.5, True, False, self.estimate))

    def test_allowance_grows_evenly_to_the_cap(self):
        start = datetime(2026, 12, 3, 20, 0)
        end = start + timedelta(hours=6)
        phase = {"cap": {"abs": 90}, "pace": True, "end": end.isoformat()}
        base_time = start.timestamp()
        self.assertAlmostEqual(gate.allowance(phase, 78, base_time, base_time), 78)
        self.assertAlmostEqual(gate.allowance(phase, 78, base_time, base_time + 3 * 3600), 84)
        self.assertAlmostEqual(gate.allowance(phase, 78, base_time, base_time + 9 * 3600), 90)
        # Без равномерности — весь потолок сразу; «add» — от замера на входе в фазу.
        self.assertEqual(gate.allowance({"cap": {"abs": 99}}, 90, base_time, base_time), 99)
        self.assertEqual(gate.allowance({"cap": {"add": 10}}, 3, base_time, base_time), 13)


class GateRunTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.out = self.base / "night"
        self.out.mkdir()
        (self.base / "claude.json").write_text('{"who": "claude"}')
        (self.base / "deepseek.json").write_text('{"who": "deepseek"}')
        self.routing = self.base / "routing.json"
        self.routing.write_text("{}")
        self.probe = self.base / "probe.json"

    def tearDown(self):
        self.tmp.cleanup()

    def plan(self, estimate, cap=None):
        now = datetime.now()
        (self.out / "budget-plan.json").write_text(json.dumps({
            "phases": [{"name": "тест", "start": (now - timedelta(hours=1)).isoformat(),
                        "end": (now + timedelta(hours=5)).isoformat(),
                        "cap": cap or {"abs": 90}, "pace": False, "prefer": "claude"}],
            "routing": {"claude": str(self.base / "claude.json"), "deepseek": str(self.base / "deepseek.json")},
            "estimate_pct": estimate}))

    def run_gate(self, week, minutes=300, batch=1):
        self.probe.write_text(json.dumps({"week": week, "five": 10, "week_reset": 111}))
        return subprocess.run([sys.executable, str(GATE), "--out", str(self.out), "--routing", str(self.routing),
                               "--batch", str(batch), "--minutes-left", str(minutes)],
                              env={**os.environ, "FLEXIRON_GATE_PROBE": str(self.probe),
                                   "FLEXIRON_GATE_WAIT": "0.2"},
                              capture_output=True, text=True, timeout=60)

    def test_room_for_claude_writes_claude_routing(self):
        self.plan({"claude": 3, "deepseek": 1})
        result = self.run_gate(80)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(self.routing.read_text()), {"who": "claude"})
        self.assertIn("автор claude", result.stdout)

    def test_no_room_waits_and_gives_up_before_the_end(self):
        self.plan({"claude": 50, "deepseek": 50})
        result = self.run_gate(80, minutes=25.05)
        self.assertEqual(result.returncode, 3, result.stderr)
        self.assertEqual(self.routing.read_text(), "{}")
        self.assertIn("жду", (self.out / "budget-gate.log").read_text())

    def test_estimate_learns_from_the_last_portion(self):
        self.plan({"claude": 3, "deepseek": 1})
        self.assertEqual(self.run_gate(80).returncode, 0)
        self.assertEqual(self.run_gate(85, batch=2).returncode, 0)
        state = json.loads((self.out / "budget-gate.json").read_text())
        # Порция Claude съела 5%: оценка — среднее старой и замера.
        self.assertEqual(state["estimate"]["claude"], 4.0)

    def test_supervisor_opus_calls_do_not_teach_the_author_estimate(self):
        """Ночь 2026-12-04-2050: финалы Opus между порциями раздули оценку DeepSeek 0.7 → 1.93."""
        self.plan({"claude": 3, "deepseek": 0.7})
        self.assertEqual(self.run_gate(80).returncode, 0)
        state = json.loads((self.out / "budget-gate.json").read_text())
        state["history"][-1]["mode"] = "deepseek"
        (self.out / "budget-gate.json").write_text(json.dumps(state))
        (self.out / "final-9-1-review.json").write_text("{}")
        self.assertEqual(self.run_gate(83.2, batch=2).returncode, 0)
        state = json.loads((self.out / "budget-gate.json").read_text())
        self.assertEqual(state["estimate"]["deepseek"], 0.7)
        self.assertIn("не учу", (self.out / "budget-gate.log").read_text())

    def test_calls_before_the_last_portion_do_not_block_learning(self):
        """Старый файл финала — не повод не учиться на следующей чистой порции."""
        self.plan({"claude": 3, "deepseek": 1})
        stale = self.out / "operator-1.json"
        stale.write_text("{}")
        os.utime(stale, (1, 1))
        self.assertEqual(self.run_gate(80).returncode, 0)
        self.assertEqual(self.run_gate(85, batch=2).returncode, 0)
        state = json.loads((self.out / "budget-gate.json").read_text())
        self.assertEqual(state["estimate"]["claude"], 4.0)


if __name__ == "__main__":
    unittest.main()
