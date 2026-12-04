# Warehouse

Склад: остатки по товарам, партии, обрезки, движения, резка, нехватки и выгрузка. **38
разделов** в пространстве `/api/warehouse`, и теперь все **38** зовёт код: этап 1 металлотрейдера
довёл `GET /api/warehouse/batches/offers` до клиента и мока, и метки `Статус: спроектировано` у
домена больше нет ни у одного раздела. Счёт машинный, а не глазами: инвентарь кода считает
[`services/contractInventory.ts`](../../../frontend_vue/src/services/contractInventory.ts), а
[`contract-conformance.spec.ts`](../../../frontend_vue/src/services/contract-conformance.spec.ts)
требует раздела на каждый вызов кода и не допускает раздела без вызова или метки, — так что число
разделов совпадает с числом эндпоинтов домена, и это сверяется прогоном:
`grep -cE '^### (GET|POST|PUT|PATCH|DELETE) /api' roo_code/roo-context/api/warehouse.md` → 38.

**Общие соглашения — [`00-conventions.md`](00-conventions.md), и здесь они не повторяются.**
Конверт ответа и разбор ошибки — §1 (там же исключение про CSV этого домена); каталог кодов ядра и
правило «отказ несёт код, а не текст» — §2; `PATCH` против `PUT` — §3; мультиарендность — §4;
заголовки и четыре реализации «где лежит токен» — §5; права и фича-флаги — §6 и §7; аудит-лог,
адресация записи по `id` — §9; уведомления как переход — §10; идемпотентность и `If-Match` — §11;
`TranslatedString` — §12; форма `PaginatedResponse`, размер страницы и правило «сортировка
принадлежит серверу» — §13; даты, деньги, единицы и «цена, которой никто не назвал, — это `null`» —
§14; clean-slate против quick-action — §15; файлы — §16; производные значения — §17; чем мок
отличается от обязанностей сервера — §18; непрозрачность `id` — §19. Ниже — только то, что живёт в
этом домене.

**Источник истины — мок и клиент, по 31 пути из 38.** Семь путей обслуживает бэкенд: список партий
`GET /api/warehouse/batches` (раздел «Партии» ниже), агрегаты
`GET /api/warehouse/batches/:batchId/aggregates`, журнал партии `GET /api/warehouse/batches/:batchId/audit`,
удаление его записи `DELETE /api/warehouse/batches/:batchId/audit/:entryId` (разделы ниже) и три раздела
движений. Модуль `backend/app/modules/warehouse` существует, и у него **семь** роутов в трёх слайсах —
`features/list_batches/`, `features/list_movements/` и `features/batch_audit/`; каждый несёт полный набор
(`schemas.py`, `repository.py`, `domain.py`, `action.py`, `__init__.py`). `app/main.py` подключает их
обходом `app/**/action.py`. Поэтому у каждого раздела ниже, кроме списка партий, агрегатов, трёх разделов
движений и двух разделов журнала партии, всё ещё стоит строка **`Бэкенд: не реализован`** — форма
«модуль есть, серверной половины почти нет».
Метки `**Статус:** спроектировано` в этом домене больше нет ни у одного раздела: у `/batches/offers`,
заведённого этапом 1 металлотрейдера, клиент и мок уже в коде — метка стояла, пока их не было, и
истекла, как только появился вызов (К5 скила `api-contract.md`). У всех 38 путей клиент и мок есть.

**Но схема хранения зафиксирована целиком, и она — ограничение, а не форма.** Шесть таблиц:
`warehouse_batches`, `warehouse_movements`, `warehouse_offcuts`, `warehouse_deficits`, `stock_items`,
`stock_audit_entries` — объявления `__tablename__` стоят на
`backend/app/modules/warehouse/shared/models.py:14`, `:94`, `:134`, `:171`, `:205`, `:232`
(классы — `:11`, `:91`, `:131`, `:168`, `:202`, `:229`; миграция
`backend/alembic/versions/fd0ecc1269df_phase_9_warehouse.py`, закупочный след добавлен
`backend/alembic/versions/a1b2c3d4e5f6_phase_15_product_uom_restructure.py`; движение-обрезок и
недостающие поля нехватки закрыты `backend/alembic/versions/b5e2f7a31c40_warehouse_deficit_and_offcut_link.py`,
поля обрезка и уникальность остатка — `backend/alembic/versions/c1a7d5e08b34_warehouse_t1_schema_gaps.py`).
Схема расходилась с формой фронта в четырёх местах; **все четыре закрыты**. Движение несёт
`offcut_id` — FK на `warehouse_offcuts.id` с `ondelete="SET NULL"` (БАГ-23). Нехватка несёт
`priority`, `suggested_order_qty`, `purchase_order_id` и `uom_id`, и её `status` рождается значением
`open`, а не значением из перечня приоритетов (БАГ-25). Обрезок несёт `length_mm`, `width_mm`,
`thickness_mm`, `weight_kg`, `category_id`, `qr_data` и `order_id` — все nullable (БАГ-17). Остаток
уникален парой `("tenant_id", "product_id")`, а не одним `product_id` (БАГ-28). Форма ниже
по-прежнему описана по коду фронта, потому что старшего источника у неё нет, — но схема хранения
эту форму теперь несёт.

**Заголовков клиент не шлёт ни на одном из 38 путей.**
`grep -c "headers\|options" frontend_vue/src/services/warehouseService.ts` → 0 на 393 строки: ни
`Authorization`, ни `X-CSRF-Token`, ни `Idempotency-Key` (`grep -c "Idempotency"` → 0), ни `If-Match`
— при том что все четыре механизма в проекте есть (§5 и §11 соглашений) и соседние домены ими
пользуются. Это БАГ-01, и он общий для всего домена; отдельной строкой в разделах он не повторяется.
Самый неприятный частный случай: удаление записи аудита из общей ленты уходит без подписи, хотя сама
лента свои чтения подписывает (`frontend_vue/src/services/auditFeedService.ts:20`, роутинг удаления
`:66-77`).

**Конверт под моками не строится.** `getMock`/`postMock` вызываются вместо `fetch`
(`frontend_vue/src/services/api.ts:149-151`, `:168-170`) и возвращают голое значение через `delay()`;
`unwrap()` пропускает его, потому что ключа `success` в нём нет (§1). Отказ мока — `ApiRequestError`:
код лежит в поле `code`, статус — по таблице §2 общих соглашений (`*_NOT_FOUND` → 404,
`BATCH_LINKED_TO_ORDER`/`OFFCUT_LINKED_TO_ORDER` → 409, остальное → 422), а `message` остаётся тем же
текстом, что раньше нёс голый `Error` (`frontend_vue/src/types/api.ts:25-48`, помощник `deny()` —
`frontend_vue/src/services/mocks/warehouse.ts:2199-2275`). До 2026-09-23 здесь стоял голый
`Error(<код>)`, державший код в `message`, а не в `ApiRequestError.code` — и против настоящего сервера
это было живым дефектом: `OFFCUT_LINKED_TO_ORDER` читался бы только из `message` (БАГ-18). Мок
переведён на `ApiRequestError`, и дефект снят: `errorCode()` находит `error.code` первым же условием
(`frontend_vue/src/services/apiErrorCode.ts:41-45`) и до отката на текст не доходит.

**Правило соседа не выводится заново.** Про то, что имя товара — ссылка, а не поле, и про регистр
форм: аудит [`products`](../../plans/api/audit/products.md). Про то, что уведомление — это переход:
аудит [`notifications`](../../plans/api/audit/notifications.md) и §10 соглашений. Про то, что базовая
валюта выражена дважды — флагом `isDefault` и константой `constants.defaultCurrency`: аудит
[`settings`](../../plans/api/audit/settings.md) и §14 соглашений.

Находки про код домена — [`contract-sync-warehouse-bugs.md`](../../plans/bugs/contract-sync-warehouse-bugs.md),
БАГ-01…БАГ-28. Код этой работой не тронут.

---

## Каталог кодов ошибок домена

**Двадцать два кода** — второе место в проекте после заказов. Семнадцать бросает мок домена
литералом (`grep -o "new Error('[A-Z_]*')" frontend_vue/src/services/mocks/warehouse.ts | sort -u | wc -l`
→ 17), пять приходят из доменного слоя резки через `MATERIAL_ERROR_CODE`
(`frontend_vue/src/domain/cutting.ts:52-58`) и бросаются двумя строками мока
(`frontend_vue/src/services/mocks/warehouse.ts:1021`, `:1643`).
Пересечения между двумя наборами нет ни одного, поэтому 17 + 5 = 22.

| код | где бросается — файл `frontend_vue/src/services/mocks/warehouse.ts`, если не сказано иное | эндпоинты |
|---|---|---|
| `BATCH_NOT_FOUND` | `frontend_vue/src/services/mocks/warehouse.ts:705`, `:900`, `:933`, `:1018`, `:1208`, `:1338`, `:1621`, `:2003` | GET/PATCH/DELETE партии, её аудит, POST движения, POST обрезка, POST резки |
| `BATCH_LINKED_TO_ORDER` | `:819` | `DELETE /api/warehouse/batches/:batchId` |
| `BATCH_CURRENCY_NOT_BASE` | `:725`, `:802` | `POST /api/warehouse/batches`, `PATCH /api/warehouse/batches/:batchId` |
| `OFFCUT_NOT_FOUND` | `:871`, `:1088`, `:1106`, `:1113`, `:1896` | GET/PATCH/DELETE обрезка, его аудит, запись строки заказа |
| `OFFCUT_LINKED_TO_ORDER` | `:1114` | `DELETE /api/warehouse/offcuts/:offcutId` |
| `OFFCUT_PRODUCT_MISMATCH` | `:1089` | запись обрезка в строку заказа |
| `OFFCUT_NOT_AVAILABLE` | `:1091` | то же |
| `OFFCUT_SIZE_NOT_EXPRESSIBLE` | `:1095` | то же |
| `MOVEMENT_NOT_FOUND` | `:1402`, `:1409` | `GET /api/warehouse/movements/:movementId` |
| `STOCK_ITEM_NOT_FOUND` | `:547`, `:558` | `GET`/`PATCH /api/warehouse/stock/:productId` |
| `STOCK_NOT_FOUND` | `:1866` | `DELETE /api/warehouse/stock/:productId/audit/:entryId` |
| `DEFICIT_NOT_FOUND` | `:1656`, `:1765`, `:1772`, `:1926` | GET/PATCH/DELETE нехватки, её аудит |
| `AUDIT_ENTRY_NOT_FOUND` | `:1868`, `:1885`, `:1898`, `:1912`, `:1928` | все пять удалений записи журнала |
| `INSUFFICIENT_QUANTITY` | `:910`, `:1529` | `POST /api/warehouse/offcuts`, `POST /api/warehouse/cutting` |
| `CUTTING_NO_OFFCUTS` | `:1508` | `POST /api/warehouse/cutting` |
| `CUTTING_KERF_NOT_APPLICABLE` | `:1519` | то же |
| `CUTTING_QUANTITY_MISMATCH` | `:1534` | то же |
| `CUTTING_NEGATIVE_AMOUNT` | `domain/cutting.ts:56` | то же |
| `CUTTING_SOURCE_PIECES_INVALID` | `domain/cutting.ts:57` | то же |
| `BATCH_UNIT_NOT_SUPPORTED` | `domain/cutting.ts:53` | `POST /api/warehouse/cutting`, `POST /api/warehouse/offcuts` |
| `OFFCUT_DIMENSION_MISSING` | `domain/cutting.ts:54` | то же |
| `OFFCUT_PIECES_NOT_INTEGER` | `domain/cutting.ts:55` | то же |

**Ни один код не является подстрокой другого** — правило §2 соглашений; проверено попарно по всем
22 (0 пар), проверка проинвертирована на подставленной паре `BATCH_NOT` ⊂ `BATCH_NOT_FOUND` и её
поймала.

**До человека отдельным сообщением доходят два кода из двадцати двух через флаг, шесть — переводом.**
`BATCH_LINKED_TO_ORDER` (`frontend_vue/src/composables/useWarehouseBatch.ts:356`) и
`OFFCUT_LINKED_TO_ORDER` (`frontend_vue/src/composables/useWarehouseOffcutCard.ts:391`) поднимают флаг
`deleteBlockedByOrder`, за которым стоит переведённый модал на всех трёх локалях
(`frontend_vue/src/i18n/admin/warehouse.ts:428-429`). Шесть композаблов, что до 2026-09-23 клали
`e.message` в видимое человеку значение сырой строкой, переведены на `errorMessageKey()` + `t()`
(`frontend_vue/src/services/apiErrorCode.ts`): партия (`useWarehouseBatch.ts:237-242`, код
`BATCH_NOT_FOUND` → ключ `warehouse.batch_card_not_found`), обрезок
(`useWarehouseOffcutCard.ts:220-225`, `OFFCUT_NOT_FOUND` → `warehouse.offcut_not_found`), движение
(`useWarehouseMovementCard.ts:40-45`, `MOVEMENT_NOT_FOUND` → `warehouse.movement_not_found`), нехватка
(`useWarehouseDeficitCard.ts:74-79`, `DEFICIT_NOT_FOUND` → `warehouse.deficit_not_found`), остаток
(`useWarehouseStockCard.ts:137-142`, `STOCK_ITEM_NOT_FOUND` → `warehouse.stock_card_not_found`) — все
пять ключей уже лежали в локали неиспользуемыми, только дождались разбора кода. Страница создания
обрезка (`useWarehouseOffcutCreate.ts:315-317`) кода не разбирает — среди её пяти кодов ни один не
назван «ровно про это событие», и держится общего `warehouse.toast_offcut_create_error`. Незнакомый
код везде откатывается на `warehouse.toast_error_load`; тест —
`frontend_vue/src/composables/warehouse-refusals-are-translated.spec.ts`.
Остальные пятнадцать схлопываются в общий тост. Крайний случай — резка: **все десять её отказов дают
один текст** (`useWarehouseCutting.ts:329-331`), это БАГ-14.

**Кодов ядра домен не наследует ни одного.** Пять кодов ядра
(`backend/app/core/exceptions.py` — `grep -c 'code="' ` → 5: `NOT_FOUND`, `VALIDATION_ERROR`,
`UNAUTHORIZED`, `FORBIDDEN`, `CONFLICT`; перечень со статусами — §2 соглашений) склад не бросает
нигде: у единственного пока роута домена, списка партий, нет ни поиска сущности по `id`, ни
проверяемого бизнес-правила — только приём страницы, так что поднимать код ядра ему не из чего.
Прежний контракт обещал два из них у этого домена — см. «Чего в домене нет».

---

## Остаток по товару (stock)

Строка остатка — **проекция партий, а не запись**: всё, на что может ответить партия, читается с
партий при каждом чтении (`projectStockRow`, `frontend_vue/src/services/mocks/warehouse.ts:508-538`,
причина расписана там же `:434-445`). Из четырнадцати полей `StockOverviewItem`
(`frontend_vue/src/types/warehouse.ts:610-637`) проекция перезаписывает **девять**: восемь считает
из партий и резервов — `totalQuantity`, `batchCount`, `avgUnitPrice`, `totalValue`, `uomId`,
`reservedQuantity`, `availableQuantity`, `isDeficit`, — а девятое, `productName`, берёт из каталога
товаров. На строке остаются **пять**: `productId`, `minStock`, `categoryId`, `categoryName` и
собственный журнал.

### GET /api/warehouse/stock

Список остатков по товарам — первая вкладка склада.
Save-режим: чтение.

Запрос — query, собирается условно: всегда `search`, `page`, `pageSize`; `categoryIds` (склейка
через запятую) только если список непуст; `uomId`, `showDeficitOnly='true'`, `showInStockOnly='true'`
только когда заданы; `sortBy` и `sortDir` — только парой
(`frontend_vue/src/services/warehouseService.ts:38-51`). Мок читает те же девять ключей
(`frontend_vue/src/services/mocks/index.ts:624-630`), дефолты страницы ставит ветка (`:619-620`),
дефолты сортировки — `productName`/`asc` — сама функция
(`frontend_vue/src/services/mocks/warehouse.ts:575-576`).

Ответ: `StockOverviewResponse` = `PaginatedResponse<StockOverviewItem>`
(`frontend_vue/src/types/warehouse.ts:767`), сбор — `paginateStock`
(`frontend_vue/src/services/mocks/warehouse.ts:591-605`).

Поиск идёт по трём локалям имени товара **и по `productId`**
(`frontend_vue/src/services/mocks/warehouse.ts:555-563`) — то есть по подстроке идентификатора тоже,
в отличие от партий и движений.

Сортировка поддержана по шести ключам: `productName`, `totalQuantity`, `availableQuantity`,
`avgUnitPrice`, `totalValue`, `minStock`
(`frontend_vue/src/services/mocks/warehouse.ts:579-584`). Страница при этом шлёт ещё `name` и
`uomId`, которых мок не знает — колонки выглядят сортируемыми и не сортируют (БАГ-03).

Ошибки: ни одной — в `mockGetStockOverview` нет ни одного `throw`
(`frontend_vue/src/services/mocks/warehouse.ts:540-589`).

Обязанности сервера: `avgUnitPrice` взвешивается **только по оценённым партиям**
(`frontend_vue/src/services/mocks/warehouse.ts:529`, отбор `:515-516`) — партия без цены не тянет
среднюю к нулю; `uomId` берётся у первой партии товара (`:469`); строка остатка существует только
для товара, у которого она засеяна — `stockStore` пополняется исключительно сидом, и создание партии
её не заводит (БАГ-02), то есть **сервер обязан завести строку сам**, иначе новый товар с партиями
не покажется на складе вовсе.

Бэкенд: не реализован — схема хранения беднее формы: `stock_items` знает четыре содержательные
колонки (`product_id`, `total_quantity`, `unit`, `updated_at` —
`backend/app/modules/warehouse/shared/models.py:256-279`), то есть ни порога, ни категории, ни
резерва, ни журнала.
Реализация: `services/warehouseService.ts:getStockOverview` · мок `mocks/index.ts:618` →
`services/mocks/warehouse.ts:mockGetStockOverview`

### GET /api/warehouse/stock/:productId

Карточка остатка. Сегмент пути — **id товара, а не id строки остатка**: `mockGetStockItem` ищет
`s.productId === productId` (`frontend_vue/src/services/mocks/warehouse.ts:608`).
Save-режим: чтение.

Запрос: только путь (`frontend_vue/src/services/warehouseService.ts:54-56`), ни query, ни заголовков.

Ответ: `StockOverviewItem` целиком — и **через ту же проекцию, что список**
(`frontend_vue/src/services/mocks/warehouse.ts:612`, причина названа в коде `:610-611`): карточка и
список не имеют права разойтись об одной полке.

Ошибки: `STOCK_ITEM_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:609`) — до 2026-09-23
доходил до человека сырой строкой кода; теперь `errorMessageKey()` переводит его в
`warehouse.stock_card_not_found` (`useWarehouseStockCard.ts:137-142`), а незнакомый код — в
`warehouse.toast_error_load`. Соседний эндпоинт того же ресурса
бросает на то же условие **другой** код, `STOCK_NOT_FOUND` (БАГ-04); серверу выбирать один.

