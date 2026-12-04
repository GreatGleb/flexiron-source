# 05cl — засев цены строки и цены партии в их собственных единицах

Звено задачи 5 плана этапа 1 (`roo_code/plans/orders/metal-trader-stage1-plan.md`, «мок заказов
И СКЛАДА»). Третий заход; в дереве от прошлых двух не было ни строки — начато с нуля.

Трогались два файла кода (`src/services/mocks/orders.ts`, `src/services/mocks/warehouse.ts`),
одна новая спека и четыре документа. Всё, что ниже, запускалось; вывод приведён фактический.

---

## 1. Что сделано

### 1.1 Цена каталога → единица СТРОКИ, одно место

`catalogueProducts` в `src/services/mocks/orders.ts`. Было `price: p.price as number`; стало —
`priceIn(catalogue, p.priceUomId ?? lineUomId, lineUomId, measureForProduct(p, conversions))`,
а при `null` остаётся прежнее число. Единица строки берётся не из второго правила, а из того же
выражения, каким снимается `unit`: `uomIdFromOrderLineUnit(orderLineUnit(p.saleUomId ?? p.warehouseUomId))`.
Своего деления нет, `warehouseToSaleFactor` и литерала `1000` в файле по-прежнему нет:

```
$ grep -n "warehouseToSaleFactor" frontend_vue/src/services/mocks/orders.ts frontend_vue/src/services/mocks/warehouse.ts
(пусто)
$ grep -nE "[^0-9]1000[^0-9]" frontend_vue/src/services/mocks/orders.ts frontend_vue/src/services/mocks/warehouse.ts
frontend_vue/src/services/mocks/orders.ts:3494:    // терять третий знак у тонн и метров. 1000 кг недостачи — это 1 т, но 1001,5 кг
frontend_vue/src/services/mocks/warehouse.ts:843:    // The money that arrived, spread over the unit the shelf keeps. 1000 kg at
$ grep -n "priceIn(" frontend_vue/src/services/mocks/orders.ts frontend_vue/src/services/mocks/warehouse.ts
frontend_vue/src/services/mocks/warehouse.ts:202:    priceIn(
frontend_vue/src/services/mocks/orders.ts:402:    const inLineUnit = priceIn(
frontend_vue/src/services/mocks/orders.ts:3873:        priceIn(
```
`warehouseToSaleFactor` нет ни в одном из двух файлов; оба вхождения `1000` — в комментариях про
округление и про закупку, к переводу цены отношения не имеют и до этой задачи стояли там же. Вызовов
`priceIn(` три: новый в `catalogueProducts`, новый в `_resolveBatchCost` и прежний в пересчёте
складских величин отгрузки. Перевод КАТАЛОЖНОЙ цены в единицу строки — один, в
`catalogueProducts`; в единицу партии — один, в `_resolveBatchCost`.

### 1.2 Ловушка «цена за единицу цены выводится через вес ОДНОЙ единицы продажи»

Замер на `prod-107` (арматура A500C 12 мм, хлыст 12 м, `weightPerWarehouseUnitKg: 0.888`,
`priceUomId: 'uom-t'`, `price: 1351.35`):

```
prod-107 catalogue 1351.35 perBase {"uom-m":1,"uom-mm":1000,"uom-kg":0.888,"uom-pcs":0.08333333333333333,"uom-t":0.000888}
per metre 1.1999988
```

Каталожная цифра — **1351,35 €/т**, полученная за метр — **1,1999988 €/м**. Умножение на длину
хлыста дало бы 14,4 €/м — числа, которого в каталоге нет. Мера знает вес ОДНОГО метра (0,888 кг),
и `priceIn` берёт именно его: `1351.35 × 0.000888 = 1.1999988`.

### 1.3 `priceUomId` у строк сида — правилом `mockAddOrderItem`

Оба места, где сид зовёт `buildItem`, теперь передают `product.priceUomId ?? null` и ничего больше:
генератор строк заказа (рядом с `measure: measureForProduct(fullProd, settings.conversions)`) и
добавочная строка сценария двух грузовиков. `order-batch-measure.spec.ts`, который закрепляет то же
правило у `mockAddOrderItem`, не правился:

```
$ git diff --stat -- frontend_vue/src/services/mocks/order-batch-measure.spec.ts
(пусто — файл не изменён)
```

