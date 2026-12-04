# Задача 5 плана `metal-trader-stage1-plan.md` — граница ЛЕСТНИЦЫ ДОБОРА (Р4)

Ветка: `auto/night-2026-12-03-2002`. Дата: 2026-12-04.
Задача: `stage1-05cc-topup-ladder-boundary`. Принятые звенья цепочки до неё —
`05ag` (FIFO-покрытие), `05bt` (удержания), `05bw` (отгрузка), `05bx` (ссылки отгрузки),
`05ca` (отмена отгрузки), `05cb` (возврат). Журнал `05cb` в разделе «Чего задача НЕ делает»
прямо называет лестницу добора как единственное непереведённое место — эта задача его закрывает.

## Что сделано

Два файла кода и одна новая спека. `git diff --stat` на конец задачи:

```
 frontend_vue/src/services/mocks/orders.ts | 49 +++++++++++++++++++++++--------
 frontend_vue/src/types/order.ts           |  6 ++++
 2 files changed, 43 insertions(+), 12 deletions(-)
```

плюс новый файл `frontend_vue/src/services/mocks/order-topup-ladder-boundary.spec.ts`
и этот журнал. `git status --porcelain` на конец задачи:

```
 M frontend_vue/src/services/mocks/orders.ts
 M frontend_vue/src/types/order.ts
?? frontend_vue/src/services/mocks/order-topup-ladder-boundary.spec.ts
```

### `frontend_vue/src/services/mocks/orders.ts`, функция `topUpLadder`

Два места — ровно те, которых не хватало по сравнению с соседней `coverFromStock`.

**Вход границы.** Заявка строки уходит в FIFO переведённой в единицу ПАРТИИ:

```ts
claimed: claimsInBatchUnits(
  claimedByLine(item.allocations, item.shippedQuantity),
  lineUomId,
  item.measure,
),
```

Было `claimed: claimedByLine(item.allocations, item.shippedQuantity)`. `claimedByLine` читает
раскладку строки, то есть считает в единице СТРОКИ, а `mockFifoAllocation` вычитает заявку из
остатка партии (`computeAvailable(b.quantityRemaining, reservedOn(...) + claimed.get(b.id))`),
то есть в единице ПАРТИИ. Для `prod-003` (склад — тонны, продажа — килограммы) строка на 100 кг
объявляла заявку в сто ТОНН, и двухтонная партия, на которой она же и стоит, выпадала из
лестницы целиком.

**Выход границы.** Каждая доля ответа FIFO переводится в единицу СТРОКИ — количество и цена
одним снимком меры:

```ts
const inLine = fifoShareInLineUnit(a, lineUomId, item.measure)
```

Было `quantity: a.quantity, unitCost: a.unitCost` — числа склада, отданные в тип
`OrderLineAllocation`, который по Р4 выражен в единице СТРОКИ. Потребитель —
`settleCostAfterQuantity` в `composables/useOrderCard.ts` — сравнивает `next.quantity` с
нехваткой, посчитанной из `line.quantity`, и кладёт ступеньку прямо в `line.allocations`.
То есть карточка обещала админу тысячную долю того, что склад на самом деле даст, и по цене
за тонну вместо цены за килограмм.

**Единица строки берётся один раз на оба края** — `const lineUomId = uomIdFromOrderLineUnit(item.unit)`,
ровно как в `coverFromStock`.

### Что сознательно ОСТАВЛЕНО в единице партии

- **`free`** — сумма `quantityRemaining` партий. Это вопрос к складу: сколько металла лежит на
  полке. `mockFifoAllocation` обходит те же остатки в той же единице, и перевод здесь спросил бы
  у склада чужое число. В коде рядом стоит комментарий, чтобы следующий читатель не «дочинил».
- **Цена партии до перевода** (`a.unitCost` из ответа FIFO) — она за единицу партии; переводит её
  `priceIn` внутри `fifoShareInLineUnit`, и второго перевода нет.
- **Единица ЦЕНЫ товара (`priceUomId`)** — граница этой задачи только между единицей партии и
  единицей строки; цены за единицу цены задача не считает вовсе.

### `frontend_vue/src/types/order.ts`

