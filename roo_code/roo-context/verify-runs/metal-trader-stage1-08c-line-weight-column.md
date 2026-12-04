# Задача 8в — колонка веса строки в таблице товаров

**Область:** один пункт задачи 8 плана `roo_code/plans/orders/metal-trader-stage1-plan.md`
(«**Вес строки, кг** — колонка; без меры — “—”»). Остальные пункты задачи 8 — цена в
единице цены товара, колонки маржи и подсветка порога Р8 — в эту задачу не входят и не
делались.

**Что тронуто:** `services/orderLines.ts` (новая `lineWeightIn`, `weightOfLines`
переведена на неё), `services/orderLineCells.ts` (`lineWeightText`),
`views/admin/orders/OrderItemsTable.vue` (колонка), `i18n/admin/orders.ts`
(`col_weight_kg` в трёх языках), `styles/admin/orders_card.css` (комментарий-замер про
число столбцов) и три спеки — `orderLines.spec.ts`, `orderLineCells.spec.ts` (новые случаи)
и `useOrderCard.spec.ts` (одна фраза комментария: та же `weightOfLines` теперь складывает
то, что ячейка показывает через `lineWeightIn`; поведение не тронуто).

## Что именно сделано с правилом веса

Веса ОДНОЙ строки в репозитории не было вовсе: `weightOfLines` считала килограммы
собственным вызовом `convertQuantity` внутри цикла. Теперь перевод живёт в одном месте —
`lineWeightIn(line, uomId)`, — а `weightOfLines` зовёт её и только складывает. Ячейка
таблицы спрашивает ту же функцию через `lineWeightText`. Второго перевода количества
строки в `uom-kg` в `orderLines.ts` нет:

```
cd frontend_vue && grep -n "convertQuantity" src/services/orderLines.ts
19:  convertQuantity,
413: * Килограммы строки выводятся через вес ОДНОЙ её единицы — `convertQuantity`
427:  const weight = convertQuantity(

cd frontend_vue && grep -n "uom-kg" src/services/orderLines.ts
466:    const inKg = lineWeightIn(line, 'uom-kg')
```

Из трёх строк первого вывода две — тело самой `lineWeightIn` и её комментарий; единственное
`'uom-kg'` во втором стоит в `weightOfLines`, где оно и есть аргумент вызова `lineWeightIn`.
Других вхождений нет, то есть килограммы строки считаются ровно в одном месте.

## Прогоны

### 1. Новые случаи и существующие — вместе

```
cd frontend_vue && npx vitest run src/services/orderLines.spec.ts \
  src/services/orderLineCells.spec.ts src/services/mocks/order-derived-weight.spec.ts
exit=0
 Test Files  3 passed (3)
      Tests  48 passed (48)
```

Ожидания `weightOfLines` не правились ни в одном файле: `order-derived-weight.spec.ts`
прошла как была. Это и есть проверка «поведение не изменилось ни на знак» — у
`convertQuantity` округление уже стоит внутри, поэтому `roundQuantity` на выходе
`lineWeightIn` идемпотентен и сумму не сдвигает.

### 2. Инверсия Л9 № 1 — единица-получатель заменена на единицу самой строки

Мутация в `lineWeightIn` (вернуть количество вместо веса):

```ts
  const weight = convertQuantity(
    line.quantity,
    uomIdFromOrderLineUnit(line.unit),
    uomIdFromOrderLineUnit(line.unit),   // было: uomId
    line.measure,
  )
```

