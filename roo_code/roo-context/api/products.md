# Products

Каталог товаров: постраничный список, лёгкий справочник имён, карточка, создание, правка,
удаление и удаление записи журнала товара. **Семь эндпоинтов**, все в пространстве
`/api/products`.

**Общие соглашения — [`00-conventions.md`](00-conventions.md), и здесь они не повторяются.**
Конверт ответа и разбор ошибки — §1; каталог кодов ядра и правило «отказ несёт код, а не
текст» — §2; `PATCH` против `PUT` — §3; мультиарендность — §4; заголовки и «где лежит
токен» — §5; два механизма прав и заглушка `check_permission` — §6; фича-флаги как тариф — §7;
кастомные поля — §8; аудит-лог девяти сущностей и адресация записи по `id` — §9; уведомления —
§10; идемпотентность и last-write-wins — §11; `TranslatedString` и три помощника — §12;
пагинация, `total` и поведение без `sortBy` — §13; даты, деньги, единицы, валюта — §14;
clean-slate против quick-action — §15; производные значения — §17; чем мок отличается от
обязанностей сервера — §18; форма `id` — §19. Ниже — только то, что живёт в этом домене.

**Источник истины — по эндпоинту, а не по домену.** Модуль бэкенда сегодня даёт четыре роута:
`@router.get("", …)` — постраничный список (`backend/app/modules/products/features/list_products/action.py:30`),
`@router.get("/list", …)` — справочник (там же, `:55`),
`@router.post("", …)` (`backend/app/modules/products/features/create_product/action.py:24`) и
`@router.get("/{product_id}", …)` (`backend/app/modules/products/features/get_product_detail/action.py:29`),
все четыре подключены в `backend/app/main.py`, и оба списочных пути объявлены раньше
`{product_id}` (иначе UUID-типизация последнего перехватила бы путь раньше, чем он дойдёт до
обработчика). Значит формы `GET /api/products`, `GET /api/products/list`, `POST /api/products` и
`GET /api/products/:id` ниже сняты **со схем сервера**, а расхождение фронта с ними названо
находкой; остальные три описаны по клиенту и моку. Строка `Бэкенд:` стоит у каждого раздела — файл со строкой или слово «не реализован». Метки
`Статус: спроектировано` в домене нет ни одной: у всех семи эндпоинтов есть вызывающий код
(`services/productsService.ts:21`, `:25`, `:58`, `:114`, `:120`, `:124`, `:128`).

Схема при этом заведена целиком и опережает эндпоинты: модуль создаёт четыре таблицы —
`categories`, `category_fields`, `products`, `product_field_values`
(`backend/app/modules/products/shared/models.py:17`, `:62`, `:99`, `:189`; миграция
`backend/alembic/versions/25245d4bf874_phase_3_categories_products.py:27`, `:42`, `:57`, `:73`), —
плюс две доработки: валюта и UoM
(`backend/alembic/versions/bbd27a3881a5_phase_14_add_currency_uom_fk_to_products.py:27-47`) и
разделение UoM на три с формулами пересчёта
(`backend/alembic/versions/a1b2c3d4e5f6_phase_15_product_uom_restructure.py:31-82`).

**Регистр полей: сервер говорит `snake_case` без единого алиаса, клиент — `camelCase`, и моста
между ними нет.** Серверные схемы —
`backend/app/modules/products/features/create_product/schemas.py:8-31` и
`backend/app/modules/products/features/get_product_detail/schemas.py:25-54`; клиент шлёт и читает
camelCase (`services/productsService.ts:49-58`, `:86-111`, тип — `types/product.ts:90-158`).
Соседний модуль ту же задачу решил алиасами (`backend/app/modules/settings/features/crud/schemas.py:155`,
`:157`, `:169` — `Field(alias="formulaType")`), products — нет. Следствий два, и оба тихие: тело
`POST` теряет все camelCase-ключи как `extra` (модель без `extra="forbid"`, БАГ-11), а карточка
против живого сервера не открывается вовсе (БАГ-07). Чем это закрывать — алиасами на бэкенде или
слоем преобразования на клиенте — контракт **не назначает**: строка в
[`audit/00-решения-владельца.md`](../../plans/api/audit/00-решения-владельца.md), раздел
`products`.

Потребители: [`services/productsService.ts`](../../../frontend_vue/src/services/productsService.ts) —
единственный клиентский слой домена (126 строк, семь функций);
[`composables/useProducts.ts`](../../../frontend_vue/src/composables/useProducts.ts) — список
(`:27-43` чтение, `:45-58` удаление);
[`composables/useProductCard.ts`](../../../frontend_vue/src/composables/useProductCard.ts) —
карточка (`:167-227` чтение, `:229-264` Save);
[`composables/useProductNames.ts`](../../../frontend_vue/src/composables/useProductNames.ts) —
справочник имён на сессию; экраны — `views/admin/products/ProductsPage.vue` и
`views/admin/products/ProductCardPage.vue`. Реестра «клиент написан, UI нет» у домена нет: у
каждого из семи эндпоинтов есть экран-потребитель, а `GET /api/products/list` зовут ещё пять
складских экранов через `useProductNames` (`grep -rln "useProductNames" frontend_vue/src/views` →
пять файлов).

Товар — **адресат чужих данных больше, чем источник своих**: `avgCostPrice` и `avgSalePrice`
приходят регистрацией из склада и заказов (`services/mocks/warehouse.ts:1492`,
`services/mocks/orders.ts:1430`), уведомление о дефиците рождает склад (`services/mocks/warehouse.ts:1825`),
а определения кастомных полей — категория (§8 соглашений). Отсюда объём раздела «Обязанности
сервера»: почти всё, что сервер обязан делать с товаром, во фронтенде не видно.

---

## Каталог кодов ошибок домена

| код | статус | эндпоинт | где объявлен |
|---|---|---|---|
| `NOT_FOUND` | 404 | `GET /api/products/:id` | `backend/app/modules/products/features/get_product_detail/domain.py:56`, код из `backend/app/core/exceptions.py:13-20` |
| `VALIDATION_ERROR` | 422 | `POST /api/products` | `backend/app/modules/products/features/create_product/domain.py:30-31`, код из `backend/app/core/exceptions.py:23-27` |
| `PRODUCT_NOT_FOUND` | — | `DELETE /api/products/:id`, `DELETE /api/products/:id/audit/:id` | только мок: `services/mocks/products.ts:14298`, `:14308` |
| `PRODUCT_IN_USE` | — | `DELETE /api/products/:id` | только мок: `services/mocks/products.ts:14301` |
| `AUDIT_ENTRY_NOT_FOUND` | — | `DELETE /api/products/:id/audit/:id` | только мок: `services/mocks/products.ts:14333` |

Прочие коды ядра (`UNAUTHORIZED`, `FORBIDDEN`, `CONFLICT` — `backend/app/core/exceptions.py:30-48`)
домен не бросает ни разу: `grep -rn "UNAUTHORIZED\|FORBIDDEN\|CONFLICT" backend/app/modules/products`
пуст.

Четыре свойства этого каталога — наблюдения, и каждое значимо для сервера:

- **Два кода из пяти есть только у сервера, три — только у мока, и пересечения нет ни одного.**
  Значит путь ошибки, который сервер уже реализовал, в демо не воспроизводится (§18 соглашений), а
  три мок-кода серверу ещё предстоит объявить.
- **`NOT_FOUND` — подстрока `PRODUCT_NOT_FOUND` и `AUDIT_ENTRY_NOT_FOUND`.** Правило §2 соглашений
  требует обратного, и нарушено оно именно тем, что мок назвал свои коды длиннее серверного. В
  самом домене сравнение идёт по равенству (`composables/useProducts.ts:51-52`), поэтому сегодня
  это ловушка для следующего вызывающего, а не живой отказ — БАГ-15.
- **Мок кладёт код в `message`, а не в `code`.** `throw new Error(result.code ?? 'PRODUCT_NOT_FOUND')`
  (`services/mocks/index.ts:1522`), и клиент читает `e.message` (`composables/useProducts.ts:51-52`);
  у настоящего `ApiRequestError` код лежит в поле `code` (`types/api.ts:28-31`, заполнение —
  `services/api.ts:53-62`, `:117-124`) — БАГ-01.
- **До человека доходит один код из пяти.** `PRODUCT_IN_USE` → `products.toast_error_delete_in_use`
  (`i18n/admin/products.ts:73`, en `:346`, lt `:619`); остальные падают в общие тексты
  `products.toast_error_delete` (`composables/useProducts.ts:56`), `products.toast_error`
  (`composables/useProductCard.ts:260`), `msg.status_error`
  (`views/admin/products/ProductCardPage.vue:73`) и `auditLog.toast_error_delete`
  (`composables/useAuditFeed.ts:103`).

---

### GET /api/products

Постраничный список каталога. Save-режим: чтение.

Запрос — query, собирается **условно** (`services/productsService.ts:11-21`):

```ts
{
  search: string        // всегда; пустая строка = без фильтра (§13 соглашений)
  page: string          // всегда, String(page)
  pageSize: string      // всегда, String(pageSize)
  categoryIds?: string  // только если список непуст; id через запятую
  sortBy?: 'name' | 'category' | 'price'   // только если задан пользователем
  sortDir?: 'asc' | 'desc'                 // только парой с sortBy
}
```

Мок читает ровно эти пять параметров с дефолтами `page=1`, `pageSize=25`, `sortDir='asc'`
(`services/mocks/index.ts:568`). **У `sortBy` дефолта нет ни на одной стороне** — правило
домена 7. Сервер читает те же пять параметров с теми же дефолтами
(`list_products_catalog` в `action.py`); `sortBy`/`sortDir` типизированы `Literal`, поэтому
значение вне `name`/`category`/`price` и `asc`/`desc` — отказ `422` ещё до домена, а не тихое
игнорирование.

Ответ клиента/мока — `PaginatedResponse<ProductListItem>` (конверт — §13 соглашений; сбор
страницы — `services/mocks/products.ts:14022-14028`):

```ts
interface ProductListItem {
  id: string
  name: TranslatedString
  categoryId: string | null
  categoryName: TranslatedString | null
  sku: string | null
  price: number | null
  minStock: number | null
  avgCostPrice: number | null
  avgSalePrice?: number | null   // null, когда ничего не продано
  createdAt: string
  saleUomId: string | null
  warehouseUomId: string | null
  warehouseToSaleFactor: number | null
  // Мера товара (этап 1 металлотрейдера, задача 10d): без неё модалка
  // добавления строки снимала бы пустую меру, и пересчёт единиц молча не
  // делался бы. `toListItem` отдаёт их из записи товара как есть; сервер
  // получает их этапом 2 — см. `GET /api/products/:id` ниже.
  priceUomId?: string | null
  pieceLengthM?: number | null
  pieceAreaM2?: number | null
  weightPerWarehouseUnitKg?: number | null
}
```

