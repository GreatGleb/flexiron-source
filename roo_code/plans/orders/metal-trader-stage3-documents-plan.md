# Этап 3: документы из заказа (К6)

**Статус: план, сверен с кодом 2026-12-02 (прогон metal-trader-plans-rewrite).** Реализация не
начата. Решения Д1–Д27 приняты без владельца по П137/П136 и попадают в реестр задачей 0, когда
владелец скажет «начинаем» (до этого реализация не стартует — его слово 2026-12-02).

**Требования:** [metal-trader-feedback-2026-11-plan.md](metal-trader-feedback-2026-11-plan.md) — К6
(п. 1–15 и «Решено (П137)»); разбор книг А — [client-spreadsheets-analysis.md §3](client-spreadsheets-analysis.md).
**Зависит от:**
- этапа 1 ([metal-trader-stage1-plan.md](metal-trader-stage1-plan.md)) — мера строки `measure`,
  `priceUomId`, `convertQuantity` из `domain/measure.ts` (его §3): без них нет веса строки и печати
  «X кг × Y €/кг»;
- этапа 2 ([orders-backend-plan.md](orders-backend-plan.md), слайсы С1, С7, С9 и раздел
  «Актуализация 2026-12-01») — таблицы `order_invoices`, `order_shipments`, `order_payments` и выпуск
  счёта на сервере. Фронтовые задачи 0–8, 11–14 от этапа 2 **не** зависят (идут на моке), серверные
  9–10 — зависят.

**Решения владельца, на которые план опирается:** П94 (валюты не смешиваются, курса нет), П128
(документы заказа — в общий архив), П132–П133 (тариф сильнее; выключенная тарифом функция — `403`
своим кодом), П134 (ошибочный платёж удаляется), П135/П151 (черновик без клиента), П136 (различия —
настройки), П137 п. 3–5 (резка и доставка — строки-услуги; серия номеров на тип; сертификат по
фактуре), П138 (сумма строки = «кг × €/кг», эхо цены), П150 (пропил не входит в количество), П152
(курс для документа не в базовой валюте — реквизит документа).
**Скилы:** `create-plan.md` (форма), `verify.md` (приёмка и линзы), `vue-rules.md` (весь — задачи
11–13), `create-api-feature.md` и `api-contract.md` (задачи 2, 9, 10).

Ветка: `feat/orders-stage3-documents` от `main` (после слияния этапа 1).

---

## 1. Замер (2026-12-02) — от чего план отталкивается

Каждая строка проверена в этой сессии грепом или чтением; путь — от корня репозитория, фронт —
от `frontend_vue/`.