### 1.4 Цена партии → единица ПАРТИИ

`_resolveBatchCost` в `src/services/mocks/warehouse.ts` сперва переводит каталожную цену в
`batch.uomId` тем же `priceIn` на `measureForProduct(product, _SEED_CONVERSIONS)`, и только потом
берёт долю 58–84 %. Конверсии снимаются один раз на загрузку модуля (`_SEED_CONVERSIONS`), а не на
каждую из 159 партий: `mockGetSettings()` отдаёт `structuredClone` всех настроек.

**Отступление от текста задания, намеренное и замеренное.** Задание говорит: «Перевести некуда
(`priceIn` вернула `null`) — партия остаётся с тем, что было». Сделано иначе: при `null` доля
берётся от **прежнего (непереведённого) числа**, как в `catalogueProducts`. Причина — замер, а не
вкус. Ранний выход сперва был написан и запущен:

```
$ npx vitest run --reporter=verbose src/services/mocks/order-seed-price-uom.spec.ts   (временный зонд)
batches-with-priced-product 98 no-translation 28 whb-001/prod-001 bUom=uom-kg whUom=uom-pcs | whb-002/prod-001 bUom=uom-kg whUom=uom-pcs | whb-019/prod-002 bUom=uom-m whUom=uom-pcs | ...
over200: 26 ORD-100/oi-1 prod-001 p=120.50000000000041 c=1.2 9942% | ... | ORD-085/oi-1682 prod-086 p=185000 c=9.5 1947268% | ...
below: 0
```

У **28 партий из 98** единица партии до меры товара не достаёт — это старый дефект самих данных
полки (партия в кг у товара, который хранится в штуках). Ранний выход вернул бы этим партиям
засеянные с потолка числа: лазер за 185 000,00 против себестоимости 9,50, наценка **1 947 268 %** —
ровно то, что комментарий над функцией называет причиной своего существования, и ровно то, что
запрещает критерий приёмки про потолок 200 %. С `?? price` тот же зонд даёт:

```
over200: 0
below: 0
```

Причина отступления записана и в самом коде, рядом с `??`.

---

## 2. Приёмка: `orders.spec.ts` до и после

**ДО правки** (`npx vitest run src/services/mocks/orders.spec.ts`, из `frontend_vue`):

```
 RUN  v4.1.10 /home/greatgleb/PycharmProjects/flexiron-source/frontend_vue

 Test Files  1 passed (1)
      Tests  203 passed (203)
   Start at  17:48:42
   Duration  2.16s (transform 1.10s, setup 0ms, import 1.40s, tests 641ms, environment 0ms)
```

**ПОСЛЕ правки:**

```
 RUN  v4.1.10 /home/greatgleb/PycharmProjects/flexiron-source/frontend_vue

 Test Files  1 passed (1)
      Tests  203 passed (203)
   Start at  18:13:06
   Duration  2.21s (transform 1.04s, setup 0ms, import 1.37s, tests 727ms, environment 0ms)
```

Ни один случай не покраснел — ни «sells above cost…», ни «carries a line in every state…», ни
спеки аудита, ни складские. Ни одно сидозависимое число править не пришлось: `test:audit` —
97 из 97 зелёных и до, и после.

---

## 3. Новая спека `src/services/mocks/order-seed-price-uom.spec.ts`

Пять случаев, все по ВСЕМ заказам мока (`mockGetOrders` страницей 1000 → `mockGetOrder`):

1. переведённая обратно цена строки совпадает с каталожной до четвёртого знака;
2. мера строки знает её собственную единицу;
3. `priceUomId` строки равен `product.priceUomId ?? null`;
4. ни одна строка не продаётся ниже себестоимости;
5. ни одна строка не показывает наценки больше 200 %.

Против утверждения, которое устраивает бездействие, в каждом случае стоит нижняя граница объёма:
строк с собственной единицей цены больше пяти и товаров среди них не меньше четырёх (их 11 и 6),
товарных строк больше ста (их 272). На пустом моке спека краснеет.

