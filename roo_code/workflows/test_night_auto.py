"""Суточный прогон night-auto.sh: срок до ближайшего HH:MM и отказ без режима аккаунтов.

Ночь не запускается: FLEXIRON_DRY_RUN печатает часы, «сейчас» подменяется FLEXIRON_NOW.
"""

from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("night-auto.sh").resolve()


class NightAutoTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.plan = Path(self.tmp.name) / "plan.json"
        self.plan.write_text(json.dumps({"accounts": []}))
        # Подменный systemctl: печатает активные юниты из FAKE_UNITS — реальные ночи машины не видны.
        self.bin = Path(self.tmp.name) / "bin"
        self.bin.mkdir()
        stub = self.bin / "systemctl"
        stub.write_text('#!/bin/sh\nprintf "%b" "$FAKE_UNITS"\n')
        stub.chmod(0o755)

    def tearDown(self):
        self.tmp.cleanup()

    def run_auto(self, now, end="03:40", plan=None, units=""):
        env = {**os.environ, "PATH": f"{self.bin}:{os.environ['PATH']}", "FAKE_UNITS": units,
               "FLEXIRON_BUDGET_PLAN": str(plan or self.plan), "FLEXIRON_ROUTING": "r.json",
               "FLEXIRON_END": end, "FLEXIRON_NOW": str(now.timestamp()), "FLEXIRON_DRY_RUN": "1",
               # Очереди нет — этап не начат, выборщик его отдаёт; цепочку этапов гоняет test_night_stage_pick.
               "FLEXIRON_REPO": str(SCRIPT.parents[2]), "FLEXIRON_OPERATOR_PROMPT": "p.md",
               "FLEXIRON_STAGE_QUEUE": str(Path(self.tmp.name) / "stage.json")}
        env.pop("FLEXIRON_STAGES", None)
        return subprocess.run(["bash", str(SCRIPT)], env=env, capture_output=True, text=True, timeout=30)

    def hours(self, now, end="03:40"):
        result = self.run_auto(now, end)
        self.assertEqual(result.returncode, 0, result.stderr)
        return float(result.stdout.split()[1].rstrip(","))

    def test_end_is_the_nearest_time_not_always_tomorrow(self):
        self.assertAlmostEqual(self.hours(datetime(2026, 12, 11, 23, 50)), 3.83)
        # После полуночи «03:40» — сегодня, а не завтра: ручной скрипт тут уходил на сутки дальше.
        self.assertAlmostEqual(self.hours(datetime(2026, 12, 12, 0, 10)), 3.5)
        self.assertAlmostEqual(self.hours(datetime(2026, 12, 12, 4, 10)), 23.5)
        self.assertAlmostEqual(self.hours(datetime(2026, 12, 11, 14, 0), end="18:00"), 4.0)

    def test_end_too_close_moves_to_the_next_day(self):
        # Полчаса до конца — порцию всё равно не начать; прогон на следующие сутки.
        self.assertAlmostEqual(self.hours(datetime(2026, 12, 12, 3, 20)), 24.33)

    def test_another_live_night_is_left_alone(self):
        """Ручная ночь или поднятая сторожем идёт по той же очереди — вторую не начинать."""
        moment = datetime(2026, 12, 11, 23, 50)
        for unit in ("flexiron-night-a-2026-12-11-1420.service", "flexiron-night-resume-night-x-1.service"):
            result = self.run_auto(moment, units=f"{unit} loaded active running x\\n")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("Идёт другая ночь", result.stderr)
            self.assertNotIn("часов", result.stdout)
        # Свой юнит, таймеры и сторож — не другая ночь.
        own = ("flexiron-night-auto.service loaded active running x\\n"
               "flexiron-night-auto.timer loaded active waiting x\\n"
               "flexiron-night-watchdog.service loaded active running x\\n")
        self.assertIn("часов", self.run_auto(moment, units=own).stdout)

    def test_plan_without_accounts_is_refused(self):
        plan = Path(self.tmp.name) / "phases.json"
        plan.write_text(json.dumps({"phases": []}))
        result = self.run_auto(datetime(2026, 12, 11, 23, 50), plan=plan)
        self.assertEqual(result.returncode, 2)
        self.assertIn("accounts", result.stderr)


if __name__ == "__main__":
    unittest.main()