Обязанности сервера: неизвестный товар — отказ, а не пустая строка; `NOT_FOUND` ядра тут не
подходит, потому что клиент читает именно доменный код.

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:getStockItem` · мок `mocks/index.ts:645` →
`services/mocks/warehouse.ts:mockGetStockItem`

### PATCH /api/warehouse/stock/:productId

Правка строки остатка из карточки. Тело — дельта, ответ — строка целиком.
Save-режим: clean-slate — правки живут в форме (`useWarehouseStockCard.ts:80-92`), уходят по кнопке
Save и только при непустой дельте (`:147-149`), Discard возвращает форму к последнему ответу сервера
(`:167-177`).

Запрос: `StockPatchPayload` — пять ключей, все необязательные:
`productName?`, `uomId?`, `avgUnitPrice?`, `minStock?`, `categoryName?`
(`frontend_vue/src/types/warehouse.ts:639-650`). Дельту собирает `useDirtyCheck.diff()` по верхнему
уровню (`frontend_vue/src/composables/useDirtyCheck.ts:62-77`, правило — §15 соглашений).

Ответ: `StockOverviewItem`.

Ошибки: `STOCK_ITEM_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:620`); до человека не
доходит — `catch { toast.error(...) }` без параметра (`useWarehouseStockCard.ts:165-167`).

**Четыре правимых поля из пяти принадлежат не этой строке**, и сервер обязан это знать:
`productName` и `categoryName` — каталогу товаров (`frontend_vue/src/types/product.ts:39-41`),
`uomId` — справочнику единиц настроек, `avgUnitPrice` — производное от партий
(`frontend_vue/src/services/mocks/warehouse.ts:529`). Записанное имя теряется на следующем же
чтении: проекция перекрывает его каталогом (`:461`), а записанную вручную среднюю цену —
вычисленной (`:467`). Своё у строки только `minStock`. Что здесь источник истины — **решение
владельца**; контракт его не назначает.

Отдельно про сам порог: **решено 2026-09-09 (П57)** — правка `minStock` пересчитывает нехватку
**сразу**, не дожидаясь складской операции. Сегодня признак считается на лету при чтении
(`isDeficit: row.minStock !== null && totalQuantity < row.minStock`,
`frontend_vue/src/services/mocks/warehouse.ts:536`), а записи нехватки заводят только складские
операции (`:1706`, `:1756`) — то есть поднятый порог виден на экране остатков и не рождает ни
записи, ни уведомления. См. раздел «События и уведомления» файла `products` и
[§17](00-conventions.md).

Обязанности сервера: ответ обязан проходить **ту же проекцию**, что GET. Мок отдаёт `{ ...item }`
без проекции (`frontend_vue/src/services/mocks/warehouse.ts:622`), и карточка кладёт этот ответ
прямо в состояние (`useWarehouseStockCard.ts:155`) — сразу после Save на экране висят засеянные
числа вместо посчитанных (БАГ-05).

Бэкенд: не реализован — под четыре из пяти полей колонок в `stock_items` нет
(`backend/app/modules/warehouse/shared/models.py:273-276`).
Реализация: `services/warehouseService.ts:patchStockItem` · мок `mocks/index.ts:1336` →
`services/mocks/warehouse.ts:mockPatchStockItem`

### GET /api/warehouse/stock/:productId/cost

Оценка строки заказа по FIFO: сколько будет стоить взять со склада `quantity` этого товара.
Экранов склада среди вызывающих нет — оба в домене заказов: предпросмотр строки в диалоге
добавления позиций (`frontend_vue/src/views/admin/orders/AddOrderItemsModal.vue:467`) и пересчёт
строк карточки заказа (`frontend_vue/src/composables/useOrderCard.ts:1186`).
Save-режим: чтение, вспомогательное.

Запрос: путь плюс один обязательный query — `quantity`, сериализованный `String()`
(`frontend_vue/src/services/warehouseService.ts:72-79`). Мок читает его с дефолтом 1 при отсутствии
(`frontend_vue/src/services/mocks/index.ts:641`).

**`quantity` — в единице СКЛАДА, а не строки, и с этапа 1 металлотрейдера это правило контракта, а не
следствие того, что у 113 товаров из 114 единицы совпадают (форма спроектирована, в коде ещё не
реализована).** Склад — владелец партий, и его величины живут в его единицах: удержания, движения,
восстановление и дефицит тоже. Переход строки в склад и обратно идёт **одной парой функций**
(`toWarehouseQuantity` / `fromWarehouseQuantity` из домена `domain/measure.ts`), а не делением в
каждом вызывающем: у товара с продажей в килограммах и хранением в тоннах заказ на 100 кг обязан
снять с полки 0,1 т, и пока единицы совпадают, эта ошибка невидима.

Ответ — объект из трёх чисел, не сущность и не конверт:

```ts
{ unitPrice: number; totalCost: number; shortageQuantity: number }
```

(`frontend_vue/src/services/warehouseService.ts:75`, сборка
`frontend_vue/src/services/mocks/warehouse.ts:1962-1968`). Третье поле объявлено частью ответа
намеренно: цена, снятая с партий, покрывающих половину строки, — оценка, и вызывающий обязан
отличать её от полной (`frontend_vue/src/services/warehouseService.ts:65-71`).

Ошибки: ни одной. Неизвестный товар отвечает нулями, а не отказом: `batchesForProduct` вернёт пустой
список (`frontend_vue/src/services/mocks/warehouse.ts:1475-1479`), и подбор отдаст всю величину
недостачей.

Обязанности сервера, четыре, и первая — главная:

1. **FIFO считает по доступному, а не по остатку.** Из количества партии вычитается и чужой резерв,
   и чужой хват разбивки строки (`frontend_vue/src/services/mocks/warehouse.ts:1934-1939`, причина
   с числами — `:1788-1795`). Правило подбора живёт в домене (`allocateFifo`,
   `frontend_vue/src/domain/orderPricing.ts`, импорт `services/mocks/warehouse.ts:50-56`), склад лишь
   подставляет партии.
2. **Параметров `exceptLine` и `claimed` на проводе нет.** Домен заказов передаёт их
   внутрипроцессно (`frontend_vue/src/services/mocks/warehouse.ts:1924-1928`), а HTTP-вызывающий не
   может: значит оценка через этот эндпоинт всегда считается «как для чужого», и своя же строка
   заказа выглядит занявшей металл. Как это выразить на проводе — **решение владельца**.
3. **Партия без цены участвует в подборе с `unitCost: 0`**
   (`frontend_vue/src/services/mocks/warehouse.ts:1945`, причина `:1940-1944`) и занижает
   средневзвешенную. Это единственное место домена, где неизвестная цена превращается в ноль, и
   причина названа: домен заказов не умеет носить «неизвестно».
4. **Недостача сообщается, а не усредняется молча** — цена ставится по покрытой части
   (`:1843-1846`).

Бэкенд: не реализован — колонок под этот ответ на схеме нет и быть не должно, он производный
целиком.
Реализация: `services/warehouseService.ts:getBatchCostBreakdown` · мок `mocks/index.ts:638` →
`services/mocks/warehouse.ts:mockCalculateFifoCost`

### GET /api/warehouse/stock/:productId/audit

Журнал изменений строки остатка. **Вызывающего у этого пути нет** — см. «Клиент написан, UI нет».
Save-режим: чтение.

Запрос: только путь (`frontend_vue/src/services/warehouseService.ts:347-349`).

Ответ: `StockAuditEntry[]` — голый массив, не `PaginatedResponse`
(`frontend_vue/src/services/warehouseService.ts:347`); мок отдаёт `structuredClone` журнала строки
(`frontend_vue/src/services/mocks/warehouse.ts:1979-1982`). Запись — семь полей:

```ts
{ id: string; timestamp: string; user: TranslatedString; userInitials: string;
  property: TranslatedString; oldValue: string; newValue: string }
```

(`frontend_vue/src/types/warehouse.ts:565-573`). `id` проставляется при сборке хранилища
(`sealAuditIds`, `frontend_vue/src/types/warehouse.ts:575-583`), в сидах его нет — и именно на нём
держится адресация записи (§9 соглашений).

Ошибки: ни одной — для неизвестного товара мок отдаёт **пустой массив**
(`frontend_vue/src/services/mocks/warehouse.ts:1981`), тогда как парный DELETE на том же условии
бросает `STOCK_NOT_FOUND` (`:1866`). Чтение и удаление отвечают на несуществующую сущность
по-разному — БАГ-06, и это класс на весь домен: так ведут себя пять чтений журналов и чтение
активных продаж. Чтение агрегатов партии раньше тоже сюда относилось — см. раздел
`GET /api/warehouse/batches/:batchId/aggregates`, где это исправлено.

Обязанности сервера: журнал приходит **двумя путями** — полем сущности в ответе
`GET /api/warehouse/stock/:productId` и этим эндпоинтом; карточка пользуется первым
(`useWarehouseStockCard.ts:132`). Сервер обязан отдавать одно и то же по обоим.

Бэкенд: не реализован — таблица журнала на схеме одна, `stock_audit_entries`, и она привязана к
партии: `batch_id` объявлен `nullable=False` FK на `warehouse_batches.id`
(`backend/app/modules/warehouse/shared/models.py:297-302`). Журналу строки остатка на схеме места
нет.
Реализация: `services/warehouseService.ts:getStockAudit` · мок `mocks/index.ts:654` →
`services/mocks/warehouse.ts:mockGetStockAudit`

### DELETE /api/warehouse/stock/:productId/audit/:entryId

Удаление одной записи журнала строки остатка. Два вызывающих, и второй — чужого домена: карточка
остатка по подтверждению модала (`useWarehouseStockCard.ts:184-192`) и общая лента аудита, которая
роутит сюда по `entityType` (`frontend_vue/src/services/auditFeedService.ts:67-68`). Второго пути к
записи нет — своего `DELETE` у ленты нет намеренно (§9 соглашений).
Save-режим: quick-action.

Запрос: тела нет, два сегмента пути (`frontend_vue/src/services/warehouseService.ts:351-353`).

Ответ: `Promise<void>`; на проводе — `ApiResponse<null>`. Тела не читает ни один вызывающий:
карточка правит список у себя (`useWarehouseStockCard.ts:187`), лента — своей функцией.

Ошибки: `STOCK_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:1986`) и
`AUDIT_ENTRY_NOT_FOUND` (`:1868`). До человека не доходит ни один — карточка показывает общий тост
(`useWarehouseStockCard.ts:190`).

Обязанности сервера: **неизвестный `entryId` — отказ, а не тихий no-op** (§9 соглашений): молчание
неотличимо от успеха, и клиент сотрёт у себя строку, которая на сервере осталась. Адресация — по
`id` записи, никогда по позиции. Кому это разрешено — **решение владельца**: удаление следа
изменения не гейтится сегодня ни правом, ни фича-флагом.

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:deleteStockAuditEntry` · мок `mocks/index.ts:1450` →
`services/mocks/warehouse.ts:mockDeleteStockAuditEntry`

---

## Партии (batches)

### GET /api/warehouse/batches

Список партий — вкладка «Партии» и справочник партий для четырёх других экранов.
Save-режим: чтение. Вызывающих четверо: вкладка партий (`useWarehouse.ts:203-229`) — обязательно
внутри `Promise.all` вместе со справочником имён товаров, чтобы строка не обогнала подпись (причина
— `:212-213`), карточка остатка (`useWarehouseStockCard.ts:46-49`, `pageSize: 100`), страница
создания обрезка (`useWarehouseOffcutCreate.ts`) и страница резки (`useWarehouseCutting.ts`).

Запрос — query: всегда `search`, `page`, `pageSize`; условно `productId`, `supplierId`, `status`,
`uomId`, `dateFrom`, `dateTo`, `sortBy`, `sortDir`
(`frontend_vue/src/services/warehouseService.ts:87-100`). Мок читает те же одиннадцать
(`frontend_vue/src/services/mocks/index.ts:665-673`); дефолты сортировки — `receivedAt`/`desc`
(`frontend_vue/src/services/mocks/warehouse.ts:655-656`).

Ответ: `BatchListResponse` = `PaginatedResponse<BatchListItem>`
(`frontend_vue/src/types/warehouse.ts:763`), проекция — `toBatchListItem`, применяется до пагинации
(`frontend_vue/src/services/mocks/warehouse.ts:674`). Списочная запись — **12 полей**
(`frontend_vue/src/types/warehouse.ts:159-175`), и `unitPrice` в ней `number | null`: партия,
которую никто не оценил, не стоит нуля (причина — `frontend_vue/src/types/warehouse.ts:168`).
**Имени товара и имени поставщика в списочной записи нет** — подпись собирается на месте показа из
справочника (правило — `frontend_vue/src/types/warehouse.ts:73-77`).

Поиск идёт по имени товара **через join** и по номеру партии
(`frontend_vue/src/services/mocks/warehouse.ts:642-647`, `_matchesProductName` — `:137-145`).
Сортировка по номеру партии — не строковая, а по правилу документных номеров (`:599`, причина
`:597-598`). Колонка «Лот» сортировку не поддерживает: страница шлёт `sortBy='lotCode'`, ветки в
моке нет (БАГ-03).

Ошибки: ни одной (`frontend_vue/src/services/mocks/warehouse.ts:627-675` — ни одного `throw`).

Обязанности сервера: поиск и сортировка по имени товара — серверный join по `productId`, а не поле
записи; умолчание сортировки обязано быть названо (§13 соглашений) и здесь это `receivedAt DESC`.

Бэкенд: реализован — первый роут домена, слайс
`backend/app/modules/warehouse/features/list_batches/` (`schemas.py`, `repository.py`,
`domain.py`, `action.py`), зарегистрирован в `app/main.py`. Арендатор берётся из токена той же
зависимостью `get_current_user`, что и у остальных роутов приложения (`auth.internal_api.interface`),
и фильтрует каждый запрос — прямой, без арендатора, роут не существует.

**Расхождение схемы с формой, названное здесь раньше, закрыто наполовину.** У `WarehouseBatch`
появилась ссылочная колонка `uom_id` — внешний ключ на `uoms`, nullable, `ondelete="SET NULL"`,
тем же приёмом, каким уже заведена закупочная единица `received_uom_id`
(миграция `b4e7c02a91d3_warehouse_batch_uom_link.py`, `down_revision` — `b5e2f7a31c40`). Старая
строковая колонка `unit` осталась нетронутой: её судьбу (заменить, оставить рядом, вывести из
`uom_id`) эта задача не решает, и это стоит комментарием прямо у колонки в `shared/models.py`.
Колонки `margin_percent` по-прежнему нет — контракт держит её отдельным решением (см. «POST
/api/warehouse/batches» выше), и эта задача его не трогала.

**Что ещё осталось расхождением после этой задачи:** сортировка по `sortBy` за пределами умолчания
не воспроизводит мокову «документную» нумерацию для `batchNumber` (мок зовёт `compareDocumentNumbers`
выше в этом же разделе) — бэкенд принимает `batchNumber` как обычную строковую колонку; колонка «Лот» (`sortBy='lotCode'`)
по-прежнему не сортируется нигде (БАГ-03 остаётся). Гарантированно верно только умолчание —
`receivedAt DESC` без параметра сортировки, закреплено тестом.

`unitPrice` партии, которую никто не оценил, остаётся `null`, а не нулём — сервер не подставляет
значение по умолчанию.
Реализация: `services/warehouseService.ts:getBatches` · мок `mocks/index.ts:659` →
`services/mocks/warehouse.ts:mockGetBatches` · бэкенд —
`backend/app/modules/warehouse/features/list_batches/action.py`.

### GET /api/warehouse/batches/offers

Партии, из которых строка заказа может выбрать себе доли. Появляется **этапом 1 металлотрейдера**
(решения П138–П149, план `metal-trader-stage1-plan.md` §3): клиент и мок уже в коде, экрана
по-прежнему нет — см. «Клиент написан, UI нет».

Save-режим: чтение. Вызывающим станет модал выбора партии в строке заказа (задача 9 плана) —
после того как человек нажал «выбрать партию»; до этого строка живёт на FIFO, и модала нет.

Но читает этот список уже не только будущий модал: **его же спрашивает сервер**, когда разбирает
`batchPicks` при добавлении строки и при её правке (`resolveBatchPicks` в
`services/mocks/orders.ts`). Это не дубль чтения, а причина, по которой у выбора один ответ на
вопрос «что свободно»: показанное человеку и проверенное на записи — одно и то же число, из одной
функции. У правки существующей строки сервер спрашивает его **с парой `orderId`/`lineId`** этой
строки — иначе её собственное удержание вычлось бы из её же свободного.

Запрос — query: `productId` всегда; `orderId` и `lineId` — парой, только у уже сохранённой строки.
У ещё не сохранённой строки их нет и это законно: без них `exceptLine` не собирается, `heldByLine`
остаётся 0, а `free` не исключает ничьего резерва. С парой — свою долю строки «свободно» не считает
чужой, иначе строка конкурировала бы сама с собой.

Ответ — `ApiResponse<BatchOffer[]>`, массив в `data`, без пагинации: партий у одного товара
конечное число, и человеку нужно видеть их все разом. Поля предложения:

```ts
{
  batchId: string
  batchNumber: string
  lotCode: string
  productId: string              // товар партии — тип несёт поле, этот раздел раньше нет
  receivedAt: string            // дата прихода, ISO-8601
  supplierName: TranslatedString | null
  location: string | null
  certificateRef: string | null
  uomId: string                 // единица ПАРТИИ, не строки
  /** Свободно за вычетом резервов ДРУГИХ строк и материала обрезков, в единице партии. */
  free: number
  /** Сколько из партии уже держит эта строка (0 для несохранённой). */
  heldByLine: number
  unitCost: number | null       // цена, которой никто не назвал, — null, а не ноль
  currency: string              // всегда базовая валюта склада
  /** Факты партии для меры строки (Р3): вес одной складской единицы… */
  actualWeightPerUnitKg: number | null
  /** …и длина одного хлыста или листа. Оба — `null`, если при приёмке не замерили. */
  pieceLengthM: number | null
}
```

Последние два поля — не украшение ответа: по ним карточка заказа снимает меру строки, когда выбор
партий меняется (Р3). Одна выбранная партия — её `pieceLengthM` становится длиной хлыста строки, а
её `actualWeightPerUnitKg` — весом единицы, если `constants.weightBasis = 'actual'`; две партии,
пустой выбор и `null` оставляют меру товарной. Сервер читает те же два числа у складской записи
партии, и обе стороны проводят их через одну функцию — `measureForLine` в `services/orderLines.ts`.

Свободное считается **тем же `computeAvailable`, каким пользуется FIFO**, а не своей формулой:
второй расчёт одного и того же числа расходится с первым молча, и расхождение обнаруживается
только на списании. Партия без цены участвует в выборе с `unitCost: null` — в отличие от FIFO,
где неизвестная цена подставляется нулём (там это названо причиной), здесь человек выбирает
глазами и цену видит.

Ошибки: один код — `CATALOG_PRODUCT_NOT_FOUND` для неизвестного `productId`
(`services/mocks/warehouse.ts:mockGetBatchOffers`). Проверки «чужой `orderId`» на этом эндпоинте
нет: функция не спрашивает, принадлежит ли заказ вызывающему, — склад не хранит заказы и не вправе
их спрашивать (доменная граница названа в коде самой функции), и эта обязанность контракта
остаётся на вызывающем. Отказ самого выбора приходит на записи и называется поимённо в
`orders.md` — в разделах `POST /api/orders/:id/items` (выбор при добавлении строки) и
`PATCH /api/orders/:id/items/:id` (он же при правке, плюс `batchPicks: null` — назад к FIFO).
Коды там одни и те же, потому что разбор один и тот же.

Обязанности сервера, три:

1. **Порядок разбора важен.** `/batches/offers` обязан быть объявлен **раньше** `/batches/{batch_id}`,
   иначе `offers` разберётся как идентификатор партии и вернёт 422 о UUID — та же ловушка, что у
   `/offcuts/offers` и `/products/list` (§18 соглашений). На клиенте под моками это уже так:
   диспетчер проверяет точный путь `/batches/offers` раньше шаблона `/batches/:id`.
2. **Фактический вес и длина хлыста — реквизиты партии, а не товара.** Они приходят здесь потому,
   что продать хлыст 12 м, когда номинал товара 6 м, можно только зная, что на полке; решение
   берётся от партии при `weightBasis = 'actual'` (настройки, см. `settings.md`) и никогда —
   для уже выписанного документа.