**Чем меряется «цена строки».** Хранимым числом, а не показанным. `item.unitPrice` домен
округляет до четвёртого знака и вычитает из него скидку; у арматуры четвёртый знак — это 0,06 €
на тонне, грубее порога 1e-4, который требует приёмка. Замер:
`unitPrice = 78`, а хранимое `manualUnitPrice = 77.99995870000001`; обратный перевод первого даёт
6660,9735 при каталожных 6660,97 (расхождение 0,0035), второго — 6660,97 ровно. Поэтому спека
читает `manualUnitPrice`, а у строки, которой цену назвали руками, — `unitCost × (1 + margin/100)`:
это та же развилка, что у `rawBasePrice` домена (не экспортирована; `calcLine` отдаёт её уже
округлённой `round4`). Такая строка в моке ровно одна — `ORD-100/oi-3`, её переоценивает сценарий
«цену назвал человек» (`round2(unitPrice * 0.92)` через `mockUpdateOrderItem`).

Фактическое расхождение по всем 11 строкам шести товаров: **наибольшее 4,28e-10** при пороге 1e-4.

Прогон:

```
$ npx vitest run src/services/mocks/order-seed-price-uom.spec.ts
 Test Files  1 passed (1)
      Tests  5 passed (5)
   Start at  18:10:47
   Duration  1.42s
```

---

## 4. Мутационный критерий

### (а) вернуть в `catalogueProducts` голое `price: p.price as number`

```
$ npx vitest run src/services/mocks/order-seed-price-uom.spec.ts
 ❯ src/services/mocks/order-seed-price-uom.spec.ts (5 tests | 3 failed) 125ms
 FAIL  … > переведённая обратно цена строки совпадает с каталожной до четвёртого знака
AssertionError: ORD-100/oi-3 prod-107: 1351.3499999999972 за m → 1521790.5405405373 за uom-t, в каталоге 1351.35
 FAIL  … > ни одна строка не продаётся ниже себестоимости
AssertionError: ORD-077/oi-1523 Aluminium Sheet 3mm 1200×2400: 6.2155 при 91.56
 FAIL  … > ни одна строка не показывает наценки больше 200 %
AssertionError: ORD-100/oi-3 Rebar A500C 12mm: наценка 133697 % (цена 1351.3499999999972, себестоимость 1.01)
      Tests  3 failed | 2 passed (5)
```

Правка откачена (`cp` сохранённой копии), спека снова `Tests  5 passed (5)`.

### (б) убрать перевод цены в `_resolveBatchCost` (`const inBatchUnit = price`)

```
$ npx vitest run src/services/mocks/order-seed-price-uom.spec.ts
 ❯ src/services/mocks/order-seed-price-uom.spec.ts (5 tests | 2 failed) 125ms
 FAIL  … > ни одна строка не продаётся ниже себестоимости
AssertionError: ORD-100/oi-3 Rebar A500C 12mm: 1.1999987998906674 при 1008.47
 FAIL  … > ни одна строка не показывает наценки больше 200 %
AssertionError: ORD-077/oi-1523 Aluminium Sheet 3mm 1200×2400: наценка 3599 % (цена 144.995184, себестоимость 3.92)
      Tests  2 failed | 3 passed (5)
```

Утверждение о потолке наценки краснеет, как и требует критерий. Правка откачена; `git status`
после отката показывает только два изменённых файла кода, оба — с нужной правкой.

---

## 5. Документы

Правка сдвинула строки обоих моков. Карта сдвига (замерена по `git diff -U0` и сверена
построчно с `git show HEAD:`):

| файл | старые строки | новые |
|---|---|---|
| `orders.ts` | 1–372 | без сдвига (366–372 переписаны) |
| | 373–520 | +25 |
| | 521–959 | +30 |
| | 960 и дальше | +34 |
| `warehouse.ts` | 1–59 | без сдвига (42 и 58 переписаны) |
| | 60–177 | +1 |
| | 178–179 | переписаны |
| | 180–196 | +29 |
| | 197 и дальше | +34 |

Ссылок, которые правка сделала ложными, — **144**. Из них **143** стоят на строках документа,
несущих однозначный путь к файлу, и их перенумеровывает контроллер. Одна — на строке с
неоднозначным хвостом `mocks/warehouse.ts` (подходит `src/mocks/warehouse.ts`,
`src/services/mocks/warehouse.ts` и `tests/e2e/mocks/warehouse.ts`), перенумератор такую молча не
трогает. Её и остальные места, до которых контроллер не дотянется, исправлены здесь:

