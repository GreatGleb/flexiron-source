# Этап 3: документы из заказа (К6)

**Статус:** план написан 2026-12-01 ночью в автономном режиме, без владельца. Реализация не начата.
**Требования:** [metal-trader-feedback-2026-11-plan.md](metal-trader-feedback-2026-11-plan.md) — К6
(п. 1–15 и «Решено (П137)»); разбор книг А — [client-spreadsheets-analysis.md §3](client-spreadsheets-analysis.md).
**Зависит от:** этап 1 ([metal-trader-stage1-plan.md](metal-trader-stage1-plan.md) — строки в
единицах продажи, вес строки) и этап 2 ([orders-backend-plan.md](orders-backend-plan.md) — счета,
отгрузки и платежи живут на сервере). Без этапа 2 выписывать документ некому: номер и неизменность
обеспечивает только сервер.
**Решения владельца:** П136 (набор документов, языки, шаблоны — настройки арендатора), П137 п. 3–5
(резка и доставка — строки-услуги, нумерация — серия на тип, сертификат по фактуре), П94 (валюты не
смешиваются), П128 (документы заказа — в общий архив), П132–П133 (тарифная функция), П135
(черновик без клиента), П138 (цена строки, эхо цены).
**Скилы:** `create-api-feature.md` (слайсы), `api-contract.md`, `vue-rules.md`, `verify.md`,
`create-plan.md`.

---

## 1. Замер (2026-12-01)

| # | Факт | Где |
|---|---|---|
| З1 | Счёт — запись без документа: `Invoice` (номер, дата, вид, суммы, `coveredServiceIds`, `withdrawsOriginal`) | `frontend_vue/src/types/order.ts` `Invoice` |
| З2 | Номер счёта — `${orderNumber}/INV-${n}`, счётчик на заказ. **Расходится с П137 п. 4** (серия на тип документа, сквозной счётчик арендатора, номер при выписке) | `frontend_vue/src/services/mocks/orders.ts` `mockCreateInvoice` (`number:` …`/INV-`) |
| З3 | Библиотек PDF нет ни во фронте (`package.json`), ни в бэкенде (`backend/requirements.txt` — fastapi, sqlalchemy, alembic, pydantic, passlib…) | греп `pdf\|weasy\|reportlab\|jinja` — пусто |
| З4 | Флаг `orderDocumentGen` объявлен в трёх файлах и **не читается нигде** — мёртвый флаг | `config/featureFlags.ts:59`, `types/features.ts:55`, `tests/e2e/helpers/flags.ts:79` |
| З5 | Архив документов есть: модель `DocumentArchiveItem` (`document_type`, `file_id`, `related_entity_type/id/number`, автор-снимок), слайс `finance/features/archive`, страница `DocumentArchivePage.vue` | `backend/app/modules/finance/shared/models.py:88` |
| З6 | **Модуля загрузок на бэкенде нет** (`ls backend/app/modules/` — нет `uploads`), а контракт `api/uploads.md` есть. Сгенерированному PDF негде лежать | `backend/app/modules/` |
| З7 | SMTP-отправка есть — `bcc/features/send_request/transport.py` (`smtp_transport`), настройки почты — `settings/features/mail` | бэкенд |
| З8 | Реквизиты компании: `name`, `legalAddress`, `vatCode`, `bankName`, `bankAccount`, `logoUrl`. **Нет кода компании** (įmonės kodas — обязателен в LT-фактуре), телефона, e-mail, второго счёта | `types/settings.ts` `CompanyInfo` |
| З9 | Клиент: `name`, `companyCode`, `vatCode`, `address`, `country`, `paymentTermsDays`. Нет формы юрлица, адреса доставки, флага «не показывать название» | `types/client.ts` `Client` |
| З10 | Снимок реквизитов клиента в заказе есть: `clientName`, `clientVatCode`, `clientAddress`, `clientPaymentTermsDays`; **кода компании в снимке нет** | `types/order.ts` `Order` |
| З11 | Режимы НДС: `standard`, `export_zero`, `reverse_charge`, `exempt` — «нулевым ставкам нужно основание в счёте» сказано в комментарии, основания нигде нет | `domain/orderPricing.ts` `VatMode` |
| З12 | У отгрузки есть `carrier`, `vehicle`, `waybillNumber` — строками, без справочника | `types/order.ts` `Shipment` |
| З13 | Кода КН (CN), допуска, Incoterms, адреса доставки нет ни у товара, ни у строки, ни у заказа | греп по `types/` — пусто |
| З14 | Модуль `billing` — тарифы SaaS с `feature_definitions`: документы можно сделать функцией тарифа | `ROO.md`, `backend/app/modules/billing` |