3. **Предложение не отменяет проверку записи.** Этот раздел — чтение, и между показом списка и
   сохранением партия может уйти; `batchPicks` при записи проверяется заново по тем же правилам,
   и отказ называет причину (`BATCH_PICK_EXCEEDS_FREE`), а не «не удалось сохранить». Это верно и
   для правки строки: `PATCH .../items/:id` с `batchPicks` перепрашивает список здесь же и
   пересобирает раскладку по свежему ответу, а не по тому, что видел клиент.

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:getBatchOffers` · мок `services/mocks/index.ts`, ветка
`path === '/api/warehouse/batches/offers'` → `services/mocks/warehouse.ts:mockGetBatchOffers`

### POST /api/warehouse/batches

Приёмка партии. Save-режим: quick-action — один вызывающий, `submit()` страницы создания партии
(`useWarehouseBatchCreate.ts:401`), после успеха переход в карточку созданной партии.

Запрос: `BatchCreatePayload` — **18 объявленных ключей**
(`frontend_vue/src/types/warehouse.ts:177-223`): `productId`, `supplierId?`, `batchNumber`,
`lotCode`, `quantity`, `uomId`, `unitPrice?`, `currency?`, `receivedAt`, `expiresAt?`, `location?`,
`certificateRef?`, `notes?` плюс пять полей закупочного следа — `receivedQuantity?`,
`receivedUnitId?`, `receivedUnitPrice?`, `receivedCurrencyId?`, `purchaseToWarehouseRate?`. Плюс
**девятнадцатый, необъявленный**: `fileIds`, добавленный пересечением типа прямо в месте вызова
(`useWarehouseBatchCreate.ts:364`, отправка `:399-401`).

`unitPrice` необязателен намеренно: пустое остаётся пустым, а не нулём
(`frontend_vue/src/types/warehouse.ts:185-191`, комментарий вызывающего
`useWarehouseBatchCreate.ts:373-375`). `currency` обязан быть базовой валютой, если прислан вообще
(`frontend_vue/src/types/warehouse.ts:193-194`).

Ответ: `WarehouseBatch` целиком — **29 полей**
(`frontend_vue/src/types/warehouse.ts:63-157`).

Ошибки: `BATCH_CURRENCY_NOT_BASE` (`frontend_vue/src/services/mocks/warehouse.ts:818`) — и он ставит
границу домена: складской слой говорит на одной валюте (`:721-723`, вывод базовой — `:65-76`). До
человека не доходит: страница ловит `catch` без разбора (`useWarehouseBatchCreate.ts:404-406`).
**Проверок существования товара, поставщика и единицы здесь нет вовсе** — `mockCreateBatch` не
заглядывает ни в один справочник (`frontend_vue/src/services/mocks/warehouse.ts:773-893`); серверу
их придётся ввести, и это новые коды, которых сегодня нет ни у кого.

Обязанности сервера, шесть, и все шесть мок уже реализует, а прежний контракт не описывал:

1. **Закупочный след автозаполняется из основных полей, но цена — никогда**: стрелка указывает в
   одну сторону, пустая закупочная цена остаётся пустой
   (`frontend_vue/src/services/mocks/warehouse.ts:790-800`).
2. **Валюта закупки подставляется базовой только когда цена пришла без валюты** (`:708-712`).
3. **Коэффициент `purchaseToWarehouseRate` выводится из отношения количеств и только при разных
   единицах** (`:713-719`). Это не курс валюты, и справочник `settings.conversions` здесь не
   участвует — см. графу «Настройки, которых мок не отслеживает».
4. **Складская цена выводится из закупочной, если та в базовой валюте**, тремя разными путями
   (`:737-753`).
5. **`marginPercent` берётся из настроек арендатора** (`:779`, значение —
   `constants.defaultMargin`).
6. **Строку остатка создание партии не заводит** (БАГ-02) — а сервер обязан, иначе товар с партиями
   не появится на первой вкладке.

`fileIds` мок принимает подписью и **никуда не записывает**: `files: []` (`:776`) — БАГ-09. Сервер
обязан превратить массив идентификаторов в список файлов (§16 соглашений).

Бэкенд: не реализован — схема покрывает все объявленные поля, кроме `margin_percent`
(`backend/app/modules/warehouse/shared/models.py:11-88`); `file_ids` там `JSON` (`:62`), то есть
массив идентификаторов, а не материализованный список.
Реализация: `services/warehouseService.ts:createBatch` · мок `mocks/index.ts:1116` →
`services/mocks/warehouse.ts:mockCreateBatch`

### GET /api/warehouse/batches/:batchId

Карточка партии. Save-режим: чтение. Вызывающих четверо: карточка партии
(`useWarehouseBatch.ts:202`, вместе со справочником имён), карточка обрезка — ради товара **партии**,
а не обрезка (`useWarehouseOffcutCard.ts:238-246`, причина `:230-235`), страница резки
(`useWarehouseCutting.ts`) и сама вьюха карточки (`views/admin/warehouse/WarehouseBatchCard.vue`).

Запрос: только путь (`frontend_vue/src/services/warehouseService.ts:103-105`).

Ответ: `WarehouseBatch` целиком, копией записи
(`frontend_vue/src/services/mocks/warehouse.ts:703-707`) — **29 полей**
(`frontend_vue/src/types/warehouse.ts:63-157`). Три из них требуют оговорки:

- `files?` объявлено необязательным **сознательно**: контракт складских сущностей его не описывает,
  значит гарантии сервера нет (`frontend_vue/src/types/warehouse.ts:65-70`);
- `unitPrice` и `totalCost` — `number | null` (`:99`, `:101`), и `null` здесь значит «никто не
  назвал цену», а не «бесплатно»;
- `currency` — всегда базовая валюта и ничто иное (`:102-103`).

`BatchStatus` — **11 значений** (`frontend_vue/src/types/warehouse.ts:21-32`), и статус **не
хранится, а выводится** из журнала движений (см. графу «Производные значения»).

**Этап 1 металлотрейдера добавил партии два поля, и они в коде:** `actualWeightPerUnitKg` —
фактический вес единицы партии, и `pieceLengthM` — длина одного хлыста или листа в этой партии
(`WarehouseBatch` в `frontend_vue/src/types/warehouse.ts`, нормализация ввода —
`normalizeMeasureNumber` в `services/mocks/warehouse.ts`, форма приёмки —
`WarehouseBatchCreatePage.vue`). Оба nullable и заполняются руками при приёмке. Зачем они здесь,
а не на товаре: товар знает номинал, а партия — то, что физически лежит на полке, и продажа
метража считается от неё.

**Кто их читает.** Их читает мера строки заказа (решение Р3): когда строка закреплена за ОДНОЙ
партией, длина хлыста этой партии заменяет номинальную длину товара всегда, а фактический вес —
только при настройке арендатора `constants.weightBasis = 'actual'`. Подмену делает `withBatchActuals`
домена `domain/measure.ts`, а снимок меры собирает одна функция на обе стороны — `measureForLine`
в `frontend_vue/src/services/orderLines.ts`. Поэтому те же два поля отдаются и в предложении
партии (`BatchOffer`): карточке заказа взять их больше неоткуда, а считать меру она обязана так же,
как сервер. Заморозка действует и тут: мера снята в строку, и правка партии уже выписанный
документ не трогает.

Ошибки: `BATCH_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:705`) — до 2026-09-23 доходил
до человека сырой строкой; теперь `errorMessageKey()` переводит его в `warehouse.batch_card_not_found`
(`useWarehouseBatch.ts:237-242`), а незнакомый код — в `warehouse.toast_error_load`.

Ветка мока ловит путь регуляркой `([^/]+)$`, и внутри неё стоит **недостижимая** проверка
`path.endsWith('/audit')` (`frontend_vue/src/services/mocks/index.ts:683-685`): класс `[^/]` слэша
не содержит, значит условие не выполнится никогда. То же в трёх соседних ветках — остатка, обрезка
и нехватки (`:647-649`, `:733-735`, `:801-803`), БАГ-07. Серверу это ничего не предписывает:
вложенный `/audit` у него отдельный роут (§18 соглашений).

Обязанности сервера: `supplierName` на партии — **снимок**, разошедшийся со справочником: ни один
из 15 различных `supplierId` в сидах партий не существует в каталоге поставщиков (БАГ-08), то есть
проверить имя нечем. Сервер обязан решить, снимок это или join; сегодня это единственный источник
имени.

Бэкенд: не реализован — на схеме нет колонок под `margin_percent` и `supplier_name`, зато есть
`exchange_rate` (`backend/app/modules/warehouse/shared/models.py:98-100`), которого нет во фронте:
конверсии валют в проекте нет нигде (§14 соглашений). Зачем колонка — **решение владельца**.
Реализация: `services/warehouseService.ts:getBatch` · мок `mocks/index.ts:680` →
`services/mocks/warehouse.ts:mockGetBatch`

### PATCH /api/warehouse/batches/:batchId

Правка партии из карточки. Тело — дельта, ответ — партия целиком.
Save-режим: clean-slate. Признак грязи собран из трёх: `dirty.isDirty`, непустой список ожидающих
файлов и удаление ранее приложенного файла (`useWarehouseBatch.ts:139-156`). Discard возвращает
форму и восстанавливает удалённые файлы из снимка (`:311-334`).

Запрос: объявлено **10 ключей** `BatchPatchPayload` — `batchNumber?`, `lotCode?`, `quantity?`,
`unitPrice?`, `currency?`, `location?`, `certificateRef?`, `status?`, `notes?`, `fileIds?`
(`frontend_vue/src/types/warehouse.ts:225-243`). **Уезжает больше.** Дельту собирает
`useDirtyCheck.diff()` по форме карточки (`useWarehouseBatch.ts:252`), а в форме живут `uomId`,
`marginPercent` и четыре части адреса — `locationRack`, `locationRow`, `locationCell`,
`locationNotes` (`:92-128`); `diff()` возвращает любой изменившийся ключ верхнего уровня
(`frontend_vue/src/composables/useDirtyCheck.ts:62-77`), после чего к дельте добавляется склеенный
`location` (`useWarehouseBatch.ts:253-259`) и, если есть, `fileIds` (`:263-265`). Итого шесть
необъявленных ключей на проводе, и мок кладёт их в запись через `Object.assign`
(`frontend_vue/src/services/mocks/warehouse.ts:871`) — БАГ-10. **Серверу принимать их нельзя**:
контракт тела — те десять ключей, а `marginPercent` и `uomId` требуют отдельного решения.

Ответ: `WarehouseBatch` целиком.

Ошибки: `BATCH_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:900`) и
`BATCH_CURRENCY_NOT_BASE` (`:802`) — граница валюты та же, что при создании, и держится «и на
входе, и потом» (`:799-800`). До человека не доходит ни один
(`useWarehouseBatch.ts:312-314`).

Обязанности сервера:

1. **`totalCost` пересчитывается, если пришли `unitPrice` или `quantity`**
   (`frontend_vue/src/services/mocks/warehouse.ts:920-923`), и остаётся `null`, пока цены нет.
2. **`status` в дельте — ложное поле.** Мок принимает любое значение и не сверяет его с агрегатами,
   а следующий же записанный `writeMovement` пересчитает статус заново (`:1347`). Сервер обязан
   либо отвергать `status` в дельте, либо признать его подсказкой, которую пересчёт перекроет.
3. **Смена адреса — это второй HTTP-запрос без общей транзакции.** Save шлёт один PATCH и следом,
   если `location` изменился, `POST /api/warehouse/movements` с `type: 'transfer'`
   (`useWarehouseBatch.ts:271-287`); неудача второго только показывает info-тост (`:283-285`), то
   есть партия остаётся с новым адресом и без записи о переносе. **Решено 2026-09-09 (П43):**
   склад назван атомарным поимённо — PATCH и движение обязаны применяться одной транзакцией,
   целиком либо никак ([§15](00-conventions.md)).
4. «Last-write-wins» прежнего контракта кодом не выражено ничем: ни `If-Match`, ни версии в
   `WarehouseBatch` нет (§11 соглашений).

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:patchBatch` · мок `mocks/index.ts:1316` →
`services/mocks/warehouse.ts:mockPatchBatch`

### DELETE /api/warehouse/batches/:batchId

Удаление партии. Save-режим: quick-action по подтверждению модала. Трое вызывающих: карточка партии
с переходом на вкладку партий (`useWarehouseBatch.ts:346-364`), список с перезагрузкой
(`useWarehouse.ts:320`) и вьюха списка (`views/admin/warehouse/WarehousePage.vue`).

Запрос: тела нет (`frontend_vue/src/services/warehouseService.ts:115-117`); `If-Match` не шлётся,
хотя ветка удаления мока читать его умеет (`frontend_vue/src/services/mocks/index.ts:1443`).

Ответ: `Promise<void>`; на проводе `ApiResponse<null>`.

Ошибки: `BATCH_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:933`) и
`BATCH_LINKED_TO_ORDER` (`:819`). Второй — **единственный код домена, который читается правильно с
обеих сторон**: `err?.code === 'BATCH_LINKED_TO_ORDER' || err?.message === …`
(`useWarehouseBatch.ts:356`). Тот же вызов со списка кода не читает вовсе
(`useWarehouse.ts:318-326`).

Обязанности сервера — **каскад, и он не описан ни одним источником одинаково.** Мок вырезает одну
запись и не трогает ни `movementStore`, ни `offcutStore`
(`frontend_vue/src/services/mocks/warehouse.ts:935`), оставляя их висеть на несуществующей партии
(БАГ-11). Схема требует другого, и требует обязательно: `warehouse_movements.batch_id` и
`warehouse_offcuts.batch_id` — `ondelete="CASCADE"`
(`backend/app/modules/warehouse/shared/models.py:114-119`, `:142-147`),
`warehouse_offcuts.parent_batch_id` — `SET NULL` (`:153-157`), `warehouse_deficits.batch_id` —
`SET NULL` (`:185-189`), `stock_audit_entries.batch_id` — `CASCADE` (`:240-245`). **Старший источник
здесь схема**: у мока политики нет, а у схемы она выражена четырьмя разными FK, и сервер обязан её
исполнять. Предупреждение о числе связанных записей до подтверждения — часть прежнего описания,
которой в коде нет; см. «Чего в домене нет».

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:deleteBatch` · мок `mocks/index.ts:1622` →
`services/mocks/warehouse.ts:mockDeleteBatch`

### GET /api/warehouse/batches/:batchId/aggregates

Распределение металла партии по статусам: сколько лежит, сколько продано, сколько списано.
Save-режим: чтение. Двое вызывающих: карточка партии (`useWarehouseBatch.ts:382-392`) и карточка
остатка, которая зовёт его **в цикле по всем партиям товара** и складывает результаты сама
(`useWarehouseStockCard.ts:42-74`, вызов `:55`) — N+1 запрос на открытие экрана (БАГ-12).

Запрос: только путь (`frontend_vue/src/services/warehouseService.ts:223-225`).

Ответ: `BatchStatusAggregate[]` — голый массив из трёх полей `{type, quantity, uomId}`
(`frontend_vue/src/types/warehouse.ts:587-592`), собирается заново при каждом чтении
(`frontend_vue/src/services/mocks/warehouse.ts:1530-1566`). **Порядок значащий**: сперва `receipt`
(остаток партии), затем прочие по убыванию количества, и только с `quantity > 0` (`:1440-1449`).

Ошибки: `BATCH_NOT_FOUND` — неизвестная или чужая партия отвечает отказом, не пустым массивом. Это
исправление прежней строки: раньше здесь стояло «неизвестная партия отвечает пустым массивом,
БАГ-06» — но `mockGetBatchAggregates` (`frontend_vue/src/services/mocks/warehouse.ts`) уже сегодня
бросает `BATCH_NOT_FOUND` для отсутствующего `batch`, и комментарий рядом с этой строкой объясняет
почему: пустой ответ смешивал «партии нет» и «партия есть, но пуста». Этого пути БАГ-06 (класс
«чтение отвечает пустым массивом там, где удаление бросает») больше не касается. Бэкенд повторяет
то же правило доменным исключением `BatchNotFoundError`
(`backend/app/modules/warehouse/features/list_batches/domain.py`).

Обязанности сервера, три:

1. **Движение с заполненным `offcutId` в агрегаты партии не попадает** — кроме самой резки:
   `movesOffcut` отсекает его (`frontend_vue/src/services/mocks/warehouse.ts:1540`, определение
   `:380-382`, причина `:365-379`). Иначе тот же металл был бы посчитан дважды.
2. **`receipt` берётся из `quantityRemaining`, а не из журнала** (`:1440`).
3. **Возврат уменьшает агрегат только если его `referenceType` принадлежит списку уносящих типов**
   (`:1426-1431`, список `:355-363`). Домен заказов пишет туда `order-shipment`,
   `order-shipment-cancelled`, `order-return` — ни одного из них в списке нет, то есть возврат
   отгрузки агрегат продажи не уменьшает (БАГ-13). Согласовать два словаря — работа сервера, и
   какой из них главный, **решает владелец**.

Бэкенд: реализован — дописан в уже существующий слайс `warehouse.features.list_batches`
(`backend/app/modules/warehouse/features/list_batches/{schemas,repository,domain,action}.py`), тот
же роутер и тот же префикс `/api/warehouse/batches`, что у списка партий; `app/main.py` не трогался.
Колонок под агрегаты на схеме нет и быть не должно: они производные целиком, считаются из
`warehouse_batches` и `warehouse_movements`
(`backend/app/modules/warehouse/shared/models.py:11-88`) двумя проходами журнала — так же, как
`mockGetBatchAggregates`. Тенант берётся зависимостью `get_current_user`, как у соседнего списка, и
фильтрует и партию, и её движения.
Реализация: `services/warehouseService.ts:getBatchAggregates` · мок `mocks/index.ts:694` →
`services/mocks/warehouse.ts:mockGetBatchAggregates`

### GET /api/warehouse/batches/:batchId/active-sales

Продажи партии, которые ещё можно вернуть: результат передаётся в модал создания движения, где
выбирается продажа для возврата (`views/admin/warehouse/CreateMovementModal.vue:511-514`).
Save-режим: чтение. Один вызывающий — карточка партии (`useWarehouseBatch.ts:394-404`).

Запрос: только путь (`frontend_vue/src/services/warehouseService.ts:227-229`).

Ответ: `BatchActiveSale[]` — шесть полей `{id, movementId, quantity, uomId, referenceId, soldAt}`
(`frontend_vue/src/types/warehouse.ts:596-606`). **`id` синтетический и позиционный**:
`sale-${batchId}-${idx}` (`frontend_vue/src/services/mocks/warehouse.ts:1588`), то есть меняется при
появлении новой продажи — в отличие от всего остального в домене, что адресуется собственным id
(§19 соглашений). Сервер обязан выдать устойчивый идентификатор либо не выдавать его вовсе.

Ошибки: ни одной — неизвестная партия отвечает пустым массивом
(`frontend_vue/src/services/mocks/warehouse.ts:1570`). БАГ-06.

Обязанности сервера, три:

1. **Возвраты сопоставляются продажам по `referenceId`, а не по движению** (`:1457-1462`, `:1468`).
2. Следствие: **возврат клиента, записанный доменом заказов с `referenceId = orderReturn.id`, ни
   одной продаже не сопоставится**; сопоставится только отмена отгрузки, у которой `referenceId`
   совпадает с продажей (БАГ-13).
3. **Продажа с `referenceId: null` не сопоставляется ничему и остаётся активной навсегда**
   (`:1468`).

Бэкенд: не реализован — производное целиком, колонок под это на схеме нет.
Реализация: `services/warehouseService.ts:getBatchActiveSales` · мок `mocks/index.ts:699` →
`services/mocks/warehouse.ts:mockGetBatchActiveSales`

### GET /api/warehouse/batches/:batchId/audit

Журнал изменений партии. **Единственный из пяти складских журналов, у которого есть свой
вызывающий**: `loadAudit()` карточки партии (`useWarehouseBatch.ts:454-465`), внутри `Promise.all`
при загрузке (`:222-228`); ошибку глотает, оставляя пустой лог (`:450-453`).
Save-режим: чтение.

Запрос: только путь (`frontend_vue/src/services/warehouseService.ts:357-359`).

Ответ: `StockAuditEntry[]` — голый массив; мок отдаёт `structuredClone` журнала партии, и причина
копии названа прямо: живой массив позволял вызывающему править стор чтением
(`frontend_vue/src/services/mocks/warehouse.ts:1992-1999`).

Ошибки: ни одной — неизвестная партия отвечает пустым массивом (`:1878`), парный DELETE на том же
условии бросает `BATCH_NOT_FOUND` (`:1883`). БАГ-06.

Обязанности сервера: запись обязана несть `id` — прежнее описание его в примере ответа не имело, а
без него парный DELETE не работает (см. «Чего в домене нет»). Журнал приходит **и полем сущности
тоже** (`WarehouseBatch.auditLog?`, `frontend_vue/src/types/warehouse.ts:142`), и оба пути обязаны
отдавать одно и то же.

Бэкенд: реализован — слайс `backend/app/modules/warehouse/features/batch_audit/`, функция `get_batch_audit`; хранение на схеме есть:
`stock_audit_entries` привязана к партии (`backend/app/modules/warehouse/shared/models.py:286-315`),
автор — `user_id` с `ondelete="SET NULL"` (`:246-250`), тексты — `JSONB` (`:251`, `:253`). У
остальных четырёх журналов домена таблицы нет.
Реализация: `services/warehouseService.ts:getBatchAudit` · мок `mocks/index.ts:689` →
`services/mocks/warehouse.ts:mockGetBatchAudit`

### DELETE /api/warehouse/batches/:batchId/audit/:entryId

Удаление записи журнала партии. Два вызывающих: карточка партии с локальной правкой списка
(`useWarehouseBatch.ts:467-476`) и общая лента аудита
(`frontend_vue/src/services/auditFeedService.ts:70`).
Save-режим: quick-action по подтверждению модала.

Запрос: тела нет, два сегмента пути (`frontend_vue/src/services/warehouseService.ts:361-363`).

Ответ: `Promise<void>`.

Ошибки: `BATCH_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:2003`) и
`AUDIT_ENTRY_NOT_FOUND` (`:1885`). До человека не доходит ни один — карточка показывает общий тост
(`useWarehouseBatch.ts:468`).

Обязанности сервера: те же, что у удаления записи журнала остатка — отказ вместо no-op, адресация по
`id`, и решение владельца о праве. Из всех шести таких эндпоинтов домена прежний контракт описывал
**только этот**, и описывал верно.

Бэкенд: реализован — слайс `backend/app/modules/warehouse/features/batch_audit/`, функция `delete_batch_audit_entry`.
Реализация: `services/warehouseService.ts:deleteBatchAuditEntry` · мок `mocks/index.ts:1456` →
`services/mocks/warehouse.ts:mockDeleteBatchAuditEntry`

---

## Обрезки (offcuts)

Обрезок — **один физический кусок**, и делится он только резкой: «остатка», из которого вычитают
чужой хват, у него нет. Отсюда два правила, которых нет больше нигде в проекте: занят кусок целиком,
и занятость **выводится**, а не хранится (`takenOffcuts`,
`frontend_vue/src/services/mocks/warehouse.ts:1113-1115`, причина расписана `:1076-1086` и `:1093-1112`).

### GET /api/warehouse/offcuts

Список обрезков — вкладка «Обрезки», а также свои обрезки на карточке партии.
Save-режим: чтение. Двое вызывающих: вкладка вместе со справочником имён
(`useWarehouse.ts:231-255`) и карточка партии, которая просит свои обрезки **по номеру партии**
(`useWarehouseBatch.ts:438-452`) — БАГ-21, см. `GET /api/warehouse/movements`.

Запрос — query: всегда `search`, `page`, `pageSize`; условно `productId`, `status`, `uomId`,
`offcutType`, `categoryIds` (склейка через запятую), `batchNumber`, `sortBy`, `sortDir`
(`frontend_vue/src/services/warehouseService.ts:125-139`). Мок читает те же одиннадцать
(`frontend_vue/src/services/mocks/index.ts:710-718`); дефолты сортировки —
`createdAt`/`desc` (`frontend_vue/src/services/mocks/warehouse.ts:972-973`).

Ответ обязан быть `OffcutListResponse` = `PaginatedResponse<OffcutListItem>`
(`frontend_vue/src/types/warehouse.ts:764`), где `OffcutListItem` — **14 полей** (`:291-308`). Мок при
этом отдаёт **не списочную запись, а сам обрезок**: `paginate(filtered, …)` над хранилищем без
проекции (`frontend_vue/src/services/mocks/warehouse.ts:981`), тогда как у партий и движений
проекция есть (`:612`, `:1192`). То есть на проводе едут `thicknessMm`, `notes`, `qrData`, `files`,
`auditLog` и оба таймстампа, которых тип не объявляет — БАГ-16. **Контракт задаёт тип, а не
поведение мока**: сервер отдаёт 14 полей.

Поиск идёт **только по имени товара**, номер обрезка в него не входит
(`frontend_vue/src/services/mocks/warehouse.ts:955-958`) — в отличие от партий и движений, где ищут
ещё и по `batchNumber` (`:583`, `:1160`). Сортировка поддержана по трём ключам: `createdAt`,
`productName`, `quantity` (`:861-863`); ещё семь колонок вкладки сортировку не делают (БАГ-03).

Ошибки: ни одной (`frontend_vue/src/services/mocks/warehouse.ts:940-982`).

Бэкенд: не реализован — роутов у домена ноль, но схема куска форму уже несёт (БАГ-17 закрыт):
к шести содержательным колонкам (`offcut_type`, `quantity`, `unit`, `status`, `location`, `notes`)
и ссылкам на партию и товар ревизия `c1a7d5e08b34_warehouse_t1_schema_gaps.py` добавила
`length_mm`, `width_mm`, `thickness_mm`, `weight_kg`, `category_id` (FK на `categories.id`,
`ondelete="SET NULL"`), `qr_data` и `order_id`. Все nullable: писать в них сегодня некому.
Реализация: `services/warehouseService.ts:getOffcuts` · мок `mocks/index.ts:704` →
`services/mocks/warehouse.ts:mockGetOffcuts`

### POST /api/warehouse/offcuts

Ручное создание обрезка — тот же резолвер размера и тот же владелец количества, что у резки.
Save-режим: quick-action. Один вызывающий — `submit()` страницы создания обрезка
(`useWarehouseOffcutCreate.ts:298-320`), после успеха переход в карточку.

Запрос: `OffcutCreatePayload` — **12 ключей**: `batchId`, `categoryId?`, `offcutType?`, `lengthMm?`,
`widthMm?`, `thicknessMm?`, `weightKg?`, `quantity`, `uomId`, `location?`, `notes?`, `fileIds?`
(`frontend_vue/src/types/warehouse.ts:346-361`). Вызывающий шлёт **реактивную форму целиком**, а в
ней ещё четыре части адреса: `form: OffcutCreatePayload & { locationRack; locationRow; locationCell;
locationNotes }` (`useWarehouseOffcutCreate.ts:32-54`), то есть на проводе 16 ключей вместо 12 —
БАГ-10. Сервер принимает 12.

Ответ: `WarehouseOffcut` целиком — 21 поле (`frontend_vue/src/types/warehouse.ts:247-289`).

Ошибки: `BATCH_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:1018`),
`INSUFFICIENT_QUANTITY` (`:910`) и три кода `MATERIAL_ERROR_CODE` из `resolveOffcutMaterial` —
`BATCH_UNIT_NOT_SUPPORTED`, `OFFCUT_DIMENSION_MISSING`, `OFFCUT_PIECES_NOT_INTEGER` (бросок `:906`).
Прежний контракт называл четыре из пяти, без `BATCH_UNIT_NOT_SUPPORTED` — см. «Чего в домене нет».

Обязанности сервера, пять:

1. **Партия обязательна**, и причина названа в коде: без неё у куска нет ни единицы, ни номера, ни
   цены (`frontend_vue/src/services/mocks/warehouse.ts:993-997`).
2. **С партии списывается материал куска, а не его `quantity`**: счётчик кусков и количество
   материала — разные величины (`:883-885`). Размер считает `resolveOffcutMaterial` — одна функция
   на ручной путь и на резку.
3. **Количество партии уменьшает только движение**, второго вычитания нет нигде (`:886-887`, запись
   `:947-956`); нулевой расход движения не пишет (`:944-946`).
4. **`productId` в теле не принимается** — товар берётся у партии (`:954-957`); в сидах эти два поля
   успели разойтись у десяти записей из тринадцати, и поле убрали.
5. **`fileIds` объявлен в payload и никуда не пишется**: `files: []` (`:937`) — БАГ-09.

Созданный кусок получает `status: 'available'` (`:933`) и id вида `offcut-NNN` (`:912`) — против
`who-NNN` в сидах: два пространства id в одном домене (§19 соглашений).

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:createOffcut` · мок `mocks/index.ts:1120` →
`services/mocks/warehouse.ts:mockCreateOffcut`