```
cd frontend_vue && npx vitest run src/services/orderLines.spec.ts \
  src/services/orderLineCells.spec.ts src/services/mocks/order-derived-weight.spec.ts
exit=1
 FAIL  src/services/orderLineCells.spec.ts > lineWeightText > ячейка показывает вес количества строки в её собственной единице
 AssertionError: expected '10' to be '8.88' // Object.is equality
 FAIL  src/services/orderLines.spec.ts > вес строки (Р10) > десять метров весят вес десяти МЕТРОВ, а не десяти хлыстов
 AssertionError: expected 10 to be 8.88 // Object.is equality
 FAIL  src/services/orderLines.spec.ts > вес строки (Р10) > единица строки — та, которой строка себя называет, а не та, в которой весят
 AssertionError: expected 10 to be 106.56 // Object.is equality
 FAIL  src/services/orderLines.spec.ts > вес строки (Р10) > весовая единица — аргумент: те же десять метров в тоннах
 AssertionError: expected 10 to be 0.00888 // Object.is equality
 FAIL  src/services/orderLines.spec.ts > вес строки (Р10) > мера без пути до килограммов — тоже null, и строка идёт в счётчик
 AssertionError: expected 5 to be null
 FAIL  src/services/mocks/order-derived-weight.spec.ts > ... > равен сумме весов строк, и строка без веса в сумму не входит
 AssertionError: expected 122 to be 2106.56 // Object.is equality
 FAIL  src/services/mocks/order-derived-weight.spec.ts > ... > строка без веса не становится нулём, а попадает в счётчик
 AssertionError: expected 12 to be +0 // Object.is equality
 FAIL  src/services/mocks/order-derived-weight.spec.ts > ... > prod-003: килограммы считаются из единицы строки, а не из её количества
 AssertionError: expected 2.5 to be 2500 // Object.is equality
 FAIL  src/services/mocks/order-derived-weight.spec.ts > ... > prod-107: вес метра, а не вес хлыста — иначе ошибка в двенадцать раз
 AssertionError: expected 120 to be 106.56 // Object.is equality
 FAIL  src/services/mocks/order-derived-weight.spec.ts > ... > PATCH /orders/:id с присланным totalWeight производное число не меняет
 AssertionError: expected 120 to be 106.56 // Object.is equality
      Tests  10 failed | 38 passed (48)
```

Покраснели и новые случаи, и все пять существующих случаев `weightOfLines` — то есть
новая функция действительно стоит на пути старого расчёта, а не рядом с ним. Мутация
откачена.

### 3. Инверсия Л9 № 2 — счёт по весу ХЛЫСТА вместо веса одной единицы

Мутация в `lineWeightIn` (умножить количество на вес одного хлыста,
`pieceLengthM` × кг/м):

```ts
  const perPiece = convertQuantity(1, 'uom-pcs', uomId, line.measure)
  const weight = perPiece === null ? null : line.quantity * perPiece
```

```
cd frontend_vue && npx vitest run src/services/orderLines.spec.ts src/services/orderLineCells.spec.ts
exit=1
 FAIL  src/services/orderLineCells.spec.ts > lineWeightText > ячейка показывает вес количества строки в её собственной единице
 AssertionError: expected '106.56' to be '8.88' // Object.is equality
 FAIL  src/services/orderLines.spec.ts > вес строки (Р10) > десять метров весят вес десяти МЕТРОВ, а не десяти хлыстов
 AssertionError: expected 106.56 to be 8.88 // Object.is equality
 FAIL  src/services/orderLines.spec.ts > вес строки (Р10) > весовая единица — аргумент: те же десять метров в тоннах
 AssertionError: expected 0.10656 to be 0.00888 // Object.is equality
      Tests  3 failed | 40 passed (43)
```

Числа ровно те, которых ждала ловушка: десять метров арматуры с хлыстом 12 м и 0,888 кг/м
дали 106,56 кг вместо 8,88 — двенадцатикратная ошибка, и выглядит она правдоподобно.
Мутация откачена, прогон из п. 1 снова зелёный.

### 4. Машинная приёмка

Обе команды прогнаны здесь полностью и обе зелёные; вердикт всё равно за контроллером,
который прогонит их заново на дереве, которое примет.

```
cd frontend_vue && npm run verify
exit=0
Checking formatting...
All matched files use Prettier code style!
 Test Files  123 passed (123)
      Tests  1853 passed | 3 skipped (1856)
```

Внутри — `typecheck` (`vue-tsc --noEmit`), `lint` (`eslint src/ tests/ *.ts
--max-warnings=0`), `dupes` (jscpd), `format:check` и `test:unit`; каждый отработал, иначе
скрипт не дошёл бы до конца.