`types/product.ts:37-88`; элемент собирает `toListItem` (`services/mocks/products.ts:13959`).
Три поля единиц есть в списке ради подписи единицы в модалах заказа
(`views/admin/products/ProductsPage.vue:158-165`, `productUnitLabel`), а `avgCostPrice` и
`avgSalePrice` — производные, которые сервер обязан считать сам (графа 9 обязанностей).
Четыре поля меры — `priceUomId`, `pieceLengthM`, `pieceAreaM2`, `weightPerWarehouseUnitKg` —
добавлены задачей 10d этапа 1: их отдаёт `toListItem`, потому что модалка добавления строки
снимает меру из того же ответа, который показывает пикер, а не вторым запросом. Сервер получает
их этапом 2 вместе с закрытием БАГ-09 (см. `GET /api/products/:id`).

**Ответ сервера** — `ProductCatalogListResponse` (`ProductCatalogItem` для каждой строки,
обе в `schemas.py` слайса) отличается от клиентского типа по составу, не только по регистру:

```ts
interface ProductCatalogItem {
  id: string
  name: string                              // не TranslatedString: колонка одна, см. раздел /list
  categoryId: string | null
  categoryName: TranslatedString | null     // из categories.name_translations, реальный join
  sku: string | null
  price: number | null
  minStock: number | null
  createdAt: string
  saleUomId: string | null
  warehouseUomId: string | null
  warehouseToSaleFactor: number | null
}
```

Полей одиннадцать, не тринадцать: `avgCostPrice` и `avgSalePrice` слайс не отдаёт — ни колонки,
ни агрегата для них нет нигде в `products.shared.models`, то же самое основание, по которому
`ProductDetailResponse` карточки не отдаёт свои пять полей (см. врезку у `GET /api/products/:id`
ниже). `name` едет плоской строкой по той же причине, что и в `/list`: `Product.name` — одна
колонка, а не JSONB.

Правила выборки — наблюдения, а не пожелания; сервер воспроизводит все три буквально
(`list_catalog`/`_catalog_query` в `repository.py`, `list_products_catalog` в `domain.py`):

- **поиск идёт по `sku` и по всем трём локалям имени сразу; описание в поиск не входит**
  (`services/mocks/products.ts:13994-14002`). У сервера то же самое сужено до одной локали —
  `Product.name` не JSONB, `ilike` идёт по `sku` и по `name` через `or_`, `description` в
  фильтре не участвует ни разу;
- **товар без категории не попадёт ни в одну выборку по категориям**: мок сравнивает
  `params.categoryIds.includes(p.categoryId ?? '')` (`:13961`), а пустая строка в списке id не
  встречается — правило домена 8. У сервера тот же эффект получен по-другому: `category_id IN
  (...)` в SQL никогда не совпадает с `NULL`, так что фильтр исключает такой товар без отдельной
  проверки;
- **без `sortBy` порядок выдачи — порядок хранилища**: весь блок сортировки под `if (params.sortBy)`
  (`:13965-13974`); `sortBy: 'category'` сортирует по **копии** имени категории внутри товара
  (`:13969-13970`) — правило домена 7. У сервера `list_catalog` не добавляет `ORDER BY` вовсе,
  когда `sort_by` не передан — не «сортировка по чему-то по умолчанию», а её полное отсутствие;
  `sortBy: 'category'` сортирует по `categories.name_translations` через `COALESCE` по локалям
  `en`/`ru`/`lt` (тот же порядок обхода локалей, что и у `_reconstruct_price_unit` в карточке) —
  ни клиент, ни мок локаль сортировки не выбирают, так что сервер решает это сам, а не по контракту.

Зовут список **четверо**, и двумя разными способами. Экран каталога — один вызывающий на три
повода: по монтированию
(`views/admin/products/ProductsPage.vue:151-155`), по `watch(filters, …, { deep: true })` со
сбросом страницы (`composables/useProducts.ts:63-71`) и по `watch([page, pageSize])` с флагом
против двойного срабатывания (`:73-79`); как справочник — трижды с `pageSize: 1000` и
`sortBy: 'name'`, тремя остальными (`views/admin/orders/AddOrderItemsModal.vue:444-447`,
`composables/useWarehouseBatchCreate.ts:289-292`,
`composables/useWarehouseOffcutCreate.ts:167-170`). Что у одной задачи три механизма — БАГ-03.

Ошибки: мок не бросает ни одной (`services/mocks/products.ts:13988-14029`), клиент кладёт текст
исключения в состояние (`composables/useProducts.ts:39`). Сервер — две, обе не из каталога домена
выше: `VALIDATION_ERROR`/422 на нечисловой элемент `categoryIds` (`_parse_category_ids` в
`domain.py`) и голый `422` от FastAPI на `sortBy`/`sortDir` вне разрешённых значений (Query
типизирован `Literal`, до домена дело не доходит).

Бэкенд: `backend/app/modules/products/features/list_products/action.py` (`list_products_catalog`,
`GET` без сегмента на том же роутере, что и `/list`) · схемы
`backend/app/modules/products/features/list_products/schemas.py`
(`ProductCatalogItem`, `ProductCatalogListResponse`) · домен и выборка
`backend/app/modules/products/features/list_products/domain.py` (`list_products_catalog`,
`MAX_PAGE_SIZE`) · `backend/app/modules/products/features/list_products/repository.py`
(`list_catalog`, `count_catalog`, `get_categories_by_ids`). Арендатор — из
`current_user.tenant_id` той же зависимостью `get_current_user`, что и у `/list` и у карточки.

Реализация: `services/productsService.ts:7-22` (`getProducts`) · мок `services/mocks/index.ts:427`

---

### GET /api/products/list

Лёгкий справочник «id + имя» на весь каталог, без параметров и без пагинации. Save-режим: чтение,
один запрос на сессию.

Запрос: параметров нет вовсе — `apiGet('/api/products/list')` без второго аргумента
(`services/productsService.ts:117-121`). Ни поиска, ни страницы, ни фильтра.

Ответ у сервера — конверт §1 с **плоским массивом в `data`, не `PaginatedResponse`**:

```ts
{ data: Array<{ id: string; name: string }> }
```

Собирается `ProductListResponse`, подклассом `ApiResponse` тем же приёмом, каким это уже сделано в
`backend/app/modules/settings/features/crud/action.py` (`SettingsListResponse`), и элементы —
`ProductListItem` (`backend/app/modules/products/features/list_products/schemas.py`). **`name` —
плоская строка, а не объект локалей**: колонка `Product.name` в модели одна
(`backend/app/modules/products/shared/models.py:98`), трёх локалей ей хранить негде. Подпись
клиента при этом объявляет форму имени структурным литералом `{ ru: string; en: string; lt: string }`
(`services/productsService.ts:117-119`) — второе написание `TranslatedString` (`types/i18n.ts:6-10`);
против живого сервера это расхождение формы, того же рода, что и в остальных разделах домена (см.
врезку «Регистр полей»). Мок собирает ответ из всего хранилища без среза
(`services/mocks/index.ts:443-446`), то есть 114 записей
(`grep -c "^    id: 'prod-" frontend_vue/src/services/mocks/products.ts` → 114). **Это
единственный ответ домена, ничем не ограниченный по размеру** — сервер тоже отдаёт весь каталог
разом, без пагинации.

Три свойства, которые сервер обязан знать:

- **путь `/list` обязан разбираться раньше `/:id`.** В моке порядок именно такой:
  `path === '/api/products'` (`services/mocks/index.ts:427`), затем `'/api/products/list'` (`:552`),
  затем регулярка карточки (`:449`). У сервера теперь тот же порядок — регистрация роутера
  `list_products` в `backend/app/main.py` идёт раньше `get_product_detail`, тем же приёмом, каким
  мок разбирает путь построчно — БАГ-08 (закрыт 2026-09-24). Общее правило — §18 соглашений;
- **справочник живёт синглтоном на сессию и не инвалидируется ничем.** Модульные `products` и
  `inflight` (`composables/useProductNames.ts:12-13`), запрос ровно один за сессию (`:25-36`),
  снимается обещание только при ошибке (`:31-33`); функции сброса нет —
  `grep -rn "inflight" frontend_vue/src` даёт один файл. Создание, переименование и удаление товара
  справочник не трогают;
- **его ждут вместе со своими данными, а не после.** Восемь складских загрузчиков зовут
  `ensureProductNames` внутри `Promise.all` (`composables/useWarehouse.ts:219`, `:245`, `:271`;
  `composables/useWarehouseBatch.ts:202`; `composables/useWarehouseOffcutCard.ts:199`;
  `composables/useWarehouseMovementCard.ts:36`; `composables/useWarehouseCutting.ts:110`, `:146`) —
  причина записана в самом файле (`composables/useProductNames.ts:15-24`).

Ошибки: ни одной. Ветка мока не бросает (`services/mocks/index.ts:441-448`), потребитель ошибку
глотает и снимает обещание, чтобы попробовать снова (`composables/useProductNames.ts:31-33`).

Бэкенд: `backend/app/modules/products/features/list_products/action.py` (`list_products`) · схемы
`backend/app/modules/products/features/list_products/schemas.py` · выборка
`backend/app/modules/products/features/list_products/repository.py` (`list_products`, сортировка
по `name`, при равенстве по `id`, фильтр по `tenant_id`)

Реализация: `services/productsService.ts:117-121` (`getProductList`) · мок
`services/mocks/index.ts:441`

---

### GET /api/products/:id

Карточка товара целиком. Сегмент `:id` — идентификатор товара. Save-режим: чтение; тот же вызов
работает кнопкой Discard (`composables/useProductCard.ts:266-268`) и после Save (`:258`).

Запрос: только путь — `apiGet(\`/api/products/${id}\`)` (`services/productsService.ts:24-26`), ни
query, ни заголовков. Сервер типизирует сегмент как `product_id: UUID`
(`backend/app/modules/products/features/get_product_detail/action.py:31`), то есть демо-идентификатор
вида `prod-001` (`services/mocks/products.ts:36`) он отвергнет валидацией пути, не дойдя до
обработчика — правило домена 2. Мок ловит путь регуляркой `/^\/api\/products\/([^/]+)$/`
(`services/mocks/index.ts:450`).

**Ответ описан по серверу — он здесь старший.** `ProductDetailResponse`, обёрнутый в `ApiResponse`
(`backend/app/modules/products/features/get_product_detail/action.py:38-41`):

```ts
{
  id: string                                  // UUID
  name: string
  sku: string | null
  description: string | null
  price: number | null
  price_unit: string | null                   // легаси-подпись "EUR/kg", см. графу 9
  price_quantity: number                      // по умолчанию 1
  currency_id: string | null
  min_stock: number | null
  purchase_uom_id: string | null
  warehouse_uom_id: string | null
  sale_uom_id: string | null
  purchase_to_warehouse_formula_type: string | null
  purchase_to_warehouse_factor: number | null
  warehouse_to_sale_formula_type: string | null
  warehouse_to_sale_factor: number | null
  category: { id: string; name: TranslatedString; level: number } | null
  field_values: Array<{ field_id: string; field_name: TranslatedString; value: string | null }>
  created_at: string                          // datetime
  updated_at: string                          // datetime
}
```

