# Аудит контракта — orders

Эндпоинтов в коде: **33**. Реализовано бэкендом: **0**.

Источник истины по эндпоинту: бэкенд → мок+клиент → замысел. Пустая графа = задача не закрыта.
Утверждение без `файл:строка` не записывается. Код не правится: место, где он выглядит
неверным, — находка в `roo_code/plans/bugs/contract-sync-orders-bugs.md`.

**Модуля бэкенда у домена нет.** `ls backend/app/modules/` даёт десять модулей — `auth`, `bcc`,
`billing`, `finance`, `notifications`, `products`, `services`, `settings`, `suppliers`,
`warehouse`, — среди них `orders` отсутствует. `grep -rln -i "order" backend/app --include=*.py`
находит десять файлов, и ни один не про заказ клиента: `settings` — справочник статусов заказа
(`backend/app/modules/settings/shared/models.py`, `features/crud/*`), `products`/`warehouse`/
`suppliers`/`finance`/`bcc` — колонки `sort_order`, `purchase_order_id` и `order_by`. Таблицы
заказа, строки заказа, отгрузки, счёта и платежа на схеме нет ни одной. Поэтому по всем
тридцати трём эндпоинтам источник истины — **мок + клиент**, второй уровень старшинства.

**В старом монолите `03-api-contract.md` раздела у домена нет ни одного.**
`grep -c "^### .*api/orders" roo_code/roo-context/03-api-contract.md` → `0`; путь `api/orders`
встречается там шесть раз и все шесть — проза внутри чужих разделов
(`roo_code/roo-context/03-api-contract.md:1680`, `:1686`, `:1691`, `:1712`, `:1912`, `:1981`),
причём последняя — внутри диапазона `finance`. То же говорит замер плана
(`roo_code/plans/api/contract-sync-plan.md:192`: `| orders | 33 | **нет ни строки**; живёт
отдельным файлом plans/orders/orders-backend-contract.md |`). Значит графа «Пробел контракта»
ниже фиксирует пробелы **в коде**, а не неверные утверждения монолита: утверждений там нет.

**Зато у домена есть свой контракт — и он тоже гипотеза.**
[`roo_code/plans/orders/orders-backend-contract.md`](../../orders/orders-backend-contract.md),
498 строк, восемь разделов; ниже он называется «контракт домена» и цитируется как `§N`. Он
написан по моку и сам объявляет мок старшим (`roo_code/plans/orders/orders-backend-contract.md:5`:
«Если что-то здесь расходится с моком — прав мок»), поэтому каждое его утверждение здесь либо
подтверждено кодом, либо стоит в графе «Пробел контракта». Одно его утверждение проверяется
машинно: `frontend_vue/src/services/mocks/order-audit-contract-conformance.spec.ts:44-46`
читает §6 через `readFileSync` и сверяет три множества кодов (брошенные моком, названные в §6,
имеющие сообщение человеку).

**Конверт.** Мок отдаёт голое значение (`delay(...)`,
`frontend_vue/src/services/mocks/index.ts:256-258`), а живой клиент разворачивает конверт
`ApiResponse<T>` (`frontend_vue/src/services/api.ts:128-138`,
`frontend_vue/src/types/api.ts:1-6`). Формы ответа ниже записаны так, как их обязан прислать
сервер, — в конверте. Правило то же, что у соседа: см. аудит clients, врезка «Конверт».

**Версия заказа — сквозной механизм, а не поле одного эндпоинта.** У заказа есть `version`
(`frontend_vue/src/types/order.ts:583`), сервер поднимает её на каждой принятой записи
(`bumpVersion`, `frontend_vue/src/services/mocks/orders.ts:2011-2014`), клиент возвращает ту,
которую видел, и отставшая отклоняется без единой записи (`assertVersion`, `:1938-1941`;
`ORDER_VERSION_CONFLICT`, `:1940`). У запроса с телом версия едет полем (`withVersion`,
`frontend_vue/src/composables/useOrderCard.ts:227-229`), у `DELETE` — заголовком `If-Match`
(`frontend_vue/src/services/ordersService.ts:41-43`), который мок разбирает
(`ifMatchVersion`, `frontend_vue/src/services/mocks/index.ts:1435-1440`, применение `:1441`).
`undefined` означает «клиент версии не читал» и проверку **не включает** (`frontend_vue/src/services/mocks/orders.ts:1998`). Ниже это
не повторяется в каждой графе: где написано «версия — полем `version`» или «версия — `If-Match`»,
имеется в виду ровно этот механизм.

**Идемпотентность есть ровно у трёх POST** — отгрузка, платёж, возврат
(`frontend_vue/src/services/ordersService.ts:295-297`, `:386-388`, `:352-354`), и мок их кеширует
по ключу (`withIdempotency`, `frontend_vue/src/services/mocks/index.ts:322`, применение
`:1030-1057`). Остальные тридцать заголовка не шлют:
`grep -c "Idempotency" frontend_vue/src/services/ordersService.ts` → `4` (импорт + три вызова).

## Эндпоинты