---

## 2. Решения без владельца

Приняты по поручению владельца (П137: по логике ERP; П136: различия — настройками). Записать в
реестр отдельным блоком при старте реализации (задача 0), номерами после П149.

**Д1. Документ = неизменный снимок + отрисовка.** При выписке сервер собирает `DocumentSnapshot`
(JSON: реквизиты обеих сторон, строки, итоги, НДС с основанием, сумма прописью, номер, дата) и
хранит его. PDF — отрисовка снимка; повторное скачивание отрисовывает тот же снимок или отдаёт
сохранённый файл. Правка выписанного — только корректирующим документом (К6 п. 7). Так же
поступают ERP: документ хранит свои цифры, а не ссылку на заказ, который потом меняется.

**Д2. Отрисовка — на сервере, один шаблон на два движка.** Шаблон — HTML с синтаксисом
Jinja2 из подмножества, общего с Nunjucks (переменные, `if`, `for`, фильтры из белого списка:
`money`, `qty`, `date`, `words`). Сервер — Jinja2 + WeasyPrint (PDF). Фронт в режиме моков и для
предпросмотра — Nunjucks по тому же файлу, печать браузером. Цифры в шаблоне не считаются вовсе:
всё приходит готовым в снимке, поэтому два движка не могут разойтись в деньгах — только в вёрстке.
Белый список фильтров проверяется спекой: шаблон с фильтром вне списка — красный тест.

**Д3. Нумерация — серия на тип документа (П137 п. 4).** Сущность `DocumentSeries`: тип, префикс,
шаблон номера (`{prefix}{yyyy}-{n:05}`), текущий счётчик, сброс по году (настройка, по умолчанию
да). Номер выдаётся в той же транзакции, что и выписка, строкой `SELECT … FOR UPDATE` по серии —
без пропусков и дублей. Черновик документа номера не имеет. Нынешний номер `ORD/INV-n` (З2)
заменяется; старые записи мока перенумеровываются при сиде.

**Д4. Типы первого набора — те, что в книгах А (К6 п. 8), включаются настройкой.** Системные
типы: `proforma` (IAS / Proforma), `invoice` (PVM SF / Invoice), `credit_note` (корректирующая
PVM SF), `waybill` (krovinio važtaraštis), `cmr`, `certificate` (сертификат по фактуре), `labels`
(наклейки), `cash_receipt` (KPO). Языки — LT и EN на документ, выбор при выписке, по умолчанию
из страны клиента (LT → LT, иначе EN) — то же правило, что `suggestedDocumentType`.

**Д5. Привязка к записям заказа.** `invoice` выписывается на существующую запись `Invoice` вида
`regular`, `proforma` — на `advance`, `credit_note` — на `correction`; новых видов счёта не
заводится. `waybill`, `cmr`, `labels` — на `Shipment`. `certificate` — на `Invoice`. `cash_receipt`
— на `Payment`. Документ без записи-основания не выписывается.

**Д6. Строка документа печатается в единице продажи (К6 п. 3, П138)** с весом строки; способ
«X кг × Y €/кг» — настройка арендатора `documents.lineStyle = 'as_sold' | 'per_kg'`, по умолчанию
`as_sold`. В режиме `per_kg` строка печатается `кг × €/кг`, где кг — из меры строки (этап 1), а
сумма строки та же — она берётся из снимка, а не пересчитывается (правило эха цены, П138).
Обратный расчёт «нужно получить EUR» (К6 п. 10) — **не в этом этапе**: это ввод цены строки,
он относится к К7 (этап 4), где появляется калькулятор.

**Д7. Основание нулевой ставки** — текст на тип `VatMode` × язык в настройках арендатора, со
значениями по умолчанию по закону ЛР о НДС (экспорт, поставка в другую страну ЕС, обратное
начисление, освобождение — статьи и формулировки берутся в задаче 1 из официального текста
закона; в плане их нет намеренно: не проверены). Без основания документ с нулевой ставкой не выписывается
(`VAT_BASIS_MISSING`).

**Д8. Сумма прописью** — домен `domain/amountInWords.ts` (LT, EN), евро и центы; спека на
граничные числа (0, 1, 11, 21, 100, 1 000 000, 0,01). Тот же модуль портируется в бэкенд одной
функцией; спека-близнец сверяет оба на одном наборе.

**Д9. Новые данные — минимально нужные документу:**
- компания: `companyCode`, `phone`, `email`, список банковских счетов (`bankAccounts[]`, один
  основной) вместо пары `bankName`/`bankAccount`;
