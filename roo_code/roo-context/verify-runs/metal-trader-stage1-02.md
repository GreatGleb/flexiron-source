# Задача 2 — типы и `domain/measure.ts` (этап 1 металлотрейдера)

Журнал задачи `stage1-02-types` плана `roo_code/plans/orders/metal-trader-stage1-plan.md`.
Ссылок вида `файл:строка` здесь нет намеренно: место в коде называется цитатой —
именем функции или токеном в бэктиках. Правки этой задачи сдвигают номера строк, и
любая такая ссылка умерла бы на первом же нажатии Save.

## Что изменилось

**`src/domain/measure.ts` — новый файл.** Объявлены два типа из §3 плана:
`LineMeasure` (`baseUomId`, `perBase`, `source`) и `MeasureProductInput`. Функций
пересчёта нет — их пишет задача 3 этапа. Модуль заведён первым потому, что эти
типы нужны уже сейчас: `OrderItem.measure` и `WarehouseBatch.actualWeightPerUnitKg`
без формы, к которой относятся, были бы половиной правила.

**`src/types/order.ts`.**

- `OrderLineAllocation` получил `pinned: boolean` (Р9). Поле **обязательное**, а не
  `?: boolean`: разбивку собирают несколько мест, и `undefined`, доехавшее до
  правила, переписало бы «выбрано руками» на «нет» молча.
- `OrderItem.weightPerUnitKg` удалён. Вместо него — `measure: LineMeasure | null`
  (Р3: снимок меры на момент создания строки) и `priceUomId: string | null` (Р1).
- `OrderItem.priceUomId` объявлен как `string | null`, хотя §3 плана пишет
  `string`. **Причина:** `null` здесь значит «единица цены совпадает с `unit`
  строки», то есть ровно нынешнее поведение. У существующих строк честного
  значения нет — единицы цены не существовало, никто её не выбирал. Подставка
  (`uom-pcs` у метра, `uom-kg` у штуки) была бы выдуманным продуктовым решением,
  к тому же вторым правилом рядом с уже существующим `null` у
  `product.priceUomId` (Р7), которое значит то же самое. Один `null` на две
  сущности — одна семантика, а не две.

**`src/types/product.ts`.** `Product` получил `priceUomId`, `pieceLengthM`,
`pieceAreaM2` (Р7, все — с `null` как честным «не задано»). `ProductListItem`
получил те же три плюс `weightPerWarehouseUnitKg` — модалке добавления он нужен
как мера строки. Поле `priceUomId` у `LinkedSupplier` не тронуто: это цена
поставщика, другая сущность.

**`src/types/warehouse.ts`.** `WarehouseBatch` получил `actualWeightPerUnitKg` и
`pieceLengthM`, оба `number | null`: замера не было — «не было» и есть отсутствие.
Добавлены `BatchOffer` и `BatchPick` (Р9) в форме §3. `free` и `heldByLine` не
выводятся клиентом из складской записи: их значение зависит от резервов ДРУГИХ
строк, и вывести их здесь значило бы завести вторую реализацию правила «что
свободно» (Л5).

**`src/types/settings.ts`.** `WeightBasis = 'theoretical' | 'actual'` — строковое
объединение, не `enum`. `GlobalConstants` получил `lowMarginPercent` и
`weightBasis` (Р8, П137 п. 7).

**Места, где константы конструируются целиком и потому дают 5 и `'theoretical'`:**

- `src/services/mocks/settings.ts` — `MOCK_SETTINGS.constants`;
- `src/composables/useSettings.ts` — `defaultSettings.constants`;
- `src/composables/useSettings.saveErrors.spec.ts` — мок `getConstants`.

Больше таких мест нет: остальные спеки, где встречается объект `constants`
(`useOrderCreate.spec.ts`, `useOrderCard.spec.ts`, `order-audit-*.spec.ts`),
мокают `useSettings()` через `vi.mock` целиком, а не типизированный
`GlobalConstants`; `strict` их не судит.

**`src/services/orderLines.ts` — правки «по следствию».** `OrderItemSeed` потерял
`weightPerUnitKg`, получил `measure?: LineMeasure | null` и
`priceUomId?: string | null`. `buildOrderItem` кладёт оба в строку (`null` по
умолчанию). Раскладка из одного `batchId` получает `pinned: false` — её взял FIFO.
`offcutAllocation` возвращает `pinned: true`: обрезок выбирают руками по
определению, в автоматический FIFO он не попадает.

**`src/services/mocks/orders.ts`.**

- `recalcOrder`: блок, суммировавший вес строк по `weightPerUnitKg`, убран
  целиком. Он никогда не срабатывал (у всех строк поле было `null`), поэтому
  `totalWeight` заказа остаётся тем, что в нём записано; производный вес по Р10 —
  задача 5.
- `validateLineEdit`: строка `weightPerUnitKg` убрана из `requireFiniteNumbers` —
  поля больше нет в `LineEditDelta`.
