#!/usr/bin/env bash
# Суточный прогон по таймеру (flexiron-night-auto.timer): режим аккаунтов, только Opus.
# План: roo_code/plans/general/night-two-accounts-timer-plan.md.
#
# Всё машинное — в ~/.config/flexiron/night-auto.env (юнит подключает его EnvironmentFile):
#   FLEXIRON_BUDGET_PLAN  план привратника с "accounts" (аккаунты, книга доли ночи, оценки);
#   FLEXIRON_ROUTING      стартовая маршрутизация (первого аккаунта), её копию переписывает привратник;
#   FLEXIRON_STAGE_QUEUE  очередь этапа; FLEXIRON_OPERATOR_PROMPT — промпт оператора этапа;
#   FLEXIRON_END          конец прогона HH:MM (по умолчанию 03:40 — до таймера 04:10);
#   FLEXIRON_PARALLEL     авторов разом (2).
#
# FLEXIRON_NOW (epoch) и FLEXIRON_DRY_RUN=1 — для тестов: напечатать, что было бы запущено.
set -euo pipefail
repo="${FLEXIRON_REPO:-$HOME/PycharmProjects/flexiron-source}"
: "${FLEXIRON_BUDGET_PLAN:?нужен FLEXIRON_BUDGET_PLAN — план привратника с accounts}"
: "${FLEXIRON_ROUTING:?нужен FLEXIRON_ROUTING — маршрутизация первого аккаунта}"
grep -q '"accounts"' "$FLEXIRON_BUDGET_PLAN" || {
    echo "В $FLEXIRON_BUDGET_PLAN нет accounts — суточный прогон только в режиме аккаунтов" >&2; exit 2; }

# Конец — ближайшее наступление HH:MM, а не «завтра»: ручной start-night-a.sh, запущенный
# днём с концом 18:00, уходил до 18:00 следующих суток.
hours="$(python3 - "${FLEXIRON_END:-03:40}" "${FLEXIRON_NOW:-}" <<'PY'
import sys, time
from datetime import datetime, timedelta
hour, minute = map(int, sys.argv[1].split(":"))
now = datetime.fromtimestamp(float(sys.argv[2]) if sys.argv[2] else time.time())
end = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
if end <= now + timedelta(minutes=30):
    end += timedelta(days=1)
print(f"{(end - now).total_seconds() / 3600:.2f}")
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

export FLEXIRON_HOURS="$hours"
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

if [ -n "${FLEXIRON_DRY_RUN:-}" ]; then
    echo "часов $FLEXIRON_HOURS, авторов $FLEXIRON_PARALLEL, финал $FLEXIRON_FINAL_REVIEW"
    exit 0
fi
# exec: дальше bash читает уже night-run.sh, а не этот файл, который ночь может сменить веткой.
exec bash "$repo/roo_code/workflows/night-run.sh"
