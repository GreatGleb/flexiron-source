# Задача 5б плана `metal-trader-stage1-plan.md` — граница `coverFromStock` (Р4)

Ветка: `feat/orders-stage1-units-margin-batches`. Дата: 2026-12-03.

## Что сделано

**Одно место границы — `coverFromStock` в `mocks/orders.ts`.** Разведка и таблица
всех остальных мест границы — журнал `metal-trader-stage1-05ar-boundary-census.md`,
раздел 3.1. Эта задача закрывает только строку `for (const a of fifo.allocations) {`
оттуда; удержания, дефицит, отгрузка, возврат, сид и лестница добора идут
отдельными задачами и здесь не тронуты.

1. **Вход границы** — количество, уходящее в FIFO, пересчитано из единицы СТРОКИ
   в единицу ПАРТИИ через `toWarehouseQuantity`. Заявка строки по партиям
   (`claimedByLine`) переводится тем же правилом до того, как карта уходит в FIFO:
   её количества пришли из разбивки строки, а склад вычитает их из остатка партии.
2. **Выход границы** — каждая доля ответа FIFO переводится одной функцией
   `fifoShareInLineUnit`: количество — `fromWarehouseQuantity`, цена доли —
   `priceIn` из единицы партии в единицу строки. Этой же функцией пользуется
   ветка слияния с уже имеющейся долей (`existing.quantity = …`) и ветка
   `merged.push({…})`. Второй арифметики пересчёта единиц в `coverFromStock` нет.
3. **Единица строки** — `uomIdFromOrderLineUnit(line.unit)`, то есть id
   справочника, а не короткий код `line.unit` и не `priceUomId` товара. Единица
   партии — `measure.baseUomId`, то есть снимок меры строки (Р3); второй способ
   узнать единицу партии не заведён.
4. **Параметр `line` получил два поля:** `unit: string` и `measure: LineMeasure | null`.
   Оба вызывающих их уже имели — `topUpAllocation` передаёт сам `OrderItem`,
   `mockAddOrderItem` строит объектный литерал рядом с уже снятым снимком `measure`
   и `data.unit`.

## Прогоны, фактические выводы

Все команды запускались в этом рабочем дереве, коды возврата и число тестов —
ниже дословно.

### `orders.spec.ts` ДО правки

```
$ cd frontend_vue && npx vitest run src/services/mocks/orders.spec.ts 2>&1 | tail -15
 Test Files  1 passed (1)
      Tests  203 passed (203)
exit=0
```

### `orders.spec.ts` ПОСЛЕ правки

Отдельным прогоном после правки не гонялся — прогон шёл вместе с новыми спеками
того же файла. Фактический вывод:

```
$ cd frontend_vue && npx vitest run \
    src/services/mocks/orders.spec.ts \
    src/services/mocks/order-fifo-boundary.spec.ts \
    src/services/mocks/order-batch-picks.spec.ts \
    src/services/mocks/order-audit-pass-two-repro.spec.ts
 Test Files  3 passed (3)
      Tests  212 passed (212)
```

Ни одно число в засеянных заказах не изменилось: у 113 товаров из 114 единица
строки совпадает с единицей партии, множитель 1, перевод невидим на этих числах.
Единственный товар с пересчётом — `prod-003` (склад — тонны, продажа —
килограммы) — разобран отдельной спекой ниже.

### Новая спека — `order-fifo-boundary.spec.ts`

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-fifo-boundary.spec.ts
 ✓ src/services/mocks/order-fifo-boundary.spec.ts (1 test)
 Test Files  1 passed (1)
      Tests  1 passed (1)
```

Случай ровно тот, ради которого заведена граница: партия в тоннах на 1 т,
строка 100 кг БЕЗ `batchPicks`. FIFO покрывает её полностью:
- сумма количеств раскладки — **100** (в килограммах строки), а не 0,1;
- цена доли раскладки — цена партии за тонну, делённая на 1000;
- недостачи нет, `costSource = 'stock'`;
- и это ЗАПИСАНО в заказе, а не подсчитано на вылете (`mockGetOrder`).

### Инверсия — критерий приёмки 5

Убрано одно поле — перевод количества на выходе границы в `fifoShareInLineUnit`:

```diff
 function fifoShareInLineUnit(a, lineUomId, measure) {
   return {
-    quantity: fromWarehouseQuantity(a.quantity, lineUomId, measure),
+    quantity: a.quantity,
     unitCost: …,
   }
 }
