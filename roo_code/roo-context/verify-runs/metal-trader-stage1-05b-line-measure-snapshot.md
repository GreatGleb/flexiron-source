# Этап 1 · Задача 5в (первая часть) — снимок меры строки (Р3)

Ветка: `feat/orders-stage1-units-margin-batches`. Дата: 2026-12-03.

## Что сделано

1. **Одна функция снимка — `measureForProduct`** в `frontend_vue/src/services/orderLines.ts`.
   Собирает `MeasureProductInput` из шести полей товара (`warehouseUomId`, `saleUomId`,
   `warehouseToSaleFactor`, `weightPerWarehouseUnitKg`, `pieceLengthM`, `pieceAreaM2`) и
   зовёт `productMeasure` из `@/domain/measure` со справочником пересчётов настроек.

   Своего умножения на `warehouseToSaleFactor` в функции нет: это ребро графа внутри
   `productMeasure`. Второй реализации снимка в проекте нет — вторая появилась бы у страницы
   создания заказа (Л5).

2. **Заглушка `const measure = null` убрана** из `mockAddOrderItem`. Строка получает снимок
   той же функцией
   от найденного товара и настроек `mockGetSettings()`. `priceUomId` не тронут; раскладка,
   себестоимость и удержания остались прежними — мера пока только хранится.

3. **Демо-заказы получили меру той же функцией.** Это отступление от буквы задания, и
   оно названо сознательно: задание говорит, что демо-засев идёт через `mockAddOrderItem`,
   но генератор сто строк собирает строки **напрямую** через `buildItem`, минуя эндпоинт.
   Снимок поэтому поставлен и там — иначе демо-заказ утверждал бы, что мера его строки
   неизвестна, когда товар её знает (Л4: мок — правда), и спека `orders.spec.ts`, которая
   сверяет меру каждой строки с её товаром, осталась бы красной при верном эндпоинте.
   Вторая точка — добавочная строка сценария `ORD-009` в `applyScenario` (id
   `oi-extra`): мера там снимается той же `measureForProduct`, иначе две строки одного
   товара в одном заказе несли бы разную меру.

## Кто читает `measure` сегодня

Фактически выполненные команды и их вывод — ниже. Первая отвечает на вопрос «кто вообще
зовёт домен», вторая — «кто трогает поле».

```
$ grep -rn "productMeasure" frontend_vue/src --include=*.ts | grep -v "\.spec\.ts"
```

Вывод: кроме объявления и комментариев в `domain/measure.ts`, имя встречается ровно в двух
местах — импорт в `services/orderLines.ts` и строка `return productMeasure(input, conversions)`
внутри `measureForProduct`. Не-спековый потребитель домена один, как и требуется критерием.

```
$ grep -rn "measure" frontend_vue/src --include=*.ts \
    | grep -v "src/domain/measure.ts" | grep -v "src/types/order.ts" \
    | grep -v "src/types/product.ts" | grep -v "src/services/orderLines.ts" \
    | grep -v "src/services/mocks/orders.ts"
```

Совпадения вне этих шести файлов — это i18n-подписи единиц (`Unit of measure`), локальная
переменная `measuredTotal` в `domain/cutting.ts`, слова «measured»/«measurement» в
комментариях (`documentNumbers.ts`, `useOrderCard.ts`, `types/warehouse.ts`) и спеки
домена. Ни одного чтения поля `measure` (вида `item.measure`, `line.measure`) среди них
нет.

Вывод: поле сегодня никто не читает. Это и есть «мера пока только хранится» из задания:
снимок заводят раньше, чем им пользуются (5б — правка строки, 6 — слой правки, 7+ —
таблица), и завести его задним числом значило бы выдумать меру строкам, созданным до неё.
Это не «мёртвое поле», а поле на входе, у которого ещё нет потребителя.

## Изменения в `orders.spec.ts`

Случай `invents no weight — the value stays hand-entered while products have none` утверждал
сразу две вещи: что вес заказа равен нулю и что мера строк пуста. Второе перестало быть
правдой по делу, а не по ошибке: снимок теперь снимается.