### DELETE /api/orders/:id
- Вызывающий: `src/services/ordersService.ts:113`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1592`
- Форма запроса: тела нет; версия — заголовком `If-Match` (`src/services/ordersService.ts:112-113`, сборка заголовка — `ifMatch`, `:41-43`).
- Форма ответа: `ApiResponse<void>` — клиент объявляет `Promise<void>` (`src/services/ordersService.ts:112`), мок отдаёт `undefined` (`mocks/index.ts:1595`).
- Коды ошибок: `ORDER_HAS_INVOICE` (`mocks/orders.ts:2120`), `ORDER_HAS_SHIPMENT` (`:2119`), `ORDER_HAS_PAYMENT` (`:2120`), `ORDER_VERSION_CONFLICT` (`assertVersion`, `:2115`). `ORDER_NOT_FOUND` **не бросается**: неизвестный id — молчаливый выход (`:2113`).
- Save-режим: quick-action, два вызывающих — список (`src/composables/useOrders.ts:46`, **без версии**) и карточка (`src/composables/useOrderCard.ts:575`, `atVersion()`).
- Пробел контракта: (1) удаление уносит за собой резервы (`releaseOrder`, `mocks/orders.ts:2128`) и записи дефицита (`clearShortages`, `:2074`) — этих эффектов нет в таблице §4.1 контракта домена (`roo_code/plans/orders/orders-backend-contract.md:125`), они названы только прозой §4.2 (`:179`); (2) неизвестный id отвечает успехом, тогда как соседние удаления домена бросают `*_NOT_FOUND` (`mocks/orders.ts:2547`, `:2446`, `:2479`, `:2530`) → находка 2; (3) удаление из списка версии не шлёт (`useOrders.ts:46`), при том что §3 требует её «на каждой мутации» (`orders-backend-contract.md:105`) → находка 3.
- Источник истины: мок + клиент (модуля бэкенда нет).

### DELETE /api/orders/:id/audit/:id
- Вызывающий: `src/services/ordersService.ts:196`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1601`
- Форма запроса: тела нет; второй сегмент — **`id` записи**, а не её позиция (`src/services/ordersService.ts:191-197`; `id` живёт на `StockAuditEntry`, `src/types/warehouse.ts:565-573`, и наследуется `OrderAuditEntry`, `src/types/order.ts:627`); версия — `If-Match` (`ordersService.ts:196`).
- Форма ответа: `ApiResponse<void>` (`src/services/ordersService.ts:195`; мок `mocks/index.ts:1608`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:2667`), `ORDER_AUDIT_ENTRY_NOT_FOUND` (`:2667`), `ORDER_VERSION_CONFLICT` (`assertVersion`, `:2665`).
- Save-режим: quick-action из двух мест — карточка заказа (`src/composables/useOrderCard.ts:341`) и общая лента аудита, маршрутизирующая удаление в эндпоинт своей сущности (`src/services/auditFeedService.ts:62`). Правило маршрутизации не переизобретается: см. аудит clients, «Правила домена…», п. 11.
- Пробел контракта: (1) объявленный ответ расходится с реализацией — таблица §4.1 контракта домена называет `Order` (`roo_code/plans/orders/orders-backend-contract.md:126`), клиент и мок дают `void`; (2) лента аудита свои **чтения** подписывает заголовками (`src/services/auditFeedService.ts:20`, `:41`), а это удаление уходит без них (`:62` → `ordersService.ts:196`) — тот же разрыв, что у соседа (см. аудит products, находка 2).
- Источник истины: мок + клиент.

### DELETE /api/orders/:id/files/:id
- Вызывающий: `src/services/ordersService.ts:212`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1611`
- Форма запроса: тела нет; второй сегмент — **`fileId` загрузки**, а не `OrderFile.id`: клиент шлёт `fileId` (`src/services/ordersService.ts:207-212`, источник значения — `src/composables/useOrderCard.ts:1638`), мок ищет по `f.fileId` (`mocks/orders.ts:2712`); версия — `If-Match`.
- Форма ответа: `ApiResponse<void>` (`src/services/ordersService.ts:211`; мок `mocks/index.ts:1618`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:2710`), `ORDER_FILE_NOT_FOUND` (`:2718`), `ORDER_VERSION_CONFLICT` (`assertVersion`, `:2708`).
- Save-режим: clean-slate — снятие копится в `pendingFileRemoves` (`src/composables/useOrderCard.ts:185`, наполнение `:1638`) и уходит шагом 5 сохранения (`:524-527`).
- Пробел контракта: в таблице эндпоинтов §4.1 контракта домена файлов нет вовсе (`roo_code/plans/orders/orders-backend-contract.md:119-126`); оба файловых эндпоинта названы там только прозой §3 про шаг версии (`:101`), а форму `OrderFile` (`src/types/order.ts:644-652`) контракт не описывает нигде.
- Источник истины: мок + клиент.

### DELETE /api/orders/:id/items/:id
- Вызывающий: `src/services/ordersService.ts:166`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1562`
- Форма запроса: тела нет; версия — `If-Match` (`src/services/ordersService.ts:161-166`).
- Форма ответа: `ApiResponse<void>` (`src/services/ordersService.ts:165`; мок `mocks/index.ts:1569`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:2544`), `ORDER_ITEM_NOT_FOUND` (`:2544`), `LINE_HAS_SHIPMENT` / `LINE_ON_INVOICE` (`assertDeletable`, `:2546` → `:2573`), `ORDER_VERSION_CONFLICT` (`:2542`).
- Save-режим: clean-slate — копится в `pendingItemDeletions` и уходит шагом 4, последним из правок строк (`src/composables/useOrderCard.ts:505-509`); адресуется через `serverLineId`, потому что строку мог создать предыдущий сорвавшийся Save (`:246-250`, `:507`).
- Пробел контракта: удаление снимает резерв (`releaseLine`, `mocks/orders.ts:2555`) и пересобирает дефицит (`syncShortages`, `:2367`) — §4.2 контракта домена называет оба эффекта прозой (`roo_code/plans/orders/orders-backend-contract.md:195`), а в таблице эндпоинтов (`:140`) их нет.
- Источник истины: мок + клиент.

### DELETE /api/orders/:id/payments/:id
- Вызывающий: `src/services/ordersService.ts:406`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1572`
- Форма запроса: тела нет; версия — `If-Match` (`src/services/ordersService.ts:401-406`).
- Форма ответа: `ApiResponse<void>` (`src/services/ordersService.ts:405`; мок `mocks/index.ts:1579`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:4385`), `PAYMENT_NOT_FOUND` (`:4388`), `ORDER_VERSION_CONFLICT` (вызов `assertVersion` — `:4386`, бросок — `:2006`).
- Save-режим: quick-action из карточки (`src/composables/useOrderCard.ts:1032`).
- Пробел контракта: удаление платежа — единственный законный путь назад для отказа `ORDER_HAS_PAYMENT` (`roo_code/plans/orders/orders-backend-contract.md:138`), но ни одной проверки связности здесь нет (`mockDeleteOrderPayment`, `mocks/orders.ts:4378-4392`): платёж удаляется и тогда, когда он назвал счёт, и тогда, когда это возврат, обязанный назвать документ (`REFUND_INVOICE_REQUIRED`, `:4306`). Что делать с уже выпущенной корректировкой, оплаченной этим платежом, не сказано ни в моке, ни в контракте.
- Источник истины: мок + клиент.

### DELETE /api/orders/:id/services/:id
- Вызывающий: `src/services/ordersService.ts:188`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1582`
- Форма запроса: тела нет; второй сегмент — id **строки услуги** (`os-N`, выдаётся при добавлении, `mocks/orders.ts:2609`), а не id услуги в каталоге: мок ищет `order.services.findIndex((s) => s.id === serviceId)` (`:2445`). Версия — `If-Match` (`src/services/ordersService.ts:183-188`).
- Форма ответа: `ApiResponse<void>` (`src/services/ordersService.ts:187`; мок `mocks/index.ts:1589`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:2634`), `ORDER_SERVICE_NOT_FOUND` (`:2634`), `LINE_ON_INVOICE` (`assertDeletable`, `:2635` → `:2573`), `ORDER_VERSION_CONFLICT` (`:2632`).
- Save-режим: clean-slate — `pendingServiceDeletions`, шаг 4 сохранения (`src/composables/useOrderCard.ts:511-515`).
- Пробел контракта: параметр клиента назван `serviceId` (`src/services/ordersService.ts:185`), а значение — id строки; §4.2 контракта домена пишет тот же сегмент как `:lineId` (`roo_code/plans/orders/orders-backend-contract.md:151`) — два имени одного сегмента. Второй код `assertDeletable`, `LINE_HAS_SHIPMENT`, здесь недостижим по построению: у услуги `shippedQuantity` всегда 0 (`src/types/order.ts:215`, причина — `:158-160`), а ветку выбирает именно он (`mocks/orders.ts:2576`).
- Источник истины: мок + клиент.

### GET /api/orders
- Вызывающий: `src/services/ordersService.ts:61`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:546`
- Форма запроса: query, девять параметров — `search`, `status`, `clientId`, `dateFrom`, `dateTo`, `sortBy`, `sortDir` из `OrderFilters` (`src/types/order.ts:654-662`) плюс `page`, `pageSize` (`src/services/ordersService.ts:61-65`). Разбор — `mocks/index.ts:547-560`. Поиск идёт по номеру заказа и имени клиента (`mocks/orders.ts:1551`), `status: 'all'` означает «без фильтра» (`:1508-1511`), обе границы дат — **дни включительно**, сравниваются срезом `createdAt.slice(0, 10)` (`:1523`, `:1526`).
- Форма ответа: `ApiResponse<PaginatedResponse<OrderListItem>>` (`src/services/ordersService.ts:57-60`, типы — `src/types/api.ts:8-14`, `src/types/order.ts:18-39`). `totalPages` производный (`mocks/orders.ts:1609`), `shippedPercent` считается при чтении и в деньгах, а не в количествах (`:1497` → `shippedPercentOf`, `:235-240`).
- Коды ошибок: `UNKNOWN_SORT_KEY` (`mocks/orders.ts:1491`), `UNKNOWN_SORT_DIRECTION` (`:1447`), `INVALID_DATE_FILTER` (`:1453`), `INVALID_PAGE` — и для `page`, и для `pageSize` (`:1465`). Все четыре проверяются до чтения первой строки (`validateListRequest`, `:1437-1469`, вызов `:1484`). Допустимых ключей сортировки восемь (`ORDER_SORT_KEYS`, `:1407-1418`); `orderNumber` сортируется числом, а не строкой (`:1541` → `src/services/documentNumbers.ts`).
- Save-режим: только чтение. Четыре вызывающих: список заказов (`src/composables/useOrders.ts:33`), дашборд CRM (`src/composables/useSalesCrmDashboard.ts:32`, пять свежих), карточка клиента (`src/composables/useClientCard.ts:179-190`, страницами до `total`, `:192`), список клиентов (`src/views/admin/clients/ClientsListPage.vue:105-116`, `pageSize: 1` ради `total`).
- Пробел контракта: (1) `clientId` и `sortBy` объявлены `string | null` (`src/types/order.ts:657`, `:624`) и уезжают в query литералом `"null"`, потому что `apiGet` кладёт значения через `searchParams.set` (`src/services/api.ts:154-155`); живые вызывающие с `null` есть — `src/composables/useSalesCrmDashboard.ts:36` и `src/views/admin/clients/ClientsListPage.vue:112` — тот же дефект, что у соседа (см. аудит clients, `БАГ-04`) → находка 4; (2) у пути есть мёртвый алиас `/api/orders/translated` (`mocks/index.ts:546`), вызывающего у него нет ни одного (`grep -rn "orders/translated" frontend_vue/src` даёт только эту строку) — одна из пяти «сирот» замера К2 (`roo_code/plans/api/contract-sync-plan.md:260`); (3) фильтр `status` — единственный из семи, который **не проверяется**: `sortBy`, `sortDir`, `dateFrom`, `dateTo`, `page`, `pageSize` отвергаются на входе (`mocks/orders.ts:1484-1516`), а неизвестный статус просто отфильтровывает всё (`:1508-1511`) и отвечает пустым списком — ровно то, что §4.1 контракта домена запрещает для остальных параметров (`roo_code/plans/orders/orders-backend-contract.md:134`). Тип это допускает: `status: string`, а не перечисление (`src/types/order.ts:656`).
- Источник истины: мок + клиент.

### GET /api/orders/:id
- Вызывающий: `src/services/ordersService.ts:69`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:612`
- Форма запроса: только сегмент пути (`src/services/ordersService.ts:68-70`), параметров нет.
- Форма ответа: `ApiResponse<Order>` (`src/types/order.ts:476-584`) — со строками, услугами, отгрузками, возвратами, счетами, платежами, файлами и историей внутри. Плюс `costTopUp` — лестница «что полка даст строке следующим», собираемая при каждом чтении и никогда не хранимая (`mocks/orders.ts:1420` → `topUpLadder`, `:2938-2953`; объяснение — `src/types/order.ts:537-565`).
- Коды ошибок: **ни одного**. `mockGetOrder` отдаёт `undefined` на неизвестный id (`mocks/orders.ts:1646-1649`), тогда как остальные девять чтений домена бросают `ORDER_NOT_FOUND` (`:1823`, `:3001`, `:3494`, `:3951`, `:3960`, `:4299`, `:4383`) → находка 1.
- Save-режим: только чтение; перечитывается после каждой quick-action карточки (`src/composables/useOrderCard.ts:381`, вызовы `load()` — `:667`, `:732`, `:1598` и далее).
- Пробел контракта: (1) отсутствие `ORDER_NOT_FOUND` — см. выше; (2) единственное, что этот ответ уже режет по праву `seeCost`, — записи истории с `sensitive: 'cost'` (`mocks/orders.ts:1431-1433`, право — `maySeeCost`, `:1391-1394`); `unitCost`, `costSource`, `allocations` и `marginPercent` отдаются всем, и §5 контракта домена называет это занавеской, а не правом (`roo_code/plans/orders/orders-backend-contract.md:405-412`).
- Источник истины: мок + клиент.

### GET /api/orders/:id/invoices
- Вызывающий: `src/services/ordersService.ts:410`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:602`
- Форма запроса: только сегмент пути (`src/services/ordersService.ts:409-411`).
- Форма ответа: `ApiResponse<Invoice[]>` (`src/types/order.ts:407-451`), глубокая копия (`mocks/orders.ts:4387`). Те же счета уже приходят внутри `Order.invoices` (`src/types/order.ts:527`), и карточка читает именно их (`src/composables/useOrderCard.ts:915`), а не этот эндпоинт.
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:4386`).
- Save-режим: только чтение. **Вызывающего в интерфейсе нет**: `grep -rn "getOrderInvoices" frontend_vue/src` даёт объявление (`src/services/ordersService.ts:409`) и спеку (`src/services/ordersService.spec.ts`) — экрана, который его зовёт, нет ни одного.
- Пробел контракта: клиент написан, потребителя нет — тот же класс, что у пяти эндпоинтов соседа (см. аудит warehouse, «Правила домена…», п. 19). §4.6 контракта домена перечисляет `GET/POST /invoices` одной строкой (`roo_code/plans/orders/orders-backend-contract.md:286`) и не говорит, зачем нужен отдельный GET, если список едет в заказе.
- Источник истины: мок + клиент.

### GET /api/orders/:id/payments
- Вызывающий: `src/services/ordersService.ts:379`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:597`
- Форма запроса: только сегмент пути (`src/services/ordersService.ts:378-380`).
- Форма ответа: `ApiResponse<Payment[]>` (`src/types/order.ts:455-464`), глубокая копия (`mocks/orders.ts:4303`). Дубль того, что уже лежит в `Order.payments` (`src/types/order.ts:528`); карточка считает оплату по нему (`src/composables/useOrderCard.ts:914`, свод — `:917`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:4302`).
- Save-режим: только чтение. Вызывающего в интерфейсе нет: `grep -rn "getOrderPayments" frontend_vue/src` даёт объявление и спеку.
- Пробел контракта: тот же, что у `GET /invoices` — клиент есть, экрана нет; в §4.6 контракта домена оба перечислены строкой `GET/POST` (`roo_code/plans/orders/orders-backend-contract.md:284`).
- Источник истины: мок + клиент.

### GET /api/orders/:id/reservations
- Вызывающий: `src/services/ordersService.ts:375`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:607`
- Форма запроса: только сегмент пути (`src/services/ordersService.ts:374-376`).
- Форма ответа: `ApiResponse<StockReservation[]>` — тип **складской**, а не заказный (`src/types/warehouse.ts:712-721`, импорт — `src/services/ordersService.ts:44`). Хранилище резервов лежит третьим модулем, до которого дотягиваются обе стороны (`src/services/mocks/reservations.ts:1-27`, причина — `:1-23`).
- Коды ошибок: **ни одного** — ветка мока зовёт `mockGetReservations({ orderId })` (`mocks/index.ts:609`), а тот просто фильтрует хранилище (`mocks/orders.ts:259-265` → `findReservations`, `mocks/reservations.ts:33-43`): неизвестный заказ отвечает пустым массивом, а не `ORDER_NOT_FOUND`.
- Save-режим: только чтение. Вызывающего в интерфейсе нет: `grep -rn "getOrderReservations" frontend_vue/src` даёт объявление (`src/services/ordersService.ts:374`) и четыре спеки.
- Пробел контракта: (1) пустой массив вместо отказа — тот же класс, что у соседа (см. аудит warehouse, находка 6); (2) §4.4 контракта домена называет эндпоинт «резервы заказа» (`roo_code/plans/orders/orders-backend-contract.md:223`) и не говорит, что резерв ограничивается **по строке**, а не по заказу, — это сказано абзацем ниже (`:209`) и реализовано `exceptLine` (`mocks/reservations.ts:56-69`).
- Источник истины: мок + клиент.

### GET /api/orders/:id/return-plan
- Вызывающий: `src/services/ordersService.ts:332`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:587`
- Форма запроса: только сегмент пути (`src/services/ordersService.ts:331-333`).
- Форма ответа: `ApiResponse<ReturnableLine[]>` — `{ lineId, productName, unit, shipped, alreadyReturned, returnable }` (`src/types/order.ts:393-401`), считается при чтении (`mocks/orders.ts:3961-3974`) и отдаёт только строки с `returnable > 0` (`:3647`). Услуг здесь не бывает по построению: они не отгружаются, и выборка идёт по `order.items` (`:3638`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:3963`).
- Save-режим: только чтение; карточка перечитывает его после каждой записи, меняющей отгруженное (`src/composables/useOrderCard.ts:791`, вызов из `load()` — `:406`).
- Пробел контракта: §4.5.1 контракта домена описывает ответ тремя полями — `shipped`, `alreadyReturned`, `returnable` (`roo_code/plans/orders/orders-backend-contract.md:261`), а тип несёт пять: там нет `productName` и `unit` (`src/types/order.ts:393-401`).
- Источник истины: мок + клиент.

### GET /api/orders/:id/returns
- Вызывающий: `src/services/ordersService.ts:327`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:592`
- Форма запроса: только сегмент пути (`src/services/ordersService.ts:326-328`).
- Форма ответа: `ApiResponse<OrderReturn[]>` (`src/types/order.ts:374-388`), глубокая копия (`mocks/orders.ts:3955`). На строке возврата — две независимые оси (`condition`, `compensated`) и `restored`, присутствующий **всегда**, со значением `null`, когда никуда не легло (`src/types/order.ts:347-363`, реализация `mocks/orders.ts:4089`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:3954`).
- Save-режим: только чтение; карточка держит собственный список (`src/composables/useOrderCard.ts:783`) и перечитывает его из `load()` (`:405`).
- Пробел контракта: `Order.returns` уже везёт то же самое внутри карточки (`src/types/order.ts:526`), то есть третий эндпоинт-дубль после `payments` и `invoices`; §4.5.1 таблицы контракта домена (`roo_code/plans/orders/orders-backend-contract.md:260`) этого не оговаривает.
- Источник истины: мок + клиент.

### GET /api/orders/:id/ship-plan
- Вызывающий: `src/services/ordersService.ts:271`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:575`
- Форма запроса: только сегмент пути (`src/services/ordersService.ts:270-272`).
- Форма ответа: `ApiResponse<ShippableLine[]>` — `{ lineId, productName, unit, remaining, shippable, wholePieces }` (`src/types/order.ts:276-296`). `shippable` берётся у самого планировщика (`ShipmentPlanLine.offerable`, `mocks/orders.ts:3470`, чтение `:3251`), а не вычитанием недостачи из остатка, — причина названа в коде (`:3186-3197`). `wholePieces` — запретные отрезки количества, занятые неделимыми кусками (`:3226-3235` → `wholePieceRanges` из `src/services/orderLines.ts`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:3497`). Отказы самого планировщика (`DUPLICATE_SHIPMENT_LINE`, `SHIPMENT_EXCEEDS_REMAINING`, `SHIPMENT_QUANTITY_MUST_BE_POSITIVE`) здесь недостижимы: план строится по `unshippedLines` (`:3496`), а те по построению уникальны и положительны (`:1787-1793`).
- Save-режим: только чтение; читается вместе с заказом (`src/composables/useOrderCard.ts:713`, вызов из `load()` — `:402`).
- Пробел контракта: **недостача сюда не попадает**. `planShipment` возвращает `shortages` (`mocks/orders.ts:3474`), а `mockPlanOrderShipment` их отбрасывает (`:3242-3254`) — диалог видит только урезанное `shippable`. §4.4 контракта домена перечисляет три поля ответа (`roo_code/plans/orders/orders-backend-contract.md:221`) и о недостаче в плане не говорит, хотя у смены статуса она в плане есть (`src/types/order.ts:320`).
- Источник истины: мок + клиент.

### GET /api/orders/:id/shipments
- Вызывающий: `src/services/ordersService.ts:275`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:580`
- Форма запроса: только сегмент пути (`src/services/ordersService.ts:274-276`).
- Форма ответа: `ApiResponse<Shipment[]>` (`src/types/order.ts:323-334`), глубокая копия (`mocks/orders.ts:3005`). На строке отгрузки — `heldReleased`, присутствующий **всегда**, со значением `null`, когда снимать было нечего (`src/types/order.ts:244-262`, реализация `mocks/orders.ts:3568`, снятие — `:3329`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:3004`).
- Save-режим: только чтение; отдельная панель карточки со своим флагом загрузки (`src/composables/useOrderCard.ts:696`), перечитывается после отгрузки, отмены, корректировки и смены статуса (`:733`, `:760`, `:1602`, `:671`).
- Пробел контракта: `Order.shipments` едет и внутри заказа (`src/types/order.ts:525`), то есть панель могла бы читать оттуда, как читает счета и платежи; §4.5 контракта домена (`roo_code/plans/orders/orders-backend-contract.md:231`) причины отдельного GET не называет.
- Источник истины: мок + клиент.

### GET /api/orders/:id/status-plan
- Вызывающий: `src/services/ordersService.ts:96`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:564`
- Форма запроса: сегмент пути плюс обязательный query-параметр `status` (`src/services/ordersService.ts:92-97`); мок подставляет `'new'`, если параметр не пришёл (`mocks/index.ts:567-570`).
- Форма ответа: `ApiResponse<StatusTransitionPlan>` — `{ status, reserves, writesOff, lines[], shortages[] }` (`src/types/order.ts:314-321`; сборка — `mocks/orders.ts:1837-1849`). `reserves`/`writesOff` берутся из справочника статусов домена `settings` по соглашению об имени `st-<status>` (`:1733-1740`, применение `:1780`); `writesOff` дополнительно гасится, когда отгружать нечего (`:1782`); недостача едет полем ответа (`:1789`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:1831`). Неизвестный статус здесь **не отвергается**: `isOrderStatus` проверяется только на записи (`:1862`), а план по несуществующему `st-<опечатка>` вернёт «не резервирует, не списывает» (`:1780-1783`).
- Save-режим: только чтение, но читается **перед** записью: карточка сначала показывает план и лишь потом меняет статус (`src/composables/useOrderCard.ts:607`, применение — `:665`).
- Пробел контракта: (1) в засеянных настройках **ни один из пятнадцати статусов не резервирует и не списывает** — `grep -c "reserveOnTransition: true" frontend_vue/src/services/mocks/settings.ts` → `0`, `writeOffOnTransition: true` → `0` при пятнадцати записях (`src/services/mocks/settings.ts:212-351`), то есть весь путь §4.5 «смена статуса — это рабочий процесс отгрузки» (`roo_code/plans/orders/orders-backend-contract.md:250`) под моком мёртв → находка 5; (2) мост между перечислением статусов и справочником держится на имени `st-*` и на входе не проверяется — новый статус, заведённый через настройки, получает id `st-<N>` (`src/services/mocks/settings.ts:660`), которого `statusRules` не найдёт никогда.
- Источник истины: мок + клиент.

### PATCH /api/orders/:id
- Вызывающий: `src/services/ordersService.ts:81`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1305`
- Форма запроса: merge-patch, только поля, которыми владеет админ, плюс `version`. Клиент шлёт восемь: `notes`, `documentType`, `currency`, `vatMode`, `vatPercent`, `defaultMarginPercent`, `defaultDiscountPercent`, `totalWeight` (`SAVABLE_FIELDS`, `src/composables/useOrderCard.ts:118-128`, сборка тела `:301-305`). Мок принимает те же восемь по белому списку (`mocks/orders.ts:1756-1766`) плюс два легаси-алиаса `marginPercent` и `orderDiscount` (`:1695`, `:1721-1722`). Подпись клиента при этом `Partial<Order>` (`src/services/ordersService.ts:80`) — то есть типом разрешено прислать что угодно из заказа, а сервер обязан всё лишнее отбросить.
- Форма ответа: `ApiResponse<Order>` целиком, включая пересчитанные производные (`mocks/orders.ts:1775-1777`, пересчёт — `recalcOrder`, `:194-239`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:1745`), `ORDER_VERSION_CONFLICT` (`:1699`), `NUMBER_NOT_FINITE` по шести числовым полям (`:1700-1707` → `:1978`), плюс инварианты пересчёта `INVALID_LINE`, `DUPLICATE_LINE_ID` (`:191`), `ALLOCATION_EXCEEDS_QUANTITY` (`:200`), `INVALID_VAT_RATE` — их §6 контракта домена помечает внутренними, наружу выставлять нельзя (`roo_code/plans/orders/orders-backend-contract.md:452`).
- Save-режим: clean-slate, шаг 1 сохранения карточки — поля уходят **первыми**, потому что правки строк ниже читаются против умолчаний заказа (`src/composables/useOrderCard.ts:298-311`, порядок объяснён `:422-427`).
- Пробел контракта: (1) два легаси-алиаса тела не шлёт больше никто — `grep -rn "orderDiscount" frontend_vue/src` даёт только сам мок (`mocks/orders.ts:1742`, `:1706`, `:1722`); (2) `clientPaymentTermsDays` этот эндпоинт не принимает, и §4.1 контракта домена это оговаривает (`orders-backend-contract.md:128`), но белый список мока и без того его не содержит — то есть правило держится отсутствием строки, а не проверкой; (3) `currency` меняется свободно (`mocks/orders.ts:1758`) и **числа при этом не пересчитываются** — это решение (§7.1, `orders-backend-contract.md:489`), но ни один код ошибки и ни одно предупреждение его не сопровождают.
- Источник истины: мок + клиент.

