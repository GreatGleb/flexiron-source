# Этап 4а: импорт из прежней системы; заводской сертификат и плавка у партии

**Статус: план, сверен с кодом 2026-12-02 (прогон metal-trader-plans-rewrite).** Реализация не
начата. Черновик ночи 2026-12-01 переписан целиком: каждое утверждение о коде ниже проверено
грепом или чтением и дано ссылкой `путь:строка` (пути фронта — от `frontend_vue/src/`, если не
сказано иное). Что из черновика оказалось неверным — раздел 8.
**Требования:** [metal-trader-feedback-2026-11-plan.md](metal-trader-feedback-2026-11-plan.md) —
«Переход без потерь», этап 4а в таблице «Порядок»; [П137](../api/audit/00-решения-владельца.md#p-137)
п. 1 (остаток — сумма движений, начальные остатки — импортом), п. 8 (сертификат 3.1 и плавка у
партии, выдаются с отгрузкой), п. 9 (импорт универсальный: Excel/CSV с сопоставлением колонок
для товаров, клиентов, поставщиков, остатков по партиям, цен и истории продаж).
**Решения владельца, на которые план опирается:** П136 (различия — настройки), П137 п. 1, 5, 8, 9;
П94 (валюты не складываются — история продаж хранится в своей валюте); П144 (поля товара этапа 1);
П152 (курса в системе нет).
**Зависит от:**
- **Этап 1 — целиком**, как в таблице «Порядок» плана-требования
  (`metal-trader-feedback-2026-11-plan.md:383`, графа «Зависит от» = 1).
  Ветка этапа берётся от основной после слияния этапа 1. Машинный признак слияния — файл `frontend_vue/src/domain/measure.ts`
  (новый модуль этапа 1, `metal-trader-stage1-plan.md:131`, `:279`); на 2026-12-02 его нет. Нет
  файла — задача 0 падает с причиной «этап 1 не слит».
- **Этап 2 — для бэкенд-задач 11–13а**, как требует `orders-backend-plan.md`, раздел А3, строка «4а (импорт, 3.1, плавка)» («зависит от
  этапа 2 целиком»): модель `historical_sales` ложится в модуль `orders`, который строит этап 2, а
  ревизии Alembic обоих этапов иначе разошлись бы веткой. Машинный признак — хотя бы один
  `backend/app/modules/orders/features/*/action.py`; на 2026-12-02 в `features/` только
  `__init__.py`. Задача 13а (сертификаты отгрузки на сервере, Р4а-12, Р4а-13) опирается на
  `ship-plan`, `status-plan` и отгрузки, которые строит этап 2 (`orders-backend-plan.md:479-480`,
  шаги С6 и С7): после слияния этапа 2 серверные отгрузки есть, и сертификаты к ним — работа этого
  этапа, а не чужого (в `orders-backend-plan.md` сертификатов нет: `grep -n -i "certificat\|сертификат"`
  → пусто). Фронтовые задачи 0–10 и 14 этапа 2 не ждут. Как прогон поступает, если этап 2 не
  слит, — задача 0, п. 1.
- **Этап 5 — не зависимость, а стык** (решение Р5-16 плана [этапа 5](metal-trader-stage5-price-history-plan.md); номера строк того плана
  не даются — его файл правится параллельно):
  кто из этапов 4а и 5 идёт вторым, тот подключает импортированную историю к функции фактов продаж.
  Здесь это условные шаги задач 9 и 13 (Р4а-8).
- **Этап 4 — не зависимость, а стык** по тому же правилу «кто вторым, тот подключает»: марка и
  геометрия товара становятся полем `profile` (с `gradeId`) на этапе 4; если он слит раньше этого
  этапа, адаптер товаров импортирует их сам (условные шаги задач 9 и 13, Р4а-6), если позже —
  подключение записывается в план этапа 4 (задача 0, п. 5).
- Этапы 3 и 4 читают отсюда поля партии; что они ждут и как их планы сводятся с этим — задача 0,
  п. 5 (Р4а-9).
**Скилы:** `create-plan.md` (форма, раздел «План для автономного прогона»), `create-page.md`
(фазы 0–10 — для страницы импорта, задача 10), `vue-rules.md` (весь), `verify.md` (цикл и
линзы), `api-contract.md` (задача 1), `create-api-feature.md` (задачи 11–13а).

Ветка: `feat/orders-stage4a-import-certificates` от `main`.

---

## 1. Замер (2026-12-02) — от чего план отталкивается

Каждая строка проверена в этой сессии; команда или место — в правой колонке.

| # | Факт | Где |
|---|---|---|
| З1 | **Импорта нет нигде.** Ни разбора CSV/XLSX, ни страницы, ни эндпоинта: `grep -rlE "papaparse\|xlsx\|parseCsv\|csv\.reader\|DictReader\|importJob\|import_job" frontend_vue/src backend/app` — пустой вывод, код выхода 1 | греп |
| З2 | Библиотек таблиц нет: в `frontend_vue/package.json` нет `xlsx`/`exceljs`/`papaparse`; в `backend/requirements.txt` нет `openpyxl` (11 строк, ни одной для таблиц) | `backend/requirements.txt:1-11` |
| З3 | Выгрузки CSV две, обе неполноценны: склад — `exportWarehouseData` (`services/warehouseService.ts:281`), мок отвечает литералом `'mock-csv-data'` (`services/mocks/warehouse.ts:1950-1952`) — БАГ-27 (`roo_code/plans/bugs/contract-sync-warehouse-bugs.md:952`); поставщики — `mockExportSuppliersCsv` склеивает поля `join(',')` без кавычек (`services/mocks/suppliers.ts:541-557`). Клиент `apiGet` читает только JSON (`services/api.ts:142`), то есть настоящий `text/csv` не прочтёт | места |
| З4 | Типы движений: `receipt`, `expense`, `transfer`, `write-off`, `return`, `return-to-supplier`, `correction`, `production`, `sale`, `storage`, `offcut` | `types/warehouse.ts:7-18` |
| З5 | **Создание партии в моке не пишет движения:** количество партии — поле записи, `receipt`-движение лишь доливает в существующую партию (`services/mocks/warehouse.ts:1352-1357`). Создание вызывает `notifyBatchReceived` | `services/mocks/warehouse.ts:739-859`, `:857` |
| З6 | У партии: `lotCode` (строка), `certificateRef` (строка, «номер сертификата качества»), `files?: WarehouseBatchFile[]` — у файла нет вида. Плавки, вида сертификата по EN 10204, происхождения партии нет | `types/warehouse.ts:53-59`, `:63-157`, `:111` |
| З7 | **Файлы партии мок теряет (БАГ-09, открыт):** создание ставит `files: []`, игнорируя `fileIds` (`services/mocks/warehouse.ts:835`); правка делает `Object.assign(batch, delta)` — массив ложится полем `fileIds`, `files` не меняется (`:804`). Композабл карточки шлёт в `fileIds` только НОВЫЕ id (`composables/useWarehouseBatch.ts:264-266`), тип при этом обещает «replaces existing» (`types/warehouse.ts:241-242`) | `contract-sync-warehouse-bugs.md:285` |
| З8 | Себестоимость партии — только в базовой валюте: чужая — отказ `BATCH_CURRENCY_NOT_BASE` | `services/mocks/warehouse.ts:781-785`; `types/warehouse.ts:91-99` |
| З9 | Уникальные ключи справочников. Клиент: `companyCode` обязателен, дубль — 409 `CONFLICT` в моке (`services/mocks/clients.ts:1083`, `:1123-1126`); на бэкенде уникальны и `company_code`, и `vat_code` (`backend/app/modules/clients/shared/models.py:35-36`). Поставщик: `companyCode` нет вовсе, `vatCode` только в карточке (`types/supplier.ts:43`), имя — `TranslatedString` (`:14`); на бэкенде `vat_code` nullable (`backend/app/modules/suppliers/shared/models.py:48`). Товар: `sku: string \| null` (`types/product.ts:95`), на бэкенде nullable и не уникален (`backend/app/modules/products/shared/models.py:105`) | места |
| З10 | Код единицы → id справочника умеет только приватный хелпер склада `_resolveUomId` (сравнивает `code.en/ru/lt`, при промахе возвращает сам код) | `services/mocks/warehouse.ts:79-84` |
| З11 | Средняя цена продажи — производная от отгрузок (`registerProductSalesLookup`, `services/mocks/orders.ts:1358`); сид держит `avgSalePrice: null` намеренно (`services/mocks/products.ts:31`). Прошлых продаж вне заказов система не знает. Перевод средней на «по валютам» и на общую функцию продаж — задача этапа 5 (Р5-1 его плана) | места |
| З12 | Загрузка файла: фронт — `apiUpload(path, file)` шлёт одно поле `file` (`services/api.ts:304-318`), мок разбирает только путь `/api/uploads` и держит `File` в руках (`services/mocks/index.ts:1893-1913`). Бэкенд — `POST /api/uploads` есть (`backend/app/core/uploads/action.py:26`), лимит 20 МБ, белый список MIME: pdf, docx, **xlsx**, png, jpeg — **`text/csv` в нём нет** (`backend/app/core/config.py:35-42`) | места |
| З13 | Идемпотентность: клиент — `newIdempotencyKey()` (`services/api.ts:321`); сервер — модуль `idempotency`, функции `begin_attempt`/`complete_attempt` (`backend/app/modules/idempotency/internal_api/interface.py:42`, `:95`), вызывающих пока нет | места |
| З14 | Бэкенд по сущностям импорта: товары — слайсы `create_product`, `patch_product` есть; клиенты — `write_clients` есть, `internal_api` у модуля **нет**; поставщики — слайсов записи нет (`card_config`, `supplier_reference`); склад — только чтение (`list_batches`, `list_movements`, `batch_audit`), `internal_api/interface.py` склада — пустой докстринг. У партии на бэкенде `certificate_ref` (`warehouse/shared/models.py:68`) и `file_ids` JSON (`:74`), у которого нет ни читателя, ни писателя (`grep -rn file_ids backend/app` — только это объявление и чужие модули) | `ls backend/app/modules/*/features`, греп |
| З15 | Новый модуль бэкенда подхватывается сам: роутеры — обходом `action.py` (`create-api-feature.md` «Регистрация автоматическая»), модели — строкой в `backend/alembic/_alembic_imports.py`. Сторож `backend/tests/test_error_catalogue.py` требует, чтобы каждый код отказа модуля `<м>` был назван в `roo_code/roo-context/api/<м>.md` | места |
| З16 | **Домен контракта — первый сегмент пути** (`services/contractInventory.ts:132-135`), а домен считается сведённым, если есть файл `api/<домен>.md` (`:356-366`). Значит путь `/api/import-profiles` ушёл бы в несуществующий домен `import-profiles` — профили обязаны жить под `/api/imports/...` | места |
| З17 | Настройки: роуты-дети `SettingsLayout` (`router/index.ts:369-420`), у макета страничная кнопка Save/Cancel (`views/admin/settings/SettingsLayout.vue:497-511`) — макет clean-slate. Вкладки — `SETTINGS_TABS` с полем `flag` (`:62-106`), образец вкладки под флагом — `settingsAuditLog` (флаг в `types/features.ts:23`, `config/featureFlags.ts:27`, `tests/e2e/helpers/flags.ts:34`, роут `router/index.ts:417`) | места |
| З18 | Отгрузка: план `planShipment` отдаёт по строке `consume: OrderLineAllocation[]` — какие партии и обрезки уйдут (`services/mocks/orders.ts:3322-3347`, `:3114`); из него строятся и диалог отгрузки `mockPlanOrderShipment` (`:3252`), и план смены статуса `mockPlanStatusTransition` (`:1777`). Отгрузка пишет по движению `sale` на каждую потреблённую долю с `referenceType: 'order-shipment'`, у обрезка — на родительскую партию (`:3351-3366`); найти их — `mockGetMovementsFor` (`services/mocks/warehouse.ts:1467`) | места |
| З19 | Категории — дерево (`parentId`, `types/category.ts:25-35`); в моке стальной сортовой прокат — `cat-7` балки, `cat-8` швеллеры, `cat-9` уголки, `cat-10` арматура, все дети `cat-1` «Металл» (`services/mocks/categories.ts:516`, `:640`, `:750`, `:867`) | места |
| З20 | В UI партии сертификат — одно текстовое поле `certificateRef` (`views/admin/warehouse/WarehouseBatchCreatePage.vue:713-735`, `views/admin/warehouse/WarehouseBatchCard.vue:987-1009`), файлы — `DropZone` + `FileItem` (`WarehouseBatchCard.vue:15-16`). Диалог отгрузки — `data-test="ship-modal"` (`views/admin/orders/OrderCardPage.vue:2436`), панель отгрузок — `order-shipments` под флагом `orderShipments` (`:185`, `:1876`) | места |
| З21 | Права: сервер матрицу не применяет нигде, фронт спрашивает право только в заказах (`roo_code/roo-context/api/00-conventions.md` §6.9) | § 6.9 |
| З22 | Бэкенд-тесты читают файлы фронта по пути от корня репозитория — прецедент `backend/tests/modules/clients/test_clients_write.py:46-47` (`countries.ts`). Значит общие фикстуры «фронт ↔ бэкенд» возможны без копий | место |

---

## 2. Решения без владельца

Владелец поручил решать по логике ERP (П137) и делать различия заказчиков настройками (П136).
Каждое решение ниже записывается в реестр задачей 0 (номера — следующие свободные после П152 на
момент записи; занятость проверяется грепом, а не берётся из этого плана).

**Р4а-1. Импорт — серверная операция «загрузить → сопоставить → проверить → применить».**
Задание (`ImportJob`) хранит файл, сущность, настройки разбора, сопоставление колонок, результат
проверки по строкам и итог. Применение — **одной транзакцией**: все строки или ни одной.
Частично применённый справочник хуже отсутствующего: половина товаров без остатков выглядит как
настоящие данные. Повтор применения — по `Idempotency-Key` (З13), повтор уже применённого —
отказ `IMPORT_ALREADY_APPLIED`. Отката применённого импорта нет: созданные записи сразу начинают
жить (их кладут в заказы), а удаление чужой жизни — не откат; задание хранит список созданных и
обновлённых id — это журнал.

**Р4а-2. Проверка — это применение, откатанное в конце. Одно правило, а не два.**
Проверка прогоняет каждую строку через ТУ ЖЕ функцию создания или правки, что и форма сущности
(в моке — `mockCreateClient`, `mockCreateProduct`, `mockCreateBatch`…; на сервере — функции
`internal_api` модулей), внутри транзакции, которая откатывается всегда. Ошибка строки
ловится и записывается в результат строки, проход идёт дальше. Своих валидаторов полей у импорта
нет — иначе «обязательное поле клиента» жило бы в двух местах (Л5; корень трёх аудитов заказов).
Своё у импорта — только то, чего у формы нет вовсе: разбор текста в значение (число, дата),
поиск ссылки по коду или имени и **ключ совпадения** (Р4а-6), который решает «создать / обновить /
пропустить». Ключ совпадения не отказывает строке — он выбирает действие; отказ строке даёт только
функция формы.
Применение повторяет тот же проход без отката; любая ошибка строки — откат всего и отказ
`IMPORT_HAS_ERRORS` (данные могли измениться между проверкой и применением — проверка внутри
применения это ловит). Мок держит транзакцию тем же способом: снимок зарегистрированных
хранилищ и восстановление на месте (`mocks/mockTransaction.ts`, задача 7). Счётчики id при
откате не возвращаются — пропуски номеров допустимы, как у последовательностей БД.

**Р4а-3. Форматы и разбор.** CSV и XLSX. CSV: кодировка — автоопределение (строгий UTF-8, с BOM
или без; не декодируется — Windows-1257, балтийская однобайтовая) с ручным выбором из `utf-8`,
`windows-1257`, `windows-1251`, `iso-8859-13`; разделитель — автоопределение из `,` `;` `\t`
(по первой непустой строке вне кавычек) с ручным выбором; кавычки — RFC 4180 (удвоенная кавычка,
перевод строки внутри кавычек). XLSX — `openpyxl` только для чтения, `data_only=True` (формулы
значениями), выбор листа, объединённые ячейки — значением левой верхней. Строка заголовков —
настройка задания (по умолчанию 1). Числа: десятичный разделитель — настройка задания `','` |
`'.'`, пробелы и неразрывные пробелы в числе — разделители разрядов. Даты: `ГГГГ-ММ-ДД` и
`ДД.ММ.ГГГГ`; дата ячейкой XLSX — как есть; всё прочее — ошибка строки (`ДД/ММ` против `ММ/ДД` не
угадывается). Лимиты: файл 20 МБ (тот же `max_upload_size_mb`, З12), 50 000 строк данных.

**Р4а-4. XLSX в моке не разбирается — и это записано как отличие мока, а не скрыто.** Мок
отвечает на XLSX отказом `IMPORT_FORMAT_UNSUPPORTED` с полем `detail: 'xlsx_server_only'`;
страница показывает «XLSX разбирается сервером; в демо — CSV». Отличие вносится в §18
`00-conventions.md` («Чем мок отличается от обязанностей сервера»). Вторую реализацию разбора
XLSX на фронте не заводим: это не правило домена, а формат файла, и сервер его читает
библиотекой. Разбор CSV в моке есть — без него демо не работает вовсе; его совпадение с
сервером доказывается общими фикстурами (задачи 3 и 12, З22).

**Р4а-5. Сопоставление и профили.** Пользователь сопоставляет колонки файла с полями сущности;
список полей сущности отдаёт сервер (`GET /api/imports/entities`), страница его не хранит.
Автоподбор: сначала профиль, у которого набор заголовков совпадает с файлом (нормализация —
обрезка, нижний регистр, схлопывание пробелов); иначе — по совпадению заголовка с ключом поля
или с его `aliases` (служебный список синонимов поля: `sku`, `code`, `kodas`, `артикул`…, без
единого значения заказчика). Профиль сохраняется под именем по кнопке; встроенных профилей «под
ERP X» нет (П137 п. 9). Одна колонка — одно поле; два столбца на одно поле — отказ
`IMPORT_MAPPING_DUPLICATE`; не сопоставлено обязательное поле — `IMPORT_MAPPING_INCOMPLETE`.

**Р4а-6. Сущности, ключи «уже есть», режимы.**

| Сущность | Ключ совпадения | При совпадении | Ссылки строки |
|---|---|---|---|
| `products` | `sku`, иначе имя (любая локаль, без регистра) | режим задания: `skip` / `fill_empty` / `overwrite` | категория (по имени, обязана существовать), единицы (по коду, З10), валюта (по коду) |
| `clients` | `companyCode`, иначе `vatCode` | тот же режим | — |
| `suppliers` | `vatCode`, иначе имя (у поставщика `companyCode` нет — З9) | тот же режим | валюта |
| `opening_stock` | товар + `batchNumber` + `heatNumber` (пустая плавка — пустая строка ключа) | пропуск с предупреждением `ROW_ALREADY_IMPORTED`, как у истории; режима нет | товар (обязан существовать), поставщик (если колонка есть) |
| `prices` | товар | всегда правка цены (`price`, `priceQuantity`, `currencyId`, `priceUomId` этапа 1) | товар |
| `sales_history` | `externalRef`, иначе (дата, клиент, товар, количество, цена, валюта) | дубль — пропуск с предупреждением | товар (обязан), клиент (не найден — предупреждение, Р4а-8) |

Ссылка на несуществующее — **ошибка строки, а не создание на лету**: товар, созданный из строки
остатков, получил бы пустые единицы, а единицы — фундамент пересчёта (этап 1). Мастер подсказывает
порядок: поставщики и клиенты → товары → цены → остатки → история. **Категории не импортируются**
— их десятки, а не тысячи, заводятся руками до импорта; несуществующая категория — ошибка строки
с её именем. Пользовательские поля категорий как таковые не импортируются: геометрия и марка
становятся первоклассным полем товара на этапе 4 — `profile: ProductProfile | null` с `shape`,
`dimsMm`, `gradeId`, `weightSource` и справочник `Grade` с полем `name` (Р4-3 и §3 его плана;
номера строк плана этапа 4 не даются — файл правится параллельно, места искать
`grep -n "Р4-3\|interface ProductProfile\|interface Grade" roo_code/plans/orders/metal-trader-stage4-price-cutting-plan.md`).
Список полей адаптера — данные, а не разметка страницы, поэтому марка и геометрия входят в него
**условно, по правилу «кто вторым, тот подключает»** (как Р5-16 у истории продаж):
- этап 4 слит раньше этого этапа (машинный признак — `grep -n "ProductProfile"
  frontend_vue/src/types/product.ts` находит строку; на 2026-12-02 пусто) — адаптер товаров
  получает поля `profile.shape` (значение вне `ProfileShape` — `ROW_ENUM_INVALID`),
  `profile.dimsMm.d/a/b/t` (`ROW_NUMBER_INVALID`), `profile.weightSource` и `grade` — ссылку на
  марку по имени (точное совпадение без регистра; нет — `ROW_REF_MISSING`, две —
  `ROW_REF_AMBIGUOUS`; марки на лету не создаются, как и категории). Обязательность ключей
  `dimsMm` по форме — та же функция домена этапа 4, что у формы товара, а не своя таблица (Л5).
  Имена полей — из типов в коде на момент задачи; не найдено — ошибка задачи с именем поля;
- этап 4 не слит — полей нет, а подключение адаптера к `profile` записывается в план этапа 4
  (задача 0, п. 5), чтобы второй этап его сделал. Марка при этом не теряется: товары повторно
  импортируются тем же файлом в режиме `fill_empty` после слияния этапа 4 (`profile = null`
  считается пустым полем).

Ключ остатков включает плавку, потому что поставка из нескольких плавок приходит несколькими
партиями с одним `batchNumber` (Р4а-9): по одному номеру партии такие строки были бы
«дублями» друг друга. Совпадение с уже существующей партией — **пропуск**, а не ошибка: это ключ
совпадения (Р4а-2), а не валидатор поля. Он защищает от второго импорта того же файла новым
заданием — повтор того же задания и так отказ `IMPORT_ALREADY_APPLIED` (Р4а-1). Две строки файла с
одним ключом — `ROW_DUPLICATE_IN_FILE`, как у всех сущностей.

**Р4а-7. Начальный остаток — партия с происхождением `opening_balance`, а не новый тип
движения.** В моке количество партии рождается её созданием, а не движением (З5); новый тип
`opening` пришлось бы научить статусам партии, агрегатам, фильтру журнала и переводам — ради
того, что уже выражается одним полем. Партия получает `origin: 'receipt' | 'opening_balance'`
(неизменяемое, по умолчанию `'receipt'`). Остаток по-прежнему складывается из партий и их
движений (П137 п. 1): импорт не пишет число в клетку и **не пишет `stock_items`** на бэкенде.
Дата прихода — из файла (FIFO упорядочивает по ней — у старого металла должна остаться старая
дата), иначе дата отсечки задания (`cutoffDate`, обязательна для этой сущности). Себестоимость — в
базовой валюте (З8; колонка валюты, если сопоставлена, обязана совпадать с базовой, иначе ошибка
строки `BATCH_CURRENCY_NOT_BASE` — тот же отказ, что у формы); пустая — партия без цены.
Количество — в складской единице товара; колонка единицы, если есть, обязана совпадать с ней,
иначе ошибка строки `ROW_UNIT_MISMATCH`. Пересчёт единиц при импорте не делается, хотя домен
этапа 1 к этому моменту слит: остаток, пересчитанный по коэффициенту товара, выглядел бы как
факт, а был бы расчётом — расхождение единицы в файле человек правит в файле. Уведомление
«партия принята» для начального остатка **не шлётся**: это не приход, и тысяча уведомлений за
один импорт — шум.

**Р4а-8. История продаж — отдельная сущность `HistoricalSale` в домене заказов.** Строка: дата,
клиент (`clientId` или `null` + `clientName` — клиент прежней системы мог не переехать), товар
(обязателен), количество, единица (из справочника), цена за единицу, валюта (из справочника; не
пересчитывается — П94, П152), `externalRef`, номер документа прежней системы, `importJobId`.
Хранение: мок — `mocks/historicalSales.ts`; сервер — таблица `historical_sales` модуля `orders`
(продажи — домен заказов; импорт пишет через `orders/internal_api`). **Читает её только функция
продаж этапа 5** (Р5-1 его плана: средняя цена продажи и история цен); склад, финансы, выручка
месяцев, дашборд и аналитика её не видят — иначе прошлые продажи без отгрузок исказили бы остатки
и отчёты. Читатель отсюда — экспорт функции `historicalSalesFor(productId)`.

Подключение к функции продаж — по решению Р5-16 плана этапа 5
(`metal-trader-stage5-price-history-plan.md`, раздел 2): **кто из этапов 4а и 5 идёт вторым, тот
подключает**. Порядок между ними не задан (этап 4а зависит от 1, этап 5 — от 1 и 2), поэтому
здесь подключение — **условный шаг** с машинным признаком:
- **мок** (задача 9): `grep -n "saleFactsFor" frontend_vue/src/services/mocks/products.ts` —
  функция фактов этапа 5 (задача 3 его плана, п. 3 «Товары»).
  Нашлось — этап 5 слит: `saleFactsFor` дописывает к фактам отгрузок факты из
  `historicalSalesFor(productId)` с `source: 'import'`, `orderId`/`orderNumber`/`shipmentId` =
  `null`, `lineNet` = `round2(unitPrice × quantity)`, `lineCost` = `null` (себестоимости прошлой
  продажи у системы нет), `measure` = `null`; прочие поля — один в один. Поля берутся из типа
  `SaleFact` в коде на момент задачи, а не из этого плана; у типа есть поле, которого здесь нет, —
  ошибка задачи с его именем. Средняя (`averageSalePrices`) получает импорт сама — второй
  формулы нет. Не нашлось — этап 5 не слит: шаг не делается, запись в журнал «подключит этап 5
  (Р5-16)»; средняя цена товара здесь тогда **не меняется**;
- **сервер** (задача 13): `test -d backend/app/modules/orders/features/sales_history` — слайс
  Р5-17 этапа 5, который живёт в модуле заказов (путь в `products` его план отвергает). Есть —
  строки `HistoricalSale` (задача 12) дописываются в **единственную** серверную функцию фактов
  продаж `orders/internal_api.list_sales_lines` (задача 22 этапа 2; этап 5 читает факты только из
  неё — его Р5-1 и задача 8, проверка `grep -rn "def list_.*sale" backend/app/modules` → одна
  функция) с `source = 'import'`, `order_id`/`shipment_id` = `null`, себестоимостью и маржой
  `null`; отображение полей — то же, что у мока выше. Отдельного чтения `historical_sales` в
  репозитории слайса истории нет — это был бы второй источник «что продано». Нет слайса — запись
  в журнал «подключит этап 5 (Р5-16)».

**Р4а-9. Сертификат у партии: плавка, вид, файл; марка и стандарт — у товара.** Новые поля
партии: `heatNumber: string | null` (номер плавки), `certificateType: '2.1' | '2.2' | '3.1' |
'3.2' | null` (вид документа по EN 10204). `certificateRef` остаётся — номер документа
сертификата. Марку и стандарт партия **не дублирует**: это свойства товара (этап 4 делает марку
первоклассным полем товара — `profile.gradeId`, Р4-3 его плана; стандарт `f-1-2` там остаётся
полем категории — `grep -n "f-1-2" roo_code/plans/orders/metal-trader-stage4-price-cutting-plan.md`),
а вторая марка у партии разошлась бы с первой.
Одна плавка на партию: поставка из нескольких плавок принимается несколькими партиями с одним
`batchNumber` (уникальности номера у партии нет — `mockCreateBatch` её не проверяет, З5); ключ
импорта остатков поэтому включает плавку (Р4а-6).

**Стык с этапами 3 и 4.** Их планы писались под черновик этого плана, где у партии была марка.
Оба файла на 2026-12-02 правятся параллельно, поэтому номера их строк здесь не даются — места
ищутся грепом, состояние на момент сверки такое:
- этап 3 — **уже сведён**: в форме `DocumentLine.batches` у партии только `heatNumber` и
  `certificateType` с комментарием «марки у партии нет — она в grade строки (Д20, Д24)», в
  «Связях» — «этап 4а — заполнить `heatNumber`/`certificateType`… марку партия не несёт (Р4а-9)»
  (`grep -n "марки у партии нет\|4а" roo_code/plans/orders/metal-trader-stage3-documents-plan.md`).
  Правки не требует;
- этап 4 — **по марке сведён**: З29 говорит «Этап 4а марку у партии **не заводит**», раздел
  стыковки — «**Этап 4а** марку у партии не заводит (Р4а-9, З29)… стыка по данным нет»
  (`grep -n "4а" roo_code/plans/orders/metal-trader-stage4-price-cutting-plan.md`). Не сведён
  **импорт**: `grep -n -i "импорт\|адаптер"` по плану этапа 4 находит только импорт функций в
  коде, а не адаптер товаров, — а стык по данным есть: марка и геометрия товара входят в адаптер
  товаров (Р4а-6) тем этапом, который идёт вторым.
Решение: марка в документе по партии — **марка товара строки**, та же, что отдаёт шов
`documentLineAttributes(product)` этапа 3 (его решение Д24),
который наполняет этап 4. Все партии одной строки — один товар, значит одна марка; отдельная
марка партии в `DocumentLine.batches` — дубль. Этот план своих полей марки не заводит; сверку
планов 3 и 4 и запись стыка импорта в план этапа 4 делает задача 0, п. 5 — тем же действием,
которым решение пишется в реестр.

**Р4а-10. Файлы партии получают вид, а отправка — полный набор.** `WarehouseBatchFile.kind:
'mill_certificate' | 'other'` (у существующих — `'other'`). Создание и правка партии принимают
`files: Array<{ fileId: string; kind: BatchFileKind }>` — **полный новый набор**, а не
добавку; `fileIds` удаляется. Это закрывает БАГ-09 (З7) и заодно противоречие «тип обещает
замену, композабл шлёт добавку». Мок разворачивает `fileId` в файл по метаданным загрузки
`uploadedFiles.get(fileId)` — так уже делают маршрут файлов заказа (`services/mocks/index.ts:1238-1244`,
берёт имя) и правка платежа финансов (`:1574-1582`, передаёт резолвер в `mockPatchPayment`);
образец для партии — второй. Бэкенд — таблица
`warehouse_batch_files` (`batch_id`, `file_id` → `uploaded_files` с `RESTRICT`, `kind`,
`position`) по образцу документов платежа (`00-conventions.md` §16); неиспользуемая колонка
`file_ids` (З14) удаляется той же миграцией после повторного грепа на читателей.

**Р4а-11. Требование сертификата — настройка категории, наследуемая вниз.** `Category.
requiresMillCertificate: boolean` (по умолчанию `false`); действует, если включено у категории
товара или у любого её предка — ребёнок требование родителя не снимает. Демо-сид: включено у
`cat-7`…`cat-10` (стальной сортовой прокат, З19), у цветного — выключено (П136: заказчику А
правило не мешает). Состояние партии **выводится**, а не хранится (§17 соглашений):
`certificateStatus: 'not_required' | 'complete' | 'missing'`, где `complete` = есть
`heatNumber`, есть `certificateType` и есть хотя бы один файл `mill_certificate`.

**Р4а-12. Нет сертификата — предупреждение при отгрузке, не отказ.** Бумага часто приходит
позже металла; отказ остановил бы склад. План отгрузки (`ShippableLine`) и план смены статуса
(`StatusTransitionPlan`) получают `certificateGaps` — партии с `certificateStatus = 'missing'`
из `consume` плана. Считает их **одна** функция над `ShipmentPlan`, которую зовут оба плана (З18,
Л5). Диалог отгрузки и подтверждение статуса показывают список; подтвердить можно.

**Р4а-13. Сертификаты отгрузки выводятся из её движений.** `GET /api/orders/:id/shipments/
:shipmentId/certificates` → по партиям из движений `sale` этой отгрузки (обрезок — родительская
партия, З18): номер партии, товар, плавка, вид, номер документа, файлы `mill_certificate`.
Хранить список отдельно нельзя — он бы разошёлся с движениями. Его читают панель отгрузок
(здесь), документ «сертификат по фактуре» и вложения письма (этап 3, Д10 его плана). Партии из
движений выводит **одна** функция на оба этапа — `shipmentBatches(movements)` в
`src/domain/shipmentBatches.ts` (Д20 плана этапа 3: `sale` минус обратные, по `(productId,
batchId)`, обрезок уже несёт родительскую партию — `src/services/mocks/orders.ts:3594`); кто из
этапов 3 и 4а первым, тот заводит, второй зовёт; на сервере — один порт в
`backend/app/modules/orders/shared/`.

**Р4а-14. Страница — `/admin/settings/import`, вне макета настроек.** Импорт — процесс с
немедленными шагами на сервере (quick-action), а `SettingsLayout` — clean-slate форма с общей
кнопкой Save (З17): внутри неё кнопка Save висела бы над мастером, которому нечего сохранять.
Роут — сосед `SettingsLayout` в детях `settings` (сайдбар подсвечивает «Настройки» по префиксу
пути `/admin/settings`, `components/admin/AdminSidebar.vue:41`). Вход — `router-link` в шапке
страницы настроек (питфолл #21). Флаг страницы `adminImport`, по умолчанию **`false`**, пока
нет сервера (`create-plan.md` шаг 2); в `ALL_FLAGS_ENABLED` — `true`. Включает его задача 13.

**Р4а-15. Права.** Механизма прав нет (З21), поэтому UI права не спрашивает. В контракт
записывается обязанность сервера: импорт сущности X требует `create` на X, а режимы
`fill_empty`/`overwrite` и цены — ещё и `edit` (§6.2: операция — одно из четырёх действий);
колонки себестоимости остатков — право видеть себестоимость (§6.7).

**Р4а-16. Задания не удаляются; незаконченное можно продолжить.** Журнал — `GET /api/imports`;
страница открывает задание по `?job=<id>`. Файл задания живёт, пока живёт задание.

**Р4а-17. Выгрузки в этом этапе нет.** «Экспорт по всем спискам» — гипотеза плана-требования, не
требование П137; чинить его надо с БАГ-27 и клиентом, умеющим читать не-JSON (З3), — это
отдельный план. Шаблон CSV для заполнения (одна строка заголовков по полям сущности) мастер
собирает на клиенте из `GET /api/imports/entities` — это не выгрузка данных.

---

## 3. Формы (TypeScript) — истина для задач 1–10

```ts
// types/import.ts — новый файл
export type ImportEntity =
  | 'products' | 'clients' | 'suppliers' | 'opening_stock' | 'prices' | 'sales_history'
export type ImportMatchMode = 'skip' | 'fill_empty' | 'overwrite'
export type ImportJobStatus = 'uploaded' | 'mapped' | 'validated' | 'invalid' | 'applied'
export type ImportFieldType = 'string' | 'number' | 'date' | 'uom' | 'currency' | 'ref' | 'enum'

export interface ImportField {
  key: string                       // 'sku', 'companyCode', 'heatNumber'…
  type: ImportFieldType
  required: boolean
  /** Служебные синонимы заголовка для автоподбора (Р4а-5). Без значений заказчиков. */
  aliases: string[]
  /** Для 'enum' — допустимые значения (например виды EN 10204). */
  options: string[]
}
export interface ImportEntityInfo { entity: ImportEntity; fields: ImportField[]; matchModes: ImportMatchMode[] }

export interface ImportParseSettings {
  sheet: string | null              // XLSX; null у CSV
  encoding: 'utf-8' | 'windows-1257' | 'windows-1251' | 'iso-8859-13' | null   // null у XLSX
  delimiter: ',' | ';' | '\t' | null                                             // null у XLSX
  decimalSeparator: ',' | '.'
  headerRow: number                 // 1-based
}

export interface ImportJob {
  id: string
  entity: ImportEntity
  fileName: string
  format: 'csv' | 'xlsx'
  status: ImportJobStatus
  settings: ImportParseSettings
  sheets: string[]                  // [] у CSV
  headers: string[]
  /** До 20 строк образца — строки как есть, до приведения типов. */
  sample: string[][]
  /** Заголовок колонки → ключ поля; null — колонка не импортируется. */
  mapping: Record<string, string | null>
  matchMode: ImportMatchMode | null // null у сущностей без режима
  cutoffDate: string | null         // обязательна у opening_stock
  summary: ImportSummary | null     // null до первой проверки
  createdBy: { userId: string; name: string }
  createdAt: string
  appliedAt: string | null
}
export interface ImportSummary {
  total: number; ok: number; warnings: number; errors: number
  created: number; updated: number; skipped: number
}
export type ImportJobListItem = Pick<ImportJob,
  'id' | 'entity' | 'fileName' | 'status' | 'summary' | 'createdBy' | 'createdAt' | 'appliedAt'>

export interface ImportRowMessage { level: 'error' | 'warning'; code: string; field: string | null }
export interface ImportRowResult {
  row: number                       // номер строки в файле, 1-based, с учётом заголовка
  status: 'ok' | 'warning' | 'error'
  action: 'create' | 'update' | 'skip' | null
  messages: ImportRowMessage[]
  /** Ключевые значения строки для показа (сопоставленные поля, до 6). */
  preview: Record<string, string>
  /** Id созданной или обновлённой записи — только у применённого задания. */
  recordId: string | null
}
export interface ImportProfile {
  id: string; entity: ImportEntity; name: string
  headers: string[]; mapping: Record<string, string | null>
  settings: Pick<ImportParseSettings, 'delimiter' | 'decimalSeparator' | 'headerRow'>
}

// types/order.ts — история продаж (Р4а-8)
export interface HistoricalSale {
  id: string; date: string
  clientId: string | null; clientName: string
  productId: string
  quantity: number; unit: string    // код строки заказа, как OrderItem.unit
  unitPrice: number; currency: string
  externalRef: string | null; documentNumber: string | null
  importJobId: string
}

// types/warehouse.ts — изменения (Р4а-7, Р4а-9…11)
export type BatchOrigin = 'receipt' | 'opening_balance'
export type MillCertificateType = '2.1' | '2.2' | '3.1' | '3.2'
export type BatchFileKind = 'mill_certificate' | 'other'
export type CertificateStatus = 'not_required' | 'complete' | 'missing'
export interface BatchFileRef { fileId: string; kind: BatchFileKind }
// WarehouseBatchFile += kind: BatchFileKind
// WarehouseBatch += origin: BatchOrigin; heatNumber: string | null;
//                   certificateType: MillCertificateType | null; certificateStatus: CertificateStatus
// BatchListItem  += heatNumber: string | null; certificateStatus: CertificateStatus
// BatchCreatePayload += heatNumber?, certificateType?, files?: BatchFileRef[]   (origin НЕ принимается — его ставит импорт)
// BatchPatchPayload  += heatNumber?, certificateType?, files?: BatchFileRef[];  − fileIds

// types/category.ts — Category += requiresMillCertificate: boolean

// types/order.ts — сертификаты отгрузки (Р4а-12, Р4а-13)
export interface CertificateGap { lineId: string; batchId: string; batchNumber: string }
// ShippableLine += certificateGaps: CertificateGap[]
// StatusTransitionPlan += certificateGaps: CertificateGap[]
export interface ShipmentCertificate {
  batchId: string; batchNumber: string; productId: string
  heatNumber: string | null; certificateType: MillCertificateType | null
  certificateRef: string | null; certificateStatus: CertificateStatus
  files: WarehouseBatchFile[]       // только kind = 'mill_certificate'
}
```

**Провод.** Все пути импорта — под `/api/imports` (З16).

| Эндпоинт | Что | Ответ |
|---|---|---|
| `GET /api/imports/entities` | список сущностей и их полей | `ApiResponse<ImportEntityInfo[]>` |
| `POST /api/imports/:entity` | multipart, поле `file`; разбор заголовков и образца, автоопределение кодировки и разделителя | `ApiResponse<ImportJob>` (`uploaded`) |
| `GET /api/imports` | журнал, `?page&pageSize&entity` | `PaginatedResponse<ImportJobListItem>` |
| `GET /api/imports/:jobId` | задание | `ApiResponse<ImportJob>` |
| `PATCH /api/imports/:jobId` | `settings?`, `mapping?`, `matchMode?`, `cutoffDate?`; смена `settings` перечитывает `headers`/`sample` и сбрасывает `mapping` к автоподбору; любая правка сбрасывает статус в `mapped` и `summary` в `null` | `ApiResponse<ImportJob>` |
| `POST /api/imports/:jobId/validate` | проверка (Р4а-2) | `ApiResponse<ImportJob>` (`validated` или `invalid`) |
| `GET /api/imports/:jobId/rows` | `?status=error\|warning\|ok&page&pageSize` | `PaginatedResponse<ImportRowResult>` |
| `POST /api/imports/:jobId/apply` | заголовок `Idempotency-Key` обязателен | `ApiResponse<ImportJob>` (`applied`) |
| `GET /api/imports/profiles` | `?entity` | `ApiResponse<ImportProfile[]>` |
| `POST /api/imports/profiles` | `{ entity, name, jobId }` — профиль снимается с задания | `ApiResponse<ImportProfile>` |
| `DELETE /api/imports/profiles/:profileId` | | `204` |
| `GET /api/orders/:id/shipments/:shipmentId/certificates` | Р4а-13 | `ApiResponse<ShipmentCertificate[]>` |

Изменения существующих: `GET/POST/PATCH /api/warehouse/batches*` — поля Р4а-9…11 (`files`
вместо `fileIds`); `GET /api/warehouse/batches` — `heatNumber`, `certificateStatus` в строке
списка; `GET/PATCH /api/categories/:id` — `requiresMillCertificate`; `GET /api/orders/:id/ship-plan`
и `GET /api/orders/:id/status-plan` — `certificateGaps`.

**Коды отказа (новые, домен `imports`):** `IMPORT_ENTITY_UNKNOWN`, `IMPORT_FILE_TOO_LARGE`,
`IMPORT_FORMAT_UNSUPPORTED`, `IMPORT_ENCODING_UNREADABLE`, `IMPORT_EMPTY_FILE`,
`IMPORT_TOO_MANY_ROWS`, `IMPORT_JOB_NOT_FOUND`, `IMPORT_PROFILE_NOT_FOUND`,
`IMPORT_MAPPING_INCOMPLETE`, `IMPORT_MAPPING_DUPLICATE`, `IMPORT_CUTOFF_REQUIRED`,
`IMPORT_NOT_VALIDATED`, `IMPORT_HAS_ERRORS`, `IMPORT_ALREADY_APPLIED`.
**Коды строки** (в `ImportRowMessage.code`, не отказ запроса): `ROW_REQUIRED_MISSING`,
`ROW_NUMBER_INVALID`, `ROW_DATE_INVALID`, `ROW_REF_MISSING`, `ROW_REF_AMBIGUOUS`,
`ROW_DUPLICATE_IN_FILE`, `ROW_UNIT_UNKNOWN`, `ROW_UNIT_MISMATCH`, `ROW_CURRENCY_UNKNOWN`,
`ROW_ENUM_INVALID`, `ROW_ALREADY_IMPORTED` (предупреждение истории и остатков) плюс **любой код отказа**
функции создания сущности, как она его бросила (`CONFLICT`, `BATCH_CURRENCY_NOT_BASE`,
`VALIDATION_ERROR`…). Правило §2 соглашений «ни один код не подстрока другого» проверяется в
задаче 1 грепом по всем каталогам `api/*.md`, а не на глаз.

---

## 4. Задачи

Порядок объявлен: «зависит от» называет номера. Независимые помечены — их можно вести
параллельно, они не трогают одних и тех же файлов (`create-plan.md` «План для автономного
прогона», п. 5). Файлы, которые правят несколько задач, выстроены цепочкой зависимостей, а не
пометкой «независима»:

| Общий файл | Задачи по порядку |
|---|---|
| `services/mocks/warehouse.ts` | 4 → 7 |
| `services/mocks/index.ts` | 4 → 5 → 8 |
| `config/featureFlags.ts` | 10 → 13 |
| `services/mocks/imports.ts` | 8 → 9 |
| `services/mocks/products.ts` | 7 → 9 (условный шаг Р4а-8) |
| `roo_code/roo-context/api/imports.md` | 1 → 8 → 9 → 13 (write-back) |
| `backend/alembic/versions/`, `backend/alembic/_alembic_imports.py` | этап 2 → 11 → 12 (одна голова ревизий после каждой) |
| `backend/app/modules/warehouse/internal_api/interface.py`, `.../warehouse/features/list_batches/` | 11 → 13 → 13а |

Параллельно можно вести: 3 и 11; 5 и 7; 6 и 7 (после 5); 9 и 10 (после 8); фронтовые задачи и
бэкенд-задачи между собой. Машинная приёмка фронта после каждой фронт-задачи — `cd frontend_vue && npm run
verify`; трогавшие мок заказов — плюс `npm run test:audit`. Бэкенд — блок «Бэкенд» `verify.md`:
`cd backend && python3 -m unittest discover -s tests -t .`, импорт приложения, `alembic upgrade
head`, `python3 -m alembic check` на базе 5433. Номера линз — у задачи; полный свип — задача 15.

### Задача 0 — подготовка, решения в реестр
Зависит от: —.

1. Предусловия этапов:
   - `test -f frontend_vue/src/domain/measure.ts` — нет файла: стоп задачи с причиной «этап 1 не
     слит» (заголовок «Зависит от»). Догадки «поля этапа 1 есть» не делать: `priceUomId` в
     `types/product.ts` уже встречается (`:32`), но это поле связи товара с поставщиком, а не
     поле товара этапа 1 — греп по имени поля ложно положителен;
   - `ls backend/app/modules/orders/features/*/action.py` — пусто: этап 2 не слит. Тогда задачи
     11–13а не начинаются, в журнал — «ждут этапа 2» (`orders-backend-plan.md`, раздел А3, строка «4а (импорт, 3.1, плавка)»); задача 15
     сводит свип по сделанным задачам, флаг `adminImport` остаётся `false`, отчёт называет 11–13а
     невыполненными. Фронтовые задачи идут. Признак полноты для задачи 13а — её собственный
     первый шаг (пути `ship-plan`, `status-plan`, `shipments` в `app.openapi()['paths']`).
   Вторая живая сессия на ветке или порту 5173 (память «Две сессии на одной ветке»): `ps aux |
   grep -E "vite|claude"` — есть чужая, стоп задачи с причиной.
2. `git switch -c feat/orders-stage4a-import-certificates` от `main` с этапом 1.
3. Повторить замер §1 одной командой на строку (грепы и `sed -n` из правой колонки); любое
   расхождение — записать в журнал и поправить затронутую задачу этого плана до начала задачи 1.
4. Р4а-1…Р4а-17 — в `roo_code/plans/api/audit/00-решения-владельца.md` следующими свободными
   номерами (последний — `grep -o 'id="p-[0-9]*"' … | tail -1`), якоря и формат — как у П150–П152
   («Источник: решение без владельца по П137, план этапа 4а», текст, «Затронуто»).
5. В план-требование (`metal-trader-feedback-2026-11-plan.md`, таблица «Порядок», этап 4а) —
   статус «план сверен с кодом». **Стык с этапами 3 и 4 (Р4а-9)** — тем же действием:
   - `metal-trader-stage3-documents-plan.md`: на 2026-12-02 уже сведён (Р4а-9, «Стык»); сверить
     грепом `grade` — если где-то снова марка от 4а (`batches[].grade`), убрать: марка партии в
     документе — марка товара строки из шва `documentLineAttributes` (Д24);
   - `metal-trader-stage4-price-cutting-plan.md`: З29 и строку стыковки об этапе 4а сверить
     (`grep -n "4а"`) — если где-то снова «4а берёт `gradeId` партии», заменить на «этап 4а марку у
     партии не заводит; марка — `profile.gradeId` товара (Р4-3, З29)». Стык импорта товаров план
     этапа 4 **уже несёт** (сверка планов 2026-12-02): условная задача 7б «стык с импортом этапа 4а»
     и пункт «Этап 4а» его раздела 7 — второй такой шаг не дописывать (два места одного стыка). Если
     грепы ниже его не находят (план 4 переписан) — только тогда дописать пункт «Этап 4а слит
     раньше — адаптер товаров импорта (`services/mocks/import-adapters/products.ts`) получает поля
     `profile` и `grade` по Р4а-6 плана 4а» в раздел стыковки и шаг в задачу, вводящую `profile`;
   Если план уже реализован (его код слит) — не правка плана, а запись в журнал и находка для
   его владельца; код чужого этапа эта задача не трогает.
   Проверка: `grep -n "4а" roo_code/plans/orders/metal-trader-stage3-documents-plan.md
   roo_code/plans/orders/metal-trader-stage4-price-cutting-plan.md | grep -i "grade\|марк"` — ни
   одной строки, где 4а даёт марку партии; если этап 4 не слит — `grep -n "import-adapters/products" roo_code/plans/orders/metal-trader-stage4-price-cutting-plan.md`
   находит строку.
6. Журнал цикла `roo_code/roo-context/verify-runs/metal-trader-stage4a.md`.

Приёмка: `cd frontend_vue && CONTRACT_REFS=roo_code/plans/api/audit/00-решения-владельца.md npx
vitest run src/services/contractRefs.spec.ts` — битых ссылок в файле не больше, чем до правки.

### Задача 1 — контракт (contract-first)
Зависит от: 0. Скил `api-contract.md` целиком, линзы К1–К7.

- **Новый файл `roo_code/roo-context/api/imports.md`** — домен `imports` (имя совпадает с модулем
  бэкенда — иначе `test_error_catalogue.py` не найдёт коды, З15): все эндпоинты таблицы «Провод»,
  кроме сертификатов; каталог кодов отказа и кодов строки; «Обязанности сервера»: транзакция
  применения (Р4а-1, Р4а-2), лимиты (Р4а-3), права (Р4а-15), идемпотентность применения, тенант в
  каждом запросе, история продаж не попадает в остатки и отчёты (Р4а-8). Каждый раздел — с
  меткой `**Статус:** спроектировано`.
- `api/warehouse.md` — поля партии и строки списка, `files: BatchFileRef[]` вместо `fileIds`,
  `origin` (только чтение; `POST` его не принимает), `certificateStatus` как производное.
- `api/categories.md` — `requiresMillCertificate`, правило наследования вниз.
- `api/orders.md` — `certificateGaps` в `ship-plan` и `status-plan`; новый
  `GET /api/orders/:id/shipments/:shipmentId/certificates`.
- `api/00-conventions.md` §18 — строка про XLSX в моке (Р4а-4).
- Карта: `cd frontend_vue && CONTRACT_README_WRITE=1 npx vitest run
  src/services/contractReadme.spec.ts`.

Ссылки `файл:строка` на ещё не написанный код не ставить — только имена функций; строки
дописываются write-back'ом в задачах 5, 8, 9.

Приёмка: `npm run test:unit` — строка `[контракт] сведено доменов` выросла на один (`imports`) и
не краснеет; резолвер `CONTRACT_REFS=<файл>` по каждому тронутому файлу без роста битых;
`grep -ho '`[A-Z][A-Z_]*`' roo_code/roo-context/api/*.md | sort -u` — ни один новый код не
подстрока чужого. Линзы К1–К7, Л3.

### Задача 2 — типы
Зависит от: 1.

По §3: новый `types/import.ts`; дописать `types/warehouse.ts`, `types/category.ts`,
`types/order.ts`. Файлы не перезаписывать — этап 1 правит те же (`types/warehouse.ts`,
`types/order.ts`); при конфликте — слить, не затереть. `fileIds` удалить из
`BatchPatchPayload` (`types/warehouse.ts:242`) и из пересечения типа в
`composables/useWarehouseBatchCreate.ts:364`; читателей (`grep -rn "fileIds" src --include=*.ts
--include=*.vue | grep -i batch`) переписать на `files` в этой же задаче — иначе typecheck
красный. `OffcutCreatePayload.fileIds` (`types/warehouse.ts:360`) не трогать — обрезки вне
этапа.

Приёмка: `npm run verify`. Линзы Л5 (тип не дублирует существующий — `grep -rn "interface
ImportJob\|HistoricalSale" src`), Л10.

### Задача 3 — домен разбора: CSV, значения, единица по коду
Зависит от: 2. Файлы: только новые `domain/csv.ts`, `domain/importValues.ts`, фикстуры и спеки,
плюс `domain/uom.ts` и `domain/uom.spec.ts`; моков не трогает. **Независима от задачи 11.**

> **Сделано заранее (2026-12-03).** Код и спеки этой задачи уже в main: задача L2 локальной модели,
> слита коммитом `fd880efc` после трёх кругов приёмки. Её типы `ImportEncoding` и `CsvDelimiter`
> объявлены в `domain/csv.ts` с пометкой `ВРЕМЕННО (local-llm)`. При старте задача сводится к
> трём шагам: сверить код с текстом ниже, заменить временные типы импортом из `types/import.ts`
> (задача 2), проверить грепом `grep -rn "ВРЕМЕННО (local-llm)" src` — пусто.
>
> Решения владельца [П155](../api/audit/00-решения-владельца.md#p-155):
> - п. 1 — кавычка посреди поля обычный символ, поле в кавычках открывает только кавычка в начале
>   поля; `detectDelimiter` следует тому же правилу;
> - п. 3 — пустой код единицы у `uomIdFromCode` даёт `null`.
>
> **Наблюдения, не починены (приёмщик L2 счёл мелочами, на обычные прайсы не влияют):**
> - одиночный `\r` (старый формат Mac): `detectDelimiter` и `parseCsv` по-разному решают, где
>   кончается строка;
> - кавычка в начале поля после разделителя, который в итоге не выбран: при определении
>   разделителя она считается открывающей, а при разборе выбранным разделителем — обычным символом.
>
> Если файл импорта из книг заказчика упадёт на одном из этих случаев — завести находку в
> журнал этапа.

- `domain/csv.ts`: `decodeText(bytes: Uint8Array, encoding | 'auto'): { text: string; encoding }`
  (`TextDecoder` с `fatal: true` для пробы UTF-8, BOM срезается); `detectDelimiter(text)`;
  `parseCsv(text, delimiter): string[][]` (RFC 4180: удвоенная кавычка, перевод строки в кавычках,
  `\r\n` и `\n`, хвостовая пустая строка отбрасывается).
- `domain/importValues.ts`: `parseImportNumber(raw, decimalSeparator): number | null` (пустое →
  `null`; пробелы и ` ` — разряды; `NaN`/`Infinity` — `null` с кодом `ROW_NUMBER_INVALID` у
  вызывающего); `parseImportDate(raw): string | null` (только `ГГГГ-ММ-ДД` и `ДД.ММ.ГГГГ`,
  несуществующая дата 31.02 — `null`).
- `domain/uom.ts`: `uomIdFromCode(code, uoms): string | null` — сравнение `code.en/ru/lt` и `id`
  без регистра. Перевод приватного `_resolveUomId` склада на неё — в задаче 4 (владелец
  `services/mocks/warehouse.ts`), не здесь. Второй резолвер не заводить (Л5).
- **Общие фикстуры** `frontend_vue/src/domain/fixtures/import/`: `*.csv` (UTF-8 с BOM, `;` и
  десятичная запятая, кавычки с переводом строки, Windows-1257 — байтами, пустые хвосты) и
  `cases.json` (входы и ожидания для чисел и дат). Только выдуманные значения. Их же читает
  бэкенд в задаче 12 (З22).

Спеки: `domain/csv.spec.ts`, `domain/importValues.spec.ts` — по фикстурам и `cases.json`;
`domain/uom.spec.ts` — дописать `uomIdFromCode`. **Инверсия (Л9):** убрать обработку удвоенной
кавычки — краснеет; поменять приоритет десятичного разделителя — краснеет.

Приёмка: `npm run verify`. Линзы Л5, Л9.

### Задача 4 — сертификаты в моке склада и категорий (+ БАГ-09)
Зависит от: 2, 3 (`uomIdFromCode`). Файлы: `services/mocks/warehouse.ts`,
`services/mocks/categories.ts`, `services/mocks/index.ts` (только маршруты партий),
`services/warehouseService.ts`. Первая в цепочках `warehouse.ts` и `index.ts` (таблица выше).

- Приватный `_resolveUomId` (`services/mocks/warehouse.ts:79-84`, точное сравнение
  `code.en/ru/lt`, промах — сам код) переходит на `uomIdFromCode` задачи 3; `?? code` остаётся у
  вызывающего. Нормализация сида (`:101`) после перевода даёт те же id — спека сравнивает
  `receivedUnitId` всех партий сида до и после.
- **БАГ-09:** `mockCreateBatch` и `mockPatchBatch` принимают `files: BatchFileRef[]` и
  разворачивают его в `WarehouseBatchFile` по метаданным загрузки (функция-резолвер передаётся из
  `index.ts`, как у платежей — `services/mocks/index.ts:1589-1595`); `Object.assign(batch, delta)`
  больше не кладёт в запись посторонних ключей (`files` разворачивается отдельно). Неизвестный
  `fileId` — отказ `VALIDATION_ERROR` с полем `files`.
- `heatNumber`, `certificateType` (значение вне перечня — `VALIDATION_ERROR`), `origin`:
  создание формой ставит `'receipt'`; импорт зовёт внутреннюю `createBatchRecord(data, { origin
  })` — та же функция, что под `mockCreateBatch`, с уведомлением только при `'receipt'` (Р4а-7).
- `certificateStatusFor(batch)` — одна функция: категория товара и её предки
  (`mockGetCategory`, `services/mocks/categories.ts:1418`) → требование; поля и файлы →
  `complete`/`missing`. Отдаётся в `WarehouseBatch` и `BatchListItem` на чтении (не хранится).
- `Category.requiresMillCertificate` в моке категорий: сид `true` у `cat-7`…`cat-10`, `false`
  у остальных; `mockPatchCategory` (`services/mocks/categories.ts:1457`, сегодня `delta` —
  `Pick<Category, 'name' | 'parentId' | 'description'>` плюс `linkedSuppliers`, `:1459-1461`)
  принимает поле `requiresMillCertificate`.
- Сид партий (правда, Л4): у партий товаров `cat-7`…`cat-10` — номер плавки (буква + 6 цифр,
  выдуманный), `certificateType: '3.1'`, `certificateRef`; у части (не меньше двух) — без плавки
  и файла, чтобы `missing` был виден; у партий цветного металла — пусто. Файл сертификата в
  сиде — не заводить (у мока нет хранилища файлов сида); `complete` в сиде поэтому
  недостижим — записать в журнал и проверить `complete` спекой, а не сидом.
- Сервис: `createBatch`/`patchBatch` — новые поля; `fileIds` больше не шлётся.

Спеки `services/mocks/warehouse-certificates.spec.ts`: файл, приложенный при создании и при
правке, виден в чтении (регресс БАГ-09); правка `files` без одного файла его убирает;
`certificateStatus` — `not_required` у цветного, `missing` у стального без плавки, `complete`
при плавке + виде + файле `mill_certificate`; требование наследуется от предка; партия
`opening_balance` не создаёт уведомления. Инверсия: снять наследование — краснеет.

Приёмка: `npm run verify`, `npm run test:audit`. Отметить БАГ-09 починенным в
`contract-sync-warehouse-bugs.md` со ссылкой на спеку. Линзы Л3, Л4, Л5, Л9.

### Задача 5 — сертификаты в отгрузке (мок заказов и сервис)
Зависит от: 4. Файлы: `services/mocks/orders.ts`, `services/mocks/index.ts` (маршрут
сертификатов), `services/ordersService.ts`.

- `certificateGapsOf(plan: ShipmentPlan): CertificateGap[]` рядом с `planShipment`
  (`services/mocks/orders.ts:3360`): по `consume` каждой строки, обрезок — через родительскую
  партию, только `missing`, без повторов партии в строке. Её зовут **и** `mockPlanOrderShipment`
  (`:3252`), **и** `mockPlanStatusTransition` (`:1777`) — вторая копия запрещена (Л5).
- `mockGetShipmentCertificates(orderId, shipmentId)`: партии — `shipmentBatches(mockGetMovementsFor(
  'order-shipment', shipmentId))` (`services/mocks/warehouse.ts:1467`; `domain/shipmentBatches.ts` —
  Р4а-13: есть — взять, нет — завести со спекой, этап 3 потом зовёт её же), отказы
  `ORDER_NOT_FOUND`, `SHIPMENT_NOT_FOUND` — оба уже есть (`services/mocks/orders.ts:3690`,
  каталог `api/orders.md:830`), новых кодов не заводить.
- Маршрут в `index.ts`; `getShipmentCertificates` в `ordersService.ts`.

Спека `services/mocks/order-shipment-certificates.spec.ts`: отгрузка стальной партии без
сертификата → в плане отгрузки и в плане статуса один и тот же `certificateGaps`; отгрузка
проходит (предупреждение, не отказ); сертификаты отгрузки — та партия, что списана; отгрузка с
обрезка даёт родительскую партию. Инверсия: вернуть отказ при `missing` — краснеет утверждение
«отгрузка проходит».

Приёмка: `npm run verify`, `npm run test:audit`. Линзы Л3, Л4, Л5, Л9.

### Задача 6 — сертификаты в интерфейсе
Зависит от: 4, 5.

- `WarehouseBatchCreatePage.vue`, `WarehouseBatchCard.vue` (+ `useWarehouseBatchCreate.ts`,
  `useWarehouseBatch.ts`): поля «Номер плавки» (`data-test="field-heat-number"`), «Вид
  сертификата» (`CustomSelect`, пустое значение — строка-сентинел, питфолл #24), у файла —
  переключатель вида (`data-test="batch-file-kind"`); пустая строка → `null` (#50). Карточка
  отправляет полный набор `files` при любом изменении списка файлов (удаление тоже — Р4а-10);
  dirty-check учитывает вид файла. Бейдж «начальный остаток» у `origin = 'opening_balance'`
  (`data-test="batch-origin-opening"`), бейдж «нет сертификата» у `missing`
  (`data-test="batch-certificate-missing"`).
- Список партий склада (`WarehousePage.vue`, вкладка партий): колонка плавки и значок `missing`.
- Карточка категории (`views/admin/products/CategoryCardPage.vue`): чекбокс «Требовать заводской сертификат»
  (`data-test="category-requires-certificate"`), у наследника включённое от предка —
  только для чтения с подписью «от категории N».
- Заказ (`OrderCardPage.vue`): в `ship-modal` и в подтверждении смены статуса — блок
  `data-test="ship-certificate-gaps"` со списком партий; в панели `order-shipments` у отгрузки —
  кнопка «Сертификаты» (`data-test="shipment-certificates-btn"`) → `AppModal` со списком и
  ссылками на файлы.
- i18n — сразу в `i18n/admin/warehouse.ts`, `categories.ts`, `orders.ts`, три языка. Виды EN
  10204 показываются как есть (`3.1`), не переводятся.

Приёмка: `npm run verify`. Линзы Л1, Л2, Л6, Л8.

### Задача 7 — транзакция мока и хранилище истории продаж
Зависит от: 2, 4 (`warehouse.ts` правится после задачи 4). **Независима от задач 5, 6.** Файлы:
новые `services/mocks/mockTransaction.ts`, `services/mocks/historicalSales.ts`; в `products.ts`,
`clients.ts`, `suppliers.ts`, `warehouse.ts`, `notifications.ts` — по одной строке регистрации
хранилищ.

- `registerTxStore(name: string, store: unknown[] | Record<string, unknown>)` — модуль
  регистрирует каждое изменяемое хранилище (массивы записей, кэши карточек вроде `MOCK_CARD`
  поставщиков, журнал уведомлений). `runInMockTransaction<T>(fn, { rollback: boolean })` —
  снимок всех зарегистрированных (JSON-копия, питфолл #36: не `structuredClone`), на исключении
  или при `rollback: true` — восстановление НА МЕСТЕ (`splice`/перезапись ключей), чтобы ссылки
  других модулей на массив оставались живыми.
- `historicalSales.ts`: хранилище `HistoricalSale[]` (пустое в сиде — прошлых продаж в демо нет,
  Л4), `addHistoricalSales(rows)`, `historicalSalesFor(productId)` (копия, #13),
  `findHistoricalDuplicate(row)` — ключ Р4а-6.

Спека `services/mocks/mockTransaction.spec.ts`: создать клиента, товар, партию внутри
`rollback: true` → JSON всех GET-ответов затронутых доменов до и после совпадает; исключение
посреди — то же; ссылка на массив, взятая до транзакции, видит восстановленные данные.
**Перепись:** греп `^const .*: .*\[\] =\|^export const .*\[\] =\|new Map` по пяти модулям — каждое
изменяемое хранилище либо зарегистрировано, либо в журнале с причиной «импорт его не трогает».
Инверсия: не зарегистрировать хранилище уведомлений — краснеет сравнение до/после.

Приёмка: `npm run verify`, `npm run test:audit`. Линзы Л4, Л5, Л9.

### Задача 8 — мок импорта: задания, разбор, профили, маршруты, сервис
Зависит от: 3, 5 (общий `services/mocks/index.ts`), 7. Файлы: новые `services/mocks/imports.ts`, `services/importsService.ts`;
`services/mocks/index.ts` — маршруты (общий пол, e2e уровня 2 в задаче 15).

- Загрузка: `uploadMockRoute` (`services/mocks/index.ts:1893`) получает ветку
  `/^\/api\/imports\/([a-z_]+)$/` — у неё в руках `File`; байты → `decodeText` → `parseCsv`.
  Расширение `.xlsx` или его MIME — отказ Р4а-4. Лимиты Р4а-3 — те же числа, константы
  экспортируются из `mocks/imports.ts` и упоминаются в контракте.
- Задания и профили — хранилища, зарегистрированные в транзакции не нужно (импорт их не
  откатывает); строки результата — в задании.
- `mockImportEntities()` — поля сущностей из реестра адаптеров (задача 9 его наполняет; здесь —
  интерфейс `ImportAdapter` и пустой реестр + один адаптер-заглушка в спеке).
- `validate`/`apply` — Р4а-2 через `runInMockTransaction`; `apply` без `Idempotency-Key` —
  отказ `VALIDATION_ERROR`, повтор с тем же ключом — тот же ответ.
- `PATCH` — правила таблицы «Провод» (сброс статуса и сводки).
- Сервис `importsService.ts`: `getImportEntities`, `uploadImport(entity, file)` (`apiUpload`),
  `getImports`, `getImport`, `patchImport`, `validateImport`, `getImportRows`, `applyImport`
  (ключ — `newIdempotencyKey()`), `getImportProfiles`, `createImportProfile`,
  `deleteImportProfile`.

```ts
// services/mocks/imports.ts — интерфейс адаптера
export interface ImportAdapter {
  entity: ImportEntity
  fields: ImportField[]
  matchModes: ImportMatchMode[]
  /** Одна строка: разобрать сопоставленные значения, найти совпадение, создать или обновить
   *  ТЕМИ ЖЕ функциями, что форма сущности. Бросает отказ — строка с ошибкой. */
  applyRow(values: Record<string, string>, ctx: ImportRowContext): Promise<ImportRowOutcome>
}
interface ImportRowContext {
  job: ImportJob; uoms: Uom[]; currencies: Currency[]
  /** Ключи, уже встреченные в этом файле — для ROW_DUPLICATE_IN_FILE. */
  seen: Set<string>
}
interface ImportRowOutcome { action: 'create' | 'update' | 'skip'; recordId: string | null; warnings: ImportRowMessage[] }
```

Спека `services/mocks/imports.spec.ts` (адаптер-заглушка): загрузка CSV с `;` и BOM даёт верные
заголовки и образец; XLSX — отказ Р4а-4; 50 001 строка — `IMPORT_TOO_MANY_ROWS`; дубль колонки
в сопоставлении — `IMPORT_MAPPING_DUPLICATE`; `apply` до `validate` — `IMPORT_NOT_VALIDATED`;
повтор `apply` с тем же ключом — тот же ответ, с новым — `IMPORT_ALREADY_APPLIED`; ошибка в
последней строке при `apply` не оставляет первых (сравнение хранилищ). Инверсия: выключить
откат — краснеет последнее.

Приёмка: `npm run verify`. Write-back строк в `api/imports.md`. Линзы Л3, Л4, Л9.

### Задача 9 — адаптеры шести сущностей
Зависит от: 4, 8. Файлы: новые `services/mocks/import-adapters/{products,clients,suppliers,
openingStock,prices,salesHistory}.ts`, регистрация в `mocks/imports.ts`; условно (стык с этапом 5) —
`services/mocks/products.ts` и `services/mocks/order-audit-avg-prices.spec.ts`; условно (стык с
этапом 4) — только `import-adapters/products.ts` и его спека. Адаптеры — разные файлы,
их можно писать параллельно после того, как первый (`clients`) задал образец.

Для каждого — Р4а-6: поля (ключ, тип, обязательность, `aliases`), ключ совпадения, режимы,
ссылки по ключам (`uomIdFromCode`, валюта по коду, категория по имени — точное совпадение без
регистра в любой локали; два совпадения — `ROW_REF_AMBIGUOUS`). Создание и правка — **только**
функциями формы: `mockCreateClient`/`mockPatchClient`, `mockCreateSupplier`/`mockPatchSupplier`,
`mockCreateProduct`/`mockPatchProduct`, `createBatchRecord` (задача 4) с `origin:
'opening_balance'`, `addHistoricalSales` (задача 7). Имена — `TranslatedString` через
`toTranslatedString(значение, локаль сеанса)` (§12.1 соглашений: ввод на одном языке).
`fill_empty` правит только поля, у которых в записи `null` или пустая строка. Поля этапа 1
(`priceUomId`, `pieceLengthM`, `pieceAreaM2` у товара; `pieceLengthM`, `actualWeightPerUnitKg`
у партии — `metal-trader-stage1-plan.md:181`, `:185`) входят в список полей адаптеров: этап 1
слит (задача 0, п. 1). Имена берутся из типов `Product`/`WarehouseBatch` в коде; поле из этого
списка в типе не найдено — ошибка задачи с его именем, а не пропуск.

**Стык с этапом 5 (Р4а-8, Р5-16)** — условный шаг, файл `services/mocks/products.ts`:
`grep -n "saleFactsFor" frontend_vue/src/services/mocks/products.ts`. Нашлось — подключить
`historicalSalesFor` как факты `source: 'import'` по отображению Р4а-8 и дописать спеку средних
этапа 5 (`services/mocks/order-audit-avg-prices.spec.ts`) случаем «импорт входит в среднюю своей
валюты». Не нашлось — запись в журнал «подключит этап 5».

**Стык с этапом 4 (Р4а-6)** — условный шаг, файл `services/mocks/import-adapters/products.ts`:
`grep -n "ProductProfile" frontend_vue/src/types/product.ts`. Нашлось — адаптер товаров получает
поля `profile.shape`, `profile.dimsMm.d/a/b/t`, `profile.weightSource`, `grade` (ссылка на марку
по имени в справочнике марок мока настроек — функцию чтения искать `grep -n "grades"
frontend_vue/src/services/mocks/settings.ts`; своей копии справочника не заводить). Проверка
ключей `dimsMm` по форме — функция домена этапа 4 (`grep -n "PROFILE_DIMENSIONS"
frontend_vue/src/domain/profile.ts`), а не своя таблица (Л5). Спека адаптера товаров += случай
«марка и геометрия из файла видны в `mockGetProduct`», неизвестная марка — `ROW_REF_MISSING`,
`fill_empty` заполняет `profile` у товара с `profile = null`. Не нашлось — запись в журнал
«подключит этап 4 (задача 0, п. 5)».

Фикстуры — `src/services/mocks/fixtures/import/<сущность>.csv`, выдуманные значения, ни одной
строки заказчика (план-требование, «Замена таблицы»). Спека на адаптер
`services/mocks/import-adapters/<сущность>.spec.ts`: файл → ожидаемые созданные записи (чтением
через GET-функции мока, не через внутренности); режимы `skip`/`fill_empty`/`overwrite` поимённо;
ссылка на несуществующее — ошибка строки, запись не создана; остатки — партия `opening_balance`
с датой из файла, без уведомления, FIFO берёт её по дате; две строки с одним `batchNumber` и
разными плавками — две партии; повторный импорт остатков новым заданием — пропуск с
`ROW_ALREADY_IMPORTED`, партий не прибавилось; история — не меняет остатков,
движений и выручки месяцев (`mockGetAnalyticsPage` до и после); средняя цена товара — не
меняется, если этап 5 не слит, и включает импорт, если слит (условный шаг выше); повторный
импорт истории — пропуск с `ROW_ALREADY_IMPORTED`. Инверсия на каждый адаптер: подменить ключ
совпадения — краснеет режим `skip`.

Приёмка: `npm run verify`, `npm run test:audit`. Write-back. Линзы Л3, Л4, Л5, Л9.

### Задача 10 — страница импорта (фазы `create-page.md` 0–8)
Зависит от: 8. Полный путь импорта на странице проверяет задача 14 (после 9). Флаг `adminImport` (Р4а-14) — в `types/features.ts`,
`config/featureFlags.ts` (`false`), `tests/e2e/helpers/flags.ts` (`true`) — питфолл #48.

- **Фаза 0** — чекпоинт по форме `create-page.md`: цель, секции, сущности, действия, эндпоинты
  таблицы «Провод», save-режим — **quick-action** (каждый шаг — запрос), компоненты, роут, флаг.
- Роут `{ path: 'import', name: 'admin-settings-import', component: () =>
  import('@/views/admin/settings/ImportPage.vue'), meta: { layout: 'admin', featureFlag:
  'adminImport' } }` — сосед записи `''` в детях `settings` (`router/index.ts:371-420`); имя
  проверить на свободу грепом. Вход — `router-link` в шапке `SettingsLayout.vue` рядом с
  `entity-action-bar` (`v-if` по флагу). `ScreensPage.vue`: ряда настроек там нет — массивы
  страниц `publicPages`, `analyticsPages`, `categoriesPages`, `salesCrmPages`, `suppliersPages`
  (`views/public/ScreensPage.vue:118-185`), последний ряд — «Закупки» (`:85-100`). Добавить
  **новый ряд после него**: массив `settingsPages = [{ id: '06.0', to: { name:
  'admin-settings-import' }, titleKey: 'imports.title' }]` (id `06.0` свободен — греп `'06\.`
  по файлу пуст; схема та же, что у `suppliersPages`), блок `<h2 class="section-title">` +
  `.grid` — копия блока `suppliersPages` (`:85-100`), заголовок — новый ключ
  `screens.sectionSettings` в `i18n/public.ts` рядом с `sectionProcurement` (`:27`, `:197`,
  `:367`), три языка, текст «4. Настройки» / «4. Settings» / «4. Nustatymai». Ряд под
  `v-if` по `useFeatureFlag('adminImport')` (`composables/useFeatureFlag.ts:5`) — иначе карточка
  ведёт на 404 при выключенном флаге.
- `composables/useImportWizard.ts`: `job`, `entities`, `profiles`, `rows`, `rowsFilter`,
  `loading`, `error: ref<string | null>`; `upload(file)`, `updateSettings(patch)`,
  `setMapping(header, key)`, `applyProfile(id)`, `saveProfile(name)`, `validate()`,
  `loadRows(page)`, `apply()`; при `?job=<id>` — `load(id)`. Ошибка — код через
  `errorMessageKey`, не `String(e)` (§2 соглашений).
- `composables/useImportJobs.ts` — журнал с `Pagination`.
- `views/admin/settings/ImportPage.vue` (`h1.page-title`, `GlassPanel` на каждую секцию,
  `data-test` на корень и каждую секцию): `import-entity` (выбор сущности, подсказка порядка,
  «скачать шаблон CSV»), `import-upload` (`DropZone` — без `v-model`, с `hint`, питфолл #26),
  `import-settings` (лист, кодировка, разделитель, десятичный разделитель, строка заголовков —
  `CustomSelect`, #14/#24), `import-mapping` (таблица «колонка файла → поле», образец двух строк,
  обязательные поля помечены; режим совпадения; дата отсечки для остатков), `import-validate`
  (сводка, фильтр «только ошибки», таблица строк с кодами через i18n и пагинацией), `import-apply`
  (кнопка, подтверждение `AppModal`, итог со ссылками на списки сущностей), `import-jobs`
  (журнал). Пустое состояние — внутри карточки (#52), загрузка — скелет (#43).
- Стили — `src/styles/admin/settings_import.css`, импорт в компоненте (#16), классы с префиксом
  `import-` (#12), без опоры на чужой CSS (#63).
- i18n — новый домен `src/i18n/admin/imports.ts` (`adminImports`, префикс `imports.`), регистрация
  в `src/i18n/admin/index.ts`; ключи: `title` (для `useHead`), заголовки секций, поля сущностей
  (`imports.field.<entity>.<key>`), каждый код отказа и строки, тосты, пустые состояния. Три
  языка, счёт RU = EN = LT.

Приёмка: `npm run verify`; браузерная часть фазы 9 — спекой задачи 14. Линзы Л1, Л2, Л6, Л7, Л8,
Л10.

### Задача 11 — бэкенд: сертификаты и происхождение партии
Зависит от: 1; этап 2 слит (задача 0, п. 1). **Независима от фронтовых задач.** Скил
`create-api-feature.md`.

- Модели: `warehouse_batches` += `heat_number String(100) NULL`, `certificate_type String(3)
  NULL` (CHECK на четыре значения), `origin String(20) NOT NULL server_default 'receipt'`
  (CHECK); новая `WarehouseBatchFile` (`warehouse_batch_files`: `tenant_id`, `batch_id` →
  `warehouse_batches` CASCADE, `file_id` → `uploaded_files` RESTRICT, `kind` CHECK, `position`);
  `categories` += `requires_mill_certificate Boolean NOT NULL server_default false`. Колонка
  `warehouse_batches.file_ids` — удалить, если повторный `grep -rn "file_ids" backend/app
  backend/alembic` не нашёл читателей вне миграций; нашёл — оставить и записать в журнал.
- Регистрация модели в `backend/alembic/_alembic_imports.py`; одна ревизия, `down_revision` —
  единственная голова `alembic heads` на момент задачи (после ревизий этапа 2); после неё
  `alembic heads` печатает одну строку.
- `list_batches`: схема строки — `heatNumber`, `certificateStatus` (вычисление в домене слайса;
  категории — через `products/internal_api`, новая функция `category_requires_certificate(
  db, tenant_id, category_id)` с обходом предков).
- Тесты `backend/tests/modules/warehouse/test_batch_certificates.py`: колонки и умолчания;
  `certificateStatus` трёх видов; наследование от предка; изоляция арендатора (чужая категория не
  влияет). Инверсия: снять обход предков — краснеет.

Приёмка: блок «Бэкенд» `verify.md` целиком, `alembic check` — `No new upgrade operations
detected.` Линзы Б1–Б5, Л3, Л9.

### Задача 12 — бэкенд: модуль `imports`, модели и разбор
Зависит от: 1, 3 (общие фикстуры), 11 (ревизии Alembic цепочкой); этап 2 слит — модель
`historical_sales` ложится в модуль `orders` рядом с его моделями этапа 2. Скил
`create-api-feature.md`. Ревизия — на голове после задачи 11; `alembic heads` — одна строка.

- `openpyxl` — в `backend/requirements.txt` с нижней границей версии.
- Модуль `backend/app/modules/imports/` (`__init__.py`, `shared/models.py`, `internal_api/
  interface.py`, `features/`): модели `ImportJob` (`import_jobs`), `ImportJobRow`
  (`import_job_rows`: `job_id`, `row`, `status`, `action`, `messages` JSONB, `preview` JSONB,
  `record_id`), `ImportProfile` (`import_profiles`). Файл задания — через `app/core/uploads`
  (`store_file`, `backend/app/core/uploads/service.py:15`), `is_draft=False`; CSV разрешается
  своим списком типов импорта, а не общим белым списком загрузок (З12).
- Модель `HistoricalSale` (`historical_sales`) — в `backend/app/modules/orders/shared/models.py`
  (Р4а-8); `orders/internal_api/interface.py` += `add_historical_sales(db, tenant_id, rows)`,
  `find_historical_duplicate(...)` — их зовёт модуль `imports` (чужой модуль — только через
  `internal_api`, Б1). Функции чтения истории в `internal_api` не заводится: её читатель — слайс
  `orders/features/sales_history/` этапа 5, это тот же модуль, и он читает модель своим
  репозиторием (Р4а-8, Р5-17); экспорт без вызывающего — находка `deadcode`.
- Разбор — `imports/features/upload_import/parsers/` (`csv_parser.py` на `csv` стандартной
  библиотеки, `xlsx_parser.py` на `openpyxl`), значения — `parsers/values.py`.
- Тест-близнец `backend/tests/modules/imports/test_parsers_twin.py`: читает
  `frontend_vue/src/domain/fixtures/import/` (З22) и `cases.json`, ожидания — те же, что у
  `domain/csv.spec.ts` и `domain/importValues.spec.ts`. Плюс XLSX-фикстуры, собранные самим
  тестом через `openpyxl` (формула, дата ячейкой, объединённые ячейки), — в репозиторий бинарник
  не кладётся.

Приёмка: блок «Бэкенд», `alembic check`. Инверсия: поменять ожидание в `cases.json` — краснеют
оба близнеца (фронт и бэкенд). Линзы Б1–Б5, Л5, Л9.

### Задача 13 — бэкенд: адаптеры и эндпоинты
Зависит от: 9 (фикстуры `src/services/mocks/fixtures/import/<сущность>.csv` для тестов-близнецов),
10 (флаг `adminImport` заводится там), 11, 12. Скил `create-api-feature.md`.

- Функции записи в `internal_api` целевых модулей — **без `commit`**, транзакцией владеет импорт
  (Б4): `products` — `create_product_record`, `patch_product_record`, `find_products_by_sku_or_name`
  (поверх существующих `create_product`/`patch_product`, не копией); `clients` — новый
  `internal_api/interface.py` поверх `write_clients`; `suppliers` — `create_supplier_record`,
  `patch_supplier_record` (слайсов записи нет, З14: функция пишется в модуле поставщиков, не в
  импорте — Б1); `warehouse` — `create_batch_record(..., origin)`; `orders` — задача 12.
- Слайсы `imports/features/`: `list_entities`, `upload_import`, `get_import` (+ список),
  `patch_import`, `validate_import`, `list_import_rows`, `apply_import`, `import_profiles`.
  Литеральные пути (`/entities`, `/profiles`) объявляются раньше `/{job_id}` в том же роутере.
  `apply_import` — `begin_attempt`/`complete_attempt` модуля `idempotency` (З13); проверка —
  `begin_nested()` с откатом (Р4а-2).
- Сертификаты отгрузки на сервере — задача 13а (отдельно: у неё своё предусловие и свои файлы).
- **Стык с этапом 4 (Р4а-6):** серверная половина `profile` у этапа 4 приходит не сразу —
  «`profile` товара на сервер попадает вместе с закрытием БАГ-09» (Р4-19 его плана). Поэтому
  признак — серверный, два грепа: `grep -n "profile" backend/app/modules/products/shared/models.py`
  и `grep -rn '__tablename__ = "grades"' backend/app/modules` (на 2026-12-02 оба пусто). Оба
  нашлись: адаптер `products` принимает поля `profile` и `grade` (ссылка по имени марки
  через `settings/internal_api` — функцию, которую завёл этап 4, искать `grep -n "def "
  backend/app/modules/settings/internal_api/interface.py`; нет такой — пишется в модуле
  настроек, не в импорте, Б1) и тест «марка и геометрия из файла видны в товаре». Не нашлось —
  запись в журнал «подключит этап 4».
- **Стык с этапом 5 (Р4а-8):** `test -d backend/app/modules/orders/features/sales_history` —
  есть: строки `HistoricalSale` (задача 12) дописываются в `orders/internal_api.list_sales_lines`
  (задача 22 этапа 2 — единственная функция фактов, Р5-1), отображение полей — Р4а-8, плюс тест
  «импорт входит в среднюю своей валюты»; `grep -rn "def list_.*sale" backend/app/modules` — одна
  функция; нет — запись в журнал «подключит этап 5 (Р5-16)».
- Включить флаг: `adminImport: true` в `config/featureFlags.ts`; снять метки «спроектировано» с
  разделов `api/imports.md`, сверить формы со схемами слайсов (К5).
- Тесты `backend/tests/modules/imports/`: на адаптер — фикстура задачи 9 → записи в БД (те же
  ожидания, что у мок-спеки: JSON-близнец); откат при ошибке последней строки; изоляция
  арендатора (профиль и задание чужого не видны — `IMPORT_JOB_NOT_FOUND`); повтор с ключом.

Приёмка: блок «Бэкенд»; `npm run test:unit` (строка `[контракт]`, коды —
`test_error_catalogue.py`). Линзы Б1–Б5, Л3, Л5, Л9.

### Задача 13а — бэкенд: сертификаты в плане отгрузки, плане статуса и отгрузке
Зависит от: 5 (мок — эталон поведения и спека-образец), 11 (поля и `certificateStatus` партии на
сервере); этап 2 слит **вместе с отгрузками**. Скил `create-api-feature.md`. Миграций нет.

Почему здесь, а не «у этапа 2»: П137 п. 8 — сертификат «выдаётся с отгрузкой», а серверные
`ship-plan`, `status-plan` и отгрузки строит этап 2 (`orders-backend-plan.md:479-480`, шаги С6,
С7), в котором о сертификатах нет ни слова (`grep -n -i "certificat\|сертификат"
roo_code/plans/orders/orders-backend-plan.md` → пусто). Этот этап и так ждёт слияния этапа 2
(задачи 11–13), значит сертификаты к уже существующим серверным отгрузкам — его работа.

1. **Предусловие** (машинное): `cd backend && python3 -c "from app.main import app;
   p=app.openapi()['paths']; print([k for k in p if k.endswith(('/ship-plan', '/status-plan',
   '/shipments'))])"` — все три окончания в выводе. Нет хотя бы одного — задача падает с
   причиной «этап 2 слит без С6/С7»; флаг и контракт не трогаются.
2. **Статус сертификата — одна функция.** Вычисление `certificateStatus` задачи 11 (домен слайса
   `list_batches`) выносится в функцию модуля `warehouse` и отдаётся через
   `warehouse/internal_api/interface.py` (сегодня там ни одной `def` — `grep -n "def "
   backend/app/modules/warehouse/internal_api/interface.py` → пусто; к моменту задачи этап 2 мог
   добавить свои): `batch_certificates(db, tenant_id, batch_ids) -> list[...]` — номер партии,
   товар, плавка, вид, номер документа, статус, файлы `mill_certificate`. `list_batches` зовёт ту
   же функцию — второй копии правила нет (Л5, Б1).
3. **`certificateGaps`** — одна функция домена заказов над планом отгрузки (тот же смысл, что
   `certificateGapsOf` мока задачи 5: по `consume` строк, обрезок — родительская партия, только
   `missing`, без повторов партии в строке). Её зовут **оба** слайса этапа 2 — плана отгрузки и
   плана статуса; слайсы найти `grep -rln "ship-plan\|status-plan"
   backend/app/modules/orders/features/*/action.py`. Схемы ответа += `certificateGaps`
   (`lineId`, `batchId`, `batchNumber` — форма `CertificateGap` §3). Отгрузка не отказывает
   (Р4а-12).
4. **`GET /api/orders/{order_id}/shipments/{shipment_id}/certificates`** — новый слайс
   `orders/features/shipment_certificates/` (`schemas.py` → `repository.py` → `domain.py` →
   `action.py`). Партии — из того, что пишет отгрузка С7 этапа 2 (движение одно на партию, по
   куску — против родительской, `orders-backend-plan.md:480`); чтение движений склада — через
   `warehouse/internal_api` (функцию этапа 2 искать `grep -n "def "
   backend/app/modules/warehouse/internal_api/interface.py`; нет подходящей — пишется в модуле
   склада, не в заказах, Б1). Группировка движений в партии — серверный порт `shipmentBatches`
   в `backend/app/modules/orders/shared/` (Р4а-13; завёл этап 3 — взять). Затем `batch_certificates` из п. 2. Отказы — `ORDER_NOT_FOUND`,
   `SHIPMENT_NOT_FOUND` из каталога заказов, новых кодов нет. Литеральный сегмент
   `/certificates` под `/shipments/{shipment_id}` с другими путями не сталкивается; проверить
   выводом `app.openapi()['paths']`.
5. **Контракт:** в `api/orders.md` у трёх разделов строка `Бэкенд:` — со ссылкой на слайс, без
   слов «не реализован» и «модуля нет»: только они объявляют отсутствие роута
   (`services/contractInventory.ts:260-267`).
   Поле разрывов в схемах ответа совпадает с формой §3 (К5).

Тесты `backend/tests/modules/orders/test_shipment_certificates.py`: отгрузка стальной партии без
сертификата — в `ship-plan` и `status-plan` один и тот же `certificateGaps`, отгрузка проходит;
сертификаты отгрузки — списанная партия, с обрезка — родительская; чужой арендатор —
`ORDER_NOT_FOUND`; неизвестная отгрузка — `SHIPMENT_NOT_FOUND`. Случаи — те же, что у спеки
`services/mocks/order-shipment-certificates.spec.ts` задачи 5 (одинаковые ожидания по смыслу).
Инверсия: вернуть отказ при `missing` — краснеет «отгрузка проходит»; убрать вызов из плана
статуса — краснеет равенство двух `certificateGaps`.

Приёмка: блок «Бэкенд» `verify.md`; `python3 -m alembic check` — `No new upgrade operations
detected.`; `cd frontend_vue && npm run test:unit` — строка `[контракт]` не краснеет (проверка
«у эндпоинта с роутом бэкенда строка `Бэкенд:` есть и не объявляет отсутствие»,
`services/contract-conformance.spec.ts:143`). Линзы Б1–Б5, Л3, Л5, Л9.

### Задача 14 — Playwright
Зависит от: 6, 10, 9.

Сначала прочитать `tests/e2e/admin/settings/settings.spec.ts` и
`tests/e2e/admin/warehouse/warehouse.spec.ts` — стиль, `openAdminPage`/`openAdminCard`
(`tests/e2e/helpers/admin.ts`), `fixtures.ts`.

- `tests/e2e/admin/settings/import.spec.ts`: вход по ссылке из настроек; загрузка CSV из
  фикстуры (`setInputFiles`) → заголовки видны; автоподбор поставил поля; ошибка строки
  (ссылка на несуществующую категорию) блокирует «Применить» и видна в фильтре «только
  ошибки»; исправленный файл → применить → товар появился в списке товаров (перейти и найти по
  данным файла, а не по имени из мока — #15); сохранить профиль → повторная загрузка тех же
  заголовков предлагает его; XLSX — текст Р4а-4; RU/EN/LT без сырых ключей.
- `tests/e2e/admin/warehouse/batch-certificates.spec.ts`: плавка и вид сохраняются и
  переживают перечтение карточки; файл с видом `mill_certificate` остаётся после Save
  (регресс БАГ-09); бейдж `missing` у стальной партии без сертификата; в заказе — отгрузка такой
  партии показывает `ship-certificate-gaps` и проходит; кнопка сертификатов отгрузки показывает
  партию.
- Регистрация: `smoke.spec.ts`, `navigation.spec.ts`, `feature-flags.spec.ts` (флаг
  `adminImport` выключен → `/admin/settings/import` даёт 404, ссылки в настройках нет).
- Снимки по секциям с `SNAPSHOT_OPTIONS` (#74); ожидание пришедших данных, а не элемента (#64);
  ни одного `waitForLoadState`.
- **Инверсия на каждое утверждение** (Л9, #71): убедиться, что что-то покраснело, — результаты в
  журнал.

Приёмка: спеки зелёные; инверсии записаны.

### Задача 15 — финальный свип
Зависит от: всё.

Цикл `verify.md` до чистого свипа (лимит 30): Л1–Л10, Б1–Б5; `npm run test:audit`;
`npm run test:unit:coverage` (`domain/csv.ts`, `domain/importValues.ts` в отчёте); `npm run
deadcode` — рост экспортов объяснён; `npm run audit`. E2E **уровня 2** — правились i18n, роутер и
`mocks/index.ts`: полный набор дважды подряд на одном дереве (`--reporter=line > run.txt 2>&1;
echo "exit=$?"`, вердикт по коду и строкам `failed`/`flaky`). Write-back: ни одной ссылки на
удалённое — `grep -rn "fileIds" roo_code/roo-context/api/warehouse.md` только в истории
изменений; `grep -rn "file_ids" backend/app/modules/warehouse`. Отчёт по форме `verify.md`.
Мерж — человек.

---

## 5. Фазы `create-page.md` → задачи

| Фаза | Где | Примечание |
|---|---|---|
| 0 контекст и чекпоинт | §1, задача 0; чекпоинт страницы — задача 10 | |
| 3a контракт | задача 1 | до типов — порядок `create-plan.md` |
| 1 типы | задача 2 | |
| 2 моки и регистрация | задачи 4, 5, 7, 8, 9 | маршруты в `mocks/index.ts` — задачи 4, 5, 8 |
| 3b сервис | задачи 4, 5, 8 | write-back строк в контракт там же |
| 4 композаблы | задачи 6 (правка партии), 10 (`useImportWizard`, `useImportJobs`) | мастер — quick-action, карточка партии — clean-slate как сейчас |
| 5 i18n | задачи 6, 10; паритет RU = EN = LT — задача 15 (Л2) | новый домен `imports` |
| 6–7 скелет и привязки | задачи 6, 10 | одна новая страница — `ImportPage.vue` |
| 8 интеграция | задача 10 | роут, флаг в трёх местах + `ALL_FLAGS_ENABLED`, вход из шапки настроек, `ScreensPage`; сайдбар — **не нужен** (#21: раздел «Настройки» уже есть) |
| 9 проверка | задача 15 | golden path — спекой задачи 14 |
| 10 Playwright | задача 14 | |

## 6. Чего этап не делает

- Выгрузку списков (Р4а-17) — отдельный план вместе с БАГ-27.
- Импорт категорий, пользовательских полей категорий, услуг, заказов «в работе», платежей и
  открытых счетов (см. вопрос 1).
- Регулярную синхронизацию с прежней системой и импорт по её API (П137 п. 9) — импорт разовый.
- Пересчёт единиц при импорте остатков — единица файла обязана совпадать со складской (Р4а-7).
- Перевод средней цены продажи на валюты и функцию фактов — этап 5; здесь только подключение
  импорта к ней, если этап 5 уже слит (Р4а-8, Р5-16).
- Документ «сертификат по фактуре» и вложения в письмо — этап 3; здесь только данные и список
  сертификатов отгрузки.
- Сертификатов на бэкенде отгрузок без слитого этапа 2 — задача 13а ждёт его С6/С7 (её п. 1).

## 7. Вопросы владельцу

Ни один не блокирует план: по каждому принято решение по умолчанию.

1. **Открытые счета прежней системы (дебиторка).** По умолчанию не переносятся: история продаж
   — только для цен (Р4а-8), а долг остаётся в старой системе до погашения. Если заказчик
   переходит посреди месяца и хочет вести долги здесь, нужна отдельная сущность импорта в
   финансах (открытый счёт: клиент, номер, дата, срок, сумма, валюта, оплачено) — это ещё одна
   задача-адаптер, модель уже под неё готова.
2. **Флаг страницы до сервера.** По правилу `create-plan.md` страница без бэкенда закрыта
   флагом (`adminImport: false`, Р4а-14), то есть в демо на моках её не видно, пока флаг не
   включат. Если импорт CSV нужно показывать заказчику Б на демо раньше сервера — включить флаг
   одной строкой.

## 8. Что изменилось против черновика 2026-12-01 (и почему)

| Черновик | Здесь | Основание |
|---|---|---|
| новый тип движения `opening` | поле партии `origin` | создание партии в моке — не движение (З5); Р4а-7 |
| `/api/import-profiles` | `/api/imports/profiles` | домен — первый сегмент пути (З16) |
| `/api/imports/:id/columns` | заголовки и образец — в самом задании | один ответ вместо двух, правка настроек их перечитывает |
| у партии `grade`/`gradeId`, `standard` | только плавка и вид; марка — у товара (`profile.gradeId`, Р4-3 плана этапа 4) | вторая марка разошлась бы с маркой товара этапа 4 (Р4а-9, Л5); планы этапов 3 и 4, ждавшие марку партии, сводит задача 0, п. 5 |
| ключ остатков «товар + `batchNumber`», дубль — ошибка | «товар + `batchNumber` + плавка», совпадение — пропуск | поставка из нескольких плавок — несколько партий с одним номером (Р4а-9); ключ выбирает действие, а не отказывает (Р4а-2) |
| «средняя цена здесь не меняется» без условия | условный шаг задач 9 и 13 | Р5-16: подключает второй из этапов 4а и 5 (Р4а-8) |
| зависимость от этапа 1 «только задача 9, если слит»; этап 2 не нужен | этап 1 — целиком; этап 2 — для задач 11–13а | таблица «Порядок» плана-требования; `orders-backend-plan.md`, раздел А3, строка «4а (импорт, 3.1, плавка)» |
| `fileIds` + вид файла | `files: BatchFileRef[]` полным набором | БАГ-09 и противоречие «замена/добавка» (З7) |
| задача «`avgSalePrice` учитывает историю» | только хранилище и чтение | среднюю меняет этап 5 (З11) — два плана на одну функцию |
| экспорт по профилю (Р4а-10 черновика) | вне этапа | не требование; БАГ-27 и клиент без чтения CSV (З3) |
| «разбор CSV в моке, XLSX — отказ» без оговорки | отказ записан в §18 соглашений; CSV-разбор доказан близнецом | Л4: отличие мока называется, а не прячется (Р4а-4) |
| «Сертификат едет с отгрузкой — список сертификатов выводится» без источника | из движений `sale` отгрузки, обрезок — родитель | З18, Р4а-13 |
| проверка строк своими правилами адаптера | проверка = применение с откатом | Л5, Р4а-2 |
| страница в `SettingsLayout` | сосед макета, вход ссылкой | макет clean-slate с общей Save (З17), Р4а-14 |
| `IMPORT_ENCODING_UNKNOWN` | `IMPORT_ENCODING_UNREADABLE` | кодировку выбирают из списка; отказ — когда выбранной не читается |
| (ревью сверки) серверный стык с этапом 5 по `products/features/sales_history` | `orders/features/sales_history`, чтение модели своим репозиторием, без `historical_sales_for_product` | Р5-17 плана этапа 5: слайс в модуле заказов, путь в `products` отвергнут |
| (ревью сверки) сертификаты на сервере отгрузок «— этап 2» | задача 13а этого этапа | этап 2 строит С6/С7 (`orders-backend-plan.md:479-480`), сертификатов в его плане нет; этот этап и так ждёт этап 2 |
| (ревью сверки) марка и геометрия товара «войдут в адаптер на этапе 4» без задачи | условные шаги задач 9 и 13 + запись стыка в план этапа 4 (задача 0, п. 5) | «кто вторым, тот подключает», как Р5-16; переход без потерь (Р4а-6) |
| (ревью сверки) номера строк планов 3 и 4 (`:78`, `:1009`, `:107-115`) | места по грепу, без номеров | оба файла правятся параллельно; план 3 и З29/стыковка плана 4 по марке уже сведены |
| (ревью сверки) `patchCategory` | `mockPatchCategory` (`services/mocks/categories.ts:1457`) | такой функции нет — есть `mockPatchCategory` |