К доке поля `costTopUp` добавлен абзац: ступеньки выражены в единице СТРОКИ, перевод делает
сервер на выходе парой границы, клиенту второго пересчёта заводить нельзя. Шесть строк
комментария, кода не изменено. Это и было единственным неясным местом проводного контракта
поля, и теперь оно сказано там, где его читают.

### Клиент правки не потребовал

`settleCostAfterQuantity` ждал единицу СТРОКИ и до этой задачи — он сравнивает `next.quantity` с
`missing = round2(line.quantity - held)`. До правки он получал единицу ПАРТИИ, то есть дефект был
целиком на стороне мока. Потребитель у лестницы ровно один:

```
$ cd frontend_vue && grep -rn "costTopUp" src/ tests/ --include=*.ts --include=*.vue | grep -v "^src/types/order.ts"
src/services/mocks/order-topup-ladder-boundary.spec.ts:11: * ДОБОРА (`topUpLadder`, поле ответа `costTopUp`).
src/services/mocks/order-topup-ladder-boundary.spec.ts:107:/** Лестница строки из ответа заказа — то самое поле `costTopUp`. */
src/services/mocks/order-topup-ladder-boundary.spec.ts:109:  const ladder = mockGetOrder(orderId).costTopUp?.[lineId]
src/services/mocks/orders.ts:1432:  copy.costTopUp = Object.fromEntries(order.items.map((i) => [i.id, topUpLadder(order, i)]))
src/composables/useOrderCard.ts:1467:   * (`costTopUp`) and this takes units off the front of it: the rule stays on
src/composables/useOrderCard.ts:1496:    const ladder = order.value?.costTopUp?.[line.id]
```

Второго пересчёта не заведено ни здесь, ни там.

## Л5 — одно правило, одна реализация

Внутри `topUpLadder` своего умножения на коэффициент нет. Границы функции взяты замером, а не
глазами:

```
$ cd frontend_vue && S=$(grep -n "^function topUpLadder" src/services/mocks/orders.ts | cut -d: -f1) \
    && E=$(grep -n "^function coverFromStock" src/services/mocks/orders.ts | cut -d: -f1) \
    && echo "topUpLadder: $S .. $((E-1))"
topUpLadder: 3147 .. 3185
```

Запрещённые формы в этом диапазоне:

```
$ cd frontend_vue && awk 'NR>=3147 && NR<=3185' src/services/mocks/orders.ts \
    | grep -nE "convertQuantity|toWarehouseQuantity|fromWarehouseQuantity|perBase|\* *1000|/ *1000|warehouseToSaleFactor|factor"
нет ни одного вхождения
```

Пара границы в том же диапазоне — ровно два вызова, по одному на край:

```
$ cd frontend_vue && awk 'NR>=3147 && NR<=3185 {print NR": "$0}' src/services/mocks/orders.ts \
    | grep -E "claimsInBatchUnits|fifoShareInLineUnit|batchQuantityInLineUnit|lineQuantityInBatchUnit"
3161:     claimed: claimsInBatchUnits(
3171:     const inLine = fifoShareInLineUnit(a, lineUomId, item.measure)
```

## Новая спека

`frontend_vue/src/services/mocks/order-topup-ladder-boundary.spec.ts` — четыре случая, стиль
принятых `order-return-boundary.spec.ts` и `order-fifo-boundary.spec.ts`: своя партия через
`mockCreateBatch`, товар отбирается по ПРИЗНАКУ.

Признак — складская единица ≠ единица продажи, коэффициент ≠ 1, партии лежат в складской
единице. Замер по сидам:

```
всего товаров: 114
товаров с различающимися единицами и коэффициентом != 1: 1 — prod-003 (uom-t -> uom-kg, x1000)
первый штучный товар выборки: prod-007
```

(замер сделан одноразовой спекой в `src/services/mocks/`, записывавшей результат в файл;
после замера спека удалена — в дереве её нет.)

То есть товар в спеке по-прежнему один, но имени его в коде спеки нет: товар, у которого
единицы сравняются, выпадет из выборки сам, а `convertingProduct()` бросит исключение с
объяснением вместо молчаливо зелёного теста.

Случаи:

