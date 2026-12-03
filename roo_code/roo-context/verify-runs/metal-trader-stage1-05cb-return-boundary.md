# Задача 5 плана `metal-trader-stage1-plan.md` — граница ВОЗВРАТА клиента (Р4)

Ветка: `auto/night-2026-12-03-2002`. Дата: 2026-12-04.
Задача: `stage1-05cb-return-boundary`. Принятые звенья цепочки до неё —
`05bt` (удержания), `05bw` (отгрузка), `05bx` (ссылки отгрузки), `05ca` (отмена отгрузки).

## Что сделано

Два файла кода и одна новая спека. `git diff --stat` на конец задачи:

```
 .../src/services/mocks/offcut-order-pick.spec.ts   | 13 +++++++
 frontend_vue/src/services/mocks/orders.ts          | 41 +++++++++++++++++++---
 2 files changed, 49 insertions(+), 5 deletions(-)
```

### `frontend_vue/src/services/mocks/orders.ts`, раздел `// ─── Returns ───`

**Одна строка решает задачу, остальное — комментарии и округление.** Бюджет возврата
переводится в единицу ПАРТИИ ровно один раз, в точке, где он заводится:

```
let left = lineQuantityInBatchUnit(request.quantity, item)
```

Было `let left = request.quantity` — количество в единице СТРОКИ, которое дальше сравнивалось
со ступеньками лестницы (`Math.min(rung.quantity, left)`) и с проверкой неделимости куска
(`rung.offcutId && rung.quantity > left`). Ступеньки строит `returnLadder` из движений `sale`,
а их единицу задала принятая задача `05bw` — единица ПАРТИИ. Для `prod-003` (склад — тонны,
продажа — килограммы) это значило, что возврат 100 кг искал на лестнице сто ТОНН.

**Складское округление вместо денежного.** Четыре места, где обе стороны выражены в единице
партии, перешли с `round2` на `roundQuantity` из `@/domain/quantity`: вычитание уже
возвращённого в `returnLadder` (`rung.quantity`, `left`) и набор ступеньки в `mockCreateReturn`
(`quantity`, `left`). У `prod-003` один килограмм — это 0,001 т, и `round2` записал бы ноль.
Это не украшение: замер инверсией ниже показывает, что с `round2` возврат 99 кг кладёт на
партию 0,1 — то есть СТО килограммов вместо девяноста девяти.

**Чего правка НЕ трогала.** В единице СТРОКИ остались и остаются `RETURN_EXCEEDS_SHIPPED`
(`request.quantity > returnable`), `item.returnedQuantity`, `planCorrections`, `mockPlanReturn`
и `quantity` строки документа возврата. Цена ступеньки (`unitCost` из `movement.unitPrice`) не
переводится: она уже за единицу партии, и движение возврата обязано нести ту же цену, по
которой товар ушёл.

**Второго пересчёта не заведено.** Греп по всему разделу `Returns` (строки 3835–4197 нового
файла — от заголовка `// ─── Returns ───` до следующего `// ─── Reservations ───`):

```
$ cd frontend_vue && awk 'NR>=3835 && NR<=4197' src/services/mocks/orders.ts \
    | grep -nE "convertQuantity|toWarehouseQuantity|fromWarehouseQuantity|perBase|\* *1000|/ *1000|warehouseToSaleFactor|factor"
нет ни одного вхождения
```

Пара границы в том же диапазоне — ровно один вызов:

```
$ cd frontend_vue && awk 'NR>=3835 && NR<=4197 {print NR": "$0}' src/services/mocks/orders.ts \
    | grep -E "batchQuantityInLineUnit|lineQuantityInBatchUnit"
4047:     let left = lineQuantityInBatchUnit(request.quantity, item)
```

И раскладка округлений в том же диапазоне — складское там, где единица партии, денежное там,
где строка и деньги:

