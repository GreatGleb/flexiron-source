# Задача 8г — цена строки в единице цены товара

**Область:** один пункт задачи 8 плана `roo_code/plans/orders/metal-trader-stage1-plan.md`
(«**Цена:** поле за единицу строки + подпись “3,20 €/кг” в единице цены товара; в подписи —
ввод цены за единицу цены»). Колонки маржи и подсветка порога Р8 в эту задачу НЕ входят и
не делались.

**Что тронуто:** `services/orderLineCells.ts` (новые `priceInPriceUomText`,
`commitPriceInPriceUom`, приватные `priceUomPair` и `typedNumberIfChanged`),
`services/orderLineCells.spec.ts` (15 новых случаев: 11 было, стало 26), `views/admin/orders/OrderItemsTable.vue`
(подпись под полем цены и её коммит), `i18n/admin/orders.ts` (`line_price_in_uom_hint`
в трёх языках), `styles/admin/orders_card.css` (`.cell-price-uom` и два модификатора).

## Что именно сделано с правилом

### 1. Цена показывается от ХРАНИМОГО числа, без округления до цента

```
cd frontend_vue && sed -n '/^export function priceInPriceUomText/,/^}/p' src/services/orderLineCells.ts
export function priceInPriceUomText(line: OrderItem): string {
  const pair = priceUomPair(line)
  if (pair === null) return ''
  const price = priceIn(line.unitPrice, pair.lineUomId, pair.priceUomId, line.measure)
  return price === null ? '' : priceText(price)
}
```

В теле нет ни `money`, ни `formatCents`, ни `round*`: округление стоит только на показе,
внутри `priceText`. Это условие владельца к Р1 дословно — пересчёт `priceIn` идёт от
полной точности, а не от цены, уже свёрнутой до цента.

Почему это не вкусовщина, замер:

```
cd frontend_vue && node -e "
const perBase={'uom-m':1,'uom-kg':11.71,'uom-t':0.01171};
const priceIn=(p,f,t)=>p*perBase[f]/perBase[t];
const round4=(v)=>Math.round(v*1e4)/1e4;
const money=(v)=>(Math.round(v*100)/100).toFixed(2);
const perM=round4(priceIn(850,'uom-t','uom-m'));
console.log(perM, money(perM), priceIn(perM,'uom-m','uom-t'), priceIn(Number(money(perM)),'uom-m','uom-t'));
"
9.9535 9.95 850.0000000000001 849.7011101622544
```

Цент на метре — это три евро на тонне. Подпись, построенная от округлённого числа,
опровергала бы саму себя: человек назвал 850, а под полем стояло бы 849,70.

### 2. «Это не правка» — один предикат на клетку и на подпись

Правило вынесено из `commitCellText` в приватную `typedNumberIfChanged` и зовётся обоими:

```
cd frontend_vue && grep -n "Math.abs(typed - shown)\|typedNumberIfChanged" src/services/orderLineCells.ts
145:function typedNumberIfChanged(typedText: string, shownText: string): number | null {
149:  if (raw === '' || !Number.isFinite(typed) || Math.abs(typed - shown) <= 1e-9) return null
182:  const typed = typedNumberIfChanged(typedText, cellValue(line, field))
265: * подпись показывала, — решает это `typedNumberIfChanged`, тот же предикат, что
277:  const typed = typedNumberIfChanged(typedText, priceInPriceUomText(line))
```

Сравнение введённого с показанным записано ровно один раз (строка с `Math.abs`); две
строки ниже — вызовы, одна — комментарий. Второй записи допуска `1e-9` в файле нет.

### 3. Есть ли у цены второе имя — спрашивается один раз

`priceUomPair` отвечает на вопрос «переводить ли цену и куда» для обеих сторон сразу.
`null` у неё — два случая: `priceUomId === null` (у товара нет своей единицы цены) и
единица цены совпала с единицей строки (подпись повторяла бы само поле). Третий случай
пустой подписи — `priceIn` вернул `null`, то есть в мере строки нет пути до единицы цены;
он решается там, где и возникает, по результату вызова.

## Прогоны

### 1. Новые случаи

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
exit=0
 Test Files  1 passed (1)
      Tests  26 passed (26)
