# Задача 5а: перепись границы единиц (Р4)

Подготовка к правкам границы «строка заказа ↔ партия». Правок кода задача не делает: здесь только
перепись мест, где количество строки встречается с количеством партии, и решение по каждому месту —
нужен ли перевод через `toWarehouseQuantity` / `fromWarehouseQuantity` из `domain/measure.ts`.

Стороны названы по Р4 плана этапа 1:
- **сторона строки** — количество в единице строки заказа: сама `quantity` строки, `shippedQuantity`,
  `allocations[].quantity`, количества строк отгрузки и возврата;
- **сторона партии** — количество в единице партии: остаток на партии, удержание на партии, движение
  склада, дефицит как складская запись.

Место опознаётся по имени функции и цитате строки, а не по номеру строки в файле: номера уедут от
первой же правки.

---

## 1. Мок заказов — `frontend_vue/src/services/mocks/orders.ts`

Команда и её фактический вывод в этом прогоне:

```
$ grep -c "allocations\|heldReleased\|restored" frontend_vue/src/services/mocks/orders.ts
39
```

То же самое вторым способом, чтобы число не держалось на одной форме записи:

```
$ grep -n "allocations\|heldReleased\|restored" frontend_vue/src/services/mocks/orders.ts | wc -l
39
```

Отсюда **39** — число найденных мест и ровно столько строк данных в таблице ниже. Шапка и
разделитель строками данных не считаются, поэтому пересчёт числа строк таблицы обязан дать то же
число, что печатает `grep -c`.

