"""Тень на прошлых приёмках (план `ночь-без-опуса-план.md`, П1): вердикт DeepSeek по тому же
промпту и тому же дереву, по которым когда-то судил Opus.

    python3 shadow-replay.py --out <каталог> --case '<run-N>|<id задачи>|<раунд>|<ловля|чистая>' …

Раунд — суффикс файлов (`` для первой приёмки, `-fix1`, …). Дерево восстанавливается только
точно, в отдельном worktree с отсоединённой HEAD:
- принятая задача — родитель коммита `night: <id>` плюс его патч, неиндексированным, как было
  у приёмщика (раунд обязан быть последним — коммит снимает дерево последней приёмки);
- забракованная — stash из архива `<id>-blocked/` применяется `git stash apply` к своему
  родителю (stash только читается: ни pop, ни drop). Stash хранит дерево ПОСЛЕДНЕГО раунда;
  ранние раунды не сохраняются нигде.
Точность проверяется, а не предполагается: `git diff HEAD` собранного дерева сверяется с диффом,
который лежит в промпте приёмки. Не совпало или восстановить нечем — приёмка пропускается с
причиной.

Потолки: `--case-cost` на приёмку, `--total-cost` на прогон, `--max-tools` вызовов
инструментов. Упёрлась в потолок — «не уложилась». Ранний стоп: ловли идут первыми, и после
`--stop-after-missed` пропущенных ловель прогон кончается — дальше гонять незачем.
npm, vitest и typecheck не запускаются: тень только читает.
"""

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import deepseek_tariff as tariff  # noqa: E402
from headless_backends import DeepSeekReviewBackend  # noqa: E402

DIFF_START = "\n=== Дифф работы (git diff HEAD) ===\n"
DIFF_END = "\n\n=== Хвосты машинных проверок ==="
TRUNCATED = "\n… дифф обрезан на "


def git(cwd, *args, check=True):
    done = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True)
    if check and done.returncode:
        raise RuntimeError(f"git {' '.join(args)}: {done.stderr.strip()[:300]}")
    return done.stdout


def prompt_diff(prompt):
    """Дифф из промпта приёмки и признак обрезки."""
    start = prompt.index(DIFF_START) + len(DIFF_START)
    body = prompt[start:prompt.index(DIFF_END, start)]
    if TRUNCATED in body:
        return body[:body.index(TRUNCATED)], True
    return body, False


def last_round(run_dir, task_id, stage):
    """Последний ли это раунд приёмки задачи: позже него приёмок не было."""
    rounds = sorted(int(p.name[len(task_id) + 4:].split("-")[0])
                    for p in run_dir.glob(f"{task_id}-fix*-review.json")
                    if p.name[len(task_id) + 4:].split("-")[0].isdigit())
    current = int(stage[4:]) if stage else 0
    return current == (rounds[-1] if rounds else 0)


def build_tree(repo, run_dir, task_id, stage, worktree, opus):
    """Собрать дерево приёмки в worktree; вернуть (описание источника, None) или (None, причина)."""
    if not last_round(run_dir, task_id, stage):
        return None, "ранний раунд: его дерево не сохранено (stash и коммит хранят последний)"
    blocked = run_dir / f"{task_id}-blocked" / "stash.txt"
    if opus["status"] == "blocked":
        if not blocked.is_file():
            return None, "забракована, но архива со stash нет"
        stash = blocked.read_text().strip()
        base = git(repo, "rev-parse", f"{stash}^1").strip()
        git(repo, "worktree", "add", "--detach", str(worktree), base)
        git(worktree, "stash", "apply", stash)
        return f"stash {stash[:10]} на {base[:10]}", None
    found = git(repo, "log", "--all", "--format=%H", "--grep", f"^night: {task_id}$").split()
    if len(found) != 1:
        return None, f"коммитов «night: {task_id}» {len(found)}, нужен ровно один"
    commit = found[0]
    git(repo, "worktree", "add", "--detach", str(worktree), f"{commit}^")
    patch = git(repo, "diff", "--binary", f"{commit}^", commit)
    applied = subprocess.run(["git", "apply", "--binary", "-"], cwd=worktree, input=patch,
                             capture_output=True, text=True)
    if applied.returncode:
        return None, f"патч коммита не лёг: {applied.stderr.strip()[:200]}"
    return f"коммит {commit[:10]}: родитель + патч", None


def same_tree(worktree, prompt):
    """Совпадает ли `git diff HEAD` собранного дерева с диффом, который видел приёмщик."""
    expected, truncated = prompt_diff(prompt)
    actual = git(worktree, "diff", "HEAD")
    return actual.startswith(expected) if truncated else actual == expected


def drop(repo, worktree):
    if worktree.exists():
        git(repo, "worktree", "remove", "--force", str(worktree), check=False)
    git(repo, "worktree", "prune", check=False)


def quote(findings, limit=400):
    return [f"[{f['lens']}] {f['where']} — {f['problem'][:limit]}" for f in findings]