### PATCH /api/orders/:id/items/:id
- Вызывающий: `src/services/ordersService.ts:158`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1294`
- Форма запроса: `LineEditPayload` = `LineEditDelta & LineEditEnvelope` (`src/services/ordersService.ts:32`, `src/services/orderLineEdits.ts:60-63`, `src/types/order.ts:593-610`). **Одна правка за раз**, и порядок правок решает результат — карточка шлёт по запросу на правку в том порядке, в каком их сделал человек (`src/composables/useOrderCard.ts:476-491`). Тело строится только через `lineEditDelta` (`src/services/orderLineEdits.ts:193-214`), обратный разбор — `deltaToOps` (`:223-257`) в фиксированном порядке «количество → сброс цены → наценка → скидка → ручная цена → сумма строки → себестоимость». `resetPrice` обязан нести `defaultDiscountPercent` — число момента нажатия, а не момента чтения (`src/types/order.ts:593-607`, отправка `src/composables/useOrderCard.ts:486`, применение `mocks/orders.ts:2073-2074`).
- Форма ответа: `ApiResponse<OrderItem>` — строка целиком (`src/types/order.ts:98-190`; `mocks/orders.ts:2469`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:2415`), `ORDER_VERSION_CONFLICT` (`:2224`), `ORDER_ITEM_NOT_FOUND` (`:2226`), `NUMBER_NOT_FINITE` по девяти полям (`validateLineEdit`, `:2019-2038`), `ALLOCATIONS_NOT_ACCEPTED` (`:2037`), `FORBIDDEN_MANUALCOST` (`requireRight`, `:2237` → `:1858`), `MANUAL_COST_REASON_REQUIRED` (`src/services/orderLineEdits.ts:96`), `RESET_COST_NOT_SUPPORTED` (`:112`), `COST_FROZEN_BY_SHIPMENT` (`:114`), `NO_STOCK_COST` (`:119`), `QUANTITY_SPLITS_OFFCUT` (`:159`) плюс отказы арифметики из `domain/orderPricing.ts` — `PRICE_FROZEN_BY_SHIPMENT` (`src/domain/orderPricing.ts:216`), `LINE_FULLY_SHIPPED` (`:379`), `BELOW_SHIPPED_QUANTITY` (`:388`), а также `DISCOUNT_OUT_OF_RANGE`, `MARGIN_OUT_OF_RANGE`, `NEGATIVE_PRICE`, `NEGATIVE_COST`, `NEGATIVE_QUANTITY`, `ZERO_QUANTITY`, `NO_COST_TO_MARK_UP` из того же файла.
- Save-режим: clean-slate, шаг 3 сохранения (`src/composables/useOrderCard.ts:476-491`); та же функция `applyLineEdit` применяет правку локально до сохранения (`src/services/orderLineEdits.ts:132-181`), поэтому «что видел» и «что сохранилось» не могут разойтись.
- Пробел контракта: (1) правка **перечитывает себестоимость** и переносит разницу в наценку, а не в цену (`topUpAllocation`, `mocks/orders.ts:2462` → `:2865-2890`) — §4.2 контракта домена описывает это прозой (`roo_code/plans/orders/orders-backend-contract.md:183`), а в таблице форм правки (`:147-155`) такого эффекта нет; (2) три непрайсинговых поля — `productName`, `unit`, `weightPerUnitKg` — принимаются тем же телом (`mocks/orders.ts:2440-2442`) и в таблице §4.2 не названы вовсе; `weightPerUnitKg` при этом на бэкенде не существует нигде (`grep -rn "weight_per" backend/` — пусто), см. аудит products, «Правила домена…», п. 15.
- Источник истины: мок + клиент.