| Место (функция) | Цитата строки | Сторона | Какой факт описывает |
|---|---|---|---|
| `recalcOrder` | `const allocated = round2(item.allocations.reduce((sum, a) => sum + a.quantity, 0))` | сторона строки | Сумма раскладки строки сверяется с `item.quantity` — количество строки заказа против количества строки, обе стороны в единице строки. |
| `generateOrders` | `allocations: fromStock` | сторона строки | Поле раскладки строки при её сборке из сида — это количество строки заказа, записанное в строку. |
| `generateOrders` | `? fifo.allocations.map((a) => ({` | сторона партии | Источник значений — FIFO по партиям, то есть количества, взятые с партий и переносимые в раскладку строки. |
| `applyScenario` | `first.allocations = []` | сторона строки | Очистка раскладки строки в сценарии «себестоимость введена вручную»: снимается покрытие строки. |
| `applyScenario` | `const canShip = order.items.filter((i) => i.allocations.length > 0)` | сторона строки | Отбор строк, у которых есть раскладка; читается только непустота, количества не сравниваются. |
| `applyScenario` | `if (fifo.allocations.length === 0) return` | сторона партии | Проверка, что FIFO смог что-то взять с партий; это ответ склада о свободном металле. |
| `applyScenario` | `allocations: fifo.allocations.map((a) => ({` | сторона партии | Запись в раскладку строки значений, взятых FIFO с партий. |
| `registerOffcutClaimLookup` (колбэк) | `for (const allocation of item.allocations) {` | сторона строки | Читает раскладку строки, чтобы назвать занятые куски; участвует только `offcutId`, количества не сравниваются. |
| `publicOrder` | `Everything else §5 asks for` | сторона строки | Комментарий о том, какие поля строки отдаются клиенту; сам он количества не описывает. |
| `validateLineEdit` | `const { allocations: stated } = delta` | сторона строки | Присланная клиентом раскладка строки перехватывается, чтобы отказать в её приёме. |
| `mockAddOrderItem` | `allocations: chosen,` | сторона партии | Значением поля становится ответ склада (`mockOffcutAllocations`); его `quantity` считает `offcutAllocation` через `resolveOffcutMaterial(offcut, batch.uomId)` — это МАТЕРИАЛ куска в единице ПАРТИИ, а не количество строки. |
| `mockAddOrderItem` | `allocations: data.batchId ? undefined : covered.allocations,` | сторона строки | Раскладка, собранная `coverFromStock`, записывается в новую строку заказа. |
| `mockSplitOrderItem` | `const allocations = splitAllocations(item.allocations, shippedQuantity)` | сторона строки | Раскладка строки делится по отгруженному количеству; и количество, и раскладка — в единице строки. |
| `mockSplitOrderItem` | `const shipped: OrderItem = { ...item, allocations: allocations.shipped }` | сторона строки | Отгруженная половина строки уносит свою часть раскладки строки. |
| `mockSplitOrderItem` | `allocations: allocations.remainder,` | сторона строки | Остаток строки получает остаток раскладки строки. |
| `topUpAllocation` | `const before = round2(item.allocations.reduce((sum, a) => sum + a.quantity, 0))` | сторона строки | Сколько строка покрыта до добора — сумма раскладки строки. |
| `topUpAllocation` | `item.allocations = covered.allocations` | сторона строки | Раскладка строки заменяется новой; источник — `coverFromStock`, где и происходит встреча сторон. |
| `topUpAllocation` | `const after = round2(item.allocations.reduce((sum, a) => sum + a.quantity, 0))` | сторона строки | Покрытие строки после добора — снова количество строки. |
| `claimedByLine` | `allocations: OrderLineAllocation[],` | сторона строки | Параметр — раскладка строки; её количества берутся как заявка строки на партии. |
| `claimedByLine` | `for (const a of splitAllocations(allocations, shippedQuantity).remainder) {` | сторона строки | Из раскладки строки берётся неотгруженная часть — заявка строки по партиям. |
| `topUpLadder` | `claimed: claimedByLine(item.allocations, item.shippedQuantity),` | сторона строки | Заявка строки передаётся в FIFO, чтобы он не отдал ей то, на чём она уже стоит. |
| `topUpLadder` | `return fifo.allocations.map((a) => ({` | сторона партии | Ответ FIFO — количества с партий, которые становятся лестницей добора. |
| `coverFromStock` | `allocations: OrderLineAllocation[]` | сторона строки | Тип параметра — раскладка строки, с которой начинается покрытие. |
| `coverFromStock` | `): { allocations: OrderLineAllocation[]; unitCost: number; costSource: CostSource } {` | сторона строки | Тип результата — раскладка строки и её себестоимость. |
| `coverFromStock` | `const merged = line.allocations.map((a) => ({ ...a }))` | сторона строки | Копия уже имеющейся раскладки строки — та часть, что строка держит. |
| `coverFromStock` | `for (const a of fifo.allocations) {` | сторона партии | Недостающее добирается из ответа FIFO, то есть количествами, взятыми с партий. |
| `coverFromStock` | `return { allocations: merged, unitCost: unitCost === 0 ? 0 : weighted, costSource }` | сторона строки | Возврат раскладки строки с её себестоимостью. |
| `syncShortages` | `const gap = round2(item.quantity - item.allocations.reduce((sum, a) => sum + a.quantity, 0))` | сторона партии | Разница между количеством строки и её покрытием становится дефицитом — складской записью; здесь количество строки переходит на сторону склада. |
| `planShipment` | `const unshipped = splitAllocations(item.allocations, item.shippedQuantity).remainder` | сторона строки | Неотгруженная часть раскладки строки — то, из чего планируется списание. |
| `unshippedPieceRanges` | `return wholePieceRanges(splitAllocations(item.allocations, item.shippedQuantity).remainder)` | сторона строки | Куски в неотгруженной части строки, выраженные в количестве строки. |
| `mockCreateShipment` | `Field by field, and` | сторона строки | Комментарий о том, что поля строки отгрузки собираются по одному; количества не описывает. |
| `mockCreateShipment` | `lines: data.lines.map((l) => ({ lineId: l.lineId, quantity: l.quantity, heldReleased: null })),` | сторона строки | Строка отгрузки получает количество в единице строки заказа. |
| `mockCreateShipment` | `shipLine.heldReleased = released.length > 0 ? released : null` | сторона партии | Запоминается, сколько хвата снято и с каких партий — это количества партии. |
| `mockCancelShipment` | `if (!item || !shipLine.heldReleased) continue` | сторона партии | Проверка, что отгрузка вообще снимала хват на партиях; количества не сравниваются. |
| `mockCancelShipment` | `for (const hold of shipLine.heldReleased) {` | сторона партии | Перебор снятых хватов на партиях, чтобы поставить их обратно. |
| `returnLadder` | `if (line.lineId !== item.id || !line.restored) continue` | сторона партии | Проверка, что возврат что-то вернул на партии; количества не сравниваются. |
| `returnLadder` | `for (const hold of line.restored) {` | сторона партии | Вычитание ранее возвращённого из ступеней лестницы — и то, и другое количества партии. |
| `mockCreateReturn` | `restored:` | сторона партии | Поле строки возврата, в которое кладутся размещения на партиях. |
| `mockReserveOrder` | `for (const allocation of item.allocations) {` | сторона партии | По раскладке строки ставится удержание на партии; здесь количество строки превращается в хват на партии. |

---

## 2. Мок склада — `frontend_vue/src/services/mocks/warehouse.ts`

Команда и её фактический вывод в этом прогоне:

```
$ grep -c "allocations\|heldReleased\|restored\|reservedOn\|mockFifoAllocation\|computeAvailable" frontend_vue/src/services/mocks/warehouse.ts
12
```