- `mockUpdateOrderItem`: строка `draft.weightPerUnitKg = ...` убрана.
- Четыре места, где раскладка конструируется, получили `pinned: false` —
  перечислены ниже.

**`src/services/mocks/warehouse.ts`.** `mockCreateBatch` даёт новой партии
`actualWeightPerUnitKg: null` и `pieceLengthM: null`: замера не было, длина —
номинал товара, а не замер партии.

## Где проставлен `pinned: false`

Список по файлам — «где» и «почему именно `false`»:

- `src/services/orderLines.ts` → `buildOrderItem`, раскладка из одного `batchId`:
  партия названа целиком, её взял FIFO.
- `src/services/mocks/orders.ts` → `generateOrders`, `.map` от
  `mockFifoAllocation`: очередь.
- `src/services/mocks/orders.ts` → `applyScenario` (сценарий ORD-009), `.map` от
  `fifo.allocations`: очередь.
- `src/services/mocks/orders.ts` → `coverFromStock`, `merged.push`: добор
  недостающего — FIFO по определению, выбор руками уже в `merged` со своей
  отметкой.
- `src/services/mocks/orders.ts` → `topUpLadder`, `.map` от `fifo.allocations`:
  лестница — предложение очереди, выбором руками станет только записанный
  `batchPicks` (Р9, задача 5).

Отдельно: `src/services/orderLines.ts` → `offcutAllocation` — здесь `pinned: true`,
потому что обрезок выбирают глазами.

В тестовых литералах раскладки `pinned: false` поставлен:
`src/services/orderLines.spec.ts` (хелпер `allocation`),
`src/services/mocks/orders.spec.ts` (проверка `ALLOCATIONS_NOT_ACCEPTED`),
`src/services/mocks/orders-refusals.spec.ts` (подмена `mockFifoAllocation`),
`src/services/mocks/order-audit-authority-1.spec.ts` (проверка «раскладка остаётся
складскими данными»).

## Тест, которого не было

`src/services/orderLines.spec.ts`, случай «carries the measure and the price unit
when they are given, and null otherwise»: `buildOrderItem` с переданной мерой
возвращает строку с этой самой мерой и с той же единицей цены; без них — оба поля
`null`. Инверсия — «заставить `buildOrderItem` всегда класть `measure: null`»:
случай краснеет, потому что первое утверждение сравнивает меру, а не её наличие.

## Чего эта задача не делает

- Функции пересчёта, снимок меры при добавлении строки и `withBatchActuals` —
  задача 3 и задача 5.
- Производный `Order.totalWeight` (Р10) — задача 5.
- Правка `useOrderCard.ts`, `AddOrderItemsModal.vue`, `useProducts.ts` под новые
  поля — задачи 7–12: типы объявлены, потребителей пока нет, `strict` молчит. В
  этом и была цель задачи 2 — добавить поля, не переписывая потребителей.

## Почин по возврату с приёмки

Контроллер вернул два красных прогона. Оба разобраны и починены — правки не
ослабляют ни одного существующего утверждения.

**`npm run verify` → `orderLines.spec.ts`, случай «records the batch it was taken
from when one is given».** Утверждение ожидало раскладку из одного `batchId` без
`pinned`, а `buildOrderItem` теперь проставляет `pinned: false` (обязательное поле
по Р9). Ожидание приведено в соответствие с типом — не ослаблено: число полей в
ожидании выросло, `pinned` в нём названо явным `false`, а второй ассерт
(`item.batchId`) не тронут.

**`npm run test:audit` → `order-audit-ledger-orphans.spec.ts`, случай «no shortage
on the buying list names an order that does not exist».** Красный был не от правки
этой задачи: три сидовые записи дефицита (`whd-002`, `whd-007`, `whd-020`) несли
заметки, начинающиеся со слова `Order` — «Order placed, delivery expected», «Order
placed with the supplier», «Order fulfilled». Формат, которым `recordShortage`
пишет ссылку на заказ, — `Order <orderId>`, и регулярка `^Order (.+)$` в пробе
приняла эти фразы за ссылки на заказы `fulfilled`, `placed, delivery expected`,
`placed with the supplier`. Заказов с такими id нет — проба справедливо краснела.

Чинилось **не тестом**, а источником совпадения: `deficitStore` в
`services/mocks/warehouse.ts` при загрузке переписывает три фразы в «Purchase
order …» — смысл сохранён, совпадение с форматом ссылки снято. Проба
`order-audit-ledger-orphans.spec.ts` не тронута и продолжает проверять свою
находку: удали строку или заказ — дефицит исчезает, а сидовые записи, которые
никогда не были на заказе, в списке остаются. Именно это от неё и требовалось.

Правило — то же, что у кодов отказа в §2 соглашений: одна строка не должна
содержать другую как префикс или как формат. Иначе одна и та же фраза читается
двумя способами, и первое чтение — ложное.

## Приёмка

`cd frontend_vue && npm run verify` и `npm run test:audit` запускаются
контроллером после ответа исполнителя — из песочницы недоступны. Это не
«пройдено», а «ожидает контроллера»: результатов прогона у исполнителя нет.