### GET /api/warehouse/offcuts/offers

Обрезки, которые строка заказа может взять по этому товару. **Единственная дорога куска в заказ** —
в автоматический FIFO обрезки не попадают и не будут
(`frontend_vue/src/types/warehouse.ts:319-321`,
`frontend_vue/src/services/mocks/warehouse.ts:1136-1150`).
Save-режим: чтение. Один вызывающий — диалог добавления позиций заказа, после выбора товара
(`views/admin/orders/AddOrderItemsModal.vue:281`).

Запрос: один query — `productId` (`frontend_vue/src/services/warehouseService.ts:149-151`).

Ответ: `OffcutOffer[]` — голый массив из **15 полей**
(`frontend_vue/src/types/warehouse.ts:323-344`). Отдельный тип, а не `OffcutListItem`, и это
решение: три поля — `material`, `batchUomId`, `unitCost` — не выводятся из списочной записи и
приходят от родительской партии через `offcutAllocation`
(`frontend_vue/src/services/mocks/warehouse.ts:1159`, `:1173-1176`; причина —
`frontend_vue/src/types/warehouse.ts:310-322`).

Ошибки: ни одной — `mockGetOffcutOffers` не бросает, а молча пропускает кусок, который нельзя
предложить (`frontend_vue/src/services/mocks/warehouse.ts:1151-1180`). Парная запись выбранных
кусков в строку заказа на те же случаи бросает четыре кода — `OFFCUT_NOT_FOUND`,
`OFFCUT_PRODUCT_MISMATCH`, `OFFCUT_NOT_AVAILABLE`, `OFFCUT_SIZE_NOT_EXPRESSIBLE` (`:1088-1095`), и
это правило, названное в коде: **список — вежливость, отказ — правило** (`:1074-1078`).

Обязанности сервера, три:

1. **Предлагается только свободный кусок**: `status === 'available'` и никем не занятый
   (`:1040-1042`).
2. **Занятость склад спрашивает у заказов регистрацией, а не считает сам**
   (`registerOffcutClaimLookup`, `:972-976`); пока никто не зарегистрировался, занятых кусков нет, и
   это правда, а не заглушка (`:998-1000`). Спрашивается разбивка строки, а не резерв, потому что
   разбивка шире и старше (`:978-997`). Следствие названо прямо: удалённая строка отпускает кусок
   сама, а аннулированный заказ не отпускает, пока его строки живы (`:992-996`).
3. **Кусок, чей размер невыразим в единице партии, из списка исчезает молча** (`:1044-1045`) —
   показать его значило бы пообещать выбор, который откажут на сохранении.

Форма и правила отбора покрыты спекой
[`mocks/offcut-offers-route.spec.ts`](../../../frontend_vue/src/services/mocks/offcut-offers-route.spec.ts).

Бэкенд: не реализован. Правило оценки куска живёт в домене заказов — `offcutAllocation`
(`frontend_vue/src/services/orderLines.ts`, импорт `services/mocks/warehouse.ts:58`).
Реализация: `services/warehouseService.ts:getOffcutOffers` · мок `mocks/index.ts:727` →
`services/mocks/warehouse.ts:mockGetOffcutOffers`

**Порядок разбора важен**: сравнение пути строкой стоит **до** регулярки карточки обрезка
(`frontend_vue/src/services/mocks/index.ts:727` против `:731`, порядок закреплён комментарием
`:724-725`). У сервера с одним маршрутом `/{id}` порядок обратный по построению — §18 соглашений; то
есть **сервер обязан объявить `/offers` отдельным роутом раньше `/{offcut_id}`**, иначе `offers`
будет разобран как идентификатор.

### GET /api/warehouse/offcuts/:offcutId

Карточка обрезка. Save-режим: чтение. Один вызывающий — `load()`
(`useWarehouseOffcutCard.ts:195-228`), который следом тянет движения куска (`:216`) и товар
**партии** ради плотности материала (`:217`, причина `:230-235`).

Запрос: только путь (`frontend_vue/src/services/warehouseService.ts:171-173`).

Ответ: `WarehouseOffcut` целиком, копией — **21 поле**
(`frontend_vue/src/types/warehouse.ts:247-289`).

Ошибки: `OFFCUT_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:986`) — до 2026-09-23
доходил до человека сырой строкой; теперь `errorMessageKey()` переводит его в
`warehouse.offcut_not_found` (`useWarehouseOffcutCard.ts:220-225`), а незнакомый код — в
`warehouse.toast_error_load`.

Обязанности сервера, три:

1. **`productId` куска обязан совпадать с товаром партии**, и это правило домена, а не совпадение
   (`frontend_vue/src/types/warehouse.ts:252-258`).
2. **`weightKg` — ручной ввод, а не вывод**: `null` означает «пусть отвечает расчёт», и хранить
   выведенное значение запрещено (`frontend_vue/src/types/warehouse.ts:367-376`, потребитель
   `useWarehouseOffcutCard.ts:248-274`).
3. **`files?` необязательно сознательно** (`frontend_vue/src/types/warehouse.ts:281`), как у партии.

Отдельно: `WarehouseOffcut.auditLog` объявлен **обязательным** (`:249`), в отличие от
`WarehouseBatch.auditLog?` (`:123`) — две формы одного поля у соседних сущностей одного домена;
серверу выбирать одну.

Бэкенд: не реализован — БАГ-17 закрыт (см. вступление домена).
Реализация: `services/warehouseService.ts:getOffcut` · мок `mocks/index.ts:731` →
`services/mocks/warehouse.ts:mockGetOffcut`

### PATCH /api/warehouse/offcuts/:offcutId

Правка обрезка. Save-режим: clean-slate в карточке и quick-action в списке — инлайновая смена
статуса.

Запрос: объявлено **пять ключей** `OffcutPatchPayload` — `status?`, `notes?`, `location?`,
`weightKg?`, `fileIds?` (`frontend_vue/src/types/warehouse.ts:363-380`). Фактически из карточки
уезжает больше: дельту собирает `useDirtyCheck.diff()` по форме, где живут четыре части адреса
(`useWarehouseOffcutCard.ts:280`, форма `:99-117`), после чего добавляется склеенный `location`
(`:281-287`) — БАГ-10. Второй вызывающий, вкладка обрезков, шлёт только `{ status }`
(`useWarehouse.ts:364`).

Ответ: `WarehouseOffcut` целиком, копией (`frontend_vue/src/services/mocks/warehouse.ts:1223`);
`updatedAt` ставит сервер (`:1107`).

Ошибки: `OFFCUT_NOT_FOUND` (`:1106`). **Проверок содержимого нет ни одной**: `Object.assign` примет
любой `status` и любой вес (`:1107`) — сервер обязан проверять `status` по перечню `OffcutStatus`
(восемь значений, `frontend_vue/src/types/warehouse.ts:35-43`).

Обязанности сервера, три:

1. **Смена статуса из интерфейса — это два независимых запроса.** Карточка шлёт PATCH и следом
   **до двух** `POST /api/warehouse/movements` — `transfer` при смене адреса и движение по типу
   нового статуса (`useWarehouseOffcutCard.ts:299-338`), оба с `.catch(() => {})`, то есть их провал
   не виден нигде. Список делает то же одним движением, чей провал заглушен комментарием «Movement
   creation is secondary» (`useWarehouse.ts:362-383`). Кусок остаётся в статусе без движения.
2. **При записи движения сервер ставит статус куска сам, по типу движения**
   (`frontend_vue/src/services/mocks/warehouse.ts:1452-1459`, таблица `:356-364`) — то есть
   клиентский PATCH и серверное правило пишут одно и то же поле с двух сторон. Какое из двух
   старше — **решение владельца**.
3. **`weightKg: null` — это не «нет веса», а «считай сам»**
   (`frontend_vue/src/types/warehouse.ts:367-376`).

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:patchOffcut` · мок `mocks/index.ts:1343` →
`services/mocks/warehouse.ts:mockPatchOffcut`

### DELETE /api/warehouse/offcuts/:offcutId

Удаление обрезка. Save-режим: quick-action по подтверждению модала. Трое вызывающих: карточка
(`useWarehouseOffcutCard.ts:391`), список (`useWarehouse.ts:328-336`) и вьюха списка
(`views/admin/warehouse/WarehousePage.vue`).

Запрос: тела нет (`frontend_vue/src/services/warehouseService.ts:183-185`).

Ответ: `Promise<void>`.

Ошибки: `OFFCUT_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:1228`, статус 404) и
`OFFCUT_LINKED_TO_ORDER` (`:1114`, статус 409). БАГ-18 — карточка сравнивала текст ошибки с кодом вместо чтения `ApiRequestError.code` — закрыт 2026-09-13 переводом карточки на `errorCode(e)` (`useWarehouseOffcutCard.ts:391`), тем же путём, что уже читает партия (`useWarehouseBatch.ts:356`).
До 2026-09-23 это было верно только против настоящего API: в мок-режиме мок бросал голый `Error`,
поле `code` оставалось пустым, и `errorCode()` откатывалась на текст — здесь текст исключения
совпадал с кодом дословно, так что откат срабатывал по совпадению символов, а не по контракту.
Мок теперь кладёт код в `code`, и обе проверки читают одно и то же поле не по случайности.

Обязанности сервера, три, и все три сегодня не исполнены:

1. **Удаление куска не возвращает материал партии**: движение `offcut`, списавшее его, остаётся в
   журнале, а пересчёт остатка идёт по этому же журналу
   (`frontend_vue/src/services/mocks/warehouse.ts:459-475`) — металл исчезает из обоих мест
   (БАГ-19). Что обязано происходить с партией, **решает владелец**.
2. **`orderId` куска — единственный сторож удаления** (`:1111-1116`), а хват строки заказа, по
   которому кусок и считается занятым, здесь не спрашивается вовсе (`takenOffcuts` `:998-1000`).
3. **Движения куска остаются висеть на удалённом `offcutId`** — и теперь это не пробел, а введённая
   политика: `WarehouseMovement.offcut_id` — FK на `warehouse_offcuts.id` с `ondelete="SET NULL"`,
   так что запись движения переживает удаление куска, как и требует поведение мока (БАГ-23, закрыт).

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:deleteOffcut` · мок `mocks/index.ts:1628` →
`services/mocks/warehouse.ts:mockDeleteOffcut`

### GET /api/warehouse/offcuts/:offcutId/audit

Журнал изменений обрезка. **Вызывающего у этого пути нет** — карточка берёт журнал полем ответа
карточки (`useWarehouseOffcutCard.ts:215`); см. «Клиент написан, UI нет».
Save-режим: чтение.

Запрос: только путь (`frontend_vue/src/services/warehouseService.ts:367-369`).

Ответ: `StockAuditEntry[]`, `structuredClone` журнала куска
(`frontend_vue/src/services/mocks/warehouse.ts:2009-2012`).

Ошибки: ни одной — неизвестный кусок отвечает пустым массивом (`:1891`), парный DELETE бросает
`OFFCUT_NOT_FOUND` (`:1896`). БАГ-06.

Обязанности сервера: журнал приходит и полем сущности, и этим эндпоинтом; сервер обязан отдавать по
обоим одно и то же.

Бэкенд: не реализован — таблицы под журнал куска на схеме нет: единственная —
`stock_audit_entries` с обязательным `batch_id`
(`backend/app/modules/warehouse/shared/models.py:297-302`).
Реализация: `services/warehouseService.ts:getOffcutAudit` · мок `mocks/index.ts:740` →
`services/mocks/warehouse.ts:mockGetOffcutAudit`

### DELETE /api/warehouse/offcuts/:offcutId/audit/:entryId

Удаление записи журнала обрезка. Два вызывающих: карточка (`useWarehouseOffcutCard.ts:190-198`) и
общая лента (`frontend_vue/src/services/auditFeedService.ts:72`).
Save-режим: quick-action.

Запрос: тела нет, два сегмента пути (`frontend_vue/src/services/warehouseService.ts:371-373`).

Ответ: `Promise<void>`.

Ошибки: `OFFCUT_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:2016`) и
`AUDIT_ENTRY_NOT_FOUND` (`:1898`); до человека не доходит ни один
(`useWarehouseOffcutCard.ts:196`).

