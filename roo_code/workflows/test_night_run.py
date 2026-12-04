"""Скрипт ночи: он отказывается работать в занятом дереве.

Это единственное его правило, которое нельзя проверить глазами вовремя: прогон,
начатый поверх чужих незакоммиченных правок, заберёт их в свой коммит или спрячет
в stash. Остальное (ветка, каталог, сводка) проверяется здесь же на подменённом
супервизоре, чтобы модель не вызывалась.
"""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("night-run.sh").resolve()


class NightRunTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="night-run-test-")
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.repo = self.base / "repo"
        (self.repo / "roo_code/workflows").mkdir(parents=True)
        # Подменяем супервизор и сводку: настоящие ходят в модель.
        for name, body in (("night-supervisor.py", "import sys; print('супервизор: ' + ' '.join(sys.argv[1:]))"),
                           ("night-report.py", "print('# сводка')")):
            (self.repo / "roo_code/workflows" / name).write_text(body)
        (self.repo / "roo_code/workflows/operator-prompt.md").write_text("промпт")
        self.git("init", "-b", "main")
        self.git("config", "user.name", "Тест")
        self.git("config", "user.email", "test@example.invalid")
        self.git("add", "-A")
        self.git("commit", "-m", "исходное")
        self.routing = self.base / "routing.json"
        self.routing.write_text('{"work": {"backend": "claude"}, "review": {"backend": "codex"}}')
        self.nights = self.base / "ночи"

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.repo), *args], text=True,
                                       stderr=subprocess.DEVNULL)

    def run_script(self, **extra):
        env = {**{k: v for k, v in os.environ.items() if k not in ("FLEXIRON_PEAK", "FLEXIRON_OPERATOR_PROMPT", "FLEXIRON_STAGE_QUEUE",
                                                      "FLEXIRON_FINAL_REVIEW", "FLEXIRON_BUDGET_PLAN")},
               "FLEXIRON_REPO": str(self.repo), "FLEXIRON_ROUTING": str(self.routing),
               "FLEXIRON_NIGHTS": str(self.nights), "FLEXIRON_HOURS": "1", "FLEXIRON_TOKENS": "1000", **extra}
        return subprocess.run(["bash", str(SCRIPT)], capture_output=True, text=True, env=env, timeout=60)

    def test_busy_tree_stops_the_night(self):
        (self.repo / "чужая-работа.txt").write_text("не трогать\n")
        result = self.run_script()
        self.assertEqual(result.returncode, 3)
        self.assertIn("Дерево занято", result.stderr)
        self.assertEqual(self.git("branch", "--show-current").strip(), "main")
        self.assertTrue((self.repo / "чужая-работа.txt").exists())

    def test_clean_tree_gets_its_own_branch_and_summary(self):
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertTrue(self.git("branch", "--show-current").strip().startswith("auto/night-"))
        nights = list(self.nights.glob("night-*"))
        self.assertEqual(len(nights), 1)
        self.assertIn("# сводка", (nights[0] / "СВОДКА.md").read_text())

    def test_missing_routing_is_refused_before_touching_git(self):
        self.routing.unlink()
        result = self.run_script()
        self.assertEqual(result.returncode, 2)
        self.assertEqual(self.git("branch", "--show-current").strip(), "main")

    def test_operator_prompt_defaults_to_the_common_one(self):
        result = self.run_script()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"--operator-prompt {self.repo}/roo_code/workflows/operator-prompt.md ", result.stdout)

    def test_operator_prompt_is_chosen_by_environment(self):
        """Ночь на один план: свой промпт оператора, без правки скрипта."""
        own = self.base / "промпт-этапа.md"
        own.write_text("этап")
        result = self.run_script(FLEXIRON_OPERATOR_PROMPT=str(own))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"--operator-prompt {own} ", result.stdout)
        self.assertNotIn("operator-prompt.md", result.stdout)

    def test_stage_mode_flags_come_from_environment(self):
        """Режим этапа и финальная приёмка — переменными, рядом с привратником, без правки скрипта."""
        queue = self.base / "очередь-этапа.json"
        plan = self.base / "plan.json"
        plan.write_text("{}")
        result = self.run_script(FLEXIRON_STAGE_QUEUE=str(queue), FLEXIRON_FINAL_REVIEW="1",
                                 FLEXIRON_RECUT_HOURS="4", FLEXIRON_BUDGET_PLAN=str(plan))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"--stage-queue {queue} --recut-hours 4 --final-review --gate ", result.stdout)

    def test_without_stage_queue_there_are_no_stage_flags(self):
        result = self.run_script(FLEXIRON_FINAL_REVIEW="1")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertNotIn("--stage-queue", result.stdout)
        self.assertNotIn("--final-review", result.stdout)

    def test_peak_mode_defaults_to_pause(self):
        """Пик DeepSeek вдвое дороже: ночь по умолчанию в пик ждёт."""
        self.assertEqual(self.run_script().returncode, 0)
        self.assertEqual((next(self.nights.glob("night-*")) / "deepseek-peak").read_text().strip(), "pause")

    def test_peak_flag_lets_the_night_work_through_the_peak(self):
        self.assertEqual(self.run_script(FLEXIRON_PEAK="ignore").returncode, 0)
        self.assertEqual((next(self.nights.glob("night-*")) / "deepseek-peak").read_text().strip(), "ignore")

    def test_unknown_peak_mode_is_refused_before_touching_git(self):
        result = self.run_script(FLEXIRON_PEAK="никогда")
        self.assertEqual(result.returncode, 2)
        self.assertIn("pause или ignore", result.stderr)
        self.assertEqual(self.git("branch", "--show-current").strip(), "main")

    # --- продолжение ночи: так её поднимает сторож ---

    def resume(self, *extra):
        out = self.nights / "night-старая"
        out.mkdir(parents=True, exist_ok=True)
        (out / "night.json").write_text(
            '{"workspace": "%s", "branch": "auto/night-старая"}' % self.repo)
        # Без FLEXIRON_REPO и маршрутизации: сторож их не знает, всё берётся из night.json.
        env = {k: v for k, v in os.environ.items() if not k.startswith("FLEXIRON_")}
        result = subprocess.run(["bash", str(SCRIPT), "--resume", str(out), *extra],
                                capture_output=True, text=True, env=env, timeout=60)
        return result, out

    def test_resume_continues_on_the_night_branch_without_a_new_one(self):
        self.git("switch", "-c", "auto/night-старая")
        result, out = self.resume()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"супервизор: --resume --out {out}", result.stdout)
        self.assertEqual(self.git("branch", "--list", "auto/*").split(), ["*", "auto/night-старая"])
        self.assertIn("# сводка", (out / "СВОДКА.md").read_text())

    def test_resume_refuses_a_foreign_branch(self):
        result, _ = self.resume()
        self.assertEqual(result.returncode, 3)
        self.assertIn("не на ветке ночи", result.stderr)

    def test_resume_on_a_busy_tree_only_for_a_review_retry(self):
        self.git("switch", "-c", "auto/night-старая")
        (self.repo / "работа-автора.md").write_text("ждёт приёмки\n")
        result, _ = self.resume()
        self.assertEqual(result.returncode, 3)
        self.assertIn("Дерево занято", result.stderr)
        result, out = self.resume("--retry-review", "run-2")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn(f"--resume --out {out} --retry-review run-2", result.stdout)


if __name__ == "__main__":
    unittest.main()