def run_case(repo, out, case, backend_options, case_cost, max_tools, env_file):
    run_dir, task_id, stage, kind = case
    name = f"{task_id}{stage}"
    record = {"run": str(run_dir), "task": task_id, "stage": stage, "kind": kind}
    opus = json.loads((run_dir / f"{name}-review.json").read_text())
    record["opus"] = {"status": opus["status"], "summary": opus["summary"],
                      "findings": quote(opus.get("findings", []))}
    prompt = (run_dir / f"{name}-review.prompt.txt").read_text()
    worktree = out / "trees" / name
    try:
        source, reason = build_tree(repo, run_dir, task_id, stage, worktree, opus)
        if reason:
            return {**record, "skipped": reason}
        if not same_tree(worktree, prompt):
            return {**record, "skipped": f"дерево не совпало с диффом приёмки ({source})"}
        record["tree"] = source
        before = git(worktree, "diff", "HEAD")
        prefix = out / f"{name}-review-shadow"
        backend = DeepSeekReviewBackend({**backend_options, "env_file": env_file,
                                         "max_cost": case_cost, "max_tools": max_tools})
        argv = backend.build("review", worktree, run_dir, prefix.with_suffix(".json"))
        started = time.monotonic()
        with prefix.with_suffix(".stdout.log").open("w") as stdout, \
                prefix.with_suffix(".stderr.log").open("w") as stderr:
            code = subprocess.run(argv, input=prompt, text=True, stdout=stdout, stderr=stderr).returncode
        record["seconds"] = round(time.monotonic() - started)
        record["cost_usd"] = backend.cost(prefix)
        record["tool_calls"] = sum(len(json.loads(line).get("tools", []))
                                   for line in prefix.with_suffix(".stdout.log").read_text().splitlines()
                                   if line.startswith("{"))
        if code == 3:
            return {**record, "shadow": "не уложилась"}
        if code:
            tail = prefix.with_suffix(".stderr.log").read_text()[-300:]
            return {**record, "shadow": "сбой", "error": tail}
        verdict = json.loads(prefix.with_suffix(".json").read_text())
        record["shadow"] = verdict["status"]
        record["shadow_summary"] = verdict.get("summary", "")
        record["shadow_findings"] = quote(verdict.get("findings", []))
        if git(worktree, "diff", "HEAD") != before:
            record["warning"] = "дерево изменилось за время приёмки"
        return record
    finally:
        drop(repo, worktree)


def table(records):
    word = {"done": "принял", "blocked": "забраковал"}
    lines = ["| задача | раунд | вид | Opus | DeepSeek | $ | с | инструментов |", "|---|---|---|---|---|---|---|---|"]
    for r in records:
        shadow = r.get("skipped") and f"пропущена: {r['skipped']}" or word.get(r.get("shadow"), r.get("shadow"))
        cost = r.get("cost_usd")
        lines.append(f"| {r['task']} | {r['stage'] or '0'} | {r['kind']} | {word[r['opus']['status']]} | {shadow} | "
                     f"{'' if cost is None else f'{cost:.3f}'} | {r.get('seconds', '')} | {r.get('tool_calls', '')} |")
    lines.append(f"\nИтого DeepSeek: ${sum(r.get('cost_usd') or 0 for r in records):.3f}")
    for r in records:
        lines += ["", f"### {r['task']}{r['stage']} ({r['kind']})", f"Opus: {r['opus']['summary']}"]
        lines += [f"- {f}" for f in r["opus"]["findings"]]
        if "shadow_summary" in r:
            lines.append(f"DeepSeek: {r['shadow_summary']}")
            lines += [f"- {f}" for f in r["shadow_findings"]]
        elif "skipped" not in r:
            lines.append(f"DeepSeek: {r.get('shadow')} {r.get('error', '')}")
    return "\n".join(lines)


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--repo", type=Path, default=HERE.parents[1])
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--case", action="append", required=True, help="run_dir|id|раунд|ловля или чистая")
    parser.add_argument("--env-file", default="~/.config/flexiron/aider.env")
    parser.add_argument("--model", default="deepseek-v4-pro")
    parser.add_argument("--case-cost", type=float, default=0.3)
    parser.add_argument("--total-cost", type=float, default=1.5)
    parser.add_argument("--max-tools", type=int, default=40)
    parser.add_argument("--stop-after-missed", type=int, default=2)
    parser.add_argument("--wait-off-peak", action="store_true", help="ждать конца пика DeepSeek")
    args = parser.parse_args(argv)
    args.out.mkdir(parents=True, exist_ok=True)
    cases = []
    for raw in args.case:
        run_dir, task_id, stage, kind = raw.split("|")
        cases.append((Path(run_dir).expanduser(), task_id, stage, kind))
    cases.sort(key=lambda c: c[3] != "ловля")   # ловли первыми: по ним ранний стоп
    while args.wait_off_peak and tariff.peak(tariff.utc_now()):
        print(f"пик DeepSeek до {tariff.next_change(tariff.utc_now()).isoformat()}, жду", flush=True)
        time.sleep(300)
    records, spent, missed = [], 0.0, 0
    journal = args.out / "replay.jsonl"
    for case in cases:
        budget = min(args.case_cost, args.total_cost - spent)
        if budget < 0.05:
            print(f"бюджет прогона исчерпан: ${spent:.3f}", flush=True)
            break
        record = run_case(args.repo, args.out, case, {"model": args.model}, budget, args.max_tools,
                          args.env_file)
        spent += record.get("cost_usd") or 0
        records.append(record)
        with journal.open("a") as stream:
            stream.write(json.dumps(record, ensure_ascii=False) + "\n")
        print(f"{record['task']}{record['stage']}: {record.get('skipped') or record.get('shadow')} "
              f"${record.get('cost_usd') or 0:.3f}", flush=True)
        # Пропущенная ловля — тень не забраковала то, что забраковал Opus (приняла, не уложилась,
        # сбой). Совпала ли находка по сути — решают глаза по таблице, не этот счётчик.
        if case[3] == "ловля" and "skipped" not in record and record.get("shadow") != "blocked":
            missed += 1
            if missed >= args.stop_after_missed:
                print(f"ранний стоп: пропущено ловель {missed}", flush=True)
                break
    (args.out / "replay.md").write_text(table(records) + "\n")
    print(table(records))


if __name__ == "__main__":
    main()