- клиент: `legalForm` (справочник UAB, AB, MB, IĮ, VšĮ, TŪB, AS, SIA, OÜ, GmbH… — настраиваемый),
  `hideNameOnDocuments`, `deliveryAddresses[]`;
- снимок клиента в заказе: + `clientCompanyCode`, `clientLegalForm` (П135: снимок при назначении);
- товар: `cnCode` (8 цифр КН), `toleranceMm` (текст допуска, например `±0,5`);
- заказ: `incoterms` (`EXW|FCA|CPT|CIP|DAP|DPU|DDP` — 2020, а не 2010 из книг А), `incotermsPlace`,
  `deliveryAddress`, `clientOrderRef`;
- отгрузка: `carrierId` (справочник перевозчиков, новый, в настройках), `trailerWeightsKg[]`
  (вес по полуприцепам для CMR).

**Д10. Отправка по почте** — тем же SMTP-транспортом, что `bcc` (З7), вынесенным в общий слой
(`app/core/mail` — инфраструктура, бизнес-логики нет, Б1). Письмо: тема и текст — шаблон
арендатора на язык документа, вложения — PDF документа плюс загруженные заводские сертификаты
партий для `certificate` (П137 п. 5). Отправка — запись в журнал заказа.

**Д11. Хранилище файлов** — PDF ложится в общий слой загрузок. Его на бэкенде нет (З6), но
план есть: [uploads-backend-plan.md](../uploads/uploads-backend-plan.md) (статус «спроектировано»,
слайсы С0–С12). Этап 3 своего хранилища не строит: задача 2 — реализовать из того плана слайсы,
без которых документ не сохранить (загрузка, выдача файла, привязка к сущности), по его же
приёмке. Остальные слайсы uploads остаются за его планом.

**Д12. Предупреждения перед выпиской (К6 п. 15)** — отказы сервера, а не только подсказки:
`DOCUMENT_TYPE_DISABLED`, `DOCUMENT_BASIS_MISSING` (нет записи-основания), `VAT_BASIS_MISSING`,
`COMPANY_DETAILS_INCOMPLETE` (нет кода компании или счёта), `CLIENT_REQUIRED` (П135: черновик без
клиента документа не получает). «Год не текущий» не нужен: дата выписки ставится сервером.

**Д13. Флаг.** Мёртвый `orderDocumentGen` (З4) становится настоящим флагом раздела документов
в карточке заказа. Тарифная функция `documents` в `billing` — по П132/П133 (тариф сильнее
арендатора, выключенная функция — `403` своим кодом).

**Д14. Блоки строк по материалу (К6 п. 9)** — группировка при печати по категории товара
верхнего уровня, услуги — отдельным блоком. Настройкой `documents.groupLinesBy = 'none' |
'category'`, по умолчанию `category`.

---

## 3. Формы

```ts
// types/document.ts — новый
export type DocumentType =
  | 'proforma' | 'invoice' | 'credit_note' | 'waybill' | 'cmr'
  | 'certificate' | 'labels' | 'cash_receipt'
export type DocumentLang = 'lt' | 'en'
export type DocumentBasis =
  | { kind: 'invoice'; invoiceId: string }
  | { kind: 'shipment'; shipmentId: string }
  | { kind: 'payment'; paymentId: string }

export interface OrderDocumentRecord {
  id: string
  orderId: string
  type: DocumentType
  lang: DocumentLang
  basis: DocumentBasis
  number: string            // выдан сервером при выписке
  issuedAt: string
  issuedBy: { userId: string; name: string }   // снимок имени, как в архиве
  fileId: string
  snapshot: DocumentSnapshot
  sentTo: Array<{ email: string; sentAt: string }>
}

export interface DocumentSnapshot {
  seller: PartyDetails
  buyer: PartyDetails & { hideName: boolean }
  delivery: { incoterms: string | null; place: string | null; address: string | null;
              carrier: string | null; trailerWeightsKg: number[] }
  clientOrderRef: string | null
  lines: DocumentLine[]
  blocks: Array<{ title: string; lineIdx: number[] }>   // Д14
  totals: { net: number; vat: number; gross: number; prepaid: number; toPay: number;
            weightKg: number | null; rounding: number }
  vat: { mode: VatMode; percent: number; basisText: string | null }
  amountInWords: string
  currency: string
  manager: string
  paymentDueDate: string | null
  paid: boolean
}
export interface PartyDetails {
  name: string; legalForm: string | null; companyCode: string; vatCode: string | null
  address: string; country: string | null; phone: string | null; email: string | null
  bankAccounts: Array<{ bank: string; iban: string; swift: string | null }>
}
export interface DocumentLine {
  name: string; dimensions: string | null; grade: string | null
  cnCode: string | null; toleranceMm: string | null
  quantity: number; unit: string; unitPrice: number; net: number; weightKg: number | null
  kind: 'goods' | 'service'
}
export interface DocumentSeries {
  id: string; type: DocumentType; prefix: string; pattern: string
  counter: number; resetYearly: boolean; year: number
}
```

