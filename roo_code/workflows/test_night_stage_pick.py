"""Цепочка этапов суточного прогона: выбор этапа (night-stage-pick.py) и переход в те же сутки
(night-auto.sh) — на временном git-репозитории и подменном night-run.sh, без модели."""

from datetime import datetime
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
PICK = HERE / "night-stage-pick.py"
AUTO = HERE / "night-auto.sh"

# Подменная ночь: «исполняет» этап коммитами `night: <id>` всех задач очереди, если его имя есть в
# FAKE_DONE, и пишет supervisor.json с причиной остановки из FAKE_STOP_<имя очереди без .json>.
FAKE_RUN = r'''#!/usr/bin/env bash
set -euo pipefail
name="$(basename "$FLEXIRON_STAGE_QUEUE" .json)"
echo "$name" >> "$FAKE_LOG"
out="$FLEXIRON_NIGHTS/night-$name-$(date +%s%N)"
mkdir -p "$out"
stop_var="FAKE_STOP_${name//-/_}"
stop="${!stop_var:-срок ночи вышел}"
if [[ " $FAKE_DONE " == *" $name "* ]]; then
    for id in $(python3 -c "import json,sys; print(' '.join(t['id'] for t in json.load(open(sys.argv[1]))['tasks']))" "$FLEXIRON_STAGE_QUEUE"); do
        git -C "$FLEXIRON_REPO" commit -q --allow-empty -m "night: $id"
    done
    stop="этап исполнен: все задачи очереди этапа закоммичены"
fi
python3 -c "import json,sys; json.dump({'stopped': sys.argv[2]}, open(sys.argv[1], 'w'), ensure_ascii=False)" "$out/supervisor.json" "$stop"
'''


class StagePickBase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.repo = root / "repo"
        flows = self.repo / "roo_code" / "workflows"
        flows.mkdir(parents=True)
        for name in ("night-stage-pick.py", "night-supervisor.py", "night-auto.sh"):
            (flows / name).symlink_to(HERE / name)
        (flows / "night-run.sh").write_text(FAKE_RUN)
        self.git("init", "-q")
        self.git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "start")
        self.state = root / "state"
        self.state.mkdir()
        self.log = root / "runs.log"
        self.log.write_text("")
        self.prompt = root / "prompt.md"
        self.prompt.write_text("x")

    def tearDown(self):
        self.tmp.cleanup()

    def git(self, *args):
        subprocess.run(["git", "-C", str(self.repo), *args], check=True, capture_output=True,
                       env={**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t",
                            "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@t"})

    def queue(self, name, ids, ledger=None):
        path = self.state / f"{name}.json"
        path.write_text(json.dumps({"tasks": [{"id": i} for i in ids]}))
        if ledger is not None:
            path.with_name(path.name + ".plans.json").write_text(json.dumps(ledger))
        return path

    def stage(self, name):
        return f"{self.state / (name + '.json')}|{self.prompt}"

    def pick(self, *names):
        return subprocess.run(["python3", str(PICK), "--repo", str(self.repo), *map(self.stage, names)],
                              capture_output=True, text=True, timeout=30)