`backend/app/modules/products/features/get_product_detail/schemas.py:25-54`, вложенные схемы `:9-14`
и `:17-22`, сборка — `backend/app/modules/products/features/get_product_detail/domain.py:88-111`.

Фронт ждёт `Product` в camelCase (`types/product.ts:90-158`), и расхождений **шесть**, каждое
отдельное:

1. **регистр всех составных имён** — общая беда домена, см. врезку выше;
2. **категория**: у сервера вложенный `category` из живой выборки (`backend/app/modules/products/features/get_product_detail/schemas.py:17-22`, сборка
   `backend/app/modules/products/features/get_product_detail/domain.py:59-68`), у фронта два плоских поля `categoryId` + `categoryName`
   (`types/product.ts:93-94`) — структура разная, но тип имени теперь совпадает: `category.name`
   сервер отдаёт `TranslatedString` (`categories.name_translations`, ревизия
   `a7c1d4e90b21_categories_translated_names`), как и ждёт `categoryName: TranslatedString | null`;
   причём мок хранит имя **копией** внутри товара
   (`services/mocks/products.ts:39`) — правило домена 4 «Обязанностей»;
3. **`price_unit`** — легаси-подпись, которую сервер собирает заново из FK при каждом чтении
   (`backend/app/modules/products/features/get_product_detail/domain.py:29-47`, вызов `:77-79`), хотя колонку миграция удалила
   (`backend/alembic/versions/a1b2c3d4e5f6_phase_15_product_uom_restructure.py:99`); во фронте такого
   поля нет (`grep -c "priceUnit" frontend_vue/src/types/product.ts` → 0, есть лишь неиспользуемый
   алиас `PriceUnit` на `types/product.ts:7`);
4. **`updated_at`** сервер отдаёт (`backend/app/modules/products/features/get_product_detail/schemas.py:54`), фронт хранит только `createdAt`
   (`types/product.ts:154`);
5. **пяти полей фронта у сервера нет вовсе** — `avgCostPrice`, `avgSalePrice`, `linkedSuppliers`,
   `auditLog`, `weightPerWarehouseUnitKg` (`types/product.ts:103-104`, `:137`, `:156-157`): ни в схеме
   ответа, ни в модели (`backend/app/modules/products/shared/models.py:87-174`);
6. **элемент `field_values`** у сервера — три поля, у фронта шесть; `field_name` сервер резолвит
   настоящим именем из `category_fields.name_translations`, одним запросом по всем `field_id` через
   `in_`, ограниченным `tenant_id` вызывающего — не заглушкой (было `str(fv.field_id)` с
   комментарием «placeholder — resolve field name», БАГ-04, закрыт 2026-09-24;
   `backend/app/modules/products/features/get_product_detail/repository.py`, `get_category_fields_by_ids`;
   применение — `backend/app/modules/products/features/get_product_detail/domain.py`). Если
   определения нет в арендаторе вызывающего, `field_name` — пустой `TranslatedString`, а само
   значение из ответа не пропадает. Тип теперь совпадает с фронтом: `field_name` едет объектом
   переводов, как и ждёт `ProductFieldValue` — `{fieldId, fieldName: TranslatedString,
   fieldType, value, inherited, options?}` (`types/product.ts:9-16`); из шести расхождений
   элемента остались только состав полей (три против шести) и регистр ключей.

**Этап 1 металлотрейдера добавляет товару три поля (форма спроектирована, в коде ещё не реализована; решения П138–П149, план `metal-trader-stage1-plan.md` §3, решение Р7):**

- `priceUomId: string | null` — единица цены товара; `null` значит «как единица продажи», то есть сегодняшнее поведение. От неё берётся `priceUomId` строки заказа: цена, названная за тонну, остаётся тонной и в подписи, и в эхе;
- `pieceLengthM: number | null` — длина одного хлыста или листа, метры. Из неё считается «потребует реза» у метража, не кратного хлысту, и мера строки, когда она берётся от товара;
- `pieceAreaM2: number | null` — площадь одного листа, м², для товаров, продаваемых площадью.

**Сервер получает их этапом 2 вместе с закрытием БАГ-09** — тем же, что заводит `weightPerWarehouseUnitKg`, которого на бэкенде нет вовсе. То есть все четыре поля одного класса и одной работы: пока их нет на сервере, этап 1 живёт на моке, а форма записана здесь, чтобы вторая половина не изобреталась заново.

Практическое следствие пятого пункта: **карточка против живого бэкенда не откроется** —
`JSON.parse(JSON.stringify(data.linkedSuppliers))` на `undefined` бросает
(`composables/useProductCard.ts:220`) — БАГ-07.

Мок отдаёт `Product` копией: `mockGetProduct` возвращает `structuredClone(found)`, а не сам
элемент хранилища (БАГ-05, закрыт) — правка возвращённого объекта на клиенте (например, удаление
записи журнала в `ProductCardPage.vue`) больше не пишется в «сервер» мимо эндпоинта. Для
настоящего сервера разницы нет; правило записано, чтобы её не перенесли в контракт (§18
соглашений).

Ошибки: **у сервера одна, у мока ни одной.** Сервер бросает `NotFoundError(entity="Product", …)`
(`backend/app/modules/products/features/get_product_detail/domain.py:54-56`) и отдаёт 404 с телом
`{"detail": {"message", "code"}}` (`backend/app/modules/products/features/get_product_detail/action.py:42-46`); мок
вместо кода бросает **текст** — `new Error(\`Product ${id} not found\`)`
(`services/mocks/products.ts:14033`), и этот текст показывается пользователю
(`composables/useProductCard.ts:223`) — БАГ-06.

Кроме карточки тот же эндпоинт зовут четыре складских потребителя за одним товаром:
`composables/useWarehouseBatchCreate.ts:152`, `composables/useWarehouseOffcutCreate.ts:281`,
`composables/useWarehouseOffcutCard.ts:237`, `composables/useWarehouseCutting.ts:148`.

Бэкенд: `backend/app/modules/products/features/get_product_detail/action.py:29`
(`get_product_detail`) · схемы `backend/app/modules/products/features/get_product_detail/schemas.py:9-54` · выборка
`backend/app/modules/products/features/get_product_detail/repository.py:13-22`
(`get_product_by_id`, теперь фильтрует по `tenant_id` в `where` — БАГ-14 закрыт)

Реализация: `services/productsService.ts:24-26` (`getProduct`) · мок
`services/mocks/index.ts:450` → `services/mocks/products.ts:14031` (`mockGetProduct`)

---

### POST /api/products

Создание товара. Save-режим: quick-action — запрос уходит по submit модала каталога, затем модал
закрывается, форма сбрасывается и происходит переход в карточку созданного товара
(`views/admin/products/ProductsPage.vue:214-216`). **Списка после этого не перезапрашивают.**

**Запрос описан по серверу — он здесь старший.** `CreateProductInput`
(`backend/app/modules/products/features/create_product/schemas.py:8-31`):

```ts
{
  name: string                                  // единственное обязательное
  category_id?: string | null
  sku?: string | null
  description?: string | null
  price?: number | null
  min_stock?: number | null
  currency_id?: string | null
  price_quantity?: number                       // default 1, ge=1
  purchase_uom_id?: string | null
  warehouse_uom_id?: string | null
  sale_uom_id?: string | null
  purchase_to_warehouse_formula_type?: string | null
  purchase_to_warehouse_factor?: number | null
  warehouse_to_sale_formula_type?: string | null
  warehouse_to_sale_factor?: number | null
}
```

Клиент шлёт те же пятнадцать полей в camelCase и `name` **объектом** `TranslatedString`
(`services/productsService.ts:28-59`; заворачивание — `:51`, помощник — `types/i18n.ts:19-25`).
Против живого сервера это два тихих отказа: `name` объектом не пройдёт `str`, а все camelCase-ключи
будут молча отброшены как `extra`, то есть категория, цена, валюта и три единицы измерения до
сервера не доедут — БАГ-11. Из модала при этом приходит только **восемь** полей — `name`,
`categoryId`, `price`, `priceQuantity`, `currencyId`, `purchaseUomId`, `warehouseUomId`, `saleUomId`
(`views/admin/products/ProductsPage.vue:201-210`), — хотя подпись клиента принимает пятнадцать
(`services/productsService.ts:29-46`). Ни `sku`, ни `description`, ни `minStock` в создании задать
нельзя; `weightPerWarehouseUnitKg` не принимает даже подпись — правило домена 15.

**Два правила подстановки сервер уже реализует, и мок не повторяет ни одного:**

- **валюта**: при `currency_id is None` подставляется валюта арендатора — `is_default` из
  справочника, иначе первая (`backend/app/modules/products/features/create_product/domain.py:33-36`;
  реализация — `backend/app/modules/settings/internal_api/interface.py:44-56`);
- **единицы**: незаданные каскадируются `warehouse ← sale`, `purchase ← warehouse`
  (`backend/app/modules/products/features/create_product/domain.py:38-41`).

Мок пишет то, что пришло, без обеих подстановок (`services/mocks/products.ts:14134-14138`) —
БАГ-13. Обе подстановки — обязанность сервера, а не клиента: справочником владеет `settings`
(§14 соглашений).

Ответ — **у сервера четыре поля, у мока и клиента весь товар**. `CreateProductResponse` со статусом
`201 Created`:

```ts
{ id: string; name: string; sku: string | null; message: string }
```

`backend/app/modules/products/features/create_product/schemas.py:34-40`, сборка
`backend/app/modules/products/features/create_product/domain.py:63-67`, конверт и статус — `backend/app/modules/products/features/create_product/action.py:24`, `:38-42`.
Клиент типизирует ответ как `Promise<Product>` (`services/productsService.ts:48`), мок отдаёт
созданный `Product` целиком (`services/mocks/products.ts:14125-14163`). Сегодня расхождение
безвредно — вызывающий читает единственное поле `created.id` для перехода в карточку
(`views/admin/products/ProductsPage.vue:216`), — но тип клиента врёт, и второй вызывающий на нём
сломается.

Ошибки: **одна у сервера, ни одной у мока.** Сервер бросает
`ValidationError("Product name is required")` на пустом имени
(`backend/app/modules/products/features/create_product/domain.py:30-31`) и отдаёт 422 с телом `{"detail": {"message", "code"}}`
(`backend/app/modules/products/features/create_product/action.py:33-37`). Мок не бросает ничего
(`services/mocks/products.ts:14037-14164`); вместо серверной проверки стоит клиентская —
`if (!newProduct.value.name.trim()) return` (`views/admin/products/ProductsPage.vue:198`) плюс
`:disabled` на кнопке (`:540`). **Ошибку создания фронт не показывает вовсе:** у `handleCreate`
есть `try/finally` и нет `catch` (`views/admin/products/ProductsPage.vue:197-220`) — БАГ-12.