### PATCH /api/orders/:id/services/:id
- Вызывающий: `src/services/ordersService.ts:222`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1283`
- Форма запроса: тот же `LineEditPayload`, но с двумя отличиями, и оба — правила домена: себестоимость услуги приходит полем `unitCost`, а не `manualUnitCost` (`src/services/orderLineEdits.ts:207-210`, разбор `:253`), и **причина не требуется**, потому что перекрывать нечего — складской себестоимости у услуги нет (`:80-86`, реализация `:94`, где ветка услуги выходит до проверки причины `:96`).
- Форма ответа: `ApiResponse<OrderService>` — строка целиком (`src/types/order.ts:197-227`; `mocks/orders.ts:2525`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:2479`), `ORDER_VERSION_CONFLICT` (`:2477`), `ORDER_SERVICE_NOT_FOUND` (`:2479`), `NUMBER_NOT_FINITE` и `ALLOCATIONS_NOT_ACCEPTED` (`validateLineEdit`, `:2482`), `FORBIDDEN_MANUALCOST` (`:2495`), плюс те же отказы арифметики.
- Save-режим: clean-slate, тот же шаг 3, ветка `kind === 'service'` (`src/composables/useOrderCard.ts:487-488`).
- Пробел контракта: §4.2 контракта домена сводит услуги к строке «то же для услуг» (`roo_code/plans/orders/orders-backend-contract.md:151`), тогда как форма тела у них другая (`unitCost` вместо `manualUnitCost`), обязательность причины другая, а `resetCost` для услуги запрещён вовсе (`RESET_COST_NOT_SUPPORTED`, `src/services/orderLineEdits.ts:112`). Три отличия, не названные ни строкой.
- Источник истины: мок + клиент.

### PATCH /api/orders/:id/status
- Вызывающий: `src/services/ordersService.ts:104`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1274`
- Форма запроса: `{ status, version }` (`src/services/ordersService.ts:99-105`, разбор `mocks/index.ts:1275-1280`). Допустимых значений пятнадцать (`ORDER_STATUSES`, `src/domain/orderStatus.ts:15-31`).
- Форма ответа: `ApiResponse<Order>` целиком (`mocks/orders.ts:1897`).
- Коды ошибок: `UNKNOWN_ORDER_STATUS` — **до** проверки версии, потому что нераспознанный статус не стоит арбитража (`mocks/orders.ts:1865`, объяснение `:1855-1861`), `ORDER_NOT_FOUND` (`:1856`), `ORDER_VERSION_CONFLICT` (`:1863`), `STATUS_BLOCKED_BY_STOCK` (`:1875`), плюс всё, что может бросить вложенная отгрузка (`:1876`).
- Save-режим: quick-action, но двухшаговый: сначала `GET /status-plan` показывает, что смена сделает со складом, и лишь потом запись (`src/composables/useOrderCard.ts:607`, применение `:665`); перед этим карточка обязана сбросить несохранённое (`flushBeforeReload`, `:662`).
- Пробел контракта: **эта мутация поднимает версию больше одного раза**. `mockCreateShipment` (`mocks/orders.ts:1879`) и `mockReserveOrder` (`:1823`) сами зовут `bumpVersion` (`:3356`, `:3928`), а следом шагает и сам статус (`:1826`), — то есть §3 «одна принятая запись — один шаг» (`roo_code/plans/orders/orders-backend-contract.md:109`) здесь нарушено на два-три шага → находка 6. Карточку это не ломает только потому, что она перечитывает заказ целиком (`src/composables/useOrderCard.ts:667`).
- Источник истины: мок + клиент.

### POST /api/orders
- Вызывающий: `src/services/ordersService.ts:77`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:989`
- Форма запроса: `{ clientId, documentType, currency? }` (`src/services/ordersService.ts:72-77`). Ветка мока типизирует тело только `clientId` и `documentType` (`mocks/index.ts:991`) — третьего поля в касте нет, но до реализации оно доезжает: она читает `data.currency` (`mocks/orders.ts:1685`). Версии здесь нет и быть не может: заказа ещё нет.
- Форма ответа: `ApiResponse<Order>` — пустой заказ со `status: 'new'` (`mocks/orders.ts:1677`), `version: 1` (`:1714`) и одной записью истории «Заказ создан» (`:1706`), автор которой — переводимая строка «Система», а не пользователь (`:1704`).
- Коды ошибок: `CLIENT_NOT_FOUND` (`mocks/orders.ts:1660`).
- Save-режим: quick-action страницы создания — один POST, затем `PATCH` заметок, затем по запросу на строку, услугу и файл, и в конце `GET /orders/:id` (`src/composables/useOrderCreate.ts:419-477`).
- Пробел контракта: **реквизиты клиента и три из четырёх умолчаний берутся по-разному, и это не описано.** Имя, код НДС, адрес и условия оплаты копируются снимком из карточки клиента (`mocks/orders.ts:1672-1675`, причина — `src/types/order.ts:483-491`), маржа приходит из настроек арендатора (`mocks/orders.ts:1680`), а скидка (`:1634`), ставка НДС (`:1637`) и валюта (`:1638`) стоят **литералами** `0`, `21` и `'EUR'` — при том что настройки владеют всеми тремя (`defaultDiscountPercent`, `vatRate`, `defaultCurrency`, `src/types/settings.ts:15-18`, сид `src/services/mocks/settings.ts:55-58`), а функция «взять базовую валюту» в домене уже есть и здесь не зовётся (`baseCurrencyOf`, `src/services/orderLines.ts:163-171`) → находка 7. §4.1 контракта домена описывает только снимок реквизитов (`roo_code/plans/orders/orders-backend-contract.md:128`) и об умолчаниях молчит.
- Источник истины: мок + клиент.

### POST /api/orders/:id/allocate-total
- Вызывающий: `src/services/ordersService.ts:240`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:995`
- Форма запроса: `{ targetGross, version }` (`src/services/ordersService.ts:230-240`, разбор `mocks/index.ts:997`).
- Форма ответа: `ApiResponse<{ order, requestedGross, achievedGross, rows[] }>` (`src/services/ordersService.ts:234-239`, сборка `mocks/orders.ts:2772-2777`). `achievedGross` отличается от `requestedGross`, потому что из-за центового округления НДС не любой итог достижим, и сервер отвечает тем, что получилось (`:2540-2543`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:2748`), `ORDER_VERSION_CONFLICT` (`:2558`), `NUMBER_NOT_FINITE` (`:2559`), `ALLOCATION_LINE_NOT_FOUND` (`:2575`), плюс из арифметики — `BELOW_FROZEN_MINIMUM`, `NO_EDITABLE_LINES`, `ZERO_BASE_TOTAL`, `NEGATIVE_TARGET` (`src/domain/orderPricing.ts`, вызов `mocks/orders.ts:2752-2757`). Первые два фронт разбирает **подстрокой** в превью итога, то есть сервер обязан вернуть ровно эти строки (`roo_code/plans/orders/orders-backend-contract.md:454`).
- Save-режим: quick-action карточки; перед записью — превью тем же расчётом, затем запись и полное перечитывание (`src/composables/useOrderCard.ts:1716-1718`).
- Пробел контракта: раскладка трогает только строки, которые ещё можно править, — отгруженные не двигаются (`roo_code/plans/orders/orders-backend-contract.md:215`), и это правило живёт в `allocateGrossTotal` домена, а не в эндпоинте; в самом моке заказа проверки «есть ли что раскладывать» нет ни одной (`mocks/orders.ts:2746-2769`).
- Источник истины: мок + клиент.

### POST /api/orders/:id/files
- Вызывающий: `src/services/ordersService.ts:204`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1106`
- Форма запроса: `{ fileId, version }` (`src/services/ordersService.ts:199-204`); `fileId` выдаёт загрузка домена `uploads`, и ветка мока достаёт по нему исходное имя из реестра загрузок (`mocks/index.ts:1108-1109`).
- Форма ответа: **расходится**. Клиент объявляет `Promise<void>` (`src/services/ordersService.ts:203`), мок возвращает `OrderFile` целиком (`mocks/orders.ts:2700`, тип — `src/types/order.ts:644-652`). Карточка ответ выбрасывает (`src/composables/useOrderCard.ts:520`) и рисует строку из своих данных (`:1621-1631`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:2687`), `ORDER_VERSION_CONFLICT` (`:2685`). Несуществующий `fileId` **не отвергается**: имя просто оказывается `undefined` и подменяется заглушкой `File N` (`:2688`).
- Save-режим: clean-slate — `pendingFileAdds`, шаг 5 сохранения (`src/composables/useOrderCard.ts:519-522`).
- Пробел контракта: (1) объявленный `void` против возвращаемой записи; (2) `id` файла в заказе (`ord-file-N`, `mocks/orders.ts:2690`) — счётчик **модуля**, а не заказа, в отличие от строк (`oi-N`) и документов (`ORD-100-INV-1`), и §2 контракта домена, где области уникальности перечислены (`roo_code/plans/orders/orders-backend-contract.md:50`), файлов не упоминает; (3) поля `size`, `mime`, `url` мок заполняет заглушками (`mocks/orders.ts:2693-2695`).
- Источник истины: мок + клиент.

