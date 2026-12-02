# L1 — сумма прописью (LT/EN) и номер документа

Проект: Vue 3 + TypeScript, каталог `frontend_vue/`. Тесты — vitest. Задача — две чистые функции
домена со спеками. Интерфейс, моки и сервисы не трогать.

Ветка: `local/L1-amount-in-words` от `main`. Один коммит `local: L1 — сумма прописью и номер документа`.

**Файлы (только эти, все новые):**
- `frontend_vue/src/domain/amountInWords.ts`
- `frontend_vue/src/domain/amountInWords.spec.ts`
- `frontend_vue/src/domain/amountInWords.fixtures.json`
- `frontend_vue/src/domain/documentNumber.ts`
- `frontend_vue/src/domain/documentNumber.spec.ts`

## Часть 1. `amountInWords`

```ts
// ВРЕМЕННО (local-llm): до задачи 3 этапа 3 — потом импорт из types/document.ts
export type DocumentLang = 'lt' | 'en'

/** Сумма к оплате прописью для печати в счёте.
 *  amount — десятичная строка с точкой: "0", "0.01", "1234567.89" (не number — без плавающей точки).
 *  currency — код ISO: "EUR", "USD"… */
export function amountInWords(amount: string, currency: string, lang: DocumentLang): string
```

Правила:
- Вход проверяется регуляркой `^\d+(\.\d{1,2})?$`. Не прошла (минус, пусто, три знака после точки,
  запятая) — `throw new RangeError('AMOUNT_INVALID: …')`. Суммы ≥ 1 000 000 000 — тоже `RangeError`.
- Число в `number` не переводить: целую часть и центы брать из строки. `"5.1"` → 10 центов.
- **Целая часть словами, центы — двумя цифрами.**
- EUR:
  - LT: `<слова> <euras|eurai|eurų> <NN> ct`;
  - EN: `<words> euro and <NN> cents`.
- Другая валюта (код вместо названия): LT и EN одинаково — `<слова> <КОД> <NN>/100`.
- Всё строчными буквами, слова через один пробел.

**EN:**
- zero, one … nineteen; twenty, thirty, forty, fifty, sixty, seventy, eighty, ninety; составные
  через дефис: twenty-one;
- сотни: `one hundred`, `two hundred one` (без «and»);
- `thousand`, `million`: `one thousand one`, `twenty-one thousand`, `one million`.

**LT (сверить в задаче 1 этапа 3 по источнику — здесь общие правила):**
- 0 — `nulis`.
- 1–9: vienas, du, trys, keturi, penki, šeši, septyni, aštuoni, devyni.
- 10–19: dešimt, vienuolika, dvylika, trylika, keturiolika, penkiolika, šešiolika, septyniolika,
  aštuoniolika, devyniolika.
- Десятки: dvidešimt, trisdešimt, keturiasdešimt, penkiasdešimt, šešiasdešimt, septyniasdešimt,
  aštuoniasdešimt, devyniasdešimt.
- Сотни: 100 — `šimtas` (без «vienas»), 200–900 — `du šimtai` … `devyni šimtai`.
- Тысячи и миллионы склоняются по тому же правилу формы, что и валюта:
  - `tūkstantis` / `tūkstančiai` / `tūkstančių`;
  - `milijonas` / `milijonai` / `milijonų`;
  - ровно 1000 — `tūkstantis` (без «vienas»), 1 000 000 — `vienas milijonas`.
- **Форма существительного** (валюты, тысячи, миллиона) — по последним двум цифрам числа перед ним:
  - последние две 10–20 или последняя 0 → родительный мн. (`eurų`, `tūkstančių`, `milijonų`);
  - последняя 1 → им. ед. (`euras`, `tūkstantis`, `milijonas`);
  - последняя 2–9 → им. мн. (`eurai`, `tūkstančiai`, `milijonai`).

**Фикстуры** `amountInWords.fixtures.json` — массив `{ "amount": string, "currency": string, "lt": string, "en": string }`.
Позже их же прочтёт порт на Python, поэтому все случаи держать только в JSON, без дублей в спеке.

Обязательные случаи EUR: `0`, `0.01`, `1`, `2`, `10`, `11`, `19`, `20`, `21`, `100`, `101`,
`111`, `1000`, `1001`, `21000`, `1000000`, `1234567.89`.

Плюс:
- `5.1` (центы `10`);
- `22` (`dvidešimt du eurai`);
- `1 USD`;
- `12000` и `2000` (формы `tūkstančių`, `tūkstančiai`).

Пример (проверить вручную): `21000 EUR` → LT `dvidešimt vienas tūkstantis eurų 00 ct`,
EN `twenty-one thousand euro and 00 cents`.

Спека `amountInWords.spec.ts`:
- идёт по фикстурам: `it.each` на `lt` и `en`;
- отдельно проверяет отказы: `-1`, `1,5`, `1.234`, пустую строку, `1000000000`.

**Инверсия:** у 11 поменять форму на `euras` (правило «последняя 1» вместо «10–20») — краснеет
случай `11`. Вернуть.

## Часть 2. `documentNumber`

```ts
// ВРЕМЕННО (local-llm): до задачи 3 этапа 3 — потом импорт DocumentSeries из types/document.ts
export interface DocumentSeriesCounter {
  prefix: string; pattern: string; resetYearly: boolean
  /** последний выданный номер в году `year` */
  lastNumber: number; year: number
}

/** Токены: {prefix}, {yyyy}, {yy}, {n}, {n:0K} (K — ширина с нулями слева, 1–9).
 *  Неизвестный токен или незакрытая скобка — RangeError('PATTERN_INVALID: …'). */
export function formatDocumentNumber(pattern: string, v: { prefix: string; year: number; n: number }): string

/** Номер, который получит следующий документ серии в году `year`.
 *  resetYearly и year > series.year → 1; иначе lastNumber + 1.
 *  year < series.year → RangeError('SERIES_YEAR_IN_PAST: …') (иначе возможен дубль). */
export function nextSeriesNumber(series: DocumentSeriesCounter, year: number): number
```

Шаблон по умолчанию — `{prefix}{yyyy}-{n:05}`. Например, `formatDocumentNumber('{prefix}{yyyy}-{n:05}',
{ prefix: 'SF', year: 2026, n: 7 })` → `SF2026-00007`. Число длиннее ширины не обрезается:
`{n:03}` при n = 12345 → `12345`. Текст вне фигурных скобок — как есть.

Спека `documentNumber.spec.ts`:
- каждый токен;
- нули слева;
- число шире ширины;
- неизвестный токен `{foo}` и незакрытая `{n` → отказ;
- смена года при `resetYearly: true` (→ 1) и `false` (→ lastNumber + 1);
- тот же год → lastNumber + 1;
- год в прошлом → отказ.

**Инверсия:** убрать проверку `resetYearly` — краснеет случай `false`. Вернуть.

## Приёмка

Из `frontend_vue/`:
1. `npx prettier --write src/domain/amountInWords.ts src/domain/amountInWords.spec.ts src/domain/documentNumber.ts src/domain/documentNumber.spec.ts src/domain/amountInWords.fixtures.json`
2. `npx vitest run src/domain/amountInWords.spec.ts src/domain/documentNumber.spec.ts`
3. `npm run verify` — зелёный (typecheck, eslint без предупреждений, jscpd, prettier, все unit-тесты).

`git status` — изменены только пять файлов выше. В тело коммита: итог двух инверсий.