Повторный `POST` с тем же телом создаёт второй товар: `Idempotency-Key` домен не шлёт (§11
соглашений), уникальности имени или `sku` нет ни на схеме — единственный уникальный **индекс**
модуля это `ix_product_field_values_product_field` на `(product_id, field_id)`
(`backend/app/modules/products/shared/models.py:201-205` — `Index(..., unique=True)`; в базе —
`UNIQUE INDEX` того же имени), — ни в моке
(`services/mocks/products.ts:14037-14164`).

Бэкенд: `backend/app/modules/products/features/create_product/action.py:24` (`create_product`) ·
схемы `backend/app/modules/products/features/create_product/schemas.py:8-40` · запись `backend/app/modules/products/features/create_product/repository.py:48-50`
(`flush`, без своего коммита)

Реализация: `services/productsService.ts:28-59` (`createProduct`) · мок
`services/mocks/index.ts:966` → `services/mocks/products.ts:14037` (`mockCreateProduct`)

---

### PATCH /api/products/:id

Правка карточки: форма, значения кастомных полей и список поставщиков — **одним запросом**.
Сегмент `:id` — идентификатор товара. Save-режим: clean-slate, уходит по кнопке Save и только при
`isAnythingDirty` (`composables/useProductCard.ts:229-264`, признак — `:105-107`).

Запрос — дельта. Объявленных ключей **шестнадцать**
(`services/productsService.ts:61-88`):

```ts
Partial<{
  name: TranslatedString
  sku: string | null
  description: TranslatedString | null
  price: number | null
  minStock: number | null
  priceQuantity: number
  currencyId: string | null
  purchaseUomId: string | null
  warehouseUomId: string | null
  saleUomId: string | null
  purchaseToWarehouseFormulaType: ConversionFormulaType | null
  purchaseToWarehouseFactor: number | null
  warehouseToSaleFormulaType: ConversionFormulaType | null
  warehouseToSaleFactor: number | null
  fieldValues: ProductFieldValue[]      // полный массив, replace-семантика
  linkedSuppliers: LinkedSupplier[]     // полный массив, replace-семантика
}>
```

Семнадцатый ключ, `weightPerWarehouseUnitKg`, **уезжает, не будучи объявленным**: он есть в форме
(`composables/useProductCard.ts:203`), попадает в дельту через `Object.assign(delta, dirty.diff())`
(`:235`), читается моком (`services/mocks/products.ts:14185`, `:14274-14277`) — и отсутствует в
`Pick<>` подписи клиента (`services/productsService.ts:63-86`) — БАГ-09, правило домена 15.

Ключа `categoryId` в подписи нет **сознательно**: категория в карточке только читается —
`readonly` на поле (`views/admin/products/ProductCardPage.vue:418-425`).

Как собирается дельта: `useDirtyCheck.diff()` отдаёт только изменённые ключи верхнего уровня
(§15 соглашений), `fieldValues` и `linkedSuppliers` кладутся **целыми массивами**
(`composables/useProductCard.ts:243-255`). Признак грязи собран из трёх независимых: `dirty.isDirty`
по форме, сравнение JSON карты значений (`:93-95`) и сравнение JSON списка поставщиков (`:101-103`).
Клиент перед отправкой заворачивает в `TranslatedString` `name`, `description`,
`fieldValues[].fieldName` и `fieldValues[].options[]`, а также `linkedSuppliers[].name` — но
**только если пришла строка** (`services/productsService.ts:90-113`); из карточки всегда приходит
уже собранный объект (`composables/useProductCard.ts:188-204`), поэтому все пять ветвей со строкой
из UI недостижимы.

**`fieldValues` приходит полным массивом с материализованной копией определения** — `fieldName`,
`fieldType`, `options`, `inherited` (`types/product.ts:9-16`, сборка
`composables/useProductCard.ts:244-249`). Четыре поля из шести на проводе производные, и **сервер
обязан их игнорировать, а не записывать**: на схеме у значения есть только `field_id` и `value`
(`backend/app/modules/products/shared/models.py:194-199`). Общий механизм — §8 соглашений.

Ответ: `Product` целиком (`services/productsService.ts:88`); мок возвращает пересобранный объект
(`services/mocks/products.ts:14241-14290`) — **или `null`, если товара нет** (`:14197`, подпись
`:14143`), что по конверту доходит до клиента как успешный ответ без данных — БАГ-10. Ответ клиент
не использует: после `patchProduct` идёт безусловный `load()` (`composables/useProductCard.ts:256-258`).

Ошибки: ни одной. В `mockPatchProduct` нет ни одного `throw`
(`services/mocks/products.ts:14166-14291`), клиент показывает общий `products.toast_error` и тела
ошибки не читает — `catch {` без параметра (`composables/useProductCard.ts:259-260`). Валидации
значений кастомных полей по `fieldType` и `required` нет **нигде**: единственная нормализация — NaN
у числового поля (`:247`) и три NaN-заглушки в форме (`:238-241`).

Версия не спрашивается: `If-Match` домен не шлёт (§11 соглашений), `updatedAt` в `Product` нет
(`types/product.ts:90-158`) — то есть last-write-wins здесь не решение контракта, а следствие
отсутствия механизма.

Бэкенд: `backend/app/modules/products/features/patch_product/action.py` (`patch_product`) · схемы
`backend/app/modules/products/features/patch_product/schemas.py` (`PatchProductInput`, camelCase-алиасы
на snake_case-поля модели) · домен `backend/app/modules/products/features/patch_product/domain.py`
(`patch_product`, `model_fields_set` отличает «ключ не пришёл» от «пришёл null», ответ — переиспользованный
`ProductDetailResponse` из `get_product_detail`, второй карточной схемы не заведено) · выборка
`backend/app/modules/products/features/patch_product/repository.py` (`get_product_for_update`,
`update_product`, `replace_field_values`, фильтр по `tenant_id`). Схема хранения при этом уже заведена
и с формой запроса согласуется по именам в `snake_case`
(`backend/app/modules/products/shared/models.py:98-168`), кроме
`weightPerWarehouseUnitKg`, которого на бэкенде нет вовсе (`grep -rn "weight_per_warehouse" backend/`
— пусто).

Реализация: `services/productsService.ts:61-115` (`patchProduct`) · мок
`services/mocks/index.ts:1225` → `services/mocks/products.ts:14166` (`mockPatchProduct`)

---

### DELETE /api/products/:id

Удаление товара. Сегмент `:id` — идентификатор товара. Save-режим: quick-action — уходит сразу
после подтверждения модала (`views/admin/products/ProductsPage.vue:190-195`, вызов
`composables/useProducts.ts:47`); после успеха тост `products.toast_deleted` (`:49`) и `load()`
(`:49`). Save bar не участвует.

Запрос: тела нет — `apiDelete(\`/api/products/${id}\`)` (`services/productsService.ts:123-125`). Ни
query, ни заголовков: `apiDelete` кладёт только `options?.headers`, а вызывающий их не передаёт
(`services/api.ts:211-221`).

Ответ: `Promise<void>` в подписи (`services/productsService.ts:123`); мок возвращает
`delay(undefined as T)` (`services/mocks/index.ts:1523`). На проводе — общий конверт с пустыми
данными, `ApiResponse<null>` (`services/api.ts:128-141`, тип — `types/api.ts:1-6`).

Ошибки: `PRODUCT_NOT_FOUND` и `PRODUCT_IN_USE` (`services/mocks/products.ts:14298`, `:14301`), и
код лежит в `message` — БАГ-01. **Проверка «товар используется» в моке — захардкоженное множество
трёх id, ничем не связанное с заказами:** `new Set(['prod-001', 'prod-005', 'prod-010'])` (`:14234`),
причём `services/mocks/products.ts` заказы не импортирует вовсе (его импорты — `:1-23`).

**Решено 2026-09-09 (П44): проверки не будет, потому что не будет удаления.** Товар помечается
**архивным** и остаётся в базе: он попадает в исторические документы, и заказ двухлетней давности
обязан читаться как был. Что это значит для эндпоинта:

- `DELETE /api/products/:id` перестаёт удалять строку и становится переводом в архив; `PRODUCT_IN_USE`
  не нужен вовсе — отказывать не в чем, а `PRODUCT_NOT_FOUND` остаётся;
- списочные эндпоинты по умолчанию архивные товары **не отдают**, и ни один выбор их не предлагает —
  ни строка заказа, ни запрос поставщику;
- `GET /api/products/:id` отдаёт архивный товар **наравне с живым**, с признаком архива: карточка,
  открытая по ссылке из старого заказа, обязана открыться и объяснить, почему товар не предлагается
  в новых.

Общее правило — [§22](00-conventions.md).

Семь чужих таблиц при этом перестают быть угрозой: висячих ссылок не возникает, потому что строка
не исчезает, и ни одна из политик FK не срабатывает. Ниже — как они устроены сегодня; **разных
политик три** (`RESTRICT`, `SET NULL`, `CASCADE`), а не пять, как говорил этот абзац до
2026-09-09 — считались варианты, а не политики:

| ссылка | политика | где |
|---|---|---|
| `warehouse_batches.product_id` | `RESTRICT` | `backend/app/modules/warehouse/shared/models.py:22-27` |
| `warehouse_offcuts.product_id` | `SET NULL` | `backend/app/modules/warehouse/shared/models.py:171-175` |
| `warehouse_deficits.product_id` | `CASCADE` | `backend/app/modules/warehouse/shared/models.py:213-217` |
| `stock_items.product_id` | `CASCADE` + `unique` | `backend/app/modules/warehouse/shared/models.py:267-271` |
| `supplier_price_entries.product_id` | `SET NULL` | `backend/app/modules/suppliers/shared/models.py:224` |
| `bcc_events.product_id` | `SET NULL` | `backend/app/modules/bcc/shared/models.py:33` |
| `product_field_values.product_id` | `CASCADE` | `backend/app/modules/products/shared/models.py:190` |

Мок не знает ни одной: `mockDeleteProduct` делает `STORE.splice(idx, 1)`
(`services/mocks/products.ts:14302`) и оставляет висячими 313 складских ссылок на 72 различных
товара (`grep -oh "productId: 'prod-[0-9]*'" frontend_vue/src/mocks/*.ts | wc -l` → 313, то же с
`| sort -u` → 72; складские сиды лежат в пяти файлах `frontend_vue/src/mocks/`). Под П44 это
перестаёт быть аварией: строка товара не исчезает, и ссылаться по-прежнему есть на что.

Бэкенд: `backend/app/modules/products/features/archive_product/action.py:22` (`archive_product`) — удаление мягкое: проставляется метка `archived_at`, строка остаётся, и товар пропадает из справочника `/list`.

