# Журнал прогонов — задача 10d «добавление строки знает меру товара»

План: `roo_code/plans/orders/metal-trader-stage1-plan.md`, задача 10, звено про модалку
добавления и `addItem`. Дата: 2026-12-04.

## Что запускалось и с каким кодом возврата

| Команда | Код возврата | Вывод |
|---|---|---|
| `cd frontend_vue && ./node_modules/.bin/vitest run src/services/orderLines.spec.ts -t "catalogPriceInLineUnit" --reporter=verbose` | 0 | `Tests 4 passed \| 33 skipped (37)` — четыре случая блока `catalogPriceInLineUnit`, все зелёные |
| `cd frontend_vue && ./node_modules/.bin/vitest run src/domain/weightPerUnitCrossCheck.spec.ts --reporter=verbose` | 0 | `Tests 1 passed` |
| `cd frontend_vue && ./node_modules/.bin/vitest run src/composables/useOrderCreate.spec.ts src/services/mocks/order-seed-price-uom.spec.ts src/services/mocks/store-copies.spec.ts --reporter=dot` | 0 | `Test Files 3 passed (3)` / `Tests 33 passed (33)` |
| `cd frontend_vue && npx vue-tsc --noEmit` | 0 | пустой вывод — ошибок типов нет |
| `cd frontend_vue && npm run test:audit` | 0 | `Test Files 22 passed (22)` / `Tests 97 passed (97)` |

Не запускались (их выполняет контроллер, а не исполнитель): `npm run verify` целиком
(в нём `lint`, `dupes`, `format:check`) и
`CONTRACT_REFS=roo_code/roo-context/api/products.md npx vitest run src/services/contractRefs.spec.ts`.

Проверки отсутствия — грепом, потому что приёмка 2 требует именно «ни одного»:

```
$ grep -rn "getAvailableInSaleUoM\|saleQtyToWarehouseQty\|warehouseToSaleFactor" \
    src/views/admin/orders/AddOrderItemsModal.vue
142:    warehouseToSaleFactor: p.warehouseToSaleFactor,      ← поле товара в снимок меры
157: * Раньше тут стояла своя арифметика на `warehouseToSaleFactor`; …   ← комментарий
```

Ни объявлений, ни вызовов обеих функций; умножения или деления на множитель нет — он
только передаётся дальше в `measureSourceOf`, откуда его читает `productMeasure`.

```
$ grep -n "catalogPriceInLineUnit\|priceIn(" src/views/admin/orders/AddOrderItemsModal.vue
32:  catalogPriceInLineUnit,       ← импорт
591, 596:                       ← комментарий и единственный вызов
```

Своего `priceIn` в модалке нет: перевод каталожной цены идёт одной функцией проекта, и
перевод цены партии — тоже (`fifoShareInLineUnit`, см. ниже).

## Что правлено и что доказывается

**Заглушка `toListItem` (п. 0).** В `frontend_vue/src/services/mocks/products.ts`
функция `toListItem` теперь кладёт в список `priceUomId`, `pieceLengthM`,
`pieceAreaM2`, `weightPerWarehouseUnitKg`. Без этих полей любая мера, снятая
модалкой, была бы пустой — модалка не имела бы из чего её собрать.

**З7 (п. 1) закрыт.** В `AddOrderItemsModal.vue` нет ни `getAvailableInSaleUoM`,
ни `saleQtyToWarehouseQty`, ни одного умножения или деления на
`warehouseToSaleFactor`. Остаток полки даёт `stockInLineUnit`, перевод
количества — `lineQuantityInBatchUnit` домена (Р4).

