# Задача 5 плана `metal-trader-stage1-plan.md` — вход ОБРЕЗКА в строку (Р4)

Ветка: `auto/night-2026-12-03-2002`. Дата: 2026-12-04.
Задача: `stage1-05cd-offcut-entry-boundary`. Принятые звенья цепочки до неё —
`05bt` (удержания), `05bw` (отгрузка), `05bx` (ссылки отгрузки), `05ca` (отмена отгрузки),
`05cb` (возврат).

## Что сделано

Два файла кода и одна новая спека. `git diff --stat` на конец задачи:

```
 frontend_vue/src/services/mocks/orders.ts | 90 ++++++++++++++++++++-----------
 frontend_vue/src/services/orderLines.ts   |  9 ++++
 2 files changed, 67 insertions(+), 32 deletions(-)
```

```
$ cd frontend_vue && git status --porcelain
 M frontend_vue/src/services/mocks/orders.ts
 M frontend_vue/src/services/orderLines.ts
?? frontend_vue/src/services/mocks/order-offcut-boundary.spec.ts
```

(плюс этот журнал.) `warehouse.ts`, `domain/cutting.ts`, `useOrderCard.ts`, `useOrderCreate.ts`,
`offcut-order-pick.spec.ts`, `orders.spec.ts` и остальные спеки границы **не тронуты ни одной
строкой** — почему, сказано ниже в разделе про отбор материала.

### Выбран ОДИН путь перевода: вход в строку

Задание разрешало либо переводить долю куска в моке заказов, либо передавать меру в
`offcutAllocation`. Выбран первый, и второго пути нет. Причина — у `offcutAllocation` два
вызывающих, и второй, `mockGetOffcutOffers`, обязан отдавать именно СКЛАДСКОЕ число: предложение
несёт поля `material` и `batchUomId`, кусок в диалоге меряют складом, и `api/warehouse.md` в
разделе `GET /api/warehouse/offcuts/offers` это и описывает («три поля — `material`, `batchUomId`,
`unitCost` — … приходят от родительской партии через `offcutAllocation`»). Переведи функция
количество сама — предложению пришлось бы считать складское число второй формулой, то есть ровно
тем вторым путём, ради отсутствия которого всё это и делается.

Поэтому в `services/orderLines.ts` изменён только комментарий `offcutAllocation`: там теперь прямо
сказано, что обе величины в единице ПАРТИИ, что это заготовка доли, а не готовая доля строки, и что
в единицу СТРОКИ её переводит `mockAddOrderItem` — тем же вызовом, что доли FIFO.

### `mocks/orders.ts` — четыре места

**1. `mockAddOrderItem` — перевод доли куска.** Было `const chosen = mockOffcutAllocations(...)`,
стало — тот же вызов с `.map((a) => ({ ...a, ...fifoShareInLineUnit(a, unitId, measure) }))`.
`unitId` и `measure` уже посчитаны выше в той же функции (`uomIdFromOrderLineUnit(data.unit)` и
`measureForProduct`), и второго снимка не заводится. Перевод стоит ДО проверки
`OFFCUTS_EXCEED_QUANTITY`, которая сравнивает сумму долей с `data.quantity` — количеством в единице
СТРОКИ.

**2. `mockReserveOrder`, ветка `if (allocation.offcutId)`.** Уже поставленный хват читается через
`batchQuantityInLineUnit(reservedForLineOnOffcut(...), item)`, новый пишется
`lineQuantityInBatchUnit(quantity, item)` — ровно как в соседней ветке партии. Бюджет `left`
остался в единице СТРОКИ: он общий для обеих ветвей.

**3. `mockCreateShipment`, снятие удержания.** Особый случай
`allocation.offcutId && !allocation.batchId ? allocation : {...}` снят: `consumed.map` теперь
переводит ВСЕ доли одинаково.

**4. `mockCreateShipment`, запись движения `sale`.** Ветки `isPiece ? allocation.quantity : …` и
`isPiece ? allocation.unitCost : priceIn(...)` сняты вместе с самой переменной `isPiece`.
Количество и цена движения — складские у куска так же, как у партии.