```

Опорный случай — тот, что назван заданием: `perBase` = `{ 'uom-m': 1, 'uom-kg': 11.71,
'uom-t': 0.01171 }`, `priceUomId: 'uom-t'`, цена 850 за тонну. Утверждение —
`toBe('850.00')`, сравнение со строкой, а не число с допуском.

### 2. Инверсия Л9 № 1 — подпись от цены, округлённой до цента

Мутация в `priceInPriceUomText`:

```ts
  const price = priceIn(Number(money(line.unitPrice)), pair.lineUomId, pair.priceUomId, line.measure)
```

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
exit=1
 FAIL  src/services/orderLineCells.spec.ts > цена в единице цены товара (Р1) > priceInPriceUomText > 850 за тонну показывается ровно как 850.00, а не как округлённое до цента
AssertionError: expected '849.7011' to be '850.00' // Object.is equality
 FAIL  src/services/orderLineCells.spec.ts > цена в единице цены товара (Р1) > commitPriceInPriceUom > 850, то есть ровно то, что подпись и показывала, правкой не считается
AssertionError: expected [ Array(2) ] to deeply equal []
      Tests  2 failed | 21 passed (23)
```

Критерий приёмки называл это число как «849.70»; фактически показывается **`849.7011`** —
`priceText` даёт до четырёх знаков, а не два. Расхождение чисто в разрядности показа,
суть та же: вместо 850,00 под полем встаёт 849,70…, то есть другая цена. Записано как
измерено, а не как ожидалось.

Второе падение — побочное и ценное: округление сдвигает ещё и то, что подпись считает
«тем же числом», поэтому повторная отправка показанного начинает порождать правку.
Мутация откачена.

(прогон был на 23 случаях — случай из п. 3 добавлен после этой инверсии; на итоговом
дереве их 24)

### 3. Инверсия Л9 № 2 — `fromUomId` и `toUomId` в коммите переставлены местами

Мутация в `commitPriceInPriceUom`:

```ts
  const perLineUnit = priceIn(typed, pair.lineUomId, pair.priceUomId, line.measure)
```

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
exit=1
 FAIL  src/services/orderLineCells.spec.ts > цена в единице цены товара (Р1) > commitPriceInPriceUom > введённое число — цена за ТОННУ, и в строку уходит цена за метр
AssertionError: expected 76857.38684884713 to be close to 10.539, received difference is 76846.84784884713, but expected 5e-10
 FAIL  src/services/orderLineCells.spec.ts > цена в единице цены товара (Р1) > commitPriceInPriceUom > ввели 850 за тонну — в строку ушла цена 9,9535 за метр
AssertionError: expected 72587.53202391119 to be close to 9.9535, received difference is 72577.57852391119, but expected 5e-10
      Tests  2 failed | 22 passed (24)
```

Второй случай — ровно тот, что назван критерием: ввели 850 за тонну, в строку обязана
уйти цена 9,9535 за метр, а перепутанные единицы дают 72 587,53. Число правдоподобного
вида и в семь тысяч раз больше — молча такое не замечается. Мутация откачена.

### 4. Инверсия Л9 № 3 — предикат «это не правка» снят

Мутация в `typedNumberIfChanged` (условие совпадения с показанным убрано):

```ts
  if (raw === '' || !Number.isFinite(typed)) return null
  void shown
```

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts src/services/orderLineEdits.spec.ts
exit=1
 FAIL  src/services/orderLineCells.spec.ts > цена в единице цены товара (Р1) > commitPriceInPriceUom > 850, то есть ровно то, что подпись и показывала, правкой не считается
AssertionError: expected [ Array(2) ] to deeply equal []
 FAIL  src/services/orderLineCells.spec.ts > цена в единице цены товара (Р1) > «это не правка» — одно правило на клетку и на подпись > показанное число, отправленное обратно, не правка ни там, ни там
AssertionError: expected [ Array(2) ] to deeply equal []
      Tests  2 failed | 83 passed (85)
```

Покраснели оба — и подпись, и клетка внутри одного случая: предикат действительно общий,
а не продублированный. Мутация откачена.

### 5. Инверсия Л9 № 4 — подпись перестаёт молчать при совпадении единиц

Мутация в `priceUomPair`:

```ts
  return { lineUomId, priceUomId }
```

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
exit=1
 FAIL  src/services/orderLineCells.spec.ts > цена в единице цены товара (Р1) > priceInPriceUomText > единица цены совпала с единицей строки — подписи нет
