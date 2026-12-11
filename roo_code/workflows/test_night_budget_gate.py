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


H = 3600
A200 = {"name": "a200", "target_pct": 100, "catch_up": True}
A100 = {"name": "a100", "target_pct": 50, "catch_up": True, "keep_pct": 3, "safety": 1.5}
PLAN = {"deadline_hours": 2, "lead_minutes": 0}


def at(hours_left, week, five=10):
    """Замер и «сейчас»: до срока (сброс − 2 ч) осталось `hours_left` часов."""
    now = 1_800_000_000.0
    return {"week": week, "five": five, "week_reset": now + (hours_left + 2) * H}, now


class AccountHeadTest(unittest.TestCase):
    """Допуск аккаунта: ровная линия доли ночи, догон по темпу владельца, запас владельцу."""

    def test_even_line_counts_the_nights_share_not_the_whole_counter(self):
        # Неделя до срока — 166 ч; прошло 83 — половина линии.
        usage, now = at(83, 30)
        head, why = gate.account_head(A200, usage, {"night": 20, "rate": 2}, now, PLAN)
        self.assertAlmostEqual(head, 50 - 20)
        self.assertIn("линия", why)

    def test_plan_example_wednesday_is_still_too_early_for_catch_up(self):
        """Пример плана: ночь 36%, владелец 10%, до срока 46 ч, скорость 2%/ч → догона ещё нет."""
        usage, now = at(46, 46)
        head, why = gate.account_head(A100, usage, {"night": 36, "rate": 2}, now, PLAN)
        self.assertNotIn("догон", why)
        self.assertAlmostEqual(head, 50 * 120 / 166 - 36, places=3)

    def test_catch_up_starts_when_free_cannot_be_eaten_in_time(self):
        usage, now = at(30, 50)
        head, why = gate.account_head(A100, usage, {"night": 39, "rate": 2}, now, PLAN)
        self.assertIn("догон", why)
        # Владельцу оставлено не меньше keep_pct: допуск до 97% счётчика.
        self.assertAlmostEqual(head, 97 - 50)

    def test_catch_up_leaves_the_owner_what_his_pace_says_he_will_spend(self):
        """Владелец тратит заметно: 30% за 136 ч → ещё ~6.6% до срока. Догон их не трогает."""
        usage, now = at(30, 50)
        head, why = gate.account_head(A100, usage, {"night": 20, "rate": 2}, now, PLAN)
        self.assertIn("догон", why)
        self.assertAlmostEqual(head, 100 - 30 / 136 * 30 - 50, places=3)

    def test_no_catch_up_without_safety_margin(self):
        """Тот же момент без запаса (safety 1): 47% за 23.5 ч успеваем — догон ещё не нужен."""
        usage, now = at(30, 50)
        _, why = gate.account_head({**A100, "safety": 1.0}, usage, {"night": 39, "rate": 2}, now, PLAN)
        self.assertNotIn("догон", why)

    def test_owner_spent_more_than_half_night_keeps_its_line_and_leaves_owner_room(self):
        usage, now = at(30, 80)
        head, why = gate.account_head(A100, usage, {"night": 20, "rate": 2}, now, PLAN)
        self.assertNotIn("догон", why)
        # Линия дала бы 41 − 20 = 21%, но счётчик выше 97% не поднимаем.
        self.assertAlmostEqual(head, 97 - 80)

    def test_after_the_deadline_the_account_is_not_touched(self):
        usage, now = at(-1, 10)
        head, _ = gate.account_head(A100, usage, {"night": 0}, now, PLAN)
        self.assertEqual(head, 0)

    def test_first_account_goes_first_whatever_the_second_has(self):
        estimate = {"a200": 1.5, "a100": 3}
        both = {"a200": True, "a100": True}
        self.assertEqual(gate.choose_account([A200, A100], {"a200": 2, "a100": 40}, estimate, both), "a200")
        self.assertEqual(gate.choose_account([A200, A100], {"a200": 1, "a100": 40}, estimate, both), "a100")
        self.assertEqual(gate.choose_account([A200, A100], {"a200": 9, "a100": 40}, estimate,
                                             {"a200": False, "a100": True}), "a100")
        self.assertIsNone(gate.choose_account([A200, A100], {"a200": 1, "a100": 2}, estimate, both))