1. `roo_code/roo-context/api/orders.md` — семь коротких ссылок на броски `ORDER_NOT_FOUND` стоят
   отдельной строкой без пути: `:1772, :2813, :3239, :3628, :3637, :3941, :4025` → `:1806, :2847,
   :3273, :3662, :3671, :3975, :4059` (+34 каждой; содержимое целевых строк сверено с `HEAD`
   построчно и совпало дословно).
2. `roo_code/plans/bugs/contract-sync-warehouse-bugs.md` — `mocks/warehouse.ts:474` → `:508`
   (`projectStockRow`, неоднозначный хвост).
3. `roo_code/roo-context/api/warehouse.md` — голые `:920-923` → `:954-957` и `:281-293` → `:315-327`
   на строках без пути.
4. `roo_code/plans/api/audit/warehouse.md` — голые `:1325-1336` → `:1359-1370` и `:281-293` →
   `:315-327` на строках без пути.
5. Пункт 11 «Демо-цены партий согласованы с каталогом» в обоих складских документах: он описывал
   функцию, которую правка изменила, и после правки был бы неполон. Теперь он говорит, что доля
   берётся от продажной цены, **переведённой в единицу партии** функцией `priceIn` на мере товара,
   и что при отсутствии пути доля берётся от прежнего числа. Диапазоны самой функции переехали не
   дословно (тело переписано), поэтому поправлены здесь: `:161-192` → `:162-221`,
   `:161-176` → `:162-177`, `:204-213` → `:238-247` (функция `_resolveBatchCost` сейчас занимает
   178–221, её комментарий — 162–177).

Ссылка на импорт `offcutAllocation` (`services/mocks/warehouse.ts:58`) правки не потребовала:
имя `measureForProduct` добавлено к тому же импорту, и токен `offcutAllocation` остался на строке
58. Проверено прямым чтением строки.

### Числа «было → стало»

`refs_shift.py` не запускался ни разу. Чтобы показать состояние, в котором документы окажутся
после перенумерации контроллера, сдвиг смоделирован скриптом в каталоге-черновике (сами документы
репозитория им не трогались): он двигает по карте выше только те ссылки, чья строка несёт
однозначный путь к изменённому моку. Базовая линия снята честно — временной подменой обоих моков
на версию `HEAD` с гарантированным восстановлением.

| документ | битых до правки | сейчас (до перенумерации) | после перенумерации (модель) |
|---|---|---|---|
| `roo-context/api/orders.md` | 73 | 96 | **73** |
| `roo-context/api/warehouse.md` | 67 | 81 | **67** |
| `plans/api/audit/warehouse.md` | 21 | 26 | **21** |
| `plans/api/audit/orders.md` | 17 | 20 | **17** |
| `plans/bugs/contract-sync-warehouse-bugs.md` | 8 | 11 | **8** |
| `plans/bugs/contract-sync-orders-bugs.md` | 12 | 12 | **12** |

Сравнение множеств, а не только сумм: в смоделированном состоянии нет ни одной битой ссылки,
которой не было бы в базовой линии (`comm -13` по парам «документ:строка» — пусто).

Машина утверждений на том же смоделированном состоянии:

```
$ python3 roo_code/workflows/doc_claims.py --root . <шесть документов, смоделированное состояние>
утверждений о кодах отказа, ставших ложью: 0
```

До перенумерации она печатает 41 — это те самые 143 ссылки, которые ждут контроллера.

---

## 6. Машинная приёмка

```
$ npm run verify            (из frontend_vue)
 Test Files  125 passed (125)
      Tests  1914 passed | 3 skipped (1917)
[ссылки] документов 68 · ссылок 15264 · битых 1071
[контракт] сведено доменов: 17 · описано эндпоинтов: 176 из 176 · спроектировано впрок: 1
```

Внутри — `typecheck` (`vue-tsc --noEmit`, пусто), `lint` (пусто), `dupes`, `format:check`
(`All matched files use Prettier code style!`), `test:unit`.

```
$ npm run test:audit        (из frontend_vue — task.checks)
 Test Files  22 passed (22)
      Tests  97 passed (97)
```

Контрольные прогоны контроллера (`npm run verify`, `task.checks`, проверка ссылок) исполнитель
не подменяет: приведённое выше — его собственные запуски, вердикт ставит контроллер.