Отсюда **12** — число найденных мест и ровно столько строк данных в таблице ниже.

| Место (функция) | Цитата строки | Сторона | Какой факт описывает |
|---|---|---|---|
| `projectStockRow`, `mockFifoAllocation` (потребители импорта на уровне модуля) | `computeAvailable,` | сторона партии | Импорт функции доступного на партии — расчёт целиком складской; сама функция работает с остатком партии. |
| `projectStockRow`, `mockFifoAllocation` (потребители импорта на уровне модуля) | `import { reservedOn } from './reservations'` | сторона партии | Импорт удержаний на партиях — хват хранится на партии, а не на строке. |
| `projectStockRow` | `const reserved = round2(batches.reduce((sum, b) => sum + reservedOn(b.id), 0))` | сторона партии | Сумма удержаний по партиям товара — хват на партиях. |
| `projectStockRow` | `availableQuantity: computeAvailable(totalQuantity, reserved),` | сторона партии | Доступное к выдаче = остаток партий минус удержания на партиях. |
| `mockGetOffcutOffers` | `вычитает чужой хват из количества` | сторона партии | Комментарий о том, что у куска нет количества, из которого вычитают чужой хват; сам остаток партии не читает. |
| `mockOffcutAllocations` | `const allocations: OrderLineAllocation[] = []` | сторона партии | Склад собирает раскладку из выбранных кусков — неделимых штук на полке. |
| `mockOffcutAllocations` | `allocations.push(allocation)` | сторона партии | В раскладку кладётся кусок, взятый со склада. |
| `mockOffcutAllocations` | `return allocations` | сторона партии | Склад отдаёт раскладку, собранную из кусков. |
| `mockFifoAllocation` | `export function mockFifoAllocation(` | сторона партии | Определение FIFO: распределение количества по остаткам партий. |
| `mockFifoAllocation` | `availableQuantity: computeAvailable(` | сторона партии | Доступное на конкретной партии — складская величина. |
| `mockFifoAllocation` | `reservedOn(b.id, { exceptLine: options?.exceptLine }) + (options?.claimed?.get(b.id) ?? 0),` | сторона партии | Из остатка партии вычитается чужой хват на партии; к нему прибавляется заявка строки, приходящая в единице строки — здесь встречаются две стороны. |
| `mockCalculateFifoCost` | `const fifo = mockFifoAllocation(productId, quantity, options)` | сторона партии | Себестоимость считается по раскладке, снятой FIFO с партий. |

---

## 3. Что меняется

По Р4 перевод нужен там, где количество строки и количество партии встречаются в одном выражении
или переходят из одной стороны в другую. Где всё выражение живёт на одной стороне, перевод не
нужен — и это тоже решение, а не пропуск.

### 3.1. `mocks/orders.ts` — по каждой строке таблицы раздела 1