### POST /api/orders/:id/invoices
- Вызывающий: `src/services/ordersService.ts:422`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1077`
- Форма запроса: `{ kind?, shipmentId?, correctsInvoiceId?, amountNet? | amountGross?, reason?, version? }` (`src/services/ordersService.ts:408-422`). Обе суммы сразу — отказ (`statedAmounts`, `mocks/orders.ts:4827-4850`, проверка `:4471`); заявленный брутто побеждает вычисленный, чтобы документ назвал ровно набранную сумму (`:4448-4465`, применение `:4382`).
- Форма ответа: `ApiResponse<Invoice>` (`src/types/order.ts:407-451`; `mocks/orders.ts:4806`). `withdrawsOriginal` ставит **сервер** — зеркальная сумма отзывает документ, названная только поправляет (`:4393`, вычисление — `:4337`, смысл — `src/types/order.ts:416-426`); `coveredServiceIds` решается один раз при выпуске и едет с документом (`mocks/orders.ts:4756`, отбор — `unbilledServices`, `:4219-4223`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:4630`), `ORDER_VERSION_CONFLICT` (`:4628`), `INVOICE_NEEDS_SHIPMENT` (`:4650`), `ADVANCE_HAS_NO_SHIPMENT` (`:4654`), `CORRECTION_NEEDS_ORIGINAL` (`:4658`), `CORRECTION_REASON_REQUIRED` (`:4661`), `ORIGINAL_INVOICE_NOT_FOUND` (`:4663`), `CANNOT_CORRECT_A_CORRECTION` (`:4665`), `INVOICE_ALREADY_CORRECTED` (`:4668`), `CORRECTION_EXCEEDS_ORIGINAL` (`:4686`), `CORRECTION_NEEDS_KIND` (`:4689`), `SHIPMENT_NOT_FOUND` (`:4712`), `SHIPMENT_CANCELLED` (`:4714`), `SHIPMENT_ALREADY_INVOICED` (`:4718`), `INVOICE_AMOUNT_REQUIRED` (`:4733`), `INVOICE_AMOUNT_AMBIGUOUS` (`:4829`).
- Save-режим: quick-action карточки, три разных вызова — счёт по отгрузке (`src/composables/useOrderCard.ts:1060`), счёт только за услуги без отгрузки (`:1110`) и авансовый (`:1131`).
- Пробел контракта: (1) выпуск корректировки, отзывающей документ с услугами, **сам создаёт ещё один счёт** (`mocks/orders.ts:4785`) — рекурсивный вызов, поднимающий версию второй раз; §4.6 контракта домена описывает следствие прозой (`roo_code/plans/orders/orders-backend-contract.md:297-299`), но что это отдельная запись с отдельным шагом версии, не сказано → находка 6; (2) обычный счёт **без отгрузки** законен, когда несёт только невыставленные услуги (`mocks/orders.ts:4653`, причина `:4286-4291`), и это единственное место, где `INVOICE_NEEDS_SHIPMENT` не срабатывает, — правило названо в §4.6 (`orders-backend-contract.md:299`) и в таблице форм запроса не отражено.
- Источник истины: мок + клиент.

### POST /api/orders/:id/items
- Вызывающий: `src/services/ordersService.ts:142`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1086`
- Форма запроса: `{ productId, quantity, unit, unitPrice, marginPercent?, discountPercent?, batchId?, offcutIds?, version? }` (`src/services/ordersService.ts:121-142`). **Себестоимости в теле нет и быть не может**: её читает сервер со склада (`coverFromStock`, `mocks/orders.ts:2239`), а присланная отвергается вместе с проверкой права (`refuseStatedCost`, `:1996-2000`, вызов `:2121`). `offcutIds` — единственный способ назвать обрезок: в автоматический FIFO куски не попадают (`src/services/ordersService.ts:131-137`, разбор `mocks/orders.ts:2284`).
- Форма ответа: `ApiResponse<OrderItem>` — строка целиком с раскладкой по партиям (`mocks/orders.ts:2397`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:2248`), `ORDER_VERSION_CONFLICT` (`:2106`), `NUMBER_NOT_FINITE` (`:2109-2114`), `ZERO_QUANTITY` (`:2118`), `FORBIDDEN_MANUALCOST` и `MANUAL_COST_REASON_REQUIRED` (`:1998-1999`), `CATALOG_PRODUCT_NOT_FOUND` (`:2128`), `OFFCUTS_WITH_BATCH` (`:2146`), `OFFCUTS_EXCEED_QUANTITY` (`:2151`), плюс четыре кода **чужого домена**, которые бросает разбор выбранных кусков: `OFFCUT_NOT_FOUND`, `OFFCUT_PRODUCT_MISMATCH`, `OFFCUT_NOT_AVAILABLE`, `OFFCUT_SIZE_NOT_EXPRESSIBLE` (`src/services/mocks/warehouse.ts:1169-1176`, вход — `mockOffcutAllocations`).
- Save-режим: clean-slate, шаг 2 сохранения — новые строки уходят раньше своих правок, чтобы правке было на что лечь (`src/composables/useOrderCard.ts:437-457`); `discountPercent` шлётся явно, иначе сервер подставил бы своё умолчание и строка изменилась бы под админом (`:447-449`). Второй вызывающий — создание заказа (`src/composables/useOrderCreate.ts:440-451`).
- Пробел контракта: (1) `unit` приходит от клиента строкой (`src/services/ordersService.ts:126`) и на входе не проверяется ничем — обратное преобразование в id справочника делается только при записи дефицита (`uomIdFromOrderLineUnit`, `mocks/orders.ts:3284`); (2) имя товара — снимок на языке каталога, а не читателя (`CATALOGUE_LANGUAGE = 'en'`, `mocks/orders.ts:385`, применение `:2129`), правило названо в §4.2 (`roo_code/plans/orders/orders-backend-contract.md:185`) и повторяется у соседа (см. аудит services, «Правила домена…», п. 5); (3) `receivedCurrency` строки — **базовая валюта арендатора**, а не валюта товара (`mocks/orders.ts:2375` → `baseCurrencyOf`), правило §7.1 (`orders-backend-contract.md:505`).
- Источник истины: мок + клиент.

### POST /api/orders/:id/items/:id/correct
- Вызывающий: `src/services/ordersService.ts:266`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1014`
- Форма запроса: `{ unitPrice?, unitCost?, reason, version? }` (`src/services/ordersService.ts:261-266`); `reason` обязателен и проверяется **до** права, чтобы пользователь без права всё равно узнал, что ещё не так (`mocks/orders.ts:2818`, объяснение `:2626`).
- Форма ответа: `ApiResponse<OrderItem | OrderService>` — путь называет `items`, но корректируется и услуга: сегмент ищется сначала среди строк, затем среди услуг (`src/services/ordersService.ts:265`, `mocks/orders.ts:2810-2813`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:2808`), `ORDER_VERSION_CONFLICT` (`:2806`), `ORDER_ITEM_NOT_FOUND` (`:2810`), `NUMBER_NOT_FINITE` (`:2811`), `CORRECTION_REASON_REQUIRED` (`:2815`), `CORRECTION_NEEDS_CHANGE` (`:2817`), `FORBIDDEN_CORRECTION` (`:2819` → `:1914`), `LINE_NOT_FROZEN` (`:2825`), `INVOICE_ALREADY_CORRECTED` (`:2874`).
- Save-режим: quick-action карточки; перед вызовом сбрасывается всё несохранённое, после — полное перечитывание и обновление панели отгрузок (`src/composables/useOrderCard.ts:1598-1602`).
- Пробел контракта: (1) операция целиком планируется до первой записи — себестоимость, цена, проверка `validateLine`, перечень затронутых документов и проверка «этот документ уже корректировали» (`mocks/orders.ts:2839-2878`), и лишь потом пишет (`:2689-2731`); §4.2.1 контракта домена это требование формулирует и называет цену его нарушения (`roo_code/plans/orders/orders-backend-contract.md:211`), но в семи шагах самого §4.2.1 (`:187-193`) порядок «сначала весь план» не выражен; (2) каждая выпускаемая корректировка — отдельный вызов `mockCreateInvoice` (`mocks/orders.ts:2914`), то есть отдельный шаг версии → находка 6.
- Источник истины: мок + клиент.

### POST /api/orders/:id/items/:id/split
- Вызывающий: `src/services/ordersService.ts:250`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1001`
- Форма запроса: `{ shippedQuantity, version }` (`src/services/ordersService.ts:244-250`, разбор `mocks/index.ts:1003`).
- Форма ответа: `ApiResponse<{ shipped: OrderItem; remainder: OrderItem }>` (`src/services/ordersService.ts:249`; `mocks/orders.ts:2997`). Остаток получает новый id `oi-N` из счётчика заказа (`:2789`), а нумерация строк пересобирается по позициям (`:2799`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:2964`), `ORDER_VERSION_CONFLICT` (`:2774`), `ORDER_ITEM_NOT_FOUND` (`:2776`), `NUMBER_NOT_FINITE` (`:2777`), плюс `SPLIT_MUST_MATCH_SHIPPED` и `INVALID_SPLIT_QUANTITY` из арифметики (`src/domain/orderPricing.ts`, вызов `mocks/orders.ts:2971`).
- Save-режим: quick-action карточки — вызывается ровно с `line.shippedQuantity`, то есть «отрезать уехавшее» (`src/composables/useOrderCard.ts:1568`).
- Пробел контракта: разделение **не спрашивает про неделимый кусок**, в отличие от правки количества (`QUANTITY_SPLITS_OFFCUT`, `src/services/orderLineEdits.ts:159`): `splitAllocations` режет разбивку по количеству (`mocks/orders.ts:2973`), и §6 контракта домена сам называет четыре места, где неделимость обязана стоять, — добавление, правка количества, отгрузка, возврат (`roo_code/plans/orders/orders-backend-contract.md:430`), — а разделение среди них не названо → находка 8.
- Источник истины: мок + клиент.

### POST /api/orders/:id/payments
- Вызывающий: `src/services/ordersService.ts:396`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1054`
- Форма запроса: `{ amount, purpose?, paidAt?, invoiceId?, note?, version? }` (`src/services/ordersService.ts:382-398`), с обязательным `Idempotency-Key` (`:387`).
- Форма ответа: `ApiResponse<Payment>` (`src/types/order.ts:455-464`; `mocks/orders.ts:4363`). `purpose` **выводится из знака суммы**, а не берётся из ярлыка: минус всегда `refund` (`:3972`, причина `:3967-3971`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:4320`), `ORDER_VERSION_CONFLICT` (`:4318`), `NUMBER_NOT_FINITE` (`:4322`), `PAYMENT_AMOUNT_REQUIRED` (`:4323`), `REFUND_MUST_BE_NEGATIVE` (`:4324`), `REFUND_INVOICE_REQUIRED` (`:4337`), `PAYMENT_INVOICE_NOT_FOUND` (`:4341`).
- Save-режим: quick-action карточки (`src/composables/useOrderCard.ts:1015`), с полным перечитыванием после.
- Пробел контракта: (1) у **пришедших** денег `invoiceId` необязателен, у возврата обязателен (`mocks/orders.ts:4343`) — правило есть в §4.6 (`roo_code/plans/orders/orders-backend-contract.md:310`), но проверка «названный документ принадлежит этому заказу» шире, чем сказано: она принимает и корректировку (`mocks/orders.ts:4343`), тогда как сводка счетов клиента корректировку без исходного документа в привязку **не** берёт (`:4069-4074`); (2) `paidAt` принимается от клиента без проверки формата (`:3990`), при том что §3 требует однородного ISO-8601 (`orders-backend-contract.md:111`).
- Источник истины: мок + клиент.