- утверждение `expect(order.totalWeight).toBe(0)` **оставлено дословно** — вес остаётся
  введённым руками, вывод производного веса — задача Р10;
- утверждение про пустую меру **вынесено в отдельный случай**
  `gives each line the measure of its own product, not one value for the store` и уточнено
  по правде:
  у товара без складской единицы — `null`, у товара с ней — `baseUomId` равен складской
  единице ИМЕННО ЭТОГО товара, `source === 'product'`, и строк с мерой в выборке больше
  нуля. Это конкретное значение, а не «что угодно», и не «просто непустое»:
  перепутанная единица продажи на месте складской ловится сравнением с товаром.

## Новая спека

`frontend_vue/src/services/mocks/order-line-measure.spec.ts` (3 случая):

- `prod-003` (склад — тонна, продажа — килограмм, коэффициент 1000): база снимка — `uom-t`,
  `perBase['uom-t'] = 1`, `perBase['uom-kg'] = 1000`, `source = 'product'`. Дополнительно
  проверяется, что снимок записан, а не подсчитан на вылете (повторное чтение заказа даёт
  ту же меру);
- `prod-004` (метры, продажа — штуки): две строки одного товара с разными единицами несут
  ОДНУ меру — снимок описывает товар, а не присланный клиентом `unit`;
- товар без складской единицы: `measureForProduct` возвращает `null` — именно `null`,
  не ноль и не пустой объект (проверяется тем же утверждением, что `not.toEqual({})`).

## Фактический вывод

```
$ cd frontend_vue && ./node_modules/.bin/vitest run \
    src/services/mocks/order-line-measure.spec.ts src/services/mocks/orders.spec.ts

 ✓ src/services/mocks/order-line-measure.spec.ts (3 tests)
 ✓ src/services/mocks/orders.spec.ts (203 tests)

 Test Files  2 passed (2)
      Tests  206 passed (206)
```

`npm run test:audit` — критерий приёмки задачи:

```
$ cd frontend_vue && npm run test:audit

 ✓ 22 файла

 Test Files  22 passed (22)
      Tests  97 passed (97)
```

## Инверсия (критерий «новая спека краснеет»)

Выполнена в самой функции снимка: `warehouseUomId` во входе меры подменён единицей
продажи — то есть ровно тот дефект, который спека обязана ловить (единица цены/строки
попадает на место складской).

```
$ cd frontend_vue && ./node_modules/.bin/vitest run src/services/mocks/order-line-measure.spec.ts

 ❯ src/services/mocks/order-line-measure.spec.ts (3 tests | 2 failed) 15ms
     × snapshots the stock unit as the base, with kilograms as a thousandth of a tonne 9ms
     × is null when there is nothing to convert — not zero and not an empty object 2ms

AssertionError: expected 'uom-kg' to be 'uom-t' // Object.is equality
Expected: "uom-t"
Received: "uom-kg"
 ❯ src/services/mocks/order-line-measure.spec.ts:34:32
```

```
$ cd frontend_vue && ./node_modules/.bin/vitest run src/services/mocks/orders.spec.ts

     × gives each line the measure of its own product, not one value for the store 11ms
     Tests  1 failed | 202 passed (203)
```

Три случая из шести по области (два в `order-line-measure.spec.ts`, один в `orders.spec.ts`)
краснеют на подменённой единице; после возврата строки — зелено снова.

Код возвращён в правильное состояние: `warehouseUomId: product.warehouseUomId`.

## Что задача НЕ делает

- Отказов по единицам (`UNIT_NOT_IN_CATALOG`, `UNIT_NOT_CONVERTIBLE`, `QUANTITY_NOT_WHOLE`)
  нет — это отдельная задача, названная в плане;
- `mockAddOrderItem` сверх снимка не меняется: раскладка, себестоимость, удержания — прежние;
- `totalWeight` не считается из меры — Р10;
- поле `measure` пока никто не читает: снимок хранится, чтобы правка товара после создания
  строки не переписывала прошлый документ.