Реализация: `services/productsService.ts:123-125` (`deleteProduct`) · мок
`services/mocks/index.ts:1519` → `services/mocks/products.ts:14296` (`mockDeleteProduct`)

---

### DELETE /api/products/:id/audit/:id

Удаление одной записи журнала товара. Сегментов в пути два, и оба — идентификаторы:

- первый — идентификатор **товара** (`productId`);
- второй — идентификатор **записи журнала** (`entryId`), уникальный внутри своего лога.

Адресация записи по `id`, а не по позиции, и отсутствие своего `DELETE` у общей ленты — общее
правило девяти сущностей, §9 соглашений.

Запрос: тела нет —
`apiDelete<void>(\`/api/products/${productId}/audit/${entryId}\`)`
(`services/productsService.ts:127-129`). Заголовков клиент не шлёт **даже когда зовёт из ленты
аудита**: `deleteAuditFeedEntry` роутит сюда по `entityType`
(`services/auditFeedService.ts:57-60`), а собственные чтения ленты при этом несут `Authorization`
(`:20-24`, `:41`, `:46`) — БАГ-02.

Ответ: `Promise<void>`; мок возвращает `delay(undefined as T)` (`services/mocks/index.ts:1516`), на
проводе `ApiResponse<null>`. **Тела ответа не читает ни один вызывающий:** карточка правит список
локально (`views/admin/products/ProductCardPage.vue:70`), лента — своей функцией `withoutRow`
(`composables/useAuditFeed.ts:97`).

Ошибки: `PRODUCT_NOT_FOUND` и `AUDIT_ENTRY_NOT_FOUND`, и здесь мок бросает их **правильно** — из
самой функции, кодом, а не текстом (`services/mocks/products.ts:14308`, `:14333`), и ветка
`services/mocks/index.ts:1510-1517` их не перехватывает. До человека, впрочем, не доходит ни один:
карточка показывает общий `msg.status_error` (`views/admin/products/ProductCardPage.vue:73`), лента —
общий `auditLog.toast_error_delete` (`composables/useAuditFeed.ts:103`). Неизвестный `entryId` —
отказ, а не тихий no-op: правило §9 соглашений здесь соблюдено.

Два места вызова, и второго пути к записи сознательно нет
(`services/auditFeedService.ts:49-56`): из карточки — по подтверждению модала (`askDeleteAudit`
открывает — `views/admin/products/ProductCardPage.vue:60-63`, `confirmDeleteAudit` шлёт запрос —
`:65-78`); из общей ленты — `deleteRow` с перезагрузкой списка после
(`composables/useAuditFeed.ts:96-100`).

**Кому это разрешено — не сказано нигде:** удаление следа изменения не гейтится ни правом, ни
фича-флагом (единственный `useFeatureFlag` в карточке — `productSupplierLinks`,
`views/admin/products/ProductCardPage.vue:35`). Строка владельцу, графа 7 обязанностей.

Форма записи — `StockAuditEntry` (`types/warehouse.ts:565-573`), товар переиспользует её через
алиас `SupplierAuditEntry` (`types/supplier.ts:81`, поле — `types/product.ts:157`).

Бэкенд: **не реализован** — и таблицы под журнал товара на схеме нет: модуль создаёт четыре
таблицы (`backend/app/modules/products/shared/models.py:17`, `:62`, `:99`, `:189`), а единственные
существующие таблицы журналов — `stock_audit_entries`
(`backend/app/modules/warehouse/shared/models.py:289`) и журнал поставщика
(`backend/app/modules/suppliers/shared/models.py:174`).

Реализация: `services/productsService.ts:127-129` (`deleteProductAuditEntry`) · мок
`services/mocks/index.ts:1510` → `services/mocks/products.ts:14306`
(`mockDeleteProductAuditEntry`)

---

## Обязанности сервера

Девять граф аудита ([`plans/api/audit/products.md`](../../plans/api/audit/products.md), раздел
«Обязанности сервера») — то, чего во фронтенде не видно и что линзы согласованности не ловят по
построению. Ответ «нигде» контракт **не назначает**: он идёт строкой в
[`audit/00-решения-владельца.md`](../../plans/api/audit/00-решения-владельца.md), раздел
`products`.

**1. Значения по умолчанию и их владелец — два правила сервер уже знает, и мок оба нарушает.**

| значение | где задано | состояние |
|---|---|---|
| валюта нового товара | `backend/app/modules/products/features/create_product/domain.py:33-36` (валюта арендатора), реализация — `backend/app/modules/settings/internal_api/interface.py:44-56`; в моке настроек `cur-eur` помечен `isDefault: true` (`services/mocks/settings.ts:74-77`) | сервер подставляет, мок пишет `data.currencyId ?? null` (`services/mocks/products.ts:14134`) — БАГ-13 |
| единицы нового товара | `backend/app/modules/products/features/create_product/domain.py:38-41` (каскад `warehouse ← sale`, `purchase ← warehouse`) | сервер каскадирует, мок пишет каждую как пришла (`services/mocks/products.ts:14136-14138`) — БАГ-13 |
| `priceQuantity` | три экземпляра: `backend/app/modules/products/features/create_product/schemas.py:20`, `backend/app/modules/products/shared/models.py:123-125`, мок `services/mocks/products.ts:14133`, форма карточки `composables/useProductCard.ts:193` | значение одно (`1`), владельца нет |
| размер страницы | `usePagination(25)` (`composables/useProducts.ts:23`) и дефолт ветки мока (`services/mocks/index.ts:436`) | константа фронта в двух местах, §13 соглашений |
| перечень размеров страницы | `PAGE_SIZE_OPTIONS = 25/50/100` (`views/admin/products/ProductsPage.vue:37-41`) | справочника нет ни в настройках, ни на схеме |
| перечень формул пересчёта | `CONVERSION_FORMULA_TYPES` — три имени со стражем (`types/settings.ts:78-90`); на схеме обе колонки — `String(30)` без `CHECK` (`backend/app/modules/products/shared/models.py:156-168`), у сервера в схеме входа `str | None` без валидации (`backend/app/modules/products/features/create_product/schemas.py:28-31`) | владелец — **нигде**, строка владельцу |

Отдельно: **валюта живёт в проекте тремя представлениями** — id у товара (`Product.currencyId`,
`'cur-eur'` — `types/product.ts:101`, `services/mocks/products.ts:51`), код в снимке поставщика
(`LinkedSupplier.currency`, `'EUR'` — `types/product.ts:34`) и код в константах настроек
(`constants.defaultCurrency: 'EUR'` — `composables/useSettings.ts:27`). Почему трижды — строка
владельцу; общее правило «справочник принадлежит серверу» — §14 соглашений.

**2. События и уведомления — создание, правка и удаление товара не рождают ни одного.**
`grep -n "notify" frontend_vue/src/services/mocks/products.ts` пуст. Из семи эмиттеров проекта
(`grep -c "^export function notify" frontend_vue/src/services/mocks/notifications.ts` → 7) товара
касается ровно один — `notifyStockDeficit` (`services/mocks/notifications.ts:637-654`), и рождает
его **склад**, а не товар: единственный вызов — `services/mocks/warehouse.ts:1825`. Уведомление при
этом ссылается на карточку товара (`services/mocks/notifications.ts:650-652`), то есть товар —
адресат чужого события и источник ни одного своего. Не рождает события и правка `minStock` —
величины, относительно которой дефицит и считается (`types/product.ts:102`, редактирование —
`composables/useProductCard.ts:194`).

**Решено 2026-09-09 (П57): и это меняется — порог пересчитывает нехватку сразу.** `PATCH` товара с
изменённым `minStock` обязывает сервер пересчитать нехватку по этому товару в тот же момент:
остаток ниже нового порога — нехватка заводится и рождает `stock_deficit` по обычному правилу
перехода. Ждать складской операции нельзя, иначе порог подняли, товара не хватает, а не знает
никто. Симметрично: порог опустили или обнулили, остаток снова выше — нехватка, заведённая
порогом, тем же пересчётом закрывается (это чтение контракта, не слово владельца). Флаг тревоги
такой нехватке не полагается — он только у нехватки под подтверждённый заказ (П55,
[§10.4](00-conventions.md)). Механика эмиттеров — §10 соглашений.

**3. Запись в аудит-лог — лог у товара есть, и его никто не пишет.** Поле
`auditLog: SupplierAuditEntry[]` объявлено (`types/product.ts:157`), засеяно у 114 товаров из 114
(`grep -c "auditLog: \[$" frontend_vue/src/services/mocks/products.ts` → 114), читается карточкой
(`views/admin/products/ProductCardPage.vue:853`) и общей лентой
(`services/mocks/products.ts:14346-14353`), удаляется эндпоинтом (`:14306-14335`) — и не пополняется
ничем: `mockPatchProduct` переносит старый (`:14213`), `mockCreateProduct` кладёт пустой (`:14110`).
То есть **удалить запись можно, а появиться ей неоткуда**. Автор в записи — отображаемое имя, а не
id пользователя (`types/warehouse.ts:565-573`); понятия `sensitive` в записи нет
(`grep -c "sensitive" frontend_vue/src/types/warehouse.ts` → 0). Таблицы под журнал товара на схеме
нет (см. раздел `DELETE /api/products/:id/audit/:id`). Кто и когда пишет запись, кто её автор и что
помечается чувствительным — строка владельцу; общая картина — §9 соглашений.

**4. Кастомные поля — определения у категории, значения у товара, валидации нет ни у кого.**
Определения живут в `Category.fields` / `Category.inheritedFields` (домен `categories`), товар
хранит значения — `ProductFieldValue` (`types/product.ts:9-16`). Набор для нового товара мок
собирает из категории: сначала унаследованные с `inherited: true`, затем собственные с
`inherited: false` (`services/mocks/products.ts:14095-14112`). Четыре поля из шести — копия
справочника внутри значения (`:14047-14052`), и после переименования поля в категории у товаров они
не обновляются: `services/mocks/categories.ts` товаров не касается вовсе. На схеме значение —
свободный `Text` (`backend/app/modules/products/shared/models.py:199`) с уникальностью пары
`(product_id, field_id)` (`:210-214`; индекс миграции —
`backend/alembic/versions/25245d4bf874_phase_3_categories_products.py:83`), то есть тип значения не
выражен ничем. Файловое поле хранит **имена** файлов, а не `fileId`
(`views/admin/products/ProductCardPage.vue:328-336`). Кто валидирует значение по типу и
обязательности и что делать со значением удалённого определения — строка владельцу; общий механизм
и вторая библиотека определений — §8 соглашений.

**5. Настройки, которых мок не отслеживает — четыре, каждая прямое наблюдение.**

