# Этап 6: «В заказ» из партии — в черновик с клиентом или без (К5)

**Статус: план, сверен с кодом 2026-12-02 (прогон metal-trader-plans-rewrite).** Реализация не
начата. Прежний черновик этого файла (написан за минуту, не сверен) заменён целиком: из него
не подтвердились канбан заказов, право «создавать заказы», тост со ссылкой и «страница создания
по-прежнему требует клиента» (последнее отменено П151) — см. §1, З14, З20, З21.

**Требования:** [metal-trader-feedback-2026-11-plan.md](metal-trader-feedback-2026-11-plan.md), К5
п. 1–4 (строки 244–266 файла).
**Решения владельца:** [П135](../api/audit/00-решения-владельца.md#p-135) (черновик без клиента,
`ORDER_CLIENT_REQUIRED`, снимок при назначении, резерв как обычно),
[П136](../api/audit/00-решения-владельца.md#p-136) (различия — настройки),
[П137](../api/audit/00-решения-владельца.md#p-137) (логика ERP),
[П146](../api/audit/00-решения-владельца.md#p-146) (выбранное первым, остальное FIFO),
[П148](../api/audit/00-решения-владельца.md#p-148) (практика: фронтовый этап бэкенд не пишет),
[П149](../api/audit/00-решения-владельца.md#p-149) (флаг `orderBatchPick`),
[П151](../api/audit/00-решения-владельца.md#p-151) (черновик без клиента — и со страницы «Новый заказ»).
**Зависит от:** этап 1 — [metal-trader-stage1-plan.md](metal-trader-stage1-plan.md), задачи 2
(`BatchOffer`, `BatchPick`), 3 (`domain/measure.ts`), 5 (`batchPicks` в моке, `getBatchOffers`),
8 (`UnitAmountInput.vue`), 9 (флаг `orderBatchPick`), 10 (последняя правка `useOrderCreate.ts`
этапа 1). Этап 2 — [orders-backend-plan.md](orders-backend-plan.md), решения Р2-3, Р2-4, Р2-5,
Р2-9 и задача 3 (контракт П135): этот план берёт их имена и статусы, а не придумывает свои.
**Скилы:** `vue-rules.md` (весь), `verify.md` (цикл), `api-contract.md` (задача 1),
`create-api-feature.md` (только задача 9, если она не пустая), `create-plan.md` (форма плана).
Новых страниц нет — фазы `create-page.md` отображены на задачи таблицей §5.

Ветка: `feat/orders-stage6-batch-to-order` от `main` (после слияния этапа 1).

---

## 1. Замер (2026-12-02) — от чего план отталкивается

Каждая строка проверена грепом или чтением в этой сессии; путь — от `frontend_vue/`, если не
сказано иное.

| # | Факт | Где |
|---|---|---|
| З1 | Клиент у заказа обязателен по типу: `clientId: string`, `clientName: string`, `clientVatCode: string`, `clientAddress: string`, `clientPaymentTermsDays: number` у `Order`; `clientId`/`clientName: string` у `OrderListItem` | `src/types/order.ts:21-22`, `:479-482`, `:492` |
| З2 | Фильтр списка: `OrderFilters.clientId: string \| null`; фильтра по автору нет | `src/types/order.ts:662-670` |
| З3 | **Автора у заказа нет** — `createdBy`/`managerId`/`authorId` не встречаются ни в типах, ни в моке, ни в сервисе заказов | `grep -rn "createdBy\|managerId\|authorId" src/types/order.ts src/services/mocks/orders.ts src/services/ordersService.ts` — пусто |
| З4 | Текущий пользователь мока — `settings.profile` (без `id`, есть `email`, `role`); пользователи с `id` — `settings.users` (`usr-0` … с теми же адресами) | `src/types/settings.ts:218-235`; `src/services/mocks/settings.ts:191-203`, `:350-357`; `actingUser()` — `src/services/mocks/orders.ts:1925-1931` |
| З5 | `mockCreateOrder` требует клиента: `refuse('CLIENT_NOT_FOUND')` и снимок четырёх реквизитов при создании; `vatMode` выводится из `documentType` | `src/services/mocks/orders.ts:1676-1751` (отказ `:1683`, снимок `:1693-1698`, `vatMode` `:1706`) |
| З6 | `mockPatchOrder` принимает восемь полей белым списком; `clientId` среди них нет | `src/services/mocks/orders.ts:1761-1797` |
| З7 | `mockPatchOrderStatus`: порядок проверок — `UNKNOWN_ORDER_STATUS`, версия, затем склад; проверки клиента нет | `src/services/mocks/orders.ts:1871-1915` |
| З8 | Отгрузка, счёт и платёж **не проверяют статус** — заказ в `new` можно отгрузить, выставить счёт, принять платёж напрямую; кнопки карточки тоже не зависят от статуса | `mockCreateShipment` `src/services/mocks/orders.ts:3700`, `mockCreateInvoice` `:4269`, `mockAddOrderPayment` `:3961`; кнопки `src/views/admin/orders/OrderCardPage.vue` — `data-test="order-ship-btn"`, `data-test="order-add-payment-btn"`, `data-test="order-services-invoice-btn"`, `data-test="order-advance-invoice-btn"` |
| З9 | Каталог «код → статус» мока — `ORDERS_REFUSAL_STATUS`; код вне него уходит 500 | `src/services/mocks/orders.ts:5323-5399`, `refuse()` `:5407-5412` |
| З10 | Сторож каталога ищет только `throw new Error(` — новый `refuse('…')` без строки в §6 его не покраснит (это находка А2 этапа 2, чинится его задачей 1) | `src/services/mocks/order-audit-contract-conformance.spec.ts:32` |
| З11 | Сообщения человеку по коду — `ERROR_KEYS`; сторож требует ключ у каждого кода §6 | `src/services/orderLineEdits.ts:624`, `CLIENT_NOT_FOUND` `:681`; сторож — тот же спек, `it('every documented code reaches a human message')` |
| З12 | Список: поиск по `clientName.toLowerCase()`, сортировка сравнением `<`/`>` по колонке, ключ `clientName` разрешён — `null` в имени уронит поиск и даст неопределённый порядок | `src/services/mocks/orders.ts:1564-1569`, `:1469-1478`, `:1596-1609` |
| З13 | Разбор query списка в моке собирает `OrderFilters` поимённо; `createdBy` не читается | `src/services/mocks/index.ts:663-678` |
| З14 | Канбана заказов **нет**: флаг `orderKanbanView` объявлен и ни одним представлением не читается | `src/config/featureFlags.ts:58`, `src/types/features.ts:54`, `tests/e2e/helpers/flags.ts:78`; `grep -rn orderKanbanView src --include=*.vue` — пусто |
| З15 | Страница создания: клиент обязателен — `validate()` и тост `orders.error_no_client`; `handleSave` шлёт `clientId!`; создание «возобновляемое» (`createdOrderId`) | `src/composables/useOrderCreate.ts:189-196`, `:411-415`, `:422-429`, `:395-409` |
| З16 | Выбор клиента на создании — поиск и пагинация **сервером**, радиосписок, выбор предлагает тип документа по стране | `src/composables/useOrderCreate.ts:111-186` (`loadClients` `:120`, `selectClient` `:166-185`); разметка `src/views/admin/orders/OrderCreatePage.vue:233-354` |
| З17 | Правило «`documentType` → `vatMode`» записано **дважды** | `src/composables/useOrderCreate.ts:360`, `src/services/mocks/orders.ts:1706`; предложение типа по стране — `suggestedDocumentType`, `src/domain/countries.ts:339-341` |
| З18 | Карточка: клиент и условия оплаты — статичный текст; форма шапки — `OrderFormFields`/`SAVABLE_FIELDS`, `clientId` в них нет; смена статуса — `CustomSelect` через `requestStatusChange` | `src/views/admin/orders/OrderCardPage.vue` — панель `data-test="order-info-left"`, `STATUS_OPTIONS`, `statusStr` с `requestStatusChange`; `src/composables/useOrderCard.ts:111-132`, `:596-615` |
| З19 | `CustomSelect` умеет `disabled` только целиком | `src/components/admin/ui/CustomSelect.vue:12-18`, `:94-97` |
| З20 | Тост — только текст: `show/success/error/info(message)`, ни ссылки, ни действия | `src/composables/useToast.ts:20-50` |
| З21 | Права заказа — `seeCost`, `manualCost`, `correction`; **права «создавать заказы» нет**; ссылка «Новый заказ» в списке ничем не закрыта | `src/types/settings.ts:247-254`; `src/composables/useOrderPermissions.ts`; `src/views/admin/orders/OrdersListPage.vue:143-146` |
| З22 | Карточка партии: панель действий — `batch-card-save-bar` (сохранить, отменить, движение, удалить) | `src/views/admin/warehouse/WarehouseBatchCard.vue:376-417` |
| З23 | Список партий — вкладка `batches` страницы склада; в строке — `row-actions` с `action-icon-btn` и `@click.stop` | `src/views/admin/warehouse/WarehousePage.vue:2021`, строка `:2430`, действия `:2460-2479` |
| З24 | У `BatchListItem` свободного остатка нет — только `quantityRemaining`; FIFO берёт **все** партии товара с остатком, без фильтра по статусу, свободное — `computeAvailable(quantityRemaining, reservedOn)` | `src/types/warehouse.ts:159-175`; `mockFifoAllocation` `src/services/mocks/warehouse.ts:1898-1925` |
| З25 | Этап 1 не реализован: `UnitAmountInput`, `orderBatchPick`, `BatchOffer`, `BatchPick` в коде не встречаются; `addOrderItem` ещё шлёт `batchId` | `grep -rn "UnitAmountInput\|orderBatchPick\|BatchOffer\|BatchPick" src tests` — пусто; `src/services/ordersService.ts:133` |
| З26 | Цена новой строки «из каталога, иначе наценка от себестоимости» живёт внутри модалки (`priceFor`); мок понимает оба входа: `unitPrice` или `marginPercent` (наценка от себестоимости раскладки) | `src/views/admin/orders/AddOrderItemsModal.vue:505-510`; `src/services/mocks/orders.ts:2474-2477` |
| З27 | Читатели клиента заказа вне домена: дашборд CRM (`order.clientName`), реестр входящих (`orderReceivables` копирует `clientId`/`clientName` заказа в `Receivable` с типом `string`) | `src/views/admin/sales-crm/SalesCrmPage.vue:204`; `src/services/mocks/orders.ts:5271-5292`; `src/types/finance.ts:107-108` |
| З28 | Литералы `OrderFilters` у четырёх вызывающих `getOrders` | `src/composables/useOrders.ts:15-23`, `src/composables/useSalesCrmDashboard.ts:32-42`, `src/composables/useClientCard.ts:179-190`, `src/views/admin/clients/ClientsListPage.vue:105` |
| З29 | Эталоны снимков, которые этап заденет: строка вкладки партий и шапка карточки партии | `tests/e2e/admin/warehouse/warehouse-visual.spec.ts:77` (`warehouse-row-batches.png`), `:113` (`warehouse-batch-card-header.png`) |
| З30 | Бэкенд: `orders.client_id` и четыре колонки снимка — `nullable=False`; автора нет; слайсов заказа нет — в `features/` лежит только `__init__.py`, ни одного `action.py` (пустым каталог по `ls` **не** выглядит, поэтому признак — счёт `action.py`) | `backend/app/modules/orders/shared/models.py:25-30`, `:52-55`; `ls -A backend/app/modules/orders/features` — `__init__.py`; `find backend/app/modules/orders/features -name action.py \| wc -l` — `0` |
| З31 | Образец автора-снимка на бэкенде — заметки поставщика: `author_id` (nullable FK) + `author_name` | `backend/app/modules/suppliers/shared/models.py:367-372` |
| З32 | Подстроки кодов машинно сторожит спека: `it('no code is a substring of another')` сравнивает объединение кодов §6 контракта и кодов «брошенных» — а «брошенные» сторож собирает только регуляркой `throw new Error\(` (З10), в `mocks/orders.ts` таких бросков 0, отказы идут через `throw refuse('…')`. Значит, новый код сторож подстрок видит **только после того, как он записан в §6** — поэтому задача 1 пишет коды в §6 до того, как задача 3 их бросает. Ручной греп 2026-12-02 по 92 кодам (§6 + `refuse(` в моках) против `ORDER_CLIENT_REQUIRED`, `ORDER_CLIENT_LOCKED`, `UNKNOWN_AUTHOR_FILTER` — 0 коллизий. План этапа 3 (рабочее дерево) берёт тот же `ORDER_CLIENT_REQUIRED`, голого `CLIENT_REQUIRED` в нём нет | `frontend_vue/src/services/mocks/order-audit-contract-conformance.spec.ts:62-69` (сторож), `:27-41` (`thrownCodes`, регулярка `:32`); `grep -c "throw new Error(" src/services/mocks/orders.ts` — `0`; `throw refuse(` — напр. `src/services/mocks/orders.ts:281`; `roo_code/plans/orders/metal-trader-stage3-documents-plan.md`, решение Д12 и абзац «Коды (новые)» §3 (`grep -n "ORDER_CLIENT_REQUIRED"`) |
| З33 | Тесты: `orders.spec.ts` — 126 `test(`, `order-offcuts.spec.ts` — 3; юнит создания — `useOrderCreate.spec.ts` (клиент задаётся руками `form.value.clientId = 'cli-1'`) | `grep -c "test(" tests/e2e/admin/orders/*.spec.ts`; `src/composables/useOrderCreate.spec.ts:107` |
| З34 | Спеки типизируются вместе с кодом: `tsconfig.json` включает `src/**/*.ts` и `tests/**/*.ts`, `npm run verify` начинается с `vue-tsc --noEmit`. Литералы фильтров заказа в спеках: `mockGetOrders(` зовут 33 места в 19 спеках (без `index.ts`), в т.ч. общие `const BASE` в `order-audit-scale.spec.ts:25` и `order-audit-list-api.spec.ts:29`; `getOrders(` с литералом `OrderFilters` — `src/services/ordersService.spec.ts:54-63`, `src/services/apiQuery.spec.ts:77` | `frontend_vue/tsconfig.json:39`; `frontend_vue/package.json:11`, `:25`; `grep -rn "mockGetOrders(" src tests \| grep -v "index.ts\|export function" \| wc -l` — `33` |
| З35 | Модалка добавления строк считает цену **на клиенте**: `priceFor` возвращает число — цена каталога, если `> 0`, иначе `round2(cost * (1 + defaultMarginPercent/100))` от FIFO-себестоимости превью; результат всегда уходит как `unitPrice`, `marginPercent` модалка не шлёт ни разу. Сервер: `unitPrice` → `pricingSeedFor(unitCost, unitPrice)` (цена хранится, `priceFollowsCost`), `marginPercent` → `{ marginPercent, manualUnitPrice: null }` — путь «наценку кладёт сервер на себестоимость раскладки» в коде есть, но ни один вызывающий его не использует. `addOrderItem` требует `unitPrice: number`, `marginPercent?` — необязательно; мок при `marginPercent` `unitPrice` не читает | `src/views/admin/orders/AddOrderItemsModal.vue:505-510`, вызовы `:243`, `:474`, `:522`; `grep -n marginPercent AddOrderItemsModal.vue` — пусто; `src/services/orderLines.ts:133-151`; `src/services/mocks/orders.ts:2332-2336`, `:2178-2181`; `src/services/ordersService.ts:130-131`; оба вызова `addOrderItem` шлют `unitPrice` без `marginPercent` — `src/composables/useOrderCard.ts:448-459`, `src/composables/useOrderCreate.ts:444-451`; `ProductListItem.price`/`Product.price: number \| null` — `src/types/product.ts:43`, `:65` |

---

## 2. Решения без владельца

Приняты по логике ERP (П137) и правилу «различия — настройки» (П136). Это решения плана, а не
владельца: в реестр `00-решения-владельца.md` они не вносятся, пока владелец не утвердит план
(как Р1–Р12 этапа 1 стали П138–П149 только после «да»).

**Р6-1. Провод П135 — ровно как в этапе 2, второго варианта нет.** `POST /api/orders` —
`clientId: string | null`; `PATCH /api/orders/:id` принимает `clientId` (значение — пересоздаёт
снимок, `null` — снимает клиента) только в `new` (Р2-4); фильтры списка `clientId=none` и
`createdBy=me` (Р2-9); автор `createdBy` (Р2-5); проверки базы (Р2-3) — дело сервера. Кто из двух
планов пишет контракт первым — пишет всё; второй только дописывает своё (задача 1).

**Р6-2. Автор — `createdBy: { userId: string | null; name: string }`**, снимок при создании, в
`Order` и `OrderListItem`. `userId` может стать `null` (FK `SET NULL`, Р2-5; образец — З31).
В моке: `userId` — `id` из `settings.users`, чей `email` равен `settings.profile.email` (З4);
не нашёлся — `null`, имя — как у `actingUser()`. Засеянным заказам автор назначается **по
индексу** (`users[i % n]` среди активных с ролью `owner | admin | manager`), **без** вызова
генератора случайных чисел: лишний вызов `rng()` в `generateOrders` сдвинет все последующие
засеянные числа и перепишет половину эталонов.

**Р6-3. Без клиента нельзя — одним кодом `ORDER_CLIENT_REQUIRED` (409):** уход из `new` (П135),
**отгрузка, счёт любого вида и платёж** (З8: они не закрыты статусом, и черновик без клиента
иначе отгрузил бы товар никому). Можно: строки, услуги, файлы, заметки, резерв (П135), удаление.
Документы этапа 3 обязаны брать **этот же** код, и план этапа 3 его уже берёт (З32): любой
второй код вроде голого `CLIENT_REQUIRED` был бы подстрокой `ORDER_CLIENT_REQUIRED`, и сторож §6
(«no code is a substring of another») покраснел бы в момент записи.

**Р6-4. `ORDER_CLIENT_LOCKED` (409) шире, чем статус.** Клиент меняется и снимается только у
заказа в `new` **и** без единой отгрузки, счёта и платежа — включая отменённые и отозванные:
документ остаётся выписанным на того, кому выписан, и смена клиента переписала бы его адресата.
Правило без «живых/отозванных» — проще и строже, и его не надо считать по корректировкам. Р2-4 этапа 2 называет
только статус — дополнение записывается в контракт задачей 1 и попадает в слайс С3 этапа 2.

**Р6-5. Порядок проверок смены статуса:** `UNKNOWN_ORDER_STATUS` → версия → `ORDER_CLIENT_REQUIRED`
(только если целевой статус не `new` и `clientId === null`) → склад. Клиент раньше склада: отказ
по складу у заказа без клиента подсказал бы чинить не то.

**Р6-6. Тип документа и НДС.** Черновик из «В заказ» рождается `documentType: 'local'` (то же
умолчание, что у формы создания, `useOrderCreate.ts:42`); со страницы создания — что выбрано в
форме. При назначении клиента в карточке форма получает `documentType =
suggestedDocumentType(country)` и `vatMode = defaultVatModeFor(documentType)` — оба видны и
правятся до «Сохранить» (clean-slate). `defaultVatModeFor` — **одна** функция рядом с
`suggestedDocumentType` в `src/domain/countries.ts`; две нынешние записи правила (З17) переходят
на неё.

**Р6-7. Диалог «В заказ»** (`views/admin/orders/AddBatchToOrderModal.vue` на `AppModal`):
- количество — `UnitAmountInput` этапа 1; единица по умолчанию — единица продажи товара; число по
  умолчанию — свободное этой партии, переведённое в эту единицу (`fromWarehouseQuantity`);
- куда — радио «существующий черновик» / «новый черновик без клиента»; по умолчанию —
  существующий, если у пользователя есть хотя бы один черновик, иначе новый;
- черновики — `GET /api/orders?status=new&createdBy=me&sortBy=createdAt&sortDir=desc&pageSize=10`
  плюс поиск по номеру (параметр `search`); строка — номер, клиент или пилюля «без клиента»,
  дата, число строк (`itemCount`).

**Р6-8. Строка — с выбранной партией, остальное FIFO (П146).** `batchPicks: [{ batchId, quantity:
min(free, toWarehouseQuantity(qty, unit, measure)) }]`; если просили больше свободного этой
партии, остаток добирает FIFO, и диалог говорит это заранее («N из партии, остальное — по FIFO»).
`free` берётся из `getBatchOffers` этапа 1 — единственного источника «свободно за вычетом чужих
резервов»; своей формулы свободного диалог не заводит. `free = 0` — кнопка «Добавить» заблокирована,
причина рядом.

**Р6-9. Цена строки: цена каталога, иначе наценку кладёт сервер.** Модалка добавления считает цену
сама — от FIFO-себестоимости своего превью — и всегда шлёт `unitPrice` (З35). У диалога превью
себестоимости нет, а своей формулы себестоимости заводить нельзя (Л5), поэтому он берёт второй
вход того же эндпоинта, который мок уже исполняет (З26, З35):
- `catalogPriceOf(product) !== null` → тело `{ unitPrice: <цена каталога> }`, как у модалки;
- иначе → `{ unitPrice: 0, marginPercent: <defaultMarginPercent целевого заказа> }`; сервер кладёт
  наценку на себестоимость **фактической** раскладки (доля партии + FIFO), строка хранит
  `marginPercent` = наценке заказа и `manualUnitPrice: null` (`src/services/mocks/orders.ts:2474-2477`).
  `unitPrice: 0` — потому что поле в подписи `addOrderItem` обязательное (`ordersService.ts:130`),
  а при `marginPercent` мок его не читает (`mocks/orders.ts:2332`); `requireFiniteNumbers` нуль
  пропускает (`mocks/orders.ts:2052-2059`).

Общая часть с модалкой одна — «цена каталога 0 или `null` — это отсутствие цены» (комментарий
`AddOrderItemsModal.vue:507`). Она выносится в `src/services/orderLines.ts` функцией
`catalogPriceOf(product: { price: number | null } | undefined): number | null` (`> 0` → цена, иначе
`null`); `priceFor` модалки начинает с неё, **поведение модалки не меняется** (тот же возврат
числа, тот же `unitPrice`, тот же расчёт от `cost`). Сам `priceFor` не переносится и на серверный
путь не переводится: это поменяло бы, как хранятся строки модалки (`manualUnitPrice` → `null`), —
не задача этапа 6. Расхождение двух путей по хранению (у строки модалки цена записана и
`priceFollowsCost`, у строки диалога — только наценка) осознанное: строка диалога цены никому не
называла, записывать нечего.

Источник наценки — полный `Order`, а не строка списка:
`OrderListItem` поля `defaultMarginPercent` не несёт (`src/types/order.ts:18-39`), у `Order` оно
есть (`src/types/order.ts:499`). Для существующего черновика диалог читает его через
`getOrder(draftId)` (`src/services/ordersService.ts:71-73`) в момент выбора черновика; для нового
— из ответа `createOrder`, который возвращает `Order` (`src/services/ordersService.ts:75-81`). Если
этап 1 уже вынес в `services/orderLines.ts` функцию с тем же смыслом, что `catalogPriceOf`
(`grep -n "price > 0\|price != null" src/services/orderLines.ts`), — диалог и модалка зовут её, вторая
не пишется.

**Р6-10. Новый черновик.** Если `createOrder` уже принимает строки одним телом (П104, задача 23
этапа 2; признак — `grep -n "items" src/services/ordersService.ts` в подписи `createOrder`) —
один запрос. Иначе два: `POST /api/orders { clientId: null, documentType: 'local' }`, затем
`POST /items`. Упал второй — диалог остаётся открытым в состоянии «Черновик ORD-… создан, строка
не добавлена: <причина>» со ссылкой на черновик; повтор шлёт только строку в уже созданный
черновик (тот же принцип, что `createdOrderId` на создании, З15). Пустой черновик молча не
удаляется.

**Р6-11. Версию при добавлении в существующий черновик диалог не шлёт.** `OrderListItem` версии не
несёт, добавление строки аддитивно, а контракт §3 разрешает запрос без предусловия. Открытая
параллельно карточка этого черновика получит `ORDER_VERSION_CONFLICT` на своём «Сохранить» — это
существующее поведение, и оно правильное.

**Р6-12. Итог — в самом диалоге, а не в тосте** (тост ссылок не умеет, З20; расширять общий тост
ради одного места — правка общего пола). После успеха диалог переходит в состояние «Добавлено в
ORD-…» с `router-link` на карточку (`admin-order-card`) и кнопкой «Закрыть»; плюс обычный
`toast.success` текстом.

**Р6-13. Где кнопка и когда видна.** Карточка партии — кнопка в `batch-card-save-bar`; список
партий — `action-icon-btn` в `row-actions` с `@click.stop` (#31). Видна при флаге `orderBatchPick`
(П149: одна идея «конкретная партия в строке») и `quantityRemaining > 0` — тот же признак, по
которому партию видит FIFO (З24), без списка статусов. Права не проверяются: права «создавать
заказы» нет (З21), заводить его — не этот этап.

**Р6-14. Список заказов.** Клиента нет — пилюля «без клиента» (`status-pill pill-warning` из
`_status-pills.css`) через один компонент `views/admin/orders/OrderClientLabel.vue` — он же на
дашборде CRM и в диалоге. Фильтр «Клиент: все / без клиента» (`CustomSelect`, значения `''` и
`'none'`, #24) — в той же панели, что статус (#19); попадает в «Сохранить вид». В моке `null` в
имени при сортировке считается пустой строкой; поиск пропускает заказы без имени по имени, но
находит по номеру. Канбана нет (З14) — пилюля там не нужна.

**Р6-15. Назначение клиента в карточке** — `OrderClientPicker` (вынесенный выбор клиента со
страницы создания, задача 4) в панели шапки, когда клиент не заблокирован по Р6-4; иначе — как
сейчас, текстом. Сохранение — clean-slate, шаг 1 (`saveFormFields`): `clientId` в
`SAVABLE_FIELDS`. До «Сохранить» условия оплаты и имя показываются от выбранного клиента
(предпросмотр), после — от снимка сервера. Кнопки «снять клиента» в интерфейсе нет: заменить
достаточно, а снять умеет API (Р2-4).

**Р6-16. Без клиента в карточке:** выбор статуса заблокирован (`disabled`) с подсказкой
«назначьте клиента, чтобы двинуть заказ дальше»; «Отгрузка», «Платёж», «Аванс», «Счёт за услуги»
заблокированы с той же подсказкой; «Зарезервировать» доступна. Сервер отказывает независимо от
кнопок (Р6-3) — кнопка не право.

**Р6-17. Страница «Новый заказ» без клиента (П151).** `validate()` и звёздочка «обязательно»
уходят; под панелью клиента — подсказка «без клиента заказ останется черновиком»; `handleSave`
шлёт `clientId: form.clientId` (может быть `null`). Ключ `orders.error_no_client` больше никто не
читает — удаляется из трёх языков. Предложение типа документа — по-прежнему только при выборе
клиента.

**Р6-18. Засеянных черновиков без клиента нет.** Число заказов (`TOTAL_ORDERS`) и эталоны списка
не меняются; e2e создаёт свой черновик сам.

**Р6-19. Реестр входящих.** `orderReceivables` (З27) перебирает заказы через предикат-сужение
`hasClient(order)`; что за ним не теряется ничего, доказывает инвариант-спека задачи 3: ни одна
последовательность операций не оставляет у заказа без клиента отгрузки, счёта или платежа
(Р6-3 + Р6-4). Тип `Receivable` не меняется.

**Р6-20. Бэкенд этапом 6 не пишется** (практика П148). Сервер П135 — задачи 4, 11, 12, 15 этапа 2;
дополнения Р6-3, Р6-4 и код `UNKNOWN_AUTHOR_FILTER` задача 1 записывает в контракт, этап 2 читает
их оттуда. Исключение — задача 9: если к моменту исполнения слайсы этапа 2 уже существуют, она
дописывает в них дополнения сама.

---

## 3. Формы (TypeScript) — истина для задач 1–3

```ts
// src/types/order.ts — изменения
export interface OrderAuthor {
  /** `null` — пользователь удалён (FK SET NULL, Р2-5). */
  userId: string | null
  /** Снимок имени на момент создания. */
  name: string
}
export interface OrderListItem {
  /* … */
  clientId: string | null          // null только у status 'new' (П135)
  clientName: string | null
  createdBy: OrderAuthor
}
export interface Order {
  /* … */
  clientId: string | null
  clientName: string | null        // снимок — null, пока клиента нет
  clientVatCode: string | null
  clientAddress: string | null
  clientPaymentTermsDays: number | null
  createdBy: OrderAuthor
}
export interface OrderFilters {
  /* … */
  /** id клиента, 'none' — только без клиента, null — без фильтра (Р2-9). */
  clientId: string | null
  /** 'me' — только свои; null — все. Чужой id не принимается (Р2-9). */
  createdBy: 'me' | null
}

// src/services/ordersService.ts
createOrder(data: { clientId: string | null; documentType: OrderDocumentType; currency?: string })
// patchOrder — подпись прежняя (Partial<Order>), clientId идёт в ней

// src/services/mocks/orders.ts — mockGetOrders принимает query сырым, как сервер:
// `status`, `sortBy`, `sortDir` там уже `string` и проверяются в validateListRequest.
// `createdBy` — НЕОБЯЗАТЕЛЬНОЕ: на проводе параметр query может отсутствовать, и это то же
// «без фильтра», что `null`. Обязательным его делать нельзя: 33 вызова в 19 спеках строят этот
// литерал без него (З34) и перестали бы компилироваться. Исключение из «T | null вместо
// undefined» ровно здесь, в сыром query мока; в OrderFilters поле обязательное.
mockGetOrders(filters: { /* прежние поля */; createdBy?: string | null }, pagination)
// src/services/mocks/index.ts — литерал фильтров типизируется параметром мока, а не OrderFilters:
// const filters: Parameters<typeof mockGetOrders>[0] = { …, createdBy: params?.createdBy ?? null }

// src/domain/countries.ts — рядом с suggestedDocumentType (Р6-6)
export function defaultVatModeFor(documentType: OrderDocumentType): VatMode

// src/services/orderLines.ts — Р6-9: «цена каталога 0 или null — цены нет»
export function catalogPriceOf(product: { price: number | null } | undefined): number | null
```

**Провод:**

| Эндпоинт | Изменение |
|---|---|
| `POST /api/orders` | `clientId: string \| null`; при `null` снимок пустой — `null` все поля, которые пишет `clientSnapshot` (сегодня 4; этап 3 добавляет 4 поля Д9, этап 4 — `priceGroup`); `createdBy` — от сессии |
| `PATCH /api/orders/:id` | `+ clientId: string \| null` — снимок пересоздаётся / снимается; `ORDER_CLIENT_LOCKED` по Р6-4; `CLIENT_NOT_FOUND` на неизвестный id |
| `PATCH /api/orders/:id/status` | `ORDER_CLIENT_REQUIRED` по Р6-5 |
| `POST /api/orders/:id/shipments`, `POST /:id/invoices`, `POST /:id/payments` | `ORDER_CLIENT_REQUIRED` (Р6-3) |
| `GET /api/orders` | `+ createdBy=me`; `clientId=none`; `UNKNOWN_AUTHOR_FILTER` на любое другое значение `createdBy`; в ответе `createdBy`, `clientId`/`clientName` nullable |
| `GET /api/orders/:id` | `createdBy`; пять полей клиента nullable |

Коды (новые): `ORDER_CLIENT_REQUIRED` 409, `ORDER_CLIENT_LOCKED` 409, `UNKNOWN_AUTHOR_FILTER` 422.
Первые два этап 2 вводит своей задачей 3 — этот план их не переименовывает.

---

## 4. Задачи

Порядок объявлен: «зависит от» называет номер. Параллельно — только помеченные «независима», и
только если не трогают одних файлов. После **каждой** задачи — машинная приёмка
`cd frontend_vue && npm run verify`; трогавшие мок заказов или домен — плюс `npm run test:audit`.
Линзы — номера из `verify.md`; полный свип — задача 11. Журнал цикла —
`roo_code/roo-context/verify-runs/metal-trader-stage6.md`.

**Очерёдность по общим файлам с соседними планами.** `src/composables/useOrderCreate.ts` правят
задача 10 этапа 1, задача 23 этапа 2 и задачи 4–5 здесь; файлы `ordersService.ts` и `mocks/orders.ts`
(здесь — `createOrder`, `mockCreateOrder`) — задача 5 этапа 1 (те же файлы, другие функции),
задача 23 этапа 2 и задачи 2–3 здесь; функцию снимка
`clientSnapshot` в `mocks/orders.ts` — задача 8 этапа 3, задача 8 этапа 4 и задача 3 здесь. Всё —
последовательно, никогда параллельно.
§6 `orders-backend-contract.md` и `api/orders.md` правят задачи 1 и 3 этапа 2, задача 1 этапа 1 и
задача 1 здесь — тоже последовательно; кто пишет позже, дописывает своё, не переписывая чужое.

**Общий файл i18n внутри этапа.** `src/i18n/admin/orders.ts` правят задачи 1, 5, 6, 7 и 8, поэтому
UI-задачи идут строго цепочкой **4 → 5 → 6 → 7 → 8**, без параллели (правила 2 и 5 автономного
прогона `create-plan.md`). Параллельно с цепочкой — только задача 9: она трогает лишь `backend/` и
журнал.

### Задача 0 — подготовка и входной гейт
Зависит от: —.

1. Чужой прогон и чужие правки (память «Две сессии на одной ветке»). Три команды, каждая обязана
   дать пустой вывод, иначе задача падает с текстом «занято: <какая команда, её вывод>»:
   ```bash
   ss -ltn '( sport = :5173 )' | tail -n +2          # порт dev-сервера свободен
   pgrep -af "[p]laywright|[v]ite"                   # нет чужого playwright/vite
   git status --porcelain                            # дерево чистое — чужого незакоммиченного нет
   ```
   Скобки `[p]`, `[v]` — чтобы образец не совпал с командной строкой самой оболочки; процесс
   исполнителя (`claude`) не ищется вовсе — он всегда есть и ничего не доказывает.
2. **Гейт этапа 1** — каждая команда обязана найти совпадение, иначе задача падает с текстом
   «этап 1 не закрыт: нет <что>»:
   ```bash
   cd frontend_vue
   test -f src/components/admin/ui/UnitAmountInput.vue
   grep -n "export function toWarehouseQuantity\|export function fromWarehouseQuantity" src/domain/measure.ts
   grep -n "getBatchOffers" src/services/warehouseService.ts
   grep -n "batchPicks" src/services/ordersService.ts
   grep -n "orderBatchPick" src/config/featureFlags.ts src/types/features.ts tests/e2e/helpers/flags.ts
   ```
3. `git switch -c feat/orders-stage6-batch-to-order`.
4. Журнал `roo_code/roo-context/verify-runs/metal-trader-stage6.md`. В него — базовые числа:
   (а) какой путь возьмёт задача 1: `grep -n "ORDER_CLIENT_REQUIRED" roo_code/plans/orders/orders-backend-contract.md`
   — есть или нет; (б) резолвер ссылок по `roo_code/roo-context/api/orders.md` и
   `roo_code/plans/orders/orders-backend-contract.md` (построчный отчёт, `verify.md` «Два
   счётчика»); (в) `npm run test:unit` и `npm run test:audit` — числа тестов; (г) есть ли слайсы
   заказа на бэкенде — для задачи 9: `find backend/app/modules/orders/features -name action.py | wc -l`
   (число; `ls` не годится — в каталоге всегда лежит `__init__.py`, З30).

Приёмка: три команды пункта 1 дали пустой вывод; журнал существует и несёт (а)–(г); пять команд
гейта нашли совпадения.

### Задача 1 — контракт (contract-first)
Зависит от: 0. Скил `api-contract.md` целиком, линзы К1–К7. Файлы:
`roo_code/roo-context/api/orders.md`, `roo_code/plans/orders/orders-backend-contract.md` (§2 «Заказ»,
§4.1, §6 и, если есть, §6.1), `frontend_vue/src/services/orderLineEdits.ts` (`ERROR_KEYS`, `:624`),
`frontend_vue/src/i18n/admin/orders.ts` (три языка).

Путь по пункту (а) журнала:
- **(а) = нет** (задача 3 этапа 2 ещё не исполнена): записать по §3 этого плана всё — разделы
  `POST /api/orders` (снять отметку «Решение владельца, ещё не в коде» не здесь — это делает
  write-back задачи 3, когда мок исполнит), `PATCH /api/orders/:id`, `PATCH .../status`, `GET
  /api/orders`, `GET /api/orders/:id`; строку `createdBy` и nullable клиента в таблице §2 «Заказ»;
  §4.1 — абзац П135 и Р6-4; коды `ORDER_CLIENT_REQUIRED`, `ORDER_CLIENT_LOCKED`,
  `UNKNOWN_AUTHOR_FILTER` в §6 (и в §6.1 со статусами 409/409/422, если подраздел уже есть).
- **(а) = есть**: дописать только отсутствующее — Р6-3 (отказ отгрузки, счёта, платежа без
  клиента — в разделы `POST .../shipments`, `.../invoices`, `.../payments`), Р6-4 (блокировка по
  документам — в раздел `PATCH /api/orders/:id`), Р6-5 (порядок проверок), код
  `UNKNOWN_AUTHOR_FILTER`. Чужой текст не переписывать.

В обоих путях: каждый новый код — строка в `ERROR_KEYS` и ключ `orders.error_client_required`,
`orders.error_client_locked`, `orders.error_unknown_author_filter` в трёх языках. Ссылки
`файл:строка` на ещё не написанный код не ставить — только имена функций; строки дописывает
write-back задачи 3.

Приёмка: `npm run verify` (строка `[контракт]` не краснеет); `npm run test:audit` — сторож §6
зелёный, и отдельно сторож подстрок по обновлённому §6 — `cd frontend_vue && npx vitest run
--config vitest.audit.config.ts src/services/mocks/order-audit-contract-conformance.spec.ts -t
"no code is a substring"` зелёный (З32);
`CONTRACT_REFS=roo_code/roo-context/api/orders.md npx vitest run src/services/contractRefs.spec.ts` и
то же для `orders-backend-contract.md` — битых не больше, чем в журнале. Линзы К1–К7, Л2, Л3.

### Задача 2 — типы и их читатели
Зависит от: 1. Файлы: `src/types/order.ts`, `src/services/ordersService.ts` (`createOrder`
`:75-81`), `src/domain/countries.ts`, и все места, которые после смены типов не компилируются —
перечень ниже, проверенный грепом (З1, З27, З28):

- `createOrder` (`src/services/ordersService.ts:75-81`) — `clientId: string | null` по §3. Эту
  подпись меняет **только** эта задача; задача 3 `ordersService.ts` не трогает. (План этапа 2,
  задача 23, называет владельцем этой правки её же — задачу 2 этапа 6; §7, находка 8.)
- литералы `OrderFilters` — `+ createdBy: null`: `src/composables/useOrders.ts:15-23`,
  `src/composables/useSalesCrmDashboard.ts:33-41`, `src/composables/useClientCard.ts:180-188`,
  `src/views/admin/clients/ClientsListPage.vue:105`, и два литерала в спеках (они типизируются —
  З34): `src/services/ordersService.spec.ts:54-63`, `src/services/apiQuery.spec.ts:77`;
- разбор query в моке (`src/services/mocks/index.ts:664-672`): литерал сейчас типизирован
  `OrderFilters` (`:663`), а `OrderFilters.createdBy` станет `'me' | null` — сырой строке query туда
  нельзя без приведения. Поэтому: у параметра `filters` в `mockGetOrders`
  (`src/services/mocks/orders.ts:1534-1543`) — `+ createdBy?: string | null` (сырой, как уже
  `status`/`sortBy`/`sortDir`; **необязательный** — §3: 33 вызова `mockGetOrders` в 19 спеках
  (З34) остаются без правки и компилируются; отсутствие = `null` = без фильтра); литерал в `index.ts:663` типизируется
  `Parameters<typeof mockGetOrders>[0]` и получает `createdBy: params?.createdBy ?? null`; импорт
  `OrderFilters` в `index.ts:192` после этого не нужен (греп: используется только на `:663`) —
  удалить. Нормализовать к `'me'` здесь **нельзя**: тогда `createdBy=usr-1` молча стал бы «все», и
  отказ `UNKNOWN_AUTHOR_FILTER` задачи 3 был бы недостижим. В этой задаче мок поле только
  принимает, не фильтрует;
- литерал `OrderListItem` в `mockGetOrders` (`src/services/mocks/orders.ts:1548-1561`) —
  `+ createdBy: o.createdBy` (поле в типе обязательное, без него не компилируется);
- `defaultVatModeFor` по §3; `src/composables/useOrderCreate.ts:360` и
  `src/services/mocks/orders.ts:1706` переходят на неё (Л5, З17) — поведение то же;
- фикстура `Order` в `src/composables/useOrderCard.spec.ts:142` — `+ createdBy`;
- `src/services/mocks/orders.ts`: литералы заказа в `generateOrders` (`:618-624`) и
  `mockCreateOrder` (`:1630-1690`) получают `createdBy` (Р6-2: по индексу, без `rng()`);
  `orderReceivables` (`:4725`) — перебор через `hasClient` (Р6-19); поиск и сортировка (`:1504-1509`,
  `:1536-1549`) — безопасны к `null` по Р6-14.

Не перезаписывать файлы — дописывать. Без `any`, `T | null` вместо `undefined`. Поведение мока
в этой задаче **не меняется** (клиент по-прежнему обязателен) — только типы и `null`-безопасность.

Приёмка: `npm run verify` (его первый шаг `vue-tsc --noEmit` типизирует и спеки — З34; ни один
файл `*.spec.ts`, кроме двух названных выше и `useOrderCard.spec.ts`, задача не правит:
`git diff --name-only -- '*.spec.ts'` — ровно эти три); `npm run test:audit` зелёный без правки ожиданий (засеянные данные
кроме `createdBy` не сдвинулись — доказательство, что `rng()` не тронут). Линзы Л4, Л5, Л10.

### Задача 3 — мок: черновик без клиента, назначение, отказы, фильтры
Зависит от: 2. Файлы: `src/services/mocks/orders.ts`, `src/services/mocks/index.ts`,
`src/domain/orderStatus.ts` (`isClientLocked`); новая спека `src/services/mocks/order-audit-clientless-draft.spec.ts`
(имя `order-audit-*` — чтобы её гонял `test:audit`). Идёт одна: параллельно ничего в этих файлах.

1. `mockCreateOrder`: `clientId: null` — заказ без клиента, все поля снимка `null` (столько, сколько
   их пишет `clientSnapshot`, п. 2), `createdBy` по Р6-2;
   `clientId` строкой и неизвестный — по-прежнему `CLIENT_NOT_FOUND`. Ветка роута
   `src/services/mocks/index.ts:1117-1121` типизирует тело с `clientId: string | null`.
2. `mockPatchOrder`: `clientId` по Р6-1 и Р6-4 — блокировка через `isClientLocked` (новый
   предикат в `src/domain/orderStatus.ts`, форма — в задаче 7) (снимок из `mockGetClients()` тем же набором полей,
   что `mockCreateOrder`, — общая функция `clientSnapshot(client)` в моке, не вторая копия);
   запись в историю «Клиент: было → стало» через `appendHistory`. **Функция снимка одна на три
   этапа:** `grep -n "function clientSnapshot" src/services/mocks/orders.ts` — нашлась (этап 3 с
   полями Д9 или этап 4 с `clientSnapshot(client, groups)` слит раньше) — звать её с той сигнатурой,
   что есть, второй не заводить; не нашлась — завести и заменить ею обе копии снимка
   (`mocks/orders.ts:621-624` — сид, `:1694-1698` — `mockCreateOrder`). **Стык с этапом 4 (Р4-8
   его плана):** `grep -n "function repriceForGroup" src/services/mocks/orders.ts` — нашлась —
   назначение и смена клиента сразу после `clientSnapshot` зовут `repriceForGroup(order)` (строки
   прайса и калькулятора пересчитываются множителем группы нового клиента); не нашлась — запись в
   журнал «подключит задача 8 этапа 4» (её признак — `delta.clientId` в моке).
3. `mockPatchOrderStatus`: `ORDER_CLIENT_REQUIRED` по Р6-5.
4. `mockCreateShipment`, `mockCreateInvoice`, `mockAddOrderPayment`: `ORDER_CLIENT_REQUIRED` первой
   проверкой после `ORDER_NOT_FOUND`.
5. `mockGetOrders`: `clientId === 'none'` — только `clientId === null`; `createdBy`: `'me'` — только
   `createdBy.userId` текущего пользователя (Р6-2), отсутствует или `null` — без фильтра, иное —
   `UNKNOWN_AUTHOR_FILTER` в `validateListRequest` (`src/services/mocks/orders.ts:1500`; его
   параметр `filters` получает `createdBy?: string | null`, как у `mockGetOrders`; отказ — до первой строки, как соседние
   `UNKNOWN_SORT_KEY`/`INVALID_DATE_FILTER`). Сырое значение доходит сюда по проводу задачи 2
   (`index.ts` → `mockGetOrders`); `createdBy` в строках списка уже положила задача 2.
6. `ORDERS_REFUSAL_STATUS` (`:4777`): `ORDER_CLIENT_REQUIRED: 409`, `ORDER_CLIENT_LOCKED: 409`,
   `UNKNOWN_AUTHOR_FILTER: 422`.

Спека (новая), утверждения поимённо:
- черновик без клиента: строка добавляется, резерв ставится, смена статуса на любой не-`new` —
  `ORDER_CLIENT_REQUIRED`, отгрузка/счёт (`regular` и `advance`)/платёж — тот же код, и **ничего
  не записано** (версия и `STORE` те же);
- назначение клиента снимает реквизиты из карточки клиента (все поля `clientSnapshot`); смена —
  пересоздаёт; после назначения статус меняется; если этап 4 слит — строка с `listPriceSource =
  'price_list'` после назначения клиента другой группы получает цену с его множителем;
- `ORDER_CLIENT_LOCKED`: заказ не в `new`; заказ в `new` с отгрузкой (в том числе отменённой); с
  платежом; со счётом;
- список: `clientId=none` отдаёт только заказы без клиента; `createdBy=me` — только свои;
  `createdBy=usr-1` — `UNKNOWN_AUTHOR_FILTER`; сортировка по `clientName` с `null` детерминирована;
  поиск по номеру находит заказ без клиента;
- **инвариант Р6-19:** случайные последовательности (тот же `mulberry32`-подход, что
  `order-audit-fuzz-server.spec.ts`) из создать-без-клиента / назначить / снять / отгрузить /
  счёт / платёж / смена статуса — ни разу не оставляют заказ без клиента с отгрузкой, счётом или
  платежом, и `orderReceivables()` содержит ровно все неотозванные счета.

**Инверсия (Л9)**, каждая — в журнал, затем откат: убрать проверку из `mockAddOrderPayment` —
краснеет утверждение платежа и инвариант; убрать блокировку по документам из `mockPatchOrder` —
краснеет `ORDER_CLIENT_LOCKED` «с отгрузкой» и инвариант; разрешить `createdBy` любой строкой —
краснеет отказ фильтра.

Write-back: строки `файл:строка` в разделы контракта из задачи 1; отметка `api/orders.md`
«Решение владельца, ещё не в коде» у `POST /api/orders` заменяется на «мок исполняет, бэкенд — этап
2». Приёмка: `npm run verify`, `npm run test:audit` (весь набор, включая фаззеры — зелёные), резолвер
по двум файлам контракта. Линзы Л3, Л4, Л5, Л9.

### Задача 4 — общий выбор клиента (вынос без изменения вида)
Зависит от: 3. Файлы: новые `src/composables/useClientPicker.ts`,
`src/views/admin/orders/OrderClientPicker.vue`; `src/composables/useOrderCreate.ts`,
`src/views/admin/orders/OrderCreatePage.vue`.

- `useClientPicker()` — `clients`, `loadingClients`, `clientsError`, `clientSearch`,
  `clientPagination`, `loadClients` и оба вотчера с `skipNextPageWatch` — **перенос** из
  `useOrderCreate.ts:50-63`, `:110-165` без изменения логики; `useOrderCreate` зовёт его и отдаёт
  наружу те же имена (страница и `useOrderCreate.spec.ts` не замечают переноса).
- `OrderClientPicker.vue` — разметка `OrderCreatePage.vue:239-353` (содержимое панели, сама
  `GlassPanel` остаётся у страницы); пропсы `modelValue: string | null` (выбранный id),
  `selected: Client | null`, `testPrefix: string` (по умолчанию `'order-create-client'`, чтобы
  `data-test` страницы создания остались байт в байт), `required: boolean`; событие `pick(client)`.
  HTML-комментарий `:270` (питфолл #9) переносится комментарием в `<script setup>`.
- Перед созданием — греп на готовые (#61): `grep -rln "radio-input" src/components src/views/admin`
  — переиспользовать, если есть общий радиосписок с серверной пагинацией.

Доказательство «вид не изменился»: `npx playwright test tests/e2e/admin/orders/orders.spec.ts
--grep "create|client"` до и после на одном дереве — зелёный без перезаписи эталонов; юнит
`useOrderCreate.spec.ts` зелёный без правки. Перезапись эталона в этой задаче — провал задачи.

Приёмка: `npm run verify`; e2e уровня 1 (файл выше). Линзы Л5, Л6, Л9.

### Задача 5 — «Новый заказ» без клиента (П151)
Зависит от: 4. Файлы: `src/composables/useOrderCreate.ts`, `src/views/admin/orders/OrderCreatePage.vue`,
`src/views/admin/orders/OrderClientPicker.vue` (пропс `required`), `src/i18n/admin/orders.ts`,
`src/composables/useOrderCreate.spec.ts`.

По Р6-17: убрать `validate`, `errors`, `clearError` (`useOrderCreate.ts:47`, `:189-204`, `:412-415`)
и их чтения в странице (`OrderCreatePage.vue:241`, `:250`) — греп после правки пуст:
`grep -n "errors.clientId\|validate()\|error_no_client" src/composables/useOrderCreate.ts src/views/admin/orders/OrderCreatePage.vue`.
`createOrder({ clientId: form.value.clientId, … })` без `!`. Подсказка
`orders.create_client_optional_hint` (три языка) под списком, когда клиент не выбран,
`data-test="order-create-client-optional-hint"`. Ключ `orders.error_no_client` удалить из трёх
языков (`grep -rn error_no_client src tests` — пусто).

Юнит (дополнить `useOrderCreate.spec.ts`): сохранение без клиента создаёт заказ с `clientId: null`
и строками; с клиентом — как раньше; «возобновление» (`createdOrderId`) работает и без клиента.
Инверсия: вернуть `if (!form.value.clientId) return null` — первый тест краснеет.

Приёмка: `npm run verify`. Линзы Л1, Л2, Л8, Л9.

### Задача 6 — список заказов и дашборд: «без клиента»
Зависит от: 3 (по смыслу) и 5 (по файлу: обе правят `src/i18n/admin/orders.ts`, параллельно
нельзя — см. «Общий файл i18n» в начале §4). Файлы: новый
`src/views/admin/orders/OrderClientLabel.vue`; `src/views/admin/orders/OrdersListPage.vue`,
`src/composables/useOrders.ts`, `src/views/admin/sales-crm/SalesCrmPage.vue`,
`src/i18n/admin/orders.ts`.

- `OrderClientLabel.vue` — пропс `name: string | null`; `null` — `<span class="status-pill
  pill-warning" data-test="order-client-none">` с ключом `orders.client_none`, иначе имя. Импорт
  `@styles/admin/components/_status-pills.css` (#16). Перед созданием — греп на готовое (#61).
- Список: ячейка клиента `OrdersListPage.vue:395` и дашборд `SalesCrmPage.vue:204` — через
  компонент. Пилюля в дашборде — тот же ключ `orders.*`, компонент принадлежит домену заказов, так
  что перекрёстного пространства имён в шаблоне дашборда нет.
- Фильтр «Клиент» — `CustomSelect` в `orders-filters` рядом со статусом
  (`data-test="orders-filter-client"`), значения `''` → `clientId: null`, `'none'` → `'none'`
  (адаптер `computed` get/set, #24); `saveView`/`loadPrefs` (`OrdersListPage.vue:95-125`) сохраняют и
  читают его. Вотчер фильтров `useOrders` уже сбрасывает страницу (#57) — проверить, что новый
  ключ в `filters` его запускает.

Эталоны: если e2e списка снимает панель фильтров — эталон перезаписывается **в этой задаче** с
записью в журнал «почему» (#22) и просмотром картинки до/после; `grep -n "toHaveScreenshot"
tests/e2e/admin/orders/*.spec.ts` на 2026-12-02 пуст — тогда перезаписывать нечего.

Приёмка: `npm run verify`; e2e уровня 1 — `tests/e2e/admin/orders/orders.spec.ts` и спеки дашборда
(`grep -rln "sales-crm" tests/e2e`). Линзы Л1, Л2, Л6, Л7.

### Задача 7 — карточка заказа: назначение клиента и запреты без клиента
Зависит от: 4, 6. Файлы: `src/composables/useOrderCard.ts`, `src/views/admin/orders/OrderCardPage.vue`,
`src/i18n/admin/orders.ts`, `src/composables/useOrderCard.spec.ts`.

- `OrderFormFields` (`useOrderCard.ts:111-120`) и `SAVABLE_FIELDS` (`:122-130`) — `+ clientId:
  string | null`; `load()` (`:378`) кладёт `order.clientId`; dirty-check — тот же `useDirtyCheck`.
- `clientLocked` (computed): `status !== 'new'` или у заказа есть хотя бы одна отгрузка, счёт или
  платёж — **то же** правило, что мок (Р6-4). Чтобы не держать два, предикат
  `isClientLocked(o: { status; shipments; invoices; payments })` живёт в `src/domain/orderStatus.ts`
  (аргумент структурный — чтобы домен не импортировал `Order` из `types/order.ts`, который сам
  импортирует `orderStatus.ts`), и его зовут мок (задача 3) и карточка (Л5). Задача 3 его и
  создаёт.
- Панель `order-info-left` (`OrderCardPage.vue`, `data-test="order-info-left"`): не заблокирован — `OrderClientPicker`
  с `testPrefix="order-card-client"`; выбор кладёт `form.clientId`, `form.documentType =
  suggestedDocumentType(country)`, `form.vatMode = defaultVatModeFor(…)` (Р6-6), предпросмотр
  имени и условий оплаты — от выбранного клиента; заблокирован — как сейчас текстом, через
  `OrderClientLabel`.
- Без клиента (Р6-16): `CustomSelect` статуса `:disabled="order.clientId === null"` и подсказка
  `data-test="order-card-status-needs-client"`; кнопки `order-ship-btn`, `order-add-payment-btn`,
  `order-advance-invoice-btn`, `order-services-invoice-btn` — `:disabled` с той же причиной
  (`v-tooltip`); `order-reserve-btn` — без изменений.
- Отказы `ORDER_CLIENT_REQUIRED`, `ORDER_CLIENT_LOCKED` доходят до тоста через `lineEditErrorKey`
  (уже так для остальных кодов).

Юнит (`useOrderCard.spec.ts`): выбор клиента делает форму грязной и уходит в `patchOrder` шагом 1;
после сохранения снимок от сервера; у заказа не в `new` пикера нет. Инверсия: убрать `clientId` из
`SAVABLE_FIELDS` — краснеет.

Приёмка: `npm run verify`; `npm run test:audit` (`order-audit-fuzz-card.spec.ts` трогает карточку).
Линзы Л1, Л2, Л5, Л6, Л7, Л8.

### Задача 8 — «В заказ»: диалог и две кнопки
Зависит от: 3, гейта этапа 1 (задача 0), 6 (список черновиков рендерит `OrderClientLabel.vue`,
который создаёт задача 6 — Р6-14) и 7 (по файлу: обе правят `src/i18n/admin/orders.ts`). Идёт
последней в цепочке 5 → 6 → 7 → 8.
Файлы: новые `src/composables/useBatchToOrder.ts`, `src/views/admin/orders/AddBatchToOrderModal.vue`;
`src/services/orderLines.ts` (новая `catalogPriceOf`, Р6-9), `src/services/orderLines.spec.ts` (дописать), `src/views/admin/orders/AddOrderItemsModal.vue`
(только: `priceFor` начинает с `catalogPriceOf` — поведение модалки прежнее, Р6-9), `src/views/admin/warehouse/WarehouseBatchCard.vue`,
`src/views/admin/warehouse/WarehousePage.vue`, `src/i18n/admin/orders.ts`,
`src/i18n/admin/warehouse.ts`.

- `useBatchToOrder(batch)`: грузит товар (`getProduct`), меру (`productMeasure` этапа 1 из
  `settings.conversions`), предложение партии (`getBatchOffers(productId)` → своя партия по
  `batchId`), черновики (Р6-7); при выборе существующего черновика — сам заказ `getOrder(draftId)`
  ради `defaultMarginPercent` (Р6-9: в `OrderListItem` его нет); для нового черновика наценка
  берётся из `Order`, который вернул `createOrder`. Отдаёт `quantity`, `unit`, `target: 'existing' | 'new'`,
  `draftId`, `drafts`, `draftSearch`, `pickQuantity` (Р6-8), `fifoRest`, `canSubmit`, `reason`,
  `submit()`, `state: 'form' | 'saving' | 'done' | 'partial'`, `resultOrder`.
- `submit()` — Р6-8…Р6-11: цена по Р6-9 — каталог есть → `unitPrice`, нет → `unitPrice: 0` +
  `marginPercent` целевого заказа; `batchPicks`, единица строки — выбранная;
  новый черновик — Р6-10.
- `AddBatchToOrderModal.vue` на `AppModal` (`data-test="modal-batch-to-order"`; #23 уже решён в
  `AppModal`): `UnitAmountInput`, подпись «свободно в партии: …», радио (`_radio.css`), список
  черновиков с `OrderClientLabel`, поиск (`SearchInput`), итог «N из партии, остальное по FIFO»,
  состояния `done`/`partial` с `router-link` (#32, Р6-12). Ни одного нативного `<select>` (#14).
- Кнопки: карточка партии — `data-test="batch-card-to-order-btn"` в `batch-card-save-bar`
  (`WarehouseBatchCard.vue:376-417`), класс `btn btn-secondary`; строка партии —
  `data-test="batch-to-order-btn"` в `row-actions` (`WarehousePage.vue:2460-2479`),
  `action-icon-btn`, `@click.stop` (#31), `v-tooltip`; иконка — существующая (`grep -n "name:"`
  по реестру `SvgIcon`, #17). Видимость — Р6-13, `useFeatureFlag('orderBatchPick')`.
- i18n: ключи диалога — `orders.batch_to_order_*`; подписи кнопок склада —
  `warehouse.btn_to_order`, `warehouse.to_order_tooltip`. Три языка сразу.

Юнит `src/composables/useBatchToOrder.spec.ts` (мок как сервер): в существующий черновик —
строка с долей `pinned` на этой партии; больше свободного — доля = свободное, остальное FIFO;
свободное 0 — `canSubmit = false` и причина; новый черновик — заказ без клиента с одной строкой и
`createdBy` = я; отказ второго запроса — `state = 'partial'`, повтор не создаёт второй черновик;
товар без цены каталога в существующий черновик, у которого `defaultMarginPercent` изменён
`patchOrder` до вызова, — строка получает `marginPercent` **этого** черновика (а не умолчание
настроек) и `manualUnitPrice === null`; товар с ценой каталога — `unitPrice` строки равна цене
каталога. Юнит `catalogPriceOf` — дописать в существующий `src/services/orderLines.spec.ts`: `null`, `0`, отрицательная —
`null`; положительная — она же. Модалка: существующие юниты и e2e добавления строк зелёные без
правки ожиданий — доказательство, что её цена не сдвинулась.
Инверсии: послать `batchPicks: undefined` — краснеет «доля на этой партии»; в диалоге послать
`unitPrice` без `marginPercent` — краснеет «наценка этого черновика».

Эталоны З29 (`warehouse-row-batches.png`, `warehouse-batch-card-header.png`) меняются законно —
перезаписать в этой задаче, картинку до/после просмотреть и записать в журнал (#22, #69).

Приёмка: `npm run verify`; e2e уровня 1 — `tests/e2e/admin/warehouse/warehouse-visual.spec.ts`,
`tests/e2e/admin/warehouse/warehouse.spec.ts`. Линзы Л1, Л2, Л3, Л5, Л6, Л7.

### Задача 9 — бэкенд: дополнения к слайсам этапа 2 (условная)
Зависит от: 1. **Независима от 2–8.** Пункт (г) журнала:
признак — `find backend/app/modules/orders/features -name action.py | wc -l` (не `ls`: в каталоге
всегда лежит `__init__.py`, и по `ls` он «не пуст» при нуле слайсов — З30).
- число `0` — слайсов заказа нет: задача пишет в журнал «сервер — этап 2, задачи 4, 11, 12,
  15, 16, 18; дополнения Р6-3, Р6-4, `UNKNOWN_AUTHOR_FILTER` — в контракте задачей 1» и
  закрывается. Доказательство — вывод этой команды в журнале;
- число больше `0` — слайсы есть: по `create-api-feature.md`: в слайсах отгрузки, счёта, платежа — отказ
  `ORDER_CLIENT_REQUIRED`; в `PATCH` заказа — Р6-4; в списке — `UNKNOWN_AUTHOR_FILTER`; тест на
  каждый отказ в `backend/tests/modules/orders/`, с инверсией.

Приёмка (второй вариант): `cd backend && python3 -m pytest tests -q` зелёный; `python3 -m alembic
check` молчит; линзы Б1–Б5, Л3, Л5, Л9.

### Задача 10 — Playwright
Зависит от: 5, 7, 8. Сначала прочитать `tests/e2e/admin/orders/orders.spec.ts`,
`tests/e2e/admin/orders/order-offcuts.spec.ts`, `tests/e2e/helpers/admin.ts` (`openAdminPage`,
`openAdminCard`). Новый файл `tests/e2e/admin/orders/order-batch-to-order.spec.ts`:

- склад → вкладка партий → партия с остатком (найти по `warehouse-batch-remaining` > 0, не по
  имени, #15) → «В заказ» → новый черновик → итог со ссылкой → карточка: строка есть, у неё чип
  партии этапа 1 с номером **этой** партии, не «Авто»;
- тот же путь из карточки партии в **существующий** черновик (созданный шагом выше) — строк
  стало две;
- список заказов: черновик с пилюлей `order-client-none`; фильтр «без клиента» оставляет его;
- карточка черновика: статус заблокирован с подсказкой; «Отгрузка» заблокирована; «Зарезервировать»
  работает; назначить клиента → «Сохранить» → перечитать карточку (не верить экрану) — имя и
  условия оплаты из снимка, статус меняется на `confirmed`;
- «Новый заказ» без клиента → «Создать» → карточка с пилюлей «без клиента»;
- больше свободного в диалоге — подпись «остальное по FIFO» видна до «Добавить».

Ожидания — по пришедшим данным (#64), утверждения не устраивают бездействие (#68), бюджет
снимков — `SNAPSHOT_OPTIONS` (#74). **Инверсия на каждое утверждение** (Л9, #71): например,
отправлять `batchPicks: undefined` — краснеет «чип этой партии»; снять `disabled` со статуса и
убрать отказ мока — краснеет «статус заблокирован».

Приёмка: спека зелёная; инверсии в журнале. Линза Л9.

### Задача 11 — финальный свип
Зависит от: всё.

Цикл `verify.md` до чистого свипа (лимит 30): Л1–Л10; `npm run test:audit`;
`npm run test:unit:coverage`; `npm run deadcode` — рост экспортов против базы объяснён (`catalogPriceOf`
вызывается и модалкой, и диалогом; вынесенный пикер не должен оставить мёртвых копий); `npm run audit`. E2E **уровня 2**: правились
i18n и `src/services/mocks/index.ts` — общий пол, значит полный набор дважды подряд на одном дереве
(`npx playwright test --reporter=line > run.txt 2>&1; echo "exit=$?"`, вердикт по коду и строкам
`failed`/`flaky`). Write-back контракта: `grep -rn "error_no_client\|clientId!" frontend_vue/src
roo_code/roo-context/api` — пусто. В плане-требовании (таблица «Порядок», этап 6) — отметка
«сделано» с хэшем. Отчёт по форме `verify.md`. Мерж — человек.

---

## 5. Фазы `create-page.md` → задачи

| Фаза | Где | Примечание |
|---|---|---|
| 0 контекст и чекпоинт | §1, задача 0 | гейт этапа 1 — часть чекпоинта |
| 3a контракт | задача 1 | до типов — порядок `create-plan.md` |
| 1 типы | задача 2 | |
| 2 моки и регистрация | задачи 2, 3 | новых роутов мока нет — меняются ветки существующих (`/api/orders`, создание) |
| 3b сервис | задача 2 (`createOrder`) | `getBatchOffers`, `batchPicks` — этап 1 |
| 4 композаблы | задачи 4, 5, 7, 8 | clean-slate карточки сохраняется; диалог — quick-action (создаёт/добавляет сразу) |
| 5 i18n | в каждой UI-задаче; паритет RU = EN = LT — задача 11 (Л2) | |
| 6–7 разметка и привязки | задачи 4–8 | новых страниц нет — скелета страницы нет |
| 8 интеграция | флаг `orderBatchPick` — этап 1 | роут, сайдбар, `ScreensPage` не нужны: страниц не добавляется |
| 9 проверка | задача 11 | |
| 10 Playwright | задача 10 | |

## 6. Чего этап не делает

- Право «создавать заказы» (З21) — не заводится.
- Сервер П135 — этап 2 (Р6-20), кроме условной задачи 9.
- Выбор партии в строке, единицы, `UnitAmountInput`, предложения партий — этап 1; здесь только
  используются.
- Документы для черновика без клиента — этап 3 (с кодом `ORDER_CLIENT_REQUIRED`, Р6-3).
- Цена черновика без клиента и пересчёт при назначении клиента — этап 4 (Р4-8: множитель группы
  по умолчанию, `repriceForGroup`); здесь только вызов, если этап 4 слит (задача 3, п. 2).
- Засеянный черновик без клиента (Р6-18), канбан (З14).

## 7. Находки в коде по ходу (код не правился)

1. **`btn-ghost` не существует** (питфолл #27): `WarehouseBatchCard.vue:408` (`class="btn btn-ghost
   btn-danger"`), `grep -rn "btn-ghost" frontend_vue/src/styles` — пусто. Задача 8 трогает эту
   панель — поправить попутно нельзя без перезаписи эталона по чужой причине; записать в bugs-файл.
2. **HTML-комментарий в шаблоне** (питфолл #9): `OrderCreatePage.vue:270`. Уходит задачей 4.
3. **Правило «`documentType` → `vatMode`» в двух местах** (Л5): `useOrderCreate.ts:360`,
   `mocks/orders.ts:1706`. Сводится задачей 2.
4. **Отгрузка, счёт и платёж не проверяют статус заказа** (З8) — заказ в `new` отгружается и
   оплачивается напрямую. Для черновика без клиента закрывается Р6-3; для `new` с клиентом —
   поведение не меняется (решение не этого этапа).
5. **Код отказа «нет клиента» в документах этапа 3 — закрыто.** Прежняя редакция плана этапа 3
   вводила голый `CLIENT_REQUIRED` (подстрока `ORDER_CLIENT_REQUIRED`, сторож §6 покраснел бы);
   переписанный план этапа 3 берёт `ORDER_CLIENT_REQUIRED` (`metal-trader-stage3-documents-plan.md`, Д12 и «Коды (новые)» §3),
   что и требует Р6-3. Действий не нужно.
6. **Флаг `orderKanbanView` мёртвый** (З14) — объявлен в трёх файлах, не читается.
7. **Р2-5 этапа 2 называет образцом автора финансы**, а в моделях бэкенда поле автора-снимка
   нашлось только у заметок поставщика (З31): `grep -rn "created_by\|author" backend/app/modules/*/shared/models.py`.
8. **Перекрёстная ссылка этапа 2 на номер задачи этого плана — исправлена** (сверка планов
   2026-12-02): задача 23 этапа 2 теперь называет задачу **2** этого плана владельцем типа `clientId`
   в `createOrder`.

## 8. Вопросы владельцу

Блокирующих нет — по каждому принято решение выше, работа идёт по нему.

1. **Платёж без клиента запрещён (Р6-3).** Если бывает предоплата раньше, чем ясно, чья она, —
   сказать: тогда платёж снимается с запрета, а счёт и отгрузка остаются.
2. **Черновики в «В заказ» — только свои (К5: «моих последних»).** Если менеджеру нужно
   добавлять и в черновики коллег — фильтр `createdBy=me` в диалоге становится переключателем.