AssertionError: expected '9.9535' to be '' // Object.is equality
 FAIL  src/services/orderLineCells.spec.ts > цена в единице цены товара (Р1) > commitPriceInPriceUom > без единицы цены и при совпадении единиц ввод не принимается вовсе
AssertionError: expected [ [ 'item-1', 'item', { …(2) } ] ] to deeply equal []
      Tests  2 failed | 22 passed (24)
```

`9.9535` — это та же цена строки, показанная второй раз: ровно то, чего критерий не
велит показывать. Мутация откачена, прогон из п. 1 снова зелёный (26 passed).

### 6. Инверсия Л9 № 5 — счёт по весу ХЛЫСТА вместо веса одной единицы

Ловушка, названная заданием. Числа настоящие — мера арматуры `prod-107` (склад и
продажа в метрах, 0,888 кг/м, хлыст 12 м), построенная `productMeasure`.

Мутация в `commitPriceInPriceUom` (цена принимается за хлыст, а кладётся как цена за
единицу строки):

```ts
  const perLineUnit = priceIn(typed, pair.priceUomId, 'uom-pcs', line.measure)
```

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
exit=1
 FAIL  src/services/orderLineCells.spec.ts > цена в единице цены товара (Р1) > commitPriceInPriceUom > введённое число — цена за ТОННУ, и в строку уходит цена за метр
AssertionError: expected [] to have a length of 1 but got +0
 FAIL  src/services/orderLineCells.spec.ts > цена в единице цены товара (Р1) > commitPriceInPriceUom > ввели 850 за тонну — в строку ушла цена 9,9535 за метр
AssertionError: expected [] to have a length of 1 but got +0
 FAIL  src/services/orderLineCells.spec.ts > цена в единице цены товара (Р1) > вес одной единицы, а не хлыста (prod-107) > ввод 850 за тонну кладёт в строку 0,7548 за метр, а не двенадцать раз по столько
AssertionError: expected 9.0576 to be close to 0.7548, received difference is 8.302800000000001, but expected 5e-11
 FAIL  src/services/orderLineCells.spec.ts > цена в единице цены товара (Р1) > «это не правка» — одно правило на клетку и на подпись > другое число — правка и там, и там
AssertionError: expected [ [ 'item-1', 'item', { …(2) } ] ] to have a length of 2 but got 1
      Tests  4 failed | 22 passed (26)
```

`9.0576` против `0.7548` — ровно двенадцатикратная цена, та самая ошибка, о которой
предупреждает задание; и выглядит она совершенно обычным числом. Два первых падения —
у меры из опорного случая штук нет вовсе, поэтому `priceIn` там отдаёт `null` и правка
не доходит: это второй способ той же мутации выдать себя. Мутация откачена.

### 7. Машинная приёмка

Прогнана здесь целиком; вердикт всё равно за контроллером, который прогонит её заново
на дереве, которое примет.

```
cd frontend_vue && npm run verify
exit=0
All matched files use Prettier code style!
 Test Files  123 passed (123)
      Tests  1868 passed | 3 skipped (1871)
```

Внутри — `typecheck` (`vue-tsc --noEmit`), `lint` (`eslint src/ tests/ *.ts
--max-warnings=0`), `dupes` (jscpd), `format:check` и `test:unit`.

```
cd frontend_vue && npm run test:audit
exit=0
 Test Files  22 passed (22)
      Tests  97 passed (97)
```

Счётчики внутри `test:unit`:

```
[ссылки] документов 68 · ссылок 15264 · битых 992
[контракт] сведено доменов: 17 · описано эндпоинтов: 176 из 176 · спроектировано впрок: 1
```

992 — то же число, что записал журнал задачи 8в. Ни один из 68 документов не тронут:
они лежат в `roo-context/api`, `plans/api/audit` и `plans/bugs`, а этот журнал — в
`roo-context/verify-runs/`.

### 8. Полей `cell-input` в строке по-прежнему шесть

