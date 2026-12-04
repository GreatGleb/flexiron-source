"""Integration tests with fake Codex/npm; no network or model usage."""

import json
import importlib.util
import hashlib
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import unittest
from unittest import mock


RUNNER = Path(__file__).with_name("codex-night.py").resolve()
_refs = importlib.util.spec_from_file_location("refs_shift", RUNNER.with_name("refs_shift.py"))
refs_shift = importlib.util.module_from_spec(_refs)
_refs.loader.exec_module(refs_shift)
_spec = importlib.util.spec_from_file_location("night_db", RUNNER.with_name("night_db.py"))
night_db = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(night_db)
LIVE_DB_URL = "postgresql+asyncpg://postgres:root@localhost:5433/flexiron"


def postgres_available():
    try:
        night_db.asyncpg_sql(night_db.url_for_database(LIVE_DB_URL, "postgres"), [], ["SELECT 1"])
    except Exception:
        return False
    return True
FAKE_CODEX = r'''#!/usr/bin/env python3
import json, os, pathlib, subprocess, sys, time
args = sys.argv[1:]
assert args[:3] == ['-a', 'never', 'exec']
assert '--json' in args and '--output-schema' in args
prompt = sys.stdin.read()
assert 'Актуальные решения владельца из реестра' in prompt
mode = os.environ.get('NIGHT_TEST_MODE', '')
task = json.loads(prompt.split('\nЗадание (JSON):\n', 1)[1])
if mode.startswith('{'):
    mode = json.loads(mode).get(task['id'], '')
work = args[args.index('--sandbox') + 1] == 'workspace-write'
schema = pathlib.Path(args[args.index('--output-schema') + 1]).name
assert schema == ('schema.json' if work else 'schema-review.json'), schema
# Раунд доработки виден по имени файла результата: plan-fix1-work.json, plan-fix1-widen-work.json.
import re
found = re.search(r'-(fix\d+(?:-widen)?)-', pathlib.Path(args[args.index('--output-last-message') + 1]).name)
stage = '-' + found.group(1) if found else ''
with pathlib.Path(os.environ['NIGHT_TEST_CALLS']).open('a') as calls:
    calls.write(task['id'] + stage + (':work' if work else ':review') + '\n')
FINDING = {'lens': 'Л5', 'where': 'plan.md:1', 'problem': 'второй экземпляр правила'}
REVIEW_FIX = ('reject-fix', 'reject-fix-outside', 'reject-fix-refute', 'reject-twice', 'reject-then-need')
if work and stage.endswith('-widen') or (work and stage and mode in ('need-file', 'need-fallback')):
    assert 'Контроллер добавил в outputs' in prompt and 'extra.md' in prompt, 'автор не узнал о новых outputs'
elif work and 'ДОРАБОТКА после машинных проверок' in prompt:
    assert 'Выдержка из логов' in prompt and 'КРАСНЫЕ' in prompt, 'автор не получил красную проверку'
    with pathlib.Path(os.environ['NIGHT_TEST_CALLS']).open('a') as calls:
        calls.write('excerpt:' + prompt.split('Выдержка из логов:', 1)[1].strip().replace('\n', ' | ')[:200] + '\n')
elif work and stage:
    assert 'ДОРАБОТКА, раунд 1' in prompt and 'второй экземпляр правила' in prompt, 'автор не получил находки'
if not work:
    assert 'Находки.' in prompt
    if stage and mode in REVIEW_FIX:
        assert 'повторная приёмка' in prompt and 'второй экземпляр правила' in prompt, 'приёмщик не получил прошлые находки'
    if 'повторная приёмка' in prompt:
        assert mode in REVIEW_FIX or mode == 'reject-first-review', 'повторная приёмка без прошлой'
if os.environ.get('NIGHT_TEST_DBLOG'):
    with pathlib.Path(os.environ['NIGHT_TEST_DBLOG']).open('a') as seen:
        seen.write('%s:%s=%s\n' % (task['id'], 'work' if work else 'review',
                                    os.environ.get('DATABASE_URL', '')))
    if os.environ.get('DATABASE_URL'):
        assert os.environ['DATABASE_URL'] in prompt, 'автору не сказан адрес его базы'
if work:
    if mode == 'must-not-repeat-author':
        sys.exit(55)
    asking = (mode in ('need-file', 'need-forbidden', 'need-fallback') and not stage) or (
        mode == 'reject-then-need' and stage == '-fix1')
    if mode not in ('no-edit-blocked', 'no-edit-done') and not (stage and mode == 'reject-fix-refute') and not (
            mode == 'reject-then-need' and stage == '-fix1'):
        for name in task['outputs']:
            path = pathlib.Path(name)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('fixed\n' if stage else 'prepared\n')
    if mode == 'delete-source':
        pathlib.Path('plan.md').unlink()
    if mode == 'mixed-blocked':
        pathlib.Path('plan.md').unlink()
        pathlib.Path('new.bin').write_bytes(b'\x00\xff\x01')
        pathlib.Path('script.sh').chmod(0o755)
        pathlib.Path('link').unlink()
        pathlib.Path('link').symlink_to('new.bin')
    if mode in ('outside', 'outside-blocked') or (stage and mode == 'reject-fix-outside'):
        pathlib.Path('unrelated.md').write_text('outside\n')
    if mode == 'timeout':
        time.sleep(30)
    if mode == 'stage':
        subprocess.check_call(['git', 'add', 'plan.md'])
    if mode == 'branch':
        subprocess.check_call(['git', 'switch', '-c', 'auto/unexpected'])
if not work:
    time.sleep(float(os.environ.get('NIGHT_TEST_REVIEW_SLEEP', '0')))
if not work and mode in ('review-writes', 'review-writes-blocked'):
    pathlib.Path('plan.md').write_text('tampered\n')
if mode == 'cli-error' or (not work and mode == 'review-cli-error'):
    sys.exit(12)
if mode.startswith('service-') and (not work or mode == 'service-writer'):
    output = pathlib.Path(args[args.index('--output-last-message') + 1])
    if mode != 'service-once' or '-retry-2' not in output.name:
        if mode == 'service-mutates':
            pathlib.Path('plan.md').write_text('tampered\n')
        error = {'type': 'error', 'error': {'type': 'invalid_request_error',
            'code': 'unsupported_parameter', 'param': 'access_programs.cyber'}, 'status': 400}
        if mode == 'service-auth':
            error['error']['code'] = 'invalid_api_key'
        output.write_text('partial response')
        print(json.dumps({'type': 'turn.failed', 'error': {'message': json.dumps(error)}}))
        sys.exit(1)
blocked = (work and mode in ('work-blocked', 'no-edit-blocked', 'mixed-blocked', 'outside-blocked')) or (
    not work and mode in ('reject', 'review-writes-blocked'))
findings = []
evidence = ['read plan.md']
summary = 'test result'
if work and asking:
    blocked = True
    if mode == 'need-forbidden':
        evidence.append('нужен файл: roo_code/workflows/codex-night.py')
    elif mode == 'need-fallback':
        summary = 'автор: критерий 7 требует `extra.md`, которого нет среди `outputs`'
    else:
        evidence.append('нужен файл: extra.md')
if not work and mode == 'reject-first-review' and 'повторная приёмка' not in prompt:
    blocked, findings = True, [FINDING]
if not work and mode == 'reject-then-need' and not stage:
    blocked, findings = True, [FINDING]
if work and stage and mode == 'reject-fix-refute':
    blocked = True   # как aider-runner: заход без правок — blocked
if not work and stage and mode == 'reject-fix-refute':
    assert 'автор при доработке' in prompt and prompt.count('Что УТВЕРЖДАЕТ') == 2, 'нет обоих отчётов автора'
if not work and (mode == 'reject-twice' or (mode in ('reject-fix', 'reject-fix-outside', 'reject-fix-refute')
                                             and not stage)):
    blocked, findings = True, [FINDING]
result = {'status': 'blocked' if blocked else 'done',
          'summary': summary, 'evidence': evidence}
if not work:
    result['findings'] = findings
pathlib.Path(args[args.index('--output-last-message') + 1]).write_text(json.dumps(result))
print(json.dumps({'type': 'turn.completed', 'usage': {'input_tokens': 1}}))
'''
FAKE_NPM = r'''#!/usr/bin/env python3
import json, os, pathlib, sys
assert sys.argv[1:] == ['run', 'verify']
assert pathlib.Path.cwd().name == 'frontend_vue'
mode = os.environ.get('NIGHT_TEST_MODE', '')
if mode.startswith('{'):
    mode = json.loads(mode).get('_npm', '')
countfile = pathlib.Path(os.environ['NIGHT_TEST_COUNT'])
count = int(countfile.read_text()) if countfile.exists() else 0
countfile.write_text(str(count + 1))
print('fake verification', count)
import time
time.sleep(float(os.environ.get('NIGHT_TEST_VERIFY_SLEEP', '0')))
sys.exit(1 if mode == 'baseline-red' or (mode == 'verify-red' and count > 0)
         or (mode == 'first-check-red' and count == 1) else 0)
'''


class PilotTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="codex-night-test-")
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.root = self.base / "repo"
        self.root.mkdir()
        (self.root / "frontend_vue").mkdir()
        (self.root / "plan.md").write_text("before\n")
        self.git("init", "-b", "auto/pilot")
        self.git("config", "user.name", "Pilot test")
        self.git("config", "user.email", "pilot@example.invalid")
        self.git("config", "commit.gpgsign", "false")
        self.git("config", "core.hooksPath", str(self.base / "empty-hooks"))
        self.git("add", "plan.md")
        self.git("commit", "-m", "baseline")
        self.baseline = self.git("rev-parse", "HEAD")
        self.bin = self.base / "bin"
        self.bin.mkdir()
        for name, body in (("codex", FAKE_CODEX), ("npm", FAKE_NPM)):
            path = self.bin / name
            path.write_text(body)
            path.chmod(0o755)
        self.queue = self.base / "queue.json"
        self.queue.write_text(json.dumps({"tasks": [{"id": "plan", "sources": ["plan.md"],
                                                   "outputs": ["plan.md"], "task": "prepare"}]}))
        self.logs = self.base / "results"
        self.env = {**os.environ, "PATH": str(self.bin) + os.pathsep + os.environ["PATH"],
                    "NIGHT_TEST_COUNT": str(self.base / "npm-count"),
                    "NIGHT_TEST_CALLS": str(self.base / "calls")}

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.root), *args], text=True,
                                       stderr=subprocess.DEVNULL).strip()

    def invoke(self, mode="", run=True, minutes="1", previous=None, max_tasks=1, extra=()):
        command = [sys.executable, str(RUNNER), "--workspace", str(self.root), "--queue", str(self.queue), *extra]
        if run:
            command += ["--run", "--run-dir", str(self.logs), "--minutes", minutes, "--max-tasks", str(max_tasks)]
        if previous:
            command += ["--retry-review", str(previous)]
        return subprocess.run(command, env={**self.env, "NIGHT_TEST_MODE": json.dumps(mode) if isinstance(mode, dict) else mode},
                              capture_output=True, text=True, timeout=15)

    def state(self):
        return json.loads((self.logs / "state.json").read_text())


    # --- БАГ-05: общий изменяемый ресурс изолируется вместе с файлами ---

    def own_namespace(self):
        """Своё пространство имён баз — и в этом процессе, и у запускаемого ядра.

        С боевым `nightdb_` набор и живая ночь делят одно пространство: `prepare`
        ядра-под-тестом сметает в нём ВСЁ как мусор прошлых прогонов, а уборка теста
        добивает шаблон. Ночь узнаёт об этом минут через десять, когда не сможет
        клонировать шаблон под следующую задачу, и умирает. Так погибли две ночи:
        2026-09-27-2225 в 00:03 и 2026-09-28-0719 в 07:56 — вторая уже после того, как
        свой префикс получил `test_night_db.py`, но не этот файл. Префикс той же
        длины: `SLUG_LIMIT` считается от него при импорте, и имена баз обязаны
        совпасть с тем, что построит ядро в подпроцессе.
        """
        patcher = mock.patch.multiple(night_db, PREFIX="nightts_", TEMPLATE="nightts_template")
        patcher.start()
        self.addCleanup(patcher.stop)
        self.env["NIGHT_DB_PREFIX"] = "nightts_"

    def production_databases(self):
        """Перепись БОЕВОГО пространства имён — имя здесь дословное и не патчится."""
        rows = night_db.asyncpg_sql(night_db.url_for_database(LIVE_DB_URL, "postgres"), [],
                                    ["SELECT datname FROM pg_database WHERE datname LIKE $1",
                                     "nightdb_%"])
        return sorted(row[0] for row in rows)

    def with_backend(self, checks):
        """Дерево с бэкендом и очередь, чья проверка записывает свой DATABASE_URL."""
        self.own_namespace()
        (self.root / "backend").mkdir()
        (self.root / "backend/.env").write_text(f"DATABASE_URL={LIVE_DB_URL}\n")
        self.git("add", "backend/.env")
        self.git("commit", "-m", "backend env")
        self.dblog = self.base / "dburls"
        self.env["NIGHT_TEST_DBLOG"] = str(self.dblog)
        self.env["NIGHT_TEST_DBLOG_CHECK"] = str(self.dblog)
        self.queue.write_text(json.dumps({"tasks": [
            {"id": "plan", "sources": ["plan.md"], "outputs": ["plan.md"], "task": "prepare",
             "checks": checks}]}))

    def seen_urls(self):
        return dict(line.split("=", 1) for line in self.dblog.read_text().splitlines())

    @unittest.skipUnless(postgres_available(),
                         f"нет Postgres на {LIVE_DB_URL}: изоляцию баз проверять не на чем")
    def test_task_gets_its_own_database_and_loses_it_when_the_task_ends(self):
        probe = ["python3", "-c", "import os, pathlib;"
                 "pathlib.Path(os.environ['NIGHT_TEST_DBLOG_CHECK']).open('a')"
                 ".write('plan:check=%s\\n' % os.environ.get('DATABASE_URL', ''))"]
        self.with_backend([{"cwd": "backend", "argv": probe}])
        pool = night_db.TaskDatabases(LIVE_DB_URL)
        self.addCleanup(lambda: [pool._admin(*pool._drop(name)) for name in pool.existing()])
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        # С драйвером: это `DATABASE_URL`, и по нему автор поднимает асинхронный движок.
        expected = night_db.url_for_database(LIVE_DB_URL, night_db.database_name("plan"),
                                             keep_driver=True)
        self.assertIn("+asyncpg", expected)
        seen = self.seen_urls()
        # Автор, проверка и приёмка работают в ОДНОЙ базе — своей, а не общей.
        self.assertEqual(seen["plan:work"], expected)
        self.assertEqual(seen["plan:check"], expected)
        self.assertEqual(seen["plan:review"], expected)
        self.assertNotIn("/flexiron", seen["plan:work"])
        # Задача кончилась — базы не стало; остаётся только шаблон.
        self.assertEqual(pool.existing(), [night_db.TEMPLATE])

    @unittest.skipUnless(postgres_available(),
                         f"нет Postgres на {LIVE_DB_URL}: изоляцию баз проверять не на чем")
    def test_run_under_test_leaves_the_production_namespace_untouched(self):
        """Набор гоняют когда угодно — в том числе при идущей ночи.

        Проверяется не «другой префикс», а сам след: перепись боевого пространства
        имён до и после прогона обязана совпасть. Ровно это не совпало 2026-09-28 в
        07:47, когда набор снёс `nightdb_template` работавшей ночи.
        """
        self.with_backend([])
        # Шаблон переживает прогон по замыслу — за собой его убирает тот, кто звал.
        pool = night_db.TaskDatabases(LIVE_DB_URL)
        self.addCleanup(lambda: [pool._admin(*pool._drop(name)) for name in pool.existing()])
        before = self.production_databases()
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.production_databases(), before)
        # И при этом прогон базы действительно заводил — в своём пространстве.
        self.assertTrue(self.seen_urls()["plan:work"].endswith(night_db.database_name("plan")))

    @unittest.skipUnless(postgres_available(),
                         f"нет Postgres на {LIVE_DB_URL}: изоляцию баз проверять не на чем")
    def test_blocked_task_takes_its_database_with_it(self):
        """Ровно случай БАГ-05: забракованная задача не оставляет за собой схему."""
        self.with_backend([])
        pool = night_db.TaskDatabases(LIVE_DB_URL)
        self.addCleanup(lambda: [pool._admin(*pool._drop(name)) for name in pool.existing()])
        result = self.invoke("work-blocked")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(self.state()["blocked"]), 1)
        self.assertEqual(pool.existing(), [night_db.TEMPLATE])

    @unittest.skipUnless(postgres_available(),
                         f"нет Postgres на {LIVE_DB_URL}: изоляцию баз проверять не на чем")
    def test_finished_task_loses_its_database_before_the_next_task_starts(self):
        """База отдаётся на КОНЦЕ задачи, а не на конце прогона.

        Уборка в `dispose()` делает конечное состояние одинаковым в обоих случаях, и
        проверка по нему слепа — инверсия 2026-09-25 это и показала: снятый
        `release` не покраснел ничего. Видно это только изнутри прогона, поэтому
        вторая задача перечисляет базы и записывает, что застала.
        """
        self.with_backend([])
        probe = self.base / "list-databases.py"
        probe.write_text(
            "import importlib.util, json, os, pathlib\n"
            f"spec = importlib.util.spec_from_file_location('night_db', {str(RUNNER.with_name('night_db.py'))!r})\n"
            "night_db = importlib.util.module_from_spec(spec)\n"
            "spec.loader.exec_module(night_db)\n"
            f"pool = night_db.TaskDatabases({LIVE_DB_URL!r})\n"
            "with pathlib.Path(os.environ['NIGHT_TEST_DBLOG_CHECK']).open('a') as out:\n"
            "    out.write('second:alive=%s\\n' % ','.join(pool.existing()))\n")
        self.queue.write_text(json.dumps({"tasks": [
            {"id": "first", "sources": ["plan.md"], "outputs": ["plan.md"], "task": "prepare"},
            {"id": "second", "sources": ["plan.md"], "outputs": ["other.md"], "task": "prepare",
             "checks": [{"cwd": "backend", "argv": ["python3", str(probe)]}]}]}))
        pool = night_db.TaskDatabases(LIVE_DB_URL)
        self.addCleanup(lambda: [pool._admin(*pool._drop(name)) for name in pool.existing()])
        result = self.invoke(max_tasks=2)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(len(self.state()["completed"]), 2)
        alive = self.seen_urls()["second:alive"].split(",")
        self.assertIn(night_db.database_name("second"), alive)
        self.assertNotIn(night_db.database_name("first"), alive,
                         "база законченной задачи дожила до следующей")

    @unittest.skipUnless(postgres_available(),
                         f"нет Postgres на {LIVE_DB_URL}: изоляцию баз проверять не на чем")
    def test_shared_db_flag_is_the_only_way_back_to_the_common_database(self):
        """Умолчание — изоляция. Общая база достижима только явным флагом."""
        self.with_backend([])
        pool = night_db.TaskDatabases(LIVE_DB_URL)
        self.addCleanup(lambda: [pool._admin(*pool._drop(name)) for name in pool.existing()])
        command = [sys.executable, str(RUNNER), "--workspace", str(self.root), "--queue", str(self.queue),
                   "--shared-db", "--run", "--run-dir", str(self.logs), "--minutes", "1", "--max-tasks", "1"]
        result = subprocess.run(command, env={**self.env, "NIGHT_TEST_MODE": ""},
                                capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.seen_urls()["plan:work"], "")
        self.assertEqual(pool.existing(), [])

    def test_preflight_does_not_call_model_or_write_results(self):
        result = self.invoke(run=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(self.logs.exists())
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)

    def test_dirty_checkout_is_preserved(self):
        (self.root / "plan.md").write_text("owner answer\n")
        result = self.invoke()
        self.assertEqual(result.returncode, 2, result.stderr)
        self.assertFalse(self.logs.exists())
        self.assertEqual((self.root / "plan.md").read_text(), "owner answer\n")

    def test_success_checks_and_commits_with_independent_review(self):
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed")
        self.assertEqual(len(self.state()["completed"]), 1)
        self.assertNotEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertFalse(self.git("status", "--porcelain"))
        self.assertTrue((self.logs / "plan-review.json").exists())
        self.assertEqual((self.base / "npm-count").read_text(), "2")
        journal = (self.logs / "journal.jsonl").read_text().splitlines()
        self.assertEqual([json.loads(x)["event"] for x in journal],
                         ["start", "task-start", "task-done", "finish"])

    # --- Доработка по находкам приёмщика ---

    def calls(self):
        return (self.base / "calls").read_text().splitlines()

    def test_rejected_work_is_fixed_by_author_and_accepted_by_a_new_reviewer(self):
        result = self.invoke("reject-fix")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls(), ["plan:work", "plan:review", "plan-fix1:work", "plan-fix1:review"])
        self.assertEqual(self.state()["status"], "completed")
        self.assertEqual(self.state()["completed"][0]["fix_rounds"], 1)
        self.assertEqual(self.git("show", "HEAD:plan.md"), "fixed")
        self.assertFalse(self.git("status", "--porcelain"))
        # базовая проверка + проверки обоих раундов, у каждого раунда свои логи
        self.assertEqual((self.base / "npm-count").read_text(), "3")
        self.assertTrue((self.logs / "plan-fix1-check-verify.stdout.log").exists())
        rows = [json.loads(x) for x in (self.logs / "review-findings.jsonl").read_text().splitlines()]
        self.assertEqual([(r["round"], r["status"], len(r["findings"])) for r in rows],
                         [(0, "blocked", 1), (1, "done", 0)])

    def test_findings_not_closed_after_last_round_block_with_the_findings(self):
        result = self.invoke("reject-twice")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls(), ["plan:work", "plan:review", "plan-fix1:work", "plan-fix1:review"])
        blocked = self.state()["blocked"][0]
        self.assertEqual(blocked["phase"], "review-fix1")
        self.assertIn("[Л5] plan.md:1 — второй экземпляр правила", blocked["evidence"])
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertIn("второй экземпляр правила", (self.logs / "report.md").read_text())

    def test_author_refuting_without_edits_goes_to_the_new_reviewer(self):
        result = self.invoke("reject-fix-refute")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls(), ["plan:work", "plan:review", "plan-fix1:work", "plan-fix1:review"])
        self.assertEqual(self.state()["completed"][0]["fix_rounds"], 1)
        self.assertEqual(self.git("show", "HEAD:plan.md"), "prepared")

    def test_fix_rounds_zero_keeps_the_old_behaviour(self):
        result = self.invoke("reject-fix", extra=("--fix-rounds", "0"))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls(), ["plan:work", "plan:review"])
        self.assertEqual(self.state()["blocked"][0]["phase"], "review")

    def test_rejection_without_findings_is_not_sent_back_to_the_author(self):
        result = self.invoke("reject")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls(), ["plan:work", "plan:review"])
        self.assertEqual(self.state()["blocked"][0]["phase"], "review")

    def test_fix_leaving_the_task_bounds_blocks_and_preserves_the_work(self):
        result = self.invoke("reject-fix-outside")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls(), ["plan:work", "plan:review", "plan-fix1:work"])
        blocked = self.state()["blocked"][0]
        self.assertEqual(blocked["phase"], "fix")
        self.assertIn("вне задачи", blocked["reason"])
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertFalse(self.git("status", "--porcelain"))
        manifest = json.loads((Path(blocked["archive"]) / "manifest.json").read_text())
        self.assertEqual(sorted(manifest), ["plan.md", "unrelated.md"])

    # --- Красная проверка — автору на доработку, а не брак сразу ---

    def test_red_check_goes_back_to_the_author_with_the_failure_excerpt(self):
        result = self.invoke({"_npm": "first-check-red"})
        self.assertEqual(result.returncode, 0, result.stderr)
        calls = self.calls()
        self.assertEqual([c for c in calls if not c.startswith("excerpt:")],
                         ["plan:work", "plan-fix1:work", "plan-fix1:review"])
        # Автор увидел вывод упавшей проверки, а не одно «код 1».
        self.assertIn("fake verification 1", next(c for c in calls if c.startswith("excerpt:")))
        self.assertEqual(self.state()["status"], "completed")
        self.assertEqual(self.git("show", "HEAD:plan.md"), "fixed")

    def test_red_check_does_not_eat_the_round_for_review_findings(self):
        result = self.invoke({"plan": "reject-first-review", "_npm": "first-check-red"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([c for c in self.calls() if not c.startswith("excerpt:")],
                         ["plan:work", "plan-fix1:work", "plan-fix1:review",
                          "plan-fix2:work", "plan-fix2:review"])
        self.assertEqual(self.state()["completed"][0]["fix_rounds"], 2)

    def test_check_fix_rounds_are_bounded(self):
        result = self.invoke({"_npm": "verify-red"})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([c for c in self.calls() if not c.startswith("excerpt:")],
                         ["plan:work", "plan-fix1:work"])
        self.assertEqual(self.state()["blocked"][0]["phase"], "checks-fix1")

    # --- Автор попросил файл вне outputs — границы расширяются, задача доделывается ---

    def test_author_asking_for_a_file_gets_it_and_finishes(self):
        result = self.invoke("need-file")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls(), ["plan:work", "plan-fix1:work", "plan-fix1:review"])
        self.assertEqual(self.state()["status"], "completed")
        self.assertEqual(self.state()["widened"], [{"task": "plan", "files": ["extra.md"]}])
        self.assertEqual(sorted(self.git("show", "--name-only", "--format=", "HEAD").split()),
                         ["extra.md", "plan.md"])

    def test_bounds_complaint_without_the_marker_is_understood(self):
        result = self.invoke("need-fallback")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["widened"], [{"task": "plan", "files": ["extra.md"]}])
        self.assertEqual(self.state()["status"], "completed")

    def test_forbidden_file_is_not_given(self):
        result = self.invoke("need-forbidden")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls(), ["plan:work"])
        self.assertEqual(self.state()["blocked"][0]["phase"], "work")
        self.assertNotIn("widened", self.state())

    def test_no_widening_without_fix_rounds(self):
        result = self.invoke("need-file", extra=("--fix-rounds", "0"))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls(), ["plan:work"])
        self.assertEqual(self.state()["blocked"][0]["phase"], "work")

    def test_author_of_a_fix_round_can_ask_for_a_file_too(self):
        result = self.invoke("reject-then-need")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.calls(), ["plan:work", "plan:review", "plan-fix1:work",
                                        "plan-fix1-widen:work", "plan-fix1:review"])
        self.assertEqual(self.state()["status"], "completed")
        self.assertIn("extra.md", self.git("show", "--name-only", "--format=", "HEAD"))

    def test_requested_files_filter(self):
        spec = importlib.util.spec_from_file_location("core_under_test", RUNNER)
        core = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(core)
        (self.root / "frontend_vue/src/services/mocks").mkdir(parents=True)
        (self.root / "frontend_vue/src/services/mocks/warehouse.ts").write_text("x")
        task = {"outputs": ["plan.md"], "checks": []}
        ask = lambda *lines: core.requested_files(self.root, task, {"summary": "", "evidence": list(lines)})
        # путь от src и от frontend_vue находится; новая спека в существующем каталоге — годна
        self.assertEqual(ask("нужен файл: services/mocks/warehouse.ts"),
                         ["frontend_vue/src/services/mocks/warehouse.ts"])
        self.assertEqual(ask("нужен файл: `frontend_vue/src/services/mocks/new.spec.ts`"),
                         ["frontend_vue/src/services/mocks/new.spec.ts"])
        # нельзя: скрипты прогона, ответы владельца, выход из корня, бэкенд без проверок,
        # новый не-спек файл, уже свой, занятый соседом
        for line in ("нужен файл: roo_code/workflows/codex-night.py", "нужен файл: ../etc/passwd",
                     "нужен файл: roo_code/plans/api/audit/00-решения-владельца.md",
                     "нужен файл: backend/app/x.py", "нужен файл: frontend_vue/src/new.ts",
                     "нужен файл: plan.md"):
            self.assertEqual(ask(line), [], line)
        self.assertEqual(core.requested_files(self.root, task, {"summary": "", "evidence": [
            "нужен файл: services/mocks/warehouse.ts"]}, frozenset({"frontend_vue/src/services/mocks/warehouse.ts"})), [])
        # без слов о границах бэктики в отчёте — не просьба
        self.assertEqual(core.requested_files(self.root, task, {"summary": "поправил `plan.md` и `extra.md`",
                                                                "evidence": []}), [])
        # штатный отказ aider без правок — тоже не просьба, хоть в нём и есть «outputs»
        self.assertEqual(core.requested_files(self.root, task, {
            "summary": "aider не изменил ни одного файла из outputs; автор: нужно решение по `extra.md`",
            "evidence": []}), [])
        # три формулировки настоящих браковок ночи 2026-12-03-0021 (05p, 12b, 05e)
        for said in ("расхождение лежит в `services/mocks/warehouse.ts`, который не открыт для правки",
                     "требует файла спеки `frontend_vue/src/services/mocks/warehouse.ts`, которого нет среди `outputs`",
                     "правка файла, который лежит вне моих outputs — `frontend_vue/src/services/mocks/warehouse.ts`"):
            self.assertEqual(core.requested_files(self.root, task, {"summary": said, "evidence": []}),
                             ["frontend_vue/src/services/mocks/warehouse.ts"], said)

    def test_review_lenses_follow_the_touched_files_and_the_skill_headings(self):
        spec = importlib.util.spec_from_file_location("controller_lenses", RUNNER)
        core = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(core)
        skills = self.root / "roo_code/skills"
        skills.mkdir(parents=True)
        (skills / "verify.md").write_text("### Л3. Контракт и HTTP\n### Л5. Один источник правила\n"
                                          "### Л1. Реактивность\n### Б2. Модель ↔ миграция\n")
        (skills / "api-contract.md").write_text("### К3. Коды ошибок\n")
        self.assertEqual(core.review_lenses(self.root, {"roo_code/plans/x.md"}), [])
        self.assertEqual([lens for lens, *_ in core.review_lenses(self.root, {"backend/app/x.py"})],
                         ["Б2", "Л3", "Л5"])
        front = core.review_lenses(self.root, {"frontend_vue/src/a.vue", "roo_code/roo-context/api/orders.md"})
        self.assertEqual([lens for lens, *_ in front], ["Л1", "Л3", "Л5", "К3"])
        self.assertEqual(front[-1], ("К3", "Коды ошибок", "roo_code/skills/api-contract.md"))

    def test_previous_log_directory_never_overwritten(self):
        self.logs.mkdir()
        (self.logs / "journal.jsonl").write_text("old journal")
        result = self.invoke()
        self.assertEqual(result.returncode, 2)
        self.assertEqual((self.logs / "journal.jsonl").read_text(), "old journal")

    def test_baseline_failure_stops_before_model(self):
        self.assertEqual(self.invoke("baseline-red").returncode, 1)
        self.assertEqual(self.state()["status"], "stopped")
        self.assertFalse((self.logs / "plan-work.prompt.txt").exists())
        self.assertEqual((self.root / "plan.md").read_text(), "before\n")

    def test_rejected_or_failed_work_is_not_committed_and_is_preserved(self):
        # Each subcase receives a fresh fixture and log directory.
        for mode in ("cli-error", "review-writes", "review-writes-blocked", "timeout", "stage", "branch"):
            with self.subTest(mode=mode):
                case = PilotTest()
                case.setUp()
                try:
                    result = case.invoke(mode, minutes="0.02" if mode == "timeout" else "1")
                    self.assertEqual(result.returncode, 1, result.stderr)
                    self.assertEqual(case.state()["status"], "stopped")
                    self.assertEqual(case.state()["completed"], [])
                    self.assertEqual(case.git("rev-parse", "HEAD"), case.baseline)
                    self.assertNotEqual((case.root / "plan.md").read_text(), "before\n")
                    self.assertTrue((case.logs / "report.md").exists())
                finally:
                    case.doCleanups()

    def test_author_leaving_the_task_bounds_blocks_it_instead_of_stopping_the_run(self):
        """Выход за границы — брак ОДНОЙ задачи, а не отказ среды.

        До 2026-09-26 это останавливало прогон, и режимы `outside`/`outside-blocked`
        стояли в списке смертельных рядом с `branch` и `stage`. Политика изменена по
        замеру: ночь night-2026-09-26-0821 умерла на ПЕРВОЙ задаче, потому что автор
        сам запустил `refs_shift --fix` и перенумеровал два документа сверх `outputs` —
        ровно те, которые контроллер перенумеровал бы следом сам.

        Строгость при этом ничего не охраняла: `block` архивирует работу наружу
        (патч, tar, манифест) и прячет изменения в stash, то есть дерево возвращается
        к базе в ОБОИХ случаях. Разница была только в том, доживёт ли ночь.

        Смертельным остаётся изменение Git — режимы `stage` и `branch`: сдвинутый
        коммит, индекс или ветка означают, что прогон больше не знает, на чём стоит.
        """
        for mode in ("outside", "outside-blocked"):
            with self.subTest(mode=mode):
                case = PilotTest()
                case.setUp()
                try:
                    result = case.invoke(mode, minutes="1")
                    self.assertEqual(result.returncode, 0, result.stderr)
                    self.assertEqual(case.state()["completed"], [])
                    self.assertEqual([x["task"] for x in case.state()["blocked"]], ["plan"])
                    self.assertIn("вне задачи", case.state()["blocked"][0]["reason"])
                    # Дерево вернулось к базе: ни чужого файла, ни правок задачи.
                    self.assertFalse((case.root / "unrelated.md").exists())
                    self.assertEqual((case.root / "plan.md").read_text(), "before\n")
                    self.assertEqual(case.git("rev-parse", "HEAD"), case.baseline)
                    self.assertFalse(case.git("status", "--porcelain"))
                    # Работа не пропала: архив блокировки лежит вне checkout.
                    self.assertTrue(Path(case.state()["blocked"][0]["archive"]).is_dir())
                finally:
                    case.doCleanups()

    def test_main_branch_refused(self):
        self.git("branch", "-m", "main")
        self.assertEqual(self.invoke().returncode, 2)
        self.assertFalse(self.logs.exists())

    def test_commit_hook_changes_are_not_reported_as_accepted(self):
        hooks = self.base / "hooks"
        hooks.mkdir()
        hook = hooks / "pre-commit"
        hook.write_text('#!/bin/sh\nprintf "hook change\\n" > plan.md\ngit add plan.md\n')
        hook.chmod(0o755)
        self.git("config", "core.hooksPath", str(hooks))
        result = self.invoke()
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(self.state()["completed"], [])
        self.assertIn("hook", self.state()["reason"])

    def test_retry_rechecks_saved_work_without_repeating_author(self):
        self.assertEqual(self.invoke("review-cli-error").returncode, 1)
        previous = self.logs
        old_journal = (previous / "journal.jsonl").read_bytes()
        (self.root / "plan.md").write_text("corrected after review\n")
        self.logs = self.base / "retry"
        result = self.invoke("must-not-repeat-author", previous=previous)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed")
        self.assertEqual((previous / "journal.jsonl").read_bytes(), old_journal)
        self.assertEqual((self.root / "plan.md").read_text(), "corrected after review\n")
        self.assertTrue((self.logs / "plan-check-verify.stdout.log").is_file())
        self.assertFalse((self.logs / "plan-work.prompt.txt").exists())

    def test_retry_accepts_references_renumbered_by_the_controller(self):
        """Ночь 2026-09-27-0224: после остановки на приёмке в checkout лежал и документ,
        перенумерованный контроллером, — повтор отказывал «вне области задачи»."""
        (self.root / "ref.md").write_text("ссылка plan.md:1\n")
        self.git("add", "ref.md")
        self.git("commit", "-m", "документ со ссылкой")
        self.assertEqual(self.invoke("review-cli-error").returncode, 1)
        previous = self.logs
        (self.root / "ref.md").write_text("ссылка plan.md:2\n")   # как после refs_shift
        (previous / "plan-refs.json").write_text(json.dumps(
            {"перенумеровано": [{"документ": "ref.md", "строка": 1, "было": "plan.md:1", "стало": "plan.md:2"}],
             "требуют_глаз": []}, ensure_ascii=False))
        self.logs = self.base / "retry"
        result = self.invoke("must-not-repeat-author", previous=previous)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed", self.state())
        self.assertIn("ref.md", self.git("show", "--name-only", "--format=", "HEAD").split())

    def test_retry_rejects_unrelated_changes(self):
        self.assertEqual(self.invoke("review-cli-error").returncode, 1)
        previous = self.logs
        (self.root / "unrelated.txt").write_text("another session\n")
        self.logs = self.base / "retry"
        self.assertEqual(self.invoke(previous=previous).returncode, 2)
        self.assertFalse(self.logs.exists())

    def test_service_retry_does_not_repeat_author_and_preserves_attempts(self):
        result = self.invoke('service-once')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()['status'], 'completed')
        self.assertEqual((self.base / 'calls').read_text().splitlines(),
                         ['plan:work', 'plan:review', 'plan:review'])
        self.assertEqual((self.logs / 'plan-review-failed-1.json').read_text(), 'partial response')
        self.assertTrue((self.logs / 'plan-review-retry-2.stdout.log').exists())
        self.assertEqual(json.loads((self.logs / 'plan-review.json').read_text())['status'], 'done')

    def test_persistent_review_service_failure_archived_and_queue_continues(self):
        self.tasks(('plan', {}), ('independent', {}), ('dependent', {'depends_on': ['plan']}))
        result = self.invoke({'plan': 'service-persistent'}, max_tasks=3)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([x['task'] for x in self.state()['completed']], ['independent'])
        self.assertEqual([x['task'] for x in self.state()['blocked']], ['plan'])
        self.assertEqual([x['task'] for x in self.state()['waiting']], ['dependent'])
        self.assertEqual(len((self.logs / 'service-retries.jsonl').read_text().splitlines()), 2)
        self.assertEqual(json.loads((self.logs / 'plan-review.json').read_text())['status'], 'blocked')
        self.assertEqual((self.logs / 'plan-review-failed-1.json').read_text(), 'partial response')
        self.assertFalse(self.git('status', '--porcelain'))

    def test_service_retry_refuses_writer_mutation_auth_denial_and_expired_budget(self):
        for mode in ('service-writer', 'service-mutates', 'service-auth', 'service-deadline'):
            with self.subTest(mode=mode):
                case = PilotTest()
                case.setUp()
                try:
                    result = case.invoke(mode, minutes='0.02' if mode == 'service-deadline' else '1')
                    self.assertEqual(result.returncode, 1, result.stderr)
                    self.assertEqual(case.state()['status'], 'stopped')
                    self.assertEqual(case.git('rev-parse', 'HEAD'), case.baseline)
                    self.assertLessEqual((case.base / 'calls').read_text().count(':review'), 1)
                finally:
                    case.doCleanups()

    def test_service_classifier_only_accepts_last_real_cli_error(self):
        spec = importlib.util.spec_from_file_location('night_test_module', RUNNER)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        log = self.base / 'events.jsonl'
        transient = {'type': 'error', 'error': {'code': 'server_error'}}
        denial = {'type': 'turn.failed', 'error': {'code': 'insufficient_quota'}}
        for events, expected in (([transient], 'server_error'), ([transient, denial], None),
                                 ([{'type': 'item.completed', 'item': transient}], None)):
            log.write_text('\n'.join(json.dumps(x) for x in events))
            self.assertEqual(module.service_error_kind(log), expected)

    def test_legacy_watcher_recovers_once_without_repeating_author(self):
        self.assertEqual(self.invoke('review-cli-error').returncode, 1)
        (self.logs / 'plan-review.stdout.log').write_text(json.dumps(
            {'type': 'error', 'error': {'code': 'server_error'}}))
        guard = self.base / 'guard'
        guard.mkdir()
        shutil.copyfile(RUNNER, guard / 'controller.py')
        shutil.copyfile(RUNNER.with_name('headless_backends.py'), guard / 'headless_backends.py')
        shutil.copyfile(RUNNER.with_name('night_db.py'), guard / 'night_db.py')
        shutil.copyfile(RUNNER.with_name('refs_shift.py'), guard / 'refs_shift.py')
        shutil.copyfile(RUNNER.with_name('doc_claims.py'), guard / 'doc_claims.py')
        shutil.copyfile(RUNNER.with_name('codex-night-watch.py'), guard / 'watch.py')
        shutil.copyfile(self.queue, guard / 'queue.json')
        pointer = self.base / 'active.json'
        metadata = {'unit': 'old.service', 'run_dir': str(self.logs), 'workspace': str(self.root),
                    'deadline': (datetime.now(timezone.utc) + timedelta(minutes=1)).isoformat(),
                    'queue_sha256': hashlib.sha256(self.queue.read_bytes()).hexdigest(), 'max_tasks': 1}
        pointer.write_text(json.dumps(metadata))
        for name, content in (
            ('systemctl', "#!/bin/sh\nprintf 'ActiveState=failed\\nResult=exit-code\\n'\n"),
            ('systemd-inhibit', '#!/usr/bin/env python3\nimport subprocess, sys\n'
             'raise SystemExit(subprocess.call(sys.argv[5:]))\n')):
            script = self.bin / name
            script.write_text(content)
            script.chmod(0o755)
        command = [sys.executable, str(guard / 'watch.py'), '--pointer', str(pointer),
                   '--unit', 'old.service', '--watch-unit', 'watch.service', '--codex', 'codex']
        result = subprocess.run(command, env={**self.env, 'NIGHT_TEST_MODE': 'must-not-repeat-author'},
                                capture_output=True, text=True, timeout=15)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads((guard / 'run/state.json').read_text())['status'], 'completed')
        active = json.loads(pointer.read_text())
        self.assertEqual(active['unit'], 'watch.service')
        self.assertEqual(active['deadline'], metadata['deadline'])
        self.assertLess(active['minutes'], 1)
        self.assertEqual((self.base / 'calls').read_text().count('plan:work'), 1)
        # The already handled pointer cannot cause another recovery.
        result = subprocess.run(command, env=self.env, capture_output=True, text=True, timeout=5)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual((self.base / 'calls').read_text().count('plan:review'), 2)

    def test_legacy_watcher_does_not_restart_pause_checks_or_success(self):
        spec = importlib.util.spec_from_file_location('watch_test_module', RUNNER.with_name('codex-night-watch.py'))
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        state = {'status': 'stopped', 'current': 'plan',
                 'reason': 'Команда завершилась с кодом 1: plan-review; см. логи'}
        self.assertTrue(module.eligible(state, 'exit-code', self.logs, lambda _: 'server_error'))
        for result in ('success', 'signal', 'timeout', None):
            self.assertFalse(module.eligible(state, result, self.logs, lambda _: 'server_error'))
        for changed in ({'status': 'completed'}, {'reason': 'signal 15'},
                        {'reason': 'Команда завершилась с кодом 1: plan-check-verify; см. логи'}):
            self.assertFalse(module.eligible({**state, **changed}, 'exit-code', self.logs, lambda _: 'server_error'))
        self.assertFalse(module.eligible(state, 'exit-code', self.logs, lambda _: None))

    def test_retry_rejects_changed_head(self):
        self.assertEqual(self.invoke("review-cli-error").returncode, 1)
        previous = self.logs
        self.git("commit", "--allow-empty", "-m", "unrelated commit")
        self.logs = self.base / "retry"
        self.assertEqual(self.invoke(previous=previous).returncode, 2)
        self.assertFalse(self.logs.exists())

    def repair_commit(self, name="roo_code/workflows/night-watchdog.py", text="починка\n"):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        self.git("add", name)
        self.git("commit", "-m", f"fix(ночь): {name}")

    def test_retry_survives_a_repair_commit_in_the_run_code(self):
        """Ночь 2026-12-04-1529: ремонтник сторожа починил код прогона и закоммитил,
        пока работа задачи лежала в checkout, — повтор отказал, и задача погибла."""
        self.assertEqual(self.invoke("review-cli-error").returncode, 1)
        previous = self.logs
        (self.root / "plan.md").write_text("corrected after review\n")
        self.repair_commit()
        self.logs = self.base / "retry"
        result = self.invoke("must-not-repeat-author", previous=previous)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed")
        self.assertEqual((self.root / "plan.md").read_text(), "corrected after review\n")
        # Работа задачи легла поверх ремонта, а не вместо него.
        self.assertEqual(self.git("show", "--name-only", "--format=", "HEAD"), "plan.md")

    def test_retry_rejects_a_commit_outside_the_run_code(self):
        """Чужой коммит в исходники — неизвестный хозяин checkout, а не ремонт."""
        self.assertEqual(self.invoke("review-cli-error").returncode, 1)
        previous = self.logs
        (self.root / "plan.md").write_text("corrected after review\n")
        self.repair_commit(name="src/other.txt", text="чужая правка\n")
        self.logs = self.base / "retry"
        self.assertEqual(self.invoke(previous=previous).returncode, 2)
        self.assertFalse(self.logs.exists())

    def test_repair_commits_only_admits_nothing_but_repair(self):
        """Что именно прощается сдвинутому HEAD — по случаю на каждое условие правила."""
        spec = importlib.util.spec_from_file_location("night_test_module", RUNNER)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        stop = self.git("rev-parse", "HEAD")
        self.repair_commit()
        self.assertTrue(module.repair_commits_only(self.root, stop, {"plan.md"}))
        # Тот же ремонт, но он трогает файл сохранённой работы — работа больше не та.
        self.assertFalse(module.repair_commits_only(
            self.root, stop, {"roo_code/workflows/night-watchdog.py"}))
        # Ремонт плюс чужая правка в исходниках — хозяин checkout неизвестен.
        self.repair_commit(name="src/other.txt", text="чужая правка\n")
        self.assertFalse(module.repair_commits_only(self.root, stop, set()))
        # Пустой коммит ничего не чинит: это просто сдвинутый HEAD.
        after = self.git("rev-parse", "HEAD")
        self.git("commit", "--allow-empty", "-m", "пустой")
        self.assertFalse(module.repair_commits_only(self.root, after, set()))
        # Ветку переписали — точка остановки больше не предок HEAD.
        self.git("checkout", "-q", "-B", "auto/pilot", stop)
        self.repair_commit(text="другая починка\n")
        self.assertFalse(module.repair_commits_only(self.root, after, set()))

    def tasks(self, *specs):
        tasks = [{"id": name, "sources": [], "outputs": [name + ".md"], "task": "prepare",
                  **extra} for name, extra in specs]
        self.queue.write_text(json.dumps({"tasks": tasks}))

    def test_blocked_task_is_archived_and_independent_task_committed(self):
        for mode, phase in (("work-blocked", "work"), ("reject", "review"),
                            ("verify-red", "checks"), ("no-edit-blocked", "work"), ("no-edit-done", "work")):
            with self.subTest(mode=mode):
                case = PilotTest()
                case.setUp()
                try:
                    case.tasks(("plan", {}), ("independent", {}))
                    modes = {"plan": mode} if mode != "verify-red" else {"_npm": "first-check-red"}
                    # Красная проверка теперь идёт автору на доработку; брак сразу — при
                    # --fix-rounds 0, его и проверяем здесь (доработка — отдельные тесты).
                    extra = ("--fix-rounds", "0") if mode == "verify-red" else ()
                    result = case.invoke(modes, max_tasks=2, extra=extra)
                    self.assertEqual(result.returncode, 0, result.stderr)
                    state = case.state()
                    self.assertEqual(state["status"], "completed-with-blockers")
                    self.assertEqual([x["task"] for x in state["completed"]], ["independent"])
                    self.assertEqual(state["blocked"][0]["phase"], phase)
                    self.assertEqual(state["pending"], [])
                    self.assertFalse(case.git("status", "--porcelain"))
                    self.assertEqual(case.git("diff", "--name-only", case.baseline, "HEAD"), "independent.md")
                    item = state["blocked"][0]
                    expected_reason = ("без изменений" if mode == "no-edit-done" else
                                       "кодом 1" if phase == "checks" else "test result")
                    self.assertIn(expected_reason,
                                  (case.logs / "report.md").read_text())
                    if mode in ("no-edit-blocked", "no-edit-done"):
                        self.assertIsNone(item["stash"])
                    else:
                        case.git("stash", "apply", item["stash"])
                        self.assertEqual((case.root / "plan.md").read_text(), "prepared\n")
                finally:
                    case.doCleanups()

    def test_dependencies_wait_transitively_and_do_not_consume_attempts(self):
        self.tasks(("plan", {}), ("dependent", {"depends_on": ["plan"]}),
                   ("reader", {"sources": ["dependent.md"]}),
                   ("same-output", {"outputs": ["plan.md"]}), ("independent", {}))
        result = self.invoke({"plan": "work-blocked"}, max_tasks=2)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([x["task"] for x in self.state()["waiting"]],
                         ["dependent", "reader", "same-output"])
        self.assertEqual((self.base / "calls").read_text().splitlines(),
                         ["plan:work", "independent:work", "independent:review"])
        self.assertEqual(self.state()["status"], "completed-with-blockers")

    def test_two_consecutive_blockers_do_not_stop_third_task(self):
        self.tasks(("plan", {}), ("second", {}), ("third", {}))
        result = self.invoke({"plan": "work-blocked", "second": "reject"}, max_tasks=3)
        self.assertEqual(result.returncode, 0, result.stderr)
        state = self.state()
        self.assertEqual([x["task"] for x in state["blocked"]], ["plan", "second"])
        self.assertEqual([x["task"] for x in state["completed"]], ["third"])
        self.assertNotEqual(state["blocked"][0]["stash"], state["blocked"][1]["stash"])
        self.assertEqual(self.git("diff", "--name-only", self.baseline, "HEAD"), "third.md")

    def test_more_broken_links_block_the_task_at_checks(self):
        # Поддельный резолвер: битая ссылка — строка «prepared», которую пишет автор.
        spec = self.root / "frontend_vue/src/services/contractRefs.spec.ts"
        spec.parent.mkdir(parents=True)
        spec.write_text("// резолвер\n")
        (self.root / ".gitignore").write_text("node_modules/\n")
        self.git("add", "-A")
        self.git("commit", "-m", "резолвер")
        vitest = self.root / "frontend_vue/node_modules/.bin/vitest"
        vitest.parent.mkdir(parents=True)
        vitest.write_text("#!/usr/bin/env python3\nimport os, pathlib\n"
                          "doc = pathlib.Path('..', os.environ['CONTRACT_REFS']).read_text()\n"
                          "print(f'[ссылки] документов 1 · ссылок 3 · битых {doc.count(\"prepared\")}')\n")
        vitest.chmod(0o755)
        result = self.invoke(extra=("--fix-rounds", "0"))
        self.assertEqual(result.returncode, 0, result.stderr)
        blocked = self.state()["blocked"]
        self.assertEqual([(b["task"], b["phase"]) for b in blocked], [("plan", "checks")])
        self.assertIn("plan.md: битых ссылок стало больше — было 0, стало 1", blocked[0]["reason"])
        # С доработкой автор чинит ссылку («fixed» — не битая), и задача проходит.
        shutil.rmtree(self.logs)
        (self.base / "calls").unlink()
        self.git("stash", "drop")
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["completed"][0]["task"], "plan")
        self.assertEqual([c for c in self.calls() if not c.startswith("excerpt:")],
                         ["plan:work", "plan-fix1:work", "plan-fix1:review"])

    def test_link_report_is_parsed_from_the_last_count(self):
        self.assertIsNone(refs_shift.broken_links("vitest упал до отчёта"))
        self.assertEqual(refs_shift.broken_links("[ссылки] документов 1 · ссылок 9 · битых 2\n"
                                                 "[ссылки] документов 1 · ссылок 9 · битых 7"), 7)

    def test_archive_preserves_deletion_binary_mode_and_symlink(self):
        self.tasks(("plan", {"outputs": ["plan.md", "new.bin", "script.sh", "link"]}),
                   ("independent", {}))
        result = self.invoke({"plan": "mixed-blocked"}, max_tasks=2)
        self.assertEqual(result.returncode, 0, result.stderr)
        item = self.state()["blocked"][0]
        archive = Path(item["archive"])
        self.assertEqual(json.loads((archive / "manifest.json").read_text())["plan.md"], "deleted")
        with tarfile.open(archive / "files.tar") as tar:
            self.assertEqual(tar.extractfile("new.bin").read(), b"\x00\xff\x01")
            self.assertEqual(tar.getmember("script.sh").mode, 0o755)
            self.assertTrue(tar.getmember("link").issym())
            self.assertEqual(tar.getmember("link").linkname, "new.bin")
        self.git("stash", "apply", item["stash"])
        self.assertFalse((self.root / "plan.md").exists())
        self.assertEqual((self.root / "new.bin").read_bytes(), b"\x00\xff\x01")
        self.assertTrue((self.root / "link").is_symlink())

    def test_task_limit_retains_pending_after_blocker(self):
        self.tasks(("plan", {}), ("dependent", {"depends_on": ["plan"]}), ("next", {}))
        result = self.invoke({"plan": "work-blocked"}, max_tasks=1)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "task-limit")
        self.assertEqual(self.state()["pending"], ["next"])
        self.assertEqual([x["task"] for x in self.state()["waiting"]], ["dependent"])

    def test_invalid_dependencies_rejected_before_model(self):
        for deps in (["missing"], ["plan"], "other"):
            with self.subTest(deps=deps):
                self.tasks(("plan", {"depends_on": deps}))
                self.assertEqual(self.invoke().returncode, 2)
                self.assertFalse(self.logs.exists())
        self.tasks(("plan", {"depends_on": ["second"]}), ("second", {"depends_on": ["plan"]}))
        self.assertEqual(self.invoke().returncode, 2)
        self.assertFalse(self.logs.exists())

    def test_forward_dependency_is_run_before_consumer(self):
        self.tasks(("consumer", {"depends_on": ["producer"], "sources": ["producer.md"]}),
                   ("producer", {}))
        result = self.invoke(max_tasks=2)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual([x["task"] for x in self.state()["completed"]], ["producer", "consumer"])

    def test_retry_after_earlier_blocker_keeps_archive_and_skips_author(self):
        self.tasks(("plan", {}), ("second", {}), ("third", {}))
        self.assertEqual(self.invoke({"plan": "work-blocked", "second": "review-cli-error"},
                                     max_tasks=3).returncode, 1)
        previous = self.logs
        old_journal = (previous / "journal.jsonl").read_bytes()
        archive = self.state()["blocked"][0]["archive"]
        self.logs = self.base / "retry"
        result = self.invoke({"second": "must-not-repeat-author"}, previous=previous, max_tasks=3)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed-with-blockers")
        self.assertEqual([x["task"] for x in self.state()["completed"]], ["second", "third"])
        self.assertEqual(self.state()["blocked"][0]["archive"], archive)
        self.assertEqual((previous / "journal.jsonl").read_bytes(), old_journal)

    def test_failed_isolation_stops_before_next_task_and_keeps_archive(self):
        self.tasks(("plan", {}), ("independent", {}))
        git_wrapper = self.bin / "git"
        real_git = shutil.which("git")
        git_wrapper.write_text("#!/usr/bin/env python3\nimport os, sys\n"
                               "if sys.argv[1:3] == ['stash', 'push']: sys.exit(72)\n"
                               f"os.execv({real_git!r}, [{real_git!r}, *sys.argv[1:]])\n")
        git_wrapper.chmod(0o755)
        result = self.invoke({"plan": "work-blocked"}, max_tasks=2)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(self.state()["status"], "stopped")
        self.assertEqual((self.base / "calls").read_text(), "plan:work\n")
        self.assertEqual((self.root / "plan.md").read_text(), "prepared\n")
        archive = Path(self.state()["blocked"][0]["archive"])
        with tarfile.open(archive / "files.tar") as tar:
            self.assertEqual(tar.extractfile("plan.md").read(), b"prepared\n")

    def test_all_blocked_finishes_truthfully_without_commits(self):
        self.tasks(("plan", {}), ("second", {}))
        result = self.invoke({"plan": "work-blocked", "second": "reject"}, max_tasks=2)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["status"], "completed-with-blockers")
        self.assertEqual(self.state()["completed"], [])
        self.assertEqual(self.state()["pending"], [])
        self.assertEqual(self.git("rev-parse", "HEAD"), self.baseline)
        self.assertFalse(self.git("status", "--porcelain"))

    def test_removed_source_blocks_consumer_without_calling_model(self):
        self.tasks(("plan", {}), ("reader", {"sources": ["plan.md"]}), ("independent", {}))
        result = self.invoke({"plan": "delete-source"}, max_tasks=3)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.state()["blocked"][0]["task"], "reader")
        self.assertEqual(self.state()["blocked"][0]["phase"], "sources")
        self.assertNotIn("reader", (self.base / "calls").read_text())
        self.assertEqual([x["task"] for x in self.state()["completed"]], ["plan", "independent"])

    def test_additional_checks_run_before_review(self):
        queue = json.loads(self.queue.read_text())
        marker = self.base / "extra-check"
        queue["tasks"][0]["checks"] = [{"cwd": ".", "argv": [sys.executable, "-c",
            "from pathlib import Path; assert Path('plan.md').read_text() == 'prepared\\n'; "
            f"assert not Path({str(self.logs / 'plan-review.json')!r}).exists(); "
            f"Path({str(marker)!r}).write_text('checked')"]}]
        self.queue.write_text(json.dumps(queue))
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(marker.read_text(), "checked")
        self.assertTrue((self.logs / "plan-check-extra-0.stdout.log").exists())

    def test_failed_additional_check_blocks_only_its_task(self):
        self.tasks(("plan", {"checks": [{"cwd": ".", "argv": [sys.executable, "-c", "raise SystemExit(7)"]}]}),
                   ("independent", {}))
        result = self.invoke(max_tasks=2)
        self.assertEqual(result.returncode, 0, result.stderr)
        # Красная после доработки — брак на её проверках; приёмщик так и не позван.
        self.assertEqual(self.state()["blocked"][0]["phase"], "checks-fix1")
        self.assertEqual([x["task"] for x in self.state()["completed"]], ["independent"])
        self.assertFalse((self.logs / "plan-review.json").exists())
        self.assertFalse((self.logs / "plan-fix1-review.json").exists())
        self.assertEqual([c for c in self.calls() if not c.startswith("excerpt:")],
                         ["plan:work", "plan-fix1:work", "independent:work", "independent:review"])

    def test_failed_extra_baseline_stops_before_author(self):
        queue = json.loads(self.queue.read_text())
        queue["baseline_checks"] = [{"cwd": ".", "argv": [sys.executable, "-c", "raise SystemExit(4)"]}]
        self.queue.write_text(json.dumps(queue))
        self.assertEqual(self.invoke().returncode, 1)
        self.assertFalse((self.base / "calls").exists())

    def test_backend_without_checks_and_invalid_check_rejected(self):
        self.tasks(("plan", {"outputs": ["backend/app/example.py"]}))
        self.assertEqual(self.invoke().returncode, 2)
        for check in ({"cwd": "..", "argv": [sys.executable]},
                      {"cwd": ".", "argv": "python3"},
                      {"cwd": ".", "argv": ["missing-command-for-test"]}):
            with self.subTest(check=check):
                self.tasks(("plan", {"checks": [check]}))
                self.assertEqual(self.invoke().returncode, 2)
                self.assertFalse(self.logs.exists())

    def test_check_mutation_stops_instead_of_archiving(self):
        self.tasks(("plan", {"checks": [{"cwd": ".", "argv": [sys.executable, "-c",
            "from pathlib import Path; Path('plan.md').write_text('tampered'); raise SystemExit(1)"]}]}),
                   ("independent", {}))
        self.assertEqual(self.invoke(max_tasks=2).returncode, 1)
        self.assertEqual(self.state()["blocked"], [])
        self.assertIn("изменила", self.state()["reason"])
        self.assertEqual((self.base / "calls").read_text(), "plan:work\n")


if __name__ == "__main__":
    unittest.main(verbosity=2)