Обязанности сервера: те же, что у четырёх остальных удалений записи журнала. **Правила у всех пяти
складских журналов одинаковы, и сказать это стоит один раз**, а не разойтись пятью формулировками:
отказ вместо no-op, адресация по `id` записи, единственный путь к записи (§9 соглашений).

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:deleteOffcutAuditEntry` · мок `mocks/index.ts:1462` →
`services/mocks/warehouse.ts:mockDeleteOffcutAuditEntry`

---

## Движения (movements)

Движение — **единственный владелец количества партии**: второго вычитания нет нигде
(`writeMovement`, `frontend_vue/src/services/mocks/warehouse.ts:1379-1388`). Из журнала движений
выводятся и остаток, и статус партии — `syncBatchQuantities` объявлен инвариантом, а не
инициализацией, с прямым указанием, что «бэкенд сделает ровно этот пересчёт при старте с
сохранённого журнала» (`:389-416`).

### GET /api/warehouse/movements

Список движений — вкладка «Движения», журнал карточки партии и журнал карточки обрезка.
Save-режим: чтение. Трое вызывающих: вкладка (`useWarehouse.ts:257-281`), карточка партии по
`batchNumber` (`useWarehouseBatch.ts:366-380`) и карточка обрезка по `offcutId`
(`useWarehouseOffcutCard.ts:170-184`).

Запрос — query: всегда `search`, `page`, `pageSize`; условно `type`, `productId`, `uomId`,
`categoryIds`, `batchNumber`, `referenceId`, `offcutId`, `dateFrom`, `dateTo`, `sortBy`, `sortDir`
(`frontend_vue/src/services/warehouseService.ts:193-210`). Мок читает те же четырнадцать
(`frontend_vue/src/services/mocks/index.ts:762-773`).

Ответ: `MovementListResponse` = `PaginatedResponse<MovementListItem>`
(`frontend_vue/src/types/warehouse.ts:765`), проекция — `toMovementListItem`
(`frontend_vue/src/services/mocks/warehouse.ts:1235-1252`): **14 полей из 20**, без `totalCost`,
`fromLocation`, `toLocation`, `performedBy`, `createdAt` и `auditLog`.

Правила сопоставления фильтров: `productId`, `referenceId` и `offcutId` — точное совпадение, а
`batchNumber` — подстрока (`frontend_vue/src/services/mocks/warehouse.ts:1279-1286`). `categoryIds`
**принимается и не применяется** — фильтра по нему в теле функции нет (`:1156-1174`), БАГ-20.

Ошибки: ни одной (`:1139-1193`).

Обязанности сервера: `unitPrice` в списочной записи объявлен `number`, а не `number | null`
(`frontend_vue/src/types/warehouse.ts:431`), хотя партия без цены существует и движение получает от
неё ноль (`frontend_vue/src/services/mocks/warehouse.ts:1353`) — то есть в этом одном месте домена
неизвестная цена уже превращена в нуль, и сервер обязан либо это узаконить, либо расширить тип.

**Карточка партии фильтрует свои движения по номеру партии, а не по её id**
(`useWarehouseBatch.ts:371`), то есть две партии с одинаковым номером покажут друг другу чужой
журнал: уникальности `batch_number` нет ни в моке, ни на схеме
(`backend/app/modules/warehouse/shared/models.py:33` — просто `String(100)`). БАГ-21. Серверу нужен
либо фильтр по `batchId`, либо уникальность номера.

Бэкенд: реализован — слайс `backend/app/modules/warehouse/features/list_movements/` (`schemas.py`, `repository.py`, `domain.py`, `action.py`), зарегистрирован в `app/main.py`, арендатор — из токена (`get_current_user`).
Реализация: `services/warehouseService.ts:getMovements` · мок `mocks/index.ts:756` →
`services/mocks/warehouse.ts:mockGetMovements`

### POST /api/warehouse/movements

Проводка движения — приход, продажа, списание, перенос, возврат, коррекция, резка.
Save-режим: quick-action, пятеро вызывающих: модал создания движения на карточке партии
(`views/admin/warehouse/CreateMovementModal.vue:532`), автосоздание `transfer` при смене адреса
партии (`useWarehouseBatch.ts:273`), кнопки движений карточки партии (`:421`), два автосоздания при
сохранении карточки обрезка (`useWarehouseOffcutCard.ts:304`, `:321`) и смена статуса обрезка из
списка (`useWarehouse.ts:367`). Ответа не читает ни один из пяти.

Запрос: `MovementCreatePayload` — **13 ключей**: `type`, `batchId`, `offcutId?`, `quantity`,
`unitPrice?`, `referenceId?`, `referenceType?`, `fromLocation?`, `toLocation?`, `performedBy?`,
`notes?`, `movedAt?`, `currency?` (`frontend_vue/src/types/warehouse.ts:439-454`). Два ключа не шлёт
никто — `unitPrice` и `currency`, — и `currency` мок **игнорирует по построению**: движение всегда
получает валюту партии (`frontend_vue/src/services/mocks/warehouse.ts:1364`). БАГ-22.

`type` — `MovementType`, **11 значений** (`frontend_vue/src/types/warehouse.ts:7-18`). Проверки типа
в моке нет: `data.type` приводится приведением
(`frontend_vue/src/services/mocks/warehouse.ts:1344`), то есть любая строка станет движением —
сервер обязан проверять по перечню.

`batchId` обязателен **и у движения куска тоже**: движение всегда пишется против партии, потому что
номер, товар, единицу, цену и валюту запись копирует оттуда (`:1216-1221`).

Ответ: `WarehouseMovement` целиком — **20 полей** (`frontend_vue/src/types/warehouse.ts:384-419`).

Ошибки: `BATCH_NOT_FOUND`, и он бросается **до любой записи**, в том числе до переноса адреса
(`frontend_vue/src/services/mocks/warehouse.ts:1337-1338`, причина `:1331-1336`).

Обязанности сервера, шесть:

1. **Запись и списание — одна операция.** `writeMovement` синхронна намеренно: отгрузка обязана
   записаться и списать в один заход, `await` посередине оставил бы товар проданным и лежащим на
   полке (`:1195-1201`).
2. **Что уносит металл с партии — один список на два правила.** `OUTGOING_MOVEMENT_TYPES` — семь
   типов (`:355-363`): по нему списывает запись и по нему же остаток пересчитывается из журнала.
   Разойдись они — пересчёт «вернул» бы партии то, что при записи с неё ушло, молча и только после
   пересборки хранилища (`:347-354`).
3. **Движение с заполненным `offcutId` двигает кусок, а не партию** — исключение только сам тип
   `offcut`, то есть резка (`movesOffcut` `:380-382`, причина `:365-379`). Такое движение не меняет
   количества партии, не попадает в её агрегаты и не влияет на её статус.
4. **Статус куска сервер ставит сам, по типу движения** — `OFFCUT_STATUS_BY_MOVEMENT`, семь типов
   (`:294-302`), применение в той же функции, где партия теряет количество (`:1337-1344`), и причина
   названа: отдельный вызов рядом когда-нибудь забудут позвать (`:1325-1336`).
5. **Перенос меняет место, а не количество**, и место пишется по-разному для куска и для партии:
   кусок переезжает целиком при любом количестве, партия — только когда уходит весь остаток;
   неизвестный адрес назначения известный **не стирает**, потому что устаревшая строка хуже пустой
   (`:1293-1323`, причина `:1294-1300`).
6. **Цена движения — цена партии** (`:1237-1238`), валюта — валюта партии (`:1249`).

**Повторный `POST` с тем же телом создаёт второе движение**: `Idempotency-Key` домен не шлёт
(§11 соглашений), уникальности номера партии нет. Что здесь обязано быть идемпотентным — **решение
владельца**.

Отдельно про `referenceType`: прежний контракт перечисляет пять значений
(`roo_code/roo-context/03-api-contract.md:1531`), а домен заказов пишет туда четыре других —
`order-shipment`, `order-shipment-cancelled`, `order-return`, `order-return-writeoff`
(`frontend_vue/src/services/mocks/orders.ts:3848`, `:3961`, `:4352`, `:4369`), и ни одно из четырёх
не уменьшает агрегат продажи (БАГ-13). Перечень **открыт** и на схеме (`reference_type` —
`String(50)` без ограничения, `backend/app/modules/warehouse/shared/models.py:130`); кто им владеет
— **решение владельца**.

Бэкенд: не реализован — расхождение схемы здесь закрыто: `warehouse_movements` несёт `offcut_id` —
FK на `warehouse_offcuts.id`, `nullable`, `ondelete="SET NULL"` (`WarehouseMovement.offcut_id`,
`backend/app/modules/warehouse/shared/models.py`), а на этом поле держится вся модель обрезка — и
списание, и статус, и журнал куска (БАГ-23, закрыт).
Реализация: `services/warehouseService.ts:createMovement` · мок `mocks/index.ts:1124` →
`services/mocks/warehouse.ts:mockCreateMovement` → `writeMovement`

### GET /api/warehouse/movements/:movementId

Карточка движения — **read-only**: `useWarehouseMovementCard` не имеет ни формы, ни `save`, ни
`discard`, только `load` и удаление записи журнала
(`frontend_vue/src/composables/useWarehouseMovementCard.ts:9-61`).
Save-режим: чтение. Загрузка идёт вместе со справочником имён товаров (`:36`).

Запрос: только путь (`frontend_vue/src/services/warehouseService.ts:217-219`).

Ответ: `WarehouseMovement` целиком, копией, но с журналом из отдельного хранилища:
`{ ...movement, auditLog: audit }` (`frontend_vue/src/services/mocks/warehouse.ts:1515-1520`).

Ошибки: `MOVEMENT_NOT_FOUND` (`:1402`) — до 2026-09-23 доходил до человека сырой строкой; теперь
`errorMessageKey()` переводит его в `warehouse.movement_not_found`
(`useWarehouseMovementCard.ts:40-45`), а незнакомый код — в `warehouse.toast_error_load`.

Обязанности сервера: журнал движения обязан приходить **и полем записи, и своим эндпоинтом** — и это
единственное место домена, где мок держит журнал не в записи, а в отдельном хранилище, куда копирует
сид при первом чтении (`frontend_vue/src/services/mocks/warehouse.ts:1698-1706`); причина названа:
иначе лента и карточка показали бы два разных журнала (`:1934-1941`). Свойство мока, не сервера:
движению, созданному после старта, журнала не достаётся никогда (`:1403`).

Бэкенд: реализован — дописан в уже существующий слайс `warehouse.features.list_movements`
(`backend/app/modules/warehouse/features/list_movements/{schemas,repository,domain,action}.py`), тот
же роутер, что и у списка. Карточка не заводит вторую проекцию движения: `get_movement_card`
(`domain.py`) берёт ту же строку и ту же `_to_list_item`, что список, и добавляет только
`auditLog` — **решение владельца** сузило «целиком» до проекции списка, а не всех двадцати полей
`WarehouseMovement`. Журнал читается через `audit.internal_api.interface.read_audit_entries_for_entity`
по виду сущности `movement` из закрытого перечня модуля аудита (`AUDIT_ENTITY_TYPES`), а не отдельной
таблицей на схеме склада — прямого импорта моделей `audit` в `warehouse` нет. Неизвестный или чужой
`movementId` отвечает доменным исключением `MovementNotFoundError`, код `MOVEMENT_NOT_FOUND`, а не
пустым телом.
Реализация: `services/warehouseService.ts:getMovement` · мок `mocks/index.ts:751` →
`services/mocks/warehouse.ts:mockGetMovement` · бэкенд —
`backend/app/modules/warehouse/features/list_movements/action.py`.

**Порядок разбора важен**: ветка карточки стоит **после** ветки аудита
(`frontend_vue/src/services/mocks/index.ts:751` против `:746`, порядок объяснён комментарием
`:744`) — в отличие от остальных четырёх ресурсов, где карточка идёт первой и аудит достижим только
потому, что регулярка карточки требует конца строки. Серверу — то же требование, что у `/offers`
(§18 соглашений).

### GET /api/warehouse/movements/:movementId/audit

Журнал изменений движения. **Вызывающего у этого пути нет** — карточка берёт журнал полем ответа
карточки (`useWarehouseMovementCard.ts:38`); см. «Клиент написан, UI нет».
Save-режим: чтение.

Запрос: только путь (`frontend_vue/src/services/warehouseService.ts:377-379`).

Ответ: `StockAuditEntry[]`, `structuredClone` копии из отдельного хранилища
(`frontend_vue/src/services/mocks/warehouse.ts:2022-2024`).

Ошибки: ни одной — для неизвестного id `getOrCreateMovementAudit` заводит пустой массив и возвращает
его (`:1583-1589`), тогда как парный DELETE бросает `AUDIT_ENTRY_NOT_FOUND` (`:1912`). БАГ-06.

Обязанности сервера: **чтения не имеют права иметь побочный эффект.** У мока он есть — первое
обращение материализует копию сида (`:1583-1589`); это свойство мока, и переносить его в сервер
нельзя.

Бэкенд: реализован — тот же слайс, `get_movement_audit` в `domain.py`: читает
`audit.internal_api.interface.read_audit_entries_for_entity` по виду `movement`, ровно тем же кодом,
что кладёт журнал в поле `auditLog` карточки, — второй копии нет ни на чтении, ни на маппинге в
`MovementAuditEntry`. Неизвестный `movementId` отвечает пустым массивом и не пишет строку в
`audit_entries`: правило «чтение не создаёт» выполнено, а не только продекларировано.
Реализация: `services/warehouseService.ts:getMovementAudit` · мок `mocks/index.ts:746` →
`services/mocks/warehouse.ts:mockGetMovementAudit` · бэкенд —
`backend/app/modules/warehouse/features/list_movements/action.py`.

### DELETE /api/warehouse/movements/:movementId/audit/:entryId

Удаление записи журнала движения. Два вызывающих: карточка движения
(`useWarehouseMovementCard.ts:22-30`) и общая лента
(`frontend_vue/src/services/auditFeedService.ts:74`).
Save-режим: quick-action.

Запрос: тела нет, два сегмента пути (`frontend_vue/src/services/warehouseService.ts:381-383`).

Ответ: `Promise<void>`.

Ошибки: **один код вместо двух** — `AUDIT_ENTRY_NOT_FOUND`
(`frontend_vue/src/services/mocks/warehouse.ts:2032`). Кода «движения нет» здесь не бросается
вовсе: для неизвестного id `getOrCreateMovementAudit` вернёт пустой массив, и отказом станет
отсутствие записи в нём (`:1906-1913`). Это единственный из пяти складских журналов, где «нет
сущности» неотличимо от «нет записи», и сервер обязан их различать: `MOVEMENT_NOT_FOUND` плюс
`AUDIT_ENTRY_NOT_FOUND`.

Обязанности сервера: удаление правит **копию** журнала, а не сид, и лента читает ту же копию именно
поэтому (`:1934-1941`, `:1975-1988`) — свойство мока.

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:deleteMovementAuditEntry` · мок `mocks/index.ts:1471` →
`services/mocks/warehouse.ts:mockDeleteMovementAuditEntry`

---

## Резка (cutting)

### POST /api/warehouse/cutting

Резка партии: из неё выходят куски, пропилы и отход. **Одна проводка** — либо проведена целиком,
либо не проведена вовсе.
Save-режим: quick-action. Один вызывающий — `submit()` страницы резки
(`useWarehouseCutting.ts:298-336`, отправка `:319-327`).

Запрос: `CuttingOperation` — семь ключей
(`frontend_vue/src/types/warehouse.ts:458-477`):

```ts
{ sourceBatchId: string; sourceQuantity: number; kerfMm: number;
  offcuts: Omit<OffcutCreatePayload, 'batchId'>[]; wasteQuantity: number;
  sourcePieces?: number; notes?: string | null }
```

Три оговорки к телу:

- **`sourceQuantity` — сверка, а не ввод.** Сервер считает расход заново и отказывает при
  расхождении с допуском `1e-6` (`frontend_vue/src/services/mocks/warehouse.ts:1612-1615`, проверка
  `:1530-1535`). Два числа, которые обязаны совпадать, расходятся ровно тогда, когда их два.
- **`sourcePieces` спрашивается только у штучной партии** (`frontend_vue/src/types/warehouse.ts:469-474`,
  подстановка `useWarehouseCutting.ts:207`): у измеримой расход выводится из размеров кусков, а у
  штучной выводиться не из чего — лист, распущенный на четыре куска, это один ушедший лист.
- **`productId` в кусках сервер не принимает.** Клиент кладёт его в каждый кусок
  (`useWarehouseCutting.ts:306`), в `OffcutCreatePayload` его нет
  (`frontend_vue/src/types/warehouse.ts:346-361`), и мок его игнорирует, беря товар у партии
  (`frontend_vue/src/services/mocks/warehouse.ts:1038`).

Ответ: `{ offcuts: WarehouseOffcut[]; wasteQuantity: number }`
(`frontend_vue/src/services/warehouseService.ts:233-237`). **`wasteQuantity` в ответе —
пересчитанный отход, а не присланный** (`frontend_vue/src/services/mocks/warehouse.ts:1693`).

Ошибки — **десять, и все до первой записи**: `BATCH_NOT_FOUND` (`:1506`), `CUTTING_NO_OFFCUTS`
(`:1508`), `CUTTING_KERF_NOT_APPLICABLE` (`:1519`), `INSUFFICIENT_QUANTITY` (`:1529`),
`CUTTING_QUANTITY_MISMATCH` (`:1534`) плюс пять из домена через `MATERIAL_ERROR_CODE` —
`BATCH_UNIT_NOT_SUPPORTED`, `OFFCUT_DIMENSION_MISSING`, `OFFCUT_PIECES_NOT_INTEGER`,
`CUTTING_NEGATIVE_AMOUNT`, `CUTTING_SOURCE_PIECES_INVALID`
(`frontend_vue/src/domain/cutting.ts:52-58`, бросок `frontend_vue/src/services/mocks/warehouse.ts:1643`).
До человека не доходит **ни один из десяти** (`useWarehouseCutting.ts:329-331`) — БАГ-14.

Обязанности сервера, пять:

1. **Арифметика принадлежит серверу, клиенту он не верит.** `material(кусок) = quantity × размер
   одного куска в единице партии`, `cuts = Σ quantity`, `consumed = Σ material + cuts × kerf +
   waste` — правило живёт в домене (`computeCuttingConsumption`,
   `frontend_vue/src/domain/cutting.ts`, вызов `services/mocks/warehouse.ts:1636-1642`) и покрыто спеками
   [`domain/cutting.spec.ts`](../../../frontend_vue/src/domain/cutting.spec.ts) и
   [`mocks/cutting.spec.ts`](../../../frontend_vue/src/services/mocks/cutting.spec.ts).
2. **Перечень единиц, для которых размер куска выразим, закрыт шестью значениями** — `uom-m`,
   `uom-mm`, `uom-m2`, `uom-kg`, `uom-t`, `uom-pcs` (`frontend_vue/src/domain/cutting.ts:71-86`,
   экспорт `SUPPORTED_BATCH_UNITS` `:90`), тогда как справочник настроек знает девять
   (`frontend_vue/src/services/mocks/settings.ts:95-150`): партия в `uom-m3`, `uom-kg-m3` или
   `uom-h` не режется никогда — `BATCH_UNIT_NOT_SUPPORTED` (БАГ-15). Кто владеет этим перечнем —
   **решение владельца**.
3. **Пропил только у линейных единиц**: `kerfMm > 0` у нелинейной партии — отказ, а не молчаливый
   ноль (`frontend_vue/src/services/mocks/warehouse.ts:1634`).
4. **`cuts = Σ quantity` переоценивает расход на один рез при ровном раскрое, и это выбрано
   сознательно** (`roo_code/roo-context/03-api-contract.md:1784-1786`): переоценка показывает металла
   меньше, чем лежит, и лишнее находится при инвентаризации; недооценка обещает клиенту металл,
   которого нет.
5. **Что пишется в движения**: по одному `type: 'offcut'` на строку кусков и одно `type:
   'write-off'` с `referenceType: 'cutting'` на пропил с отходом, если оно больше нуля
   (`frontend_vue/src/services/mocks/warehouse.ts:1685-1690`). У штучной партии куски пишутся без
   движения, а ушедшие листы уходят одним движением операции (`:1537-1542`) — иначе списание по
   кускам списало бы четыре листа вместо одного.

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:executeCutting` · мок `mocks/index.ts:1128` →
`services/mocks/warehouse.ts:mockExecuteCutting`

---

## Нехватки (deficit)

Нехватка — запись «этого товара не хватает, купите». У неё **два пути рождения**, и они кладут
разные значения в те же поля: HTTP-эндпоинт `POST /api/warehouse/deficit` (у которого нет UI) и
внутрипроцессная `recordShortage`, вызываемая доменом заказов
(`frontend_vue/src/services/mocks/warehouse.ts:1782-1832`).

### GET /api/warehouse/deficit

Список нехваток — вкладка «Дефицит».
Save-режим: чтение. Один вызывающий — вкладка дефицита (`useWarehouse.ts:283-304`); справочник имён
товаров здесь **не тянется**, в отличие от трёх соседних вкладок, потому что запись дефицита хранит
имя товара своей копией (`frontend_vue/src/types/warehouse.ts:485`).

Запрос — query: всегда `search`, `page`, `pageSize`; условно `priority`, `status`, `uomId`,
`categoryIds`, `sortBy`, `sortDir` (`frontend_vue/src/services/warehouseService.ts:245-257`). Мок
читает те же девять (`frontend_vue/src/services/mocks/index.ts:521`), но `categoryIds`
**принимает и не применяет** (`frontend_vue/src/services/mocks/warehouse.ts:1711-1766` — фильтра по
нему в теле нет), БАГ-20. Дефолты сортировки — `deficitAmount`/`desc` (`:1636-1637`); поддержаны
пять ключей — `productName`, `currentStock`, `minRequired`, `deficitAmount`, `priority` (`:1639-1648`),
причём `priority` сортируется по смысловому порядку, а не по алфавиту (`:1645-1646`). Колонки
«Единица» и «Статус» страница шлёт, а мок не понимает (БАГ-03).

Ответ обязан быть `DeficitListResponse` = `PaginatedResponse<DeficitListItem>`
(`frontend_vue/src/types/warehouse.ts:766`), где `DeficitListItem` — **10 полей** (`:508-529`). Мок
отдаёт **запись целиком** без проекции (`frontend_vue/src/services/mocks/warehouse.ts:1766`), то
есть с `suggestedOrderQty`, `purchaseOrderId`, обоими таймстампами и журналом — БАГ-16. Поле `notes`
в списочной записи объявлено именно потому, что оно уже ехало, и именно оно связывает нехватку с
породившим её заказом (`frontend_vue/src/types/warehouse.ts:519-528`).

Поиск идёт по трём локалям имени товара
(`frontend_vue/src/services/mocks/warehouse.ts:1726-1733`) — по копии в записи, а не по каталогу.

Ошибки: ни одной (`:1595-1652`).

Обязанности сервера: `productName` здесь — **копия, а не ссылка**, единственная оставшаяся в домене
после того, как её убрали у партии, обрезка и движения (`frontend_vue/src/types/warehouse.ts:485`,
БАГ-24). Снимок это или join — **решение владельца**; сегодня ручное создание пишет туда три пустых
строки.

Бэкенд: не реализован — расхождение схемы в смысле закрыто: `warehouse_deficits` несёт `priority`
(`String(20)`, `nullable=False`, без дефолта — дефолт приоритета остаётся решением владельца),
`suggested_order_qty`, `purchase_order_id` и `uom_id` (FK на `uoms.id`, `ondelete="RESTRICT"`), а
`status` теперь рождается дефолтом **`"open"`** (`WarehouseDeficit.status`,
`backend/app/modules/warehouse/shared/models.py`) — значением из перечня `DeficitStatus`
(`frontend_vue/src/types/warehouse.ts:49`), а не `DeficitPriority` (`:46`), как было раньше. БАГ-25,
закрыт.
Реализация: `services/warehouseService.ts:getDeficitList` · мок `mocks/index.ts:780` →
`services/mocks/warehouse.ts:mockGetDeficitList`

### POST /api/warehouse/deficit

Ручное создание нехватки. **Вызывающего нет** — см. «Клиент написан, UI нет».
Save-режим: quick-action (по замыслу).

Запрос: `DeficitCreatePayload` — четыре ключа: `productId`, `minRequired`, `priority`, `notes?`
(`frontend_vue/src/types/warehouse.ts:531-536`).

Ответ: `WarehouseDeficit` целиком — 15 полей (`:442-467`).

Ошибки: ни одной — `mockCreateDeficitItem` не бросает и не проверяет существование товара
(`frontend_vue/src/services/mocks/warehouse.ts:1856-1878`). Серверу проверка нужна.

Обязанности сервера, три:

1. **Шесть полей мок заполняет не из тела**: пять констант — `productName` (три пустые строки),
   `currentStock: 0`, `uomId: 'uom-pcs'`, `status: 'open'`, `suggestedOrderQty: null` — и шестое,
   `deficitAmount`, выведенное из `minRequired` (`:1742-1749`); из тела берутся только
   `minRequired` и `priority`. Путь заказа те же поля заполняет осмысленно — `priority: 'high'`,
   `suggestedOrderQty = quantity`, `productName` из заказа, `notes = "Order <id>"` (`:1691-1702`).
   БАГ-26. Какие значения верны для ручного пути — **решение владельца**.
2. **`currentStock` и `deficitAmount` — хранимые копии, а не производные от остатка**: обе ветки
   пишут `currentStock: 0` всегда (`:1693`, `:1743`), тогда как настоящий остаток лежит в строке
   склада и считается из партий (`:449`).
3. **Уникальность нехватки — по полному совпадению примечания, а не по подстроке**, и причина
   названа в коде: «Order ORD-1» содержится в «Order ORD-10» (`:1675-1687`). Ту же нехватку того же
   заказа второй раз заводить нельзя — величина поднимается на существующей записи.

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:createDeficitItem` · мок `mocks/index.ts:1132` →
`services/mocks/warehouse.ts:mockCreateDeficitItem`

### GET /api/warehouse/deficit/:deficitId