```
3900:           rung.quantity = roundQuantity(rung.quantity - taken)
3901:           left = roundQuantity(left - taken)
3912:   return round2(item.returnedQuantity)
3955:     const room = round2(outstandingNetOf(order, invoice))
3957:     const take = round2(Math.min(left, room))
3958:     plans.push({ invoiceId: invoice.id, net: round2(-take) })
3959:     left = round2(left - take)
3981:       shipped: round2(item.shippedQuantity),
3983:       returnable: round2(item.shippedQuantity - returnedQuantityOf(item)),
4033:     const returnable = round2(item.shippedQuantity - returnedQuantityOf(item))
4064:       const quantity = roundQuantity(Math.min(rung.quantity, left))
4066:       left = roundQuantity(left - quantity)
4101:         quantity: round2(request.quantity),
4160:     item.returnedQuantity = round2(item.returnedQuantity + request.quantity)
```

### `frontend_vue/src/services/mocks/offcut-order-pick.spec.ts` — отбор куска под тест

Три теста этого файла покраснели от правки, и ни один из них — не о возврате в своей сути.
Разбор ниже, в разделе «Чужой дефект, на который наступила правка». Правка файла — одна:
`wholeOffer()` теперь берёт кусок только там, где единица партии совпадает с базой снимка меры
товара. Отбор идёт по ПРИЗНАКУ, а не по списку id. Это тот же приём, которым принятая задача
`05ca` отбирала кусок для своего случая 6.

## Чужой дефект, на который наступила правка

Товары `prod-021` и `prod-022` держат партии в килограммах, а складская единица товара
(`warehouseUomId`, она же база снимка меры) у них — метры. Пара границы
`lineQuantityInBatchUnit` / `batchQuantityInLineUnit` целится в базу СНИМКА, а материал куска
считает `resolveOffcutMaterial` по `batch.uomId`. Пока единицы совпадали (112 товаров сида из
114), разницы не было; на этих двух она есть, и она пришла не с моей правкой.

Замер зондом на коде ДО моей правки (временный файл в `src/services/mocks/`, удалён; в дереве
его нет):

```
партии prod-022: [["whb-010","uom-kg",801.4]]
раскладка строки (ед. СТРОКИ, кг): [["whb-010",null,5.000001]]
движения sale: [["whb-010","uom-kg",1.824818]]
партия whb-010: было 801.4 стало 799.575182 разница 1.8248179999999365
```

То есть отгрузка 5 кг снимает с килограммовой партии 1,82 — это остаток переписи на стороне
отгрузки (задача `05bw`), и журнал `05ca` его уже называл своими словами. Моя правка делает
возврат СИММЕТРИЧНЫМ этой отгрузке: вернётся ровно то, что ушло. Старый код возвращал на полку
5 при снятых 1,82 — то есть полный возврат оставлял партию богаче, чем она была.

Три покрасневших теста стояли ровно на этой паре товаров:

```
$ cd frontend_vue && npm run verify      # до правки отбора
 FAIL  offcut-order-pick.spec.ts > возврат строки, покрытой обрезком > бракованный возврат уносит кусок в утиль, а не кладёт его обратно на полку
ApiRequestError: RETURN_SPLITS_OFFCUT
 FAIL  offcut-order-pick.spec.ts > возврат строки, покрытой обрезком > годный возврат кладёт кусок обратно на полку целиком
ApiRequestError: RETURN_SPLITS_OFFCUT
 FAIL  offcut-order-pick.spec.ts > возврат строки, покрытой обрезком > частичный возврат смешанной строки берёт металл партии, а куска не трогает
AssertionError: expected 0.05 to be 0.15
      Tests  3 failed | 1771 passed | 3 skipped (1777)
```

Что здесь происходило: ступенька-КУСОК выражена в `batch.uomId` (кг), ступенька-ПАРТИЯ и
переведённый бюджет — в базе снимка (м). `rung.quantity > left` сравнивало килограммы с
метрами, кусок признавался неделимым-слишком-большим, и целый возврат куска отклонялся
`RETURN_SPLITS_OFFCUT`.