class StagePickTest(StagePickBase):
    def test_first_unfinished_stage_wins(self):
        self.queue("s1", ["a", "b"])
        self.git("commit", "-q", "--allow-empty", "-m", "night: a")
        result = self.pick("s1", "s2")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.split("\t")[0], str(self.state / "s1.json"))
        self.git("commit", "-q", "--allow-empty", "-m", "night: b")
        # Очереди s2 нет — этап не начат, его берут (оператор нарежет).
        self.assertEqual(self.pick("s1", "s2").stdout.split("\t")[0], str(self.state / "s2.json"))

    def test_open_final_review_keeps_the_stage(self):
        """Все звенья закоммичены, а задача плана ждёт финала — этап не исполнен (так же
        решает супервизор): финал и его доработка идут в этой же очереди."""
        self.queue("s1", ["a"], {"7": {"status": "open", "links": {}}})
        self.git("commit", "-q", "--allow-empty", "-m", "night: a")
        self.assertEqual(self.pick("s1", "s2").stdout.split("\t")[0], str(self.state / "s1.json"))
        self.queue("s1", ["a"], {"7": {"status": "owner", "links": {}}, "8": {"status": "accepted", "links": {}}})
        self.assertEqual(self.pick("s1", "s2").stdout.split("\t")[0], str(self.state / "s2.json"))

    def test_stuck_stage_is_skipped_and_nothing_left_exits_3(self):
        q = self.queue("s1", ["a"])
        q.with_name(q.name + ".stuck").write_text("готовых задач нет: ждёт владельца")
        self.assertEqual(self.pick("s1", "s2").stdout.split("\t")[0], str(self.state / "s2.json"))
        self.queue("s2", [])
        result = self.pick("s1", "s2")
        self.assertEqual(result.returncode, 3)
        self.assertIn("s1.json: застрял: готовых задач нет", result.stderr)
        self.assertIn("s2.json: исполнен", result.stderr)


class NightAutoChainTest(StagePickBase):
    def run_auto(self, names, **env):
        plan = self.state / "plan.json"
        plan.write_text(json.dumps({"accounts": []}))
        full = {**os.environ, "FLEXIRON_REPO": str(self.repo), "FLEXIRON_NIGHTS": str(self.state),
                "FLEXIRON_BUDGET_PLAN": str(plan), "FLEXIRON_ROUTING": "r.json", "FAKE_LOG": str(self.log),
                "FLEXIRON_STAGES": " ".join(map(self.stage, names)), "FAKE_DONE": "",
                "FLEXIRON_NOW": str(datetime(2026, 12, 13, 4, 10).timestamp()),
                "PATH": f"{self.state}:{os.environ['PATH']}",
                "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@t", "GIT_COMMITTER_NAME": "t",
                "GIT_COMMITTER_EMAIL": "t@t", **env}
        systemctl = self.state / "systemctl"
        systemctl.write_text("#!/bin/sh\n")
        systemctl.chmod(0o755)
        return subprocess.run(["bash", str(self.repo / "roo_code/workflows/night-auto.sh")], env=full,
                              capture_output=True, text=True, timeout=60)

    def runs(self):
        return self.log.read_text().split()

    def test_finished_stage_hands_the_day_to_the_next(self):
        self.queue("s1", ["a"])
        self.queue("s2", ["b"])
        result = self.run_auto(["s1", "s2"], FAKE_DONE="s1")
        self.assertEqual(result.returncode, 0, result.stderr)
        # s1 исполнен — в те же сутки s2; s2 не сдвинулся — до завтра, а не по кругу.
        self.assertEqual(self.runs(), ["s1", "s2"])
        self.assertIn("не сдвинулся", result.stdout)

    def test_stage_stuck_on_the_owner_is_marked_and_skipped(self):
        self.queue("s1", ["a"])
        self.queue("s2", ["b"])
        result = self.run_auto(["s1", "s2"], FAKE_STOP_s1="готовых задач нет: остальное ждёт владельца — задачи плана 15")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.runs(), ["s1", "s2"])
        self.assertIn("ждёт владельца", (self.state / "s1.json.stuck").read_text())
        # Следующие сутки застрявший этап не трогают.
        self.log.write_text("")
        self.run_auto(["s1", "s2"])
        self.assertEqual(self.runs(), ["s2"])

    def test_night_that_ran_out_of_time_does_not_mark_the_stage(self):
        self.queue("s1", ["a"])
        result = self.run_auto(["s1", "s2"])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.runs(), ["s1"])
        self.assertFalse((self.state / "s1.json.stuck").exists())

    def test_all_stages_done_is_a_quiet_exit(self):
        self.queue("s1", [])
        result = self.run_auto(["s1"])
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.runs(), [])
        self.assertIn("Нечего гнать", result.stderr)


if __name__ == "__main__":
    unittest.main()