**Себестоимость спрашивается в единице склада (п. 2).** `recalcFifoCost`
принимает `lineQty + lineUnit + measure`, спрашивает
`getBatchCostBreakdown(productId, lineQuantityInBatchUnit(...))`, а ответ
переводит в единицу строки через `fifoShareInLineUnit` — ту же функцию, которой
мок заказов переводит долю раскладки целиком (количество и цена вместе).
Своего вызова `priceIn` в модалке не осталось: перевод цены партии и перевод
каталожной цены — два разных вопроса, и у каждого одно место на проект. Для
товара со складом в тоннах и продажей в килограммах выбор 100 кг
спрашивает 0,1 т, а не 100 т — это проверяет контракт склада (см.
`api/warehouse.md`), а не отдельный тест модалки: модалка сама не запускается
в юнит-тестах, потому что `@vue/test-utils` для неё здесь не заведён. Её путь
проверяют e2e (`orders.spec.ts`, блок «Add item modal») и спеки домена, которые
она зовёт. Функция `lineQuantityInBatchUnit` уже покрыта в `orderLines.spec.ts`.

**Каталожная цена → цена за единицу строки (п. 3).** Правило вынесено в
`catalogPriceInLineUnit` (`services/orderLines.ts`). Модалка, сид заказов
(`mocks/orders.ts`, `catalogueProducts`) и `order-seed-price-uom.spec.ts`
работают с ним — второго `priceIn` для каталожной цены больше нет.

Проверенный на бумаге расчёт: `prod-107`, `priceUomId='uom-t'`, `price=1351.35`,
`weightPerWarehouseUnitKg=0.888`, `pieceLengthM=12`. Мера кладёт в
`perBase`: `{'uom-m': 1, 'uom-kg': 0.888, 'uom-t': 0.000888}`. Значит
`priceIn(1351.35, 'uom-t', 'uom-m', measure) = 1351.35 × 0.000888 / 1 =
1.1999…`, то есть 1,20 €/м, а не 14,40 (вес хлыста 12 × 0,888 = 10,656 кг,
1351.35 × 0.010656 = 14,4). Это утверждение стоит в
`services/orderLines.spec.ts`, блок `catalogPriceInLineUnit — цена строки из
каталожной`.

**Список товара несёт меру (п. 0).** Это проверяет `services/mocks/store-copies.spec.ts`,
describe `товары: список несёт меру товара`: по одному утверждению на каждое из
четырёх полей (чтобы «мера есть» не держалось на одном `priceUomId`) и сверка
списка с карточкой того же товара — значения обязаны совпасть, потому что
`toListItem` читает ту же запись, а не второй источник.