### POST /api/orders/:id/reserve
- Вызывающий: `src/services/ordersService.ts:371`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1071`
- Форма запроса: `{ version }` и больше ничего (`src/services/ordersService.ts:367-371`, разбор `mocks/index.ts:1072`) — «зарезервировать весь неотгруженный остаток».
- Форма ответа: `ApiResponse<StockReservation[]>` — **только вновь созданные** удержания (`mocks/orders.ts:4291`), а не все резервы заказа; повторный вызов на полностью зарезервированном заказе вернёт пустой массив, и карточка именно так и различает два случая в тосте (`src/composables/useOrderCard.ts:900-902`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:4194`), `ORDER_VERSION_CONFLICT` (`:4192`). Нехватка отказом **не является**: держится только то, что действительно свободно (`computeAvailable`, `:4247`), остальное молча не держится.
- Save-режим: quick-action карточки со сбросом несохранённого перед вызовом (`src/composables/useOrderCard.ts:897-899`).
- Пробел контракта: (1) удержание ставится **по строке**, а не по заказу, и своё же удержание из доступного вычитается через `exceptLine` (`mocks/orders.ts:4205-4207`, `:3906`; механизм — `src/services/mocks/reservations.ts:56-69`) — §4.4 контракта домена это называет (`roo_code/plans/orders/orders-backend-contract.md:225`), а формы ответа не описывает вовсе; (2) резерв рождает уведомление «склад готов», и только на переходе (`mocks/orders.ts:4179`, `:3929`) — обязанность, которой в контракте домена нет ни строки.
- Источник истины: мок + клиент.

### POST /api/orders/:id/returns
- Вызывающий: `src/services/ordersService.ts:362`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1063`
- Форма запроса: `{ lines: [{ lineId, quantity, condition, compensated }], reason, returnedAt?, version? }` (`src/services/ordersService.ts:344-364`), с обязательным `Idempotency-Key` (`:352`). Две оси строки независимы: состояние товара и возврат денег — разные вопросы (`src/types/order.ts:338-352`).
- Форма ответа: `ApiResponse<OrderReturn>` (`src/types/order.ts:374-388`; `mocks/orders.ts:4183`), с `restored` на каждой строке и с идентификаторами выпущенных корректировок (`:3752`, `:3813`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:3999`), `ORDER_VERSION_CONFLICT` (`:3997`), `RETURN_REASON_REQUIRED` (`:4000`), `RETURN_HAS_NO_LINES` (`:4001`), `DUPLICATE_RETURN_LINE` (`:4005`), `NUMBER_NOT_FINITE` (`:4009`), `RETURN_QUANTITY_MUST_BE_POSITIVE` (`:4010`), `ORDER_ITEM_NOT_FOUND` (`:4017`), `RETURN_EXCEEDS_SHIPPED` (`:4019`), `RETURN_BATCH_NOT_FOUND` (`:4027`, `:4053`), `RETURN_SPLITS_OFFCUT` (`:4053`).
- Save-режим: quick-action карточки (`src/composables/useOrderCard.ts:814`).
- Пробел контракта: (1) возврат пишет **два** движения на бракованную строку — `return`, затем `write-off` (`mocks/orders.ts:4115`, `:3786-3787`), и это правило §2 контракта домена (`roo_code/plans/orders/orders-backend-contract.md:87`), а в шагах §4.5.1 оно названо одной фразой (`:256`); (2) `shippedQuantity` **не уменьшается**, растёт отдельное `returnedQuantity` (`mocks/orders.ts:4148`, причина — `src/types/order.ts:134-140`); (3) удержание назад **не ставится**, в отличие от отмены отгрузки (`mocks/orders.ts:4178-4180`); (4) каждая корректировка — отдельный `mockCreateInvoice` (`:3807`), то есть отдельный шаг версии → находка 6.
- Источник истины: мок + клиент.

### POST /api/orders/:id/services
- Вызывающий: `src/services/ordersService.ts:180`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1096`
- Форма запроса: `{ serviceId, quantity, price?, discountPercent?, version? }` (`src/services/ordersService.ts:169-180`). Себестоимость и имя берутся **из каталога услуг**, а не от клиента (`serviceEntry`, `mocks/orders.ts:387-398`, вызов `:2415`), имя — на языке каталога (`:378`).
- Форма ответа: `ApiResponse<OrderService>` (`src/types/order.ts:197-227`; `mocks/orders.ts:2622`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:2593`), `ORDER_VERSION_CONFLICT` (`:2591`), `NUMBER_NOT_FINITE` (`:2592-2596`), `ZERO_QUANTITY` (`:2600`), `CATALOG_SERVICE_NOT_FOUND` (`:389`) — имя кода выбрано так, чтобы не быть подстрокой `ORDER_SERVICE_NOT_FOUND` (`:386-388`), см. аудит services, «Правила домена…», п. 8.
- Save-режим: clean-slate, шаг 2 сохранения, сразу после товарных строк (`src/composables/useOrderCard.ts:457-472`); второй вызывающий — создание заказа (`src/composables/useOrderCreate.ts:458-465`).
- Пробел контракта: услуга рождается без `unit` и без валюты — их у строки услуги нет вовсе (`src/types/order.ts:197-227`), тогда как каталог хранит и то, и другое (`currencyId`, `uomId`; см. аудит services, графа «Значения по умолчанию»). То есть подпись цены услуги в заказе не воспроизводима, и §4.2 контракта домена этого не оговаривает.
- Источник истины: мок + клиент.

### POST /api/orders/:id/shipments
- Вызывающий: `src/services/ordersService.ts:295`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1047`
- Форма запроса: `{ lines: [{ lineId, quantity }], carrier?, vehicle?, waybillNumber?, shippedAt?, version? }` (`src/services/ordersService.ts:278-297`), с обязательным `Idempotency-Key` (`:296`, причина — `:290-294`).
- Форма ответа: `ApiResponse<Shipment>` (`src/types/order.ts:323-334`; объект `Shipment` собирается в `mocks/orders.ts:3568`, отдаётся `clone(shipment)` — `:3669`). Номер накладной сервер выдаёт сам, если клиент не назвал (`waybillNumber`, `:3575`); `heldReleased` на строке — `null` при создании (`:3580`) и заполняется тем, что реально снято (`:3614`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:3540`), `ORDER_VERSION_CONFLICT` (вызов `assertVersion` — `:3541`, бросок — `:2006`), `SHIPMENT_HAS_NO_LINES` (`:3542`), `SHIPMENT_EXCEEDS_STOCK` (`:3546` — недостача в плане, `:3563` — кусок ушёл с полки), плюс отказы планировщика: `ORDER_ITEM_NOT_FOUND` (`:3370`), `DUPLICATE_SHIPMENT_LINE` (`:3376`), `SHIPMENT_QUANTITY_MUST_BE_POSITIVE` (`:3383`), `SHIPMENT_EXCEEDS_REMAINING` (`:3385`).
- Save-режим: quick-action карточки, со сбросом несохранённого перед вызовом — строки, на которые ссылается отгрузка, обязаны уже существовать на сервере (`src/composables/useOrderCard.ts:726-733`).
- Пробел контракта: (1) **отгрузка — единственное, что двигает склад**, и делает это одним движением `sale` на партию (`writeMovement`, `mocks/orders.ts:3650`); движение по куску пишется против его родительской партии с заполненным `offcutId`, и металл партии второй раз не уходит (`pieceParent` — `:3558`, подстановка родителя в движение — `:3637`) — §4.5 это описывает (`roo_code/plans/orders/orders-backend-contract.md:244`), но в списке шагов (`:237-242` — от заголовка `Что обязан делать сервер при создании отгрузки:` до пункта 4) случая с куском нет; (2) снятие удержания идёт с **тех же** партий, что и списание (`releaseFromLineOnBatches`, `mocks/orders.ts:3603`), — правило §2 (`orders-backend-contract.md:75`), и в перечне обязанностей §4.5 названо только «запомнить, сколько сняли» (`:241` — пункт `Снять резерв на отгруженное и **запомнить, сколько сняли и с каких партий**`).
- Источник истины: мок + клиент.

### POST /api/orders/:id/shipments/:id/cancel
- Вызывающий: `src/services/ordersService.ts:311`
- Бэкенд: **нет**
- Мок: `mocks/index.ts:1025`
- Форма запроса: `{ correctionReason?, version? }`, тело со значением по умолчанию `{}` (`src/services/ordersService.ts:306-311`). `Idempotency-Key` здесь **не шлётся**, в отличие от трёх соседних POST.
- Форма ответа: `ApiResponse<Shipment>` — отгрузка с `cancelled: true` (`mocks/orders.ts:3732`), отдаётся `clone(shipment)` (`:3832`). Отгрузка никогда не удаляется: возврат делается обратными движениями `return` (`writeMovement`, `:3741`).
- Коды ошибок: `ORDER_NOT_FOUND` (`mocks/orders.ts:3687`), `ORDER_VERSION_CONFLICT` (вызов `assertVersion` — `:3688`, бросок — `:2006`), `SHIPMENT_NOT_FOUND` (`:3690`), `SHIPMENT_ALREADY_CANCELLED` (`:3691`), `SHIPMENT_ALREADY_INVOICED` — когда документ у клиента есть, а причина не названа (`:3698`), `FORBIDDEN_CORRECTION` (вызов `requireRight('correction')` — `:3702`, бросок — `:1924`), `SHIPMENT_BATCH_NOT_FOUND` (`:3715`).
- Save-режим: quick-action карточки со сбросом несохранённого (`src/composables/useOrderCard.ts:749-760`).
- Пробел контракта: (1) отмена **возвращает удержание** — но только в пределах того, что сейчас реально свободно (`holdOnBatch` в `mockCancelShipment`, `mocks/orders.ts:3788`, и `computeAvailable` — `:3801`), и разница с возвратом товара названа прямо (`is NOT put back`, `:4144`); §4.5 сводит это к полуфразе «возврат удержания в пределах того, что реально свободно» (`roo_code/plans/orders/orders-backend-contract.md:246`); (2) отмена выпускает корректирующий счёт по каждому живому документу отгрузки (`mockCreateInvoice`, `mocks/orders.ts:3725`), то есть поднимает версию столько раз, сколько документов, плюс свой шаг (`bumpVersion`, `:3816`) → находка 6; (3) `Idempotency-Key` не шлётся, хотя операция двигает склад и выпускает документы — ровно те две причины, по которым §3 требует ключ у отгрузки и возврата (`orders-backend-contract.md:101`) → находка 9.
- Источник истины: мок + клиент.

## Обязанности сервера

Заполняется как НАБЛЮДЕНИЕ: что знает мок, что знает бэкенд, где во фронте стоит константа
на месте серверного значения. Ответ «нигде» — это не решение, а строка в
`00-решения-владельца.md` с указанием домена.