Карточка нехватки. Save-режим: чтение. Один вызывающий — `load()`
(`useWarehouseDeficitCard.ts:60-83`), он же берёт журнал полем ответа (`:72`).

Запрос: только путь (`frontend_vue/src/services/warehouseService.ts:260-262`).

Ответ: `WarehouseDeficit` целиком, копией
(`frontend_vue/src/services/mocks/warehouse.ts:1769-1773`) — 15 полей
(`frontend_vue/src/types/warehouse.ts:481-506`).

Ошибки: `DEFICIT_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:1771`) — до 2026-09-23
доходил до человека сырой строкой; теперь `errorMessageKey()` переводит его в
`warehouse.deficit_not_found` (`useWarehouseDeficitCard.ts:74-79`), а незнакомый код — в
`warehouse.toast_error_load`.

Обязанности сервера: те же две копии, что у списка — `productName`, `currentStock`, `deficitAmount`.

Бэкенд: не реализован — схема несёт `priority`, `suggested_order_qty`, `purchase_order_id` и
`uom_id` (БАГ-25, закрыт).
Реализация: `services/warehouseService.ts:getDeficitItem` · мок `mocks/index.ts:811` →
`services/mocks/warehouse.ts:mockGetDeficitItem`

### PATCH /api/warehouse/deficit/:deficitId

Правка нехватки. Save-режим: clean-slate в карточке (`useWarehouseDeficitCard.ts:85-104`, Discard
`:101-109`) и quick-action в списке — инлайновые селекты приоритета и статуса с перезагрузкой после
(`useWarehouse.ts:385-403`).

Запрос: `DeficitPatchPayload` — шесть ключей: `minRequired?`, `priority?`, `status?`,
`suggestedOrderQty?`, `purchaseOrderId?`, `notes?`
(`frontend_vue/src/types/warehouse.ts:538-545`). Карточка шлёт дельту из трёх правимых полей
(`useWarehouseDeficitCard.ts:89`, форма `:32-40`) — здесь, в отличие от карточек партии и обрезка,
форма совпадает с payload и лишних ключей не уезжает. Список шлёт одиночные `{priority}` и
`{status}` (`useWarehouse.ts:387`, `:397`).

Ответ: `WarehouseDeficit` целиком, копией; `updatedAt` ставит сервер
(`frontend_vue/src/services/mocks/warehouse.ts:1886-1887`).

Ошибки: `DEFICIT_NOT_FOUND` (`:1765`). **Валидации нет**: `Object.assign` примет любой `status` и
любой `priority` (`:1766`) — сервер обязан проверять оба по перечням: `DeficitPriority` — четыре
значения (`frontend_vue/src/types/warehouse.ts:46`), `DeficitStatus` — пять (`:49`).

Обязанности сервера, три:

1. **`purchaseOrderId` правится этим эндпоинтом** (`frontend_vue/src/types/warehouse.ts:543`), но
   задать его негде — ни карточка, ни список такого поля не имеют. Модуля закупочных заказов в
   проекте нет вовсе, так что чем это поле заполняется — **решение владельца**.
2. **Перевод в `resolved`/`cancelled` ничего не проверяет и записи из списка не убирает**: фильтра
   по статусу в умолчании списка нет (`frontend_vue/src/services/mocks/warehouse.ts:1741-1743` —
   фильтр применяется только когда параметр прислан).
3. Оба перечня — закрытые во фронте и свободные строки на схеме
   (`backend/app/modules/warehouse/shared/models.py:233-248`).

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:patchDeficitItem` · мок `mocks/index.ts:1326` →
`services/mocks/warehouse.ts:mockPatchDeficitItem`

### DELETE /api/warehouse/deficit/:deficitId

Удаление нехватки. Save-режим: quick-action по подтверждению. Двое вызывающих: список
(`useWarehouse.ts:338-346`) и карточка с переходом на вкладку (`useWarehouseDeficitCard.ts:116-128`).

Запрос: тела нет (`frontend_vue/src/services/warehouseService.ts:275-277`).

Ответ: `Promise<void>`.

Ошибки: `DEFICIT_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:1892`). До человека не
доходит: оба вызывающих ловят `catch` без параметра (`useWarehouse.ts:343`,
`useWarehouseDeficitCard.ts:123`).

Обязанности сервера, две:

1. **Запись, заведённую заказом, удаляет ещё и внутрипроцессная `clearShortages` — без HTTP и без
   следа** (`frontend_vue/src/services/mocks/warehouse.ts:1846-1854`), и трогает она только записи с
   примечанием заказа (`:1723-1724`): нехватка, введённая руками, никому не принадлежит и снимается
   только этим эндпоинтом.
2. **Ручное удаление нехватки заказа снимет её не насовсем**: следующий пересчёт строки заведёт её
   заново (`:1675-1687`). То есть удаление здесь — не «решено», а «убрать из списка до следующего
   раза».

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:deleteDeficitItem` · мок `mocks/index.ts:1640` →
`services/mocks/warehouse.ts:mockDeleteDeficitItem`

### GET /api/warehouse/deficit/:deficitId/audit

Журнал изменений нехватки. **Вызывающего у этого пути нет** — карточка берёт журнал полем ответа
(`useWarehouseDeficitCard.ts:72`); см. «Клиент написан, UI нет».
Save-режим: чтение.

Запрос: только путь (`frontend_vue/src/services/warehouseService.ts:387-389`).

Ответ: `StockAuditEntry[]`, `structuredClone` журнала записи
(`frontend_vue/src/services/mocks/warehouse.ts:2036-2039`).

Ошибки: ни одной — неизвестная запись отвечает пустым массивом (`:1918`), парный DELETE бросает
`DEFICIT_NOT_FOUND` (`:1926`). БАГ-06.

Бэкенд: не реализован — таблицы под журнал нехватки на схеме нет.
Реализация: `services/warehouseService.ts:getDeficitAudit` · мок `mocks/index.ts:820` →
`services/mocks/warehouse.ts:mockGetDeficitAudit`

### DELETE /api/warehouse/deficit/:deficitId/audit/:entryId

Удаление записи журнала нехватки. Два вызывающих: карточка
(`useWarehouseDeficitCard.ts:50-58`) и общая лента
(`frontend_vue/src/services/auditFeedService.ts:76`).
Save-режим: quick-action.

Запрос: тела нет, два сегмента пути (`frontend_vue/src/services/warehouseService.ts:391-393`).

Ответ: `Promise<void>`.

Ошибки: `DEFICIT_NOT_FOUND` (`frontend_vue/src/services/mocks/warehouse.ts:2046`) и
`AUDIT_ENTRY_NOT_FOUND` (`:1928`); до человека не доходит ни один
(`useWarehouseDeficitCard.ts:56`).