```
cd frontend_vue && grep -n "cell-input\|line-price-in-uom\|line-margin\|line-weight" src/views/admin/orders/OrderItemsTable.vue
40: * line's weight is a column of its own (`line-weight`), standing between the
308:                input-class="cell-input"
309:                input-test="cell-input"
320:                  class="cell-input"
324:                  data-test="cell-input"
389:                  data-test="line-price-in-uom"
393:                <span v-else class="cell-price-uom__value" data-test="line-price-in-uom-static">{{
411:            <td class="num" data-test="line-weight">{{ lineWeightText(item) }}</td>
416:              data-test="line-margin"
```

Вхождений `cell-input` четыре, и все прежние: одно `input-test` у `UnitAmountInput`
(количество) и одно `data-test` у `<input>` остальных пяти клеток — итого шесть элементов
`[data-test="cell-input"]` в черновой строке, ровно то, чего требуют три `toHaveCount(6)`
в `tests/e2e/admin/orders/orders.spec.ts`. Новое поле найдено по своему
`data-test="line-price-in-uom"`, статический вид — по `line-price-in-uom-static`.
`line-margin` и `line-weight` в диффе файла не появляются вовсе:

```
git diff -U0 frontend_vue/src/views/admin/orders/OrderItemsTable.vue | grep -c "line-margin\|line-weight"
0
```

### 9. Имя CSS-класса было свободно

```
git grep -n "cell-price-uom" HEAD -- frontend_vue/src
(ни строки вывода, код возврата 1)
```

До правки имени не было нигде в `src`, в том числе в `src/styles`. Модификаторы —
BEM-подобные, как у соседей (`.cell-badge-warn`, `.cell-input.has-error`):
`.cell-price-uom__input`, `.cell-price-uom__value`, `.cell-price-uom__unit`.

### 10. Ключ подсказки в трёх языках

```
cd frontend_vue && grep -n "line_price_in_uom_hint" src/i18n/admin/orders.ts
180:      line_price_in_uom_hint:
712:      line_price_in_uom_hint:
1243:      line_price_in_uom_hint:
```

Три вхождения — по одному на `ru`, `en` и `lt`; в каждом блоке ключ стоит между
`line_requires_cut` и `badge_manual_price`. Спеки i18n (`npx vitest run src/i18n`) —
9 passed, то есть счётчики ключей по локалям сошлись.

## Линзы

- **Л1 (реактивность).** Нового реактивного состояния не заведено: `priceInPriceUomText(item)`
  — чистая функция от пропса, пересчитывается перерисовкой, как соседние `cellValue` и
  `derivedQty`. `grep -n "structuredClone\|toRaw(\|useHead(\|watch("
  src/views/admin/orders/OrderItemsTable.vue src/services/orderLineCells.ts` — ни одного
  вхождения. Единственное прямое касание DOM — `el.value = priceInPriceUomText(item)` в
  `onPriceInUomCommit`, и оно там по той же причине, по какой стоит в `commitCellEdit`:
  при `:value`, не изменившем значения, Vue не перерисует поле, и отказанный ввод остался
  бы на экране. Подтверждена.
- **Л2 (i18n).** Ключ один, в трёх языках (п. 10). `@`, `|` и `{` в тексте нет — питфолл #1
  не задет. Единица в подписи рисуется `unitLabel(item.priceUomId)`, то есть справочником
  настроек, а не строковым литералом: `domain/uom.ts` остаётся единственным источником
  подписей единиц. Подтверждена.
- **Л3 (контракт и HTTP).** Ни один вызов и ни одна форма запроса не тронуты: подпись
  порождает ту же операцию `{ field: 'unitPrice', value }`, какую даёт `opFor` и какую
  клетка цены порождала и раньше. Новых полей и новых эндпоинтов нет. Подтверждена.
- **Л4 (мок = правда).** `services/mocks/orders.ts` не изменён. Подтверждена.
- **Л5 (один источник правила).** Два грепа. Первый — кто вообще переводит цену между
  единицами: `grep -rn "priceIn(\|priceText(" src/ --include=*.ts --include=*.vue` (без
  спек) даёт только `domain/measure.ts` (объявления и `priceAnchoredToUom`),
  `services/orderLineEdits.ts`, `services/orderLines.ts`, `services/mocks/orders.ts` и
  два новых места в `orderLineCells.ts` — своей формулы пересчёта ни у кого, все зовут
  `priceIn`. Второй — п. 2 выше: сравнение введённого с показанным записано один раз.
  Подтверждена.