| Место (цитата) | Перевод | Почему |
|---|---|---|
| `const allocated = round2(item.allocations…` | не нужен | Раскладка строки и `item.quantity` — обе в единице строки. |
| `allocations: fromStock` | не нужен здесь | Это запись поля строки; приведение обязано случиться на источнике — в FIFO. |
| `? fifo.allocations.map((a) => ({` | нужен `fromWarehouseQuantity` | Значения приходят с партий и записываются в раскладку строки. |
| `first.allocations = []` | не нужен | Очистка поля строки, количества не участвуют. |
| `const canShip = order.items.filter((i) => i.allocations.length > 0)` | не нужен | Читается непустота раскладки, а не количество. |
| `if (fifo.allocations.length === 0) return` | не нужен | Проверка непустоты ответа склада. |
| `allocations: fifo.allocations.map((a) => ({` | нужен `fromWarehouseQuantity` | Как и выше: количества партий становятся количествами строки. |
| `for (const allocation of item.allocations) {` (колбэк занятости кусков) | не нужен | Участвует только `offcutId`; кусок неделим, количество не сравнивается. |
| `Everything else §5 asks for` | не нужен | Комментарий. |
| `const { allocations: stated } = delta` | не нужен | Поле только отвергается; ни одно количество не читается. |
| `allocations: chosen,` | нужен `fromWarehouseQuantity` (место выбирает задача 5б) | `chosen` — ответ `mockOffcutAllocations`, а `quantity` в нём считает `offcutAllocation` через `resolveOffcutMaterial(offcut, batch.uomId)`: JSDoc этой функции говорит прямо «Количество аллокации — это МАТЕРИАЛ куска в единице ПАРТИИ, а не `offcut.quantity`», и сама она возвращает `quantity: material.material` без перевода. Поле `allocations` строки по Р4 — в единице строки, значит на пути склад→строка перевод обязателен. Где именно он встанет — в `mockOffcutAllocations` на выходе или в `mockAddOrderItem` при записи в строку — решает задача 5б; здесь важно, что место настоящее, а не «одна сторона». Пока перевода нет, сравнение выше по функции (`chosen[].quantity` против `data.quantity` в отказе `OFFCUTS_EXCEED_QUANTITY`) сопоставляет партии со строкой напрямую. |
| `allocations: data.batchId ? undefined : covered.allocations,` | не нужен здесь | Приведение делает `coverFromStock` — она единственная, кто встречает стороны. |
| `const allocations = splitAllocations(item.allocations, shippedQuantity)` | не нужен | Деление раскладки строки по количеству строки. |
| `const shipped: OrderItem = { ...item, allocations: allocations.shipped }` | не нужен | Обе части — единица строки. |
| `allocations: allocations.remainder,` | не нужен | То же. |
| `const before = round2(item.allocations.reduce(…` | не нужен | Сумма раскладки строки. |
| `item.allocations = covered.allocations` | не нужен здесь | Приведение внутри `coverFromStock`. |
| `const after = round2(item.allocations.reduce(…` | не нужен | Сумма раскладки строки. |
| `allocations: OrderLineAllocation[],` | не нужен | Тип; приведение — на вызывающем. |
| `for (const a of splitAllocations(allocations, shippedQuantity).remainder) {` | не нужен | Раскладка строки и количество строки. |
| `claimed: claimedByLine(item.allocations, item.shippedQuantity),` | не нужен здесь | Заявка строки уходит в FIFO; перевод — на стороне склада (см. 3.2). |
| `return fifo.allocations.map((a) => ({` | не нужен здесь | Ответ склада; приведение на входе FIFO либо при записи в строку. |
| `allocations: OrderLineAllocation[]` (параметр) | не нужен | Тип. |
| `): { allocations: OrderLineAllocation[]; unitCost…` | не нужен | Тип. |
| `const merged = line.allocations.map((a) => ({ ...a }))` | не нужен | Копия раскладки строки. |
| `for (const a of fifo.allocations) {` | нужен `fromWarehouseQuantity` | Количества, взятые с партий, складываются с количествами строки в одной раскладке. |
| `return { allocations: merged, unitCost: …` | не нужен | Возврат раскладки строки. |
| `const gap = round2(item.quantity - item.allocations.reduce(…` | нужен `toWarehouseQuantity` | Недостача считается из количества строки, а `recordShortage` пишет складскую запись в единице партии. |
| `const unshipped = splitAllocations(item.allocations, item.shippedQuantity).remainder` | не нужен | План в единице строки. |
| `return wholePieceRanges(splitAllocations(…` | не нужен | Куски выражены в количестве строки. |
| `Field by field, and` | не нужен | Комментарий. |
| `lines: data.lines.map((l) => ({ lineId: l.lineId, quantity: l.quantity, heldReleased: null })),` | не нужен здесь | Количество строки отгрузки; переход на сторону партии происходит в планировании списания. |
| `shipLine.heldReleased = released.length > 0 ? released : null` | не нужен | Значения уже в единице партии — это снятый хват на партиях. |
| `if (!item || !shipLine.heldReleased) continue` | не нужен | Проверка наличия записи. |
| `for (const hold of shipLine.heldReleased) {` | нужен `fromWarehouseQuantity` | `hold.quantity` в единице партии сравнивается с `left`, посчитанным из количества строки; обратно хват ставится через `toWarehouseQuantity`. |
| `if (line.lineId !== item.id || !line.restored) continue` | не нужен | Проверка наличия записи. |
| `for (const hold of line.restored) {` | не нужен | `hold.quantity` и `rung.quantity` — обе из движений склада, единица партии. |
| `restored:` | не нужен | Значения кладутся уже в единице партии. |
| `for (const allocation of item.allocations) {` (`mockReserveOrder`) | нужен `toWarehouseQuantity` | Раскладка строки задаёт удержание на партии: количество строки переходит на сторону партии. |

### 3.2. `mocks/warehouse.ts` — по каждой строке таблицы раздела 2