**Пятое место, которого задание прямо не называло, но которое правка сделала обязательным:**
`mockCancelShipment`, ветка `if (!hold.batchId && hold.offcutId)`. Там стояло
`round2(Math.min(hold.quantity, left))`, где `hold.quantity` — складской факт (единица ПАРТИИ), а
`left` считан из строки. После правки хват на кусок ставится переведённым, то есть эта пара стала
честно разноединичной, и ветка приведена к виду соседней: `batchQuantityInLineUnit` на чтение,
`lineQuantityInBatchUnit` на запись. Наблюдаемой разницы правка не даёт — замер в разделе
«Инверсия Г» ниже; сделана она ради того, чтобы обе ветки цикла читались одним правилом (Л5).

Заодно переписаны два комментария, которые правка сделала ложными: в `mockCancelShipment` и в
`mockReserveOrder` стояло «ветка обрезков, чьи хваты ставятся без перевода».

## Где доля куска встречается со складской величиной

Таблица снята чтением кода ПОСЛЕ правки. «Сторона» — в какой единице выражены обе величины
сравнения.

| Место | Что с чем встречается | Сторона | Что сделано |
|---|---|---|---|
| `mockAddOrderItem`, `const chosen` | доля куска ← склад | ПАРТИЯ → СТРОКА | **переведено** `fifoShareInLineUnit` (количество и цена вместе) |
| `mockAddOrderItem`, `OFFCUTS_EXCEED_QUANTITY` | сумма долей ↔ `data.quantity` | обе СТРОКА | сравнение стало одноединичным следствием перевода выше |
| `mockReserveOrder`, ветка куска: `allocation.quantity - mine` | доля ↔ уже поставленный хват | обе СТРОКА | **переведено** чтение хвата `batchQuantityInLineUnit` |
| `mockReserveOrder`, ветка куска: запись `holdOnBatch` | хват → хранилище удержаний | СТРОКА → ПАРТИЯ | **переведено** `lineQuantityInBatchUnit` |
| `mockReserveOrder`, `reservedOnOffcut(...) > 0` | «держит ли кто-то» | единиц нет (булево) | не трогалось |
| `mockCreateShipment`, `releaseFromLineOnBatches` | доли и бюджет → удержания | СТРОКА → ПАРТИЯ | **особый случай снят**, переводятся все доли |
| `mockCreateShipment`, движение `sale` | доля → движение склада | СТРОКА → ПАРТИЯ | **особый случай снят** у количества и у цены |
| `planShipment`, `wholePieces` / `size` / `round2(whole - size) <= 0` | кусок ↔ срез разбивки | обе СТРОКА | ничего не правилось: обе величины приходят из `allocation.quantity` |
| `planShipment`, `missing`, `at`, `offerable`, `shortages` | бюджет строки | СТРОКА | ничего не правилось; до правки сюда попадало складское число доли куска |
| `planShipment`, `takeable` (`shelvedOffcut`, `reservedOnOffcut`) | доступность куска | единиц нет (булево) | не трогалось |
| `mockCancelShipment`, ветка куска: `Math.min(hold.quantity, left)` | снятый хват ↔ бюджет строки | обе СТРОКА | **переведено** (см. выше) |
| `mockCancelShipment`, ветка куска: `shelvedOffcut`, `reservedOnOffcut` | доступность куска | единиц нет | не трогалось |
| `returnLadder`, ступенька куска | движение `sale` → ступенька | обе ПАРТИЯ | ничего не правилось: цена и количество берутся у движения как есть |
| `mockCreateReturn`, `rung.offcutId && rung.quantity > left` | кусок ↔ бюджет возврата | обе ПАРТИЯ | ничего не правилось: `left` перевела задача `05cb`, ступеньку — `05bw` |
| `mockCreateReturn`, `restored[].quantity`, движения `return`/`write-off` | ступенька → склад | ПАРТИЯ | ничего не правилось |
| `mockGetOffcutOffers`, `material`/`unitCost` | доля куска → диалог | ПАРТИЯ | ничего не правилось: предложение подписано `batchUomId` |

