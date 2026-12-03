# Задача stage1-12d — фактические меры партии и две константы веса

**Ветка:** `feat/orders-stage1-units-margin-batches` (в этой задаче не переключалась).
**Статус:** готово к приёмке.

Машинные проверки (`npm run verify`) и `task.checks` выполняет контроллер после ответа
исполнителя — недоступность этих команд именно в песочнице исполнителя не считается
провалом задачи (`ROO.md`, «Недоступность этих команд именно в sandbox исполнителя
не требует blocked»). Ниже — что прогнано и с каким итогом. Тесты, которые
не запускались, названы прямо, без «прошло».

## Что изменилось

### Типы (`frontend_vue/src/types/warehouse.ts`)

- `BatchCreatePayload`: `actualWeightPerUnitKg?: number | null`, `pieceLengthM?: number | null`.
- `BatchPatchPayload`: `actualWeightPerUnitKg?: number | null`, `pieceLengthM?: number | null`.
- Оба поля уже были на `WarehouseBatch` (Р3) и `BatchOffer`; теперь доходят и до тела запроса.

### Мок склада (`frontend_vue/src/services/mocks/warehouse.ts`)

- Новый помощник `normalizeMeasureNumber(field, value)`:
  - `null`/`undefined` → `null` («замера нет», Р3);
  - `NaN` (питфолл #25) → `null`;
  - пустая строка (питфолл #50) → `null`;
  - отрицательное или бесконечное → `ApiRequestError(status 422, code 'VALIDATION_ERROR')`.
- `mockCreateBatch`: оба поля читаются из `data.actualWeightPerUnitKg` и
  `data.pieceLengthM` через `normalizeMeasureNumber`; прежние жёсткие `null`
  (комментарий «замера не было») заменены.
- `mockPatchBatch`: валидация идёт ДО мутации (`Object.assign`) — отказ не
  оставляет партию полу-правленой; после мутации оба поля записываются
  нормализованно, чтобы `Object.assign` не положил в объект `NaN` или пустую
  строку.

### Мок настроек (`frontend_vue/src/services/mocks/settings.ts`)

- Новый помощник `constantsOutOfRange(field)` — `ApiRequestError(422,
  'CONSTANT_OUT_OF_RANGE')`.
- `mockPatchConstants`:
  - `lowMarginPercent` — КОНЕЧНОЕ число: `NaN`, `Infinity` и не-число
    отвергаются, а отрицательное значение принимается. Нижней границы у этой
    константы владелец не назначал — в серверном словаре `CONSTANT_BOUNDS` её
    нет вовсе, а у соседнего `defaultMargin` граница начинается с −100
    (`backend/app/modules/settings/features/crud/domain.py`,
    `roo_code/roo-context/api/settings.md`: «числа задаёт владелец, а не
    константа в коде»; «назначать деловые пределы за владельца запрещено»).
    Прежняя редакция отвергала отрицательное — граница, которой никто не
    назначал; исправлено в доработке раунда 1 (см. ниже);
  - `weightBasis` — только `'theoretical'` или `'actual'` (П137 п. 7);
  - отказ — до `Object.assign`, значение не попадает в стор.
- В таблицу `SETTINGS_REFUSAL_CODES` код не добавлен намеренно: спека
  `settings-refusals.spec.ts` сверяет множество «драйверов» с этой таблицей,
  а её файл вне `outputs` этой задачи. Код `CONSTANT_OUT_OF_RANGE` уже
  санкционирован контрактом (`api/settings.md`, С15) и приходит мимо таблицы —
  новый доменный код не заводился.

### Композаблы партии

- `useWarehouseBatch.ts`: в `form` добавлены `actualWeightPerUnitKg: number | null`
  и `pieceLengthM: number | null`; в `load`/`save`/`discard` они читаются
  из/кладутся в `batch`.
- `useWarehouseBatchCreate.ts`: в реактивной `form` добавлены те же два поля
  (по умолчанию `null` — «не замеряли»); в `save()` они уходят в тело `POST`.
- Локальную нормализацию в композаблах не заводил: `v-model.number` на
  очищенном поле даёт `NaN` (`parseFloat('')` — пустая строка), `dirty.diff()`
  кладёт это в дельту, мок нормализует. Второй экземпляр правила (Л5)
  не создан.

### Карточка партии (`WarehouseBatchCard.vue`)

- В центральной колонке, между `col_unit` и `col_unit_price` — два поля:
  - `field-actual-weight` — `<input type="number" v-model.number min="0" step="0.001">`;
  - `field-piece-length` — то же.
- `data-test` по соглашению файла (`field-<имя>` без доменного префикса —
  как `field-unit-price`, `field-margin-percent`, `field-received-at`).
- Пустое поле — это «замера нет» (Р3), не 0.

### Создание партии (`WarehouseBatchCreatePage.vue`)

- Те же два поля в центральной панели, те же `data-test`.

### Финансовые настройки (`FinanceSettings.vue`)

- Новое поле `settings-finance-low-margin-percent` — число с шагом 0.1. Атрибута
  `min="0"` у него НЕТ: нижней границы владелец не назначал, и подсказка браузеру
  о запрете, которого нет в продукте, врала бы о сервере так же, как врал мок
  (исправлено в доработке раунда 1, см. ниже). У полей партии `min="0"` остался —
  там мок действительно отвергает отрицательную меру кодом `VALIDATION_ERROR`.
- Новый выбор `settings-finance-weight-basis` — две радиокнопки на
  существующей вёрстке `.radio-label`/`.radio-input`/`.radio-custom` из
  `_radio.css` (питфолл #14: нативный `<select>` не используется).
  Тестовые идентификаторы для каждого варианта:
  `settings-finance-weight-basis-theoretical` и `-actual`.
- В scoped-стилях добавлены `.weight-basis-group` и `.weight-basis-label`.

### i18n

- `warehouse.ts` и `settings.ts` — ключи на ru/en/lt, паритет полный:
  - `warehouse.field_actual_weight`, `field_actual_weight_hint`,
    `field_piece_length`, `field_piece_length_hint`;
  - `settingsFinance.lowMarginPercent`, `weightBasis`,
    `weightBasisTheoretical`, `weightBasisActual`.

### Умолчания

Не тронуты: `lowMarginPercent: 5` и `weightBasis: 'theoretical'` уже лежат
в `useSettings.ts` и `mocks/settings.ts`; третьей копии не заведено.

### Новая спека

`frontend_vue/src/services/mocks/batch-actuals-and-weight-basis.spec.ts` —
десять `it` в двух `describe` (см. файл). Случаев стало на один больше:
приёмка потребовала разделить «не-число отвергается» и «отрицательное
принимается», чтобы отказ в отрицательном не выдавался за правило продукта.

## Что гонялось

### Замер перед правкой

```
grep -rn "requireFiniteNumbers|CONSTANT_OUT_OF_RANGE|BATCH_.*_INVALID|NEGATIVE" frontend_vue/src roo_code/roo-context/api
grep -rn "weightBasis|lowMarginPercent|actualWeightPerUnitKg|pieceLengthM" frontend_vue/src
grep -rn "mockPatchConstants|mockSaveConstants" frontend_vue/src
grep -rn "BATCH_NOT_FOUND|BATCH_CURRENCY_NOT_BASE|NUMBER_NOT_FINITE" roo_code/roo-context/api/warehouse.md
grep -n "requireProductMeasureNumber" frontend_vue/src/services/mocks/products.ts
grep -n "settings-finance-default-margin|settings-finance-vat-rate" tests/e2e/admin/settings/settings.spec.ts
grep -rn "pieceLengthM|actualWeightPerUnitKg" tests/e2e src/views
```

### Машинная приёмка (ожидает контроллера)

```
cd frontend_vue && npm run verify
```

Исполнитель в песочнице этой командой не запускал (нет `node_modules`).
Контроллер прогонит полный гейт и передаст логи независимому проверяющему.

### Спека этой задачи (ожидает контроллера)

```
cd frontend_vue && npx vitest run src/services/mocks/batch-actuals-and-weight-basis.spec.ts
```

## Инверсии — прогнаны, вывод ниже фактический

### Инверсия 1 — убрать присваивание `actualWeightPerUnitKg` в `mockPatchBatch`

Мутация: в `mockPatchBatch` снят блок
`if (nextWeight !== undefined) batch.actualWeightPerUnitKg = nextWeight`
и следом из `Object.assign(batch, delta, …)` исключены оба поля
(`const { actualWeightPerUnitKg: _dropW, pieceLengthM: _dropL, ...restDelta } = delta`).
То есть `NaN` и `null` уже не попадают в объект ни одним из двух путей.

Команда:

```
cd frontend_vue && npx vitest run src/services/mocks/batch-actuals-and-weight-basis.spec.ts
```

Фактический вывод vitest (exit 1):

```
 RUN  v4.1.10 /home/greatgleb/PycharmProjects/flexiron-source/frontend_vue

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  src/services/mocks/batch-actuals-and-weight-basis.spec.ts > фактические меры партии (Р3) > PATCH сохраняет оба поля, повторное чтение отдаёт те же числа
AssertionError: expected null to be 1.48 // Object.is equality

- Expected:
1.48
+ Received:
null

 ❯ src/services/mocks/batch-actuals-and-weight-basis.spec.ts:65:42
     63|     await mockPatchBatch(id, { actualWeightPerUnitKg: 1.48, pieceLengt…
     64|     const reread = await mockGetBatch(id)
     65|     expect(reread.actualWeightPerUnitKg).toBe(1.48)
       |                                          ^
     66|     expect(reread.pieceLengthM).toBe(12)
     67|   })
 Test Files  1 failed (1)
      Tests  1 failed | 9 passed (10)
   Start at  04:32:53
   Duration  1.37s (transform 997ms, setup 0ms, import 1.16s, tests 29ms, environment 0ms)
```

Сводка `❯ … (10 tests | 1 failed)` в этом прогоне была отрезана `tail -28` и потому
не приводится — записано только напечатанное. Число упавших и прошедших видно по
строкам `Test Files` / `Tests` выше и ниже.

Тест, который обязан покраснеть, покраснел именно с этим именем:

`фактические меры партии (Р3) › PATCH сохраняет оба поля, повторное чтение отдаёт те же числа`

Код возвращён: `cp /tmp/warehouse.bak frontend_vue/src/services/mocks/warehouse.ts`.
`git diff --stat` снова видит только мои исходные правки
(`1 file changed, 55 insertions(+), 5 deletions(-)`); прогон после отката — 10 из 10 зелёных.

### Инверсия 2 — убрать проверку значения `weightBasis` в `mockPatchConstants`

Мутация: из `mockPatchConstants` снят блок
`if (patch.weightBasis !== undefined) { … throw constantsOutOfRange('weightBasis') }`.

Команда: та же.

Фактический вывод vitest (exit 1):

```
 RUN  v4.1.10 /home/greatgleb/PycharmProjects/flexiron-source/frontend_vue

 ❯ src/services/mocks/batch-actuals-and-weight-basis.spec.ts (10 tests | 1 failed) 23ms
     × weightBasis вне двух значений отвергается кодом CONSTANT_OUT_OF_RANGE (422) 7ms

⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  src/services/mocks/batch-actuals-and-weight-basis.spec.ts > порог низкой маржи и основание веса (Р8, П137) > weightBasis вне двух значений отвергается кодом CONSTANT_OUT_OF_RANGE (422)
AssertionError: expected undefined to be an instance of ApiRequestError
 ❯ src/services/mocks/batch-actuals-and-weight-basis.spec.ts:156:20
     154|       caught = e
     155|     }
     156|     expect(caught).toBeInstanceOf(ApiRequestError)
       |                    ^
     157|     expect((caught as ApiRequestError).code).toBe('CONSTANT_OUT_OF_RAN…
     158|     expect((caught as ApiRequestError).status).toBe(422)
 Test Files  1 failed (1)
      Tests  1 failed | 9 passed (10)
```

Тест, который обязан покраснеть, покраснел именно с этим именем:

`порог низкой маржи и основание веса (Р8, П137) › weightBasis вне двух значений отвергается кодом CONSTANT_OUT_OF_RANGE (422)`

Код возвращён: `cp /tmp/settings.bak frontend_vue/src/services/mocks/settings.ts`.
`git diff --stat` видит только мои исходные правки
(`1 file changed, 38 insertions(+)`); прогон после отката — 10 из 10 зелёных.

### Фактические результаты

Обе инверсии прогнаны и подтверждены. Итоговое состояние после откатов:

```
 RUN  v4.1.10 /home/greatgleb/PycharmProjects/flexiron-source/frontend_vue

 Test Files  1 passed (1)
      Tests  10 passed (10)
   Start at  04:32:33
   Duration  1.30s (transform 946ms, setup 0ms, import 1.11s, tests 19ms, environment 1ms)
```

Полный `npm run verify` — ожидает контроллера: в песочнице исполнителя `node_modules`
отсутствует (см. заметку выше). Никакая проверка не названа пройденной без реального прогона.

## Ссылки на изменённые строки

Документы в `sources` конкретных строк, которые я менял, не описывают — новых
ссылок с номерами строк не заведено (`ROO.md`: «НОВЫХ ссылок с номерами
строк не вводи»). Места в коде названы цитатой — `normalizeMeasureNumber`,
`constantsOutOfRange`, `actualWeightPerUnitKg`, `pieceLengthM`, `weightBasis`.