1. **Справочник единиц.** `settings.uoms` строит селекты карточки и модала создания
   (`views/admin/products/ProductsPage.vue:496`, `:518`, `:526`) и подпись единицы в списке
   (`:158-165`), но `priceUomId` связанного поставщика — **снимок** `form.value.saleUomId` на момент
   привязки (`views/admin/products/ProductCardPage.vue:319`), и после смены единицы продажи не
   обновляется ничем.
2. **Правила пересчёта.** `settings.conversions` подставляют коэффициент в форму при загрузке и при
   смене единиц (`composables/useProductCard.ts:155-165`, `:182-186`, `:270-303`) — то есть значение
   справочника **материализуется в товар** и дальше живёт своей жизнью. Сервер об этой подстановке
   не знает: у него каскадируются только сами единицы (`backend/app/modules/products/features/create_product/domain.py:38-41`).
3. **Валюта поставщика** в `linkedSuppliers` — снимок на момент привязки
   (`views/admin/products/ProductCardPage.vue:321`, тип — `types/product.ts:34`); курса конвертации в
   проекте нет вовсе (§14 соглашений).
4. **Локали.** `TranslatedString` жёстко трёхъязычна (`types/i18n.ts:6-10`), сортировка списка всегда
   идёт по `name.en` независимо от языка читателя (`services/mocks/products.ts:14014`, `:14016`), а на
   схеме под имя стоит одна `String(255)` (`backend/app/modules/products/shared/models.py:98`) —
   расхождение схемы с типом описано в §12 соглашений.

**6. Мультиарендность — на схеме выражена и с БАГ-14 (закрыт 2026-09-24) выражена в чтении тоже.**
`Product.tenant_id` и `ProductFieldValue.tenant_id` объявлены `nullable=False, index=True`, FK на
`tenants.id` с `ondelete="CASCADE"` (`backend/app/modules/products/shared/models.py:92-97`,
`:191-196`; миграция `backend/alembic/versions/25245d4bf874_phase_3_categories_products.py:60`,
`:76`). `get_product_by_id` и `get_category_by_id`
(`backend/app/modules/products/features/get_product_detail/repository.py`) принимают `tenant_id`
и сравнивают его в `where` рядом с `id`; домен передаёт им арендатора из запроса, а не только в
сборку легаси-подписи `price_unit`
(`backend/app/modules/products/features/get_product_detail/domain.py`). Арендатор в обоих роутах
берётся из `current_user.tenant_id` — зависимости `Depends(get_current_user)`
(`backend/app/modules/products/features/create_product/action.py`,
`backend/app/modules/products/features/get_product_detail/action.py`), заглушки
`00000000-0000-0000-0000-000000000001` в коде больше нет. Что модуль умел и раньше, видно рядом:
`count_products_by_currency` и `count_products_by_uom` фильтруют по арендатору
(`backend/app/modules/products/internal_api/interface.py:49-53`, `:63-70`). Во фронте
мультиарендность не выражена никак — и так и должно быть (§4 соглашений).

**7. Права — с БАГ-14 (закрыт 2026-09-24) авторизация есть, разрешения — нет.** Оба роута
объявляют `Depends(get_current_user)` из `app.modules.auth.internal_api.interface`
(`backend/app/modules/products/features/create_product/action.py`,
`backend/app/modules/products/features/get_product_detail/action.py`), как и соседний
`GET /api/auth/me` (`backend/app/modules/auth/features/me/action.py:36`) — запрос без `Bearer`
теперь отвечает 401. Проверки конкретного разрешения (право на чтение/правку товара) за этим не
стоит — `check_permission` в `app.modules.auth.internal_api.interface` остаётся заглушкой,
разрешающей всё (§6 соглашений), и это тот же класс «нет права», что и раньше, только на
следующем уровне. Клиент заголовков не шлёт (`services/productsService.ts` — 126 строк, ни одного
`headers`) — фронт эту авторизацию ещё не использует, и до его правки живой сервер отвечает 401 на
каждый запрос домена. Во фронте доступ гейтится только
фича-флагами: роуты `products` и `products/:id` несут `meta.featureFlag: 'adminProducts'`
(`router/index.ts:220`, `:226`), секция поставщиков — `productSupplierLinks`
(`views/admin/products/ProductCardPage.vue:35`); оба объявлены `true`
(`config/featureFlags.ts:20`, `:38`), и флаг — это тариф, а не право (§7 соглашений). В матрице
прав товаров нет ни одного упоминания (`grep -rn "product" frontend_vue/src/services/mocks/config.ts`
— пусто), при том что сама матрица существует (`types/config.ts:37-57`). Какое право нужно на
чтение, создание, правку, удаление и на удаление записи журнала — строка владельцу.

**8. Транзакционность и идемпотентность.** `Idempotency-Key` домен не использует —
`grep -rn "Idempotency" frontend_vue/src/services/productsService.ts` пуст, `apiPost`/`apiPatch`
кладут только `Content-Type` (`services/api.ts:174`, `:205`); по правилу §11 соглашений это
законно: необратимого `POST` в домене нет. На бэкенде транзакция одна на запрос и снимается
зависимостью `get_db`: коммит после выхода из обработчика, откат на любом исключении
(`backend/app/core/database.py:22-30`); репозиторий делает только `flush`
(`backend/app/modules/products/features/create_product/repository.py:48-50`), то есть 422 отката не требует — он и так до записи не
доходит (`backend/app/modules/products/features/create_product/domain.py:30-31`). **Save карточки шлёт один запрос на все три группы
правок** (`composables/useProductCard.ts:233-256`), то есть атомарность формы, значений полей и
списка поставщиков обеспечена одним `PATCH` — это правило контракта, а не деталь клиента, и один из
трёх доменов проекта, где так (§15 соглашений). Что сервер обязан сделать с семью чужими ссылками
при удалении товара — **решено 2026-09-09 (П44)**: ничего, потому что товар не удаляется, а
помечается архивным (см. `DELETE /api/products/:id` и [§22](00-conventions.md)).

**9. Производные значения — сервер считает, а не хранит.** Их четыре, и три считаются сегодня на
клиенте:

1. **`avgCostPrice`** — средневзвешенная складская цена по партиям с остатком, в базовой валюте
   (`services/mocks/products.ts:13910-13918`);
2. **`avgSalePrice`** — нетто отгруженного, делённое на отгруженное количество (`:13891-13895`).
   Обе повешены на товар геттерами, запись в них — no-op (`:13905-13918`, применение к хранилищу
   `:13920`, к созданному `:14112`, к пропатченному `:14215`), а данные приходят регистрацией из
   чужих модулей: партии от склада (`services/mocks/warehouse.ts:1492`), продажи от заказов
   (`services/mocks/orders.ts:1430`). Колонок под обе на схеме нет
   (`backend/app/modules/products/shared/models.py:87-174`), в ответе сервера их тоже нет
   (`backend/app/modules/products/features/get_product_detail/schemas.py:25-54`) — значит **сервер обязан считать их сам**, и это
   единственный способ: данные лежат в двух других модулях. Кто именно считает — строка владельцу;
3. **`price_unit`** — подпись вида `"EUR/kg"`, которую сервер собирает из `currency_id` +
   `sale_uom_id` при каждом чтении (`backend/app/modules/products/features/get_product_detail/domain.py:29-47`, вызов `:77-79`) после
   того, как одноимённая колонка была удалена миграцией
   (`backend/alembic/versions/a1b2c3d4e5f6_phase_15_product_uom_restructure.py:99`); код единицы
   берётся `en → ru → lt` (`backend/app/modules/products/features/get_product_detail/domain.py:40-44`), то есть подпись всегда
   собирается на чужом языке. Остаётся ли она в ответе — строка владельцу;
4. **`categoryName`** — производное **только во фронте**: мок хранит его копией в записи товара
   (`services/mocks/products.ts:39`) и подставляет из категории при создании (`:14075-14079`), а
   сервер отдаёт вложенный `category` из живой выборки (`backend/app/modules/products/features/get_product_detail/domain.py:59-68`). У
   сервера это ссылка, у мока копия, и после переименования категории копия устаревает.

---

## Правила домена

То, что живёт только в этом домене и не выводится из формы ни одного эндпоинта.

1. **Формы бэкенда и формы фронта — два разных языка, и мост между ними не написан.** Врезка в
   начале файла; следствия — БАГ-07 и БАГ-11, решение — владельцу.
2. **Товар идентифицируется UUID'ом на сервере и строкой `prod-NNN` в моке.** Сегмент пути
   типизирован `product_id: UUID` (`backend/app/modules/products/features/get_product_detail/action.py:31`), схема — `UUIDMixin`
   (`backend/app/modules/products/shared/models.py:87`); мок сеет `id: 'prod-001'` … `'prod-114'`
   (`services/mocks/products.ts:36`). Все чужие ссылки на товар — строки того же вида: 72
   различных id в складских сидах (раздел `DELETE /api/products/:id`). Общее правило
   непрозрачности `id` — §19 соглашений.
3. **Новый id мок выдаёт по длине массива, и после удаления он столкнётся с существующим.**
   `id: \`prod-${String(STORE.length + 1).padStart(3, '0')}\`` (`services/mocks/products.ts:14126`)
   при 114 засеянных даёт `prod-115`; после `STORE.splice(idx, 1)` (`:14236`) длина 113, и следующее
   создание выдаст `prod-114` — уже занятый id. Свойство мока, но правило контракта прямое: **`id`
   выдаёт сервер** (§19 соглашений).
4. **Решено — `GET /api/products/:id` в моке отдаёт копию, а не запись хранилища по ссылке**
   (БАГ-05, закрыт). `mockGetProduct` отдаёт `structuredClone`; то же заведено у
   `mockCreateProduct`, `mockPatchProduct` и у списочной сборки `toListItem`. Для сервера
   разницы нет (§18 соглашений).
5. **Проверка «товар используется» в моке — три захардкоженных id, а на схеме это три разные
   политики удаления, разложенные по семи таблицам.** Таблица в разделе
   `DELETE /api/products/:id`. **Решено 2026-09-09 (П44):** товар не удаляется, а помечается
   архивным, поэтому ни проверка, ни `PRODUCT_IN_USE` больше не нужны — чужие ссылки остаются
   действительными ([§22](00-conventions.md)).
6. **Поиск идёт по `sku` и по всем трём языкам имени сразу; описание в поиск не входит**
   (`services/mocks/products.ts:13994-14002`).
7. **Без явного `sortBy` порядок выдачи — порядок хранилища, а не сортировка по имени.** Весь блок
   сортировки под `if (params.sortBy)` (`services/mocks/products.ts:14011-14020`), а клиент кладёт
   `sortBy` в query только когда он задан (`services/productsService.ts:17-20`), то есть до первого
   клика по колонке (`composables/useProducts.ts:81-88`) сортировки нет. `sortBy: 'category'`
   сортирует по `categoryName.en` — по **копии** имени внутри товара
   (`services/mocks/products.ts:14015-14016`). Что умолчание
   обязано быть названо по каждому списку — §13 соглашений.