**Сознательно оставлено.** Единственная пара, где единицы по-прежнему не сходятся, —
`const already = reservedForLine(order.id, item.id)` в `mockReserveOrder` и
`owed - reservedForLine(...)` в `mockCancelShipment`: `reservedForLine` суммирует хваты, то есть
отвечает в единице ПАРТИИ, а `unshipped`/`owed` считаны из строки. Это **чужая припаркованная
находка**: журнал `05bt` называет её поимённо в разделе «Чего задача НЕ делает» и объясняет, почему
переудержания она не даёт. Задание `05cd` её тоже не называет, и я её не трогал.

## Чужой дефект, рядом с которым прошла правка

У `prod-021` и `prod-022` единица партии (килограммы) и база снимка меры (метры) расходятся — это
уже записанная находка журналов `05bw`, `05ca`, `05cb`. Моя правка её **не чинит и не обходит
третьим пересчётом**: доля куска переводится ТОЙ ЖЕ парой и в ту же цель (база снимка), что доли
FIFO.

Следствие на этих двух товарах измерено, а не угадано. Зонд (временная спека в
`src/services/mocks/`, после замера удалена; в дереве её нет) на коде ПОСЛЕ правки:

```
firstOffer = who-009 · prod-021 · batchUomId=uom-kg · material=1 · unitCost=7.13
base=uom-m batchUom=uom-kg совпадают=false
alloc=[{"batchId":null,"offcutId":"who-009","quantity":1.08,"unitCost":6.601851851851851,…},
       {"batchId":"whb-008","offcutId":null,"quantity":4.92,"unitCost":6.601851851851851,…}]
```

То есть доля куска на `prod-021` стала 1,08 вместо 1 — по-прежнему неверно, но теперь **так же**
неверно, как доля партии рядом с ней: обе прошли через одну границу и один снимок. До правки строка
на этих товарах несла в одном массиве `allocations` два РАЗНЫХ соглашения о единицах — доля куска в
`batch.uomId`, доля FIFO в базе снимка, — и именно это задание и называет дефектом. Владелец
находки прежний: либо `batch.uomId` и база снимка не должны расходиться, либо граница должна
целиться в единицу партии. И то и другое — чужой объём.

### Отбор материала по признаку: менять ничего не пришлось

Задание разрешало поправить ОТБОР материала в существующих спеках, если они покраснеют на
расходящихся товарах. **Ни одна не покраснела**, поэтому ни один файл спеки не тронут. Замер, а не
предположение:

```
$ cd frontend_vue && npx vitest run src/services/mocks/orders.spec.ts src/services/mocks/offcut-order-pick.spec.ts
 Test Files  2 passed (2)
      Tests  228 passed (228)
exit=0
```

Причина в том, что числа доли куска на `prod-021` ни одно существующее утверждение не читает:
`wholeOffer()` в `offcut-order-pick.spec.ts` уже отбирает кусок по признаку «единица партии равна
базе снимка» — это сделала принятая `05cb` приёмом принятой `05ca`, — а тесты, идущие от
`firstOffer()`, строят строку как
`offer.material + 5` и утверждают состав раскладки и движение предложений, а не величины.

Новая спека отбирает товар по признаку с нуля: единственное вхождение строки `prod-` в ней — слово
внутри комментария, а не селектор.

```
$ cd frontend_vue && grep -nE "prod-[0-9]+|whb-|who-|offcut-[0-9]" src/services/mocks/order-offcut-boundary.spec.ts
100: * 2. единица партии СОВПАДАЕТ с базой снимка меры. У `prod-021`/`prod-022` они расходятся
```

## Новая спека

`frontend_vue/src/services/mocks/order-offcut-boundary.spec.ts`, семь случаев, стилем принятых
`order-return-boundary.spec.ts` и `order-cancel-shipment-boundary.spec.ts`: под каждый случай полка
товара обнуляется (`emptyShelf`), заводится своя партия (`mockCreateBatch`, единица — база снимка,
дата поступления на год раньше предыдущей) и режется свой кусок (`mockCreateOffcut`); проверки сняты
по ответу склада (остаток партии, статус куска, записи `findReservations`) и по движениям, а не по
полям строки.

Товар отбирается `factorProduct()` по трём признакам: `warehouseToSaleFactor > 1`, единица партии
равна базе снимка меры, размер куска в этой единице выразим. Коэффициент берётся у ТОВАРА
(`warehouseToSaleFactor`), а не из `perBase` снимка: снимок строит тот самый модуль, который
проверяется, и ожидание, снятое с него, повторило бы его же ошибку. Штучный товар отбирается
`pieceProduct()` по признаку «склад, продажа и партии — штуки».