1. **ступенька выражена в единице СТРОКИ** — полка очищена, заведены две партии: 2 т по 1200 €/т
   (старшая, с неё строка снимается) и 1 т по 1500 €/т (свободная). Строка — 100 кг.
   Ступенька по свободной партии: `quantity === 1 * factor === 1000`,
   `unitCost === 1500 / factor === 1.5`, и `round2(quantity * unitCost) === 1500` — те же деньги,
   что у одной тонны по 1500;
2. **своё не предлагается дважды** — ступенька по партии, на которой строка стоит:
   `2 * factor - 100 === 1900`, то есть остаток партии минус собственная заявка строки, в единице
   строки. Это сторож перевода `claimed`;
3. **обещание совпадает с тем, что сервер кладёт при росте строки** — лестница снимается с головы
   ровно так, как это делает `settleCostAfterQuantity` (`take = Math.min(missing, rung.quantity)`),
   строка растится `mockUpdateOrderItem(orderId, lineId, { quantity: 2200 })`, и разница раскладки
   по партиям сверяется с обещанием: те же партии, 1900 и 200, и те же `unitCost` (1.2 и 1.5) в
   полной точности, а не «примерно столько же»;
4. **множитель 1 — ни одно число не изменилось** — штучный товар (склад, продажа и партии в
   штуках): лестница `[[своя партия, 33, 12], [свободная, 25, 15]]`, то есть ровно остатки полки
   минус собственные семь штук, и цены партий без перевода.

## Инверсии (питфолл #71 — покраснение проверено, а не предположено)

### (а) `claimed` возвращён к `claimedByLine(...)` без перевода

```
$ cd frontend_vue && ./node_modules/.bin/vitest run src/services/mocks/order-topup-ladder-boundary.spec.ts
exit=1
 ❯ src/services/mocks/order-topup-ladder-boundary.spec.ts (4 tests | 2 failed) 21ms
     × своё не предлагается дважды: по своей партии ступенька — остаток минус заявка строки 7ms
     × обещание лестницы совпадает с тем, что сервер кладёт в раскладку при росте строки 5ms

 FAIL ... > своё не предлагается дважды: по своей партии ступенька — остаток минус заявка строки
AssertionError: expected [ 'whb-104' ] to include 'whb-103'
 ❯ src/services/mocks/order-topup-ladder-boundary.spec.ts:181:42

 FAIL ... > обещание лестницы совпадает с тем, что сервер кладёт в раскладку при росте строки
AssertionError: expected [ 'whb-106' ] to deeply equal [ 'whb-105', 'whb-106' ]

- Expected
+ Received

  [
-   "whb-105",
    "whb-106",
  ]

 Test Files  1 failed (1)
      Tests  2 failed | 2 passed (4)
```

Непереведённая заявка в «100 тонн» вычитает сто тонн из двухтонной партии: партия пропадает с
лестницы целиком. Случай про единицу ступеньки при этом остаётся зелёным — перевод ответа FIFO
эта инверсия не трогает, и это ровно то, что обещано критерием.

### (б) `fifoShareInLineUnit` снят со ступенек (`quantity: a.quantity, unitCost: a.unitCost`)

```
$ cd frontend_vue && ./node_modules/.bin/vitest run src/services/mocks/order-topup-ladder-boundary.spec.ts
exit=1
 ❯ src/services/mocks/order-topup-ladder-boundary.spec.ts (4 tests | 3 failed) 21ms
     × ступенька выражена в единице СТРОКИ: 1 т полки → 1000 кг по цене за килограмм 10ms
     × своё не предлагается дважды: по своей партии ступенька — остаток минус заявка строки 3ms
     × обещание лестницы совпадает с тем, что сервер кладёт в раскладку при росте строки 3ms

 FAIL ... > ступенька выражена в единице СТРОКИ: 1 т полки → 1000 кг по цене за килограмм
AssertionError: expected 1 to be 1000 // Object.is equality

- Expected
+ Received

- 1000
+ 1

 FAIL ... > своё не предлагается дважды: по своей партии ступенька — остаток минус заявка строки
AssertionError: expected 1.9 to be 1900 // Object.is equality

- Expected
+ Received

- 1900
+ 1.9

 FAIL ... > обещание лестницы совпадает с тем, что сервер кладёт в раскладку при росте строки
AssertionError: expected 2097.1 to be +0 // Object.is equality

- Expected
+ Received

- 0
+ 2097.1

 Test Files  1 failed (1)
      Tests  3 failed | 1 passed (4)
```