Ожидания я **не правил** — ни одно число в этих тестах не изменено. Изменён отбор куска: теперь
`wholeOffer()` пропускает товар, у которого `batch.uomId` не равен базе снимка. Признак
проверяется у товара и у партии, а не по именам `prod-021`/`prod-022`: товар, у которого
единицы сойдутся, вернётся в выборку сам. Подходящих форм в сиде пять, а не одна, так что отбор
не висит на единственной записи — замер зондом:

```
who-010 prod-022 batchUom=uom-kg base=uom-m material=0.3  годится=false
who-013 prod-021 batchUom=uom-kg base=uom-m material=2    годится=false
who-009 prod-021 batchUom=uom-kg base=uom-m material=1    годится=false
who-008 prod-021 batchUom=uom-kg base=uom-m material=0.5  годится=false
who-007 prod-021 batchUom=uom-kg base=uom-m material=3.15 годится=false
who-006 prod-004 batchUom=uom-m  base=uom-m  material=1.5 годится=true
who-012 prod-004 batchUom=uom-m  base=uom-m  material=3   годится=true
who-005 prod-020 batchUom=uom-m2 base=uom-pcs material=0.36 годится=false
who-004 prod-009 batchUom=uom-kg base=uom-kg material=1.26 годится=true
who-002 prod-009 batchUom=uom-kg base=uom-kg material=0.47 годится=true
who-003 prod-009 batchUom=uom-kg base=uom-kg material=5.83 годится=true
who-001 prod-001 batchUom=uom-kg base=uom-pcs material=2.36 годится=false
```

**Сам дефект не починен и чинить его здесь нельзя:** правильный ответ — чтобы `batch.uomId`
и база снимка меры у товара не расходились либо чтобы граница целилась в единицу партии, а не
в базу снимка. И то и другое — правка стороны отгрузки и, возможно, сида, то есть чужой объём.
Третьего пересчёта, который помирил бы килограммы куска с метрами партии прямо в возврате, я
не заводил: это ровно та вторая арифметика, которую Р4 запрещает.

## Новая спека

`frontend_vue/src/services/mocks/order-return-boundary.spec.ts`, пять случаев, тем же приёмом,
что `order-shipment-boundary.spec.ts`: своя партия под каждый случай через `mockCreateBatch` с
датой поступления раньше сидовых (и на год раньше с каждым следующим вызовом), единица партии
копируется у соседней партии товара, полка товара перед случаем обнуляется, проверки — по
ответу склада и по движениям, а не по полям строки.

1. **100 кг `prod-003` одной партией в тоннах, отгружено и возвращено целиком.** Остаток
   партии вернулся к 1 т, движение `return` несёт `0.1` и цену `1500`, `restored` —
   `[{ batchId, offcutId: null, quantity: 0.1 }]`, а `item.returnedQuantity` равен `100` и
   строка документа возврата — тоже `100`. Здесь же — равенство денег: `quantity × unitPrice`
   движения `return` совпадает до цента с тем же произведением движения `sale` и равно `150`.
2. **Два возврата по 50 кг подряд.** Каждый кладёт на партию `0.05`; после первого
   `mockPlanReturn` предлагает вернуть ещё 50 (единица строки), после второго строка из списка
   уходит вовсе, остаток партии равен исходной 1 т — **ровно один раз**, не 1,05 и не 1,9.
   Третий возврат отклоняется `RETURN_EXCEEDS_SHIPPED`, то есть по строчному счёту.
3. **99 кг, потом 1 кг.** Ступенька после первого возврата не стирается округлением: второй
   возврат кладёт `0.001`, остаток возвращается ровно к 1 т. Этот случай сторожит переход с
   `round2` на `roundQuantity` — см. вторую инверсию ниже.
4. **Брак.** `write-off` несёт то же складское число, что `return` (`[0.1, 1500]`), остаток
   партии после пары движений равен тому, что было до возврата, а `returnedQuantity` строки
   всё равно `100`.