```
cd frontend_vue && npm run test:audit
exit=0
 Test Files  22 passed (22)
      Tests  97 passed (97)
```

Обе команды прогнаны дважды: второй раз — после того как в `useOrderCard.spec.ts` была
дописана фраза комментария. Числа обоих прогонов совпали (123 файла / 1853 теста и
22 файла / 97 тестов), код возврата оба раза 0.

Счётчик битых ссылок внутри `test:unit` — `[ссылки] документов 68 · ссылок 15264 · битых
992`. Ни один из 68 документов не тронут: они лежат в `roo-context/api`,
`plans/api/audit` и `plans/bugs`, а этот журнал — в `roo-context/verify-runs/`.

### 5. Число столбцов — комментарий против кода

```
cd frontend_vue && grep -n "<th" src/views/admin/orders/OrderItemsTable.vue
235:            <th>{{ t('orders.col_line') }}</th>
236:            <th>{{ t('orders.col_product') }}</th>
237:            <th v-for="cell in LINE_CELLS" :key="cell.field" class="num">
240:            <th class="num">{{ t('orders.col_weight_kg') }}</th>
241:            <th v-if="canSeeCost" class="num">{{ t('orders.col_margin_amount') }}</th>
242:            <th>{{ t('orders.col_state') }}</th>
243:            <th></th>
```

`LINE_CELLS` — это `visibleLineCells(rights)`: шесть клеток с правом видеть
себестоимость и четыре без него (утверждается спекой `visibleLineCells`,
`orderLineCells.spec.ts`). Значит 1 + 1 + 6 + 1 + 1 + 1 + 1 = **двенадцать** столбцов у
читателя с правом и 1 + 1 + 4 + 1 + 1 + 1 = **девять** без него. Комментарий в
`styles/admin/orders_card.css` раньше говорил «одиннадцать»; теперь он говорит обе эти
цифры и называет колонку, которая их изменила.

### 6. Полей ввода в новой ячейке нет

```
cd frontend_vue && grep -n "cell-input" src/views/admin/orders/OrderItemsTable.vue
282:                input-class="cell-input"
283:                input-test="cell-input"
294:                  class="cell-input"
298:                  data-test="cell-input"
```

Все четыре вхождения — прежние и все внутри `<td v-for="cell in LINE_CELLS">`: одно у
`UnitAmountInput` (количество) и одно у `<input>` остальных пяти клеток, итого шесть
элементов `[data-test="cell-input"]` в черновой строке — ровно то, чего требует
`tests/e2e/admin/orders/orders.spec.ts` тремя своими `toHaveCount(6)`. Ячейка веса —
голый `<td>` с текстом:

```
365:            <td class="num" data-test="line-weight">{{ lineWeightText(item) }}</td>
```

`[data-test="line-margin"]` не тронут — в диффе `OrderItemsTable.vue` его строки нет.

## Линзы

- **Л1 (реактивность).** Новый код реактивного состояния не заводит: `lineWeightText(item)`
  — чистая функция от пропса, пересчитывается перерисовкой, как соседние `lineMargin` и
  `cellValue`. `grep -n "structuredClone\|toRaw(\|useHead(\|watch(" src/views/admin/orders/OrderItemsTable.vue
  src/services/orderLines.ts src/services/orderLineCells.ts` — ни одного вхождения.
  Подтверждена.
- **Л2 (i18n).** `grep -n "col_weight_kg" src/i18n/admin/orders.ts` отдал три строки — по
  одной на `ru`, `en` и `lt`. Ключ стоит рядом с `col_margin_amount` в каждом блоке. Форма подписи
  взята у существующего прецедента `offcut_col_weight` («Вес, кг» / «Weight, kg» /
  «Svoris, kg»): колонка постоянно про килограммы, и `unitLabel` ей нечего передать —
  у заголовка нет строки, а значит и единицы строки. Спеки i18n (`npx vitest run src/i18n`)
  — 9 passed. Подтверждена.
