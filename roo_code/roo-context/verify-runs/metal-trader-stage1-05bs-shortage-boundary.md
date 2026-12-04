# Задача 5 плана `metal-trader-stage1-plan.md` — граница недостачи (Р4)

Ветка: `auto/night-2026-12-03-2002`. Дата: 2026-12-03. Задача `stage1-05bs-shortage-boundary`.

Закрывается одна часть границы Р4 — **запись дефицита**. Вход и выход FIFO
(`coverFromStock`), снимок меры строки, выбор партий и покрытие FIFO через границу приняты
раньше и здесь не тронуты (журнал `metal-trader-stage1-05ag-fifo-cover-boundary.md`,
перепись — `metal-trader-stage1-05ar-boundary-census.md`, строка таблицы
«`const gap = round2(item.quantity - item.allocations.reduce(…` | нужен `toWarehouseQuantity`»).

## 1. Что было

`syncShortages` в `mocks/orders.ts` считала недостачу в единице СТРОКИ, складывала в `missing`
и отдавала `recordShortage` как есть, с `uomId: uomIdFromOrderLineUnit(unit)`. `recordShortage`
(`mocks/warehouse.ts`) кладёт это число в `WarehouseDeficit.deficitAmount` и `minRequired` рядом
с `currentStock` — то есть в складскую запись. Для `prod-003` (склад — тонны, продажа —
килограммы) это значило: строка на 10 000 000 кг открывала дефицит на 9 984 500 **тонн**.

## 2. Что сделано

### 2.1. `mocks/orders.ts`, `syncShortages`

Перевод стоит **внутри цикла по строкам**, до сложения:

```ts
const lineUomId = uomIdFromOrderLineUnit(item.unit)
missing = roundQuantity(missing + toWarehouseQuantity(gap, lineUomId, item.measure))
…
uomId = uomId || (item.measure?.baseUomId ?? lineUomId)
```

- перевод — `toWarehouseQuantity` из `@/domain/measure`, второй арифметики пересчёта нет;
- единица записи — база снимка меры строки (`measure.baseUomId`); меры нет — `uomIdFromOrderLineUnit(item.unit)`,
  у такой строки множитель 1 и единицы совпадают;
- накопитель округляется складским `roundQuantity` (шесть знаков, `src/domain/quantity.ts`),
  а не денежным `round2`.

### 2.2. `mocks/warehouse.ts`, `recordShortage` — ловушка округления

`recordShortage` оборачивала количество в `round2` в четырёх местах
(`existing.deficitAmount`, `minRequired`, `deficitAmount`, `suggestedOrderQty`). Поверх
переведённого количества это обнуляет недостачу: 1 кг у `prod-003` — это 0,001 т, а
`round2(0.001) === 0`, то есть «не хватает нисколько». Все четыре переведены на
`roundQuantity`. Остальные 15 вхождений `round2` в файле не тронуты — они про другие величины.

Замер инверсией — §4.3 ниже: с `round2` спека краснеет `expected +0 to be 0.001`.

### 2.3. Отдельной общей функции заводить не понадобилось

Пункт 5 задания разрешал положить маленький хелпер рядом с `fifoShareInLineUnit` и
`claimsInBatchUnits` в `services/orderLines.ts`. Правило выражается одним вызовом уже
существующей функции границы, поэтому новой сущности нет: `services/orderLines.ts` в этой
задаче не менялся.

Проверка «ровно один раз» (критерий приёмки 5):

```
$ cd frontend_vue && grep -n "toWarehouseQuantity\|fromWarehouseQuantity" src/services/mocks/orders.ts
135:  fromWarehouseQuantity,
137:  toWarehouseQuantity,
2141: * `fromWarehouseQuantity` и `priceIn` домена, обе на том же снимке меры, что снят
2189:    // Единственная граница пересчёта (Р4) — `fromWarehouseQuantity` на том же
2194:    const quantity = fromWarehouseQuantity(pick.quantity, lineUnitId, input.measure)
2323:  // `fromWarehouseQuantity` (Р4), что и всё остальное в строке. Свободное — из
3177:      toWarehouseQuantity(missing, lineUomId, line.measure),
3237: * проходит внутри цикла: каждый `gap` переводится `toWarehouseQuantity` ДО того,
3262:    missing = roundQuantity(missing + toWarehouseQuantity(gap, lineUomId, item.measure))
```