Третье падение читается так: лестница в тоннах (1,9 + 1,0 = 2,9 ступеньки) не закрывает нехватку
в 2100 кг, и после обхода всей лестницы остаётся 2097,1 непокрытого. Случай про множитель 1
остаётся зелёным при ОБЕИХ инверсиях — и это правильно: там переводить нечего, и тест сторожит
именно отсутствие перевода.

После каждой инверсии файл возвращался к рабочему состоянию из копии, снятой до неё; зелёный
прогон после возврата:

```
$ cd frontend_vue && ./node_modules/.bin/vitest run src/services/mocks/order-topup-ladder-boundary.spec.ts
exit=0
 Test Files  1 passed (1)
      Tests  4 passed (4)
```

## `orders.spec.ts` — до и после правки

ДО первой правки:

```
$ cd frontend_vue && ./node_modules/.bin/vitest run src/services/mocks/orders.spec.ts
exit=0
 Test Files  1 passed (1)
      Tests  203 passed (203)
   Duration  2.11s
```

ПОСЛЕ правки:

```
$ cd frontend_vue && ./node_modules/.bin/vitest run src/services/mocks/orders.spec.ts
exit=0
 Test Files  1 passed (1)
      Tests  203 passed (203)
   Duration  2.16s
```

Число пройденных не уменьшилось (203 → 203), ни одно ожидание в файле не переписано — файл в
`git status` не значится вовсе. Два случая, которые ломали прежние попытки этой переписи, названы
поимённо и прогнаны отдельно:

```
$ cd frontend_vue && ./node_modules/.bin/vitest run src/services/mocks/orders.spec.ts --reporter=verbose 2>&1 \
    | grep -iE "sells above cost|carries a line in every state"
 ✓ src/services/mocks/orders.spec.ts > the generated store > sells above cost, because a business that does not is not a demo of one 2ms
 ✓ src/services/mocks/orders.spec.ts > the showcase order > carries a line in every state the table can render 0ms
```

Цена продажи и себестоимость строки остались в ОДНОЙ единице цены: правка не трогает ни
`item.unitCost`, ни ценовые поля — она меняет только единицу чисел ЛЕСТНИЦЫ, а взвешенная
себестоимость строки считается уже из её раскладки (`coverFromStock` / `settleCostAfterQuantity`),
то есть в единице строки с обеих сторон. Случай 3 спеки утверждает это отдельно:
`round2(stored.unitCost * 2200) === round2(сумма quantity × unitCost по долям)`.

## Машинная приёмка

```
$ cd frontend_vue && npm run verify
exit=0
> npm run typecheck && npm run lint && npm run dupes && npm run format:check && npm run test:unit
...
Checking formatting...
All matched files use Prettier code style!
...
[ссылки] документов 68 · ссылок 15314 · битых 1008
[контракт] сведено доменов: 17 · описано эндпоинтов: 176 из 176 · спроектировано впрок: 1
 Test Files  117 passed (117)
      Tests  1778 passed | 3 skipped (1781)
```

```
$ cd frontend_vue && npm run test:audit
exit=0
> vitest run --config vitest.audit.config.ts
 Test Files  22 passed (22)
      Tests  97 passed (97)
   Duration  19.96s
```

Инварианты фаззеров и репро-спек аудита не ослаблены и не отредактированы: ни один файл семьи
`order-audit-*` не значится в `git status`.

E2E в этой задаче не гонялся — задание это запрещает.

## Ссылки

Счётчик битых ссылок измерен ДО и ПОСЛЕ правки, построчным отчётом, а не итогом. Базовое
состояние снято так: рабочие файлы отложены в копии, `src/services/mocks/orders.ts` временно
заменён на `git show HEAD:...`, новая спека временно убрана из дерева, прогнан
`contractRefs.spec.ts`, затем всё возвращено из копий.

```
база (HEAD):  [ссылки] документов 68 · ссылок 15314 · битых 995
после правки: [ссылки] документов 68 · ссылок 15314 · битых 1008
```

