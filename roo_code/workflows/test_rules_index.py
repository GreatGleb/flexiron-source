"""Оглавление правил вместо скилов целиком (план «ночь без Опуса», П6).

Замер ночи 2026-12-03-2002: Opus-автор тратил 15–17% записи кэша на чтение vue-rules.md,
verify.md и плана этапа, приёмщик — 7% на verify.md. Проверяется то, что ломается молча:
диапазон раздела съехал на соседний, заголовок из блока кода попал в оглавление, автор снова
получил «прочитай скилы целиком», приёмщик потерял номера строк своих линз.
"""

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("controller_rules", HERE / "codex-night.py")
core = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(core)
_spec = importlib.util.spec_from_file_location("hb_rules", HERE / "test_headless_backends.py")
_hb = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_hb)
_pilot = _hb._pilot

VERIFY = """# Verify
## Условие выхода
текст
## Обзорные линзы (10)
вступление
### Л1. Реактивность и жизненный цикл
про реактивность
```
## не заголовок — внутри блока кода
```
### Л9. Тесты, которые ничего не утверждают
про тесты
## Что считается пройденной линзой
итог
"""
VUE_RULES = """# Vue Rules
## Pitfalls (complete list)
### 1. `@` in translations breaks vue-i18n
про i18n
### 🔥 #64 — E2E: ждать ПРИШЕДШИЕ ДАННЫЕ
про e2e
"""


class SectionsTest(unittest.TestCase):
    def test_ranges_end_before_the_next_heading_and_skip_code_blocks(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "roo_code/skills").mkdir(parents=True)
            (root / "roo_code/skills/verify.md").write_text(VERIFY)
            sections = core.skill_sections(root, "roo_code/skills/verify.md")
        self.assertEqual(sections, [
            (2, 3, "Условие выхода"),
            (4, 5, "Обзорные линзы (10)"),
            (6, 10, "Л1. Реактивность и жизненный цикл"),   # блок кода — внутри Л1
            (11, 12, "Л9. Тесты, которые ничего не утверждают"),
            (13, 14, "Что считается пройденной линзой"),
        ])

    def test_missing_skill_gives_no_index(self):
        with tempfile.TemporaryDirectory() as temp:
            self.assertEqual(core.rules_index(Path(temp)), "")


class PromptTest(unittest.TestCase):
    """Ночь целиком: автор и приёмщик на подставном Claude, правка во фронтенде."""

    def setUp(self):
        _pilot.PilotTest.setUp(self)
        claude = self.bin / "claude"
        claude.write_text(_hb.FAKE_CLAUDE)
        claude.chmod(0o755)
        skills = self.root / "roo_code/skills"
        skills.mkdir(parents=True)
        (skills / "verify.md").write_text(VERIFY)
        (skills / "vue-rules.md").write_text(VUE_RULES)
        self.git("add", "roo_code")
        self.git("commit", "-m", "skills")
        self.queue.write_text(json.dumps({"tasks": [{"id": "plan", "sources": ["plan.md"],
                                                   "outputs": ["frontend_vue/src/a.ts"], "task": "prepare"}]}))
        self.routing = self.base / "routing.json"
        self.routing.write_text(json.dumps({"work": {"backend": "claude", "binary": str(claude)},
                                            "review": {"backend": "claude", "binary": str(claude),
                                                       "model": "other"}}))

    git = _pilot.PilotTest.git
    state = _pilot.PilotTest.state

    def run_night(self):
        command = [sys.executable, str(_hb.RUNNER), "--workspace", str(self.root), "--queue", str(self.queue),
                   "--routing", str(self.routing), "--run", "--run-dir", str(self.logs),
                   "--minutes", "1", "--max-tasks", "1"]
        result = subprocess.run(command, env=self.env, capture_output=True, text=True, timeout=60)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed", self.state())

    def test_author_gets_the_index_instead_of_whole_skills(self):
        self.run_night()
        prompt = (self.logs / "plan-work.prompt.txt").read_text()
        self.assertIn("vue-rules.md и verify.md: их целиком не читай", prompt)
        self.assertIn("=== Оглавление правил (vue-rules.md, verify.md) ===", prompt)
        self.assertIn("roo_code/skills/vue-rules.md:5-6 🔥 #64 — E2E: ждать ПРИШЕДШИЕ ДАННЫЕ", prompt)
        self.assertIn("roo_code/skills/verify.md:11-12 Л9. Тесты, которые ничего не утверждают", prompt)
        self.assertNotIn("не заголовок", prompt)
        self.assertNotIn("Прочитай ROO.md, roo_code/skills/vue-rules.md", prompt)

    def test_reviewer_gets_line_ranges_of_its_lenses(self):
        self.run_night()
        prompt = (self.logs / "plan-review.prompt.txt").read_text()
        self.assertIn("Л1 — Реактивность и жизненный цикл (roo_code/skills/verify.md:6-10)", prompt)
        self.assertIn("Что считается пройденной линзой — roo_code/skills/verify.md:13-14.", prompt)
        self.assertIn("нужные разделы verify.md названы с номерами строк в списке линз", prompt)
        # Оглавление — автору; приёмщику хватает своих линз.
        self.assertNotIn("=== Оглавление правил", prompt)


_spec = importlib.util.spec_from_file_location("night_reads", HERE / "night-reads.py")
reads = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(reads)


class ReadsTest(unittest.TestCase):
    def test_cache_write_after_a_result_is_the_price_of_what_was_read(self):
        def assistant(mid, written, *uses):
            return {"type": "assistant", "message": {"id": mid, "usage": {"cache_creation_input_tokens": written},
                    "content": [{"type": "tool_use", "id": u, "name": n, "input": i} for u, n, i in uses]}}

        def results(*ids):
            return {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": i} for i in ids]}}
        lines = [assistant("m1", 1000, ("a", "Bash", {"command": "sed -n '1,400p' roo_code/skills/vue-rules.md"}),
                           ("b", "Read", {"file_path": "/r/roo_code/skills/verify.md"})),
                 # Один ход модели приходит несколькими строками с одним id — запись считается раз.
                 assistant("m1", 1000),
                 results("a", "b"),
                 assistant("m2", 600, ("c", "Bash", {"command": "cat ROO.md roo_code/skills/verify.md"})),
                 results("c"),
                 assistant("m3", 50)]
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "s.jsonl"
            path.write_text("\n".join(json.dumps(x) for x in lines))
            per, total = reads.attribute(path)
        self.assertEqual(total, 1650)
        self.assertEqual(per["vue-rules.md"], 300)
        self.assertEqual(per["verify.md"], 300)
        self.assertEqual(per["несколько справочников"], 50)


if __name__ == "__main__":
    unittest.main()