Пересчёт НЕДОСТАЧИ — одна строка, 3262. Строка 3177 — вход FIFO в `coverFromStock`, принятая
задача 05ag; 2194 — выбор партии, принятая 05в. Запись дефицита в проекте одна:

```
$ cd frontend_vue && grep -rn "recordShortage(" src/ --include=*.ts | grep -v spec
src/services/mocks/warehouse.ts:1764:export function recordShortage(data: {
src/services/mocks/orders.ts:3363:  recordShortage({
```

## 3. Новая спека — `src/services/mocks/order-shortage-boundary.spec.ts`

Приёмы взяты из `order-fifo-boundary.spec.ts` (свежий заказ, `prod-003`), поиск записи — как в
`order-audit-ledger-orphans.spec.ts` (`mockGetDeficitList` + фильтр по `notes === 'Order <id>'`).

Четыре случая:

1. **строка в килограммах открывает дефицит в тоннах** — `uomId === 'uom-t'`, `deficitAmount`
   равен непокрытой части строки в килограммах, делённой на 1000, и заведомо НЕ равен самому
   числу килограммов;
2. **один килограмм недостачи → 0,001 т, а не ноль** — количество строки берётся как
   «сколько полка отдаёт плюс один килограмм»; сколько отдаёт, спрошено у самого мока пробным
   заказом, который тут же удаляется (`mockDeleteOrder` уносит и открытую им запись), а не
   посчитано второй формулой по остаткам;
3. **две строки одного товара в разных единицах складываются ПОСЛЕ перевода** — строка 16 000 кг
   (недостача 500 кг = 0,5 т) и строка 20 т (недостача 4,5 т) дают **5 т**, а не 504,5;
4. **`prod-001` (штуки на обеих сторонах) — число и единица прежние**: `uom-pcs`, сам `gap`.

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-shortage-boundary.spec.ts
 Test Files  1 passed (1)
      Tests  4 passed (4)
```

## 4. Инверсии (Л9)

### 4.1. Вернуть прежнее `quantity: missing` целиком (без перевода и без единицы партии)

```diff
-    missing = roundQuantity(missing + toWarehouseQuantity(gap, lineUomId, item.measure))
+    missing = round2(missing + gap)
-    uomId = uomId || (item.measure?.baseUomId ?? lineUomId)
+    uomId = uomId || lineUomId
```

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-shortage-boundary.spec.ts
 FAIL … > строка в килограммах открывает дефицит в тоннах: непокрытое делится на 1000
AssertionError: expected 'uom-kg' to be 'uom-t' // Object.is equality
Expected: "uom-t"
Received: "uom-kg"
 FAIL … > один килограмм недостачи записывается как 0,001 т, а не как ноль
AssertionError: expected 'uom-kg' to be 'uom-t'
 FAIL … > две строки одного товара в разных единицах складываются ПОСЛЕ перевода
AssertionError: expected 'uom-kg' to be 'uom-t'
 Test Files  1 failed (1)
      Tests  3 failed | 1 passed (4)
```

### 4.2. Снять только перевод количества, единицу записи оставить верной

Нужна отдельно: инверсия 4.1 краснеет на единице и до чисел не доходит.

```diff
-    missing = roundQuantity(missing + toWarehouseQuantity(gap, lineUomId, item.measure))
+    missing = round2(missing + gap)
```

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-shortage-boundary.spec.ts
 FAIL … > строка в килограммах открывает дефицит в тоннах: непокрытое делится на 1000
AssertionError: expected 9984500 to be 9984.5 // Object.is equality
- Expected   9984.5
+ Received   9984500
 FAIL … > один килограмм недостачи записывается как 0,001 т, а не как ноль
AssertionError: expected 1 to be 0.001 // Object.is equality
- Expected   0.001
+ Received   1
 FAIL … > две строки одного товара в разных единицах складываются ПОСЛЕ перевода
AssertionError: expected 504.5 to be 5 // Object.is equality
- Expected   5
+ Received   504.5
 Test Files  1 failed (1)
      Tests  3 failed | 1 passed (4)
