"""Что прочитали авторы и приёмщики Claude за ночь и во что это обошлось лимиту.

    python3 night-reads.py ~/.local/share/flexiron/<ночь> [--role work|review]

Лимит недели считает запись кэша, а не чтение (headless_backends.ClaudeBackend.tokens). Запись
хода после результата инструмента — это цена того, что инструмент вернул; она делится поровну
между результатами, пришедшими между двумя ходами модели. Источник — транскрипты сессий
Claude Code (`~/.claude/projects/<checkout>/<session_id>.jsonl`), id сессии — из stdout вызова.

Файл узнаётся по пути в `Read` и по пути в команде Bash (`cat`, `sed -n`): авторы ночи читают
почти только через Bash. Команда, назвавшая несколько справочников разом, идёт отдельной строкой.
Замер для П6 плана «ночь без Опуса» (ночь 2026-12-03-2002) сделан этим разбором.
"""

import argparse
import collections
import json
from pathlib import Path

PROJECTS = Path.home() / ".claude/projects"
KINDS = (("vue-rules.md", "roo_code/skills/vue-rules.md"), ("verify.md", "roo_code/skills/verify.md"),
         ("план этапа", "-stage1-plan.md"), ("ROO.md", "ROO.md"), ("решения владельца", "00-решения-владельца"),
         ("журналы звеньев", "verify-runs/"), ("перечитка большого вывода", "/tool-results/"))
SHOWN = ("vue-rules.md", "verify.md", "план этапа", "ROO.md", "журналы звеньев", "решения владельца")


def kind_of(tool, arguments):
    text = arguments.get("file_path", "") if tool == "Read" else arguments.get("command", "") if tool == "Bash" else None
    if text is None:
        return tool
    hits = [name for name, mark in KINDS if mark in text]
    if len(hits) > 1:
        return "несколько справочников"
    return hits[0] if hits else ("Read: прочее" if tool == "Read" else "Bash: код, тесты, поиск")


def transcript(session_id):
    found = list(PROJECTS.glob(f"*/{session_id}.jsonl"))
    return found[0] if found else None


def attribute(path):
    """{вид чтения: запись кэша} и вся запись сессии."""
    kinds, waiting, per, total, seen = {}, [], collections.Counter(), 0, set()
    for line in path.read_text().splitlines():
        if not line.strip():
            continue
        item = json.loads(line)
        message = item.get("message") or {}
        content = message.get("content") if isinstance(message.get("content"), list) else []
        if item.get("type") == "assistant":
            if message.get("id") not in seen:
                seen.add(message.get("id"))
                written = (message.get("usage") or {}).get("cache_creation_input_tokens", 0)
                total += written
                for kind in waiting:
                    per[kind] += written / len(waiting)
                waiting = []
            for block in content:
                if block.get("type") == "tool_use":
                    kinds[block["id"]] = kind_of(block["name"], block.get("input") or {})
        elif item.get("type") == "user":
            waiting += [kinds.get(b.get("tool_use_id"), "?") for b in content if b.get("type") == "tool_result"]
    return per, total


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("night", type=Path)
    parser.add_argument("--role", choices=("work", "review"), default="work")
    args = parser.parse_args(argv)
    grand, grand_total = collections.Counter(), 0
    print("| вызов | запись, тыс. | " + " | ".join(SHOWN) + " | доля скилов+плана |")
    print("|---|---|" + "---|" * len(SHOWN) + "---|")
    for log in sorted(args.night.expanduser().glob(f"run-*/*-{args.role}.stdout.log")):
        try:
            session = json.loads(log.read_text()).get("session_id")
        except (json.JSONDecodeError, OSError):
            continue
        path = transcript(session) if session else None
        if not path:
            continue
        per, total = attribute(path)
        grand.update(per)
        grand_total += total
        skills = per["vue-rules.md"] + per["verify.md"] + per["план этапа"] + per["несколько справочников"]
        print(f"| {log.parent.name}/{log.name[:-len('.stdout.log')]} | {total // 1000} | "
              + " | ".join(str(int(per[k] // 1000)) for k in SHOWN)
              + f" | {100 * skills / total if total else 0:.0f}% |")
    print(f"\nВся запись: {grand_total / 1e6:.2f} млн")
    for kind, value in grand.most_common():
        print(f"- {kind}: {value / 1e6:.3f} млн ({100 * value / grand_total:.1f}%)")


if __name__ == "__main__":
    main()