| Место (цитата) | Перевод | Почему |
|---|---|---|
| `computeAvailable,` | не нужен | Импорт; сама функция работает с остатком партии, перевод не её забота. |
| `import { reservedOn } from './reservations'` | не нужен | Импорт; удержание хранится на партии, перевод не его забота. |
| `const reserved = round2(batches.reduce((sum, b) => sum + reservedOn(b.id), 0))` | не нужен | Остаток и удержания — обе величины на партиях. |
| `availableQuantity: computeAvailable(totalQuantity, reserved),` | не нужен | Обе величины на партиях. |
| `вычитает чужой хват из количества` | не нужен | Комментарий. |
| `const allocations: OrderLineAllocation[] = []` | не нужен | Пустой массив: количеств в нём ещё нет, решать нечего. |
| `allocations.push(allocation)` | нужен `fromWarehouseQuantity` (место выбирает задача 5б) | `allocation` здесь — то, что вернул `offcutAllocation`: `quantity: material.material`, то есть материал куска в единице ПАРТИИ (`resolveOffcutMaterial` берёт размер от `batch.uomId`, а JSDoc прямо пишет «единице ПАРТИИ»). Кладётся он в `OrderLineAllocation` — поле строки по Р4, значит это настоящая граница. Перевод — либо здесь, на выходе склада, либо при записи в строку (`mockAddOrderItem`); выбор места — решение задачи 5б. Утверждать «уже в единице строки» нельзя: код этого не делает. |
| `return allocations` | нужен `fromWarehouseQuantity` (место выбирает задача 5б) | То же: наружу уходит раскладка, собранная из значений в единице партии, а её читатель — строка заказа (`chosen` в `mockAddOrderItem`). |
| `export function mockFifoAllocation(` | не нужен | Определение; решение по переводу принимают вызывающие. |
| `availableQuantity: computeAvailable(` | не нужен | Остаток и удержание — на партиях. |
| `reservedOn(b.id, { exceptLine: options?.exceptLine }) + (options?.claimed?.get(b.id) ?? 0),` | нужен `toWarehouseQuantity` | `claimed` — заявка строки в единице строки, а складывается с удержанием на партии; переводить надо её, до сложения. |
| `const fifo = mockFifoAllocation(productId, quantity, options)` | не нужен | Обёртка; количества уже приведены вызывающим либо внутри FIFO. |

---

## 4. Чего я не проверял

- **`mockCreateReturn` и `planShipment` внутри циклов.** В перепись попали только места, содержащие
  `allocations` / `heldReleased` / `restored` (и складские токены во втором файле). Внутри
  `mockCreateReturn` количества возврата встречаются с количеством ступени лестницы
  (`Math.min(rung.quantity, left)`), а в `planShipment` — с `reservedOn` и `computeAvailable`. Эти
  места сторон не несут в цитате и потому в таблицы не попали; их надо разобрать при правке задач 5б
  и 5г, а не считать проверенными здесь.
- **`mockGetMovementsFor` / `returnLadder` как источник раскладки.** Лестница строится из движений
  склада, то есть целиком на стороне партии; я не проверял, все ли её потребители это учитывают.
- **`services/orderLines.ts`: `offcutAllocation`, `splitAllocations`, `stockCostFor`,
  `wholePieceRanges`.** Это места, где количество куска и коэффициент товара превращаются в
  количество строки. Файл прочитан при доработке — ответ `offcutAllocation` в единице ПАРТИИ
  (см. §3.1 и §3.2), — но сам он не правится: это не моё задание, и правок кода задача 5а не делает
  вовсе. Кто из вызывающих `offcutAllocation` передаёт куда — разбирается задачами 5б и 5г.
- **`mocks/reservations.ts`.** Хранилище удержаний (`reservedOn`, `holdOnBatch`,
  `releaseFromLineOnBatches`) целиком на стороне партии по замыслу; я не проверял, что все
  вызывающие передают туда уже приведённые количества.
- **Фронтенд-читатели `order.items[].allocations`, `shipments[].lines[].heldReleased`,
  `returns[].lines[].restored`.** Компоненты и композаблы карточки заказа в перепись не входят.
- **`mocks/index.ts` (маршруты мока).** Переводы на границе маршрута не проверялись: их там нет, но
  это утверждение я не измерял.
- **Товары, у которых единица продажи и единица склада совпадают.** Для них множитель равен 1, и
  ошибочный перевод не виден по поведению. Сколько таких товаров в сиде — я в этом прогоне не считал
  и числа не называю.
- **Дефицит как складская запись в `mocks/warehouse.ts` (`recordShortage`, `clearShortages`).** В
  перепись склада они не попали, потому что шаблон искал другие токены; сторону дефицита я объявил по
  смыслу, а не замером.
- **Код не менялся.** Рабочее дерево `frontend_vue` этой задачей не тронуто: проверка — `git status
  --porcelain` до правки показывала только неотслеживаемые файлы, а сам журнал лежит вне
  `frontend_vue`.