- **Л6 (UI и CSS).** Класс свободен (п. 9), объявлен в постраничном файле карточки рядом
  с `.cell-derived` и с тем же `max-width: 120px` — без него подпись растянула бы столбец
  цены на свою длину. Селекторы — `.order-lines-table .cell-price-uom…`, то есть той же
  специфичности, что у соседей, и питфолл #73 (порядок впрыска решает вместо
  специфичности) не задет. Подтверждена с оговоркой из раздела ниже: браузерного замера
  ширины здесь не было.
- **Л7 (права, флаги, роутинг).** Подпись-поле открывается ровно тем же условием, что и
  сама клетка цены, — `canEdit(item, 'unitPrice')`; закрыта клетка — подпись статична
  (`line-price-in-uom-static`). Обхода права через подпись нет: `commitPriceInPriceUom`
  отдаёт обычную операцию `unitPrice`, которую `applyLineEdit` проверяет своими правилами,
  как и ввод в самой клетке. Флагов и роутов задача не трогает. Подтверждена.
- **Л8 (сохранение и потеря данных).** Отказанный или не принятый ввод не остаётся на
  экране: поле возвращается к `priceInPriceUomText(item)` после каждого коммита. Пустой
  ввод не читается как ноль (`typedNumberIfChanged`), то есть подпись не может отдать
  товар даром. Подтверждена.
- **Л9 (тесты).** Пять инверсий выше (пп. 2–6), каждая покраснела поимённо. Утверждения
  парные там, где бездействие могло бы их устроить: «равно `850.00`» и «не равно
  `849.7011`», «пусто» и «не равно самой цене клетки», «`toBeCloseTo(9.9535)`» и «не
  `72587.53`», «`toBeCloseTo(0.7548)`» и «не `9.0576`». Подтверждена.
- **Л10 (целостность).** `npm run verify` зелёный целиком; `i18n/admin/index.ts`, роутер и
  `featureFlags.ts` не менялись. Подтверждена.

## Чего здесь НЕ проверено

- **e2e не гонялся** — заданием запрещён, эталоны Playwright не перезаписывались. Подпись
  под ценой новая, поэтому снимки карточки заказа и страницы создания после этой задачи
  с деревом разойдутся; обновлять их — отдельное решение человека, не этой задачи.
- **Ширина таблицы при 1440 не перемеряна.** `max-width: 120px` взят у `.cell-derived`,
  у которой он уже стоит по замеру, но собственного браузерного замера новой подписи
  здесь не было: доказать, что столбец цены не вырос, может только он.
- **`npm run audit` и `npm run deadcode`** не гонялись — они вне гейта итерации.
- **Компонентного теста на разметку подписи нет.** Проверены обе чистые функции, а то,
  что `OrderItemsTable.vue` зовёт именно их и именно в ветке `unitPrice`, подтверждено
  чтением шаблона и грепом (п. 8), а не тестом.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Цикл проверок: цена в единице цены товара (задача 8г)
Итераций: 4 из 30 (полных свипов 2, проверок починки 2)    Вердикт: чистый свип
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Машинная приёмка:  typecheck OK · lint OK · dupes OK · format OK · unit OK · audit OK · e2e не гонялся (запрещён заданием)
Вне гейта:         npm run audit и npm run deadcode не гонялись
Линзы:             Л1–Л10 подтверждены
Найдено за прогон: 2 (блокеров 0, существенных 0, мелочей 2)   Починено: 1   Отклонено: 0   Записано как измерено: 1
Мелочи:            1) первый прогон гейта краснел `format:check` на `i18n/admin/orders.ts` и
                   `orderLineCells.spec.ts` — починено `prettier --write`, гейт перегнан;
                   2) критерий приёмки называл число инверсии «849.70», фактическое —
                   `849.7011` (`priceText` даёт до четырёх знаков). Расхождение только в
                   разрядности показа, суть критерия цела; записано как измерено, не
                   подогнано.
Итерации:          1 — проверка починки (гейт красный на формате, починено);
                   2 — полный свип (гейт зелёный, инверсии № 1–4, линзы Л1–Л10);
                   3 — проверка починки после добавления случая `prod-107` и правки
                       комментария `commitPriceInPriceUom` (инверсия № 5);
                   4 — полный свип на итоговом дереве: `verify` и `test:audit` зелёные,
                       линзы перепройдены.
В bugs-file ушло:  0
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