5. **Штучный товар (множитель 1).** Товар отбирается по признаку (склад, продажа и партия в
   штуках), а не по id. Остаток 40 → 33 → 40, движение `return` — `[7, 12]`, `restored` — `7`,
   `returnedQuantity` — `7`. Ни одно число не изменилось.

## Прогоны и фактические выводы

Все выводы ниже сняты в этом рабочем дереве.

### Новая спека — зелёная

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-return-boundary.spec.ts
 Test Files  1 passed (1)
      Tests  5 passed (5)
exit=0
```

### Мутационное 1 (Л9): бюджет возвращён к прежнему виду

Сломано ровно то, что названо критерием: `let left = request.quantity` без перевода. `git stash`
запрещён, поэтому базой послужила сохранённая копия файла, а после прогона рабочая версия
восстановлена и сверена `diff` («ВОССТАНОВЛЕНО БАЙТ В БАЙТ»).

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-return-boundary.spec.ts
     × 100 кг prod-003 возвращаются как 0,1 т: движение складское, строка — строчная
     × два возврата по 50 кг подряд не удваивают приход на партию
     × брак: write-off несёт то же складское количество, и полка не меняется
ApiRequestError: RETURN_BATCH_NOT_FOUND
ApiRequestError: RETURN_BATCH_NOT_FOUND
ApiRequestError: RETURN_BATCH_NOT_FOUND
      Tests  3 failed | 1 passed (4)
exit=1
```