| # | Факт | Где |
|---|---|---|
| З1 | Счёт — **запись без документа**: `Invoice` (номер, `issuedAt`, `kind`, `shipmentId`, `correctsInvoiceId`, `withdrawsOriginal`, `coveredServiceIds`, суммы, `reason`). Виды — `'advance' \| 'regular' \| 'correction'` | `src/types/order.ts:422`, `:424-468` |
| З2 | Номер счёта — `${order.orderNumber}/INV-${order._nextInvoiceSeq}`, счётчик **на заказ**; id — `${order.id}-INV-${n}`. Расходится с П137 п. 4 (серия на тип, сквозной счётчик) | `src/services/mocks/orders.ts:5003-5005`; счётчик `:165`, `:713` |
| З3 | `mockCreateInvoice` (`orders.ts:4270`) зовут не только из роута `POST /invoices` (`mocks/index.ts:1208-1216`). Сиды: `orders.ts:762`, `orders.ts:786`, `orders.ts:1220`, `orders.ts:1250` и `issueSeedInvoices` (`orders.ts:4628`, вызов `orders.ts:4644`). **Сам мок внутри пользовательских операций:** корректировка строки `mockCorrectOrderLine` (`orders.ts:2627`, вызов `orders.ts:2739`), отмена отгрузки `mockCancelShipment` (`orders.ts:3385`, вызов `orders.ts:3429`), возврат `mockCreateReturn` (`orders.ts:3673`, вызов `orders.ts:3823`) — три выпускают `kind: 'correction'`; и **рекурсивно** сам `mockCreateInvoice` (`orders.ts:4440`) — после отзывающей корректировки выпускает **обычный** счёт `kind: 'regular'` на освободившиеся услуги. У всех трёх операций есть граница «всё проверено, дальше только запись»: `orders.ts:2705`, `orders.ts:3422`, `orders.ts:3752`. Роуты операций: `POST …/items/:itemId/correct` (`mocks/index.ts:1142`), `…/shipments/:sid/cancel` (`mocks/index.ts:1153`), `…/returns` (`mocks/index.ts:1193`) | `src/services/mocks/orders.ts`; `grep -n "mockCreateInvoice(" src/services/mocks/orders.ts` |
| З4 | `POST /invoices` идёт **без** `withIdempotency`: в заказах обёрнуты четыре POST — отмена отгрузки (`mocks/index.ts:1153-1156`), отгрузка, платёж, возврат (`:1164-1186`); счёт — голый вызов (`:1195-1203`). Контракт подтверждает: «`Idempotency-Key` шлют **четыре** POST — отгрузка, платёж, возврат … и отмена отгрузки» | `src/services/mocks/index.ts`; `roo_code/roo-context/api/orders.md:75-79` |
| З5 | В заказе **уже есть** поле `documents: OrderDocument[]` (`id`, `type: string`, `generatedAt`, `generatedBy`, `url`). Засеяно пустым, **не читается нигде** — ни во views, ни в композаблах, ни в сервисе | `src/types/order.ts:485-491`, `:495`; `mocks/orders.ts:700`, `:1664`; `grep -rn documents src/views/admin/orders src/composables/useOrderCard.ts src/services/ordersService.ts` — только комментарий `OrderCardPage.vue` («What each of the order's documents is worth today…») |
| З6 | `OrderDocumentType = 'local' \| 'export'` — тип **комплекта** документов заказа; предлагается по стране клиента `suggestedDocumentType` и правится руками | `src/types/order.ts:16`, `:457`; `src/domain/countries.ts:339`; `src/composables/useOrderCreate.ts:193` |
| З7 | Флаг `orderDocumentGen` объявлен в трёх файлах и **не читается нигде** | `src/config/featureFlags.ts:59`, `src/types/features.ts:55`, `tests/e2e/helpers/flags.ts:80`; `grep -rn orderDocumentGen src tests` — только эти три |
| З8 | Панель счетов карточки — `data-test="order-invoices"` под флагом `orderInvoicesPayments`; файлы заказа — `FileItem` с `download-url="#"` | `src/views/admin/orders/OrderCardPage.vue` — `data-test="order-invoices"`, флаг `orderInvoicesPayments`, `data-test="order-file-item"` |
| З9 | Выпуск счёта из UI — три quick-action вызова `createOrderInvoice`: по отгрузке, только за услуги, авансовый | `src/composables/useOrderCard.ts:1071`, `:1111`, `:1132`; сервис `src/services/ordersService.ts:427` |
| З10 | Отгрузка: `carrier`, `vehicle`, `waybillNumber` — строки, вводятся при создании | `src/types/order.ts:340-351`; `src/services/ordersService.ts:297-317` |
| З11 | Движение `sale` пишется **на каждую партию**, ссылается на отгрузку (`referenceType: 'order-shipment'`, `referenceId: shipment.id`), несёт `batchId`, `productId` — отсюда выводится «какие партии ушли этой отгрузкой» | `src/services/mocks/orders.ts:3821-3838`; `src/types/warehouse.ts:384-419` |
| З12 | Платёж: `amount`, `paidAt`, `purpose: 'advance' \| 'balance' \| 'refund'`, `invoiceId`, `note`. **Способа оплаты (наличные/банк) нет**. Платёж удаляется (П134) | `src/types/order.ts:470-481`; `mocks/orders.ts:4565` (`mockAddOrderPayment`), `:4020` (`mockDeleteOrderPayment`) |
| З13 | Режимы НДС: `standard`, `export_zero`, `reverse_charge`, `exempt`; комментарий «Zero rates need a legal basis on the invoice» — основания нигде нет | `src/domain/orderPricing.ts:16-21` |
| З14 | Готовые доменные куски: `round2` и `formatCents` (`orderPricing.ts:114`, `:131`), `receivableDueDate(issuedAt, paymentTermsDays)` (`receivable.ts:24`), `invoiceBalances` (`receivable.ts:133`) — оплачено/к оплате по счёту | `src/domain/` |
| З15 | Фронтовый `CompanyInfo` — `name`, `legalAddress`, `vatCode`, `bankName`, `bankAccount`, `logoUrl?`. **Отстаёт от сервера:** серверная модель и контракт уже несут `timezone`, `countryCode`, `confirmationCode`. **Кода компании, телефона, e-mail, SWIFT нет ни там, ни там** | `src/types/settings.ts:4-11`; `backend/app/modules/settings/shared/models.py:12-36`; `roo_code/roo-context/api/settings.md:112` и дальше («тип фронта … отстаёт») |
| З16 | Клиент: `name`, `companyCode`, `vatCode`, `address`, `country`, `phone`, `email`, `paymentTermsDays`… Формы юрлица, флага «не показывать название», адресов доставки нет. Сервер — те же колонки | `src/types/client.ts:15-49`; `backend/app/modules/clients/shared/models.py:11-32` |
| З17 | Снимок клиента в заказе: `clientName`, `clientVatCode`, `clientAddress`, `clientPaymentTermsDays`; **кода компании и страны в снимке нет**; `clientId: string` (П135 ещё не реализован — это этап 6) | `src/types/order.ts:494-509` |
| З18 | Кода КН, допуска, Incoterms, адреса доставки, номера заказа клиента нет нигде | `grep -rn "cnCode\|incoterm\|legalForm\|deliveryAddress\|clientOrderRef\|carrierId" src` — пусто |
| З19 | Партия: `lotCode`, `certificateRef`; плавки нет. План этапа 4а вводит у партии `heatNumber` и `certificateType` и вид файла `kind: 'mill_certificate'`; **марку и стандарт партия не дублирует** — это поля товара этапа 4 (Р4а-9) | `src/types/warehouse.ts:84`, `:111`; `metal-trader-stage4a-import-certificates-plan.md` — Р4а-9 `:229-235`, Р4а-10 `:254-255`, `BatchFileKind` `:396` (план правится параллельно, строки плывут — искать `grep -n "Р4а-9\|Р4а-10\|BatchFileKind"`) |
| З20 | Ни одной библиотеки шаблонов и PDF: в `frontend_vue/package.json` нет `pdf`, `nunjucks`, `jinja`, `handlebars`; в `backend/requirements.txt` — fastapi, uvicorn, sqlalchemy, alembic, asyncpg, pydantic, pydantic-settings, python-dotenv, python-multipart, passlib, itsdangerous | греп по обоим файлам |
| З21 | **Хранилище файлов на бэкенде есть** (черновик плана писал обратное): `app/core/uploads` — `store_file(db, tenant_id, original_name, storage_path, size, mime, uploaded_by, is_draft)`, модель `UploadedFile`, `POST /api/uploads`. Файлы раздаются **публично** через `StaticFiles` на `/static/uploads` — защищённую выдачу вводит слайс С6 плана uploads (статус плана — «спроектировано») | `backend/app/core/uploads/service.py:15`, `models.py`, `action.py:18,26`; `backend/app/main.py:100-102`; `roo_code/plans/uploads/uploads-backend-plan.md:3`, `:251` |
| З22 | Архив: модель `DocumentArchiveItem` (`document_type` с комментарием `'invoice','facture','waybill','cmr','other'`, `file_id` → `uploaded_files` RESTRICT, `related_entity_type/id/number`, `uploaded_by_name`), слайс только **читает** (`GET`); **писателя нет ни одного**; `finance/internal_api/interface.py` — одна строка докстринга | `backend/app/modules/finance/shared/models.py:88-128`; `finance/features/archive/action.py:18`; `grep -rn "DocumentArchiveItem(" backend/app` — только класс |
| З23 | Фронт архива: `ArchiveDocumentType = 'invoice' \| 'facture' \| 'waybill' \| 'cmr' \| 'other'`; мок — статический `MOCK_ARCHIVE`, в нём запись `Invoice #ORD-2026-100/INV-1` (номер старого формата З2) | `src/types/finance.ts:64-79`; `src/services/mocks/finance.ts:274-277`, `:449` |
| З24 | **Почта уже доступна другим модулям** (черновик предлагал выносить транспорт в `core/mail` — не нужно): `bcc/internal_api/interface.py` отдаёт `send_smtp_message`, `MailServerConfig`, `MailNotConfiguredError`, `is_mail_configured`; `settings` уже шлёт через него тестовое письмо, конфиг собирает `build_server_config` | `backend/app/modules/bcc/internal_api/interface.py:20-41`; `backend/app/modules/settings/features/mail/domain.py:26`, `:105-119` |
| З25 | `settings/internal_api` отдаёт валюты, единицы, `init_company_info` — **ни реквизитов компании, ни конфига почты** другим модулям не отдаёт | `backend/app/modules/settings/internal_api/interface.py:22-72` |
| З26 | **Тарифного шлюза на бэкенде нет:** `billing` — модели `Plan`, `PlanFeature`, `TenantFeatureOverride`, `FeatureDefinition`, `features/` пуст, функций проверки фичи нет; кода `FEATURE_NOT_IN_PLAN` нет нигде | `backend/app/modules/billing/shared/models.py:75-155`; `grep -rn "FEATURE_NOT_IN_PLAN\|require_feature" backend/app frontend_vue/src` — пусто |
| З27 | Мок заказов отказывает через `refuse(code)`; статус берётся из `ORDERS_REFUSAL_STATUS`, **неизвестный код → 500** | `src/services/mocks/orders.ts:5381`, `:5465-5468` |
| З28 | Спека кодов заказов всё ещё ищет `throw new Error(` (регулярка на строке 32), а мок бросает через функцию отказа (З27), — новых кодов спека не видит — чинится первой задачей этапа 2 (А2) | `src/services/mocks/order-audit-contract-conformance.spec.ts:32`; `orders-backend-plan.md`, раздел А2 |
| З29 | Домен контракта определяется **машиной** — первым сегментом пути: `domainOf` → `/api/orders/...` живёт в `api/orders.md`, `/api/settings/...` — в `api/settings.md`. Отдельного `api/documents.md` быть не может (спека требует файл своего домена) | `src/services/contractInventory.ts:132-135`; `src/services/contract-conformance.spec.ts:130-131` |
| З30 | Настройки — вкладки `SettingsLayout.vue` (`SETTINGS_TABS`, `VALID_TABS` выводится из них) и дочерние роуты `admin-settings-*`; общий Save, данные — `useSettings.fetchAllSections` (девять параллельных запросов) | `src/views/admin/settings/SettingsLayout.vue:62-108`, `:116`; `src/router/index.ts:371-418`; `src/composables/useSettings.ts:251-271` |
| З31 | Скачивания файла с сервера во фронте нет: хелперы `apiGet/apiPost/apiPut/apiPatch/apiDelete/apiUpload` — все JSON, каждый под моками уходит в свой `*Mock` из `mocks/index` (`api.ts:210-211`, `:248-249`); `Blob` строят только локальные экспорты CSV. Авторизация — заголовок `Authorization` из `authHeaders()` (`authToken.ts:62-68`, подключается в `api.ts:3`, `:37`), поэтому голая ссылка `<a href>`/`window.open` на защищённый эндпоинт придёт без неё | `src/services/api.ts:202-321`; `SuppliersListPage.vue:205-224` |
| З32 | Демо-сайт собирается из фронта и **работает на моках** без сервера (`base` для GitHub Pages, `outDir: '../site'`) — значит документ обязан строиться и во фронте | `frontend_vue/vite.config.ts:9-35` |
| З33 | Бэкенд: 46 миграций; заказы — модели `Order` (`client_id` не nullable), `OrderItem`, `features/` пуст; гейты устройства — `test_module_boundaries.py`, `test_slice_layers.py`, `test_router_registry.py`, `test_tenant_scope.py`, `test_error_catalogue.py` | `ls backend/alembic/versions/*.py \| wc -l`; `backend/app/modules/orders/shared/models.py:11-30`, `:77-80`; `ls backend/tests` |
| З35 | Архив: колонка `url` обязательна (`String(500)`, `nullable=False`), список отдаёт её как есть; страница архива скачивает голой ссылкой `<a :href="doc.url" download>`. План uploads, С8: «временный URL не хранить» | `backend/app/modules/finance/shared/models.py:110`; `finance/features/archive/domain.py:39`; `src/views/admin/finance/DocumentArchivePage.vue:203-207`; `roo_code/plans/uploads/uploads-backend-plan.md:253` |
| З36 | Базовая валюта: фронт — `GlobalConstants.defaultCurrency: string` (код, в моке `'EUR'`); сервер — `settings/internal_api.get_default_currency` отдаёт **id** валюты `is_default`, без неё — первой в списке | `src/types/settings.ts:24-28`; `src/services/mocks/settings.ts:57`; `backend/app/modules/settings/internal_api/interface.py:49-61` |
| З37 | Файлы — П11: подписанная ссылка со сроком ~15 минут вместо раздачи статикой. План uploads воплощает её так: байты — `GET /api/uploads/:id/content` с подписью в query, подпись связывает файл, компанию и срок, права проверяются заново при скачивании; при нынешнем Bearer-транспорте клиент всё равно качает **авторизованным fetch** и строит локальный object URL; временный URL не хранится (С8). Коды: `FILE_LINK_EXPIRED` 403, `FILE_LINK_INVALID` 403. Кода подписи в `backend/app/core/uploads/` нет (`grep -c sign` по его файлам — 0 в каждом) | `roo_code/plans/api/audit/00-решения-владельца.md:113`; `roo_code/plans/uploads/uploads-backend-plan.md:44`, `:108-116`, `:166-167`, табл. кодов `:179-192` |
| З34 | E2E заказов не проверяют формат номера счёта (`grep -rn "INV" tests/e2e/admin/orders` — пусто); юнит-фикстура с литералом номера одна — `useClientCard.spec.ts:137` | |

---

## 2. Решения без владельца

Приняты по поручению владельца (П137 — по логике ERP; П136 — различия заказчиков настройками).
Задача 0 записывает их в реестр следующими свободными номерами П. Номера Д стабильны и при правке
плана не переставляются (новые решения — в конец): на них ссылаются планы этапа 4 (Д6), этапа 4а
(Д10, Д20, Д24) и этапа 4б (Д8, Д15, Д17).

**Д1. Документ = неизменный снимок + отрисовки.** При выписке собирается `DocumentSnapshot` —
данные документа целиком (стороны, строки, итоги, НДС с основанием, сумма прописью на обоих
языках, номер, дата, курс). Снимок хранится и больше не меняется. Файл (`rendition`) — отрисовка
снимка на одном языке; отрисовка делается один раз и хранится, повторное скачивание отдаёт тот же
файл. Правка выписанного — только корректирующим документом (К6 п. 7). Документ хранит свои цифры, а
не ссылку на заказ, который потом меняется.

**Д2. Отрисовка: один шаблон, два движка, ноль арифметики в шаблоне.** Шаблон — HTML с синтаксисом
из общего подмножества Jinja2 и Nunjucks: переменные, `if`, `for`, `loop.index`, фильтры **только из
белого списка** `money`, `qty`, `date`, `text` (экранирование по умолчанию включено у обоих). Сервер:
Jinja2 → HTML → WeasyPrint → PDF. Фронт (мок, демо-сайт З32, предпросмотр): Nunjucks → HTML, печать
браузером. Числа приходят в снимке уже посчитанными и **уже отформатированными строками** (`money`
и `qty` только выбирают поле), поэтому движки не могут разойтись в деньгах — только в вёрстке.
Белый список проверяет спека: шаблон с любым другим фильтром или с арифметическим оператором
внутри `{{ }}` — красный тест.

**Д3. Нумерация — серия на тип документа (П137 п. 4).** `DocumentSeries`: тип, префикс, шаблон
номера (по умолчанию `{prefix}{yyyy}-{n:05}`), сброс по году (по умолчанию да), счётчик **по паре
серия × год**. Номер выдаётся в транзакции выписки; на сервере — `SELECT … FOR UPDATE` по строке
счётчика, откат транзакции возвращает номер — пропусков и дублей нет. Черновика с номером не бывает
(это и есть флаг «без номера» из книг А). Номер уникален парой с арендатором.

**Д4. Типы первого набора — книги А (К6 п. 8), каждый включается настройкой.** `proforma` (IAS по-
литовски, Proforma по-английски), `invoice` (PVM SF / Invoice), `credit_note` (кредитная PVM SF /
Credit note), `waybill` (krovinio važtaraštis), `cmr`, `certificate` (сертификат по фактуре),
`labels` (наклейки на груз), `cash_receipt` (KPO). Языки документа — `lt` и `en` (CMR по-немецки из
книг А — не в этом этапе, §6). Нумеруются все, кроме `labels`: наклейка — не учётный документ.

**Д5. Основание документа — существующая запись заказа; новых видов счёта нет.**
`proforma` ← `Invoice.kind = 'advance'`, `invoice` ← `'regular'`, `credit_note` ← `'correction'`;
`waybill`, `cmr`, `labels` ← `Shipment`; `certificate` ← `Invoice` вида `regular` (его отгрузка);
`cash_receipt` ← `Payment` с `method = 'cash'` (Д18). Тип не подходит основанию — отказ
`DOCUMENT_BASIS_MISMATCH`.

**Д6. Строка документа печатается в единице продажи (К6 п. 3) с весом строки; «X кг × Y €/кг» —
настройка печати** `documents.lineStyle = 'as_sold' | 'per_kg'`, по умолчанию `as_sold`. Сумма строки
**всегда** — сумма записи заказа, не пересчёт. В `per_kg` количество — кг из меры строки (этап 1,
`convertQuantity(…, 'uom-kg', measure)`), цена за кг — выводится; у строки, чья единица цены — кг
(П138, этап 1), это ровно названная цена (эхо цены), и `round2(кг × цена) = сумма` по П138. Строка,
у которой мера не знает кг, печатается `as_sold` и даёт предупреждение проверки (Д12).
«Растворить резку в цене за кг» (П137 п. 3) — это перенос сумм услуг в строки товара, а услуга сегодня
к строке не привязана (`OrderService` без `itemId`, `types/order.ts`): привязку вводит калькулятор
резки, поэтому перенос — этап 4 (`grep -n itemId src/types/order.ts` — пусто). Обратный расчёт «нужно получить EUR» (К6 п. 10) — ввод цены, тоже
этап 4.

**Д7. Основание нулевой ставки — текст на пару `VatMode` × язык в настройках арендатора**
(`documents.vatBasisTexts`). Значения по умолчанию задача 1 берёт из официального текста закона ЛР о
НДС и пишет в журнал ссылку и дату сверки; **в плане формулировок и номеров статей нет намеренно** —
не проверены. Выписка документа с нулевым режимом без текста на языке документа —
`VAT_BASIS_MISSING`. Текст копируется в снимок (Д1).

**Д8. Сумма прописью** — `domain/amountInWords.ts`, `amountInWords(amount, currency, lang)`; LT и EN,
целая часть словами + центы цифрами (`… eurų 05 ct` / `… euro and 05 cents`), название валюты — из
словаря модуля для EUR и кодом для прочих. Порт в Python — одна функция, спека-близнец на общих
фикстурах (задача 10).

**Д9. Новые данные — ровно то, что печатается:**
- компания: `companyCode`, `phone`, `email`, `bankSwift`; фронтовый тип догоняет сервер —
  `timezone`, `countryCode`, `confirmationCode` (З15). Несколько счетов — §6;
- клиент: `legalForm: string | null` (код из справочника форм юрлица в настройках, по умолчанию
  UAB, AB, MB, IĮ, VšĮ, TŪB, KŪB, AS, SIA, OÜ, GmbH, Sp. z o.o. — список данных, не кода, П136),
  `hideNameOnDocuments: boolean`, `deliveryAddresses: string[]`;
- снимок клиента в заказе (П135 — при назначении клиента): `+ clientCompanyCode`, `clientCountry`,
  `clientLegalForm`, `clientHideName`; все четыре `null`, пока у черновика нет клиента (П135/П151).
  Пишет их **одна функция снимка** `clientSnapshot(client)` в `mocks/orders.ts` — та же, что
  заводят этап 4 (Р4-8, `clientSnapshot(client, groups)`) и этап 6 (его задача 3): сегодня снимок
  записан двумя копиями (`mocks/orders.ts:672-675` — сид, `:1750-1754` — `mockCreateOrder`). На
  сервере — поля `ClientSnapshot` из `clients/internal_api.get_client_snapshot` (задача 6 этапа 2),
  а не второе чтение клиента;
- товар: `cnCode: string | null` (8 цифр), `toleranceText: string | null` (свободный текст
  допуска, например «±0,5 мм» — у разных профилей допуск разной природы, число не подходит);
- заказ: `incoterms: Incoterm | null` (`'EXW' | 'FCA' | 'CPT' | 'CIP' | 'DAP' | 'DPU' | 'DDP' | 'FAS' |
  'FOB' | 'CFR' | 'CIF'` — редакция 2020, а не 2010 из книг А), `incotermsPlace`, `deliveryAddress`,
  `clientOrderRef` (номер заказа клиента), все `string | null`;
- отгрузка: `carrierId: string | null` (справочник перевозчиков в настройках — новый),
  `trailerWeightsKg: number[]` (вес по полуприцепам для CMR); `carrier` остаётся строкой-снимком
  имени перевозчика;
- платёж: `method: 'bank' | 'cash'`, по умолчанию `'bank'` (Д18).

**Д10. Отправка по почте — через `bcc/internal_api.send_smtp_message`** (З24), без выноса в `core`.
Модуль `orders` получает конфиг почты новой функцией `settings/internal_api.get_mail_server_config`
(З25). Письмо: тема и текст — шаблон арендатора на язык документа (`documents.mailTemplates`),
вложения — файл отрисовки плюс, для `certificate`, загруженные заводские сертификаты партий (П137
п. 5; файлы `kind: 'mill_certificate'` появляются этапом 4а — до него вложений-сертификатов нет).
Не настроена почта — `MAIL_NOT_CONFIGURED` (код уже есть, `mocks/settings.ts:430`). Отправка пишется
в документ (`sentTo[]`) и в журнал заказа. `Idempotency-Key` обязателен.

**Д11. Файл отрисовки — запись `UploadedFile` через `store_file` (З21), но не в публичный каталог.**
PDF кладётся в `backend/storage/documents/<tenant>/` (вне `StaticFiles`), `is_draft=False`, и
отдаётся только эндпоинтом документа с проверкой прав. Причина: документ несёт реквизиты клиента, а
`/static/uploads` раздаётся без авторизации до слайса С6 uploads. Когда С6 сделает `storage_path`
относительным, его миграция обязана учесть и этот каталог — строка в «Связи с другими планами» (§6).

**Д12. Проверки перед выпиской (К6 п. 15) — отказы сервера и предупреждения, обе формы из одной
функции** `documentChecks(type, basis, order, settings, company, request)` — шесть аргументов:
`company` (реквизиты продавца из настроек компании) нужен проверке `COMPANY_DETAILS_INCOMPLETE`;
`request: DocumentCheckRequest = { lang: DocumentLang | null; rate: DocumentRateInput | null;
baseCurrency: string }` — то, что пришло в запросе выписки, плюс код базовой валюты (З36): без него
функция не может решить ни `DOCUMENT_LANG_UNSUPPORTED`, ни `DOCUMENT_RATE_REQUIRED`. `lang: null` —
язык не запрошен, проверки языка нет (Д16 сам берёт разрешённый); `rate: null` при валюте заказа ≠
`baseCurrency` у типов с курсом (`invoice`, `proforma`, `credit_note`) — отказ
`DOCUMENT_RATE_REQUIRED`. `GET …/documents/checks` передаёт `lang` из query (нет — `null`) и
`rate: null`: в предпросмотре курс ещё не введён, поэтому код `DOCUMENT_RATE_REQUIRED` там означает
«покажи поле курса», и диалог выписки (задача 11) снимает блокировку по этому одному коду, когда поле
курса заполнено; остальные отказы блокируют. Та же сигнатура — в задаче 5, в моке (задача 8) и в
порте на сервер (задача 10):
- отказ (выписка невозможна): `DOCUMENT_TYPE_DISABLED`, `DOCUMENT_BASIS_NOT_FOUND`,
  `DOCUMENT_BASIS_MISMATCH`, `VAT_BASIS_MISSING`, `COMPANY_DETAILS_INCOMPLETE` (нет названия, кода
  компании, адреса или банковского счёта), `ORDER_CLIENT_REQUIRED` (тот же код, что П135 для смены
  статуса: смысл один — у заказа нет клиента), `DOCUMENT_RATE_REQUIRED` (Д17);
- предупреждение (выписка возможна): строка без веса при `per_kg` (Д6), строка товара без `cnCode`
  на `invoice`/`certificate` экспортного заказа, отгрузка без перевозчика на `cmr`;
- отказ `DOCUMENT_LANG_UNSUPPORTED` — запрошенный язык не входит в языки типа (Д16, Д27).
«Год не текущий» и «нет номера» из книг А не нужны: дату и номер ставит сервер. UI показывает
список заранее — `GET …/documents/checks`.

**Д13. Флаг и тариф.** Мёртвый `orderDocumentGen` (З7) становится флагом раздела документов в
карточке заказа и вкладки «Документы» в настройках, по умолчанию `true`. Тарифный шлюз (П132–П133)
этап **не строит**: механизма проверки фичи на сервере нет вовсе (З26), а строить его ради одной
функции — значит завести второй путь для всех остальных. Функция `documents` заводится строкой
`FeatureDefinition` в сиде, проверка — в плане тарифного шлюза (§6).

**Д14. Блоки строк (К6 п. 9)** — группировка при печати по категории товара верхнего уровня, услуги
— отдельным последним блоком. Настройка `documents.groupLinesBy = 'none' | 'category'`, по умолчанию
`'category'`. Блок — заголовок + индексы строк в снимке.

**Д15. Выпуск счёта и есть выписка документа.** Номер выдаётся **записи `Invoice`** из серии её
вида (Д5), и в той же операции собирается снимок документа. Причины: (а) i.SAF этапа 4б строится из
снимков (план этапа 4б, решение Р4б-2; состав типов реестра — Р4б-3: по умолчанию `invoice` и
`credit_note`) — счёт без снимка выпал бы
из реестра; (б) выпуск счёта замораживает строки (`documentIssued`) — содержимое документа
закреплено в этот же момент; (в) два номера у одного счёта (запись и документ) — вторая реализация
правила. Проверки Д12 идут в **роуте** выпуска (действие пользователя). **Внутренний выпуск** —
все места З3, где счёт выпускает сам мок/сервер внутри другой операции: корректировки из
`mockCorrectOrderLine` (`:2738`), `mockCancelShipment` (`:3428`), `mockCreateReturn` (`:3822`) и
обычный счёт на освободившиеся услуги из самого `mockCreateInvoice` (`:4439`). Правило для всех
четырёх одно: проверок Д12, кроме курса, не проходит и **копирует стороны, основание НДС и язык из
снимка счёта-источника** — для корректировки это исправляемый счёт (`correctsInvoiceId`), для
обычного счёта `:4439` — отозванный оригинал, чьи услуги он перевыставляет. Всё, что проверяет Д12
кроме курса, источник уже прошёл; кредитная фактура обязана называть те же стороны, что оригинал.
Курс не копируется — он берётся из операции-причины (Д17). Сиды (`:762`, `:786`, `:1220`, `:1250`,
`issueSeedInvoices` `:4643`) идут тем же путём выпуска без роута; их данные обязаны проходить
`documentChecks` без отказов (правило «мок-данные — правда»), это проверяет спека задачи 8.
`POST /invoices` получает обязательный `Idempotency-Key` (З4) — выписка с номером необратима.

**Д16. Язык — свойство отрисовки, а не документа.** Снимок держит языкозависимые строки на обоих
языках (`{ lt, en }`: основание НДС, сумма прописью, названия единиц, заголовки блоков). Первая
отрисовка — на языке по умолчанию: `lt`, если `order.documentType = 'local'`, иначе `en` (поле уже
правится руками, З6; правило «по стране» не дублируется). **На каких языках тип вообще выписывается —
настройка арендатора** `documents.languages[type]` (К6 п. 2, П136; по умолчанию оба, пустой список
не принимается — `VALIDATION_ERROR`). Если язык по умолчанию типу не разрешён — берётся первый
разрешённый. Вторая отрисовка — по запросу (`POST …/renditions { lang }`), из того же снимка, тот же
номер; язык вне `languages[type]` — `DOCUMENT_LANG_UNSUPPORTED`. Повтор того же языка отдаёт
существующую отрисовку, не создаёт вторую.

**Д17. Курс (П152).** Если валюта документа не равна базовой валюте арендатора (фронт —
`constants.defaultCurrency`, код; сервер — `get_default_currency`, id, код берётся по нему, З36),
пользователь при выпуске `invoice`/`proforma` вводит **только** значение курса и источник:
`rate: { value, source }`. Дату курса человек не вводит: П152 — «курс на дату документа», поэтому
выписка ставит `rate.date = snapshot.date` (та же функция даты, что печатает дату документа, П62).
В снимок ложится `rate: { value, date, source, base, vatInBase }`: `base` — код базовой валюты на
момент выписки (базу могут сменить позже, снимок не должен зависеть от текущих настроек — это
требование Р4б-4 плана этапа 4б), `vatInBase` — НДС документа в базовой валюте, посчитанный
**один раз** при выписке (`round2(vat × value)`) и дальше только читаемый. Используется ровно в двух
местах, оба — этого документа (П152): печать строки «НДС в базовой валюте» и выгрузка i.SAF (этап
4б читает поле снимка, своей формулы «сумма × курс» не заводит). В суммах заказа, отчётах, долгах
курс не участвует (П94). Без курса — `DOCUMENT_RATE_REQUIRED`. **У каждого документа `rate.date`
равна его собственной `date`** — буквально П152, и для `credit_note` тоже: курс оригинала не
копируется, иначе у корректировки была бы чужая дата курса. Значит, курс для внутреннего выпуска (Д15)
вводит человек в операции, которая его вызывает: тела `POST …/items/:itemId/correct`, `POST
…/shipments/:sid/cancel`, `POST …/returns` и `POST …/invoices` (корректировка с отзывом, которая
выпускает и счёт `:4439`) получают `rate?: DocumentRateInput`. Если валюта заказа ≠ базовой и операция
выпустит хотя бы один счёт, а `rate` нет, — отказ `DOCUMENT_RATE_REQUIRED` **до** границы «дальше
только запись» (`:2704`, `:3421`, `:3751`, З3): ничего не изменилось, счётчик серии не сдвинулся. Все
счета одной операции получают один курс — у них одна дата. В базовой валюте поле не нужно и
игнорируется. Сиды выпускают счета только в базовой валюте. Если этап 4б по правовой базе
потребует в базовой валюте ещё сумму без НДС или итог, они дописываются полями `netInBase`/
`grossInBase` **в этот же объект и эту же функцию** (Р4б-4 его плана). Обобщено на «базовую валюту»
вместо «евро» по П136.

**Д18. KPO — только на наличный платёж.** У платежа появляется `method: 'bank' | 'cash'` (по
умолчанию `'bank'`, засеянные платежи — `'bank'`). `cash_receipt` выписывается только на платёж
`cash` с положительной суммой. Это закрывает вопрос 2 ночного отчёта без владельца: приходный
кассовый ордер на банковский перевод — неверный документ. Лимиты наличных — §6.

**Д19. Номер накладной один.** Выписка `waybill` записывает свой номер в `shipment.waybillNumber`.
Если у отгрузки номер уже введён руками — отказ `WAYBILL_NUMBER_ALREADY_SET` (две накладные на одну
машину). Когда тип `waybill` включён, поле номера в форме отгрузки скрыто; выключен — ввод руками,
как сейчас (внешняя накладная).

**Д20. Сертификат по фактуре (П137 п. 5)** — строки фактуры с маркой и, по каждой, партии, ушедшие
**этой отгрузкой**: из движений `sale` отгрузки (`referenceType = 'order-shipment'`, З11),
сгруппированных по `(productId, batchId)` за вычетом обратных. По партии печатаются `batchNumber`,
`lotCode`, `certificateRef`; `heatNumber`, `certificateType` — `null` до этапа 4а (поля снимка
заводятся сразу, заполнение — его задача; у партии этапа 4а есть ровно эти два поля, З19). **Марка у
партии не печатается:** по Р4а-9 марка и стандарт — свойства товара, их печатает строка документа
через `documentLineAttributes` (Д24, наполняет этап 4). Отгрузка без движений — отказ
`DOCUMENT_BASIS_MISMATCH`. **Одна функция «партии отгрузки»** на этот этап и этап 4а (его Р4а-13 — эндпоинт сертификатов
отгрузки выводит партии из тех же движений): чистая `shipmentBatches(movements)` в
`src/domain/shipmentBatches.ts` — `sale` минус обратные движения отгрузки, по `(productId, batchId)`;
у куска обрезка движение уже несёт родительскую партию (`batchId: allocation.batchId ??
pieceParent.get(…)`, `src/services/mocks/orders.ts:3825`). Кто из этапов 3 и 4а первым, тот
заводит её (признак — `test -f frontend_vue/src/domain/shipmentBatches.ts`), второй зовёт; на
сервере — один порт в `backend/app/modules/orders/shared/` с тем же правилом.

**Д21. Документы, чьё основание отменено, не исчезают.** Отменённая отгрузка (`cancelled`) не
удаляет свои `waybill`/`cmr`/`labels`: они получают производный признак `voided` (из
`shipment.cancelled`, не хранится) и пилюлю «аннулирован». **То же для KPO:** платёж с выписанным
KPO удаляется как любой другой (П134: отмены платежа нет, ошибочный убирается удалением — запрет
удаления оставил бы ошибочный наличный платёж навсегда). KPO при этом не удаляется и номер серии не
освобождается: снимок неизменен (Д1), а пропуск номера в кассовых ордерах хуже аннулированного
ордера. KPO получает `voided: true` — производный признак «основания-платежа больше нет», не хранится.
Отдельной операции «аннулировать документ» и корректирующего документа к KPO нет: аннулирование
следует из основания — у отгрузки это её отмена, у платежа — его удаление. Выписать KPO заново на
исправленный платёж — обычная выписка с новым номером. Правило `voided` одно на все типы:
`voided = основание отменено (shipment.cancelled) или основания нет (платёж удалён)`; счета не
удаляются (в моке нет ни роута, ни функции удаления счёта: `grep -n "mockDeleteInvoice"
src/services/mocks/orders.ts` — пусто), их исправляет `credit_note` (Д5).

**Д22. Шаблоны — файлы во фронте, копия на сервере под спекой равенства.** Источник —
`frontend_vue/src/documents/templates/<type>.njk`: их собирает демо-сайт (З32) через
`import.meta.glob('…/*.njk', { query: '?raw', import: 'default', eager: true })`. Серверная копия —
`backend/app/modules/orders/features/documents/templates/`; спека `documentTemplates.sync.spec.ts`
(фронт, окружение node, читает оба каталога) требует побайтного равенства и одного и того же списка
файлов. Тексты интерфейса документа (заголовки граф) — `frontend_vue/src/documents/templates/i18n/<lang>.json`,
копируются так же.

**Д23. «Как выглядят» (К6 п. 2) в этом этапе — настройками поверх общих шаблонов; свой HTML — нет.**
Арендатор настраивает: включённые типы (`enabledTypes`), серии, **языки каждого типа**
(`languages`, Д16), логотип (уже есть), `lineStyle`, `groupLinesBy`, тексты оснований НДС, шаблоны
писем, подпись (имя и должность подписанта) и **текст внизу документа по типу** (`footerTexts[type]`
на LT/EN — реквизиты, условия, «товар получил, претензий нет» и т. п.; копируется в снимок,
`snapshot.footerText`). Загрузка арендатором своего HTML-шаблона — после первого набора (§6).
Причина: шаблон исполняется движком на сервере; свой шаблон арендатора — это чужой код в Jinja2, и
белый список фильтров Д2 охраняет его только для шаблонов из репозитория (спека читает файлы
каталога, а не данные арендатора). Пускать чужие шаблоны можно только с песочницей и спекой на
неё — это отдельная работа, а различия книг А и Б (К6) покрываются настройками выше.

**Д24. Марка и размеры строки — одна функция-шов.** `documentLineAttributes(product)` возвращает
`{ grade, dimensions }`; в этом этапе — `null` (геометрия и марка — первоклассные поля товара
только с этапа 4, а читать пользовательские поля категории по id — хрупко, `cutting.ts` уже этим
болеет). Этап 4 наполняет функцию — других мест правки нет.

**Д25. Контракт — в файлах своих доменов** (З29): документы заказа — раздел «Документы» в
`api/orders.md`, коды — §6 `orders-backend-contract.md`; серии, настройки документов, перевозчики,
формы юрлица — `api/settings.md`; поля клиента — `api/clients.md`; товара — `api/products.md`;
типы архива — `api/finance.md`.

**Д26. Архив (П128) — запись на каждую отрисовку.** Сервер пишет `DocumentArchiveItem` через новую
функцию `finance/internal_api.add_archive_item` (З22: писателя нет). `document_type` — тип документа
(Д4); список `ArchiveDocumentType` фронта расширяется восемью типами, `'facture'` и `'other'`
остаются для загруженных руками. Мок архива выводит записи заказов из документов заказов, а
статические записи со ссылкой на заказ (З23) удаляются — иначе две правды.
**`url` записи архива** (колонка обязательна, З35) — постоянный путь API к **метаданным**
отрисовки: `/api/orders/{orderId}/documents/{docId}/file?lang={lang}`. Сама подписанная ссылка на
байты в архив не пишется: она живёт ~15 минут (П11, З37), а временный URL не хранится (С8 uploads).
И не `/static/uploads/…` (Д11: файла там нет). Страница архива сейчас качает голой ссылкой
`:href="doc.url"` (`DocumentArchivePage.vue:203-207`), а она уйдёт без заголовка авторизации (З31).
Поэтому запись с `url`, начинающимся с `/api/`, качается так: `apiGet(url)` → свежая подписанная
ссылка из ответа → `apiDownload` (Д27); прочие (загруженные руками) — как сейчас.

**Д27. Файл документа — подписанная ссылка П11, скачивание с заголовком авторизации.** Отступления
от П11 нет: `GET …/file?lang=` отдаёт метаданные отрисовки и `url` — **подписанную** ссылку на байты
`…/file/content?lang={lang}&exp={unix-ms}&sig={подпись}`, срок ~15 минут, вычисляется на каждый
запрос и нигде не хранится (З37). Подпись связывает файл отрисовки, компанию и срок; маршрут байтов
проверяет подпись **и** права по токену заново — так же, как маршрут байтов плана uploads (§2.1 его
плана, З37). Истёкшая — `FILE_LINK_EXPIRED` (403): клиент один раз перезапрашивает `…/file` и
повторяет, затем явная ошибка; подделанная — `FILE_LINK_INVALID` (403), без повтора. Коды взяты из
каталога плана uploads, не новые. Транспорт — тот же, что предписывает план uploads при Bearer:
авторизация — заголовок, а не cookie (З31), поэтому `window.open` на ссылку не годится; вводится
`apiDownload(path): Promise<Blob>` в `services/api.ts` по образцу соседних хелперов: под моками —
`downloadMock(path)` из `mocks/index`, иначе `fetch` с `authHeaders()`. Фронт получает `Blob` и
открывает/сохраняет его через `URL.createObjectURL` у себя. Форма `url` одна **и в моке, и на
сервере**; `blob:`-ссылок в ответах API нет. Функция подписи — одна на проект, в
`backend/app/core/uploads/service.py` (`sign_file_link(file_id, company_id, ttl_seconds)`,
`verify_file_link(...)`): кто первым из задачи 10 и слайса С6 uploads до неё дойдёт, тот её и
заводит, второй берёт готовую (задача 10 сначала грепает; строка в «Связях»). Мок подписывает
детерминированно: `sig` — FNV-1a 64 от `fileId|exp` (та же функция, что `contentHash` отрисовки,
задача 8), `downloadMock` проверяет `exp` и `sig`.

### Исправления черновика (что в нём было неверно)

| Черновик | На самом деле | Где |
|---|---|---|
| «Модуля загрузок на бэкенде нет», задача 2 — строить слайсы uploads | хранилище есть в `core/uploads`; этапу нужна только запись файла вне публичного каталога (Д11) | З21 |
| Д10: вынести SMTP в `app/core/mail` | почта уже отдаётся `bcc/internal_api` | З24 |
| Д13: тарифная функция `documents` с `403` | шлюза нет; проверка — в своём плане | З26 |
| Клиенту не хватает телефона и e-mail | они есть | З16 |
| Новый тип `OrderDocumentRecord` рядом с заказом | поле `Order.documents` уже есть и пустует — переиспользуется | З5 |
| `POST /documents` для счёта отдельно от выпуска счёта | выпуск счёта = выписка (Д15) | З3, З4 |
| Язык по стране клиента | по `order.documentType` (Д16) | З6 |
| Отдельный `api/documents.md` — «решить при старте» | решено машиной: `api/orders.md` | З29 |
| KPO на любой платёж | только наличный (Д18) | З12 |
| Курс: дату вводит человек; «нигде больше не используется» | дату ставит выписка = дата документа; `base` и `vatInBase` в снимке; читают печать и i.SAF (П152) | Д17 |
| Марка партии в `DocumentLine.batches`, её вводит этап 4а | у партии этапа 4а только плавка и вид; марка — у товара | Д20, З19 |
| Платёж с KPO удалить нельзя (`PAYMENT_HAS_DOCUMENT`) | удаляется по П134, KPO остаётся `voided` | Д21 |
| «шесть POST» с `Idempotency-Key` | сейчас четыре (вместе с отменой отгрузки), станет семь | З4, задача 2 |
| `url` файла — `blob:`; архив без формы `url` | `…/file` отдаёт подписанную ссылку П11 (~15 мин, не хранится), байты — через `apiDownload`; в архиве — постоянный путь к метаданным `…/file?lang=` | Д26, Д27, З37 |
| Языков типа и вида документа в настройках нет | `languages[type]`, `footerTexts[type]`; свой HTML — позже с причиной | Д16, Д23 |

---

## 3. Формы (TypeScript) — истина для задач 2–8

```ts
// src/types/document.ts — новый
import type { VatMode } from '@/domain/orderPricing'

export type DocumentType =
  | 'proforma' | 'invoice' | 'credit_note' | 'waybill' | 'cmr'
  | 'certificate' | 'labels' | 'cash_receipt'
export type DocumentLang = 'lt' | 'en'
export type DocumentText = Record<DocumentLang, string>

export type DocumentBasis =
  | { kind: 'invoice'; invoiceId: string }
  | { kind: 'shipment'; shipmentId: string }
  | { kind: 'payment'; paymentId: string }

export interface DocumentRendition {
  lang: DocumentLang
  fileId: string
  mime: string            // 'application/pdf' на сервере, 'text/html' в моке
  size: number
  contentHash: string     // клиент сравнивает только на равенство
  renderedAt: string
}

/** Заменяет нынешний OrderDocument (types/order.ts:485-491); Order.documents: OrderDocument[] */
export interface OrderDocument {
  id: string
  orderId: string
  type: DocumentType
  basis: DocumentBasis
  number: string | null   // null только у 'labels' (Д4)
  issuedAt: string
  issuedBy: { userId: string; name: string }   // снимок имени, как uploaded_by_name архива
  snapshot: DocumentSnapshot
  renditions: DocumentRendition[]
  sentTo: Array<{ to: string[]; sentAt: string; by: string }>
  /** Производное (Д21): основание отменено (отгрузка) или удалено (платёж). Не хранится. */
  voided: boolean
}

export interface PartyDetails {
  name: string
  legalForm: string | null
  companyCode: string
  vatCode: string | null
  address: string
  country: string | null
  phone: string | null
  email: string | null
}
export interface SellerDetails extends PartyDetails {
  bankName: string; bankAccount: string; bankSwift: string | null
  logoUrl: string | null
  signatory: { name: string; title: string } | null
}

export interface DocumentLine {
  kind: 'goods' | 'service'
  name: string
  grade: string | null; dimensions: string | null          // Д24
  cnCode: string | null; toleranceText: string | null
  quantity: string; unit: DocumentText                     // отформатировано (Д2)
  unitPrice: string; net: string
  weightKg: string | null
  /** Только certificate (Д20) */
  batches: Array<{ batchNumber: string; lotCode: string; certificateRef: string | null;
                   heatNumber: string | null; certificateType: string | null;   // этап 4а, Р4а-9
                   quantity: string }> | null              // марки у партии нет — она в grade строки (Д20, Д24)
}

export interface DocumentSnapshot {
  type: DocumentType
  number: string | null
  date: string                       // дата документа в поясе арендатора (П62)
  currency: string
  seller: SellerDetails
  buyer: PartyDetails & { hideName: boolean }
  orderNumber: string
  clientOrderRef: string | null
  manager: string
  delivery: { incoterms: string | null; place: string | null; address: string | null;
              carrier: string | null; vehicle: string | null; trailerWeightsKg: string[] }
  lineStyle: 'as_sold' | 'per_kg'
  lines: DocumentLine[]
  blocks: Array<{ title: DocumentText; lineIdx: number[] }>   // Д14
  totals: { net: string; vat: string; gross: string; prepaid: string; toPay: string;
            rounding: string | null; weightKg: string | null; lengthM: string | null; pieces: string | null }
  vat: { mode: VatMode; percent: string; basisText: DocumentText | null }   // Д7
  /** Д17: date = date этого документа, у credit_note тоже; base — код базовой валюты;
   *  vatInBase — посчитан один раз при выписке. Читают только печать и i.SAF (П152). */
  rate: { value: string; date: string; source: string; base: string; vatInBase: string } | null
  footerText: DocumentText | null    // Д23, из documents.footerTexts[type]
  amountInWords: DocumentText        // Д8, от toPay
  paymentDueDate: string | null      // receivableDueDate (З14)
  paid: boolean                      // invoiceBalances (З14) на момент выписки
  corrects: { number: string; date: string; reason: string } | null   // credit_note
  labelCount: number | null          // labels
  cashFrom: string | null            // cash_receipt: от кого
  warnings: string[]                 // коды предупреждений Д12 на момент выписки
}

export interface DocumentSeries {
  id: string; type: DocumentType; prefix: string; pattern: string; resetYearly: boolean
  /** Последний выданный номер текущего года — только чтение. */
  lastNumber: number; year: number
}

export interface DocumentSettings {
  enabledTypes: DocumentType[]
  /** Д16: языки выписки по типу; по умолчанию ['lt', 'en'] у каждого; пустой список — VALIDATION_ERROR */
  languages: Record<DocumentType, DocumentLang[]>
  /** Д23: текст внизу документа по типу */
  footerTexts: Partial<Record<DocumentType, DocumentText>>
  lineStyle: 'as_sold' | 'per_kg'
  groupLinesBy: 'none' | 'category'
  vatBasisTexts: Partial<Record<VatMode, DocumentText>>
  mailTemplates: Record<DocumentLang, { subject: string; body: string }>
  signatory: { name: string; title: string } | null
  legalForms: string[]
}

export interface Carrier { id: string; name: string; companyCode: string | null;
  vatCode: string | null; address: string | null; country: string | null }

export interface DocumentCheck { code: string; level: 'error' | 'warning' }

/** Вход выпуска счёта и документа, где нужен курс (Д17): дату курса ставит выписка */
export interface DocumentRateInput { value: string; source: string }

/** Д12: шестой аргумент documentChecks — что пришло в запросе выписки */
export interface DocumentCheckRequest {
  lang: DocumentLang | null           // null — язык не запрошен, проверки языка нет
  rate: DocumentRateInput | null      // null при небазовой валюте — DOCUMENT_RATE_REQUIRED
  baseCurrency: string                // код базовой валюты (З36)
}
```

```ts
// изменения существующих типов
// types/order.ts
Invoice      += documentId: string              // Д15: у каждого счёта есть документ
Shipment     += carrierId: string | null; trailerWeightsKg: number[]
Payment      += method: 'bank' | 'cash'
Order        += clientCompanyCode: string | null; clientCountry: string | null; clientLegalForm: string | null
                clientHideName: boolean | null      // снимок: все null, пока клиента нет (П135, Д9)
                incoterms: Incoterm | null; incotermsPlace: string | null
                deliveryAddress: string | null; clientOrderRef: string | null
Order.documents: OrderDocument[]                // тип из types/document.ts
// types/settings.ts — CompanyInfo
+ companyCode, phone, email, bankSwift, timezone, countryCode, confirmationCode (последние три — догнать сервер, З15)
// types/client.ts — Client
+ legalForm: string | null; hideNameOnDocuments: boolean; deliveryAddresses: string[]
// types/product.ts — Product и ProductListItem
+ cnCode: string | null; toleranceText: string | null
// types/finance.ts
ArchiveDocumentType = DocumentType | 'facture' | 'other'   // 'waybill', 'cmr', 'invoice' уже входят
```

**Провод (все новые — «Бэкенд: не реализован» до задач 9–10):**

| Метод и путь | Что |
|---|---|
| `POST /api/orders/:id/invoices` | **меняется**: `+ lang?`, `+ rate?: DocumentRateInput` (Д17, без даты); `Idempotency-Key` обязателен; номер — из серии (Д15); ответ `Invoice` с `documentId`; проверки Д12 |
| `GET /api/orders/:id/documents` | `ApiResponse<OrderDocument[]>` (те же, что `Order.documents`) |
| `GET /api/orders/:id/documents/checks?type=&basisKind=&basisId=&lang=` | `ApiResponse<DocumentCheck[]>` — ничего не пишет; `lang` необязателен; курс сюда не передаётся (`rate: null`, Д12) |
| `POST /api/orders/:id/items/:itemId/correct`, `POST /api/orders/:id/shipments/:sid/cancel`, `POST /api/orders/:id/returns` | **меняются**: `+ rate?: DocumentRateInput` — курс счетов, которые операция выпустит сама (Д15, Д17); валюта ≠ базовой, счёт будет, курса нет — `DOCUMENT_RATE_REQUIRED` до любой записи |
| `GET /api/orders/:id/documents/preview?type=&basisKind=&basisId=&lang=` | `ApiResponse<{ snapshot: DocumentSnapshot; html: string }>` — без номера, ничего не пишет |
| `POST /api/orders/:id/documents` | `{ type, basis, lang?, labelCount?, version? }` → `OrderDocument`; для типов счёта — `DOCUMENT_BASIS_MISMATCH` (их выписывает `POST /invoices`); `Idempotency-Key` |
| `POST /api/orders/:id/documents/:docId/renditions` | `{ lang }` → `DocumentRendition`; повтор языка — существующая |
| `GET /api/orders/:id/documents/:docId/file?lang=` | `ApiResponse<{ fileId, name, mime, size, contentHash, url }>`; `url` — подписанная ссылка `…/file/content?lang=&exp=&sig=` со сроком ~15 мин (П11, Д27), вычисляется на запрос, не хранится; одна форма в моке и на сервере; нет отрисовки — `DOCUMENT_LANG_UNSUPPORTED` или `DOCUMENT_NOT_FOUND` |
| `GET /api/orders/:id/documents/:docId/file/content?lang=&exp=&sig=` | тело файла (`application/pdf` на сервере, `text/html` в моке), не JSON; проверяются подпись и права по `Authorization`; истёкшая — `FILE_LINK_EXPIRED` 403, подделанная — `FILE_LINK_INVALID` 403; читается через `apiDownload` (Д27) |
| `POST /api/orders/:id/documents/:docId/send` | `{ to: string[], lang, subject?, body? }` → `OrderDocument`; `Idempotency-Key` |
| `GET/PATCH /api/settings/documents` | `DocumentSettings` |
| `GET /api/settings/document-series`, `PATCH /api/settings/document-series/:id` | серии; `lastNumber` и `year` не принимаются |
| `GET/POST /api/settings/carriers`, `PATCH/DELETE /api/settings/carriers/:id` | справочник перевозчиков; удаление занятого — `CARRIER_IN_USE` |
| `GET/PATCH /api/settings/company` | `+` поля Д9 |
| клиенты, товары | `+` поля Д9 в `GET`/`POST`/`PATCH` |
| `PATCH /api/orders/:id` | `+ incoterms, incotermsPlace, deliveryAddress, clientOrderRef` |
| `POST /api/orders/:id/shipments` | `+ carrierId, trailerWeightsKg`; `waybillNumber` при включённом `waybill` — отказ `WAYBILL_NUMBER_MANAGED` |
| `POST /api/orders/:id/payments` | `+ method` |
| `DELETE /api/orders/:id/payments/:id` | без изменения отказов (П134, Д21): KPO удалённого платежа остаётся с `voided: true` |

Коды (новые): `DOCUMENT_TYPE_DISABLED`, `DOCUMENT_BASIS_NOT_FOUND`, `DOCUMENT_BASIS_MISMATCH`,
`DOCUMENT_NOT_FOUND`, `DOCUMENT_LANG_UNSUPPORTED`, `VAT_BASIS_MISSING`, `COMPANY_DETAILS_INCOMPLETE`,
`DOCUMENT_RATE_REQUIRED`, `WAYBILL_NUMBER_ALREADY_SET`, `WAYBILL_NUMBER_MANAGED`,
`CARRIER_IN_USE`, `CARRIER_NOT_FOUND`. Переиспользуются:
`ORDER_CLIENT_REQUIRED` (П135; 409 — Р6-3 плана этапа 6), `MAIL_NOT_CONFIGURED` (422 —
`mocks/bcc.ts:446`),
`FILE_LINK_EXPIRED` и `FILE_LINK_INVALID` (403 — каталог плана uploads, З37),
`ORDER_NOT_FOUND`, `ORDER_VERSION_CONFLICT`, `VALIDATION_ERROR` (пустой `languages[type]`).
В `ORDERS_REFUSAL_STATUS` мока заказов (`orders.ts:4778`) на 2026-12-02 нет ни `MAIL_NOT_CONFIGURED`,
ни `ORDER_CLIENT_REQUIRED` (`grep -n` по `orders.ts` — пусто), ни `FILE_LINK_*`: их строки заводит
задача 8 вместе с новыми, иначе `refuse` отдаст 500 (З27).
Точные строки — по §2 `00-conventions.md` (ни один код не подстрока другого) — проверяет задача 2.

---

## 4. Задачи

Порядок объявлен в каждой задаче («Зависит от»). Независимые помечены — они не трогают одних и тех
же файлов и могут идти параллельно. После каждой фронтовой задачи — `cd frontend_vue && npm run
verify`; трогавшие мок заказов — плюс `npm run test:audit`. После каждой бэкенд-задачи — набор
`verify.md` «Бэкенд»: `cd backend && python3 -m unittest discover -s tests -t .`, импорт-проверка
слоёв слайса, `alembic upgrade head` и `python3 -m alembic check` на базе порта 5433. Линзы — номера
у задачи; полный свип — задача 15. Журнал цикла — `roo_code/roo-context/verify-runs/metal-trader-stage3.md`.

### Задача 0 — подготовка, пересверка, решения в реестр
Зависит от: этап 1 слит; слово владельца «начинаем».

1. Проверить, что рядом нет второй живой сессии — машинно, без `ps | grep` (тот всегда находит
   себя и самого исполнителя): (а) порт 5173 никто не слушает — `ss -Hltn 'sport = :5173' | wc -l`
   печатает `0`; (б) дерево чистое — `git status --porcelain --untracked-files=no | wc -l` печатает
   `0` (чужая сессия на той же ветке оставляет правки). Любое из двух не `0` — задача падает с
   выводом команды.
2. `git switch -c feat/orders-stage3-documents`.
3. **Пересверка замера:** прогнать команды §1 (греп/чтение по каждой строке З1–З37 — все строки таблицы, включая З35–З37, на которые опираются Д17, Д26, Д27 и задачи 9–10). Строка,
   переставшая быть правдой, — запись в журнал «было → стало» и правка задач, которые на неё
   опираются, **до** любой правки кода. Особо: слит ли этап 2 (С9 — `order_invoices`; А2 — спека
   кодов учит `refuse`) и есть ли `### 6.1` в `orders-backend-contract.md`.
4. Д1–Д27 → `roo_code/plans/api/audit/00-решения-владельца.md` следующими свободными номерами
   (последний на 2026-12-02 — П152; номер брать по `grep -n '<a id="p-' … | tail -1`), с якорями и
   форматом соседних (Источник — «решение без владельца по П137, план этапа 3», текст, «Затронуто»).
5. Создать журнал цикла.

Приёмка: `CONTRACT_REFS=roo_code/plans/api/audit/00-решения-владельца.md npx vitest run
src/services/contractRefs.spec.ts` (из `frontend_vue`) — битых ссылок не больше, чем до правки.

### Задача 1 — внешние источники
Зависит от: 0. Файлов с задачами 2–14 не делит (пишет только журнал и один JSON) и может идти
параллельно с 2–3; от неё зависят 4 (грамматика LT), 6 и 9 (тексты оснований НДС).

Сверить с официальными источниками и записать в журнал ссылку, редакцию, дату:
- закон ЛР о НДС — основание для `export_zero`, `reverse_charge`, `exempt` на LT и EN; результат —
  `frontend_vue/src/documents/vatBasisDefaults.json` (`{ export_zero: { lt, en }, … }`);
- Комбинированная номенклатура (официальный текст ЕС) — по одному реальному коду КН на вид металла
  мок-товаров (сталь, нержавейка, алюминий, медь, латунь — по тем товарам, что есть в
  `mocks/products.ts`); список кодов — в журнал, в сид их ставит задача 6;
- Incoterms 2020 — список правил (Д9);
- литовская грамматика числительных и форм `euras / eurai / eurų` — набор правил для Д8.

Приёмка: файл JSON валиден (`node -e "JSON.parse(require('fs').readFileSync(…))"`), в журнале у
каждого пункта источник и дата. Нет источника — пункт не ставится, задача падает с перечнем.

### Задача 2 — контракт (contract-first)
Зависит от: 0. Скил `api-contract.md` целиком, линзы К1–К7.

По §3 этого плана и Д25:
- `roo-context/api/orders.md` — новый раздел «Документы»: `### GET /api/orders/:id/documents`,
  `…/documents/checks`, `…/documents/preview`, `### POST /api/orders/:id/documents`, `…/renditions`,
  `### GET …/file` (подписанный `url` ~15 мин, П11 — Д27), `### GET …/file/content` (тело файла, не
  JSON; подпись + права; `FILE_LINK_EXPIRED`/`FILE_LINK_INVALID` — Д27), `### POST …/send`; правка `### POST /api/orders/:id/invoices` (Д15, Д17,
  `Idempotency-Key`), абзац «Идемпотентность» (`:75-79`) — **семь** POST вместо четырёх (к
  отгрузке, платежу, возврату и отмене отгрузки добавляются `POST /invoices`, `POST /documents`,
  `POST …/send`; число `grep -c "Idempotency" services/ordersService.ts` в абзаце — пересчитать
  после задачи 8); `+ rate?` в телах `POST …/items/:itemId/correct`, `POST …/shipments/:sid/cancel`,
  `POST …/returns` и `DOCUMENT_RATE_REQUIRED` у каждого (Д17); `PATCH /orders/:id`, `POST shipments`, `POST payments`, `DELETE payments/:id`
  (KPO удалённого платежа — `voided`, Д21); формы `Invoice`,
  `Shipment`, `Payment`, `Order`;
- `plans/orders/orders-backend-contract.md` — §6 каталог кодов (его читает спека — переносить нельзя)
  и `### 6.1` статусы, если этап 2 его завёл (иначе — статус в таблице §6);
- `roo-context/api/settings.md` — `documents`, `document-series`, `carriers`, поля компании;
- `roo-context/api/clients.md`, `api/products.md` — поля Д9; `api/finance.md` — типы архива и форма
  `url` записей документов заказа: постоянный путь к метаданным `…/file?lang=` (Д26).

Ссылки `файл:строка` на ненаписанный код не ставить — только имена функций; строки дописывают
write-back'ом задачи 8 и 10. Каждый новый эндпоинт — `Бэкенд: не реализован`.

Приёмка: `npm run test:unit` — строка `[контракт]` не краснеет (новый эндпоинт без раздела её
краснит, З29); резолвер ссылок по каждому тронутому файлу — без роста битых; коды — проверка «не
подстрока» по всему §6 (скрипт в scratchpad, вывод — в журнал). Линзы К1–К7, Л3.

### Задача 3 — типы
Зависит от: 2.

§3: новый `src/types/document.ts`; дописать `types/order.ts`, `types/settings.ts`, `types/client.ts`,
`types/product.ts`, `types/finance.ts`. `OrderDocument` в `types/order.ts:485-491` **заменить**
реэкспортом из `types/document.ts` (имя сохраняется — у поля `documents` один тип). Без `any`,
`T | null` вместо `undefined`, строки-объединения вместо `enum`. Читатели изменённых форм
(`grep -rn "CompanyInfo\|: Client\b\|: Payment\b\|: Shipment\b" src`) — поправить в этой же задаче
так, чтобы typecheck был зелёным: сиды получают значения по умолчанию (`null`, `[]`, `'bank'`,
`false`), содержательные значения — задача 6.

Приёмка: `npm run verify`. Линзы Л5 (тип не дублирует существующий), Л10.

### Задача 4 — домен: сумма прописью и номер серии
Зависит от: 3 (типы), 1 (грамматика LT). Файлы — только новые, **независима от задачи 6**; задача 5
ждёт её (фикстуры снимка несут настоящую сумму прописью). Падежные случаи спеки — сразу в
`src/domain/amountInWords.fixtures.json` (вход → `{ lt, en }`), спека читает их оттуда: это вход
спеки-близнеца задачи 10.

> **Сделано заранее (2026-12-03).** Код, спеки и фикстуры этой задачи уже в main: задача L1
> локальной модели, слита коммитом `fd880efc` после приёмки. Временный тип `DocumentLang` и
> счётчик `DocumentSeriesCounter` объявлены с пометкой `ВРЕМЕННО (local-llm)`.
> Принято за план:
> - сумма передаётся строкой;
> - у валюты не EUR центы пишутся `NN/100`;
> - год раньше года серии — отказ `SERIES_YEAR_IN_PAST`.
>
> При старте задача сводится к трём шагам: сверить код с текстом ниже, заменить временные типы
> импортом из `types/document.ts` (задача 3), поправить фикстуры LT по итогу сверки грамматики
> (задача 1).

- `src/domain/amountInWords.ts` (Д8) + `amountInWords.spec.ts`: 0; 0,01; 1; 2; 10; 11; 19; 20; 21;
  100; 101; 111; 1 000; 1 001; 21 000; 1 000 000; 1 234 567,89; отрицательная сумма — отказ
  (`RangeError`); EN и LT на каждом; LT — форма существительного по последним цифрам (1 → euras,
  2–9 → eurai, 0/10–20 → eurų). Инверсия (Л9): сломать правило формы для 11 — краснеет.
- `src/domain/documentNumber.ts`: `formatDocumentNumber(pattern, { prefix, year, n })` — токены
  `{prefix}`, `{yyyy}`, `{yy}`, `{n}`, `{n:0K}`; неизвестный токен — отказ; `nextSeriesNumber(series,
  year)` — сброс по году при `resetYearly`. Спека: формат, нули слева, смена года с и без сброса.

Приёмка: `npm run verify`. Линзы Л5, Л9.

### Задача 5 — домен: сборщик снимка и проверки
Зависит от: 3, 4 (`amountInWords` — настоящая, не заглушка: её результат лежит в ожидаемых снимках
фикстур, которые задача 10 сравнивает побайтно), этап 1 (`domain/measure.ts`). **Независима от
задачи 6** (свои новые файлы).

`src/domain/documentSnapshot.ts`:
- `buildSnapshot(input): DocumentSnapshot` — вход: тип, основание, заказ, настройки документов,
  компания, товары строк (для `cnCode`, `toleranceText`, категории), партии отгрузки (для
  `certificate`) — результат `shipmentBatches(movements)` (Д20; файл есть — взять, нет — завести
  с этим же именем и спекой), а не своя группировка движений в сборщике, `amountInWords`, номер, дата, курс (`DocumentRateInput | null`; у корректировки — тоже ввод
  операции-причины, не `rate` оригинала, Д17), снимок счёта-источника для внутреннего выпуска (стороны,
  основание НДС, язык — Д15), код базовой валюты, имя менеджера;
- курс (Д17): `rate.date = date` для нового документа, `rate.base` — код базовой валюты,
  `vatInBase = round2(vat × value)` — единственное место этой формулы; у **любого** документа, и у
  `credit_note` тоже, `rate.date = date` его самого (Д17) — `rate` оригинала не копируется; валюта
  документа = базовой — `rate: null`; `footerText` — из
  `settings.footerTexts[type]` (Д23);
- правила: суммы строк и итоги — **из записей** (`Invoice.amountNet/Vat/Gross`, сумма строки), не
  пересчётом; строки `invoice`/`waybill`/`cmr`/`labels` — количества **отгрузки** (`ShipmentLine`),
  `proforma` — строки заказа, `credit_note` — сумма корректировки и ссылка `corrects`; `per_kg` по
  Д6; блоки по Д14; `prepaid` — сумма платежей `purpose: 'advance'` по заказу, `toPay = gross −
  prepaid` не ниже нуля; `paid` и `paymentDueDate` — `invoiceBalances`/`receivableDueDate` (З14);
  `buyer.hideName` — из снимка клиента заказа; итоговая строка «округление» — разница округления
  итога, `null` если ноль; `vat.basisText` — из настроек по `order.vatMode` (Д7);
- форматирование чисел — одна функция модуля (Д2), `lt`-разделитель запятая;
- `documentChecks(type, basis, order, settings, company, request: DocumentCheckRequest)` — Д12 (та
  же сигнатура, шесть аргументов), возвращает `DocumentCheck[]`; `request.lang` (не `null`) проверяет
  против `settings.languages[type]` (Д16), `request.rate` и `request.baseCurrency` решают
  `DOCUMENT_RATE_REQUIRED` (Д17); та же функция зовётся из мока (задача 8) и портируется на сервер
  (задача 10).

Спека `documentSnapshot.spec.ts` — по случаю на каждый из восьми типов, на каждый `VatMode`, на
`per_kg` и `as_sold`, на строку без меры при `per_kg` (печать `as_sold` + предупреждение), на
предоплату больше итога, на `hideName`, на документ не в базовой валюте (`rate.date` равна `date`,
`vatInBase` посчитан, `base` — код базы), на корректировку такого счёта (`rate.date` равна дате
корректировки, а не оригинала; стороны и основание НДС — из снимка оригинала), на `documentChecks` с
`request.lang` вне `languages[type]` (`DOCUMENT_LANG_UNSUPPORTED`) и с `request.rate: null` при
небазовой валюте (`DOCUMENT_RATE_REQUIRED`), при `lang: null` — без кода языка, на `COMPANY_DETAILS_INCOMPLETE` (компания без кода). **Эталон эха цены (П138):** строка с единицей цены кг,
цена 3,456 €/кг, 1 405,2 кг — `per_kg` печатает ровно `3,456` и сумму, равную сумме строки.
Инверсия (Л9): подменить сумму строки пересчётом `qty × round2(price)` — эталон краснеет;
переставить `prepaid` на все платежи, а не авансовые, — краснеет случай с остатком.

Фикстуры для сервера: `src/domain/documentSnapshot.fixtures.json` — вход и ожидаемый снимок
каждого случая, собранный с настоящей `amountInWords` задачи 4; спека читает их же (один набор на
два языка, задача 10). Любая поздняя правка `buildSnapshot` или `amountInWords` пересобирает
фикстуры той же задачей: спека `documentSnapshot.spec.ts` сравнивает `buildSnapshot(вход)` с
ожидаемым снимком из файла, поэтому устаревшие фикстуры краснеют во фронте раньше, чем на сервере.

Приёмка: `npm run verify`; `npm run test:unit:coverage` — `documentSnapshot.ts` в отчёте. Линзы
Л4, Л5, Л9.

### Задача 6 — мок-данные (правда)
Зависит от: 3, 1. **Независима от задач 4, 5.** Файлы: `mocks/settings.ts`, `mocks/clients.ts`,
`mocks/products.ts`, `mocks/finance.ts`; в `mocks/orders.ts` — только сиды (поля заказа, отгрузки,
платежа), операции — задача 8.

- Компания: `companyCode` (выдуманный, формат 9 цифр), `phone`, `email`, `bankSwift`, `countryCode`
  `'LT'`, `timezone` — как в контракте.
- Настройки документов: все восемь типов включены; `lineStyle: 'as_sold'`; `groupLinesBy:
  'category'`; `vatBasisTexts` — из `vatBasisDefaults.json` (задача 1); шаблоны писем LT/EN; формы
  юрлица (Д9); `languages` — `['lt', 'en']` у каждого типа; `footerTexts` — у `invoice` (выдуманный
  текст, не из книг заказчиков); серии на семь нумеруемых типов, `lastNumber: 0`.
- Перевозчики: 3 выдуманных.
- Клиенты: `legalForm` у юрлиц, у одного `hideNameOnDocuments: true`, у части — адреса доставки.
- Товары: `cnCode` — коды из журнала задачи 1 по виду металла; неметалл — `null`; `toleranceText`
  у части.
- Заказы: `incoterms` у экспортных (`documentType: 'export'`) — `'FCA'`/`'DAP'` с местом, у части
  местных — `null`; `clientOrderRef` у части; один засеянный платёж `method: 'cash'`.
- Архив: удалить статические записи с `relatedEntityType: 'order'` (З23) — их заменит вывод из
  документов заказов (задача 8).
- **Ни одного значения из книг заказчиков** (раздел «Замена таблицы»).

Приёмка: `npm run verify`, `npm run test:audit`. Линзы Л4, Л5.

### Задача 7 — шаблоны и отрисовка во фронте
Зависит от: 5. Новые файлы и `package.json`.

- `npm i nunjucks@3.2.4` (точная версия, без `^`) и `@types/nunjucks`; `npm run audit` — без новых
  high.
- `src/documents/templates/<type>.njk` — восемь файлов; общий каркас — `_layout.njk` через
  `{% extends %}` (поддерживают оба движка); граф и заголовки — из `i18n/lt.json`, `i18n/en.json`.
  Содержимое по [client-spreadsheets-analysis.md §3.2](client-spreadsheets-analysis.md): `invoice` —
  + Incoterms, «товар получил, претензий нет», подпись получателя; `cmr` — отправитель, получатель,
  перевозчик, место разгрузки, груз, вес по полуприцепам; `cash_receipt` — от кого, основание,
  сумма прописью; `labels` — получатель, страна, N наклеек на странице.
- `src/services/documentRender.ts` — `renderDocument(snapshot, lang): string`: окружение Nunjucks
  с `autoescape: true`, `throwOnUndefined: true`, фильтры белого списка (Д2), загрузчик из
  `import.meta.glob`.
- Спеки: `documentTemplates.spec.ts` — (а) каждый шаблон отрисовывает каждую фикстуру задачи 5 без
  исключения; (б) **белый список**: разбор шаблонов не находит фильтров вне `money|qty|date|text` и
  арифметики внутри `{{ }}`; инверсия — временно добавить `| round` в один шаблон, спека краснеет;
  (в) в HTML `invoice` есть номер, итог и сумма прописью из снимка — строками.

Приёмка: `npm run verify`. Линзы Л5, Л9, Л10.

### Задача 8 — мок и сервисный слой: выписка, отрисовка, отправка, архив
Зависит от: 4, 5, 6, 7. Самая рискованная фронтовая задача; файлы `mocks/orders.ts`,
`mocks/index.ts`, `mocks/finance.ts`, `mocks/settings.ts`, `services/api.ts` (`apiDownload`, Д27),
`services/ordersService.ts`,
`services/settingsService.ts`, `composables/useOrderCard.ts` (только проброс `lang`/`rate` в
`createOrderInvoice`, `correctOrderLine`, `cancelOrderShipment`, `createOrderReturn` — места
`useOrderCard.ts:1071`, `:1121`, `:1142` (счёт), `:1656` (правка цены), `:760` (функция
`cancelShipment`), `:815` (возврат); сервисы — `ordersService.ts:280`, `:325`, `:358`, `:427`).
Идёт одна.

- **Серии:** `mockIssueNumber(type, date)` в `mocks/settings.ts` — единственный выдающий номер;
  через `nextSeriesNumber`/`formatDocumentNumber` (задача 4). Маршруты `GET/PATCH
  /api/settings/documents`, `/document-series`, `/carriers` — по образцу соседних настроек.
- **Счёт (Д15):** `mockCreateInvoice` берёт номер из серии вида, собирает снимок (`buildSnapshot`),
  кладёт `OrderDocument` в `order.documents`, ставит `invoice.documentId`; отрисовку **не** делает
  (её делает `renditions`). **Внутренний выпуск — все четыре места З3** (`:2738`, `:3428`, `:3822` и
  рекурсивный `:4439`) идёт по Д15: стороны, основание НДС и язык — из снимка счёта-источника
  (исправляемого; для `:4439` — отозванного оригинала), проверки Д12 не зовутся; курс — из `rate`
  тела операции-причины (Д17). `mockCorrectOrderLine`, `mockCancelShipment`, `mockCreateReturn`
  принимают `rate?: DocumentRateInput` и проверяют `DOCUMENT_RATE_REQUIRED` **до** своей границы
  «дальше только запись» (`:2704`, `:3421`, `:3751`): к этому месту уже известно, будет ли счёт
  (`corrections` у `:2704` и `:3751`, `live` у `:3421`). `mockCreateInvoice` с отзывом передаёт тот же
  `rate` в рекурсивный вызов `:4439`. Новый `mockIssueInvoice` = `documentChecks` + `mockCreateInvoice`;
  роут `POST /invoices` (`mocks/index.ts:1208`, сейчас голый вызов) оборачивается в
  `withIdempotency` (`mocks/index.ts:322`) по образцу отгрузки. Сиды
  (`:762`, `:786`, `:1220`, `:1250`, `issueSeedInvoices` `:4643`) получают номера серии и снимки тем
  же путём, только в базовой валюте; пересобрать `useClientCard.spec.ts:137`
  только если он читает сид (он — литерал, З34, вероятно не трогается).
- **Документы:** `mockGetDocuments`, `mockDocumentChecks`, `mockPreviewDocument`,
  `mockIssueDocument` (Д5, Д12, Д19, Д20, Д21; `labels` — без номера), `mockAddRendition`
  (`renderDocument` → строка HTML, `contentHash` — FNV-1a 64 от строки, `fileId` в общем
  `uploadedFiles`), `mockGetDocumentFile` (метаданные + `url` — подписанная ссылка `…/file/content?lang=&exp=&sig=`,
  срок ~15 мин, Д27; `blob:` в ответах мока нет), `downloadMock(path)` в `mocks/index.ts` — тело
  отрисовки как `Blob` (`text/html`), тот же HTML на повторе; `exp` в прошлом — `FILE_LINK_EXPIRED`,
  неверный `sig` — `FILE_LINK_INVALID`; `mockSendDocument`
  (`mockIsMailConfigured`, иначе `MAIL_NOT_CONFIGURED`; запись `sentTo` и журнал заказа).
  `voided` — вычисляется в `publicOrder`, не хранится.
- **Платёж:** `method`; `mockDeleteOrderPayment` — без нового отказа (П134); KPO удалённого платежа
  остаётся в `order.documents`, `voided` для него выводится из отсутствия платежа (Д21).
- **`apiDownload`** (Д27) в `services/api.ts` по образцу `apiGet` (`:202-211`): под моками —
  `downloadMock`, иначе `fetch` с `authHeaders()`, ответ `blob()`; не-2xx — та же ошибка, что у
  JSON-хелперов.
- **Снимок клиента (Д9):** `grep -n "function clientSnapshot" src/services/mocks/orders.ts` —
  нашлась (этап 4 или 6 слит раньше) — дописать в неё четыре поля Д9, второй функции не заводить;
  не нашлась — завести `clientSnapshot(client)` с полями снимка и четырьмя полями Д9 и заменить ею
  обе копии (`mocks/orders.ts:672-675`, `:1750-1754`); этапы 4 и 6 потом дописывают её же. Без
  клиента (П135) — все поля снимка `null`.
- **Отгрузка:** `carrierId` → снимок имени в `carrier`; `trailerWeightsKg`; `WAYBILL_NUMBER_MANAGED`.
- В `ORDERS_REFUSAL_STATUS` (`orders.ts:4778`) — все новые коды §3 **и** переиспользуемые, которых
  там нет: `MAIL_NOT_CONFIGURED` 422, `ORDER_CLIENT_REQUIRED` 409 (если этап 6 уже завёл строку —
  не дублировать), `FILE_LINK_EXPIRED` 403, `FILE_LINK_INVALID` 403. Иначе отдаст 500 (З27):
  `ORDERS_REFUSAL_STATUS[code] ?? 500` — `orders.ts:4858`.
  Проверка: каждый код, который мок заказов бросает через `refuse(`, есть в таблице — спека ниже.
- **Архив (Д26):** `mockGetArchive` собирает записи заказов из `order.documents[].renditions` плюс
  статические не-заказные; `url` записи — постоянный путь к метаданным `…/file?lang=` (Д26),
  подписи в нём нет. Без цикла импорта — тем же приёмом, что `registerProductSalesLookup`
  (объявлен `mocks/products.ts:13897`, регистрируется из `mocks/orders.ts:1430`): `mocks/finance.ts`
  экспортирует `registerOrderArchiveSource(fn)`, `mocks/orders.ts` его вызывает.
- **Сервисы:** `ordersService.ts` — `getOrderDocuments`, `getDocumentChecks`, `previewDocument`,
  `issueOrderDocument`, `addDocumentRendition`, `getDocumentFile`, `sendOrderDocument`;
  `createOrderInvoice` шлёт `Idempotency-Key` (`newIdempotencyKey`, `api.ts:321`) и `lang`/`rate`;
  `settingsService.ts` — документы, серии, перевозчики.

Спеки (новые, `mocks/order-documents.spec.ts`):
- два счёта подряд в двух разных заказах — номера серии подряд, без пропуска; корректировка — своя
  серия `credit_note`; выключенный тип — отказ; номер не выдаётся при отказе проверок (счётчик не
  сдвинулся);
- корректировка из каждого внутреннего выпуска — правка цены, отмена отгрузки, возврат — копирует
  стороны оригинала, даже если клиенту после выпуска сменили адрес; обычный счёт `:4439` после
  отзыва — стороны отозванного оригинала;
- заказ в небазовой валюте: правка цены по выставленной строке, отмена выставленной отгрузки и
  возврат с компенсацией без `rate` — `DOCUMENT_RATE_REQUIRED`, заказ не изменился (версия, строки,
  отгрузка, счётчик серии те же); с `rate` — у каждого выпущенного счёта `rate.date` равна его `date`;
- каждый сидовый счёт: `documentChecks` по его основанию без отказов, `rate: null` (база);
- каждый код, переданный в `refuse(` в `mocks/orders.ts`, есть в `ORDERS_REFUSAL_STATUS` (греп
  исходника из спеки, как `order-audit-contract-conformance.spec.ts`); `mockSendDocument` при
  ненастроенной почте — статус 422, не 500;
- отрисовка дважды на одном языке — один `fileId` и один `contentHash`; второй язык — тот же номер;
- повтор `POST /invoices` с тем же ключом — тот же счёт, номер серии не сдвинулся;
- KPO на банковский платёж — `DOCUMENT_BASIS_MISMATCH`; удаление платежа с KPO проходит, KPO остаётся
  в списке с `voided: true` и тем же номером, следующий KPO получает следующий номер серии;
- язык вне `languages[type]` — `DOCUMENT_LANG_UNSUPPORTED`; счёт в небазовой валюте без курса —
  `DOCUMENT_RATE_REQUIRED`, с курсом — `rate.date` снимка равна его `date`, дату из тела запроса
  мок не принимает;
- `GET …/file` отдаёт подписанный `url`, по которому `apiDownload` возвращает тот же HTML, что
  `renderDocument`; тот же `url` с `exp` в прошлом — `FILE_LINK_EXPIRED`, с изменённым `sig` —
  `FILE_LINK_INVALID`; запись архива этого документа несёт путь `…/file?lang=` без подписи, и
  `apiGet` по нему отдаёт свежий подписанный `url`;
- `waybill` пишет номер в отгрузку; повтор — `WAYBILL_NUMBER_ALREADY_SET`;
- отменённая отгрузка — её документы `voided: true` и остаются в списке и архиве.
Инверсия (Л9): убрать `withIdempotency` с роута счёта — краснеет спека повтора; выдать номер до
проверок — краснеет спека «счётчик не сдвинулся»; принять `rate.date` из тела запроса — краснеет
спека курса; перенести проверку курса в `mockCancelShipment` за `:3421` — краснеет «заказ не
изменился»; убрать `MAIL_NOT_CONFIGURED` из таблицы статусов — краснеет спека 422; вернуть запрет удаления платежа с KPO — краснеет спека `voided`.

Приёмка: `npm run verify`, `npm run test:audit` (фаззеры заказа обязаны остаться зелёными);
write-back `файл:строка` в разделы контракта задачи 2. Линзы Л3, Л4, Л5, Л8, Л9.

### Задача 9 — бэкенд: настройки и межмодульные функции
Зависит от: 1 (сиды текстов оснований НДС — `vatBasisDefaults.json` задачи 1), 2; этап 2 слит
(для поля `method` платежа и снимка клиента заказа — С3, С9). **Независима от задач 3–8** (только
`backend/`). Скил `create-api-feature.md`.

- `settings/shared/models.py`: `company_info` + `company_code`, `phone`, `email`, `bank_swift`;
  новые `document_settings` (одна строка на арендатора, JSONB для текстов, языков по типу,
  `footer_texts` и шаблонов писем),
  `document_series`, `document_series_counters (series_id, year, last_number)`, `carriers`,
  `legal_forms` — в JSONB `document_settings`; миграция; регистрация в `alembic/_alembic_imports.py`.
- Слайсы `settings/features/documents` (`GET/PATCH /api/settings/documents`, серии), `carriers`
  (CRUD, `CARRIER_IN_USE` — через `orders/internal_api`, если этап 2 его завёл, иначе проверка
  откладывается до задачи 10 и это пишется в журнал); поля компании в `crud`.
- `settings/internal_api`: `get_company_details(db, tenant_id)`, `get_document_settings`,
  `issue_document_number(db, tenant_id, type, date)` (`SELECT … FOR UPDATE` по счётчику, создаёт
  строку счётчика года при первом номере), `get_default_currency_code(db, tenant_id)` — код по той же
  выборке, что `get_default_currency` (`interface.py:49-61`, З36), для `rate.base` (Д17),
  `get_mail_server_config` (обёртка над
  `build_server_config`, З24).
- Сиды: значения по умолчанию из задачи 1, `FeatureDefinition` `documents` (Д13).
- Клиенты (`clients`): колонки Д9 + миграция + схемы; товары (`products`): `cn_code`, `tolerance_text`.

Тесты: `issue_document_number` — два параллельных вызова в двух сессиях дают `n` и `n+1`, откат
одной — следующий вызов получает тот же `n` (без пропуска); смена года при `resetYearly`. Чужой
арендатор — серий не видит (`test_tenant_scope.py` зелёный).

Приёмка: набор «Бэкенд» `verify.md`; `alembic check` молчит. Линзы Б1–Б5.

### Задача 10 — бэкенд: документы заказа
Зависит от: 9, 4 (`amountInWords` и `amountInWords.fixtures.json` — источник порта), 5 (фикстуры
снимка, собранные с настоящей суммой прописью), 7 (шаблоны), этап 2 (С7 отгрузки, С9 счета и
платежи).

- `requirements.txt`: `jinja2`, `weasyprint` — точные версии; системные зависимости WeasyPrint
  (pango, harfbuzz) — в `backend/README` или его аналоге (найти `ls backend`), проверка —
  `python3 -c "import weasyprint; weasyprint.HTML(string='<p>x</p>').write_pdf()"`.
- `orders/shared/models.py`: `order_documents` (тип, основание — `basis_kind` + `basis_id`, номер,
  снимок JSONB, автор и снимок имени, `sent_to` JSONB), `order_document_renditions` (`document_id`,
  `lang`, `file_id` → `uploaded_files` RESTRICT, `content_hash`, уникальность `(document_id, lang)`);
  `order_invoices.document_id`; `order_shipments.carrier_id`, `trailer_weights_kg`;
  `order_payments.method`; поля заказа Д9 (снимок клиента — nullable, как у прочих колонок снимка
  после задачи 4 этапа 2); миграция. Четыре поля снимка Д9 — дописать в `ClientSnapshot`
  `clients/internal_api` (задача 6 этапа 2) и в то же место слайса С3, где этап 2 снимает снимок при
  назначении клиента, — второго чтения клиента нет.
- `orders/features/documents/`: `domain.py` — порт `buildSnapshot` и `documentChecks` (§7 контракта
  заказов: портировать эталон, а не переписывать); `amount_in_words.py` — порт задачи 4;
  `render.py` — Jinja2 (`autoescape=True`, `StrictUndefined`, те же четыре фильтра) + WeasyPrint;
  `templates/` — копия Д22; слайсы `list`, `checks`, `preview`, `issue`, `renditions`, `file`
  (метаданные + подписанный `url` ~15 мин, Д27) и `file/content` (стрим файла: подпись + права по
  токену, Д11, Д27), `send` (через `bcc/internal_api.send_smtp_message`).
- Подпись: сначала `grep -n "def sign_file_link\|def verify_file_link" backend/app/core/uploads/service.py`.
  Есть (С6 uploads слит) — взять; нет — завести там обе функции (HMAC от `file_id|company_id|exp`
  на секрете приложения), второй реализации не появляется (Д27).
- Выпуск счёта (слайс С9 этапа 2): номер — `issue_document_number`, снимок и строка
  `order_documents` — в той же транзакции; проверки Д12 — в роуте; внутренний выпуск (корректировки
  правки цены, отмены отгрузки, возврата и обычный счёт после отзыва — все места З3) — без них, со
  сторонами из снимка источника и курсом из тела операции-причины (Д15, Д17); `Idempotency-Key` — через модуль `idempotency`.
- Архив: `finance/internal_api.add_archive_item(…)` — новая функция; зовётся при каждой отрисовке;
  `url` — постоянный путь `/api/orders/{orderId}/documents/{docId}/file?lang={lang}` (Д26), без
  подписи и не `/static/uploads`. Тест: запись архива после отрисовки несёт этот путь; `GET` по нему
  с токеном отдаёт подписанный `url`, по нему с токеном — тот же `content_hash`; без токена — 401;
  с `exp` в прошлом — 403 `FILE_LINK_EXPIRED`; с изменённым `sig` — 403 `FILE_LINK_INVALID`.
- Тесты: спека-близнец — `tests/modules/orders/test_document_snapshot.py` читает
  `frontend_vue/src/domain/documentSnapshot.fixtures.json` и сравнивает снимок **побайтно** по
  JSON; то же для суммы прописью — `tests/modules/orders/test_amount_in_words.py` читает
  `frontend_vue/src/domain/amountInWords.fixtures.json` задачи 4;
  выдача номера под нагрузкой — 20 параллельных выписок, номера 1…20 без дыр; повтор `POST
  /invoices` с ключом — один счёт; `rate.date` из тела запроса не принимается (схема без поля),
  `rate.base` = код базовой валюты; удаление платежа с KPO проходит, KPO остаётся `voided`; PDF двух скачиваний — один `content_hash`; файл не доступен по
  `/static/uploads/…` (404).
- Фронт: `documentTemplates.sync.spec.ts` (Д22) — побайтное равенство каталогов.

Приёмка: набор «Бэкенд»; `npm run verify` (спека синхронизации); `alembic check`; ручной
`curl`-проход выписки → файла → повторного файла, вывод в журнал. Write-back строк `Бэкенд:` в
разделах контракта. Линзы Б1–Б5, Л3, Л5.

### Задача 11 — карточка заказа: панель «Документы»
Зависит от: 8. Файлы: `OrderCardPage.vue`, новые `views/admin/orders/OrderDocumentsPanel.vue`,
`IssueDocumentModal.vue`, `SendDocumentModal.vue`; `composables/useOrderDocuments.ts`;
`i18n/admin/orders.ts`; `views/admin/finance/DocumentArchivePage.vue` (только скачивание, Д26). **Независима от задач 12, 13** (другие файлы, кроме i18n — ключи в разных
секциях; при параллели — правка i18n последним шагом).

- Панель `data-test="order-documents"` под `v-if="isDocumentsOn"` (`useFeatureFlag('orderDocumentGen')`,
  З7), рядом с `order-invoices`. Список `order.documents`: тип, номер, дата, автор, языки,
  пилюля `voided`, кнопки «скачать» по языкам из `settings.languages[type]` (`getDocumentFile` →
  `apiDownload(url)` → `URL.createObjectURL` → открыть, URL освободить; языка нет —
  `addDocumentRendition`, потом скачать; `window.open` на путь API не годится — Д27), «отправить».
- Архив: у записи с `url`, начинающимся с `/api/`, кнопка скачивания зовёт `apiGet(url)` (свежая
  подписанная ссылка) → `apiDownload` вместо голой ссылки
  `:href="doc.url"` (`DocumentArchivePage.vue:203-207`);
  истёкшая ссылка — один перезапрос метаданных и повтор (Д27); прочие записи — как сейчас.
- Курс во внутреннем выпуске (Д17): диалоги правки цены, отмены отгрузки и возврата в
  `OrderCardPage.vue` при валюте заказа ≠ базовой и уже выпущенном счёте по затронутому — те же поля
  «значение» и «источник», что в выпуске счёта; без них кнопка подтверждения заблокирована.
- Кнопки выписки у основания: у отгрузки — `waybill`, `cmr`, `labels`; у счёта `regular` —
  `certificate`; у наличного платежа — `cash_receipt`; только включённые типы.
- `IssueDocumentModal` (на `AppModal`): тип, язык (только из `languages[type]`, по умолчанию Д16), число наклеек для `labels`,
  список проверок (`getDocumentChecks`: ошибки блокируют кнопку, предупреждения — видны),
  предпросмотр — `previewDocument().html` в `iframe` `srcdoc` (без исполнения скриптов: `sandbox`).
- Выпуск счёта (З9): в трёх существующих quick-action — проверки показываются **до** вызова
  (тот же `getDocumentChecks`), курс — поля «значение» и «источник» в диалоге, только если валюта
  заказа ≠ базовой (Д17); поля даты курса нет — дату ставит выписка. Код `DOCUMENT_RATE_REQUIRED` из
  `getDocumentChecks` диалог показывает как поле курса, а не как блокирующую ошибку: заполненное
  поле снимает блокировку (Д12).
- `SendDocumentModal`: адреса — e-mail клиента по умолчанию (`TagInput`), язык, тема и текст из
  шаблона (правятся). Quick-action, `Idempotency-Key` уже в сервисе.
- Quick-action везде (выписка необратима — vue-rules «Save UX»); после успеха — перечитать заказ.
- `FileItem` `download-url="#"` файлов заказа (`:2171`) — **не трогать**: это uploads, не документы.

i18n — ключи сразу в трёх языках; типы документов — словарём, не строками в шаблоне.

Приёмка: `npm run verify`. Линзы Л1, Л2, Л6, Л7, Л8.

### Задача 12 — настройки: вкладка «Документы» и поля компании
Зависит от: 8. Файлы: новый `views/admin/settings/DocumentSettings.vue`, `SettingsLayout.vue`
(`SETTINGS_TABS` + `provide`), `router/index.ts` (дочерний `admin-settings-documents` по образцу
`admin-settings-mail`, `:408-412`, `meta.featureFlag: 'orderDocumentGen'`), `composables/useSettings.ts`
(`fetchAllSections` — десятый и одиннадцатый запросы: документы, перевозчики; серии — внутри
документов), `CompanySettings.vue`, `i18n/admin/settings.ts`.

- Вкладка — **не** пункт сайдбара (питфолл #21): иконка — сверить имя `SvgIcon` (питфолл #17).
- Секции: включённые типы (чекбоксы), языки по типу (чекбоксы LT/EN, хотя бы один), текст внизу
  документа по типу LT/EN (`AutoResizeTextarea`), серии (префикс, шаблон, сброс по году, «последний номер» —
  только чтение, пример следующего номера — `formatDocumentNumber`), печать строки (`_radio.css`),
  группировка, тексты оснований НДС LT/EN по режиму (`AutoResizeTextarea`), шаблоны писем,
  подписант, формы юрлица (`TagInput`), перевозчики (таблица + добавить/удалить).
- Компания: `companyCode`, `phone`, `email`, `bankSwift`, страна и пояс — если ещё не выведены
  (сверить с контрактом `settings.md` «тип фронта отстаёт»).
- Clean-slate через общий Save `useSettings` (как соседние вкладки); пустые строки → `null` (#50).

Приёмка: `npm run verify`. Линзы Л1, Л2, Л6, Л7, Л8.

### Задача 13 — формы клиента, товара, заказа, отгрузки, платежа
Зависит от: 8. Файлы: `ClientCardPage.vue`, `ClientCreatePage.vue`, `ProductCardPage.vue`,
`OrderCardPage.vue` (только шапка заказа и модалки отгрузки/платежа), `OrderCreatePage.vue` и
`useOrderCreate.ts` (поля доставки), соответствующие i18n. **Независима от задачи 12**; с задачей 11
делит `OrderCardPage.vue` — идти **после** неё.

- Клиент: форма юрлица (`CustomSelect` из `legalForms`, питфолл #14), «не показывать название»,
  адреса доставки (список).
- Товар: `cnCode` (8 цифр — проверка формы и мока), `toleranceText`.
- Заказ: Incoterms (`CustomSelect`), место, адрес доставки (выбор из адресов клиента или свой),
  номер заказа клиента. Сохранение — clean-slate карточки как сейчас.
- Отгрузка: перевозчик из справочника, веса полуприцепов (список чисел, `NaN → null` #25), поле
  номера накладной скрыто при включённом `waybill` (Д19).
- Платёж: способ `bank`/`cash` (`_radio.css`).

Приёмка: `npm run verify`. Линзы Л1, Л2, Л4, Л8.

### Задача 14 — Playwright
Зависит от: 11, 12, 13.

Сначала прочитать `tests/e2e/admin/orders/orders.spec.ts` и `tests/e2e/admin/settings/settings.spec.ts`
— стиль, хелперы `tests/e2e/helpers/` (`admin.ts`, `flags.ts`, `mocks.ts`). Новый файл
`tests/e2e/admin/orders/order-documents.spec.ts`:
- выпуск счёта по отгрузке → номер формата серии; второй счёт в другом заказе → следующий номер;
- скачать счёт дважды → один `contentHash` (ответ `…/file`), второй язык → тот же номер в HTML;
- выписать накладную → номер появился в отгрузке; CMR несёт вес полуприцепов;
- нулевая ставка без текста основания (очистить в настройках) → кнопка выписки заблокирована,
  код проверки виден; вернуть текст → выписка проходит;
- выключить тип в настройках → кнопки этого типа нет в карточке;
- KPO доступен у наличного платежа и отсутствует у банковского; удалить наличный платёж с KPO →
  платёж исчез, KPO в списке с пилюлей «аннулирован»;
- снять у типа язык EN в настройках → кнопки «скачать EN» у документа этого типа нет;
- архив: скачать запись документа заказа → запрос `…/file?lang=` 200, затем `…/file/content?…&sig=`
  200, тело — HTML с номером;
- предпросмотр показывает ту же сумму к оплате, что строка счёта в карточке;
- отправка при ненастроенной почте → тост с локализованным `MAIL_NOT_CONFIGURED`;
- вкладка настроек: правка префикса → пример номера меняется; Save → перечитать → сохранено;
- снимки по секциям `order-documents` и вкладки с `SNAPSHOT_OPTIONS` (питфолл #74).
Зарегистрировать `/admin/settings/documents` в `tests/e2e/helpers/adminRoutes.ts` (`ADMIN_ROUTES` —
единый список для переписей `ready-exits.spec.ts` и `ru-hidden.spec.ts`, вкладки настроек там уже
перечислены — `:45-50`). `tests/e2e/smoke.spec.ts` держит свой список `ADMIN_ROUTES` (`:24-51`), но
вкладок настроек в нём нет — туда не добавлять. Флаг — в
`tests/e2e/feature-flags.spec.ts` и `feature-flags-matrix.spec.ts` по образцу соседних.

Данные — не по имени (#15): заказ с отгрузкой искать по признаку. Ожидания — по пришедшим данным
(#64), утверждения не устраивают бездействие (#68). **Инверсия на каждое утверждение** (Л9, #71),
список инверсий — в журнал.

Приёмка: спека зелёная; `ready-exits.spec.ts` и `ru-hidden.spec.ts` зелёные с новой вкладкой
(`grep -c "settings/documents" tests/e2e/helpers/adminRoutes.ts` печатает `1`); инверсии записаны.

### Задача 15 — финальный свип
Зависит от: всё.

Цикл `verify.md` до чистого свипа (лимит 30): Л1–Л10, Б1–Б5; `npm run test:audit`;
`npm run test:unit:coverage`; `npm run deadcode` (рост экспортов объяснён); `npm run audit` (новая
зависимость `nunjucks` — 0 high). E2E **уровня 2** (правка i18n и настроек — общий пол): полный
набор дважды подряд на одном дереве, вердикт по коду возврата и строкам `failed`/`flaky`.
Write-back контракта: ни одной ссылки на удалённое — `grep -rn "/INV-\|_nextInvoiceSeq"
roo_code/roo-context/api roo_code/plans/orders frontend_vue/src` (кроме истории). Отчёт по форме
`verify.md`. Мерж — человек.

---

## 5. Фазы `create-page.md` → задачи

| Фаза | Где | Примечание |
|---|---|---|
| 0 контекст и чекпоинт | §1, задача 0 (пересверка) | |
| 3a контракт | задача 2 | до типов — порядок `create-plan.md` |
| 1 типы | задача 3 | |
| 2 моки и регистрация | задачи 6, 8 | `uploadedFiles` мока — общий (`mocks/index.ts:346`) |
| 3b сервис | задача 8 | write-back строк — там же и в задаче 10 |
| 4 композаблы | задачи 11 (`useOrderDocuments`), 12 (`useSettings`) | выписка — quick-action; настройки — clean-slate |
| 5 i18n | в каждой UI-задаче; паритет RU = EN = LT — задача 15 (Л2) | тексты **документа** — не i18n приложения, а `templates/i18n` (Д22) |
| 6–7 разметка и привязки | задачи 11–13 | новая страница одна — вкладка настроек; скелет `GlassPanel :loading` по образцу соседних вкладок |
| 8 интеграция | задача 12 (роут вкладки, `SETTINGS_TABS`), флаг `orderDocumentGen` — уже в трёх местах (З7), начинает читаться в задачах 11–12 | сайдбар и `ScreensPage` — **не нужны**: вкладка настроек, не раздел (питфолл #21) |
| 9 проверка | задача 15 | |
| 10 Playwright | задача 14 | |

## 6. Чего этап не делает и связи с другими планами

- Перенос сумм резки и доставки в строку «X кг × Y €/кг», обратный расчёт «нужно получить EUR» —
  этап 4 (Д6).
- Марка, размеры, плавка в документе — шов готов (Д24, Д20), значения дают этапы 4 и 4а.
- Пользовательские HTML-шаблоны арендатора (Д23: нужна песочница движка), CMR на немецком, несколько банковских счетов компании
  (по валютам) — после первого набора (Д23, Д4, Д9).
- Тарифный шлюз `FEATURE_NOT_IN_PLAN` — отдельный сквозной план (Д13).
- Лимиты наличных расчётов, кассовая книга — нет (Д18).
- i.SAF — этап 4б; он читает снимки `invoice`/`credit_note`, которые с Д15 есть у **каждого** счёта.
  i.VAZ — позже. Электронная подпись, e-sąskaita, Peppol — никем не названы.
- **Связи:** слайс С6 uploads — при переводе `storage_path` в относительный учесть каталог
  `backend/storage/documents/` (Д11), а слайс С8 — не трогать `url` записей архива документов
  заказа: это постоянный путь API к метаданным, не временная ссылка (Д26); слайс С6 — функция
  подписи `sign_file_link`/`verify_file_link` в `core/uploads/service.py` одна на двоих: кто из С6 и
  задачи 10 первый, тот заводит (Д27); этап 4а — заполнить `heatNumber`/
  `certificateType` в `DocumentLine.batches` и вложения-сертификаты в отправке (Д20, Д10); марку
  партия не несёт (Р4а-9) — её даёт этап 4 через `documentLineAttributes` (Д24); этап 6 — снимок клиента при
  назначении (П135) включает поля Д9; этап 4б — читает `snapshot.rate` (`value`, `date`, `base`,
  `vatInBase`) как есть (Р4б-4). План 4б сведён с этим Д17 (сверка 2026-12-02, его Э1–Э3): у
  `credit_note` свой курс на свою дату (П152 буквально), i.SAF берёт евро-суммы корректировки из её
  снимка; правовую базу курса корректировки этап 4б проверяет при старте (его задача 3, вопрос (в)),
  и, если закон требует курс оригинала, это пересмотр Д17 решением владельца, а не копия в коде 4б.

## 7. Вопросы владельцу

Ни один не блокирует план — по каждому решение уже принято и записано выше.

1. **Тексты оснований нулевой ставки** (Д7) берутся из закона задачей 1 и правятся арендатором в
   настройках. Формулировка в фактуре — юридическая: показать ли её бухгалтеру заказчика А до
   внедрения?
2. **Подпись и печать в документах** — по умолчанию имя и должность подписанта текстом (Д23); нужен
   ли скан подписи картинкой (как логотип)?

## 8. Самопроверка плана (`create-plan.md`, шаг 4)

- Задачи самостоятельны: у каждой названы файлы, зависимости, приёмка командой и линзы; ни одна не
  требует человека (решения Д1–Д27 приняты в плане; внешние факты — задача 1 с правилом «нет
  источника — задача падает»).
- Порядок contract → типы → моки → сервис соблюдён (2 → 3 → 6/8).
- Параллельные задачи не пишут один файл целиком: 4/5/6 — разные файлы; 11 и 13 делят
  `OrderCardPage.vue` — объявлен порядок 11 → 13; 9 — только `backend/`.
- Pass 2 по `create-page.md`: фазы 0–10 отображены в §5; неприменимые (сайдбар, `ScreensPage`)
  названы с причиной.
- Правка 2026-12-02 по ревью: внутренний выпуск — все четыре места З3 и сиды под одним правилом
  (Д15); у `documentChecks` шестой аргумент с языком и курсом (Д12); курс `credit_note` — на его
  дату (Д17, П152 буквально); файлы — подписанная ссылка П11 (Д27, З37); зависимости 4 → 5,
  1 → 9, 4 → 10 объявлены; переиспользуемые коды — в таблицу статусов мока (задача 8); вкладка —
  в `adminRoutes.ts` (задача 14); задача 0 проверяет сессию машинно и пересверяет З1–З37.
- Каждое утверждение о коде в §1 — с `путь:строка`; формулировки закона, коды КН, правила Incoterms
  в плане не утверждаются — их приносит задача 1.