Разница — **13 ссылок, и все до единой переехали ДОСЛОВНО**: 11 от сдвига в `mocks/orders.ts`
(+25 строк, все внутри `topUpLadder`) и 2 от сдвига в `types/order.ts` (+6 строк комментария).
Исчезнувших нет (`comm -23` базы и результата пуст). Проверено построчно:

```
$ cd frontend_vue && for t in "export function mockCreateShipment" "export function mockCancelShipment" \
    "export function mockCreateInvoice" "export function mockCreateReturn" \
    "export function mockDeleteOrderPayment" "function refuse(message: string"; do ...; done
export function mockCreateShipment           HEAD=3527  NOW=3552
export function mockCancelShipment           HEAD=3681  NOW=3706
export function mockCreateInvoice            HEAD=4627  NOW=4652
export function mockCreateReturn             HEAD=3995  NOW=4020
export function mockDeleteOrderPayment       HEAD=4378  NOW=4403
function refuse(message: string              HEAD=5218  NOW=5243
```

и для `types/order.ts` — те же строки на +6:

```
HEAD 577:    * statement. A response always carries it; `undefined` here means "this client
NOW  583:    * statement. A response always carries it; `undefined` here means "this client
```

Это ровно тот класс, который по условию задания правит контроллер. `refs_shift.py` не
запускался ни с `--fix`, ни без.

**Новых ссылок с номерами строк задача не вводит.** Места в коде названы цитатой и именем
функции — ни в этом журнале, ни в комментариях кода нет формы `файл:строка`, которой до задачи
не было.

**Ссылок, ведущих в текст, который я ИЗМЕНИЛ, не нашлось.** Разобрано поимённо: `api/orders.md`,
`plans/orders/orders-backend-contract.md` и `plans/api/audit/orders.md` говорят про `costTopUp`
в четырёх местах (`api/orders.md` разделы `GET /api/orders/:id` и «Производные значения», пункт
правил домена 1; `audit/orders.md` строки про форму ответа, производные значения и находку 1), и
ни одно из этих предложений не говорит про ЕДИНИЦЫ ступенек — утверждают они другое: лестница
собирается при каждом чтении, никогда не хранится, ключ — id строки, держать её на самой строке
нельзя, отсутствующая запись означает «от склада ответа нет». Всё это верно и после правки.
`grep -c "costTopUp" roo_code/plans/orders/orders-backend-contract.md` по-прежнему `0`, то есть
утверждение «контракт домена этого поля не знает» тоже осталось верным.

Поэтому **документы контракта и аудита не тронуты ни одной строкой**: опровергать правкой было
нечего, а дописывать в них то, чего они не говорили, задача не вправе.

## Чего задача НЕ делает — поимённо

- **Ветка обрезков в хватах (`mockReserveOrder`) осталась непереведённой** — остаток переписи
  `05ar`, который называют журналы `05bt`, `05ca` и `05cb`. Диффом не тронута.
- **`free` не переведён намеренно** — см. «Что сознательно оставлено в единице партии».
- **Единица ЦЕНЫ товара (`priceUomId`) не трогалась** — граница этой задачи только между
  единицей партии и единицей строки.
- **Коды отказа не вводились и не переименовывались.** Новых кодов в диффе нет; код отказа
  выбора партии остаётся `BATCH_PICK_NOT_FOUND`.
- **Клиент (`useOrderCard.ts`) не правился** — он ждал единицу строки и до задачи, второго
  пересчёта у него нет.

## Найдено по дороге, не чинилось

- **Короткая форма `` `:число` `` после имени функции резолвером не разбирается.** И в
  `roo-context/api/orders.md`, и в `plans/api/audit/orders.md` определение `topUpLadder` указано
  такой формой, и указывает она мимо функции уже в базовом состоянии — ещё до моей правки. В
  отчёте битых ссылок этих форм нет ни ДО, ни ПОСЛЕ (`grep -c` по обоим отчётам дал `0`), то есть
  резолвер их просто не видит и охраняет только полную форму рядом с ними. Унаследованное,
  задачу не валит; чинить его здесь — значит править документ, утверждение которого от моей
  правки ложным не стало.