Обязанности сервера: те же, что у остальных четырёх удалений записи журнала.

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:deleteDeficitAuditEntry` · мок `mocks/index.ts:1482` →
`services/mocks/warehouse.ts:mockDeleteDeficitAuditEntry`

---

## Выгрузка (export)

### GET /api/warehouse/export/:tab

Выгрузка текущей вкладки в CSV. **Сегмент пути — вкладка, а не идентификатор**, и перечень закрыт
пятью значениями, которые регулярка мока называет поимённо
(`frontend_vue/src/services/mocks/index.ts:826-828`):

- `stock` — остатки по товарам;
- `batches` — партии;
- `offcuts` — обрезки;
- `movements` — движения;
- `deficit` — нехватки.

Save-режим: quick-action по кнопке. Один вызывающий — `exportCurrentTab()`
(`views/admin/warehouse/WarehousePage.vue:296-334`), который берёт фильтры текущей вкладки, зовёт
эндпоинт и сохраняет ответ файлом через `Blob` + `URL.createObjectURL` (`:327-332`).

Запрос: query собирается по вкладке — общий `search`, необязательный `_locale` и от четырёх до шести
фильтров своей вкладки: сборка занимает
**55 строк** (`frontend_vue/src/services/warehouseService.ts:286-340`) при 63 строках всей функции
(`:262-324`). Фильтры совпадают с фильтрами
соответствующего списочного эндпоинта, кроме пагинации — её здесь нет.

Ответ: **`string`, тело CSV** (`frontend_vue/src/services/warehouseService.ts:285`) — голая строка,
а не конверт: `unwrap()` отдаст её как есть только потому, что ключа `success` в ней нет
(§1 соглашений, там же названа обратная сторона: `apiGet` читает `res.json()`, то есть настоящий
`text/csv` клиент прочитать не может — БАГ-27).

Ошибки: ни одной; вызывающий показывает общий тост (`views/admin/warehouse/WarehousePage.vue:335`).

Обязанности сервера, четыре, и форму ответа не задаёт **никто** — мок её не строит вовсе:
`mockExportWarehouseCsv(_tab)` возвращает литерал `'mock-csv-data'` и не смотрит ни на вкладку, ни
на один фильтр (`frontend_vue/src/services/mocks/warehouse.ts:1973-1975`), БАГ-27.

1. **Сервер обязан отвечать CSV, а не `ApiResponse<string>`.**
2. **`_locale` — параметр запроса, а не заголовок `Accept-Language`**
   (`frontend_vue/src/services/warehouseService.ts:286-287`), и подписи колонок обязан переводить
   сервер.
3. **Пагинации у выгрузки нет**: она обязана отдавать весь отфильтрованный набор.
4. **Какие колонки в каждой из пяти выгрузок — не сказано нигде**, и контракт этого не назначает:
   **решение владельца**. Разумный ориентир — поля списочного типа соответствующей вкладки, но это
   ориентир, а не наблюдение.

Бэкенд: не реализован.
Реализация: `services/warehouseService.ts:exportWarehouseData` · мок `mocks/index.ts:826` →
`services/mocks/warehouse.ts:mockExportWarehouseCsv`

---

## Обязанности сервера

То, чего во фронтенде не видно и что в мок-режиме не проявляется никак. Девять граф; ответ «нигде» —
не решение контракта, а строка в
[`audit/00-решения-владельца.md`](../../plans/api/audit/00-решения-владельца.md), их у домена
**девять**.

### 1. Значения по умолчанию и их владелец

**Две величины домен берёт у настроек арендатора, и обе продублированы константами;
третья — ширина реза — настройкам принадлежит по решению П34, а в коде пока литерал.**

- **Базовая валюта.** Мок выводит её как `code` валюты с флагом `isDefault`, иначе
  `constants.defaultCurrency` (`frontend_vue/src/services/mocks/warehouse.ts:75-77`), и она же —
  единственная валюта, на которой говорит склад (`:65-73`). Ровно то же вычисление стоит вторым
  экземпляром в клиенте создания партии (`useWarehouseBatchCreate.ts:29-31`), третьим — там же в
  форме (`:42`), а **четвёртым — литералом `'EUR'`** дефолтом формы карточки партии
  (`useWarehouseBatch.ts:120`). Правило «справочник принадлежит серверу, копии во фронте быть не
  должно» — §14 соглашений.
- **Маржа.** `constants.defaultMargin` подставляется засеянной партии без маржи
  (`frontend_vue/src/services/mocks/warehouse.ts:111-114`) и новой партии (`:844`), а форма карточки
  берёт её из стора настроек (`useWarehouseBatch.ts:121`, `:211`, `:296`, `:328`). При этом
  `marginPercent` в `BatchPatchPayload` не объявлен
  (`frontend_vue/src/types/warehouse.ts:225-243`) и колонки под него на схеме нет.
- **Ширина реза.** Владелец — настройки арендатора (**П34**): у разного оборудования она разная.
  Сегодня это литерал `3` мм дефолтом формы резки (`useWarehouseCutting.ts:172`), а поля в
  настройках нет ни во фронте, ни на сервере (`grep -rci kerf frontend_vue/src/types/settings.ts`
  и `grep -rci kerf backend/app` → ноль). Куда значение переносится и почему тело
  `POST /api/warehouse/cutting` при этом не меняется — [`settings.md`](settings.md), раздел
  «Ширина реза по умолчанию».

**Константами во фронте стоят; владельца нет у трёх — перечня размеров, приоритета со
статусом нехватки и шага количества, — а у размера страницы и единицы по умолчанию он назван
абзацем ниже:** размер страницы `25` — **десять**
экземпляров, пятью `usePagination(25)` (`useWarehouse.ts:172-176`; замер —
`grep -c "usePagination(25)" frontend_vue/src/composables/useWarehouse.ts` → `5`) и дефолтами пяти
веток мока (`frontend_vue/src/services/mocks/index.ts:620`, `:661`, `:706`, `:758`, `:782`); перечень размеров
`10/25/50/100` — константа компонента (`views/admin/warehouse/WarehousePage.vue:174-179`); единица по
умолчанию — `'uom-kg'` в **четырёх** местах (`useWarehouseBatch.ts:120`,
`useWarehouseBatchCreate.ts:40`, `useWarehouseStockCard.ts:52` и `:88`) и `'uom-pcs'` ещё в
**четырёх** (`useWarehouseOffcutCreate.ts:48`, `:229`, `:334`, и в моке ручного создания нехватки
`frontend_vue/src/services/mocks/warehouse.ts:1866`); разницы между `:291` и `:396` нет — обе
строки `form.uomId = 'uom-pcs'`, как и между `:52` и `:88` — обе дефолт формы; приоритет
`'high'` и статус `'open'` у нехватки, заведённой заказом
(`frontend_vue/src/services/mocks/warehouse.ts:1817-1818`); шаг количества — `1` для штучной единицы
и `0.01` для прочих, трижды (`useWarehouseBatchCreate.ts:167`,
`views/admin/warehouse/WarehouseStockCard.vue:113`,
`views/admin/warehouse/CreateMovementModal.vue:250`).

**Владелец назван у всех четырёх величин — «нигде» здесь больше не стоит.** Размер страницы
принадлежит коду, сервер его не назначает (П20). Ширина реза по умолчанию принадлежит **настройкам
арендатора** (П34) — владение описано в [`settings.md`](settings.md), раздел «Ширина реза по
умолчанию»; переопределение «в каждом резе» уже на проводе — это обязательный ключ `kerfMm` тела
`POST /api/warehouse/cutting`, и настройка его обязательности не снимает. Единица по умолчанию
остаётся в коде, но одним источником вместо восьми (П26). Базовая валюта склада выводится из
настроек, отдельной настройки под неё не заводится (П19).

### 2. События и уведомления

**Домен рождает два события из семи, и оба — в моке.** `notifyBatchReceived` при создании партии
(`frontend_vue/src/services/mocks/warehouse.ts:891`) и `notifyStockDeficit` при **вновь открытой**
нехватке (`:1710`), причём повтор события не рождает: ветка «тот же заказ просит снова» поднимает
величину и выходит раньше вызова (`:1679-1687`), а причина названа прямо (`:1707-1709`). Оба
доказаны спекой
[`mocks/notification-triggers.spec.ts`](../../../frontend_vue/src/services/mocks/notification-triggers.spec.ts);
общее правило «событие — это переход» — §10 соглашений.

**Ничего не рождают:** правка партии, её удаление, резка, движение любого типа, создание и удаление
обрезка, смена статуса обрезка, правка и закрытие нехватки —
`grep -n "notify" frontend_vue/src/services/mocks/warehouse.ts` даёт ровно три строки: импорт
(`frontend_vue/src/services/mocks/warehouse.ts:41`) и два вызова.

Отдельно: восьмой тип уведомления, `reserve_expiring`, триггера не имеет, и причина в складской
модели — у `StockReservation` нет ни срока, ни даты окончания
(`frontend_vue/src/types/warehouse.ts:712-721`), а `Batch.expiresAt` — годность металла, а не граница
брони (`:107`).

**Решено 2026-09-09 (П52): срок у брони есть — три рабочих дня по умолчанию, значение в
настройках.** Восьмой тип оживает, и складская модель получает границу брони, которой у неё нет.
«Рабочий день» при этом в проекте не определён нигде: умолчание контракта — суббота и воскресенье
в срок не входят, праздники остаются выбором реализации ([§10.3](00-conventions.md)).

**Решено 2026-09-09 (П51, П55): склад получает один новый тип и один флаг.** Новый тип — **партия
просрочена**. Исчерпание остатка нового типа не требует: оно ложится на существующий
`stock_deficit`, но помечается флагом «требует действия сейчас», когда нехватка **под
подтверждённый заказ**, — и такие записи показывает блок тревог на дашборде
([§10.4](00-conventions.md)). Списание, резка и движения уведомлений не рождают.

**Обязан ли склад сообщать о списании, о резке, о просроченной партии и об исчерпании остатка —
нигде** (решение владельца).

### 3. Запись в аудит-лог

**Пять журналов, и их не пишет никто.** Домену принадлежат пять из девяти журналов ленты аудита —
`stock`, `batch`, `offcut`, `movement`, `deficit` (`frontend_vue/src/types/audit.ts:4-14`, замкнутый
перечень — §9 соглашений), и все пять собирает `warehouseAuditSources()`
(`frontend_vue/src/services/mocks/warehouse.ts:2062-2121`).

Записи есть только в сидах: `shiftAuditSeries` двигает пять серий по демо-часам (`:221-238`), `id`
проставляет `sealAuditIds` при сборке хранилища
(`frontend_vue/src/types/warehouse.ts:575-583`), а не сид. Ни одна операция домена в журнал не
пишет: у создания партии `auditLog: []`
(`frontend_vue/src/services/mocks/warehouse.ts:882`), у обрезка `:1055`, у движения `:1363`, у
нехватки `:1704` и `:1754`; четыре функции правки журнала не касаются вовсе — ни одного
`auditLog.push` в файле нет. **То есть удалить запись можно, а появиться ей неоткуда** — тот же
класс, что у товаров, клиентов и поставщиков (§9 соглашений).

Форма записи — семь полей (`frontend_vue/src/types/warehouse.ts:565-573`); автор — отображаемое имя,
а не ссылка на пользователя; признака `sensitive` в записи нет
(`grep -c "sensitive" frontend_vue/src/types/warehouse.ts` → 0). На схеме предусмотрена пара:
`user_id` с `ondelete="SET NULL"` плюс замороженные переводы имени и инициалы
(`backend/app/modules/warehouse/shared/models.py:303-309`).

**Кто и в какой момент пишет пять журналов, кто автор записи и где хранятся четыре из пяти — нигде**
(решение владельца): таблица на схеме одна, и она привязана к партии (`:240-245`).

### 4. Кастомные поля

**У домена их нет ни в каком виде.**
`grep -rn "fieldValues\|FieldDefinition\|fieldId" frontend_vue/src/types/warehouse.ts frontend_vue/src/services/mocks/warehouse.ts frontend_vue/src/services/warehouseService.ts`
— пусто; в шести таблицах схемы
(`backend/app/modules/warehouse/shared/models.py:11-258`) ни одной ссылки на определения полей.
Библиотека `/api/config/fields` к складу не привязана: обе библиотеки определений и их вокабуляры —
§8 соглашений, и элементы там построены вокруг карточки товара и поставщика.

Единственное «свободное поле» домена — **`location`, и это составная строка** формата
`"Rack: X | Row: Y | Cell: Z\nNotes: …"`, которую разбирает регулярками и мок, и клиент
(`frontend_vue/src/services/mocks/warehouse.ts:711-740`). Справочника секторов нет, поэтому адрес —
текст, и именно он единственная гарантия, что металл найдут (`:1294-1300`).

### 5. Настройки, которых мок не отслеживает

Четыре, каждая — прямое наблюдение.

1. **Справочник единиц открыт, а арифметика склада закрыта.** `settings.uoms` знает девять единиц
   (`frontend_vue/src/services/mocks/settings.ts:95-150`), а таблица размеров куска — шесть
   (`frontend_vue/src/domain/cutting.ts:71-86`). Партия в `uom-m3`, `uom-kg-m3` или `uom-h` не
   режется и обрезка не даёт никогда, и добавленная арендатором единица попадёт в тот же отказ
   (БАГ-15). Кто владеет перечнем пригодных для склада единиц — **нигде** (решение владельца).
2. **Правила пересчёта `settings.conversions` склад не использует вовсе**:
   `grep -rn "conversions" frontend_vue/src/services/mocks/warehouse.ts frontend_vue/src/composables/useWarehouse*.ts`
   — пусто; коэффициент закупки в складскую единицу выводится из **отношения количеств**,
   присланных клиентом (`frontend_vue/src/services/mocks/warehouse.ts:806-812`), а не из
   справочника, тогда как карточка товара тот же коэффициент берёт именно из `settings.conversions`.
   Кто владеет правилами пересчёта — **нигде** (решение владельца).
3. **Курса конвертации нет нигде, и это решение, а не пробел**
   (`frontend_vue/src/services/mocks/warehouse.ts:66-74`, §14 соглашений): партия оценена в базовой
   валюте или не оценена вовсе. При этом на схеме у партии колонка `exchange_rate` **есть**
   (`backend/app/modules/warehouse/shared/models.py:98-100`), а во фронте её нет ни в типе, ни в моке
   (`grep -c "exchangeRate" frontend_vue/src/types/warehouse.ts` → 0). Зачем колонка — **нигде**
   (решение владельца).
4. **Карта склада к адресам партий не привязана ничем**: она живёт в настройках единичным ресурсом
   (`GET/PUT/DELETE /api/settings/warehouse-map`, домен `settings`), а `batch.location` — свободный
   текст (`frontend_vue/src/types/warehouse.ts:108-109`); связи между картинкой и строкой адреса нет
   ни одной. Связаны ли они — **нигде** (решение владельца).

### 6. Мультиарендность

**На схеме выражена у всех шести таблиц, во фронте — никак.** `tenant_id` объявлен `nullable=False,
index=True`, FK на `tenants.id` с `ondelete="CASCADE"` у `warehouse_batches`
(`backend/app/modules/warehouse/shared/models.py:16-21`), `warehouse_movements` (`:96-101`),
`warehouse_offcuts` (`:136-141`), `warehouse_deficits` (`:173-178`), `stock_items` (`:207-212`) и
`stock_audit_entries` (`:234-239`) — счёт машинный:
`grep -c tenant_id backend/app/modules/warehouse/shared/models.py` → 6. Во фронте нет ни `tenantId`,
ни заголовка (`grep -c "headers\|options" frontend_vue/src/services/warehouseService.ts` → 0), и мок
понятия арендатора не имеет. Правило «арендатор берётся из токена, и только из него» — §4
соглашений; фильтр по арендатору обязателен в каждом из 38 запросов.

Отдельно: у `stock_items` уникальность была объявлена **по одному `product_id`** без `tenant_id`,
то есть строка остатка на схеме была одна на всю систему, а не на арендатора — БАГ-28. **Закрыт**
ревизией `c1a7d5e08b34_warehouse_t1_schema_gaps.py`: одиночная уникальность снята, на её месте
составной `UniqueConstraint("tenant_id", "product_id")`. Из §4 соглашений это исключение уходит;
сторож `backend/tests/test_tenant_scope.py` сам и потребовал убрать строку про `StockItem` из
списка именованных исключений, как только пара появилась.

### 7. Права — в какой функции проверяются

**Нигде.** На сервере проверять негде — роутов ноль. Во фронте доступ гейтится только
фича-флагами: восемь роутов склада несут `meta.featureFlag: 'adminWarehouse'`
(`frontend_vue/src/router/index.ts:98`, `:258`, `:264`, `:276`, `:282`, `:288`, `:306`, `:318`),
страница резки — `warehouseCutting` (`:294`), карта склада — `warehouseMap` (`:300`); все три
объявлены `true` (`frontend_vue/src/config/featureFlags.ts:7`, `:45`, `:47`). Флаг — это тариф, а не
право (§6 и §7 соглашений).

**В матрице прав склада нет ни одной строки.** `PERMISSION_ROLES` содержит роль `Warehouse`
(`frontend_vue/src/services/mocks/config.ts:186`, её пользователи — `:182`), но сами права строятся
только из секций карточки поставщика и их полей (`:189-203`) — ни партии, ни обрезка, ни движения,
ни нехватки среди них нет. Три права заказов (`seeCost`, `manualCost`, `correction`) на складские
экраны не распространяются:
`grep -rn "useOrderPermissions\|seeCost" frontend_vue/src/views/admin/warehouse frontend_vue/src/composables/useWarehouse*.ts`
— пусто, то есть **себестоимость партии видит любой, кто открыл карточку**, при том что в заказах та
же величина закрыта правом (§6 соглашений).

**Какое право нужно на создание партии, на резку, на движение, на удаление записи журнала, и видит
ли себестоимость партии кладовщик — нигде** (решение владельца).

### 8. Транзакционность и идемпотентность

`Idempotency-Key` не шлётся ни на одном из 38 путей
(`grep -c "Idempotency" frontend_vue/src/services/warehouseService.ts` → 0), при том что генератор в
проекте есть (§11 соглашений). Версии (`If-Match`) у домена нет ни во фронте, ни на схеме —
поведение last-write-wins.

**Внутри мока атомарность выражена и объяснена в двух местах:** `writeMovement` синхронна намеренно —
отгрузка обязана записаться и списать в один заход, `await` посередине оставил бы товар проданным и
лежащим на полке (`frontend_vue/src/services/mocks/warehouse.ts:1310-1316`); резка проверяет всё
**до первой записи** и проводится целиком либо не проводится (`:1536-1538`, отказы `:1506-1535`).

**А между запросами транзакции нет ни одной, и клиент рвёт операции на части в трёх местах:** Save
карточки партии — PATCH плюс `POST /movements` при смене адреса, провал второго только показывает
info-тост (`useWarehouseBatch.ts:266-287`); Save карточки обрезка — PATCH плюс до двух движений, оба
с `.catch(() => {})` (`useWarehouseOffcutCard.ts:293-328`); смена статуса обрезка из списка — PATCH
плюс движение, чей провал заглушен комментарием «Movement creation is secondary»
(`useWarehouse.ts:362-383`). Плюс четвёртое место того же класса, но без записи: карточка остатка
тянет агрегаты циклом по всем партиям товара (`useWarehouseStockCard.ts:53-59`, БАГ-12).

Повторный `POST /api/warehouse/batches` с тем же телом создаёт вторую партию: уникальности
`batch_number` нет ни в моке
(`frontend_vue/src/services/mocks/warehouse.ts:773-893` — ни одной проверки), ни на схеме
(`backend/app/modules/warehouse/shared/models.py:33` — просто `String(100)`).

**Что обязано быть атомарным — решено 2026-09-09 (П43):** склад входит в число атомарных вместе с
заказом. Save карточки партии применяется целиком либо не применяется вовсе, и разрыв операции на
два-три запроса без общей границы (`useWarehouseBatch.ts:266`, `:273`) перестаёт быть допустимым
(§15 соглашений).

### 9. Производные значения: сервер считает, а не хранит

**Одиннадцать, и это самая большая доля в проекте** (§17 соглашений).

У партии три: (1) `quantityRemaining` и (2) `status` выводятся **из журнала движений целиком** —
`syncBatchQuantities` объявлен инвариантом, а не инициализацией, с прямым указанием «бэкенд сделает
ровно этот пересчёт при старте с сохранённого журнала»
(`frontend_vue/src/services/mocks/warehouse.ts:451-478`, статус — `computeBatchStatus` `:366-407`);
(3) `totalCost` = `quantity × unitPrice`, и `null`, пока цены нет (`:767`, `:805-808`).

У строки остатка восемь из четырнадцати полей считаются при каждом чтении: (4) `totalQuantity`,
(5) `batchCount`, (6) `totalValue`, (7) `avgUnitPrice` — взвешенная только по оценённым партиям,
(8) `uomId` — берётся у первой партии, (9) `reservedQuantity` — из резервов, (10)
`availableQuantity` и (11) `isDeficit` (`:446-476`, причина `:434-445`).

Плюс не имеющие своих полей вовсе: агрегаты партии (`:1415-1451`), активные продажи (`:1453-1482`),
FIFO-стоимость (`:1801-1849`), `total` и `totalPages` пагинации (`:420-430`).

Обратное направление тоже есть и оно единственное законное: склад **регистрирует** себя у каталога,
чтобы тот считал среднюю закупочную цену товара — `registerProductBatchLookup` (`:1377-1383`,
причина `:1366-1376`).

На схеме под все одиннадцать колонок нет: `warehouse_batches` хранит `quantity_remaining`, `status`
и `total_cost` обычными колонками (`backend/app/modules/warehouse/shared/models.py:36-45`, `:57-59`),
`stock_items` — только `total_quantity` и `unit` (`:220-223`). То есть сервер обязан либо считать их
при чтении, либо держать согласованными с журналом сам — и второе схема уже допускает
рассинхронизировать (§17 соглашений).

---

## Правила домена

Девятнадцать правил, живущих только в этом домене или в его доменном слое. Эндпоинты машина
перечислит и без человека, а это — нет.

1. **Складской слой говорит на одной валюте, и это решение, а не пробел.** Базовая валюта выводится
   из настроек арендатора (`frontend_vue/src/services/mocks/warehouse.ts:75-77`); партия либо
   оценена в ней, либо не оценена вовсе, а закупка в чужой валюте остаётся на закупочном следе и
   ценой товара на полке не становится никогда (`:65-73`). Отказ `BATCH_CURRENCY_NOT_BASE` стоит и
   на создании (`:724-726`), и на правке (`:801-803`).
2. **Цена, которой никто не назвал, — это `null`, а не ноль.** `unitPrice` и `totalCost` объявлены
   `number | null` у партии (`frontend_vue/src/types/warehouse.ts:99`, `:101`) и у списочной записи
   (`:150`), причина названа в обоих местах (`:91-98`, `:149`); средняя цена остатка взвешивается
   **только по оценённым партиям** (`frontend_vue/src/services/mocks/warehouse.ts:512-529`).
   Единственное место, где ноль всё же подставляется, — FIFO: домен заказов не умеет носить
   «неизвестно» (`:1820-1825`).
3. **Количество партии уменьшает ТОЛЬКО движение — второго вычитания нет нигде.** `writeMovement`
   единственный владелец (`frontend_vue/src/services/mocks/warehouse.ts:1379-1388`), и тот же список
   «что уносит металл» используется пересчётом из журнала (`OUTGOING_MOVEMENT_TYPES` `:355-363`,
   `takesFromBatch` `:385-387`). Причина, почему список один: разойдись они — пересчёт «вернул» бы
   партии то, что при записи с неё ушло, молча и только после пересборки хранилища (`:347-354`).
4. **Движение с заполненным `offcutId` двигает КУСОК, а не партию.** Исключение — сам тип `offcut`,
   то есть резка: материал уходит с партии ровно один раз, ею (`movesOffcut` `:380-382`, причина
   `:365-379`). Поэтому такое движение не меняет количества партии, не попадает в её агрегаты и не
   влияет на её статус, а `batchId` в нём назван ради происхождения.
5. **Статус куска — это и есть его остаток, и ставится он по ТИПУ движения, а не по перечню
   случаев.** `OFFCUT_STATUS_BY_MOVEMENT` — семь типов
   (`frontend_vue/src/services/mocks/warehouse.ts:356-364`), применение — в той же функции, где
   партия теряет количество (`:1337-1344`), и причина названа: отдельный вызов рядом когда-нибудь
   забудут позвать, и кусок останется свободным (`:1325-1336`). Отличия от таблицы партии
   перечислены прямо: у куска нет `receipt` и `converted_to_offcuts`, зато есть `return` (`:315-327`).
6. **Обрезок неделим, поэтому занят он целиком, и занятость ВЫВОДИТСЯ, а не хранится.** Кто стоит на
   куске — вопрос к заказам, и склад спрашивает их регистрацией, а не импортом
   (`registerOffcutClaimLookup` `:972-976`, причина `:961-971`); спрашивается разбивка строки, а не
   резерв, потому что разбивка шире и старше (`:978-997`). Следствие названо: удалённая строка
   отпускает кусок сама, а аннулированный заказ — не отпускает, пока его строки живы (`:992-996`).
7. **Обрезки в автоматический FIFO не попадают и не будут.** Кусок выбирают глазами по размеру, а не
   по дате поступления, поэтому FIFO строится только из партий, а `GET /api/warehouse/offcuts/offers`
   — единственная дорога куска в заказ (`frontend_vue/src/types/warehouse.ts:319-321`,
   `frontend_vue/src/services/mocks/warehouse.ts:1136-1150`).
8. **FIFO считает по ДОСТУПНОМУ, а не по остатку, и недостачу сообщает, а не усредняет.** Из
   количества партии вычитается и чужой резерв, и чужой хват разбивки (`:1814-1819`); история того,
   что бывает без второго слагаемого, записана числами (`:1788-1795`).
9. **Перенос меняет место, а не количество, и место пишется по-разному для куска и для партии.**
   Кусок переезжает целиком при любом количестве в движении, партия — только когда уходит весь
   остаток; неизвестный адрес назначения известный не стирает, потому что устаревшая строка хуже
   пустой (`:1293-1323`, причина `:1294-1300`).
10. **Партия не хранит имени товара, а строка остатка хранит имя своей категории.** Имя товара убрано
    у партии, обрезка и движения (`frontend_vue/src/types/warehouse.ts:73-77`, `:252-258`, `:392`),
    подпись собирается на месте показа, а поиск и сортировка по имени остаются серверными
    (`_matchesProductName` `frontend_vue/src/services/mocks/warehouse.ts:137-145`,
    `_compareProductName` `:146-149`). Но `StockOverviewItem.categoryName`
    (`frontend_vue/src/types/warehouse.ts:633-634`) и `WarehouseDeficit.productName` (`:485`)
    остались копиями, и проекция обновляет из каталога только имя товара, категорию — нет
    (`frontend_vue/src/services/mocks/warehouse.ts:523`).
11. **Демо-цены партий согласованы с каталогом, а не выдуманы.** `_resolveBatchCost` приводит
    закупочную цену к доле от продажной цены товара, **переведённой в единицу партии**
    функцией `priceIn` на мере товара, разброс между партиями сохраняя (`:162-221`); пути до
    единицы партии в мере нет — доля берётся от прежнего числа. Причина названа числами
    (`:162-177`). Тем же приёмом выравниваются цены движений (`:238-247`).
    **Это свойство мока**, и серверу его повторять не нужно (§18 соглашений).
12. **Пять журналов домена едут на демо-часах, и движения сдвигаются на сиде, а не на копии.** Пять
    серий, пять концов, пять сдвигов (`:221-238`); движения сдвигаются до первого чтения именно
    потому, что журнал движения копируется при первом обращении, и сдвиг копии оставил бы две правды
    об одном журнале (`:228-233`, аккумулятор `:1583-1591`). Тоже свойство мока.
13. **Адрес хранения — составная строка, и её формат продублирован в трёх местах.**
    `"Rack: X | Row: Y | Cell: Z\nNotes: …"`: четыре регулярки и разбор в моке (`:649-678`), вторая
    реализация в карточке партии (сборка `useWarehouseBatch.ts:253-259`), третья — на странице
    создания обрезка (`useWarehouseOffcutCreate.ts:13`, `:301-306`). Справочника секторов нет.
14. **Идентификаторы домена — строки с префиксом, и у обрезка их два.** Партия `whb-NNN`
    (`frontend_vue/src/services/mocks/warehouse.ts:776`), движение `whm-NNN` (`:1340`), нехватка
    `whd-NNN` (`:1690`, `:1737`), а обрезок в сидах — `who-NNN`, тогда как созданный получает
    `offcut-NNN` (`:912`). Счётчики выводятся из длины хранилища (`:240-243`), то есть после
    удаления следующий id столкнётся с существующим — §19 соглашений.
15. **Порядок веток разбора мока — часть контракта в трёх местах.** `/stock/:id/cost` разбирается
    раньше `/stock/:id` (`frontend_vue/src/services/mocks/index.ts:638` против `:645`),
    `/offcuts/offers` — раньше `/offcuts/:id` (`:726` против `:730`, с объяснением `:724-725`),
    `/movements/:id/audit` — раньше `/movements/:id` (`:745` против `:750`, объяснение `:744`). У
    остальных трёх ресурсов аудит стоит **после** карточки и достижим только потому, что регулярка
    карточки требует конца строки (`:653`, `:688`, `:739`, `:807`). Для сервера правило другое и
    оно в §18 соглашений: с одним маршрутом `/{id}` порядок обратный по построению, и вложенные пути
    обязаны быть объявлены раньше.
16. **Экран списка помнит фильтры в `localStorage`, а сервер об этом не знает.** Ключи вида
    `warehouse_stock_prefs` (`views/admin/warehouse/WarehousePage.vue:225-227`), с проверкой формата
    сохранённой единицы при чтении (`:360`). Ни один из них на сервер не уходит.
17. **Создание движения убрано из интерфейса списка, но осталось на карточке партии.** В
    `useWarehouse` три пометки `DEPRECATED` про модал создания движения (`useWarehouse.ts:44`,
    `:47`, `:659`) и одна в странице (`views/admin/warehouse/WarehousePage.vue:32`), а сам
    `CreateMovementModal.vue` жив и подключён к карточке партии
    (`views/admin/warehouse/WarehouseBatchCard.vue:21`, `:1582`).
18. **`DELETE /api/warehouse/movements/:movementId` существует в моке и не существует в клиенте.**
    Ветка есть (`frontend_vue/src/services/mocks/index.ts:1634-1638`, функция
    `frontend_vue/src/services/mocks/warehouse.ts:1522-1526`), а в `warehouseService.ts` такой
    функции нет — то есть в инвентарь эндпоинтов домена этот путь не попал и раздела выше у него
    нет. Он одна из пяти «сирот» замера К2 (см.
    [`contract-sync-plan.md`](../../plans/api/contract-sync-plan.md), раздел «Линзы контракта»).
    Удаление движения — это удаление факта, изменившего остаток; что должно происходить с партией,
    не сказано нигде. **Раздела здесь нет намеренно**: контракт описывает то, что зовёт код, а не то,
    на что мок умеет ответить.
19. **Обрезок и партия — не одно и то же, и «остаток» у них разный по природе.** У партии остаток —
    число, которое уменьшают движения; у куска остатка нет вовсе, есть статус
    (`frontend_vue/src/services/mocks/warehouse.ts:343-355`). Поэтому у партии FIFO вычитает чужой
    хват из количества, а у куска вычитать нечего — он один и делится только резкой (`:1000-1011`).

---

## Клиент написан, UI нет

Шесть эндпоинтов домена имеют функцию клиента и ни одного экрана. Проверка на каждый —
`grep -rn '<имя>' frontend_vue/src --include=*.ts --include=*.vue` даёт только объявление.

| метод и путь | функция клиента | почему живёт |
|---|---|---|
| `POST /api/warehouse/deficit` | `createDeficitItem` (`services/warehouseService.ts:264`) | записи дефицита рождает не эндпоинт, а внутрипроцессная `recordShortage` (`services/mocks/warehouse.ts:1782-1832`) |
| `GET /api/warehouse/stock/:productId/audit` | `getStockAudit` (`services/warehouseService.ts:347`) | журнал приходит полем ответа карточки (`useWarehouseStockCard.ts:132`) |
| `GET /api/warehouse/offcuts/:offcutId/audit` | `getOffcutAudit` (`services/warehouseService.ts:367`) | то же (`useWarehouseOffcutCard.ts:215`) |
| `GET /api/warehouse/movements/:movementId/audit` | `getMovementAudit` (`services/warehouseService.ts:377`) | то же (`useWarehouseMovementCard.ts:38`) |
| `GET /api/warehouse/deficit/:deficitId/audit` | `getDeficitAudit` (`services/warehouseService.ts:387`) | то же (`useWarehouseDeficitCard.ts:72`) |
| `GET /api/warehouse/batches/offers` | `getBatchOffers` (`services/warehouseService.ts`) | вызывающим станет модал выбора партии строки заказа, задача 9 плана `metal-trader-stage1-plan.md` — его ещё нет |

Первые пять строк стоят в реестре прежнего контракта
(`roo_code/roo-context/03-api-contract.md:3037-3041`, правило реестра — `:3024-3025`), и правило
снятия оттуда остаётся в силе: появился UI — строка уходит, а у эндпоинта проставляется конкретный
вызывающий. Парные `delete*AuditEntry` **вызываются** из карточек — то есть у четырёх журналов из
пяти удаление работает, а отдельная загрузка осталась вторым путём к тем же данным.

Седьмой случай того же класса, но с другой стороны: `DELETE /api/warehouse/movements/:movementId` —
ветка мока без функции клиента (правило домена 18).

---

## Чего в домене нет

Ничего не вычеркнуто молча: строка на каждое утверждение прежнего
[`03-api-contract.md`](../03-api-contract.md), снятое или исправленное, с доказательством. Диапазон
домена там — строки 1273-1880; заголовков вида `### <МЕТОД> /api/...` в нём **14**, а различных
эндпоинтов **13** (`DELETE /api/warehouse/batches/:id/audit/:entryId` описан дважды, на
`roo_code/roo-context/03-api-contract.md:1412` и `:1849`); проверка —
`sed -n '1273,1880p' roo_code/roo-context/03-api-contract.md | grep -cE '^### (GET|POST|PUT|PATCH|DELETE) /api'`
→ 14.