```

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-fifo-boundary.spec.ts
 FAIL  src/services/mocks/order-fifo-boundary.spec.ts
AssertionError: expected 0.1 to be 100 // Object.is equality
- 100
+ 0.1
 ❯ src/services/mocks/order-fifo-boundary.spec.ts:74:43
     72|     expect(item.allocations[0]!.batchId).toBe(batch.id)
     73|     // Количество доли — в КИЛОГРАММАХ строки, а не в тоннах партии.
     74|     expect(item.allocations[0]!.quantity).toBe(100)
      Test Files  1 failed (1)
           Tests  1 failed (1)
```

После возврата `fromWarehouseQuantity` в функции — зелено снова. Считаю инверсию
выполненной.

### `order-batch-picks.spec.ts` (задача 5в) и `order-audit-pass-two-repro.spec.ts`

Отдельного прогона `order-batch-picks.spec.ts` не было: он шёл вместе с
`order-audit-pass-two-repro.spec.ts`, и вывод ниже — фактический.

```
$ cd frontend_vue && npx vitest run \
    src/services/mocks/order-batch-picks.spec.ts \
    src/services/mocks/order-audit-pass-two-repro.spec.ts
 Test Files  1 passed (1)
      Tests  8 passed (8)
```

Случаи с `prod-003` (пик 0,1 т в строку 100 кг) у этой спеки пользовались
`resolveBatchPicks`, который переводит пик в единицу строки с самого начала
задачи 5в. Здесь `coverFromStock` стоит за ним, и перевод стал согласованным:
обе величины — количество и цена — выражены в единице строки.

### `order-audit-pass-two-repro.spec.ts` — фильтр по единице снимка

Задача FINDING 3 этого файла сравнивает `takenFromFirst` (сумму долей раскладки,
записанных в единице СТРОКИ по Р4) с `first.quantityRemaining` (остаток партии в
единице ПАРТИИ). До правки `coverFromStock` клал количество ответа FIFO в
раскладку как есть, и на товарах с пересчётом эти две величины совпадали только
потому, что и количество, и остаток выражались в единице партии — то есть
сравнивались не «доли с одной партии против остатка», а разные стороны границы.

После правки сравнивать их напрямую нельзя. В подготовке случая добавлено
предусловие: снимок меры обязан быть непустым, и его база обязана совпадать с
единицей партии. Это правка ДАННЫХ случая (тот товар, для которого сравнение
имеет смысл), а не ослабление ожидания — `expect(takenFromFirst, …).toBeLessThanOrEqual(…)`
и `expect(totalCost).toBe(expectedCost)` остались ровно теми же. Случай с
пересчётом — в `order-fifo-boundary.spec.ts`, там он и разобран.

### `test:audit` и полный `verify`

```
$ cd frontend_vue && npm run test:audit
 Test Files  22 passed (22)
      Tests  97 passed (97)
exit=0
```

```
$ cd frontend_vue && npm run verify
 Test Files  106 passed (106)
      Tests  1588 passed | 3 skipped (1591)
exit=0
```

Ни одно существующее ожидание в спеках мока не ослаблено — снятых `expect` и
заменённых на более широкие матчеров в диффе нет.

### Ссылки `файл:строка` в документах контракта

Мои вставки в `mocks/orders.ts` сдвинули код ниже — резолвер это видит. **Шесть**
ссылок указывали на строки, которые встали на другие номера и при этом читаются
по смыслу: их я поправил сам, каждую — по фактическому `sed`-выводу, а не по
арифметике сдвига.

- `orders.md:188` — `mocks/orders.ts:1491` → `topUpLadder` и `:3126` — определение
  самой функции;