8. **Товар без категории не попадает ни в одну выборку по категориям.** Фильтр —
   `params.categoryIds.includes(p.categoryId ?? '')` (`services/mocks/products.ts:14007`). При этом
   категория необязательна и на схеме (`products.category_id` — `nullable=True`,
   `backend/app/modules/products/shared/models.py:99-104`), и у сервера
   (`backend/app/modules/products/features/create_product/schemas.py:12`).
9. **Значения кастомных полей везут с собой копию определения, и сервер обязан её игнорировать.**
   Раздел `PATCH /api/products/:id`, абзац о `fieldValues`; общий механизм — §8 соглашений.
10. **Дату создания выбирает сервер, и формат сегодня расходится.** Мок пишет
    `new Date().toISOString().slice(0, 10)` (`services/mocks/products.ts:14144`), сиды — те же десять
    символов (`:55`), тип объявляет `createdAt: string` (`types/product.ts:154`); сервер отдаёт полный
    `datetime` и вдобавок `updated_at`, которого во фронте нет
    (`backend/app/modules/products/features/get_product_detail/schemas.py:53-54`). Владелец времени — §14 соглашений.
11. **Связь товара с поставщиком хранится снимком из трёх величин, и все три стареют молча.**
    `LinkedSupplier` = `{id, name, price, priceUomId, leadDays, currency}` (`types/product.ts:18-35`);
    при добавлении `name` копируется из карточки поставщика
    (`views/admin/products/ProductCardPage.vue:315`), `currency` — оттуда же (`:321`), `priceUomId` —
    из единицы продажи **самого товара** на этот момент (`:209`). После переименования поставщика,
    смены его валюты или смены единицы продажи товара ни одно из трёх не обновляется. `priceUomId`
    при этом в таблице карточки не показывается вовсе — колонок четыре: имя, цена, срок, валюта
    (`:637-641`, строки `:650-654`), то есть за что взята цена, из UI не узнать. **Таблицы под эту
    связь на бэкенде нет ни одной** — строка владельцу.
12. **Один поставщик привязывается к товару не более одного раза, и это проверяет только клиент.**
    `addLinkedSupplier` выходит, если id уже в списке (`composables/useProductCard.ts:122`), селект
    прячет уже привязанных (`views/admin/products/ProductCardPage.vue:910-911`). На проводе уходит
    полный массив (`services/productsService.ts:108-113`), серверной проверки нет — значит правило
    обязан держать сервер.
13. **Справочники категорий и поставщиков карточка берёт явным большим `pageSize`, а не отдельным
    эндпоинтом.** `getCategories({ search: '' }, 1, 999)` (`composables/useProductCard.ts:132`) и
    `getSuppliers({…}, { page: 1, pageSize: 999 })` (`:141-144`). Для товаров отдельный эндпоинт
    есть, и всё равно используются оба способа — БАГ-03.
14. **Справочник имён товаров кэшируется на сессию и не инвалидируется ничем** — раздел
    `GET /api/products/list`.
15. **`weightPerWarehouseUnitKg` — величина, которой нет на бэкенде и нет в объявленной форме
    `PATCH`, но которая ездит и на которой держится вывод веса.** Поле объявлено
    (`types/product.ts:137`), редактируется (`views/admin/products/ProductCardPage.vue:617-625`),
    читается доменом резки (`domain/cutting.ts:308`), принимается моком
    (`services/mocks/products.ts:14185`) — и отсутствует и в `Pick<>` клиента
    (`services/productsService.ts:63-86`), и во всём бэкенде
    (`grep -rn "weight_per_warehouse" backend/` — пусто). При создании задать его нельзя вовсе:
    подпись `createProduct` его не принимает (`services/productsService.ts:28-46`) — БАГ-09.
16. **Коэффициенты пересчёта материализуются в товар из справочника настроек при первом же
    открытии карточки.** `findConversionFactor` ищет статическое правило
    (`composables/useProductCard.ts:155-165`), результат кладётся в форму при загрузке
    (`:182-186`, `:200`, `:202`) и при смене любой из единиц (`:270-303`) — и при следующем Save
    уезжает в товар как его собственное значение. Формула при этом обнуляется намеренно: статическое
    правило означает «формулы нет». Сервер такой подстановки не делает
    (`backend/app/modules/products/features/create_product/domain.py:38-41` каскадирует только единицы).
17. **Перечень формул пересчёта закрыт во фронте и открыт на схеме** — графа 1 обязанностей; тот же
    класс, что перечень типов поля (§8 соглашений).
18. **Порядок разбора путей — часть контракта: `/api/products/list` разбирается раньше
    `/api/products/:id`.** Раздел `GET /api/products/list`; общее правило — §18 соглашений;
    сервер соблюдает его регистрацией роутера, БАГ-08 закрыт 2026-09-24.

---

## Чего в домене нет

Ничего не вычеркнуто молча: строка на каждое описание, снятое из прежнего
[`03-api-contract.md`](../03-api-contract.md) (домен занимал `03-api-contract.md:992-1125`), с доказательством
отсутствия.

| было описано | чем доказано отсутствие |
|---|---|
| `GET /api/products`: «Сортировка по `name ASC` (дефолт)», `sortBy` по умолчанию `"name"` (`03-api-contract.md:1006`, `03-api-contract.md:1023`) | мок без `sortBy` не сортирует вовсе — весь блок под `if (params.sortBy)` (`services/mocks/products.ts:14011-14020`), а клиент не шлёт параметр, пока пользователь не кликнул по колонке (`services/productsService.ts:17-20`, `composables/useProducts.ts:81-88`). Правило домена 7 |
| «`categoryIds: null` = без категории» (`03-api-contract.md:1023`) | товар с `categoryId: null` не попадёт ни в одну выборку: фильтр сравнивает `p.categoryId ?? ''` (`services/mocks/products.ts:14007`), а пустая строка в списке id не встречается. Правило домена 8 |
| «фильтр по `name` (LIKE)» (`03-api-contract.md:1002`) | поиск идёт ещё и по `sku`, и по всем трём локалям сразу (`services/mocks/products.ts:13994-14002`) |
| `name`, `categoryName`, `description`, `fieldName`, `options` строками (`03-api-contract.md:1016`, `03-api-contract.md:1063`, `03-api-contract.md:1069-1070`) | все пять — `TranslatedString` (`types/product.ts:39-41`, `:58`, `:62`, `:11`, `:15`); сборка списка — `services/mocks/products.ts:13961`, `:13927`. Механика — §12 соглашений |
| пример ответа списка без `avgCostPrice`, `avgSalePrice`, `saleUomId`, `warehouseUomId`, `warehouseToSaleFactor` (`03-api-contract.md:1013-1017`) | пять полей есть в типе (`types/product.ts:45-53`) и в сборке (`services/mocks/products.ts:13958-13986`); две первых — производные (графа 9) |
| `POST /api/products`: тело из шести полей (`03-api-contract.md:1030-1037`) | у сервера пятнадцать (`backend/app/modules/products/features/create_product/schemas.py:8-31`), у клиента те же пятнадцать в camelCase (`services/productsService.ts:29-46`); нет ни `priceQuantity`, ни `currencyId`, ни трёх UoM, ни четырёх полей пересчёта |
| «Response 200: `ApiResponse<Product>` — созданный товар целиком (с `fieldValues: []`, `linkedSuppliers: []`)» (`03-api-contract.md:1039`) | сервер отдаёт четыре поля — `{id, name, sku, message}` — и статус **201** (`backend/app/modules/products/features/create_product/schemas.py:34-40`, `backend/app/modules/products/features/create_product/action.py:24`) |
| «Клиент после успеха перезапрашивает список (`load()`)» (`03-api-contract.md:1040`) | не перезапрашивает: модал закрывается и происходит переход в карточку созданного товара (`views/admin/products/ProductsPage.vue:214-216`) |
| «409 `PRODUCT_IN_USE` если товар используется в активных заказах» (`03-api-contract.md:1046`) | код есть, но с заказами не связан ничем: правило мока — множество трёх id (`services/mocks/products.ts:14300`), заказы этот файл не импортирует (`:1-18`). Статус 409 не подтверждён ничем: мок бросает голый `Error` без статуса (`services/mocks/index.ts:1522`), а `ApiRequestError.status` заполняется только из настоящего HTTP-ответа (`types/api.ts:26-27`, `services/api.ts:117-124`) |
| `DELETE /api/products/:id` без `PRODUCT_NOT_FOUND` (`03-api-contract.md:1042-1046` — только `PRODUCT_IN_USE`) | второй код мок бросает (`services/mocks/products.ts:14298`), и до человека он не доходит (`composables/useProducts.ts:51-55`) — БАГ-01 |
| `GET /api/products/:id`: «404 `PRODUCT_NOT_FOUND`» (`03-api-contract.md:1077`) | такого кода на этом пути нет ни у сервера, ни у мока: сервер отдаёт `NOT_FOUND` (`backend/app/modules/products/features/get_product_detail/domain.py:56`), мок — текст `Product ${id} not found` (`services/mocks/products.ts:14033`). `grep -rn "PRODUCT_NOT_FOUND" frontend_vue/src backend/app` даёт только ветку удаления — БАГ-06 |
| пример `linkedSuppliers` без поля `currency` (`03-api-contract.md:1072`) | поле есть в типе и заполняется снимком валюты поставщика (`types/product.ts:34`, запись — `views/admin/products/ProductCardPage.vue:321`) |
| ответ карточки без одиннадцати поздних полей — `priceQuantity`, `currencyId`, `avgCostPrice`, `avgSalePrice`, три `*UomId`, четыре поля пересчёта, `weightPerWarehouseUnitKg` (`03-api-contract.md:1057-1076`) | все объявлены (`types/product.ts:98-137`); формы сервера и фронта при этом сегодня несовместимы — раздел `GET /api/products/:id`, шесть расхождений |
| `PATCH /api/products/:id`: дельта из семи ключей (`03-api-contract.md:1085-1091`) | объявленных шестнадцать (`services/productsService.ts:63-86`) плюс семнадцатый неявный — `weightPerWarehouseUnitKg` (БАГ-09) |
| «Last-write-wins» у `PATCH` (`03-api-contract.md:1095`) | ничем в коде не выражено: ни `If-Match`, ни `updatedAt` в `Product` нет (`types/product.ts:90-158`). Это не наблюдение, а следствие отсутствия механизма — §11 соглашений |
| «Клиент пересчитывает `fieldValues` из `Record<fieldId,value>` обратно в массив перед отправкой» (`03-api-contract.md:1095`) | **подтверждено** и оставлено: `composables/useProductCard.ts:243-249`. Не описано было главное — что массив несёт копию определения и сервер обязан её игнорировать (раздел `PATCH`) |
| «`linkedSuppliers` — администратор вручную добавляет/удаляет поставщиков из карточки товара; **BCC requests к этому списку не относятся**» (`03-api-contract.md:1095`) | **подтверждено кодом и остаётся в силе**: `linkedSuppliers` живёт только в товаре — 118 вхождений в `mocks/products.ts` и ни одного в `mocks/bcc.ts` (`grep -c linkedSuppliers frontend_vue/src/services/mocks/bcc.ts` → `0`). Заявка BCC связывает поставщика с товаром своей колонкой `bcc_events.product_id` (`backend/app/modules/bcc/shared/models.py:31-35`), а не списком поставщиков товара: два разных отношения, и сервер обязан держать их раздельно — правка одного не трогает другое |
| раздел «Save UX — Products» (`03-api-contract.md:1099-1108`) целиком | не удалён, а разнесён: строка `Save-режим` стоит у каждого раздела эндпоинта, общая модель clean-slate против quick-action — §15 соглашений. Описание при этом было неполным: `linkedSuppliers` как третий независимый признак грязи в нём не назван (`composables/useProductCard.ts:101-107`) |
| таблица «Feature Flags — Products» (`03-api-contract.md:1110-1116`) с флагом `adminServices` | флаг `adminServices` закрывает чужой домен (`router/index.ts:244`, `:250`); товарных флагов два — `adminProducts` и `productSupplierLinks` (`router/index.ts:220`, `:226`, `views/admin/products/ProductCardPage.vue:35`), и оба объявлены `true` (`config/featureFlags.ts:20`, `:38`). Флаг — тариф, а не право: §7 соглашений |
| общие правила: конверт ответа, коды ядра, пагинация, `TranslatedString`, форма `id`, идемпотентность | перенесены в [`00-conventions.md`](00-conventions.md) (§1, §2, §13, §12, §19, §11) — правило двух и более доменов в доменном файле не дублируется |