```

Случай 3 — ровно то, ради чего перевод стоит ВНУТРИ цикла: 500 и 4,5 сложились как
одинаковые числа и дали 504,5, которых нет ни в тоннах, ни в килограммах.

### 4.3. Вернуть `round2` поверх переведённого количества в `recordShortage`

```diff
-    minRequired: roundQuantity(data.quantity),
-    deficitAmount: roundQuantity(data.quantity),
+    minRequired: round2(data.quantity),
+    deficitAmount: round2(data.quantity),
```

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-shortage-boundary.spec.ts
 FAIL … > один килограмм недостачи записывается как 0,001 т, а не как ноль
AssertionError: expected +0 to be 0.001 // Object.is equality
- Expected   0.001
+ Received   0
 Test Files  1 failed (1)
      Tests  1 failed | 3 passed (4)
```

Недостача исчезает ровно так, как предсказано заданием. После возврата `roundQuantity` —
зелено снова (§3).

### 4.4. Приёмка самой инверсии (питфолл #71)

Во всех трёх случаях что-то покраснело, и покраснело именно названное утверждение с
ожидаемым и полученным числом. Инверсия доказательна, вывода «тест слеп» нет.

## 5. Машинная приёмка

```
$ cd frontend_vue && npm run verify
Found 651 clones.
Checking formatting...
All matched files use Prettier code style!
[ссылки] документов 68 · ссылок 15309 · битых 1024
[контракт] сведено доменов: 17 · описано эндпоинтов: 176 из 176 · спроектировано впрок: 1
 Test Files  112 passed (112)
      Tests  1748 passed | 3 skipped (1751)
exit=0
```

```
$ cd frontend_vue && npm run test:audit
 Test Files  22 passed (22)
      Tests  97 passed (97)
exit=0
```

Точечно, критерий приёмки 3 — старый случай про недостачу не правился и зелёный:

```
$ cd frontend_vue && npx vitest run src/services/mocks/orders.spec.ts \
    -t "records a shortage instead of quietly averaging over it"
 Test Files  1 passed (1)
      Tests  1 passed | 202 skipped (203)
```

Соседи мока и потребители дефицита:

```
$ cd frontend_vue && npx vitest run \
    src/services/mocks/order-shortage-boundary.spec.ts \
    src/services/mocks/order-fifo-boundary.spec.ts \
    src/services/mocks/orders.spec.ts \
    src/services/mocks/orders-refusals.spec.ts \
    src/services/mocks/notification-triggers.spec.ts \
    src/services/orderLines.spec.ts
 Test Files  6 passed (6)
      Tests  263 passed (263)
```

`order-audit-*` исключены из `test:unit` конфигом и гоняются своим:

```
$ cd frontend_vue && npx vitest run --config vitest.audit.config.ts \
    src/services/mocks/order-audit-fuzz-server.spec.ts \
    src/services/mocks/order-audit-ledger-orphans.spec.ts
 Test Files  2 passed (2)
      Tests  8 passed (8)
```

e2e в этой задаче не гонялся — так в задании.

## 6. Коды отказа в документах

**Ни одного утверждения о кодах отказа в документы не добавлено** — правка документа ровно
одна и про ссылку (§7). Фактическое состояние кодов в моке на всякий случай замерено:

```
$ grep -rn "'UNIT_NOT_CONVERTIBLE'\|'QUANTITY_NOT_WHOLE'\|'BATCH_PICK_NOT_FOUND'" frontend_vue/src/services/mocks/
frontend_vue/src/services/mocks/orders-refusals.spec.ts:189:    expect(e.code).toBe('UNIT_NOT_CONVERTIBLE')
frontend_vue/src/services/mocks/orders-refusals.spec.ts:191:    expect(e.message).toBe('UNIT_NOT_CONVERTIBLE')
frontend_vue/src/services/mocks/orders-refusals.spec.ts:205:    expect(e.code).toBe('QUANTITY_NOT_WHOLE')
frontend_vue/src/services/mocks/orders-refusals.spec.ts:207:    expect(e.message).toBe('QUANTITY_NOT_WHOLE')
frontend_vue/src/services/mocks/order-batch-picks.spec.ts:158:    expect([error.code, error.status]).toEqual(['BATCH_PICK_NOT_FOUND', 404])
frontend_vue/src/services/mocks/orders.ts:2204:    if (!batch) throw refuse('BATCH_PICK_NOT_FOUND')
frontend_vue/src/services/mocks/orders.ts:2209:    if (!offer) throw refuse('BATCH_PICK_NOT_FOUND')
frontend_vue/src/services/mocks/orders.ts:2319:    throw refuse('UNIT_NOT_CONVERTIBLE')
frontend_vue/src/services/mocks/orders.ts:2327:    throw refuse('QUANTITY_NOT_WHOLE')
```

