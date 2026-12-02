"""Тариф DeepSeek: цены и часы пика. Только stdlib — годится и для питона aider.

api-docs.deepseek.com/quick_start/pricing, сверено 2026-09-28: пик — 01:00–04:00 и
06:00–10:00 UTC по будням, в остальные часы, в выходные и в китайские праздники цена
вдвое ниже. Праздники берутся из CHINA_HOLIDAYS — списка Госсовета КНР на год; дня нет
в списке — он будний, то есть пиковый: ошибка в эту сторону стоит только простоя, не
денег. Список надо пополнять каждый год (Госсовет объявляет его в ноябре), иначе ночи в
праздники снова будут стоять. Рабочие дни взамен (воскресенье, ставшее в Китае рабочим)
пиком не считаются: тариф говорит «Monday through Friday». Всё в UTC: часы ноутбука (Europe/Vilnius)
переводятся дважды в год, и пик по местному времени съехал бы на час.

aider считает по дневному тарифу всегда и завышал счёт ночи: проба 2026-09-28 в
дешёвые часы — aider $0.294, баланс −$0.15.
"""

from datetime import date, datetime, timedelta, timezone

# $ за 1M токенов в пик: (из кэша, мимо кэша, выход). Модели нет в таблице — цены нет.
PRICES = {"deepseek-v4-flash": (0.006, 0.30, 1.20), "deepseek-v4-pro": (0.044, 1.32, 3.96)}
PEAK_UTC = ((1, 4), (6, 10))   # будни
# Пекин — UTC+8 круглый год: пиковые часы 01–10 UTC это 09–18 того же пекинского дня.
BEIJING = timezone(timedelta(hours=8))


def _days(first, last):
    return {first + timedelta(days=n) for n in range((last - first).days + 1)}


# Праздники КНР по пекинской дате. 2027 — уведомление Госсовета от 2026-11-05
# (english.beijing.gov.cn, «2027 Public Holiday Schedule Announced», 2026-11-09).
# Праздники 2026 года к 2026-12-02 все прошли — не вписаны.
CHINA_HOLIDAYS = frozenset().union(
    _days(date(2027, 1, 1), date(2027, 1, 3)),     # Новый год
    _days(date(2027, 2, 5), date(2027, 2, 13)),    # Весенний праздник
    _days(date(2027, 4, 3), date(2027, 4, 5)),     # Цинмин
    _days(date(2027, 5, 1), date(2027, 5, 5)),     # День труда
    {date(2027, 6, 9)},                            # Дуаньу
    {date(2027, 9, 15)},                           # Середина осени
    _days(date(2027, 10, 1), date(2027, 10, 7)),   # День образования КНР
)
# Файл режима в каталоге ночи: pause — в пик запросов к DeepSeek нет, ignore — идут.
MODE_FILE = "deepseek-peak"
MODES = ("pause", "ignore")


def utc_now():
    return datetime.now(timezone.utc)


def is_deepseek(model):
    return model.startswith("deepseek/")


def peak(moment):
    moment = moment.astimezone(timezone.utc)
    if moment.astimezone(BEIJING).date() in CHINA_HOLIDAYS:
        return False
    return moment.weekday() < 5 and any(start <= moment.hour < end for start, end in PEAK_UTC)


def next_change(moment):
    """Ближайший момент, когда пик начнётся или кончится."""
    moment = moment.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)
    state = peak(moment)
    for _ in range(24 * 16):   # Весенний праздник с выходными — до 11 дней без пика
        moment += timedelta(hours=1)
        if peak(moment) != state:
            return moment
    raise AssertionError("тариф без смены за 16 суток")


def cost(model, calls):
    """Деньги по вызовам `[время UTC, отправлено, из кэша, выход]`; None — посчитать нечем."""
    prices = PRICES.get(model.split("/")[-1])
    if prices is None:
        return None
    hit_price, miss_price, out_price = prices
    total = 0.0
    for at, sent, hit, out in calls:
        share = 1.0 if peak(datetime.fromisoformat(at)) else 0.5
        total += share * (hit * hit_price + (sent - hit) * miss_price + out * out_price) / 1e6
    return round(total, 6)


def read_mode(path):
    """Режим из файла ночи. Файла нет — не ночь (ручной прогон, проба): паузы нет.
    Непонятное содержимое — пауза: это дешевле, а ошибку видно в статусе."""
    try:
        text = path.read_text().strip()
    except (OSError, AttributeError):
        return "ignore"
    return text if text in MODES else "pause"