class AccountsRunTest(unittest.TestCase):
    """Привратник целиком в режиме аккаунтов: маршрутизация, книга доли ночи, без DeepSeek."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.out = self.base / "night"
        self.out.mkdir()
        for name in ("a200", "a100"):
            (self.base / f"{name}.json").write_text(json.dumps({"who": name}))
        self.routing = self.base / "routing.json"
        self.routing.write_text("{}")
        self.probe = self.base / "probe.json"
        self.ledger = self.base / "ledger.json"
        self.reset = datetime.now().timestamp() + 100 * H
        (self.out / "budget-plan.json").write_text(json.dumps({
            "accounts": [{**A200, "routing": str(self.base / "a200.json"), "binary": "нет"},
                         {**A100, "routing": str(self.base / "a100.json"), "binary": "нет"}],
            "ledger": str(self.ledger), "estimate_pct": {"a200": 1.5, "a100": 3},
            "lead_minutes": 0, "min_minutes": 25}))

    def tearDown(self):
        self.tmp.cleanup()

    def run_gate(self, a200, a100, minutes=300, batch=1):
        self.probe.write_text(json.dumps({
            "a200": {"week": a200, "five": 10, "week_reset": self.reset},
            "a100": {"week": a100, "five": 10, "week_reset": self.reset}}))
        return subprocess.run([sys.executable, str(GATE), "--out", str(self.out), "--routing", str(self.routing),
                               "--batch", str(batch), "--minutes-left", str(minutes)],
                              env={**os.environ, "FLEXIRON_GATE_PROBE": str(self.probe),
                                   "FLEXIRON_GATE_WAIT": "0.2"},
                              capture_output=True, text=True, timeout=60)

    def test_first_account_writes_its_routing_and_the_night_share_is_booked(self):
        self.assertEqual(self.run_gate(10, 20).returncode, 0)
        self.assertEqual(json.loads(self.routing.read_text()), {"who": "a200"})
        ledger = json.loads(self.ledger.read_text())
        self.assertEqual(list(ledger["open"]), ["a200"])
        # Порция съела 2% недели a200 — это ночь; рост a100 за то же время — владелец.
        self.assertEqual(self.run_gate(12, 25, batch=2).returncode, 0)
        ledger = json.loads(self.ledger.read_text())
        self.assertAlmostEqual(ledger["accounts"]["a200"]["night"], 2)
        self.assertAlmostEqual(ledger["accounts"]["a100"]["night"], 0)
        # Оценка порции a200 учится на той же порции: (1.5 + 2) / 2.
        state = json.loads((self.out / "budget-gate.json").read_text())
        self.assertEqual(state["estimate"], {"a200": 1.75, "a100": 3})
        # Для утренней сводки: первый и последний замер каждого аккаунта за прогон.
        seen = state["seen"]
        self.assertEqual((seen["a200"]["first"], seen["a200"]["last"], seen["a200"]["night"]), (10, 12, 2))
        self.assertEqual((seen["a100"]["first"], seen["a100"]["last"]), (20, 25))

    def test_second_account_takes_the_portion_the_first_has_no_room_for(self):
        # a200 далеко впереди своей линии (неделя ~40% прошла, ночь уже 90%).
        self.ledger.write_text(json.dumps({"accounts": {"a200": {"week_reset": self.reset, "night": 90}}}))
        self.assertEqual(self.run_gate(90, 20).returncode, 0)
        self.assertEqual(json.loads(self.routing.read_text()), {"who": "a100"})

    def test_no_room_anywhere_waits_and_never_takes_deepseek(self):
        self.ledger.write_text(json.dumps({"accounts": {
            "a200": {"week_reset": self.reset, "night": 90}, "a100": {"week_reset": self.reset, "night": 45}}}))
        result = self.run_gate(90, 95, minutes=25.05)
        self.assertEqual(result.returncode, 3, result.stderr)
        self.assertEqual(self.routing.read_text(), "{}")
        self.assertIn("жду", (self.out / "budget-gate.log").read_text())

    def test_new_week_starts_the_night_share_from_zero(self):
        self.ledger.write_text(json.dumps({"accounts": {"a200": {"week_reset": self.reset - WEEK, "night": 90}}}))
        self.assertEqual(self.run_gate(0, 0).returncode, 0)
        self.assertEqual(json.loads(self.ledger.read_text())["accounts"]["a200"]["night"], 0)

    def test_failed_reading_keeps_the_portion_for_the_next_one(self):
        """Замер a200 не удался — рост его порции не теряется и не ложится на владельца."""
        self.assertEqual(self.run_gate(10, 20).returncode, 0)
        self.probe.write_text(json.dumps({"a100": {"week": 20, "five": 10, "week_reset": self.reset}}))
        subprocess.run([sys.executable, str(GATE), "--out", str(self.out), "--routing", str(self.routing),
                        "--batch", "2", "--minutes-left", "25.05"],
                       env={**os.environ, "FLEXIRON_GATE_PROBE": str(self.probe), "FLEXIRON_GATE_WAIT": "0.2"},
                       capture_output=True, text=True, timeout=60)
        self.assertIn("a200", json.loads(self.ledger.read_text())["open"])
        self.assertEqual(self.run_gate(13, 20, batch=3).returncode, 0)
        self.assertAlmostEqual(json.loads(self.ledger.read_text())["accounts"]["a200"]["night"], 3)

    def test_growth_over_a_stalled_portion_is_not_booked_to_the_night(self):
        self.assertEqual(self.run_gate(10, 20).returncode, 0)
        ledger = json.loads(self.ledger.read_text())
        ledger["open"]["a200"]["time"] -= 4 * H
        self.ledger.write_text(json.dumps(ledger))
        self.assertEqual(self.run_gate(30, 20, batch=2).returncode, 0)
        self.assertEqual(json.loads(self.ledger.read_text())["accounts"]["a200"]["night"], 0)
        self.assertIn("не приписан", (self.out / "budget-gate.log").read_text())


WEEK = 7 * 24 * H


if __name__ == "__main__":
    unittest.main()