(Прогон снят до того, как в файл добавился случай 3 — отсюда «из 4».) Красный наступил, приёмка
инверсии пройдена (питфолл #71). Единственный оставшийся зелёным — штучный случай, и это не
слепота: у него множитель 1, он сторожит ОТСУТСТВИЕ перевода.

После возврата перевода:

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-return-boundary.spec.ts
 Test Files  1 passed (1)
      Tests  4 passed (4)
exit=0
```

### Мутационное 2 (Л9): складское округление возвращено к денежному

Сломано: оба `roundQuantity` в `returnLadder` и оба в `mockCreateReturn` заменены на `round2`.
Восстановление — тем же способом, с `diff` и «ВОССТАНОВЛЕНО БАЙТ В БАЙТ».

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-return-boundary.spec.ts
     × 99 кг, потом 1 кг: остаток ступеньки не стирается денежным округлением
AssertionError: expected [ { batchId: 'whb-103', …(2) } ] to deeply equal [ { batchId: 'whb-103', …(2) } ]
-     "quantity": 0.099,
+     "quantity": 0.1,
      Tests  1 failed | 4 passed (5)
exit=1
```

То есть с `round2` возврат 99 кг кладёт на партию сто килограммов. После возврата
`roundQuantity` — `Tests 5 passed (5)`, `exit=0`.

### `orders.spec.ts` и `order-audit-returns.spec.ts` — до и после правки

ДО правки (прогоны сняты на нетронутом дереве, до первой правки):

```
$ cd frontend_vue && npx vitest run src/services/mocks/orders.spec.ts
 Test Files  1 passed (1)
      Tests  203 passed (203)
exit=0

$ cd frontend_vue && npx vitest run --config vitest.audit.config.ts src/services/mocks/order-audit-returns.spec.ts
 Test Files  1 passed (1)
      Tests  18 passed (18)
exit=0
```

ПОСЛЕ правки:

```
$ cd frontend_vue && npx vitest run src/services/mocks/orders.spec.ts
 Test Files  1 passed (1)
      Tests  203 passed (203)

$ cd frontend_vue && npx vitest run --config vitest.audit.config.ts src/services/mocks/order-audit-returns.spec.ts
 Test Files  1 passed (1)
      Tests  18 passed (18)
```

203 и 18 и до, и после; ожиданий ни в одном из двух файлов задача не трогала —
`git status --porcelain` показывает оба неизменёнными. Цена продажи и себестоимость строки
остались в ОДНОЙ единице цены: цен задача не касалась ни одной строкой, в диффе только
количества и округления количеств.

### Демо-сид возврата не изменился

`buildShowcaseReturn` строит сидовый возврат через настоящий `mockCreateReturn`, то есть правка
могла его молча убить (функция глотает исключение). Замер зондом на обоих состояниях кода —
вывод совпал байт в байт:

```
заказов 100
с возвратами 1
ORD-011: [[{"lineId":"oi-200","quantity":1,"condition":"good","compensated":true,
  "restored":[{"batchId":"whb-032","offcutId":null,"quantity":1}]},
 {"lineId":"oi-201","quantity":1,"condition":"defective","compensated":false,
  "restored":[{"batchId":"whb-016","offcutId":null,"quantity":1}]}]]
```

### Машинная приёмка

```
$ cd frontend_vue && npm run verify
Found 664 clones.
All matched files use Prettier code style!
[ссылки] документов 68 · ссылок 15314 · битых 1000
[контракт] сведено доменов: 17 · описано эндпоинтов: 176 из 176 · спроектировано впрок: 1
 Test Files  116 passed (116)
      Tests  1774 passed | 3 skipped (1777)
verify exit=0
```

```
$ cd frontend_vue && npm run test:audit
 Test Files  22 passed (22)
      Tests  97 passed (97)
audit exit=0
```

Ни один фаззер и ни одна репро-спека аудита заказов не упали.

E2E в этой задаче не гонялся — так задано.

## Ссылки `файл:строка`

Новых ссылок с номерами строк задача не вводит: места в коде названы цитатами.

Счёт битых снят резолвером подокументно, на одном дереве, ДО и ПОСЛЕ (базой служила
сохранённая копия `orders.ts`, затем файл возвращён и сверен `diff`): **995 → 1000, +5**.
Правка удлинила `mocks/orders.ts` на 31 строку (5209 → 5240). Что именно разошлось — поимённо:

| Документ | До | После | Что переехало |
|---|---|---|---|
| `roo-context/api/orders.md` | 75 | 78 | `:3984` и `:4347` (дважды) |
| `roo-context/api/00-conventions.md` | 30 | 31 | `:5187` |
| `roo-context/api/finance.md` | 39 | 40 | `:5040-5082` |
| остальные 65 документов | — | — | 0 |

Все пять — **дословные переезды**: текст целевых строк не изменился ни одним символом, каждый
найден в новом файле ровно один раз:

```
export function mockCreateReturn(            3995
export function mockDeleteOrderPayment(      4378
export function orderReceivables(            5083
function refuse(message: string              5218
```

Это ровно тот класс, который по условию задания правит контроллер; `refs_shift.py` я не
запускал ни с `--fix`, ни без.

**Ссылок, ведущих в текст, который я ИЗМЕНИЛ, не нашлось.** Проверено разбором: все ссылки трёх
документов (`roo-context/api/orders.md`, `plans/orders/orders-backend-contract.md`,
`plans/api/audit/orders.md`) на `mocks/orders.ts` с номером внутри раздела `Returns` выписаны и
прочитаны; ни одна не целится в строку, которую правка переписала, а утверждения вокруг них —
«бракованная строка пишет два движения», «`shippedQuantity` не уменьшается», «удержание назад
не ставится», «каждая корректировка — отдельный `mockCreateInvoice`» — верны и после правки.
Про ЕДИНИЦЫ количеств возврата ни один из трёх документов не говорит ничего, поэтому
опровергнуть правкой было нечего. Единственное место контракта домена, которое к ним близко, —
§ «Возврат»: «`restored` — в какие партии и по сколько товар лёг, **зеркально `heldReleased`**
на отгрузке». После `05bw` `heldReleased` пишется в единице партии, и теперь `restored` ей
действительно зеркален; до этой задачи — не был.

## Чего задача НЕ делает — поимённо

- **Лестница добора (`topUpLadder`) осталась непереведённой.** Её код задача не трогала ни
  одной строкой — это видно по диффу: ни один хунк не попадает в диапазон этой функции
  (`function topUpLadder` стоит на 3141, самый ранний хунк правки — на 3857). Причина не в
  лени: добор живёт на стороне РАСКЛАДКИ строки, его числа сравниваются с `item.quantity`, и
  перевод там — отдельное решение со своим набором случаев; задание прямо вывело его за рамки.
- **Ветка обрезков в хватах (`mockReserveOrder`) осталась непереведённой.** Тоже не тронута
  диффом (раздел `Reservations` начинается на 4198, после последнего хунка на 4127). Хват на
  кусок ставится без перевода, и бюджет снятия, который делит с ним цикл, переводить нельзя
  по отдельности — это остаток переписи `05ar`, который журналы `05bt` и `05ca` уже называют.
- **`mockPlanReturn` перевода не требует, и это проверено чтением.** Он собирает
  `ReturnableLine` из `item.unit`, `item.shippedQuantity` и `returnedQuantityOf(item)` — все три
  поля строки заказа, то есть единица СТРОКИ, — и отдаёт их вместе с `unit` той же строки.
  Складских величин он не читает вовсе: ни `batchById`, ни `mockGetMovementsFor`, ни
  `returnLadder` в нём не вызываются. Переводить в нём нечего.
- **`planCorrections` перевода не требует, и это тоже проверено чтением.** Он считает деньги:
  `billableLineNet(item, alreadyReturned, quantity)` → `shippedLineNet` →
  `calcLine({ ...toPricingLine(line), quantity })`. То есть количество подставляется в
  ПРАЙСИНГОВУЮ строку, где цена и себестоимость выражены за единицу СТРОКИ (решение Р1,
  § «Строка заказа» контракта домена). Перевод количества в единицу партии здесь дал бы деньги
  за тонну на вопрос о килограммах.
- **Цена ступеньки не переводится** — она уже за единицу партии, и движение возврата обязано
  нести ту же цену, по которой товар ушёл. Случай 1 спеки это и утверждает равенством
  произведений.
- **Цена в единицу ЦЕНЫ товара (`priceUomId`) здесь не переводится** — граница этой задачи
  только между единицей партии и единицей строки.
- **Коды отказа не вводились и не переименовывались.** `RETURN_BATCH_NOT_FOUND`,
  `RETURN_SPLITS_OFFCUT`, `RETURN_EXCEEDS_SHIPPED` остались с прежним смыслом; новых кодов в
  диффе нет.
- **Документы контракта и аудита не тронуты ни одной строкой**: ни `roo-context/api/orders.md`,
  ни `plans/orders/orders-backend-contract.md`, ни `plans/api/audit/orders.md`.
  `git status --porcelain` на конец задачи:

```
 M frontend_vue/src/services/mocks/offcut-order-pick.spec.ts
 M frontend_vue/src/services/mocks/orders.ts
?? frontend_vue/src/services/mocks/order-return-boundary.spec.ts
```

(плюс этот журнал.)

## Найдено по дороге, не чинилось

- **`batch.uomId` и база снимка меры расходятся у `prod-021` и `prod-022`** — замер приведён
  выше. Следствие на стороне отгрузки: 5 кг строки снимают с килограммовой партии 1,824818.
  Возврат после этой задачи зеркален отгрузке, то есть пара «уехало — вернулось» сходится в
  ноль и на этих товарах; неверна при этом ОБА раза одна и та же величина. Чинить надо там,
  где она рождается (сид партий либо цель перевода в `lineQuantityInBatchUnit`), а не в
  возврате.
- **Материал куска считается в `batch.uomId`, а доля партии — в базе снимка.** Пока эти
  единицы совпадают, ветка обрезков в лестнице возврата работает; как только разойдутся,
  `rung.offcutId && rung.quantity > left` сравнивает разные единицы. Это та же самая находка,
  вид сбоку, и тот же владелец.
