# L2 — разбор CSV и значений для импорта

Проект: Vue 3 + TypeScript, каталог `frontend_vue/`. Тесты — vitest (среда Node: `TextDecoder`,
`node:fs` доступны). Задача — чистые функции разбора файла импорта со спеками. Интерфейс, моки и
сервисы не трогать.

Ветка: `local/L2-csv-import-values` от `main`. Один коммит `local: L2 — разбор CSV и значений импорта`.

**Файлы:**
- новые:
  - `frontend_vue/src/domain/csv.ts`, `csv.spec.ts`;
  - `frontend_vue/src/domain/importValues.ts`, `importValues.spec.ts`;
  - каталог `frontend_vue/src/domain/fixtures/import/` (CSV-файлы и `cases.json`);
- существующие — только **дописать в конец**, ничего не меняя выше:
  - `frontend_vue/src/domain/uom.ts` (функция `uomIdFromCode`);
  - `frontend_vue/src/domain/uom.spec.ts` (её `describe`).

## `domain/csv.ts`

```ts
// ВРЕМЕННО (local-llm): до задачи 2 этапа 4а — потом импорт из types/import.ts
export type ImportEncoding = 'utf-8' | 'windows-1257' | 'windows-1251' | 'iso-8859-13'
export type CsvDelimiter = ',' | ';' | '\t'

export function decodeText(bytes: Uint8Array, encoding: ImportEncoding | 'auto'): { text: string; encoding: ImportEncoding }
export function detectDelimiter(text: string): CsvDelimiter
export function parseCsv(text: string, delimiter: CsvDelimiter): string[][]
```

- **`decodeText`:**
  - `'auto'` — сначала `new TextDecoder('utf-8', { fatal: true })`; если бросил, то `windows-1257`
    (литовская кодировка по умолчанию);
  - явная кодировка — декодировать ею;
  - BOM (`﻿`) в начале результата срезается.
- **`detectDelimiter`:**
  - считает `;`, `,` и таб в первой непустой строке, только вне двойных кавычек;
  - побеждает самый частый, при равенстве порядок `;` > `,` > таб;
  - ни одного не нашлось — `,`.
- **`parseCsv`** по RFC 4180:
  - поле в двойных кавычках может содержать разделитель и перевод строки;
  - `""` внутри кавычек — одна кавычка;
  - строки разделяются `\r\n` или `\n`;
  - последняя пустая строка (перевод строки в конце файла) отбрасывается;
  - пустые поля сохраняются как `''`.

## `domain/importValues.ts`

```ts
/** Пустое (после trim) → null. Пробелы и неразрывный пробел U+00A0 — разряды, удаляются.
 *  decimalSeparator ',' : '.' считается разрядным разделителем и удаляется ("1.234,5" → 1234.5).
 *  decimalSeparator '.' : ',' — разрядный ("1,234.5" → 1234.5).
 *  Затем десятичный разделитель → '.', строка должна быть ^-?\d+(\.\d+)?$, иначе null.
 *  NaN/Infinity → null (код ROW_NUMBER_INVALID ставит вызывающий). */
export function parseImportNumber(raw: string, decimalSeparator: ',' | '.'): number | null

/** Принимаются только 'ГГГГ-ММ-ДД' и 'ДД.ММ.ГГГГ' → 'ГГГГ-ММ-ДД'.
 *  Несуществующая дата (31.02.2026, 2026-13-01) → null. Без Date с часовым поясом —
 *  проверка дня по числу дней в месяце с учётом високосного года. */
export function parseImportDate(raw: string): string | null
```

## `domain/uom.ts` — дописать в конец

```ts
/** id единицы по коду из файла: сравнение без регистра и с trim с id и с code.en / code.ru / code.lt.
 *  Не нашлось или совпало с несколькими разными единицами → null. */
export function uomIdFromCode(code: string, uoms: Uom[]): string | null
```

`Uom` уже есть в `src/types/settings.ts`: `{ id; code: TranslatedString; name; category }`, где
`TranslatedString = { ru, en, lt }`. Второго резолвера единиц не заводить; уже существующие функции
`uom.ts` не трогать.

## Фикстуры `src/domain/fixtures/import/`

Только выдуманные значения: ни реальных фирм, ни реальных цен. Позже эти же файлы прочтут
бэкенд-тесты.

CSV-файлы:
- `utf8-bom-semicolon.csv` — UTF-8 с BOM, разделитель `;`, десятичная запятая, литовские буквы
  (ąčęėįšųūž);
- `quoted-newline.csv` — разделитель `,`, поле в кавычках с переводом строки и с `""` внутри;
- `windows-1257.csv` — те же литовские буквы, **в байтах windows-1257**. Создать разовым
  node-скриптом из таблицы кодов; сам скрипт не коммитить;
- `crlf-trailing.csv` — `\r\n` и пустая строка в конце.

`cases.json`:
```
{
  "numbers": [{ "raw", "sep", "expected": number|null }],
  "dates": [{ "raw", "expected": string|null }],
  "files": [{ "file", "encoding": "auto"|..., "expectedEncoding", "delimiter", "rows": string[][] }]
}
```

Минимум случаев:
- числа: `""`, `"  "`, `"1,5"`/`,`, `"1.5"`/`.`, `"1 234,56"`/`,`, `"1 234,56"`/`,`,
  `"1.234,5"`/`,`, `"1,234.5"`/`.`, `"-3,2"`/`,`, `"abc"`, `"1,2,3"`/`.`, `"NaN"`, `"Infinity"`;
- даты: `2026-02-28`, `28.02.2026`, `29.02.2024` (високосный), `29.02.2026`, `31.04.2026`,
  `2026-13-01`, `2026/01/01`, `1.2.2026`.

Спеки:
- **`csv.spec.ts`:**
  - по `files` из `cases.json`: файл читается `readFileSync`, затем `decodeText` →
    `detectDelimiter` → `parseCsv`;
  - отдельно: `decodeText` с явной `windows-1257` и срез BOM.
- **`importValues.spec.ts`** — по `numbers` и `dates`.
- **`uom.spec.ts`** (дописать):
  - совпадение по `id`, по `code.lt` в другом регистре, с пробелами;
  - нет совпадения → `null`;
  - два разных `Uom` с одинаковым кодом → `null`.

**Инверсии:**
- убрать обработку `""` внутри кавычек — краснеет `quoted-newline`;
- поменять местами роли разделителей в `parseImportNumber` — краснеют `1.234,5` и `1,234.5`.

После каждой инверсии вернуть код.

## Приёмка

Из `frontend_vue/`:
1. `npx prettier --write` на свои файлы.
2. `npx vitest run src/domain/csv.spec.ts src/domain/importValues.spec.ts src/domain/uom.spec.ts`.
3. `npm run verify` — зелёный.

`git status` и `git diff src/domain/uom.ts src/domain/uom.spec.ts` — только дописка в конец. В тело
коммита — итог инверсий.