- Значения по умолчанию и их владелец: **из четырёх финансовых величин настроек заказ читает одну.** Маржа приходит из справочника арендатора — `mockGetSettings().constants.defaultMargin` (`mocks/orders.ts:1683`), а скидка, ставка НДС и валюта стоят **литералами** `0`, `21` и `'EUR'` (`:1634`, `:1637`, `:1638`), хотя настройки владеют всеми тремя: `defaultDiscountPercent`, `vatRate`, `defaultCurrency` (`src/types/settings.ts:15-18`, сид `src/services/mocks/settings.ts:55-58`; тот же перечень со стороны настроек — см. аудит settings, графа «Значения по умолчанию»). Цена расхождения измерима на месте: страница создания считает превью итога по `settings.constants.vatRate` (`src/composables/useOrderCreate.ts:364`) и подставляет `settings.constants.defaultCurrency` в форму (`:43`), а сервер запишет 21 и `'EUR'` → находка 7. `vatMode` выводится из `documentType` дважды — на сервере (`mocks/orders.ts:1683`) и вторым экземпляром в форме создания (`src/composables/useOrderCreate.ts:358-359`). Базовая валюта себестоимости строки берётся правильно, через одну функцию (`baseCurrencyOf`, `src/services/orderLines.ts:163-171`, применение `mocks/orders.ts:2375`). Прочие константы: статус нового заказа `'new'` (`mocks/orders.ts:1677`); размер страницы `25` — дважды, дефолтом `usePagination()` (`src/composables/usePagination.ts:3`) и дефолтом ветки мока (`src/services/mocks/index.ts:558`); перечень размеров `10/25/50/100` — константа в компоненте (`src/views/admin/orders/OrdersListPage.vue:61-66`), справочника под него нет; глубина дашборда — `pageSize: 5` (`src/composables/useSalesCrmDashboard.ts:42`). Кому принадлежат размер страницы и почему три из четырёх умолчаний заказа — литералы, — **нигде**, вынесено в `00-решения-владельца.md`.
- События и уведомления: **домен рождает три события из семи, и все три — на переходе, а не на записи.** `notifyOrderStatusChanged` только когда статус действительно сменился (`mocks/orders.ts:1896`, условие там же), `notifyWarehouseReady` только когда заказ стал полностью зарезервирован, а до этого не был (`:3855`, `:3929`), `notifyPaymentReceived` только для положительной суммы — возврат денег не «поступление оплаты» (`:4001`). Все три доказаны спекой (`src/services/mocks/notification-triggers.spec.ts`), и правило «событие — это переход, а не момент» выведено соседом: см. аудит notifications, «Правила домена…», п. 4 и п. 5. Ничего не рождают: создание заказа (`:1679`), добавление и правка строки, отгрузка (`:3356`), её отмена (`:3504`), возврат (`:3836`), выпуск счёта (`:4444`), корректировка строки (`:2733`), удаление заказа (`:2074`) — `grep -c "notify" frontend_vue/src/services/mocks/orders.ts` → `6`, из них три импорта (`:123-125`) и три вызова. Обязан ли сервер сообщать об отгрузке, о выставленном счёте, о возврате и о корректировке выданного документа — **нигде**, вынесено в `00-решения-владельца.md`.
- Запись в аудит-лог: **этот домен — единственный из девяти, который свой журнал ПИШЕТ.** У соседей лог засеян и не пополняется (см. аудит warehouse, графа «Запись в аудит-лог»: пять журналов и ни одного `push`; аудит products, там же; аудит clients, там же). Здесь единственный путь записи — `appendHistory` (`mocks/orders.ts:1933-1952`), и он же выдаёт записи две вещи, которые она обязана иметь: собственный `id` вида `au-N` из счётчика когда-либо написанных, а не из длины списка (`:1879`, причина — `:145-151`), и полный ISO-8601 в отметке времени (`:1880`, причина — `:1866-1872`). Пишущих операций **семь**, и идут они двумя путями: смена статуса зовёт `appendHistory` напрямую (`:1827`), остальные шесть — через обёртку `recordInHistory` (`:1896-1913`, вызов `:1905`), которая добавляет автора и признак `sensitive`: ручная себестоимость товара (`:2256`) и услуги (`:2319`), корректировка себестоимости (`:2695`) и цены (`:2710`), корректировка отгрузки (`:3442`), возврат (`:3817`). Замер: `grep -n "appendHistory(" …` → `1827`, `1874` (определение), `1905`; `grep -c "recordInHistory(" …` → `7` вместе с определением на `:1896`. Автор — `actingUser()` из профиля настроек, то есть **отображаемое имя, а не id пользователя** (`:1847-1853`). Признак `sensitive: 'cost' | null` присутствует **всегда** (`:1884`, тип — `src/types/order.ts:627-642`), и записи с `'cost'` не отдаются роли без права `seeCost` (`mocks/orders.ts:1431-1433`). **Не пишутся**: создание и удаление заказа, добавление и удаление строки, отгрузка, выпуск счёта, платёж, резерв, файлы. Полный перечень того, что обязано попадать в историю, и чем должен быть автор записи — **нигде**, вынесено в `00-решения-владельца.md`.
- Кастомные поля: **у заказа их нет ни в каком виде.** `grep -c "fieldValues\|FieldDefinition\|fieldId" frontend_vue/src/types/order.ts frontend_vue/src/services/mocks/orders.ts frontend_vue/src/services/ordersService.ts` → `0` у всех трёх. Библиотека определений домена `config` к заказу не привязана: 18 попаданий `order` в `frontend_vue/src/services/mocks/config.ts` — это поля сортировки `order: 0…4` секций карточки поставщика (`:118`, `:132`, `:144`, `:156`, `:168`, `:314`) и ни одно не про заказ. Ближайшее к «произвольным данным» — свободный `notes` (`src/types/order.ts:530`) и файлы (`:496`). Наблюдение: домен обходится фиксированной схемой, как и `clients` (см. аудит clients, графа «Кастомные поля»).
- Настройки, которых мок не отслеживает: четыре, каждая — прямое наблюдение. (1) **Справочник статусов заказа принадлежит настройкам, а перечисление — фронту, и мост между ними держится на имени.** Настройки хранят пятнадцать записей `st-<имя>` (`src/services/mocks/settings.ts:212-350`, `grep -c "id: 'st-"` → 15), фронт хранит те же пятнадцать имён константой (`src/domain/orderStatus.ts:15-31`), а `statusRules` соединяет их конкатенацией `st-${status}` (`mocks/orders.ts:1782`). Статус, заведённый через настройки, получает id `st-<N>` (`src/services/mocks/settings.ts:660`) — такого имени в перечислении нет, `isOrderStatus` его отвергнет (`mocks/orders.ts:1865`), а `statusRules` не найдёт. (2) **Оба флага перехода в сиде выключены у всех пятнадцати**: `grep -c "reserveOnTransition: true"` → `0`, `writeOffOnTransition: true` → `0` при пятнадцати `false` (`src/services/mocks/settings.ts:212-350`) — то есть под моками смена статуса склад не двигает никогда → находка 5. (3) **Права заказа живут в чужом домене**: их отдаёт `GET /api/settings/order-permissions` (`src/services/mocks/settings.ts:482-484`, сид `:62-66`), а применяют `useOrderPermissions` во фронте (`src/composables/useOrderPermissions.ts:28-30`) и `requireRight`/`maySeeCost` на «сервере» (`mocks/orders.ts:1914-1919`, `:1391-1394`). Это ровно тот сквозной случай, который скил велит собирать одной серийной задачей (`roo_code/skills/api-contract.md:250-258`). (4) **Единица строки заказа — строка, а не ссылка на справочник**: `unit: string` (`src/types/order.ts:104`), и обратное преобразование в id справочника делается ровно в одном месте, при записи дефицита (`uomIdFromOrderLineUnit`, `mocks/orders.ts:3284`). Плюс `vatPercent` хранится на заказе (`src/types/order.ts:503`) и после создания за настройками не следует.
- Мультиарендность: **не выражена нигде.** Во фронте: `grep -ci "tenant" frontend_vue/src/types/order.ts frontend_vue/src/services/mocks/orders.ts frontend_vue/src/services/ordersService.ts` → `0` у всех трёх; ни `tenantId` в форме, ни заголовка в клиенте (`src/services/ordersService.ts` — единственные заголовки это `If-Match` `:42` и `Idempotency-Key` `:295`, `:352`, `:386`). Хранилище мока — один плоский `STORE` на процесс (`mocks/orders.ts:1000`). На бэкенде: модуля нет, таблицы заказа нет, `tenant_id` объявлен у моделей десяти других модулей — но не здесь. То есть чем ограничивается выборка заказа, не задано **ни таблицей, ни колонкой, ни параметром**. Вынесено в `00-решения-владельца.md`.
- Права — в какой функции проверяются: **два write-права из трёх проверяются в той же функции, что пишет, и это единственный домен, где так.** `requireRight` (`mocks/orders.ts:1914-1919`) зовётся из пяти мест: `PATCH /items/:id` (`:2237`), `PATCH /services/:id` (`:2307`), `POST /items` через `refuseStatedCost` (`:1998`), `POST /items/:id/correct` (`:2631`), `POST /shipments/:id/cancel` — когда документ у клиента есть (`:3390`). Роль берётся из профиля настроек (`:1847-1853`), у настоящего сервера это была бы сессия. **Третье право, `seeCost`, применяется только к истории заказа** (`:1384-1386`): `unitCost`, `costSource`, `allocations` и `marginPercent` отдаются всем, и §5 контракта домена называет это занавеской, а не правом, и объясняет, почему вторую половину пока нельзя включить (`roo_code/plans/orders/orders-backend-contract.md:405-412`). Во фронте три маршрута домена закрыты фича-флагом `adminOrders` (`src/router/index.ts:150`, `:156`, `:162`; флаг — `src/config/featureFlags.ts:23`), а это признак тарифа, не роли. В матрице прав домена `config` заказов нет ни строкой (`grep -n "order" frontend_vue/src/services/mocks/config.ts` — восемнадцать попаданий, все `order: N` сортировки секций поставщика). Когда сервер начнёт вырезать себестоимость и что фронт обязан делать в этом режиме — **нигде**, вынесено в `00-решения-владельца.md`.
- Транзакционность и идемпотентность: `Idempotency-Key` шлют три POST — отгрузка, платёж, возврат (`src/services/ordersService.ts:296`, `:352`, `:386`), и мок кеширует ответ по ключу (`withIdempotency`, `src/services/mocks/index.ts:262-270`, применение `:1030-1057`); у кеша нет ни срока, ни привязки к пути — `Map` на процесс (`:260`). **Отмена отгрузки ключа не шлёт**, хотя двигает склад и выпускает документы → находка 9. Версия спрашивается 22 мутациями из 23 (`grep -c "assertVersion(order" frontend_vue/src/services/mocks/orders.ts` → 23, из них одна — определение `mocks/orders.ts:1997`; не спрашивает только создание заказа, у которого версии ещё нет), при том что §3 контракта домена говорит «все двадцать» (`roo_code/plans/orders/orders-backend-contract.md:105`). **Правило «одна принятая запись — один шаг» (`:101`) нарушено в пяти местах**: смена статуса (`mocks/orders.ts:1879`, `:1823`, `:1826`), корректировка строки (`:2723`, `:2733`), возврат (`:3807`, `:3836`), отмена отгрузки (`:3413`, `:3504`) и выпуск корректировки, отзывающей документ с услугами (`:4424`, `:4444`) → находка 6. «Сначала проверить всё, потом писать» реализовано в трёх операциях, которые двигают склад и документы: `planShipment` (`:3099-3218`), план возврата (`:3690-3733`), план корректировки (`:2648-2687`). **Между запросами транзакции нет ни одной**: одно нажатие Save карточки рассыпается на `1 + N + M + K + L` последовательных запросов (`src/composables/useOrderCard.ts:418-533`), и падение в середине оставляет первую половину применённой — очередь при этом намеренно не опустошается, чтобы повтор не создал строку второй раз (`:430-434`). Что обязано быть атомарным — вынесено в `00-решения-владельца.md`.
- Производные значения (считать, не хранить): **девять на заказе, три на строке, три в списке и три отдельно, и все считаются при записи или при чтении.** На заказе — `totalCost`, `totalAmount`, `totalVat`, `totalWithVat`, `actualMarginPercent`, `effectiveDiscountPercent`, `paidAmount`, `paidPercent`, `outstandingAmount`: один `recalcOrder` (`mocks/orders.ts:194-239`, присвоения `:205-215`), и он же валидирует каждую строку до записи (`:185`). Исключение — `totalWeight`: он вводится руками, пока ни у одного товара нет веса (`:220-225`, тип — `src/types/order.ts:519-523`). На строке — `unitPrice`, `totalPrice`, `discount` как проекция для старых частей интерфейса (`src/types/order.ts:168-174`, сборка `projectItem` из `src/services/orderLines.ts`), и `state`, выводимое из количеств, а не ставимое руками (`syncLineState`, `mocks/orders.ts:3578`). В списке — `itemCount` (`:1494`), `shippedPercent` — доля, посчитанная **в деньгах**, потому что количества разных единиц не складываются (`:1497` → `:235-240`), и `totalPages` (`:1562`). Отдельно: `costTopUp` — лестница «что полка даст следующим», собирается при каждом чтении заказа и никогда не хранится (`:1373` → `:2938-2953`, причина — `src/types/order.ts:537-565`); `documentIssued` — производное от **живых** счетов, а не флаг, потому что строка может быть в двух документах (`refreshDocumentFreeze`, `mocks/orders.ts:4853-4883`); `purpose` платежа выводится из знака суммы (`:3972`); `withdrawsOriginal` счёта выводится из того, названа ли сумма (`:4337`). Наконец, две сводки для чужих доменов считаются целиком и одним запросом: счета клиента (`mockGetClientInvoiceSummary`, `:4055-4124`) и реестр входящих (`orderReceivables`, `:4710-4752`), причём арифметика «сколько выставлено и сколько пришло» вынесена в домен и не дублируется (`invoiceBalances`, `src/domain/receivable.ts`, комментарий `mocks/orders.ts:5061-5068`). Обратное направление тоже есть: заказ **регистрирует** себя у каталога товаров, чтобы тот считал среднюю цену продажи (`registerProductSalesLookup`, `:1311`), — правило, уже описанное соседом (см. аудит products, графа «Производные значения», п. 2).