## 7. Ссылки `файл:строка`

Правка кода сдвинула строки `mocks/orders.ts` (+1 от импорта на 140 и больше от вставок в
`syncShortages`) и `mocks/warehouse.ts` (+5). Замер разницы — резолвер на дереве ДО правки
(временная подстановка `git show HEAD:…` в рабочее дерево, затем возврат своих версий) и на
дереве ПОСЛЕ:

```
ДО:    [ссылки] документов 68 · ссылок 15310 · битых 998
ПОСЛЕ: [ссылки] документов 68 · ссылок 15310 · битых 1025
```

Все 31 новая битая ссылка — **одна и та же причина: строка переехала ДОСЛОВНО**. Проверено
построчно: содержимое целевой строки из HEAD ищется дословно (`grep -Fxn`) в новом файле.

```
  997 old → найдено 1 раз, новая строка  998 | const STORE: StoreOrder[] = generateOrders()
 1515 old → найдено 1 раз, новая строка 1516 | export function mockGetOrders(
 1538 old → найдено 1 раз, новая строка 1539 |     itemCount: o.items.length + o.services.length,
 1649 old → найдено 1 раз, новая строка 1650 | export function mockGetOrder(id: string): Order {
 2334 old → найдено 1 раз, новая строка 2335 |   const covered = coverFromStock(order, {
 2372 old → найдено 1 раз, новая строка 2373 |     receivedCurrency: baseCurrencyOf(mockGetSettings()),
 2406 old → найдено 1 раз, новая строка 2407 | export function mockUpdateOrderItem(
 2534 old → найдено 1 раз, новая строка 2535 | export function mockDeleteOrderItem(
 3259 old → найдено 0 раз, новая строка  НЕТ |     uomId: uomIdFromOrderLineUnit(unit),
 3874 old → найдено 1 раз, новая строка 3889 | export function mockCreateReturn(
```

Такие номера по условию задания правит контроллер (`refs_shift.py`), и я их не трогал —
`refs_shift.py` в этой задаче не запускался ни разу.

**Единственная ссылка, чья целевая строка изменилась ПО ТЕКСТУ, — моя**, и она в моих outputs:
`roo_code/roo-context/api/orders.md` утверждала «обратное преобразование в id справочника
делается **только при записи дефицита**» и показывала на строку `uomId: uomIdFromOrderLineUnit(unit),`
в `mocks/orders.ts` (номер — в таблице выше). Эта строка исчезла: вызов переехал внутрь цикла.

Исправлено без нового номера строки — цитатой:

> обратное преобразование в id справочника делает мок — `uomIdFromOrderLineUnit` в
> `mocks/orders.ts`, в том числе при записи дефицита (`syncShortages`).

Слово «только» убрано, потому что оно неверно, и это **не** следствие моей правки: вызовов
четыре, и три из них старше этой задачи.

```
$ cd frontend_vue && grep -n "uomIdFromOrderLineUnit" src/services/mocks/orders.ts
142:import { orderLineUnit, uomIdFromOrderLineUnit } from '@/domain/uom'
2164:  const lineUnitId = uomIdFromOrderLineUnit(input.unit)
2285:  const unitId = uomIdFromOrderLineUnit(data.unit)
3155:     * а не id справочника. В id его переводит `uomIdFromOrderLineUnit` — одна
3252:    // `uomIdFromOrderLineUnit` — обратная сторона того, чем строка заказа этот код
3254:    const lineUomId = uomIdFromOrderLineUnit(item.unit)
```

Резолвер по документу после правки:

```
$ cd frontend_vue && CONTRACT_REFS=roo_code/roo-context/api/orders.md \
    ./node_modules/.bin/vitest run src/services/contractRefs.spec.ts
roo_code/roo-context/api/orders.md: ссылок 559, битых 85, глазами 90, без токена 322
[ссылки] документов 1 · ссылок 559 · битых 85
```