**Провод (новые эндпоинты, все `Бэкенд: не реализован` до задачи 6):**

| Метод и путь | Что |
|---|---|
| `GET /api/orders/:id/documents` | список выписанных документов заказа |
| `POST /api/orders/:id/documents` | `{ type, lang, basis, version }` → `OrderDocumentRecord`; номер, снимок, PDF — в одной транзакции; `Idempotency-Key` обязателен (выписка необратима) |
| `GET /api/orders/:id/documents/:docId/pdf` | файл; тот же для повторных скачиваний |
| `GET /api/orders/:id/documents/preview?type&lang&basis` | снимок без номера — для предпросмотра, ничего не пишет |
| `POST /api/orders/:id/documents/:docId/send` | `{ to: string[], subject?, body? }`; `Idempotency-Key` |
| `GET/PUT /api/settings/document-series` | серии |
| `GET/PATCH /api/settings/documents` | включённые типы, языки по умолчанию, `lineStyle`, `groupLinesBy`, тексты оснований НДС, шаблоны писем |
| `GET/POST/PATCH/DELETE /api/settings/carriers` | справочник перевозчиков |

Коды: `DOCUMENT_TYPE_DISABLED`, `DOCUMENT_BASIS_MISSING`, `DOCUMENT_BASIS_MISMATCH` (тип не
подходит основанию, Д5), `VAT_BASIS_MISSING`, `COMPANY_DETAILS_INCOMPLETE`, `CLIENT_REQUIRED`,
`DOCUMENT_NOT_FOUND`, `MAIL_NOT_CONFIGURED` (уже есть у почты — переиспользовать, греп).

---

## 4. Задачи

После каждой — машинная приёмка области: фронт `npm run verify` (+ `test:audit` при правке мока
заказов), бэкенд — набор из `verify.md` «Бэкенд» (`unittest`, импорт приложения, `alembic
upgrade head`, `alembic check` на 5433). Линзы — у задачи; полный свип — задача 12.

**Задача 0 — решения и контракт.** Д1–Д14 → реестр (номера после П149). Контракт: новый раздел
«Документы» в `roo-context/api/orders.md` (или отдельный `api/documents.md`, если по
`api-contract.md` домен документов отделим — решить по правилу скила «файл на домен» и
записать), §6 каталога кодов `orders-backend-contract.md`, `api/settings.md` (серии, документы,
перевозчики, поля компании), `api/clients.md` (Д9), `api/products.md` (`cnCode`, `toleranceMm`).
Приёмка: `[контракт]` в `npm run test:unit` не краснеет; резолвер ссылок без роста. Линзы К1–К7.

**Задача 1 — тексты оснований НДС и сумма прописью.** `domain/amountInWords.ts` + спека (Д8);
тексты оснований по умолчанию с номерами статей закона ЛР о НДС, сверенными с официальным
текстом (e-tar.lt) — в журнал ссылка и дата сверки. Независима от 2–5.

**Задача 2 — хранилище файлов (Д11).** Из [uploads-backend-plan.md](../uploads/uploads-backend-plan.md)
выполнить слайсы приёма файла, выдачи и привязки к сущности — номера взять из его раздела 5
«Порядок слайсов и файлы» при старте, по его приёмке. Если они уже сделаны — задача сводится к
проверке `curl` загрузки и выдачи. Независима от 1.

**Задача 3 — типы, мок-данные, серии в моке.** Типы §3; поля Д9 у компании, клиента, товара,
заказа, отгрузки — в типах и сидах (мок = правда: коды КН — реальные коды глав 72–76 для стали,
алюминия, меди и латуни; формы юрлица — реальные). Мок серий и выдача номера — одна функция,
сквозной счётчик; перенумерация засеянных счетов (З2) в сиде. `mockCreateInvoice` номер больше
не выдумывает — номер появляется у документа (Д3). Зависит от 0.

**Задача 4 — сборщик снимка.** `domain/documentSnapshot.ts`: из заказа, основания, настроек и
мер строк (этап 1) — `DocumentSnapshot`. Правила: суммы — из записей заказа, а не пересчётом;
строки отгрузки — количества отгрузки; `per_kg` (Д6); блоки (Д14); предоплата — платежи
`advance`, привязанные к заказу. Спека на каждый тип документа и каждую ветку `VatMode`;
инверсия — подменить сумму строки пересчётом `qty × price` с округлением цены до цента, эталон
эха цены (П138) краснеет. Зависит от 3.