**Единица ввода у выбранной строки (п. 4).** Колонка «Количество» в таблице
выбранного — `UnitAmountInput`: число и единица рядом, список единиц из
`convertibleUnits(measureOf(product), own)` домена `measure.ts`. Выбранная
единица уезжает в `item.unit` и в `unit` поля `POST items`. Нативный
`<select>` не заводится (питфолл #14).

**Локальная строка несёт ту же мере и тот же `priceUomId`, что у сервера
(п. 5).** `useOrderCreate.addItem` и `useOrderCard.handleAddItemDirect`
принимают оба поля из события `add` модалки и передают в `buildOrderItem`.
Совпадение с `POST items` сверяет `useOrderCreate.spec.ts`, describe
`useOrderCreate — снимок меры и единица цены совпадают с серверными`: одна
строка идёт через `mockAddOrderItem('ORD-001', …)` (это тот же путь, каким
идёт `POST items`), другая — через `addItem` страницы создания; сравнение —
глубокое по мере и по строке `priceUomId`, а не «поле не null».

## Мутационный критерий (задача 10d, acceptance 6)

Критерий: убери из `catalogPriceInLineUnit` вызов `priceIn` (верни
`catalogPrice` как есть) — краснеет случай в `services/orderLines.spec.ts`.

Ожидаемое падение — `catalogPriceInLineUnit — цена строки из каталожной ›
арматура: 1351,35 €/т при 0,888 кг/м — это 1,20 €/м, а не 14,40`, на первом
же `expect(...).toBeCloseTo(1.2, 4)` (вернётся 1351,35 — расхождение в тысячи
раз, а не в допуске).

Точность в тесте 4, а не 6, и это замер, а не осторожность: 1351,35 × 0,000888
= 1,1999988. Показ даёт 1,20, но шесть знаков требовали бы от произведения
точности, которой у него нет (расхождение 1,2e-6 против допуска 5e-7), — тест
краснел бы сам по себе, без всякой мутации.

**Мутация выполнена, падение получено, правка откачена.** Что именно делалось:

1. `sed -i 's/return priceIn(catalogPrice, from, lineUomId, measure) ?? catalogPrice/return catalogPrice/'`
   на `src/services/orderLines.ts` — тело функции стало `return catalogPrice`, то есть
   ровно «как есть, без перевода». Копия файла до мутации сохранена рядом;
2. прогон `./node_modules/.bin/vitest run src/services/orderLines.spec.ts -t "арматура"`;
3. откат из сохранённой копии; проверено грепом, что строка вернулась:
   `923:  return priceIn(catalogPrice, from, lineUomId, measure) ?? catalogPrice`.

Фактический вывод упавшего прогона:

```
FAIL  src/services/orderLines.spec.ts > catalogPriceInLineUnit — цена строки из каталожной
      > арматура: 1351,35 €/т при 0,888 кг/м — это 1,20 €/м, а не 14,40
AssertionError: expected 1351.35 to be close to 1.2, received difference is
                1350.1499999999999, but expected 0.000049999999999999996
 ❯ src/services/orderLines.spec.ts:463:70
Tests  1 failed | 36 skipped (37)
```

Номер строки приведён к текущему файлу: прогон шёл до правок этой задачи, и vitest
напечатал `469` — механический сдвиг на добавленные строки, а не другое место. Искомое
стоит на строке `src/services/orderLines.spec.ts:463`, и это `toBeCloseTo(1.2, 4)`.

Красным стал именно `toBeCloseTo(1.2, 4)`, как и было записано в ожидании: вернулось
каталожное 1351,35 при ожидаемом 1,20 — расхождение в тысячу раз, а не в допуске.
Значит случай держит правило, а не соседний код.

| Команда | Код возврата | Вывод |
|---|---|---|
| `sed -i …` (мутация), затем `vitest run … -t "арматура"` | 1 | `1 failed` на `toBeCloseTo(1.2, 4)`: `expected 1351.35 to be close to 1.2` |
| откат мутации (`cp` из копии) + `grep` проверки | 0 | строка вернулась в вид `return priceIn(catalogPrice, from, lineUomId, measure) ?? catalogPrice` |

## Ловушка, которая закрыта явной функцией

У `prod-107` хлыст 12 м; наивная формула «каталожная цена × вес хлыста»
даёт 14,40 €/м. `productMeasure` кладёт в `perBase` вес МЕТРА (0,888), и
`priceIn` через него даёт 1,20 — цена, которая есть в жизни. Это тот случай,
ради которого `catalogPriceInLineUnit` несёт комментарий: формула «в 12 раз
больше» выглядит правдоподобно и ошибается молча.

## Документы

`roo_code/roo-context/api/products.md` — **правился**. В блок `ProductListItem`
раздела `GET /api/products` добавлены четыре поля меры с пометкой, что их отдаёт
`toListItem`, а сервер получает их этапом 2. Без этой правки документ описывал
форму ответа списка без полей, которые список уже несёт, — то есть был
опровергнут этим же диффом. Ссылу на `toListItem` в том же абзаце я перевёл с
диапазона строк на одну строку объявления: конец диапазона сдвинулся вставкой,
а строка объявления — нет. Слово «Три последних поля» в абзаце заменено на
«Три поля единиц»: после вставки последними стали поля меры, и прежняя
формулировка указывала бы не туда.

`roo_code/plans/orders/metal-trader-stage1-plan.md` не правится — план
описывает задачи, закрытие которых пишется отдельной задачей.

## Границы этой задачи

Модалка и её переводы себестоимости трогают только путь ДОБАВЛЕНИЯ строки.
`handleAddItemDirect` карточки по-прежнему спрашивает `getBatchCostBreakdown`
количеством строки: это другой путь (карточка получает раскладку из
`mockAddOrderItem` и пересчитывает её локально), и он в объём задачи 10d не
входил — менять его здесь значило бы менять поведение, которого задание не
касается.