1. **Раскладка.** Доля куска несёт `lineQuantity = material × factor` (50 при материале 0,05 т),
   цену `unitCost / factor`, `pinned: true`; деньги доли совпадают до цента с «материал × цена
   партии»; себестоимость и сумма строки считаются по этому же числу. Отдельной строкой
   утверждается `lineQuantity !== material` — иначе случай вырождался бы в множитель 1 (#68).
2. **Резерв.** `mockReserveOrder` отдаёт одну запись `[null, offcutId, material]`, и столько же
   лежит в `findReservations` — складское число, не строчное.
3. **Отгрузка.** Движение `sale` пишется против РОДИТЕЛЬСКОЙ партии, несёт её `uomId`, количество
   `material` и цену партии; `quantity × unitPrice` движения совпадает до цента с деньгами доли
   раскладки; кусок переходит в `sold`.
4. **Отмена отгрузки.** Строка СМЕШАННАЯ (кусок плюс хвост партии) — иначе остаток партии не
   двигался бы вовсе и утверждение «вернулось ровно то, что ушло» устраивало бы бездействие (#68).
   Отгрузка снимает с партии только её хвост, `heldReleased` несёт обе доли в единице ПАРТИИ, после
   отмены остаток партии равен исходному **ровно один раз**, кусок снова `available`, а хваты
   вернулись теми же складскими числами.
5. **Возврат.** То же на смешанной строке: `restored` — в единице ПАРТИИ, строка документа возврата
   и `item.returnedQuantity` — в единице СТРОКИ, движения `return` несут складские числа, остаток
   партии возвращается к исходному ровно один раз, кусок — в `available`.
6. **`OFFCUTS_EXCEED_QUANTITY`.** Количество на единицу меньше, чем материал куска в единице строки,
   → отказ, и заказ остаётся без строки (отказ до первой записи). Количество ровно в кусок →
   проходит. Без второй половины первая доказывала бы только то, что отказывают всегда.
7. **Штучный товар (множитель 1).** Материал куска равен 1, раскладка `[[offcut,1,12],[null,3,12]]`,
   хваты `[1, 3]`, движения `sale` `[1, 3]`, остаток партии 39 → 36 → 39, `restored` `[1, 3]`,
   `returnedQuantity` 4. Ни одно число не изменилось.

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-offcut-boundary.spec.ts
 Test Files  1 passed (1)
      Tests  7 passed (7)
exit=0
```

## Мутационные проверки (Л9)

`git stash` запрещён, поэтому базой каждой инверсии служила сохранённая копия файла; после прогона
рабочая версия возвращалась и сверялась `diff` — во всех четырёх случаях «ВОССТАНОВЛЕНО БАЙТ В
БАЙТ».

### Инверсия А — возвращён особый случай `isPiece` в записи движения `sale`

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-offcut-boundary.spec.ts
     × движение sale по куску — складское количество и цена за складскую единицу 9ms
     × возврат возвращает ровно то, что ушло, — и ровно один раз 8ms
AssertionError: expected 50 to be 0.05 // Object.is equality
ApiRequestError: RETURN_SPLITS_OFFCUT
      Tests  2 failed | 5 passed (7)
exit=1
```

Первое падение — движение несёт количество строки под видом складского. Второе — следствие: лестница
возврата строится из этих же движений, и ступенька-кусок в 50 перестаёт помещаться в бюджет 0,08.
После возврата правки — `Tests 7 passed (7)`.

### Инверсия Б — снят перевод `chosen` в `mockAddOrderItem`

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-offcut-boundary.spec.ts
     × раскладка несёт материал куска в единице СТРОКИ, … 12ms
     × резерв кладёт на кусок складское число — то же, что материал куска 4ms
     × движение sale по куску — складское количество и цена за складскую единицу 4ms
     × отмена отгрузки возвращает ровно то, что ушло, — и ровно один раз 3ms
     × возврат возвращает ровно то, что ушло, — и ровно один раз 4ms
     × OFFCUTS_EXCEED_QUANTITY сравнивает величины одной единицы 3ms
      Tests  6 failed | 1 passed (7)
exit=1
```

Случай про раскладку краснеет тем, что доля куска перестаёт покрывать строку и FIFO добирает
партию: ожидалась одна доля `[null, offcut]`, пришли две. Случай про `OFFCUTS_EXCEED_QUANTITY`
краснеет тем, что отказа нет вовсе:

```
AssertionError: expected [Function] to throw an error
- Expected: null
+ Received: undefined
 ❯ src/services/mocks/order-offcut-boundary.spec.ts:397:7
    397|     ).toThrow('OFFCUTS_EXCEED_QUANTITY')
```

Единственный оставшийся зелёным — штучный случай, и это не слепота: у него множитель 1, он сторожит
ОТСУТСТВИЕ перевода. После возврата правки — `Tests 7 passed (7)`.

### Инверсия В — снят перевод в ветке обрезков `mockReserveOrder`

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-offcut-boundary.spec.ts
     × резерв кладёт на кусок складское число — то же, что материал куска 10ms
     × отмена отгрузки возвращает ровно то, что ушло, — и ровно один раз 4ms
AssertionError: expected [ [ null, 'offcut-015', 50 ] ] to deeply equal [ [ null, 'offcut-015', 0.05 ] ]
AssertionError: expected [ [ null, 'offcut-017', 49.95 ], …(1) ] to deeply equal [ [ null, 'offcut-017', 0.05 ], …(1) ]
      Tests  2 failed | 5 passed (7)
exit=1
```

### Инверсия Г — снят перевод в ветке обрезков `mockCancelShipment`: НЕ ПОКРАСНЕЛА

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-offcut-boundary.spec.ts
      Tests  7 passed (7)
exit=0

$ cd frontend_vue && npx vitest run src/services/mocks
 Test Files  45 passed (45)
      Tests  614 passed (614)
exit=0
```

По питфоллу #71 это НЕ вывод «спека слепа» — это повод выяснить, сломалось ли что-нибудь вообще.
Выяснено замером: не сломалось, потому что наблюдаемой разницы нет. Единственное, что в этой ветке
мог бы изменить перевод, — срабатывание потолка `Math.min(held, left)`; само записываемое число
совпадает в обоих вариантах, потому что без перевода в хранилище уходит `hold.quantity`, а с
переводом — `lineQuantityInBatchUnit(batchQuantityInLineUnit(hold.quantity))`, то есть оно же.
Временная трассировка (наложена на `mockCancelShipment`, прогнан весь каталог моков, затем файл
возвращён и сверен `diff`) печатает по всем достижимым входам в ветку:

```
ОТМЕНА ветка куска: owed=80  left=80  hold.quantity=0.05 held(стр)=50  связывает_ли_бюджет=false
ОТМЕНА ветка куска: owed=1.5 left=1.5 hold.quantity=1.5  held(стр)=1.5 связывает_ли_бюджет=false
```

Потолок не связывает ни разу: `left` берётся из `owed = item.quantity - item.shippedQuantity`, а
доля куска — часть того же `item.quantity`, поэтому бюджет не бывает меньше её. Правка оставлена:
она не меняет поведения, но убирает разноединичное сравнение, которое следующая правка этого места
прочитала бы как разрешение так писать (Л5).

## `orders.spec.ts` — до и после

ДО первой правки (прогон снят на нетронутом дереве):

```
$ cd frontend_vue && git status --porcelain
(пусто)
$ cd frontend_vue && npx vitest run src/services/mocks/orders.spec.ts
 Test Files  1 passed (1)
      Tests  203 passed (203)
exit=0
```

ПОСЛЕ правки:

```
$ cd frontend_vue && npx vitest run src/services/mocks/orders.spec.ts
 Test Files  1 passed (1)
      Tests  203 passed (203)
exit=0
```

203 и до, и после; ни одного ожидания в файле задача не трогала (`git status --porcelain` показывает
его неизменённым). Цена продажи и себестоимость строки остались в ОДНОЙ единице цены — единице
СТРОКИ: перевод `fifoShareInLineUnit` двигает количество и цену вместе, и случай 1 новой спеки
утверждает это равенством `quantity × unitCost` доли с «материал × цена партии», а также
`line.unitCost` и `line.totalPrice`.

## Один источник правила (Л5)

Своей арифметики пересчёта правка не вводит. Греп по добавленным строкам диффа:

```
$ cd frontend_vue && git diff -U0 src/services/mocks/orders.ts src/services/orderLines.ts \
    | grep "^+" | grep -vE "^\+\+\+" \
    | grep -nE "convertQuantity|perBase|\* *[0-9]{3,}|/ *[0-9]{3,}|warehouseToSaleFactor|factor"
нет ни одного вхождения
```

Всё, что добавлено по части единиц, — вызовы существующей пары:

```
$ cd frontend_vue && git diff -U0 src/services/mocks/orders.ts | grep "^+" \
    | grep -nE "batchQuantityInLineUnit|lineQuantityInBatchUnit|fifoShareInLineUnit|priceIn\(|toWarehouseQuantity|fromWarehouseQuantity"
12:+    ...fifoShareInLineUnit(a, unitId, measure),
23:+        quantity: lineQuantityInBatchUnit(allocation.quantity, item),
29:+      const quantity = lineQuantityInBatchUnit(allocation.quantity, item)
31:+        priceIn(
41:+        const held = batchQuantityInLineUnit(hold.quantity, item)
43:+          quantity: lineQuantityInBatchUnit(quantity, item),
51:+        const mine = batchQuantityInLineUnit(
57:+            quantity: lineQuantityInBatchUnit(quantity, item),
```

Округление на стороне партии оставлено складским: перевод делает `roundQuantity` сам внутри
`toWarehouseQuantity`, и `round2` поверх него нигде не надет.

Коды отказа не вводились и не переименовывались. Проверено грепом по обоим мокам:

```
$ cd frontend_vue && grep -noE "OFFCUT[A-Z_]*|RETURN_SPLITS_OFFCUT|BATCH_PICK_NOT_FOUND" \
    src/services/mocks/orders.ts src/services/mocks/warehouse.ts | sed 's/:[0-9]*:/ /' | sort -u
orders.ts BATCH_PICK_NOT_FOUND
orders.ts OFFCUTS_EXCEED_QUANTITY
orders.ts RETURN_SPLITS_OFFCUT
warehouse.ts OFFCUT_DIMENSION_MISSING
warehouse.ts OFFCUT_LINKED_TO_ORDER
warehouse.ts OFFCUT_NOT_AVAILABLE
warehouse.ts OFFCUT_NOT_FOUND
warehouse.ts OFFCUT_PIECES_NOT_INTEGER
warehouse.ts OFFCUT_PRODUCT_MISMATCH
warehouse.ts OFFCUT_SIZE_NOT_EXPRESSIBLE
warehouse.ts OFFCUT_STATUS_BY_MOVEMENT
```

(`OFFCUTS` в выводе склада — хвост существующего кода резки `CUTTING_NO_OFFCUTS`, который греп
отрезал по началу шаблона; `OFFCUT_STATUS_BY_MOVEMENT` — имя константы, а не код. Ни того, ни
другого правка не касалась.)

## Машинная приёмка

```
$ cd frontend_vue && npm run verify
Found 666 clones.
All matched files use Prettier code style!
[ссылки] документов 68 · ссылок 15314 · битых 1007
[контракт] сведено доменов: 17 · описано эндпоинтов: 176 из 176 · спроектировано впрок: 1
 Test Files  118 passed (118)
      Tests  1785 passed | 3 skipped (1788)
verify exit=0
```

```
$ cd frontend_vue && npm run test:audit
 Test Files  22 passed (22)
      Tests  97 passed (97)
audit exit=0
```

Ни один фаззер и ни одна репро-спека аудита заказов не упали, и ни один их инвариант не ослаблен:
файлы `order-audit-*` в диффе отсутствуют.

E2E в этой задаче не гонялся — так задано.

## Ссылки `файл:строка`

Новых ссылок с номерами строк задача не вводит: места в коде названы цитатами и именами функций.

Счёт битых снят резолвером подокументно, на одном дереве, ДО и ПОСЛЕ (базой служили сохранённые
копии `orders.ts` и `orderLines.ts`, затем файлы возвращены и сверены `diff` — «ВОССТАНОВЛЕНО БАЙТ
В БАЙТ»). Разошлись четыре документа:

| Документ | До | После | Что это |
|---|---|---|---|
| `roo-context/api/orders.md` | 75 | 88 | 13 дословных переездов |
| `roo-context/api/00-conventions.md` | 30 | 31 | 1 дословный переезд (`refuse(`) |
| `roo-context/api/services.md` | 21 | 20 | чужая ссылка случайно попала на строку с токеном |
| `plans/bugs/contract-sync-services-bugs.md` | 5 | 4 | то же |
| остальные 64 документа | — | — | 0 |

Правка удлинила `mocks/orders.ts` с 5266 до 5292 строк. Все пятнадцать новых битых ссылок —
**дословные переезды**: текст целевых строк не изменился ни одним символом. Проверено сравнением
окна ±4 строки вокруг каждой цели между базовой и новой версией файла:

```
5243 → 5269  (refuse)                      целевая строка True, окно ±4 True
4403 → 4429  (mockDeleteOrderPayment)      целевая строка True, окно ±4 True
2349 → 2360  (coverFromStock)              целевая строка True, окно ±4 True
2387 → 2398  (baseCurrencyOf)              целевая строка True, окно ±4 True
2421 → 2432  (mockUpdateOrderItem)         целевая строка True, окно ±4 True
2549 → 2560  (mockDeleteOrderItem)         целевая строка True, окно ±4 True
3552 → 3563  (mockCreateShipment)          целевая строка True, окно ±4 True
3565 → 3576  (ORDER_NOT_FOUND отгрузки)    целевая строка True, окно ±4 True
3675 → 3685  (writeMovement отгрузки)      блок 3675-3688 совпал дословно, вхождение одно
3706 → 3716  (mockCancelShipment)          целевая строка True, окно ±4 True
3712 → 3722  (ORDER_NOT_FOUND отмены)      целевая строка True, окно ±4 True
3750 → 3760  (mockCreateInvoice)           целевая строка True, окно ±4 True
3766 → 3776  (writeMovement отмены)        целевая строка True, окно ±4 True
4020 → 4035  (mockCreateReturn)            целевая строка True, окно ±4 True
```

Это ровно тот класс, который по условию задания правит контроллер; `refs_shift.py` я не запускал ни
с `--fix`, ни без.

**Ссылок, ведущих в текст, который я ИЗМЕНИЛ, не нашлось.** Проверено разбором, а не на глаз: из
диффа механически выписан список базовых строк, чей ТЕКСТ изменился или исчез —

```
orders.ts: 2328, 3623-3627, 3631-3635, 3659-3661, 3664-3674, 3811, 3818,
           3830, 3831, 4266, 4275, 4291
orderLines.ts: (пусто — правка только добавляет строки комментария)
```

— и по всем документам `roo-context/api`, `plans/api/audit`, `plans/bugs`, `plans/orders` найдены
ссылки, чей диапазон пересекает этот список. Нашлось две, обе внутри `plans/api/audit/orders.md`, и
обе уже были битыми до правки (ни одна не появляется в разнице битых): пункт про
`INVOICE_NEEDS_SHIPMENT` (его ссылка в `mocks/orders.ts` ведёт в комментарий про удержания) и пункт
про форму ответа отгрузки, где назван `clone(shipment)`. Счёт битых у `audit/orders.md` не
изменился (18 до, 18 после). Номера я здесь не повторяю: повтор чужого номера строки в моём журнале
резолвер читает как МОЮ ссылку и считает битой, потому что меряет её по файлу, который назван рядом.

## Документы контракта и аудита

**Не тронуты ни одной строкой** — потому что ни одно их утверждение правка не сделала ложной.
Прочитаны места, которые к ней ближе всего:

- `roo-context/api/orders.md`, `POST /api/orders/:id/items`: про единицу говорит только абзац о
  `batchPicks` («количество **в единице партии**, не строки: в единицу строки его переводит сервер
  одной границей `fromWarehouseQuantity`»). Про единицу доли ОБРЕЗКА контракт молчит — молчание
  правка ложным не делает. Фразы «доля обрезка не переводится» в документах нет: она жила
  комментарием в коде, и этот комментарий правка переписала;
- `roo-context/api/orders.md`, отгрузка и отмена: «движение пишется одно на партию», «движение по
  куску — против его родительской партии с заполненным `offcutId`, и металл партии второй раз не
  уходит», «снятие удержания идёт с тех же партий, что и списание», «отмена возвращает удержание —
  но только в пределах того, что сейчас реально свободно» — все четыре верны и после правки, и
  новая спека утверждает первые три прямо;
- `plans/orders/orders-backend-contract.md` §4.5 («Движение `sale` пишется против РОДИТЕЛЬСКОЙ
  партии… остаток партии при этом не меняется… кусок переходит в `sold`; отмена отгрузки возвращает
  его в `available`») — верно, случаи 3 и 4 спеки это и проверяют;
- `plans/orders/orders-backend-contract.md` §4.2 про `QUANTITY_SPLITS_OFFCUT` и `wholePieces`:
  отрезки теперь выражены в единице строки целиком, то есть утверждение «количество, попавшее
  строго внутрь отрезка, отклоняется» стало вернее, а не ложнее;
- `roo-context/api/warehouse.md`, `GET /offcuts/offers`: `material`, `batchUomId`, `unitCost`
  «приходят от родительской партии через `offcutAllocation`» — верно: `warehouse.ts` не тронут, и
  `offcutAllocation` по-прежнему отвечает в единице партии.

## Найдено по дороге, не чинилось

- **`AddOrderItemsModal.vue` подтягивает количество строки складским числом.** `toggleOffcut`
  считает `chosen = round2(Σ offer.material)` — сумму в единице ПАРТИИ — и поднимает до неё
  `item.quantity`, выраженное в единице ПРОДАЖИ (`unit: orderLineUnit(product.saleUomId)`). Пока
  `OFFCUTS_EXCEED_QUANTITY` на сервере сравнивал те же складские числа, диалог и сервер сходились; с
  этой задачи сервер сравнивает строчные, и у товара с коэффициентом диалог предложит количество
  меньше нужного, а сохранение откажет. **Сегодня дефект спящий, и это замер, а не предположение:**
  единственный сидовый товар, у которого продажа отличается от склада, — `prod-003`
  (`wh=uom-t sale=uom-kg f=1000`), он же единственный с `warehouseToSaleFactor ≠ 1`, и ни одного
  обрезка у него в сидах нет: все тринадцать сидовых кусков принадлежат `prod-021`, `prod-022`,
  `prod-004`, `prod-020`, `prod-009` и `prod-001`. Оба числа сняты зондом, а не глазами. Файл вне `outputs` этой задачи, и правка его — отдельное
  решение: у диалога нет снимка меры строки, то есть переводить ему нечем, и «что показывать» здесь
  продуктовый вопрос, а не арифметический.
- **`batch.uomId` и база снимка меры расходятся у `prod-021`/`prod-022`** — чужая находка, замер
  выше. Моя правка её не чинит и не обходит.
- **`reservedForLine` в `mockReserveOrder` и `mockCancelShipment` смешан по единицам** —
  припаркованная находка журнала `05bt`.

## Чего задача НЕ делает — поимённо

- **Лестница добора (`topUpLadder`) не тронута**: обрезков в ней не бывает вовсе —
  `mockFifoAllocation` ставит `offcutId: null` у каждой своей доли, то есть переводить там нечего;
  доли партий через границу провела принятая задача.
- **`mockGetOffcutOffers` и `mockOffcutAllocations` не тронуты**: предложение и разбор выбранных
  кусков по-прежнему отвечают в единице ПАРТИИ, и это сознательно — см. «Выбран ОДИН путь перевода»
  выше.
- **`domain/cutting.ts` не тронут**: `resolveOffcutMaterial` считает материал в единице партии, это
  его работа, и граница живёт не в нём.
- **Цена в единицу ЦЕНЫ товара (`priceUomId`) здесь не переводится**: граница этой задачи — только
  между единицей партии и единицей строки. Ловушка `prod-107` (цена через вес хлыста вместо веса
  одной единицы продажи) правки не касается: вес в переводе не участвует, путь считает `perBase`
  снимка.
- **Коды отказа не вводились и не переименовывались** — греп выше.
- **E2E не гонялся** — так задано.