- **Л3 (контракт и HTTP).** Ни один вызов и ни одна форма запроса не тронуты: `Order.totalWeight`
  как считался `weightOfLines`, так и считается, и его значения не изменились (п. 1).
  Раздел контракта править нечего. Подтверждена.
- **Л4 (мок = правда).** `services/mocks/orders.ts` не изменён; `recalcOrder` зовёт ту же
  `weightOfLines`. Подтверждена.
- **Л5 (один источник правила).** `grep -rn "uom-kg" src/ --include=*.ts --include=*.vue`:
  вне сидов и справочника остаются ровно два места, где килограммы просят у строки заказа,
  — тело `weightOfLines` и тело `lineWeightText`, и оба идут через `lineWeightIn`. Отдельно
  проверен `weightPerWarehouseUnitKg`: кроме `domain/measure.ts` (рёбра графа) и карточки
  товара его читает `domain/cutting.ts` — но там вес ОБРЕЗКА из геометрии или из веса
  единицы, другой вопрос и другой предмет; второй реализацией веса строки это не является.
  Отклонено как ложное срабатывание. Подтверждена.
- **Л6 (UI и CSS).** `class="num"` у новой ячейки — существующее правило
  `.order-lines-table td.num` (выравнивание вправо, `white-space: nowrap`), своего класса
  не заводится. Замечено и оставлено сознательно: `tr.is-returned-fully td.num` зачёркивает
  числовые ячейки, и вес полностью возвращённой строки тоже окажется зачёркнутым —
  мелочь, и `class="num"` предписан заданием, продуктового решения тут не моё. Новых
  CSS-правил нет, значит питфолл #73 (порядок впрыска) не задет. Подтверждена.
- **Л7 (права, флаги, роутинг).** Колонка намеренно вне `canSeeCost` — вес не
  себестоимость; `v-if` у неё нет ни у `<th>`, ни у `<td>` — видно в выводе грепов п. 5 и п. 6; то есть
  читатель без права её видит. Флагов и роутов задача не трогает. Подтверждена.
- **Л8 (сохранение).** Ячейка только читает: ни поля ввода, ни операции правки — значит
  потерять через неё нечего. Подтверждена.
- **Л9 (тесты).** Две инверсии выше, обе покраснели поимённо (п. 2 и п. 3). Каждое новое
  утверждение парное: «равно 8.88» и «не равно 106.56», «null» и «не 0» — форма, которую
  бездействие не устраивает (питфолл #68). Подтверждена.
- **Л10 (целостность).** `npm run verify` зелёный целиком; `i18n/admin/index.ts` не
  менялся, роутер не менялся. Подтверждена.

## Чего здесь НЕ проверено

- **e2e не гонялся** — заданием запрещён, и эталоны Playwright не перезаписывались.
  Колонка в таблице новая, поэтому эталоны карточки заказа после этой задачи разойдутся
  с деревом; обновлять их — отдельное решение человека, не этой задачи.
- **Ширина таблицы при 1440 не перемеряна.** Замеры в комментарии
  `styles/admin/orders_card.css` относятся к той таблице, которую мерили, и сам
  комментарий это говорит прямым текстом. Двенадцатая колонка могла вернуть
  горизонтальную полосу; доказать или опровергнуть это может только браузерный замер,
  которого здесь не было.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Цикл проверок: колонка веса строки (задача 8в)
Итераций: 2 из 30 (полных свипов 2)    Вердикт: чистый свип
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Машинная приёмка:  typecheck OK · lint OK · dupes OK · format OK · unit OK · audit OK · e2e не гонялся (запрещён заданием)
Вне гейта:         npm run audit и npm run deadcode не гонялись
Линзы:             Л1–Л10 подтверждены
Найдено за прогон: 1 (блокеров 0, существенных 0, мелочей 1)   Починено: 0   Отклонено: 1
Мелочи:            `orders_card.css`, правило `tr.is-returned-fully td.num` — зачёркивание достанет и вес; оставлена (`class="num"` предписан заданием)
Отклонено:         `domain/cutting.ts`, `resolveOffcutMaterial` — вес обрезка, не вторая реализация веса строки
В bugs-file ушло:  0
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
