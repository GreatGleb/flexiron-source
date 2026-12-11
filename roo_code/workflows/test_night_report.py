"""Сводка ночи: она читает журналы и не имеет права ничего трогать."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

REPORT = Path(__file__).with_name("night-report.py").resolve()


class ReportTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="report-test-")
        self.addCleanup(self.temp.cleanup)
        self.out = Path(self.temp.name) / "ночь"
        (self.out / "run-1").mkdir(parents=True)

    def write_state(self, **state):
        (self.out / "run-1" / "state.json").write_text(json.dumps(
            {"status": "completed", "completed": [], "blocked": [], "waiting": [], "tokens": 0, **state}))

    def run_report(self):
        return subprocess.run([sys.executable, str(REPORT), "--out", str(self.out)],
                              capture_output=True, text=True, timeout=30)

    def test_accepted_blocked_and_spend_are_all_named(self):
        self.write_state(completed=[{"task": "альфа", "commit": "0123456789abcdef"}],
                         blocked=[{"task": "бета", "phase": "review", "reason": "ссылка ничего не доказывает",
                                   "archive": "/tmp/архив-беты"}],
                         tokens=1234567)
        result = self.run_report()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("принято 1, забраковано 1, токенов 1,234,567", result.stdout)
        self.assertIn("альфа", result.stdout)
        self.assertIn("ссылка ничего не доказывает", result.stdout)
        # Черновик забракованного должен быть назван: иначе работа считается потерянной.
        self.assertIn("/tmp/архив-беты", result.stdout)

    def test_batches_of_parallel_authors_are_shown(self):
        self.write_state()
        (self.out / "run-1" / "journal.jsonl").write_text(
            json.dumps({"event": "batch", "batch": ["a", "b"]}) + "\n"
            + json.dumps({"event": "task-done"}) + "\n")
        self.assertIn("пачки авторов: a, b", self.run_report().stdout)

    def test_money_is_by_the_provider_tariff_not_the_aider_estimate(self):
        """Счёт aider — по дневному тарифу DeepSeek, а ночь вдвое дешевле: складывать его нельзя."""
        self.write_state()
        run = self.out / "run-1"
        (run / "а-work.aider.stats.json").write_text(json.dumps(
            {"cost": 0.6, "cost_real": 0.3, "calls": [["2026-09-28T17:00:00+00:00", 1000, 800, 10]]}))
        # Статистика до замера цены: сказать, а не посчитать нулём.
        (run / "б-work.aider.stats.json").write_text(json.dumps({"cost": 0.2}))
        out = self.run_report().stdout
        self.assertIn("DeepSeek $0.30, из кэша 80%, задач без замера цены 1", out)
        self.assertNotIn("$0.80", out)
        self.assertEqual(out.count("DeepSeek $0.30"), 2, out)   # порция и итог

    def test_peak_pause_is_shown_so_a_slow_night_is_explained(self):
        self.write_state()
        (self.out / "run-1" / "а-work.aider.stats.json").write_text(json.dumps(
            {"cost_real": 0.1, "paused_seconds": 5400, "calls": [["2026-09-28T17:00:00+00:00", 10, 0, 1]]}))
        self.assertIn("пауза на пик 90 мин", self.run_report().stdout)

    def write_final(self, plan, attempt, status, findings=(), summary="итог"):
        (self.out / f"final-{plan}-{attempt}-review.json").write_text(json.dumps(
            {"status": status, "summary": summary, "evidence": ["дифф"], "findings": list(findings)},
            ensure_ascii=False))

    def test_final_review_findings_are_counted_apart_from_the_link_review(self):
        """Ради чего раздел и сделан: сколько финал нашёл СВЕРХ приёмки звеньев.

        Звенья уже приняты отдельными сессиями приёмщика — значит каждая находка финала это
        пропуск приёмки звеньев. По этому числу владелец решает, окупается ли финал."""
        self.write_state()
        self.write_final("план-1", 1, "done", summary="задача плана принята")
        self.write_final("план-2", 1, "blocked", summary="не всё", findings=[
            {"lens": "контракт", "where": "api.ts:258", "problem": "нет Idempotency-Key"},
            {"lens": "контракт", "where": "mocks.ts:12", "problem": "мок разошёлся"},
            {"lens": "мок-долг", "where": "warehouse.ts:1541", "problem": "нет computeBatchStatus"}])
        out = self.run_report().stdout
        self.assertIn("Вердиктов 2: принято 1, не принято 1. Находок сверх приёмки звеньев: 3.", out)
        self.assertIn("По линзам: контракт 2, мок-долг 1.", out)
        self.assertIn("нет Idempotency-Key", out)

    def test_accounts_mode_shows_what_each_account_gave(self):
        self.write_state()
        (self.out / "budget-gate.json").write_text(json.dumps({
            "estimate": {"a200": 1.5, "a100": 3}, "history": [
                {"batch": 1, "mode": "a200"}, {"batch": 2, "mode": "a100"}, {"batch": 3, "mode": "a200"}],
            "seen": {"a200": {"first": 10, "last": 14.6, "night": 30.2, "rate": 1.1},
                     "a100": {"first": 40, "last": 43, "night": 12}}}))
        out = self.run_report().stdout
        self.assertIn("**a200**: порций 2, неделя 10% → 15%, доля ночи за неделю 30.2%, скорость ночи 1.1%/ч", out)
        self.assertIn("**a100**: порций 1, неделя 40% → 43%, доля ночи за неделю 12.0%", out)

    def test_a_night_without_accounts_gets_no_accounts_section(self):
        self.write_state()
        (self.out / "budget-gate.json").write_text(json.dumps({"estimate": {}, "history": []}))
        self.assertNotIn("Аккаунты Claude", self.run_report().stdout)

    def test_a_night_without_final_review_gets_no_empty_section(self):
        """При FLEXIRON_FINAL_REVIEW=0 вердиктов нет — пустого раздела быть не должно."""
        self.write_state()
        self.assertNotIn("Финальная приёмка", self.run_report().stdout)

    def test_a_verdict_the_call_never_gave_is_not_counted_as_a_finding(self):
        """Двойной сбой вызова файла не оставляет. Считать сбой пользой приёмки нельзя."""
        self.write_state()
        (self.out / "final-план-3-1-review.json").write_text("не json")
        out = self.run_report().stdout
        self.assertNotIn("Финальная приёмка", out)

    def test_missing_run_is_said_plainly(self):
        (self.out / "run-1" / "state.json").unlink(missing_ok=True)
        result = self.run_report()
        self.assertIn("не оставил состояния", result.stdout)

    def test_empty_directory_is_not_reported_as_success(self):
        empty = Path(self.temp.name) / "пусто"
        empty.mkdir()
        result = subprocess.run([sys.executable, str(REPORT), "--out", str(empty)],
                                capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 1)
        self.assertIn("нет ни одного прогона", result.stdout)


if __name__ == "__main__":
    unittest.main()