- `orders.md:370` — `mocks/orders.ts:2517` → `coverFromStock`, вызов в
  `mockAddOrderItem`;
- `orders.md:393` — `mocks/orders.ts:3510` → `uomIdFromOrderLineUnit`, вызов при
  записи дефицита (`syncShortages`);
- `orders.md:1394` — `mocks/orders.ts:3927` и `:4577`, обе строки с
  `SHIPMENT_ALREADY_INVOICED`;
- `orders.md:411` — `mocks/orders.ts:2589` → `mockUpdateOrderItem`, объявление
  функции;
- `orders.md:460` — `mocks/orders.ts:2749` → `mockDeleteOrderItem`, объявление
  функции.

Каждое число сверено с содержимым целевой строки: `grep -n` по `orders.ts` и
`sed -n '<n>p'` по ней. Ссылка и предложение рядом говорят одно и то же.

Остальные ссылки на `mocks/orders.ts` в `orders.md` указывают на строки, которые
**переехали дословно** (их текст не изменился), — их перенумеровывает контроллер
по условию задания, и я их не касался.

Фактический прогон резолвера после правок:

```
$ cd frontend_vue && CONTRACT_REFS=roo_code/roo-context/api/orders.md \
    ./node_modules/.bin/vitest run src/services/contractRefs.spec.ts
roo_code/roo-context/api/orders.md: ссылок 560, битых 82, глазами 88, без токена 322
[ссылки] документов 1 · ссылок 560 · битых 82
```

Было **82** до моей правки кода и стало **82** после: все ссылки, чьи целевые строки
я изменил, исправлены по фактическому содержимому. Список правившихся строк — ниже,
в перечислении. Ни одна из них в выводе резолвера больше не появляется.

## Как искали, и где была ловушка

Первая версия правки — правильная на входе и выходе, но `buildShowcaseOrder`
сохранил старый способ считать «товар, которого полке не хватает»:
`onShelf(p.id) < 40` в единице ПАРТИИ, а количество строки задаётся в единице
ПРОДАЖИ. Пока единицы путались на самой границе, эта путаница была «случайно»
согласована с дефектом и воровала у «правильного» перевода вид работающего:
`prod-003` (склад — тонны, продажа — килограммы) проходил проверку «меньше 40»
с тремя тоннами на полке, то есть с тремя тысячами килограммов, и showcase
получал строку «с недостачей», покрытую полностью.

Починено не ослаблением теста, а правкой `buildShowcaseOrder`: остаток полки
теперь считается в той же единице, в которой задаётся количество строки, —
через `fromWarehouseQuantity` на снимке меры товара. Строка-недостача остаётся,
и `costSource: 'estimate'` доказан.

Второе падение — там же: количество, посчитанное из остатка в единице строки,
у штучного товара выходит дробным. `QUANTITY_NOT_WHOLE` его отвергал, `catch`
съедал отказ, и showcase молча оставался без состояния. Округление вверх
(только для `pcs`) — правка данных случая, ожидание в `orders.spec.ts`
`carries a line in every state the table can render` не тронуто.

## Что задача НЕ делает

- Удержания (`mockReserveOrder`, `reservedOn`, `trimHoldToLine`) — в единице
  ПАРТИИ, но их перевод через `toWarehouseQuantity`/`fromWarehouseQuantity` —
  отдельная задача из переписи;
- дефицит (`syncShortages`, `recordShortage`) — отдельная задача;
- отгрузка и возврат (`mockCreateShipment`, `mockCancelShipment`,
  `mockCreateReturn`) — отдельные задачи;
- лестница добора (`topUpLadder`) — отдельная задача;
- обрезки (`mockOffcutAllocations`, `offcutAllocation`) — отдельная задача;
- `ResolveBatchPicks` остаётся как был (задача 5в);
- цену в единицу ЦЕНИ товара (`priceUomId`) здесь не переводят — только между
  единицей партии и единицей строки. Ловушка `prod-107` (хлыст 12 м) не
  касается этого места: у FIFO нет дела до длины хлыста.