`:3259` из списка битых ушёл. Оставшиеся 85 — это 76 чужих, бывших битыми и до меня
(при HEAD их было 78, две из них случайно «починились» сдвигом), и 9 переехавших дословно,
которые ждут контроллера.

Прочие документы, где счёт вырос, и причина — тот же дословный сдвиг (мои outputs отмечены ✓):

| документ | было | стало |
|---|---|---|
| `roo-context/api/orders.md` ✓ | 78 | 86 → 85 после моей правки |
| `plans/api/audit/orders.md` ✓ | 18 | 20 |
| `plans/api/audit/00-решения-владельца.md` ✓ | 29 | 30 |
| `plans/api/audit/warehouse.md` ✓ | 21 | **20** |
| `roo-context/api/warehouse.md` ✓ | 67 | 67 |
| `plans/api/audit/sales-crm.md` | 13 | 20 |
| `roo-context/api/sales-crm.md` | 1 | 8 |
| `roo-context/api/00-conventions.md` | 30 | 31 |
| `roo-context/api/services.md` | 21 | 22 |
| `plans/bugs/contract-sync-services-bugs.md` | 5 | 6 |

`plans/orders/orders-backend-contract.md` ссылок на `mocks/orders.ts` и `mocks/warehouse.ts`
не содержит вовсе (`grep -n "orders\.ts:[0-9]\|warehouse\.ts:[0-9]"` — пусто), поэтому не
правился.

## 8. Перечитаны документы про изменённый код

- `roo-context/api/orders.md` — §«Три правила формы»: поправлено (см. §7);
  «Удаление снимает резерв … и пересобирает дефицит (`syncShortages`)» — утверждение
  по-прежнему верно, номер `:2367` был неверен и до меня (в HEAD на 2367 стоит `...seed,`),
  строка `syncShortages(order, removed.productId)` переехала дословно 2555 → 2556;
- `plans/api/audit/orders.md:104` — то же утверждение и тот же чужой номер, не трогал;
- `roo-context/api/warehouse.md` §«Нехватки» — `recordShortage` описана как внутрипроцессная,
  диапазон `warehouse.ts:1748-1793` по-прежнему накрывает объявление функции (новая строка 1764);
  про округление и про единицу записи документ не говорит ничего, опровергать нечего;
- `plans/api/audit/warehouse.md:234` — «`deficitAmount` и `currentStock` — хранимые копии,
  `recordShortage` пишет `currentStock: 0` всегда» — верно и после правки: `currentStock: 0`
  я не трогал.

## 9. Линзы

| Линза | Чем проверял | Что вернулось | Вывод |
|---|---|---|---|
| Л3 контракт | чтение §7–§8 выше; резолвер по `api/orders.md` | единственная изменившаяся по тексту ссылка исправлена, прочие — дословный сдвиг | чисто |
| Л4 мок = правда | `order-shortage-boundary.spec.ts` ×4 случая, `npm run test:audit` | 4 passed; 22 файла / 97 тестов passed | чисто; дефицит перестал быть в тысячу раз больше правды |
| Л5 один источник | `grep -n "toWarehouseQuantity\|fromWarehouseQuantity" mocks/orders.ts`, `grep -rn "recordShortage("` | пересчёт недостачи — одна строка 3262; запись дефицита — один вызов | чисто, второй реализации нет |
| Л9 инверсия | три инверсии §4 | каждая краснит именно названное утверждение с числами | чисто |
| Л10 целостность | `git status --porcelain` | тронуты 3 файла + 1 новая спека, все в outputs; ни `.vue`, ни i18n, ни роутера, ни флагов | чисто |
| Л1, Л2, Л6, Л7, Л8 | тот же `git status` | ни одного файла их области в диффе | не применимы к этому диффу |

Вне гейта (`npm run audit`, `npm run deadcode`, покрытие, e2e) в этой задаче не гонялось —
e2e запрещён заданием, остальное идёт финальным свипом этапа.

## 10. Чего задача НЕ делает

Удержания (`mockReserveOrder`, `trimHoldToLine`, `fullyReserved`), отгрузка и возврат
(`mockCreateShipment`, `mockCancelShipment`, `returnLadder`), лестница добора (`topUpLadder`),
обрезки (`mockOffcutAllocations`) — их код не тронут ни одной строкой.