Двух эндпоинтов домена в прежнем тексте не было **вовсе**, и это не удаление, а добавление:
`GET /api/products/list` (`sed -n '992,1125p' roo_code/roo-context/03-api-contract.md | grep -c "products/list"` → 0)
и `DELETE /api/products/:id/audit/:id` (`… | grep -c audit` → 0).

---

## Пробелы аудита — состояние

Каждый пробел из [аудита](../../plans/api/audit/products.md) закрыт выше или помечен «осталось».
«Осталось» здесь значит одно: ответа нет ни в коде фронта, ни на сервере, и назначать его контракт
не вправе — строка стоит в
[`audit/00-решения-владельца.md`](../../plans/api/audit/00-решения-владельца.md), раздел
`products`.

| пробел аудита | где закрыт |
|---|---|
| старый текст описывал `PRODUCT_IN_USE` со статусом 409 и без `PRODUCT_NOT_FOUND` | «Каталог кодов ошибок домена»; «Чего в домене нет», две строки про удаление |
| `DELETE /api/products/:id/audit/:id` не описан вовсе, включая «удаляется из двух мест» | раздел `DELETE /api/products/:id/audit/:id`, абзац о двух местах вызова |
| `GET /api/products` — четыре неверных утверждения и пять неописанных полей | раздел `GET /api/products`; «Чего в домене нет», пять строк |
| `GET /api/products/:id` — строки вместо `TranslatedString`, отсутствие `currency`, одиннадцать поздних полей | раздел `GET /api/products/:id`; «Чего в домене нет», три строки |
| `GET /api/products/list` — ответ без пагинации и синглтон без инвалидации | раздел `GET /api/products/list`, три свойства |
| `GET /api/products/list` — путь обязан разбираться раньше `/:id` | там же, первое свойство; правило домена 18 |
| `PATCH /api/products/:id` — семь ключей из семнадцати, `fieldValues` полным массивом со справочными полями | раздел `PATCH /api/products/:id`; правило домена 9 |
| `POST /api/products` — шесть полей из пятнадцати, форма ответа, «перезапрашивает список» | раздел `POST /api/products`; «Чего в домене нет», три строки |
| два правила подстановки сервера (валюта арендатора, каскад единиц) не описаны | раздел `POST /api/products`; графа 1 обязанностей |
| правила домена 1–18 аудита | раздел «Правила домена», пункты 1–18 один к одному |
| девять граф «Обязанностей сервера» | раздел «Обязанности сервера», графы 1–9 |
| **снято 2026-09-10 (прецедент `settings`)** · алиасами на бэкенде: схема настроек уже отдаёт camelCase через `by_alias=True` (`crud/action.py:156`), и второго правила в проекте быть не должно — слой преобразования на клиенте пришлось бы держать в каждом сервисе | врезка «Регистр полей»; [§1](00-conventions.md) (БАГ-07, БАГ-11) |
| **решено 2026-09-09 наполовину (П51)** · уведомлений создание, правка и удаление товара не рождают — в перечень нужных типов не вошли. **Осталось:** обязана ли правка `minStock` пересчитывать дефицит — это про производное значение, а не про уведомление, и куст его не спрашивал | графа 2; [§10.1](00-conventions.md) |
| **осталось** · кто и когда пишет запись в журнал товара, кто её автор и что помечается чувствительным | графа 3; решение владельца |
| **решено 2026-09-07 (П2, П7, П8)** · права на чтение, создание, правку и удаление товара — обычные элементы CRUD-матрицы по надобности роли; удаление записи его журнала — **только владелец** | графа 7; [§6.2](00-conventions.md), [§6.6](00-conventions.md) |
| **решено 2026-09-07 частично** · перечнем формул владеет **код**, одним источником вместо трёх копий (П26); сервер обязан его валидировать — сегодня обе колонки свободные `String(30)` без `CHECK` (`products/shared/models.py:156-168`), а схема входа принимает `str | None` без проверки. Валютой владеют настройки (П19). **Осталось:** форма валюты на проводе — id, код или и то и другое; это вопрос формы, не умолчания | графа 1; [§14](00-conventions.md) |
| **снято 2026-09-10 наполовину (§18)** · валидирует **сервер**: тип и обязательность объявлены определением поля, а то, что под моками путь ошибки не воспроизводится, — свойство мока, а не отсутствие правила. **Осталось:** что делать со значением, чьё определение удалили (куст 5, вопрос 1) | графа 4; [§18](00-conventions.md) |
| **решено 2026-09-09 (П44)** · ничего: товар **не удаляется**, а помечается архивным — из таблицы товаров и из всех выборов (заказ, запрос поставщику, прочие) исчезает, но по ссылке из старого заказа открывается. Значит отвечать отказом не на что, а таблица политик FK перестаёт срабатывать: строка остаётся. Списочный эндпоинт по умолчанию архивные не отдаёт, `GET /api/products/:id` отдаёт с признаком архива | раздел `DELETE /api/products/:id`, таблица политик; графа 8; [§22](00-conventions.md) |
| **решено 2026-09-11 (П72)** · сервер **хранит** их колонками и обновляет **событием** — это исключение из П68, потому что данные лежат в двух чужих модулях: партии склада и строки заказов. Контракт обязан перечислить все события, двигающие копию: приход и списание партии, отгрузка и возврат строки заказа | графа 9, пункты 1–2; [§17.1](00-conventions.md) |
| **снято 2026-09-10 (старшинство схемы)** · не остаётся: колонку удалила миграция `a1b2c3d4e5f6`, и отдавать поле, которого нет в таблице, сервер не может | графа 9, пункт 3 |
| **снято 2026-09-10 (работа, не решение)** · таблицей связи «товар ↔ поставщик» с ценой, единицей и сроком на самой связи; сегодня её нет ни одной — это незаконченный бэкенд, а не открытый вопрос | правило домена 11 |
| **снято 2026-09-10 (§13)** · остаётся, и он же прецедент для соседей: справочник отдаётся лёгким эндпоинтом, а не большим `pageSize`. Инвалидация ему не нужна — он читает то же хранилище, а не кэш | графа 9; [§13](00-conventions.md) |

Находки про код домена —
[`contract-sync-products-bugs.md`](../../plans/bugs/contract-sync-products-bugs.md),
БАГ-01…БАГ-15. Код этой работой не тронут.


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
| [П86](../../plans/api/audit/00-решения-владельца.md#p-86) | Повтор артикула внутри компании запрещён как среди действующих, так и среди архивных товаров. Архивирование не освобождает артикул. Между разными компаниями совпадение допустимо. |
| [П90](../../plans/api/audit/00-решения-владельца.md#p-90) | Неиспользуемую категорию можно убрать из каталога, даже если у перенесённых товаров остались значения её полей. Определения и введённые значения не уничтожаются, сохраняются для истории и восстановления по П73. Наличие собственных товаров или дочерних категорий по-прежнему блокирует удаление. Подтверждение кодом на удаление категории этим решением не расширяется. |
| [П91](../../plans/api/audit/00-решения-владельца.md#p-91) | Сотрудник с правом изменения товара может перенести его в другую категорию. Прежние значения полей сохраняются по П73; меняется набор видимых полей. Подсказка о неизменяемой категории и запрет в карточке должны быть сняты при реализации. |
| [П92](../../plans/api/audit/00-решения-владельца.md#p-92) | Восстановление — отдельное действие для сотрудника с правом изменения соответствующей сущности. Возвращается та же карточка и её связи; перед возвратом проверяются ограничения уникальности, в том числе артикула. Старые документы не переписываются. |
| [П93](../../plans/api/audit/00-решения-владельца.md#p-93) | Редактирование архивного товара запрещено. Перед изменением сведений его нужно явно восстановить. Это правило относится к товару; из ответа не выводится новое ограничение редактирования архивной услуги. |
| [П94](../../plans/api/audit/00-решения-владельца.md#p-94) | Средняя закупочная цена и средняя цена продажи рассчитываются и отображаются отдельно для каждой валюты. Операции в другой валюте не отбрасываются из показателей и не складываются с ней одним числом; пересчёт курсов по П23 не вводится. Копии средних обновляются по П72. |
| [П95](../../plans/api/audit/00-решения-владельца.md#p-95) | Поставщика с запросами цен, партиями или счетами архивируют: он исчезает из выбора для новых операций, но карточка, имя, реквизиты и исторические связи остаются читаемыми по правам. История запросов цен, происхождение партий и финансовые связи не удаляются каскадом. |
| [П96](../../plans/api/audit/00-решения-владельца.md#p-96) | Поставщик получает признак возможности закрыть нехватку только при наличии связи с конкретным товаром в нехватке. Принадлежности к категории или старого предложения цены самой по себе недостаточно. Это правило отметки и фильтра поставщиков; подбор получателей BCC по категориям из ТЗ 04.2 остаётся отдельным правилом. |
| [П114](../../plans/api/audit/00-решения-владельца.md#p-114) | Когда снижение минимального запаса устраняет нехватку, автоматически закрывается только созданная порогом запись, ещё не взятая в закупку. Уже начатая закупочная работа и нехватка конкретного заказа автоматически этим действием не закрываются. Это подтверждённая граница обратного пересчёта П57. |