## Правила домена, которых нет в контракте

Самое ценное содержимое аудита: эндпоинты машина перечислит и без человека, а правило,
живущее только в моке или доменном слое, — нет. У этого домена контракт уже написан
([`orders-backend-contract.md`](../../orders/orders-backend-contract.md)), поэтому ниже —
только то, чего в нём **нет ни строкой**, и то, где он расходится с кодом.

1. **`costTopUp` — поле ответа, которого контракт не знает.** `grep -c "costTopUp" roo_code/plans/orders/orders-backend-contract.md` → `0`. Между тем это обязательная часть `GET /api/orders/:id`: лестница «что полка даст каждой товарной строке следующим», собираемая при каждом чтении и никогда не хранимая (`mocks/orders.ts:1420` → `topUpLadder`, `:2938-2953`; тип и причина — `src/types/order.ts:537-565`). Ключ — id строки, и держать её на самой строке нельзя: строку сравнивают полем к полю между локально применённой правкой и сохранённой, а величина, зависящая от полки, развела бы их по причине, к правке не относящейся (`src/types/order.ts:557-563`). Отсутствующая запись означает «от склада ответа нет», и клиент тогда себестоимость не трогает (`:525-527`).
2. **`namedUnitPrice` — тоже поле, которого контракт не знает.** `grep -c "namedUnitPrice" roo_code/plans/orders/orders-backend-contract.md` → `0`, при том что §7 описывает саму развилку прозой (`roo_code/plans/orders/orders-backend-contract.md:474`): «цена хранится» и «цена зафиксирована» — разные утверждения, и строка делает ровно одно из двух. Поле есть и у товарной строки (`src/types/order.ts:129`), и у услуги (`:176`), и никогда не ставится вместе с `manualUnitPrice` (`:107-113`). Без него в схеме бэкенд получит одну колонку под два разных смысла.
3. **Ответ никогда не содержит внутренней бухгалтерии сервера.** `publicOrder` вырезает все поля, начинающиеся с `_` (`mocks/orders.ts:1416-1419`) — семь счётчиков и три поля подготовки сценариев (`:154-183`). Это не деталь мока: схема, снятая с такого ответа, иначе получила бы колонки `_nextLineSeq` и `_pendingShipments`.
4. **Порядок веток разбора — часть контракта, и в моке он зафиксирован комментарием.** Восемь вложенных GET-путей разбираются **раньше** голого `/api/orders/:id`: `status-plan` (`src/services/mocks/index.ts:564`), `ship-plan` (`:575`), `shipments` (`:580`), `return-plan` (`:587`), `returns` (`:592`), `payments` (`:597`), `invoices` (`:602`), `reservations` (`:607`) — и только потом карточка (`:612`); причина названа прямо (`:585-586`). У сервера с одним маршрутом `/{order_id}` порядок был бы обратным — тот же класс, что у соседа (см. аудит products, «Правила домена…», п. 18).
5. **Без явного `sortBy` список сортируется по `createdAt` вниз — это умолчание, а не порядок хранилища.** `mocks/orders.ts:1595-1596`. У соседнего домена то же место сделано иначе и отдаёт сырой порядок (см. аудит products, «Правила домена…», п. 7), поэтому назвать это здесь необходимо: два списка, ведущих себя по-разному без параметра, — два разных API.
6. **Демо-хранилище держится тех же правил, что приложение, и это выражено кодом, а не договорённостью.** Отгрузки сценариев создаются настоящим `mockCreateShipment` (`mocks/orders.ts:1014-1071`), а не объектом, положенным в заказ, — иначе демо утверждало бы, что товар уехал, пока он лежит на полке (причина — `:171-177`); показательный возврат — настоящим `mockCreateReturn` (`:4882`, причина `:4873-4881`); сборка сида глушит уведомления через `seedQuietly` (`:4936`, `:5034`) — правило соседа, см. аудит notifications, «Правила домена…», п. 9. И отдельно: заказ-витрина `ORD-100` и сценарные заказы **зарезервированы** — на них ничего не досеивается, потому что их состояние пришпилено тестами (`:4885-4889`, `:4971`).
7. **Переплата не зажимается нулём.** `orderReceivables` отдаёт отрицательный остаток как есть (`mocks/orders.ts:5102`), и причина с датой решения владельца записана рядом (`:5092-5098`). Карточка заказа разбирает такой остаток в состояние «переплачено», то есть три места согласованы намеренно.
8. **Срок оплаты счёта выводится из снимка условий клиента, а не из карточки клиента.** `receivableDueDate(invoice.issuedAt, order.clientPaymentTermsDays)` (`mocks/orders.ts:5082`); снимок делается при создании заказа (`:1672`), и правило «реквизиты, попавшие в заказ, замораживаются» уже выведено соседом — см. аудит clients, «Правила домена…», п. 6.
9. **Ключ идемпотентности живёт в `Map` на процесс, без срока и без привязки к пути.** `src/services/mocks/index.ts:261-270`. То есть один и тот же ключ, посланный на отгрузку и на платёж, вернул бы первый ответ на оба; контракт §3 требует только «сервер запоминает ключ вместе с ответом» (`roo_code/plans/orders/orders-backend-contract.md:101`) и области действия ключа не задаёт.
10. **`STORE` — один плоский массив на процесс, и порядок в нём значим.** `mocks/orders.ts:1000`; id выдаётся отдельным счётчиком, а не по длине массива, — иначе номер повторился бы после удаления, а из него собираются номера накладных и счетов (`:1399-1401`, причина `:1659-1661`). Тот же дефект у двух соседей не закрыт (см. аудит products, «Правила домена…», п. 3, и аудит warehouse, п. 14) — здесь он закрыт.
11. **Три числа контракта разошлись с кодом.** §3 говорит «спрашивают все двадцать» мутаций (`roo_code/plans/orders/orders-backend-contract.md:105`) — вызовов `assertVersion` двадцать два (`grep -c "assertVersion(order" frontend_vue/src/services/mocks/orders.ts` → 23, минус определение `mocks/orders.ts:1997`); §4.1 обещает у удаления записи истории ответ `Order` (`roo_code/plans/orders/orders-backend-contract.md:126`) — клиент и мок дают `void` (`src/services/ordersService.ts:195`); §6 перечисляет `SHIPMENT_ALREADY_INVOICED` в разделе склада (`roo_code/plans/orders/orders-backend-contract.md:432`), а мок бросает его и из выпуска счёта (`mocks/orders.ts:4721`), то есть код принадлежит двум операциям.

## Находки про код → contract-sync-orders-bugs.md

Одиннадцать находок, все записаны в
[`../../bugs/contract-sync-orders-bugs.md`](../../bugs/contract-sync-orders-bugs.md).
Код не тронут: `git status` по `frontend_vue/src` и `backend/` чист.

| № | Файл | Суть |
|---|---|---|
| БАГ-01 | `src/services/mocks/orders.ts:1646-1649` | `GET /orders/:id` на неизвестный заказ отдаёт `undefined`, и карточка падает на `order.value.version` |
| БАГ-02 | `src/services/mocks/orders.ts:2115-2116` | `DELETE /orders/:id` на неизвестный id отвечает успехом — до проверки версии |
| БАГ-03 | `src/composables/useOrders.ts:46` | удаление заказа из списка не шлёт версию; в `OrderListItem` её и нет |
| БАГ-04 | `src/services/ordersService.ts:61-65`, `src/services/api.ts:154-155` | `clientId: null` и `sortBy: null` уезжают в query литералом `"null"` |
| БАГ-05 | `src/services/mocks/settings.ts:212-350` | ни один из пятнадцати статусов не резервирует и не списывает — путь §4.5 под моками мёртв |
| БАГ-06 | `src/services/mocks/orders.ts:1879-1885` | пять мутаций поднимают версию больше одного раза при правиле «один шаг» |
| БАГ-07 | `src/services/mocks/orders.ts:1681-1685` | скидка, НДС и валюта нового заказа — литералы, хотя настройки ими владеют |
| БАГ-08 | `src/services/mocks/orders.ts:2973` | разделение строки не спрашивает про неделимый кусок |
| БАГ-09 | `src/services/ordersService.ts:306-312` | отмена отгрузки не шлёт `Idempotency-Key`, хотя двигает склад и выпускает документы |
| БАГ-10 | `src/services/ordersService.ts:199-205` | `POST /files` объявлен `void`, возвращает `OrderFile`, и не проверяет `fileId` |
| БАГ-11 | `src/composables/useOrders.ts:38` | ошибка загрузки списка печатается как текст исключения |

## Строки, вынесенные владельцу

Шесть, все дописаны в конец
[`00-решения-владельца.md`](00-решения-владельца.md): значения по умолчанию, события и
уведомления, запись в аудит-лог, мультиарендность, права (`seeCost`), транзакционность.