| было описано | чем доказано отсутствие или неверность |
|---|---|
| «Все ответы обёрнуты в `ApiResponse<T>`» (`03-api-contract.md:1319`) | форм тела три, а не одна, и выгрузка этого домена едет **голой строкой** (§1 соглашений, `services/warehouseService.ts:285`) |
| каталог кодов домена из восьми кодов (`03-api-contract.md:1308-1315`) | кодов **22**, и восьмёрка не подмножество: `VALIDATION_ERROR` и `NOT_FOUND` — коды ядра (§2 соглашений), и склад не бросает ни того, ни другого нигде: единственный пока роут домена, список партий, не ищет сущность по `id` и не проверяет бизнес-правило; остальные шесть верны |
| `BatchStatus` — десять значений (`03-api-contract.md:1281`) | в типе **одиннадцать**: нет `converted_to_offcuts` (`types/warehouse.ts:21-32`) |
| пример ответа партии без `marginPercent` и без пяти полей закупочного следа (`03-api-contract.md:1343-1379`) | поля объявлены и приходят: `marginPercent` (`types/warehouse.ts:120`) и `receivedQuantity`/`receivedUnitId`/`receivedUnitPrice`/`receivedCurrencyId`/`purchaseToWarehouseRate` (`:126-137`) |
| `unitPrice` и `totalCost` числами в примере (`03-api-contract.md:1360-1361`) | оба `number \| null` (`types/warehouse.ts:99`, `:101`), и `null` значит «никто не назвал цену» (§14 соглашений) |
| «Last-write-wins» у PATCH партии (`03-api-contract.md:1404`) | кодом не выражено ничем: ни `If-Match`, ни версии в `WarehouseBatch` нет, и клиент домена не шлёт ни одного заголовка (§11 соглашений). Утверждение верно как описание последствия и неверно как описание механизма |
| «сервер удаляет все движения и обрезки, привязанные к партии» (`03-api-contract.md:1410`) | мок не удаляет ничего, кроме самой партии (`services/mocks/warehouse.ts:935`, БАГ-11) — но схема каскад **требует** четырьмя FK (`warehouse/shared/models.py:114-119`, `:142-147`, `:153-157`, `:240-245`), поэтому утверждение не снято, а перенесено в обязанности сервера раздела `DELETE /api/warehouse/batches/:batchId` со ссылкой на схему как на старший источник |
| «Клиент показывает предупреждение о количестве удаляемых связанных записей» (`03-api-contract.md:1410`) | **подтверждено, не снято**: модал печатает оба числа (`views/admin/warehouse/WarehouseBatchCard.vue:1544`, `:1545`, ключи `i18n/admin/warehouse.ts:430-432`). Аудит домена утверждал обратное — поправка внесена здесь |
| пример записи аудита без поля `id` (`03-api-contract.md:1836-1842`) | `id` обязателен (`types/warehouse.ts:566`) и адресация по нему единственная (§9 соглашений); без него парный `DELETE` не работает |
| `timestamp` записи аудита — локальный формат `dd.mm.yyyy hh:mm` (`03-api-contract.md:1847`) | в типе и в сидах ISO-строка (`types/warehouse.ts:567`, сиды `frontend_vue/src/mocks/warehouse-stock.ts`); формат вывода принадлежит клиенту (§14 соглашений) |
| перечень `referenceType` из пяти значений (`03-api-contract.md:1531`) | домен заказов пишет туда четыре других значения, и ни одно из них склад не узнаёт (БАГ-13); на схеме перечень открыт (`warehouse/shared/models.py:130`) |
| payload резки без `sourcePieces` (`03-api-contract.md:1739-1757`) | поле объявлено и обязательно для штучной партии (`types/warehouse.ts:469-474`); `grep -c sourcePieces roo_code/roo-context/03-api-contract.md` → 0 |
| таблица отказов резки из девяти кодов (`03-api-contract.md:1802-1812`) | отказов **десять**: нет `CUTTING_SOURCE_PIECES_INVALID` (`domain/cutting.ts:57`); `grep -c CUTTING_SOURCE_PIECES_INVALID roo_code/roo-context/03-api-contract.md` → 0 |
| «Отказы `BATCH_NOT_FOUND`, `OFFCUT_DIMENSION_MISSING`, `OFFCUT_PIECES_NOT_INTEGER`, `INSUFFICIENT_QUANTITY` — те же» у ручного создания обрезка (`03-api-contract.md:1820-1822`) | их пять: пропущен `BATCH_UNIT_NOT_SUPPORTED`, который бросает тот же резолвер (`services/mocks/warehouse.ts:1021`, код — `domain/cutting.ts:53`) |
| таблица фича-флагов из одной строки — только `adminWarehouse` (`03-api-contract.md:1868-1870`) | флагов **три**: `adminWarehouse` на восьми роутах, `warehouseCutting` и `warehouseMap` по одному (`router/index.ts:294`, `:300`) |
| перечень реализации: композаблы `useWarehouseOffcutsAndDeficit.ts`, `useWarehouseStock.ts` и вьюхи `StockCardPage.vue`, `DeficitCardPage.vue` (`03-api-contract.md:1873-1879`) | ни одного из четырёх файлов не существует; складских композаблов десять, вьюх одиннадцать (`ls frontend_vue/src/composables \| grep -i warehouse`, `ls frontend_vue/src/views/admin/warehouse`) |
| «Карточка движения — data-only» (`03-api-contract.md:1333`) | **подтверждено**: у `useWarehouseMovementCard` нет ни формы, ни `save`, ни `discard` (`:9-56`). Аудит домена ссылался на `:1327`, где стоит другая строка — поправка внесена здесь |
| общие правила: конверт, коды ядра, `PATCH`/`PUT`, мультиарендность, заголовки, права и флаги, аудит-лог, уведомления, идемпотентность, `TranslatedString`, пагинация, деньги и валюта, Save UX, файлы, производные значения, форма `id` | перенесены в [`00-conventions.md`](00-conventions.md) (§1-§19) — правило двух и более доменов в доменном файле не дублируется (§20) |

---

## Пробелы аудита — состояние

Каждый пробел из [аудита](../../plans/api/audit/warehouse.md) закрыт выше или помечен «осталось».
«Осталось» здесь значит одно: ответа нет ни в коде фронта, ни на сервере, и назначать его контракт
не вправе — строка стоит в
[`audit/00-решения-владельца.md`](../../plans/api/audit/00-решения-владельца.md), и у домена
`warehouse` таких строк **девять**.

| пробел аудита | где закрыт |
|---|---|
| у 24 из 37 путей раздела в прежнем контракте не было вовсе: все шесть путей остатка, все семь нехватки, выгрузка, карточки движения и обрезка, четыре журнала из пяти, `POST /api/warehouse/batches`, `PATCH` обрезка (был одной фразой прозой, `03-api-contract.md:1576`) | 37 разделов выше, по разделу на путь |
| каскад при удалении партии описан тремя источниками по-разному | раздел `DELETE /api/warehouse/batches/:batchId`, графа обязанностей; строка в «Чего в домене нет» |
| правила пяти складских журналов повторялись бы пять раз | сказаны один раз в разделе `DELETE /api/warehouse/offcuts/:offcutId/audit/:entryId` и вынесены в §9 соглашений |
| чтения журналов и агрегатов отвечают пустым массивом там, где удаления бросают | БАГ-06, назван в пяти разделах чтения; чтение агрегатов партии исправлено при её реализации — раздел `GET /api/warehouse/batches/:batchId/aggregates` |
| `categoryIds` уходит в query движений и дефицита и не фильтрует | БАГ-20, назван в обоих разделах |
| у выгрузки форму ответа не задаёт никто | раздел `GET /api/warehouse/export/:tab`, четыре обязанности сервера |
| двенадцать сортируемых колонок не сортируют | БАГ-03, назван в четырёх списочных разделах с перечнем поддержанных ключей |
| три эндпоинта получают ключи, которых нет в их payload | БАГ-10, назван в трёх разделах с точным счётом объявленных и уезжающих ключей |
| списки обрезков и дефицита отдают запись целиком вместо списочной | БАГ-16, назван в обоих разделах; контракт задаёт тип |
| поля `unitPrice`/`currency` payload движения не шлёт никто | БАГ-22, раздел `POST /api/warehouse/movements` |
| журнал приходит дважды — полем сущности и своим эндпоинтом | сказано в каждом из пяти разделов чтения журнала; реестр — «Клиент написан, UI нет» |
| у шести эндпоинтов написан клиент и нет экрана | раздел «Клиент написан, UI нет», шесть строк |
| `DELETE /api/warehouse/movements/:id` есть в моке и нет в клиенте | правило домена 18, с объяснением, почему раздела нет |
| девятнадцать правил домена аудита | раздел «Правила домена», пункты 1-19 один к одному |
| девять граф «Обязанностей сервера» | раздел «Обязанности сервера», графы 1-9, каждая непуста |
| **решено 2026-09-07 (П20, П26, П34)** · размер страницы принадлежит коду, сервер его не назначает (П20); ширина реза — **настройка арендатора** (П34), владение описано в [`settings.md`](settings.md); единица по умолчанию остаётся в коде, но одним источником вместо восьми (`'uom-kg'` в четырёх местах, `'uom-pcs'` в четырёх) — П26. Обе половины «осталось» закрыты, вопросов владельцу по строке не осталось; работа по коду | графа 1; [§13](00-conventions.md), [`settings.md`](settings.md) |
| **решено 2026-09-07 (П19)** · выводится из настроек, отдельной настройки не заводится. Четыре копии вычисления (`mocks/warehouse.ts:74-76`, `useWarehouseBatchCreate.ts:29-31`, `:42`, литерал `'EUR'` в `useWarehouseBatch.ts:120`) — работа по коду | графа 1; [§14](00-conventions.md) |
| **решено 2026-09-09 (П51, П55)** · **партия просрочена** становится новым типом уведомления; исчерпание остатка ложится на существующий `stock_deficit` и помечается флагом тревоги, когда нехватка под подтверждённый заказ; списание, резка и движения уведомлений не рождают | графа 2; [§10.1](00-conventions.md), [§10.4](00-conventions.md) |
| **решено 2026-09-08 (П36)** · пишет каждая операция, меняющая любое свойство — сегодня не пишет ни одна: `auditLog: []` у создания партии (`mocks/warehouse.ts:780`), обрезка (`:940`), движения (`:1248`) и нехватки (`:1704`, `:1754`), а четыре `mockPatch*` журнала не касаются. Автор — `user_id` плюс замороженный снимок имени, схема это умеет (`warehouse/shared/models.py:303-309`). Хранение: **одна общая таблица** `audit_entries` с `entity_type` и `entity_id` (П38) — все пять складских журналов ложатся в неё, отдельных таблиц под них не заводится, а `stock_audit_entries` сливается туда же | графа 3; [§9](00-conventions.md) |
| **решено 2026-09-07 (П26)** · перечень остаётся в коде, но **одним источником** вместо копий: сегодня единица по умолчанию задана `'uom-kg'` в четырёх местах и `'uom-pcs'` в четырёх других. Сведение копий — работа по коду | графа 5, пункт 1 (БАГ-15) |
| **снято 2026-09-10 (П23)** · незачем: колонка удаляется вместе с отказом от конверсии валют — курса в системе нет нигде | графа 5, пункт 3; [§14](00-conventions.md) |
| **решено 2026-09-10 (П26, П65 а)** · правилами пересчёта владеет код, сервер их валидирует; карта склада — просто картинка, значит адрес хранения партии с ней структурно не связан и сверять адрес по карте сервер не обязан (вторая половина — чтение контракта, не слово владельца) | графа 5, пункты 2 и 4; [§25](00-conventions.md), [§14](00-conventions.md) |
| **решено 2026-09-07** · права на создание партии, резку и движение — обычные элементы CRUD-матрицы по надобности роли (П2, П7); удаление записи журнала — **только владелец** (П8). **Решено 2026-09-07 (П18)** · себестоимость партии сервер **вырезает и присылает цену продажи посчитанной**. Причина выбора: неизвестно, нужна ли кладовщику себестоимость и надо ли её от него прятать, поэтому форма ответа обязана выдержать оба случая. По полям это значит: `sellingPrice` завести в ответе — сегодня его на проводе нет, это клиентский `computed` (`views/admin/warehouse/WarehouseBatchCard.vue:66-70`); вырезать три поля — `unitPrice` (`types/warehouse.ts:99`), `totalCost` (`:100-101`, это `quantity × unitPrice`) и `marginPercent` (`:120`), последнее по правилу полноты вырезания, иначе себестоимость получают делением; `totalSellingValue` не заводить — он выводится из `sellingPrice` и `quantity`. Экран это не ломает: случай «цены нет» уже предусмотрен, поле показывает прочерк (`WarehouseBatchCard.vue:64`, `:65`). Страница при этом обязана не рисовать колонок себестоимости такому пользователю ([§6.7](00-conventions.md)) | графа 7; [§6.6](00-conventions.md), [§6.10](00-conventions.md) |
| **решено 2026-09-09 (П43)** · склад назван атомарным поимённо: Save карточки партии применяется целиком либо не применяется вовсе. Сегодня это `patchBatch()` и следом `createMovement()` двумя запросами без общей границы (`useWarehouseBatch.ts:266`, `:267`), а провал второго заглушён | графа 8; [§15](00-conventions.md) |
| **осталось** · какие колонки в каждой из пяти выгрузок | раздел `GET /api/warehouse/export/:tab`, обязанность 4; ответа нет ни в моке, ни на сервере |
| **осталось** · что делать с `purchaseOrderId`, который правится, но задаётся негде | раздел `PATCH /api/warehouse/deficit/:deficitId`, обязанность 1; модуля закупочных заказов в проекте нет |
| **осталось** · как выразить на проводе `exceptLine` и `claimed`, которых HTTP-вызывающий передать не может | раздел `GET /api/warehouse/stock/:productId/cost`, обязанность 2 |
| **осталось** · какие значения верны для ручного создания нехватки, где мок ставит пять констант плюс выведенное `deficitAmount` | раздел `POST /api/warehouse/deficit`, обязанность 1 (БАГ-26) |
| **осталось** · какой источник главнее для `status` куска: клиентский PATCH или серверное правило по типу движения | раздел `PATCH /api/warehouse/offcuts/:offcutId`, обязанность 2 |
| **осталось** · что происходит с партией при удалении обрезка, чей материал уже списан движением | раздел `DELETE /api/warehouse/offcuts/:offcutId`, обязанность 1 (БАГ-19) |
| **осталось** · кто владеет перечнем `referenceType` и какой из двух словарей главный | раздел `POST /api/warehouse/movements` (БАГ-13) |
| **осталось** · снимок ли `supplierName` на партии и `productName` на нехватке, или join | разделы `GET /api/warehouse/batches/:batchId` и `GET /api/warehouse/deficit` (БАГ-08, БАГ-24) |
| **осталось** · что источник истины для четырёх чужих полей, правимых через `PATCH /api/warehouse/stock/:productId` | раздел `PATCH /api/warehouse/stock/:productId` |

Первые девять «осталось» — это ровно девять строк домена в
[`00-решения-владельца.md`](../../plans/api/audit/00-решения-владельца.md); остальные вынесены
контрактом дополнительно, потому что при письме обнаружились там, где аудит вопрос не задал.

Находки про код домена — [`contract-sync-warehouse-bugs.md`](../../plans/bugs/contract-sync-warehouse-bugs.md),
БАГ-01…БАГ-28. Код этой работой не тронут.


---

## Согласованные правила после опросника 2026-09-17

**Статус:** спроектировано — перенос подтверждённых требований владельца, не отчёт о реализации.
Для будущей реализации правила ниже имеют приоритет над прежними вариантами «осталось» и
противоречащим демонстрационным поведением этого файла. Описания существующих запросов выше
остаются снимком реализации; изменение форм, миграций и клиентских действий выполняется отдельной
задачей по этим решениям. Новые маршруты в этом дополнении не выдумываются.

Источник: [заполненный опросник](../../plans/general/вопросы-владельцу-после-сверки-2026-09-17.md) и
[решения П76–П129](../../plans/api/audit/00-решения-владельца.md#p-76).

| Решение | Обязанность домена и зависимых операций |
|---|---|
| [П80](../../plans/api/audit/00-решения-владельца.md#p-80) | При единственном часовом поясе страны компании он выбирается автоматически; при нескольких пользователь уточняет пояс. Выбранный пояс всегда можно изменить в настройках компании. Интерфейс обязан объяснять его влияние на границы суток и месяцев, фильтры по датам, отчётные периоды и зависимые сроки. Пояс компании не следует за поездками сотрудника; сезонные переходы обрабатываются правилами выбранного пояса, а не фиксированным смещением. |
| [П82](../../plans/api/audit/00-решения-владельца.md#p-82) | Роль кладовщика по умолчанию не получает доступ к себестоимости партии. Владелец может отдельно разрешить его через общую матрицу. При отсутствии права действует вырезание данных по П18. |
| [П94](../../plans/api/audit/00-решения-владельца.md#p-94) | Средняя закупочная цена и средняя цена продажи рассчитываются и отображаются отдельно для каждой валюты. Операции в другой валюте не отбрасываются из показателей и не складываются с ней одним числом; пересчёт курсов по П23 не вводится. Копии средних обновляются по П72. |
| [П95](../../plans/api/audit/00-решения-владельца.md#p-95) | Поставщика с запросами цен, партиями или счетами архивируют: он исчезает из выбора для новых операций, но карточка, имя, реквизиты и исторические связи остаются читаемыми по правам. История запросов цен, происхождение партий и финансовые связи не удаляются каскадом. |
| [П96](../../plans/api/audit/00-решения-владельца.md#p-96) | Поставщик получает признак возможности закрыть нехватку только при наличии связи с конкретным товаром в нехватке. Принадлежности к категории или старого предложения цены самой по себе недостаточно. Это правило отметки и фильтра поставщиков; подбор получателей BCC по категориям из ТЗ 04.2 остаётся отдельным правилом. |
| [П104](../../plans/api/audit/00-решения-владельца.md#p-104) | Создание заказа сохраняет все введённые данные целиком либо не создаёт заказ. Сбой позиции, услуги или привязки файла не оставляет видимый частичный заказ. П43 распространяется на первое сохранение; непривязанные загрузки обрабатываются отдельно по П31. |
| [П111](../../plans/api/audit/00-решения-владельца.md#p-111) | Ошибочную карточку обрезка, уже участвовавшего в расходе, убирают из работы архивированием. Движения и факт расхода сохраняются, остаток от архивирования не увеличивается. Исправление самого расхода — отдельная операция. |
| [П112](../../plans/api/audit/00-решения-владельца.md#p-112) | Повтор номера партии внутри одной компании запрещён, в том числе для партий разных поставщиков. Между разными компаниями одинаковый номер возможен. Это независимое правило от защиты случайного повтора запроса. |
| [П113](../../plans/api/audit/00-решения-владельца.md#p-113) | Исходное складское движение сохраняется. Ошибка исправляется обратным или корректирующим движением с согласованным пересчётом остатка и историей автора исправления. Простое удаление факта движения не является выбранным способом исправления. |
| [П114](../../plans/api/audit/00-решения-владельца.md#p-114) | Когда снижение минимального запаса устраняет нехватку, автоматически закрывается только созданная порогом запись, ещё не взятая в закупку. Уже начатая закупочная работа и нехватка конкретного заказа автоматически этим действием не закрываются. Это подтверждённая граница обратного пересчёта П57. |
| [П115](../../plans/api/audit/00-решения-владельца.md#p-115) | После окончания срока бронь автоматически снимается, металл возвращается в доступный остаток. Факт освобождения отражается в истории, состояние обеспечения заказа пересчитывается. Сохранение просроченной блокирующей брони до ручного действия не выбрано. |
| [П116](../../plans/api/audit/00-решения-владельца.md#p-116) | По умолчанию предупреждать за один рабочий день до окончания брони; интервал предупреждения настраивается. При окончании в понедельник предупреждение приходится на пятницу. Длительность самой брони по П52 остаётся отдельной настройкой. |
| [П117](../../plans/api/audit/00-решения-владельца.md#p-117) | «Партии на исходе» в П55 означает, что заканчивается количество: условие определяется нехваткой относительно минимального запаса. Это не приближение срока годности и не истечение брони. Используется смысл уже существующего события нехватки; новый тип уведомления только ради этой формулировки не нужен. |
| [П120](../../plans/api/audit/00-решения-владельца.md#p-120) | На текущем этапе показывать возраст запасов без оценочных порогов «проблемный» или «критический». Пороги 90/180 дней из варианта Б не приняты. Условия срока годности и нехватки остаются самостоятельными действующими сигналами. |
| [П122](../../plans/api/audit/00-решения-владельца.md#p-122) | Показывать число ошибок и обработанных заказов без качественной оценки и порогов. Выбор доли ошибок или абсолютного числа как критерия плохой работы не сделан и сейчас не требуется. |
| [П123](../../plans/api/audit/00-решения-владельца.md#p-123) | В отчёте о прибыли с выручкой по П69 сопоставляются себестоимость отгруженного товара и расходы, относящиеся к этому периоду. Даты оплат не подменяют признание выручки или расходов. Источники и отнесение расходов к периоду нужно обеспечить при реализации; отчёт не объявляется готовым из одной таблицы оплат. |
| [П126](../../plans/api/audit/00-решения-владельца.md#p-126) | Тревога остаётся на главной, пока сохраняется её причина, независимо от даты появления. Полночь и начало нового месяца её не скрывают. Устранённая проблема исчезает из активных тревог, но история уведомлений сохраняется по П61. |
| [П127](../../plans/api/audit/00-решения-владельца.md#p-127) | Выгрузки поставщиков и пяти складских списков используют фиксированный полный набор колонок соответствующего списка, независимо от скрытия колонок на экране. Состав и порядок — таблица варианта А в В051. Выгружаются все подходящие строки, а не одна страница; недоступные поля исключаются, единицы и валюты указываются, разные валюты не суммируются. |

## Возвраты между месяцами — решение 2026-09-18

**Статус: спроектировано.** [П130](../../plans/api/audit/00-решения-владельца.md#p-130)
уточняет П69/П123: возврат уменьшает выручку месяца исходной отгрузки. При отгрузке
в сентябре и возврате в октябре пересчитывается сентябрь; октябрьская выручка этим
возвратом не уменьшается. Дата создания заказа не заменяет дату отгрузки.
Границы периода остаются в часовом поясе компании по П62/П80.

Для реализации нужны связь возврата с исходной отгрузкой и согласованный пересчёт
периода у потребителей выручки. Приёмка: 4 единицы по 100 отгружены в сентябре,
1 возвращена в октябре — сентябрь меняется с 400 на 300, вклад в октябрь остаётся 0;
полный возврат обнуляет вклад этой отгрузки в сентябрь. Даты денежных платежей
и возвратов денег этим решением не переопределяются. Старое наблюдение о расчёте
по createdAt заказа не является требованием будущей реализации.