**Задача 5 — шаблоны.** `templates/documents/<type>.html` (общий каталог, читают оба движка, путь
из одного места). Восемь типов × два языка — один шаблон на тип, тексты — словарём языка в снимке
или в отдельном `templates/documents/i18n/<lang>.json`. Спека белого списка фильтров (Д2).
Предпросмотр на фронте — Nunjucks, `DocumentPreviewModal.vue`. Зависит от 4.

**Задача 6 — бэкенд: слайсы документов.** Модели `order_documents`, `document_series`,
`carriers` + миграция; слайсы `issue_document`, `list_documents`, `get_document_pdf`,
`preview_document`, `send_document`; порт `documentSnapshot` и `amountInWords` (спека-близнец на
общих фикстурах JSON — один набор входов, одни ожидания для TS и Python). WeasyPrint и Jinja2 —
в `requirements.txt`, системные зависимости WeasyPrint (pango) — в README бэкенда. Выдача номера —
`FOR UPDATE` по серии, тест на два параллельных запроса — номера подряд, без дубля. Зависит от
2, 5 и этапа 2.

**Задача 7 — карточка заказа.** Панель «Документы» (флаг `orderDocumentGen`, Д13): у счёта,
отгрузки, платежа — кнопки выписки доступных типов; список выписанных; скачать; отправить
(модалка с адресами клиента и шаблоном письма). Quick-action (выписка необратима — `vue-rules`
«Save UX»). Зависит от 5.

**Задача 8 — настройки.** Страница «Документы» в настройках: включённые типы, серии, языки,
`lineStyle`, `groupLinesBy`, тексты оснований, шаблоны писем; справочник перевозчиков; поля
компании (Д9). Clean-slate. Зависит от 3.

**Задача 9 — формы клиента, товара, заказа, отгрузки (Д9).** Поля и нормализация пустых строк в
`null` (#50). Зависит от 3. Независима от 7, 8.

**Задача 10 — архив.** Выписанный документ — запись `DocumentArchiveItem` (`related_entity_type =
'order'`), видна в `DocumentArchivePage.vue`. Зависит от 6.

**Задача 11 — e2e.** Выписка счёта по отгрузке → номер серии; повторная выписка — следующий номер;
скачать дважды — один и тот же файл (сравнить хэш); нулевая ставка без основания — отказ;
черновик без клиента — отказ; предпросмотр показывает ту же сумму, что строка счёта в
карточке. Инверсия на каждое утверждение. Зависит от 7–10.

**Задача 12 — финальный свип** по `verify.md`: фронт Л1–Л10, бэкенд Б1–Б5 + Л3 Л5 Л9 Л10; e2e
уровня 2 (i18n и настройки — общий пол); `alembic check`.

---

## 5. Фазы `create-page.md` → задачи

Новая страница одна — настройки «Документы» (задача 8): роут в разделе настроек, пункт в
`SettingsLayout.vue`, а не в сайдбаре (питфолл #21). Остальные фазы: 0 — §1; 3a — задача 0;
1–2 — задача 3; 3b — задачи 4, 6; 4 — задачи 7, 8; 5 — в каждой UI-задаче; 6–7 — задачи 7–9;
8 — флаг `orderDocumentGen` (уже зарегистрирован в трёх местах — проверить, что начал читаться);
9 — задача 12; 10 — задача 11.

## 6. Чего этап не делает

- Обратный расчёт строки от суммы и «X кг × Y €/кг» как способ ВВОДА цены — К7, этап 4.
- Пользовательские шаблоны арендатора (свой HTML) — после первого набора; сейчас настраиваются
  тексты, логотип, языки, серии.
- i.SAF — этап 4б; i.VAZ — позже (П137 п. 10).
- Электронная подпись, e-sąskaita, Peppol — не названы никем.

## 7. Вопросы владельцу

1. **Тексты оснований нулевой ставки** — по умолчанию берутся из закона ЛР о НДС (Д7). Стоит
   показать бухгалтеру заказчика А до внедрения: формулировка в фактуре — юридическая.
2. **Кассовый приходный ордер (KPO)** у А есть, но приём наличных в системе не моделируется:
   `Payment` не знает способа оплаты. План выписывает KPO на любой платёж; если наличные надо
   отличать (лимиты на наличные в ЛР) — нужно поле способа оплаты. Решено в плане: поле не
   вводится, KPO доступен для любого платежа.
