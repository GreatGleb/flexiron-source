#!/usr/bin/env bash
# Суточный прогон по таймеру (flexiron-night-auto.timer): режим аккаунтов, только Opus.
# План: roo_code/plans/general/night-two-accounts-timer-plan.md.
#
# Всё машинное — в ~/.config/flexiron/night-auto.env (юнит подключает его EnvironmentFile):
#   FLEXIRON_BUDGET_PLAN  план привратника с "accounts" (аккаунты, книга доли ночи, оценки);
#   FLEXIRON_ROUTING      стартовая маршрутизация (первого аккаунта), её копию переписывает привратник;
#   FLEXIRON_STAGES       этапы по порядку: "очередь|промпт очередь|промпт" (в кавычках — в значении
#                         пробелы и |). Гонится первый неисполненный и незастрявший (night-stage-pick.py);
#                         этап исполнен — в те же сутки начинается следующий. Без FLEXIRON_STAGES —
#                         один этап из FLEXIRON_STAGE_QUEUE и FLEXIRON_OPERATOR_PROMPT;
#   FLEXIRON_END          конец прогона HH:MM (по умолчанию 03:40 — до таймера 04:10);
#   FLEXIRON_PARALLEL     авторов разом (2), FLEXIRON_BATCH — задач в порции (2).
#
# Ночь этапа встала на решении владельца — рядом с очередью кладётся `<очередь>.stuck` с причиной,
# и дальше этап пропускается, пока владелец не удалит файл.
#
# FLEXIRON_NOW (epoch) и FLEXIRON_DRY_RUN=1 — для тестов: напечатать, что было бы запущено.
set -euo pipefail
# Тело в функции: bash дочитывает файл по ходу, а ночь меняет ветку checkout и с ней этот файл.
# Функцию bash разбирает целиком до первого шага — смена файла посреди суток её не задевает.
main() {
repo="${FLEXIRON_REPO:-$HOME/PycharmProjects/flexiron-source}"
: "${FLEXIRON_BUDGET_PLAN:?нужен FLEXIRON_BUDGET_PLAN — план привратника с accounts}"
: "${FLEXIRON_ROUTING:?нужен FLEXIRON_ROUTING — маршрутизация первого аккаунта}"
grep -q '"accounts"' "$FLEXIRON_BUDGET_PLAN" || {
    echo "В $FLEXIRON_BUDGET_PLAN нет accounts — суточный прогон только в режиме аккаунтов" >&2; exit 2; }

# Конец — ближайшее наступление HH:MM, а не «завтра»: ручной start-night-a.sh, запущенный
# днём с концом 18:00, уходил до 18:00 следующих суток.
end="$(python3 - "${FLEXIRON_END:-03:40}" "${FLEXIRON_NOW:-}" <<'PY'
import sys, time
from datetime import datetime, timedelta
hour, minute = map(int, sys.argv[1].split(":"))
now = datetime.fromtimestamp(float(sys.argv[2]) if sys.argv[2] else time.time())
end = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
if end <= now + timedelta(minutes=30):
    end += timedelta(days=1)
print(end.timestamp())
PY
)"

# Другая ночь жива (ручная или поднятая сторожем) — вторую по той же очереди не начинать.
if command -v systemctl >/dev/null; then
    busy="$(systemctl --user list-units 'flexiron-night*' --state=active --no-legend --plain 2>/dev/null \
            | awk '{print $1}' | grep '\.service$' | grep -v '^flexiron-night-auto\.service$' \
            | grep -v 'watchdog' || true)"
    if [ -n "$busy" ]; then
        echo "Идёт другая ночь ($busy) — суточный прогон не начинается" >&2
        exit 0
    fi
fi

export FLEXIRON_FINAL_REVIEW="${FLEXIRON_FINAL_REVIEW:-1}"
export FLEXIRON_RECUT_HOURS="${FLEXIRON_RECUT_HOURS:-6}"
export FLEXIRON_FINISH="${FLEXIRON_FINISH:-90}"
export FLEXIRON_TOKENS="${FLEXIRON_TOKENS:-1000000000}"
export FLEXIRON_BATCH="${FLEXIRON_BATCH:-2}"
export FLEXIRON_PARALLEL="${FLEXIRON_PARALLEL:-2}"
export FLEXIRON_MAX_BATCHES="${FLEXIRON_MAX_BATCHES:-200}"
export FLEXIRON_IDLE_LIMIT="${FLEXIRON_IDLE_LIMIT:-0}"
# DeepSeek в режиме аккаунтов не пишет — пауза на его пик ничего не бережёт.
export FLEXIRON_PEAK="${FLEXIRON_PEAK:-ignore}"

stages="${FLEXIRON_STAGES:-${FLEXIRON_STAGE_QUEUE:?нужен FLEXIRON_STAGES или FLEXIRON_STAGE_QUEUE}|${FLEXIRON_OPERATOR_PROMPT:?нужен FLEXIRON_OPERATOR_PROMPT}}"
nights="${FLEXIRON_NIGHTS:-$HOME/.local/share/flexiron}"
last=""
while :; do
    now="${FLEXIRON_NOW:-$(date +%s)}"
    hours="$(python3 -c "import sys; print(f'{(float(sys.argv[1]) - float(sys.argv[2])) / 3600:.2f}')" "$end" "$now")"
    if python3 -c "import sys; sys.exit(float(sys.argv[1]) >= 0.5)" "$hours"; then
        echo "До конца суток меньше получаса — следующий этап завтра"
        exit 0
    fi
    # shellcheck disable=SC2086  # этапы разделены пробелами нарочно
    pick="$(python3 "$repo/roo_code/workflows/night-stage-pick.py" --repo "$repo" $stages)" || {
        [ $? -eq 3 ] && exit 0; exit 1; }
    queue="${pick%%$'\t'*}"
    # Тот же этап после ночи — она кончилась не исполнением (срок, лимит, сбой): до завтра.
    if [ "$queue" = "$last" ]; then
        echo "Этап $queue не сдвинулся за ночь — следующая попытка завтра"
        exit 0
    fi
    export FLEXIRON_STAGE_QUEUE="$queue" FLEXIRON_OPERATOR_PROMPT="${pick#*$'\t'}" FLEXIRON_HOURS="$hours"
    if [ -n "${FLEXIRON_DRY_RUN:-}" ]; then
        echo "часов $FLEXIRON_HOURS, авторов $FLEXIRON_PARALLEL, финал $FLEXIRON_FINAL_REVIEW, этап $FLEXIRON_STAGE_QUEUE"
        exit 0
    fi
    started="$(date +%s)"
    bash "$repo/roo_code/workflows/night-run.sh" || echo "night-run.sh вышел с кодом $?" >&2
    report="$(find "$nights" -maxdepth 2 -name supervisor.json -newermt "@$started" -printf '%T@ %p\n' 2>/dev/null \
              | sort -n | tail -1 | cut -d' ' -f2-)"
    stopped="$( [ -n "$report" ] && python3 -c "import json, sys; print(json.load(open(sys.argv[1])).get('stopped') or '')" "$report" || true)"
    case "$stopped" in
        "готовых задач нет"*|"очередь этапа стоит"*|"перерезка этапа не дала готовых задач"*)
            printf '%s\n' "$stopped" > "$queue.stuck"
            echo "Этап $queue застрял: $stopped — пропускается, пока владелец не удалит $queue.stuck" >&2 ;;
    esac
    last="$queue"
done
}
main "$@"
exit
