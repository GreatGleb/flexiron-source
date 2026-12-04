# Этап 5: история цен продажи в заказе (К3)

**Статус: план, сверен с кодом 2026-12-02 (прогон metal-trader-plans-rewrite).** Реализация не
начата. Прежний черновик (2026-12-01, коммит `8913590`) переписан целиком; что в нём оказалось
неверным — раздел 1.2.
**Требования:** [metal-trader-feedback-2026-11-plan.md](metal-trader-feedback-2026-11-plan.md) — К3
п. 1–5 (заказчик Б: «по каким ценам продавали именно тому клиенту и вообще»).
**Зависит от:** этап 1 ([metal-trader-stage1-plan.md](metal-trader-stage1-plan.md)) — мера строки
и единица цены товара (без них цена за штуку и цена за тонну несравнимы, К3 п. 2); этап 2
([orders-backend-plan.md](orders-backend-plan.md)) — только для задачи 8 (бэкенд): на сервере нет
ни одной таблицы отгрузок и возвратов. Из этапа 2 задаче 8 нужны его задачи 6 («Задача 6 — снимок
клиента через интерфейс», `clients/internal_api.get_client_snapshot`), 13 (строка «13 | С4
`order_lines`» — порт `domain/measure.ts`), 17 (строка «17 | С8 `order_returns`» — ссылка возврата на
исходную отгрузку, П130) и 22 («Задача 22 — чтение для этапов 3 и 5», `list_sales_lines`); строка
таблицы зависимостей «5 (К3, история цен) … | 22». Из плана бэкенда товаров
([products-backend-plan.md](../products/products-backend-plan.md)) — строка «**С11** | копии
производных: `avg_cost_price`, `avg_sale_price`» (П72) и сужение `internal_api.get_product_by_id` по
арендатору (таблица мультиарендности, строка `internal_api.get_product_by_id`). Ссылки на эти планы
даны **по заголовкам и строкам таблиц, а не номерами строк**: `orders-backend-plan.md` переписывается
в том же прогоне, и номер строки устаревает раньше, чем план дочитают; найти —
`grep -n "Задача 22 — чтение\|Задача 6 — снимок\|^| 13 | С4\|^| 17 | С8\|5 (К3, история" roo_code/plans/orders/orders-backend-plan.md`.
Этап 4а — не обязателен: его история продаж подключается вторым источником (Р5-16).
**Решения владельца, на которые план опирается:** П69 (выручка — отгруженное минус возвращённое),
П72 (средние цены товара — колонка-копия на сервере), П94 (средние по каждой валюте отдельно, курса
нет), П130 (возврат относится к исходной отгрузке), П135 и П151 (черновик без клиента), П136
(различия — настройки), П137 (решать по логике ERP), П138 (цена показывается так, как названа),
П140 (мера строки — снимок), П144 (единица цены товара).
**Скилы:** `create-plan.md` (форма), `api-contract.md` (раздел контракта, линзы К1–К7),
`create-api-feature.md` (слайс бэкенда), `vue-rules.md` (весь — задачи 6–7), `verify.md` (цикл,
Л1–Л10, Б1–Б5). Новой страницы нет, поэтому фазы `create-page.md` отображены на задачи таблицей в
разделе 6.

Ветка: `feat/orders-stage5-sales-history` от `main` (после слияния этапа 1).

---

## 1. Замер (2026-12-02)

Каждый пункт проверен в этой сессии чтением или грепом; команда — в графе «Где».

### 1.1 Что есть

| # | Факт | Где |
|---|---|---|
| З1 | Средняя цена продажи считается при чтении, а не хранится: `avgSalePriceFor` = `net ÷ quantity` из ответа реестра продаж; до регистрации — `null` | `frontend_vue/src/services/mocks/products.ts:13928-13932`; реестр `salesLookup` `:13877`, регистратор `registerProductSalesLookup` `:13897-13901`, форма ответа `ShippedSalesView` `:13869-13874` |
| З2 | Обе средние висят на товаре геттерами (`defineDerivedAverages`), запись в них — no-op; применяются ко всему хранилищу | `products.ts:13906-13919`, цикл `:13921` |
| З3 | Ответ на «что продано» даёт модуль заказов регистрацией: по заказам `countsAsSale(order.status)`, слагаемое `shippedQuantity − returnedQuantity` строки, нетто — `calcLine({...toPricingLine(item), quantity: sold}).lineNet`. **Валюта заказа в цикле не упоминается ни разу** — заказы в разных валютах складываются в одно число (против П94) | `frontend_vue/src/services/mocks/orders.ts:1408-1422`; `countsAsSale` — `src/domain/orderStatus.ts:121-123` |
| З4 | Заказ может быть не в евро: `mockCreateOrder` принимает `currency`, умолчание `'EUR'`; сид ставит `'EUR'` всем — поэтому З3 на демо-данных не виден, а на созданном в USD заказе воспроизводится | `orders.ts:1616-1620`, `:1648`; сид `:595` |
| З5 | Агрегирование идёт по **строке**, а не по отгрузке: даты продажи у слагаемого нет. Дата есть у отгрузки (`Shipment.shippedAt`), отменённая отгрузка помечается `cancelled: true` и уменьшает `shippedQuantity` строки | `src/types/order.ts:323-334`; отмена — `orders.ts:3435`, `:3439`; создание — `orders.ts:3272`, `:3317`, `:3333` |
| З6 | Возврат ссылается на **строку**, а не на отгрузку: `OrderReturnLine` = `lineId`, `quantity`, `condition`, `compensated`, `restored`. П130 («обеспечить связь возврата с исходной отгрузкой») в коде не исполнено | `types/order.ts:347-363`; `returnedAt` — `orders.ts:3757`; `returnedQuantity` растёт — `orders.ts:3817` |
| З7 | Карточка товара подписывает **обе** средние валютой самого товара (`currencySymbol` из `form.currencyId`). Себестоимость склада — всегда базовая валюта (партия не в базовой валюте отвергается `BATCH_CURRENCY_NOT_BASE`), продажи — в валюте заказа. Подпись неверна у обеих, как только валюта товара не базовая | `src/views/admin/products/ProductCardPage.vue:288-294`, `:392-418`; `src/services/mocks/warehouse.ts:817-818`; док-комментарий `avgCostPriceFor` «in the base currency» — `products.ts:13866-13874` |
| З8 | `ProductListItem.avgSalePrice` необязательное (`?`), `Product.avgSalePrice` — обязательное; список несёт его копией (`toListItem`). Читатель на экране — только карточка товара | `src/types/product.ts:47`, `:70`; `products.ts:13923-13941` (`avgSalePrice` — `:13935`); `grep -rn avgSalePrice src --include=*.vue` → один файл |
| З9 | Спека средних цен существует и считает ожидание **независимо**, по строкам и без валют | `src/services/mocks/order-audit-avg-prices.spec.ts:55-85`, тесты `:159`, `:193`; входит в `npm run test:audit` (`vitest.audit.config.ts`, `include: src/**/order-audit-*.spec.ts`) |
| З10 | Право `seeCost` в моке заказов — приватная `maySeeCost()` (роль профиля ∈ `orderPermissions.seeCost`). Себестоимость в заказе сегодня **занавеска**: приходит всем, прячется на экране; вырезается только история заказа | `orders.ts:1394-1397`, вырезание журнала `:1387-1389`; контракт — `roo_code/plans/orders/orders-backend-contract.md` §5 (строки 375–402) |
| З11 | Пути истории продаж нет нигде: ни в клиенте, ни в моке, ни на сервере | `grep -rn "sales-history\|salesHistory" frontend_vue/src frontend_vue/tests backend/app` → пусто |
| З12 | В диспетчере моков карточка заказа — `^/api/orders/([^/]+)$`: литеральный `/api/orders/sales-history` она **перехватит** как id заказа, поэтому новый маршрут ставится выше неё — как уже сделано с `return-plan`/`returns` (комментарий «Both before the bare `/api/orders/:id` below»). Список заказов читает query через `params?.…` | `src/services/mocks/index.ts:729-731`, комментарий `:702-703`, список `:663-669` |
| З13 | Константы арендатора во фронте — четыре поля; контракт и сервер уже знают шесть (`paymentDeferralDays`, `defaultKerfMm`, `reservationHoldDays`) | `src/types/settings.ts:25-42`; `roo_code/roo-context/api/settings.md:236-255`; `backend/app/modules/settings/shared/models.py:39`, `:63-66`; `crud/schemas.py:63-84`, `:87-106` |
| З14 | Границы констант на сервере — словарь `CONSTANT_BOUNDS`, отказ `CONSTANT_OUT_OF_RANGE`; мок `mockPatchConstants` границ не проверяет вовсе (`Object.assign`) | `backend/app/modules/settings/features/crud/domain.py:749`, `:762`, вызов `:269`; `src/services/mocks/settings.ts:515-517`; ключ перевода — `src/composables/useSettings.ts:38` |
| З15 | Бэкенд заказов: модели только `Order` и `OrderItem`; таблиц отгрузок и возвратов нет; `orders/internal_api` отдаёт одну функцию `count_orders_for_client`; `warehouse/internal_api` пуст (только докстрока); у `clients` модуля `internal_api` нет; у `orders` нет ни одного слайса (`features/` — только `__init__.py`) | `backend/app/modules/orders/shared/models.py:11`, `:77`; `orders/internal_api/interface.py:18`; `warehouse/internal_api/interface.py`; `ls backend/app/modules/clients/` → `features`, `shared`, без `internal_api`; `ls backend/app/modules/orders/features` |
| З15а | Этап 2 **уже назначил** оба чтения, которые нужны задаче 8: `list_sales_lines(db, *, tenant_id, product_id, client_id \| None, since)` — «отгруженное минус возвращённое, с валютой строки, мерой и ценой в единице цены», задача 22, и `get_client_snapshot(db, *, tenant_id, client_id) -> ClientSnapshot \| None`, задача 6. Второй функции «что продано» этап 5 не заводит | `orders-backend-plan.md`, «Задача 22 — чтение для этапов 3 и 5» и «Задача 6 — снимок клиента через интерфейс»; строка зависимостей «5 (К3, история цен) … \| 22» (греп — в шапке) |
| З15б | `products/internal_api.get_product_by_id(db, product_id)` — без `tenant_id` (несужённый ре-экспорт); сужение назначено планом бэкенда товаров. Колонок средних на `Product` сервера нет; их заводит С11 того же плана (П72) | `backend/app/modules/products/internal_api/interface.py:21-30`; `products-backend-plan.md`, строки таблиц «`internal_api.get_product_by_id` … ре-экспорт несужённой» и «**С11** \| копии производных»; `grep -n "avg" backend/app/modules/products/shared/models.py` → пусто |
| З16 | Роутеры бэкенда регистрируются обходом `app/**/action.py`; роутер без `{param}` в путях идёт раньше роутера с `{param}` (`has_param_path`, сортировка). Значит литеральный `/api/orders/sales-history` из отдельного слайса не перехватится будущим `/api/orders/{order_id}` | `backend/app/main.py:20-48` (сортировка `:47`), подключение `:107-108`; `backend/tests/test_router_registry.py` |
| З16а | Каталог кодов заказов (§6) сверяется спекой: каждый код, брошенный `throw new Error(…)` в `mocks/orders.ts` (и ещё четырёх файлах), обязан быть в §6, каждый код §6 — в `ERROR_KEYS` (`orderLineEdits.ts`), ни один не подстрока другого. Коды параметров списка у заказов свои: `INVALID_PAGE`, `INVALID_DATE_FILTER` (422), а не общий `VALIDATION_ERROR`; `CLIENT_NOT_FOUND` и `CATALOG_PRODUCT_NOT_FOUND` (404) в §6 и `ERROR_KEYS` уже есть | `src/services/mocks/order-audit-contract-conformance.spec.ts:14-20`, `:57-80`; `orders-backend-contract.md:433`, `:422`, `:428`; `orderLineEdits.ts:681-682`, `:379-380`; статусы — `mocks/orders.ts:5357-5362`, `:4811-4812`; бросок `INVALID_PAGE` — `orders.ts:1468` |
| З17 | Этап 1 не сделан: `src/domain/measure.ts` нет, у товара нет `priceUomId`, у строки нет `measure` | `ls frontend_vue/src/domain` (нет `measure.ts`); `grep -n priceUomId src/types/product.ts` → только `LinkedSupplier` (`:32`) |
| З18 | Похожего готового «поповера» нет. Закрытие кликом снаружи (`function onClickOutside` + `document.addEventListener('click', …)` на монтировании и снятие на размонтировании) написано **в пяти** компонентах `src/components/admin/ui/` одинаково по правилу; общего композабла нет (`grep -rn "useDismiss\|useClickOutside" src` → пусто, `@vueuse` в `package.json` нет). Закрытия по `Escape` нет ни в одном из пяти; `Escape` слушает только `AppModal.vue:29` | `CustomSelect.vue:43-50`, `RatingSelect.vue:34-41`, `TagInput.vue:62-69`, `DatePicker.vue:121-134`, `MultiSelect.vue:178-183`, `:220`, `:238`; `grep -n Escape` по пяти файлам → пусто |
| З19 | Модалка добавления не знает ни клиента, ни валюты заказа; цена выбранной позиции — текст, не поле | `src/views/admin/orders/AddOrderItemsModal.vue:41-51` (пропсы), `:755` (`price-display`); зовут её `OrderCreatePage.vue:570` и `OrderCardPage.vue` (тег `<AddOrderItemsModal`) |
| З20 | Правка цены строки — операция `{ field: 'unitPrice'; value }` (вниз — скидка, вверх — наценка, `applyPriceEdit`) | `src/services/orderLineEdits.ts:67-99`; `src/domain/orderPricing.ts:275` |
| З21 | Полная точность цены за единицу — приватная `rawUnitPrice`; наружу `calcLine` отдаёт `unitPrice` через `round4` | `orderPricing.ts:162`, `:247-264` |
| З22 | Код единицы строки ↔ id справочника — пара `orderLineUnit` / `uomIdFromOrderLineUnit` | `src/domain/uom.ts:69`, `:82` |
| З23 | Демо-даты заказов — полгода, кончаются днём открытия демо (`shiftDemoDate`), отгрузка сида датируется `updatedAt` | `orders.ts:507-531`, `:680-694`; `src/services/mocks/demoClock.ts:48` |
| З24 | В e2e нет способа сменить роль: ни помощника, ни экрана прав (`grep -rn "seeCost\|orderPermissions" tests/e2e` → пусто; `orderPermissions` читают только `useSettings.ts` и `useOrderPermissions.ts`). В юнит-спеке роль меняют через `mockSaveSettings` | `src/services/mocks/orders.spec.ts:2637-2642` |
| З25 | Флаг раздела регистрируется в трёх файлах | `src/config/featureFlags.ts:70` (пример `orderReturns`), `src/types/features.ts:61`, `tests/e2e/helpers/flags.ts:51` |
| З26 | `priceHistory` уже занято: история цен **поставщика** | `src/types/supplier.ts:52`, `SupplierCardPage.vue:208` |

### 1.2 Что в черновике было неверно или непроверено

| Утверждение черновика | Как на самом деле |
|---|---|
| «Возврат вычитает количество из своей отгрузки (П130)» — как готовое правило | у строки возврата нет ссылки на отгрузку (З6); нужно правило приписки — Р5-2 |
| «Маржа — по праву, как себестоимость в заказе — `api/orders.md` §5» | права описаны в `orders-backend-contract.md` §5; себестоимость в заказе сегодня занавеска (З10) — повторять занавеску в новом эндпоинте нельзя, Р5-9 |
| «`CLIENT_NOT_FOUND` (есть)» | есть в каталоге заказов (`orders-backend-contract.md:455`) и бросается моком заказов (`mocks/orders.ts:1717`); раз эндпоинт принадлежит заказам (Р5-17), код берётся оттуда, нового не заводится |
| Эндпоинт `/api/products/:id/sales-history`, слайс в `products`, читает заказы и склад при чтении (первая редакция этого плана) | противоречит П72: производное из **чужого** модуля считается при чтении только для своих данных (П68), иначе — колонка-копия по событию; П137 закрывает открытые вопросы, а не вырезает исключения из решённых. Факты продажи — данные **заказов**, поэтому эндпоинт и слайс переезжают в `orders` (Р5-17) |
| Задача 8 заводила `orders/internal_api.list_product_sale_facts` и пересчёт единиц в `products` | этап 2 уже назначил то же чтение под именем `list_sales_lines` с ценой в единице цены (З15а) — вторая функция дала бы два правила «что продано» (Л5, против Р5-1). Задача 8 берёт функцию этапа 2 и при нехватке полей **дополняет её**, а не пишет вторую |
| Задача 8 обещала `CLIENT_NOT_FOUND`, но шага проверки клиента и теста на него не было | клиента проверяет `get_client_snapshot` этапа 2 (З15а): `None` → `CLIENT_NOT_FOUND`; тест на это — в задаче 8 |
| `days` вне границ — `VALIDATION_ERROR` 422 | у заказов параметры запроса отвергаются своими кодами (`INVALID_PAGE`, `INVALID_DATE_FILTER`, З16а); заводится `INVALID_HISTORY_DAYS` 422 в §6 (Р5-12) |
| Предусловие задачи 0 `grep priceUomId … \| grep -v LinkedSupplier` | пусто не бывает уже сегодня: единственный `priceUomId` (`types/product.ts:32`) — поле `LinkedSupplier` (`:18-35`), а в его строке слова `LinkedSupplier` нет; проверка заменена грепом внутри `interface Product` |
| Проверка второй сессии `ps aux \| grep -E "vite\|claude"` | совпадает всегда: с самим собой и с процессом агента прогона; заменена проверкой порта и чистоты дерева (задача 0) |
| Настройка `priceHistoryDays` | имя спорит с историей цен поставщика (З26) → `salesHistoryDays` |
| Блок `recent` — 10 последних продаж всем | не требуется (К3 п. 1 называет сводку), показывает имена чужих клиентов — убран (Р5-19) |
| «Взять цену» и в модалке добавления | цена в модалке не поле (З19) — там подсказка только читает (Р5-13) |
| e2e «без права `seeCost` колонки маржи нет» | роль в e2e не сменить (З24) — проверяется юнит-спекой мока и компонента |
| «Флаг не нужен» | эндпоинт на сервере появится не раньше этапа 2 — флаг раздела нужен (Р5-15, правило `create-plan.md` шаг 2) |
| Бэкенд «читает отгрузки и `historical_sales`» | ни тех, ни других таблиц на сервере нет (З15; `grep -rn historical_sale backend/app` → пусто) |
| Пропущено | подпись валюты у средних на карточке товара неверна (З7) |

### 1.3 Поправки по независимому ревью (2026-12-02)

Каждая находка ревью перепроверена в этой сессии; все семь подтвердились.

| Находка | Что исправлено |
|---|---|
| `avgSalePrices` в контракте, а С11 плана товаров заводит одну колонку `avg_sale_price` — сервер с контрактом не сойдётся | Р5-20; задача 1 правит С11, строку П72 и перечень событий (+2); §7 |
| К3 п. 4 мастер-плана требует `/api/products/{id}/sales-history`, план ушёл в заказы и мастер-план не правил | Р5-22; задача 1 правит К3 п. 4, приёмка — грепом |
| Предусловие задачи 8 `grep shipment_id models.py` проходит на `order_shipment_lines` раньше, чем возврат получит ссылку | проверка внешнего ключа `order_returns`/`order_return_lines` → `order_shipments` по метаданным SQLAlchemy |
| «`Escape` — так же, как `CustomSelect.vue:43-49`» — в `CustomSelect` `Escape` нет; копий `onClickOutside` не две, а пять | З18 переписан; Р5-21 — общий `useDismiss`, пять компонентов переводятся на него (задача 6) |
| `LinkedSupplier` `:22-34` | `:18-35` |
| `priceIn` этапа 1 ждёт id единиц, а строка хранит код; «функция показа цены этапа 1» не названа | пересчёт в поповере через `uomIdFromOrderLineUnit` (задачи 6, 7); имя функции показа находит задача 0 п. 1 (`ПОКАЗ_ЦЕНЫ`); `priceUomOf` вместо безымянного `priceUomIdOf` |
| Греп остатков задачи 9 по `roo_code/plans/orders` не может быть пустым | греп — по `frontend_vue/src` и по формам чтения/объявления поля; документы — грепами задачи 1 |

---

## 2. Решения без владельца

Приняты по П137 (логика ERP) и П136 (различия — настройки). В реестр
`roo_code/plans/api/audit/00-решения-владельца.md` они попадают задачей 0 со строкой «принято без
владельца по П137, план этапа 5».

**Р5-1. Источник истории — одна функция фактов продажи, на отгрузку.** Факт продажи = строка
неотменённой отгрузки заказа, у которого `countsAsSale(status)`, за вычетом приписанного ей
возврата (Р5-2). Черновики, аннулированные и полностью возвращённые заказы не входят — тот же
предикат, что сегодня (З3). Средняя цена продажи товара (`avgSalePrices`, Р5-11) считается **из тех
же фактов** той же функцией сводки — второго правила «что продано» нет (Л5, П69). На сервере
этот источник — `list_sales_lines` этапа 2 (З15а): задача 8 читает только её, а если ей не хватает
полей (дата и id отгрузки, id и номер заказа, клиент, себестоимость строки), дописывает их **в неё
же**.

**Р5-2. Возврат приписывается отгрузкам строки по одному правилу.** Пока у строки возврата нет
ссылки на отгрузку (З6): возвращённое количество снимается с неотменённых отгрузок этой строки,
отгруженных не позже даты возврата, **начиная с самой поздней**, и не больше её нетто. Так у
отгрузки не бывает отрицательного остатка, а возврат не задевает отгрузку, которой на момент
возврата ещё не было. Правило живёт в одной функции домена (`attributeReturns`); когда этап 2 (его
задача 17, С8 `order_returns` — «ссылка на исходную отгрузку (П130)») даст строке возврата ссылку на
отгрузку, меняется только эта функция. Сервер приписки не вычисляет: у него ссылка хранится (задача 8
берёт её из `list_sales_lines`).

**Р5-3. Дата продажи — `shippedAt` отгрузки** (дата создания заказа — нет, П130). Окно —
скользящее: `shippedAt ≥ now − days × 24 ч`. Календарных границ нет, поэтому часовой пояс
арендатора (П62/П80) здесь не участвует.

**Р5-4. Всё приводится к единице цены товара** (К3 п. 2): `product.priceUomId ?? saleUomId` на
момент запроса — одной функцией `priceUomOf(product)` в `domain/salesHistory.ts` (§3); оба поля
`null` — `uomIdFromOrderLineUnit(orderLineUnit(null))`, то есть то же умолчание `'pcs'`, что у строки
(`domain/uom.ts:69-71`, `:82-84`). Количество — `convertQuantity` из единицы строки, цена — `priceIn`, по **мере
строки** (`OrderItem.measure`, снимок — П140), а не по нынешней мере товара. Нет пересчёта (мера
`null` и единица строки ≠ единице цены, или в мере нет нужного ребра) — факт в сводки не входит,
считается в `excludedOtherUnit`; в блоке «этому клиенту» показывается в своей единице с пометкой.

**Р5-5. Валюты не смешиваются (П94).** Сводка «всем» — по строке на валюту. Средняя цена продажи
товара — по элементу на валюту. Кнопка «взять цену» есть только у записи и сводки **в валюте
заказа** — пересчёта нет.

**Р5-6. Арифметика сводки.** `avg = Σ lineNet ÷ Σ quantityInPriceUnit` (взвешенная по
количеству, `lineNet` — `round2(цена × количество)` как в `calcLine`); `min`, `max`, `last` — по
цене за единицу цены отдельных фактов; `last` — факт с наибольшей парой (`date`, `shipmentId`);
`volume` — Σ количества в единице цены; `count` — число фактов. Показ — функцией показа цены,
которой этап 1 проходит свой «тест эха цены» (П138, точность до 4 знаков, минимум 2); своего имени
план этапа 1 ей не даёт (`metal-trader-stage1-plan.md`, условие владельца к Р1, п. (б) — только
правило), поэтому имя находит задача 0 п. 1 и пишет в журнал строкой `ПОКАЗ_ЦЕНЫ = <имя>`; задачи 3
и 6 зовут ровно её, а не `toFixed(2)` и не свою.

**Р5-7. Цена факта — нетто за единицу после скидки, без НДС**: то, что стоит в документе. Берётся
в полной точности (`rawUnitPrice`, З21), не из `round4`. Цена 850 €/т, проданная в метрах,
возвращается в истории как `850,00` (эхо П138).

**Р5-8. «Этому клиенту» — последние 5 продаж без ограничения окном.** Одному клиенту продают
редко; «что я продавал ему в прошлый раз» нужно и через полгода, а дата у каждой записи видна.
Клиента нет (черновик П135/П151) — блок пуст (`forClient: []`), запрос идёт без `clientId`.

**Р5-9. Себестоимость и маржа — только с правом `seeCost`, и сервер их не отдаёт**, а не прячет:
без права `marginPercent: null` у каждой записи и `stockCost: null` (поля присутствуют всегда,
§3 соглашений). Маржа записи `null` и тогда, когда валюта заказа не базовая: себестоимость строки
в базовой валюте (`orders-backend-contract.md` §7.1), курса нет.

**Р5-10. Себестоимость склада — `avgCostPriceFor` товара** (одна формула, З1), переведённая из
складской единицы в единицу цены через меру товара; валюта — базовая. Нет пересчёта — `null`.

**Р5-11. `avgSalePrice` товара становится `avgSalePrices: CurrencyAmount[]`** — по валютам, в
единице цены товара, без окна; `[]`, когда ничего не продано (не `null`: список). Карточка
показывает список «850,00 EUR/т · 910,00 USD/т». Подпись средней себестоимости — базовая валюта,
а не валюта товара (чинит З7).

**Р5-12. Окно — настройка арендатора `constants.salesHistoryDays`, по умолчанию 90.** Границы
1–3650 — техническая защита от бессмыслицы, а не деловой предел (те назначает владелец, П108–П110).
Параметр запроса `days` переопределяет окно на один запрос с теми же границами; не целое или вне
границ — `INVALID_HISTORY_DAYS` 422 (свой код, как `INVALID_PAGE` у списка заказов — З16а). Сервер
принимает `days` строкой и проверяет в домене, а не ограничением `Query(ge, le)`: иначе FastAPI
ответит общим `VALIDATION_ERROR`, и мок с сервером разойдутся.

**Р5-13. Подсказка не пишет.** «Взять цену» — обычная правка строки `LineEditOp
{ field: 'unitPrice' }` с ценой, переведённой из единицы цены в единицу строки `priceIn`; дальше —
тот же путь, что ручной ввод (`applyPriceEdit`, отказы замороженной строки сохраняются). В модалке
добавления подсказка только читает: цена там не поле (З19).

**Р5-14. Загрузка — по открытию подсказки**, один запрос на открытие; при отрисовке строк запросов
нет. Повторное открытие той же пары (товар, клиент) в пределах страницы берёт ответ из кэша
композабла; кэш сбрасывается после сохранения заказа (продажи могли измениться).

**Р5-15. Флаг раздела `orderSalesHistory`, по умолчанию `true`** — прячет значок подсказки. На
моке эндпоинт есть сразу, на сервере — только после задачи 8.

**Р5-16. Импорт истории (этап 4а) — второй источник фактов** `source: 'import'` в той же функции
(Р5-1), с `orderId`, `shipmentId` = `null`. Кто из этапов 4а и 5 идёт вторым, тот подключает
источник к уже существующей функции; отдельной средней «с импортом» не появляется.

**Р5-17. Эндпоинт принадлежит заказам: `GET /api/orders/sales-history?productId=&clientId=&days=`,
слайс `orders/features/sales_history/`, раздел контракта — `api/orders.md`.** Факты продажи —
отгрузки и возвраты — данные модуля `orders`, поэтому сводка по ним при чтении — это П68 (свои
данные), а не обход П72. Из чужих модулей слайс берёт только **хранимое**, через их `internal_api`
(Б1): товар (существование, единица цены, мера) и его колонку-копию средней себестоимости
`avg_cost_price` (П72, С11 плана бэкенда товаров) — из `products`; клиента — из `clients`
(`get_client_snapshot`); окно — из `settings`. Склад при чтении **не опрашивается**: средняя
себестоимость не пересчитывается из партий, а читается копией. Литеральный путь рядом с
`/api/orders/{order_id}` не сталкивается — З16 (сервер), З12 (мок). Путь в `products` отвергнут:
слайс товаров читал бы при каждом запросе данные заказов и склада — ровно то, от чего П72 уводит
средние товара в копию.

**Р5-18. Правило права `seeCost` в моках — одно.** `maySeeCost()` остаётся в `mocks/orders.ts`
(`:1394-1397`): мок эндпоинта живёт там же (Р5-17), переносить и экспортировать её не нужно; второй
копии нигде не появляется (`grep -rn "seeCost.includes" src/services/mocks` → одно место).

**Р5-19. Сводка «всем» — только числа, без имён чужих клиентов.** Требование называет сводку
(К3 п. 1); имена других клиентов менеджеру в строке заказа не нужны.

**Р5-20. Серверная копия средней цены продажи — по валютам, строкой на пару (товар, валюта).** Р5-11
меняет форму `avgSalePrice` на список, а С11 плана бэкенда товаров заводит одну колонку
`avg_sale_price` (`products-backend-plan.md`, строка таблицы «**С11** | копии производных»; П72 —
строка «`avgCostPrice` и `avgSalePrice` становятся **колонками**») — одно число список по валютам не
держит. Решение: копия — отдельная таблица модуля `products` с уникальной парой (арендатор, товар,
валюта) и значением в единице цены товара; JSONB-колонка отвергнута — уникальность валюты внутри
списка она не держит, а копия по С11 и так **пересчитывается из источника по товару целиком**
(там же, «Что из этого следует для С11»), то есть строки товара переписываются разом. К
восемнадцати событиям С11 добавляются два, которых в перечне нет: смена валюты заказа (переносит
продажи между валютами — `mockPatchOrder`, `frontend_vue/src/services/mocks/orders.ts:1814`) и смена
единицы цены товара (поле этапа 1; меняет единицу, в которой хранится копия). Правит план товаров
задача 1 этого этапа; реализует — С11 (§7). Средняя **себестоимость** остаётся одной колонкой
`avg_cost_price` в базовой валюте (Р5-10) — партия не в базовой валюте отвергается (З7).

**Р5-21. Закрытие поповера — один композабл на все выпадающие панели.** Шестая копия
`onClickOutside` (З18) — находка Л5, поэтому задача 6 заводит `src/composables/useDismiss.ts`
(клик снаружи; `Escape` — опцией, по умолчанию выключен) и переводит на него все пять компонентов
З18 **без смены их поведения** (у них `Escape` не включается). Поповер включает `Escape`.
`AppModal.vue:29` не трогается: у модалки своё условие (`props.modelValue`) и свой порядок
закрытия — запись в журнал как наблюдение.

**Р5-22. Требования приводятся к Р5-17 тем же этапом.** К3 п. 4 мастер-плана называет путь
`GET /api/products/{id}/sales-history?clientId=&days=90`
(`metal-trader-feedback-2026-11-plan.md`, раздел К3, «4. Эндпоинт бэкенда») — задача 1 правит
этот пункт на путь Р5-17 со ссылкой на номер П, под которым Р5-17 ляжет в реестр (задача 0), чтобы
документ требований и реализация не расходились.

---

## 3. Формы (TypeScript) — истина для задач 1–5

```ts
// src/domain/salesHistory.ts — новый модуль, чистые функции, без моков и без Vue
import type { LineMeasure } from '@/domain/measure'   // этап 1

export interface CurrencyAmount { currency: string; value: number }

export interface SaleFact {
  source: 'order' | 'import'                  // Р5-16
  date: string                                // shippedAt отгрузки (Р5-3) / дата из импорта
  orderId: string | null; orderNumber: string | null; shipmentId: string | null
  clientId: string | null; clientName: string
  quantity: number                            // нетто после возврата (Р5-2), в единице строки
  unit: string                                // единица строки, как хранит строка
  unitPrice: number                           // нетто за единицу строки, полная точность (Р5-7)
  lineNet: number                             // round2(unitPrice × quantity)
  lineCost: number | null                     // round2(unitCost × quantity); null — валюта не базовая (Р5-9)
  currency: string                            // Order.currency
  measure: LineMeasure | null                 // снимок строки (П140)
}

/** Р5-2: приписка возвратов к отгрузкам одной строки. Ключ — shipmentId, значение — нетто. */
export function attributeReturns(
  shipments: Array<{ id: string; shippedAt: string; quantity: number }>,  // только неотменённые
  returns: Array<{ returnedAt: string; quantity: number }>,
): Map<string, number>

/** Р5-4: единица цены товара — priceUomId ?? saleUomId ?? умолчание строки ('pcs'). Одна на фронт. */
export function priceUomOf(p: { priceUomId: string | null; saleUomId: string | null }): string

/** Р5-4: факт в единице цены; null — пересчёта нет. */
export function inPriceUnit(f: SaleFact, priceUomId: string): { quantity: number; unitPrice: number } | null

/** Р5-5, Р5-6: сводка по валютам; факты без пересчёта считаются в excludedOtherUnit. */
export function summarizeSales(facts: SaleFact[], priceUomId: string): {
  byCurrency: SalesHistorySummary[]; excludedOtherUnit: number
}

/** Р5-11: средняя для карточки = avg из summarizeSales, без окна. Не вторая формула. */
export function averageSalePrices(facts: SaleFact[], priceUomId: string): CurrencyAmount[]
```

```ts
// src/types/product.ts — дописать
export interface SalesHistorySummary {
  currency: string
  min: number; avg: number; max: number
  last: number; lastDate: string
  volume: number                              // в единице цены
  count: number
}
export interface SalesHistoryEntry {
  source: 'order' | 'import'
  date: string
  orderId: string | null; orderNumber: string | null
  quantity: number; unit: string              // как продали
  unitPrice: number                           // за unit
  quantityInPriceUnit: number | null          // null — пересчёта нет (Р5-4)
  priceInPriceUnit: number | null
  currency: string
  marginPercent: number | null                // Р5-9
}
export interface ProductSalesHistory {
  productId: string
  priceUomId: string
  windowDays: number
  clientId: string | null
  forClient: SalesHistoryEntry[]              // ≤ 5, новые первыми, без окна (Р5-8)
  all: SalesHistorySummary[]                  // по валюте, за окно
  excludedOtherUnit: number                   // за окно
  stockCost: { unitCost: number; currency: string } | null   // Р5-9, Р5-10
}
// Product: avgSalePrice: number | null  →  avgSalePrices: CurrencyAmount[]
// ProductListItem: avgSalePrice?: number | null  →  avgSalePrices: CurrencyAmount[]
// (CurrencyAmount — реэкспорт из domain/salesHistory или общий тип в types/ — греп перед созданием, Л5)

// src/types/settings.ts — GlobalConstants
salesHistoryDays: number                      // Р5-12, по умолчанию 90, 1–3650
```

**Провод:**

| Эндпоинт | Изменение |
|---|---|
| `GET /api/orders/sales-history?productId=&clientId=&days=` | **новый** (Р5-17), `ApiResponse<ProductSalesHistory>`. Ошибки: `CATALOG_PRODUCT_NOT_FOUND` 404 (товара нет или `productId` не передан), `CLIENT_NOT_FOUND` 404 (клиент передан и не найден), `INVALID_HISTORY_DAYS` 422 (`days` не целое или вне 1–3650) — первые два уже в §6, третий заводит задача 1 |
| `GET /api/products`, `GET /api/products/:id` | `avgSalePrice` → `avgSalePrices: CurrencyAmount[]` |
| `GET`/`PATCH /api/settings/constants` | `+ salesHistoryDays` (вне границ — `CONSTANT_OUT_OF_RANGE` 422) |

---

## 4. Задачи

Порядок объявлен: «зависит от» называет номер. После каждой задачи фронта — `cd frontend_vue &&
npm run verify`; трогавшие моки заказов или товаров — плюс `npm run test:audit`. Журнал цикла —
`roo_code/roo-context/verify-runs/metal-trader-stage5.md`. Линзы — номера `verify.md`; полный
свип — задача 9. Ни одна задача не перезаписывает файл целиком — только правки.

### Задача 0 — предусловия и учёт
Зависит от: — . Файлы: реестр решений, bugs-файл, журнал.

1. **Предусловие «этап 1 сделан»** — все три грепа непусты, иначе задача **падает** с текстом
   «этап 5 не начинается: этап 1 не слит» (догадка запрещена):
   `grep -n "export function priceIn\|export function convertQuantity\|export function productMeasure" frontend_vue/src/domain/measure.ts`;
   `awk '/^export interface Product \{/{f=1} f&&/priceUomId/{print NR": "$0} f&&/^\}/{f=0}' frontend_vue/src/types/product.ts`
   (ищет поле **внутри** `interface Product`; на 2026-12-02 вывод пуст — единственный `priceUomId`,
   `types/product.ts:32`, лежит в `LinkedSupplier`, `:18-35`, и простым `grep -v` не отсеивается);
   `grep -n "measure:" frontend_vue/src/types/order.ts` (на 2026-12-02 пусто).
   Затем — **имя функции показа цены** (Р5-6): `grep -n "'850,00'" frontend_vue/src/domain/measure.price-echo.spec.ts`
   (файл «теста эха цены» этапа 1, его задача 13) — в найденном `expect(<вызов>).toBe('850,00')`
   берётся имя вызванной функции, проверяется, что она экспортирована
   (`grep -rn "export function <имя>" frontend_vue/src`), и пишется в журнал строкой
   `ПОКАЗ_ЦЕНЫ = <имя> (<файл>:<строка>)`. Файла нет, `'850,00'` в нём нет, или сравнивается
   выражение, а не вызов экспортированной функции, — задача **падает** с текстом «этап 1 не вынес показ
   цены в функцию».
2. **Нет второй живой сессии** (память «Две сессии на одной ветке»). Обе проверки машинные и не
   совпадают сами с собой, иначе задача падает с текстом проверки:
   - порт dev-сервера свободен: `ss -ltn 'sport = :5173' | tail -n +2 | wc -l` → `0`;
   - дерево чистое: `git status --porcelain | wc -l` → `0` (чужая незакоммиченная правка видна здесь;
     политика прогонов требует чистого дерева — `autonomous-run-policy-plan.md`).
   `ps aux | grep claude` не годится: греп совпадает с собой, а агент прогона — сам процесс `claude`.
3. `git switch -c feat/orders-stage5-sales-history`.
4. Р5-1…Р5-22 — в `roo_code/plans/api/audit/00-решения-владельца.md` следующими номерами П после
   последнего (`grep -n 'id="p-' … | tail -1`), формат соседних П150–П152 («Источник», текст,
   «Затронуто»), с якорями `<a id="p-NNN">`. Источник — «принято без владельца по П137, план этапа 5».
5. Дефекты З3 и З7 — в `roo_code/plans/bugs/metal-trader-stage5-price-history-bugs.md` по
   `add-bug.md` (шапка, `файл:строка`, дедупликация по `contract-sync-products-bugs.md` и
   `contract-sync-orders-bugs.md` — на 2026-12-02 таких записей там нет).
6. Создать журнал `roo_code/roo-context/verify-runs/metal-trader-stage5.md`.

Приёмка: три грепа п. 1 непусты; в журнале есть строка `ПОКАЗ_ЦЕНЫ = `; `cd frontend_vue && CONTRACT_REFS=roo_code/plans/api/audit/00-решения-владельца.md npx vitest run src/services/contractRefs.spec.ts`
— битых ссылок не больше, чем до правки (построчное сравнение, `verify.md` «Два счётчика»).

### Задача 1 — контракт (contract-first)
Зависит от: 0. Скил `api-contract.md` целиком, линзы К1–К7. Файлы:
`roo_code/roo-context/api/orders.md`, `roo_code/roo-context/api/products.md`,
`roo_code/roo-context/api/settings.md`, `roo_code/plans/orders/orders-backend-contract.md`,
`frontend_vue/src/services/orderLineEdits.ts` (`ERROR_KEYS`), `frontend_vue/src/i18n/admin/orders.ts`,
`roo_code/plans/products/products-backend-plan.md` (С11 — Р5-20),
`roo_code/plans/orders/metal-trader-feedback-2026-11-plan.md` (К3 п. 4 — Р5-22).

- `api/orders.md`: раздел `### GET /api/orders/sales-history` в формате шага 3 скила —
  назначение, параметры (`productId` обязателен, `clientId`, `days`), ответ по §3, ошибки,
  строки `Статус: спроектировано`, `Бэкенд: не реализован`, `Реализация:` — пока имена функций без
  строк. Раздел — в `api/orders.md`, потому что спека сверки требует описания в файле домена по
  первому сегменту пути (`src/services/contractInventory.ts:132-135`, проверка
  `contract-conformance.spec.ts:130-131`). Тело называет Р5-1…Р5-10, Р5-12, Р5-17, Р5-19 правилами
  сервера (что считается продажей, приписка возврата, окно, единица цены, валюты, права — **сервер
  не отдаёт**, а не прячет; склад не опрашивается — себестоимость из копии П72).
- `api/products.md`: в `GET /api/products` и `GET /api/products/:id` — `avgSalePrices` вместо
  `avgSalePrice`; в «Обязанностях сервера» п. 9.2 — по валютам, в единице цены, из фактов на
  отгрузку; ссылка на раздел истории в `api/orders.md`. Новых кодов у товаров нет.
- `api/settings.md`: `salesHistoryDays` в `GET`/`PATCH /api/settings/constants`, умолчание 90,
  границы 1–3650 и `CONSTANT_OUT_OF_RANGE`.
- `orders-backend-contract.md` §7.2: `avgSalePrice` → по валютам (П94), слагаемое — факт на
  отгрузку, правило приписки возврата Р5-2; ссылка на раздел истории в `api/orders.md`.
  §6: в строку «**Вход и список:**» (рядом с `INVALID_PAGE`, `INVALID_DATE_FILTER`) дописать
  `INVALID_HISTORY_DAYS` — **дописать, не переносить** (§6 читает спека). Перед записью — греп на
  коллизию подстрок: `grep -rhoE "[A-Z_]*HISTORY_DAYS[A-Z_]*" frontend_vue/src roo_code/plans/orders/orders-backend-contract.md`
  → пусто (на 2026-12-02 пусто).
- `ERROR_KEYS` (`orderLineEdits.ts`, рядом с `INVALID_PAGE` `:695`) —
  `['INVALID_HISTORY_DAYS', 'orders.error_invalid_history_days']`; ключ — в `i18n/admin/orders.ts`
  на три языка рядом с `error_invalid_page`. Иначе краснеет «every documented code reaches a human
  message».
- `products-backend-plan.md` (Р5-20): строка таблицы «**С11** | копии производных» — вместо колонки
  `avg_sale_price` таблица копии по валютам (пара товар–валюта, значение в единице цены товара) со
  ссылкой на П-номер Р5-20; строка П72 в таблице решений — то же; подраздел «Восемнадцать событий» —
  два новых события Р5-20 строками 19 и 20 с местом записи (`orders.ts:1721` и поле единицы цены
  этапа 1 — `файл:строка` по факту слитого этапа 1), заголовок и все упоминания числа
  «восемнадцать» в плане — по новому счёту; строка приёмки С11 — счёт мест записи дополняется
  грепом `grep -c "order.currency = " frontend_vue/src/services/mocks/orders.ts`. Строку П24 («распространяется
  ли правило на `avgCostPrice` и `avgSalePrice` — не решено») — дописать: для `avgSalePrice` решено
  Р5-11/Р5-20, для `avgCostPrice` — одна базовая валюта (Р5-10).
- `metal-trader-feedback-2026-11-plan.md` (Р5-22): К3 п. 4 — путь `GET /api/orders/sales-history?productId=&clientId=&days=`
  и ссылка на П-номер Р5-17; остальной текст К3 не трогать.

Приёмка: `cd frontend_vue && npm run test:unit` — строка `[контракт]` не краснеет, счётчик
«спроектировано впрок» вырос на 1; `npx vitest run --config vitest.audit.config.ts src/services/mocks/order-audit-contract-conformance.spec.ts`
— зелёная; резолвер ссылок по каждому из четырёх документов
(`CONTRACT_REFS=<файл> npx vitest run src/services/contractRefs.spec.ts`) — битых не больше, чем
до правки; то же для `products-backend-plan.md` и `metal-trader-feedback-2026-11-plan.md`. Правка
планов — грепами (из корня репозитория):
`grep -c "/api/products/{id}/sales-history" roo_code/plans/orders/metal-trader-feedback-2026-11-plan.md` → `0`,
`grep -c "/api/orders/sales-history" roo_code/plans/orders/metal-trader-feedback-2026-11-plan.md` → не `0`;
`grep -n "^| \*\*С11\*\*" roo_code/plans/products/products-backend-plan.md | grep -c "по валютам"` → `1`;
`grep -n "avgSalePrices" roo_code/roo-context/api/products.md` — не пусто, а
`grep -nE "avgSalePrice\??: " roo_code/roo-context/api/products.md` — пусто (форма ответа заменена,
упоминания в истории аудита остаются). Линзы К1–К7, Л2, Л3.

### Задача 2 — типы и настройка
Зависит от: 1. Файлы: `src/types/product.ts`, `src/types/settings.ts`,
`src/services/mocks/settings.ts`, `src/services/mocks/settings-constants.spec.ts` (новый).

- `types/product.ts`: `SalesHistorySummary`, `SalesHistoryEntry`, `ProductSalesHistory` по §3.
  `avgSalePrice` здесь **не трогать** — замена в задаче 3 вместе со всеми читателями.
- `types/settings.ts`: `salesHistoryDays: number` в `GlobalConstants`; мок
  `MOCK_SETTINGS.constants.salesHistoryDays = 90` (`mocks/settings.ts:54-61`).
- `mockPatchConstants` (`mocks/settings.ts:515-517`): `salesHistoryDays` не целое или вне 1–3650 —
  отказ `CONSTANT_OUT_OF_RANGE` 422 (тот же код, что у сервера; границы остальных констант мок не
  проверял и до этого — не расширять, записать в журнал как наблюдение).
- `maySeeCost` (`mocks/orders.ts:1488-1491`) не трогается — Р5-18.

Правила типов: без `any`, `T | null` вместо `undefined`, строковые объединения вместо `enum`.
Спеки у `mockPatchConstants` сегодня нет (`grep -rln mockPatchConstants src` → только
`mocks/settings.ts` и `mocks/index.ts`) — заводится `src/services/mocks/settings-constants.spec.ts`:
`salesHistoryDays` 0, 3651, 1.5 → `CONSTANT_OUT_OF_RANGE`; 1 и 3650 принимаются. Инверсия: снять
проверку — краснеет (в журнал).

Приёмка: `npm run verify`; `npx vitest run src/services/mocks/settings-constants.spec.ts`. Линзы
Л5, Л9, Л10.

### Задача 3 — домен истории и средняя по валютам
Зависит от: 2. Файлы: `src/domain/salesHistory.ts` (новый), `src/domain/salesHistory.spec.ts`
(новый), `src/domain/salesHistory.cases.json` (новый — общие случаи для фронта и бэкенда),
`src/domain/orderPricing.ts` (только `export` у `rawUnitPrice`, если этап 1 не вынес полную цену
своей функцией — сначала греп), `src/services/mocks/orders.ts` (регистрация, `:1408-1422`),
`src/services/mocks/products.ts` (реестр `:13869-13932`, геттеры `:13942-13955`, `toListItem`
`:13923-13941`), `src/types/product.ts` (`avgSalePrice` → `avgSalePrices`),
`src/views/admin/products/ProductCardPage.vue` (`:288-294`, `:502-528`),
`src/services/mocks/order-audit-avg-prices.spec.ts`, `src/services/mocks/settings-refusals.spec.ts`
(фикстура `:139`). Идёт одна — моки заказов и товаров параллельно никто не правит.

1. **Домен** по §3. `attributeReturns` — Р5-2; `inPriceUnit` — через `convertQuantity`/`priceIn`
   этапа 1 и `uomIdFromOrderLineUnit` (`domain/uom.ts:82`), ни одного своего коэффициента
   (`grep -n "1000" src/domain/salesHistory.ts` → пусто); `summarizeSales`/`averageSalePrices` —
   Р5-5, Р5-6.
2. **Регистрация заказов** (`registerProductSalesLookup`, `mocks/orders.ts:1408`): реестр отвечает `SaleFact[]` вместо
   `ShippedSalesView` — по неотменённым отгрузкам, нетто после `attributeReturns`, `lineNet` —
   `calcLine({...toPricingLine(item), quantity}).lineNet`, `unitPrice` — полная точность,
   `lineCost` — `null`, если `order.currency !== baseCurrencyOf(settings)` (`baseCurrencyOf` — `services/orderLines.ts:168`).
3. **Товары**: `ShippedSalesView` и `avgSalePriceFor` заменяются на `saleFactsFor(productId)` и
   `avgSalePricesFor(productId)` = `averageSalePrices(facts, priceUomOf(product))` (`priceUomOf` —
   п. 1, Р5-4); геттер и
   `toListItem` несут `avgSalePrices`. Регистрация остаётся регистрацией (цикл импортов — З1).
4. **Карточка товара**: средняя продажи — списком по валютам с подписью единицы цены
   (`unitLabel`, `domain/uom.ts:43`) и функцией `ПОКАЗ_ЦЕНЫ` из журнала (задача 0 п. 1); пусто — «—». Средняя
   себестоимости подписывается базовой валютой (`baseCurrencyOf`), не `currencySymbol` (З7).
   `data-test="field-avg-sale-price"` сохраняется на контейнере.
5. **Спека средних** (`order-audit-avg-prices.spec.ts`): независимый подсчёт `saleFromOrders`
   переписать на правило Р5-1/Р5-2/Р5-5 **по описанию, а не вызовом домена** (иначе спека
   соглашается сама с собой); комментарий ссылается на П94 и этот план. Подгонять ожидания под
   результат запрещено.

**Спека `domain/salesHistory.spec.ts`** (случаи — из `salesHistory.cases.json`, чтобы задача 8
гоняла те же числа):
- два заказа одного товара в EUR и USD → две средних, а не одна; сумма разных валют нигде не
  складывается;
- отгрузки 4 + 6, возврат 3 после второй → 4 + 3; возврат раньше второй отгрузки → 1 + 6;
  возврат больше нетто последней → перетекает на предыдущую (Р5-2);
- отменённая отгрузка не входит; заказ `returned` не входит;
- продажи одного товара в м и в т сводятся в одну сводку за т (11,71 кг/м — мера из этапа 1);
  продажа в единице без пересчёта — `excludedOtherUnit = 1`, в сводку не входит;
- `last` — самая поздняя дата; при равной дате — больший `shipmentId`;
- **эхо (П138)**: строка за 850 €/т, проданная в метрах, — `priceInPriceUnit`, показанная функцией
  `ПОКАЗ_ЦЕНЫ` (задача 0 п. 1), равна строке `'850,00'`;
- `priceUomOf`: `priceUomId` задан — он; `null` — `saleUomId`; оба `null` — `'uom-pcs'`.

**Инверсия (Л9)**, каждая — в журнал с именем покраснувшего теста: убрать группировку по валюте —
краснеет случай EUR/USD; приписывать возврат с самой ранней отгрузки — краснеет случай возврата;
считать `last` по дате заказа — краснеет `last`.

**Регресс-тест дефекта З3** (`mocks/sales-ledger.spec.ts`, новый): создать заказ в USD через
`mockCreateOrder({ currency: 'USD', … })`, отгрузить, — `avgSalePrices` товара несёт элемент USD
отдельно от EUR, и значение EUR не сдвинулось.

Приёмка: `npm run verify`; `npm run test:audit` (весь набор, включая фаззеры — у товаров без
второй валюты и без смены единицы средние те же, что до правки); запись «средние до/после»
по всем товарам с продажами — в журнал, расхождений 0 при одной валюте. Линзы Л4, Л5, Л9.

### Задача 4 — мок эндпоинта и сервис
Зависит от: 3. Файлы: `src/services/mocks/orders.ts`, `src/services/mocks/index.ts`,
`src/services/ordersService.ts`, `src/services/mocks/sales-history.spec.ts` (новый),
`roo_code/roo-context/api/orders.md` (write-back).

- `mockGetSalesHistory(productId, { clientId, days, now })` в `mocks/orders.ts` (владелец фактов,
  Р5-17): товара нет — `refuse('CATALOG_PRODUCT_NOT_FOUND')` (поиск по `PRODUCTS_STORE`, как
  `orders.ts:2142-2143`); клиент передан и не найден — `refuse('CLIENT_NOT_FOUND')` (мок клиентов
  уже импортирован, `orders.ts:104`; так же отвергает `mockCreateOrder`, `:1623`); `days` не целое
  или вне 1–3650 — `refuse('INVALID_HISTORY_DAYS')` + статус 422 в `ORDERS_REFUSAL_STATUS`
  (`:4777`, рядом с `INVALID_PAGE` `:4812`). `now` — параметр для спек, по умолчанию `new Date()`.
  Сборка ответа — только функциями задачи 3; `stockCost` — `avgCostPriceFor` товара (импорт из
  `./products` рядом с `STORE`, `orders.ts:107`) → единица цены (Р5-10); без права — `maySeeCost()`
  (Р5-18) обнуляет `marginPercent` и `stockCost`. Возврат — новый объект, не ссылка на хранилище
  (питфолл #13).
- Маршрут в `mocks/index.ts` **выше** карточки заказа `^/api/orders/([^/]+)$` (`:729`, З12):
  `path === '/api/orders/sales-history'`, параметры `productId`, `clientId`, `days` из `params`, как
  у списка заказов (`:662-668`).
- `getSalesHistory(productId, { clientId, days })` в `ordersService.ts` через `apiGet`.
- Write-back в `api/orders.md`: строка `Реализация:` с `файл:строка`, **снять** `Статус:
  спроектировано` (иначе краснеет `contract-conformance.spec.ts`, тест «метка снимается, когда
  эндпоинт появился в коде»).

**Спека `mocks/sales-history.spec.ts`:** окно 90 дней отсекает отгрузку 91-дневной давности и
берёт 89-дневную (`now` фиксирован); `days=0`, `days=3651`, `days=1.5` — `INVALID_HISTORY_DAYS`;
путь `/api/orders/sales-history` через диспетчер не уходит в карточку заказа (не `ORDER_NOT_FOUND`);
неизвестный товар и клиент — свои коды; черновик без клиента — `forClient: []`; клиенту — не
больше 5, новые первыми, старше окна — тоже видны (Р5-8); роль без `seeCost` (`mockSaveSettings`,
как `orders.spec.ts:2548-2551`) — `marginPercent === null` у всех записей и `stockCost === null`,
**и ключи присутствуют** (`'marginPercent' in e`); заказ в USD — маржа `null` и с правом.
Инверсия: убрать обнуление по праву — краснеет; поменять знак окна — краснеет.

Приёмка: `npm run verify`; `npm run test:unit` — строка `[контракт]`: эндпоинт описан, «впрок»
вернулся к прежнему числу. Линзы Л3, Л4, Л7, Л9.

### Задача 5 — настройка окна в интерфейсе
Зависит от: 2. **Независима от задач 3–4** (другие файлы). Файлы:
`src/views/admin/settings/FinanceSettings.vue`, `src/i18n/admin/settings.ts`.

Поле «Окно истории цен, дней» рядом с полями констант (`FinanceSettings.vue:26-110`), тем же
паттерном `:value` + `updateConstants` (питфолл #49), нормализация пустого и `NaN` (#25, #50).
Ключи — три языка разом. Отказ `CONSTANT_OUT_OF_RANGE` уже переводится (`useSettings.ts:38`) —
проверить, что текст подходит и этому полю, иначе — свой ключ в той же таблице.

Приёмка: `npm run verify`. Линзы Л1, Л2, Л8.

### Задача 6 — подсказка: компонент и композабл
Зависит от: 4. Файлы: `src/composables/useSalesHistory.ts` (новый),
`src/composables/useSalesHistory.spec.ts` (новый), `src/views/admin/orders/SalesHistoryPopover.vue`
(новый), `src/views/admin/orders/SalesHistoryPopover.spec.ts` (новый), `src/i18n/admin/orders.ts`,
`src/config/featureFlags.ts`, `src/types/features.ts`,
`tests/e2e/helpers/flags.ts`, `src/composables/useDismiss.ts` (новый),
`src/composables/useDismiss.spec.ts` (новый), пять компонентов З18: `src/components/admin/ui/CustomSelect.vue`,
`RatingSelect.vue`, `TagInput.vue`, `DatePicker.vue`, `MultiSelect.vue`.

- **`useDismiss(elRef, onDismiss, { escape = false } = {})`** (Р5-21) — первым шагом, до поповера:
  слушатель `click` на `document` с проверкой `elRef.value.contains(e.target)` (ровно правило
  З18), при `escape: true` — ещё `keydown` с `e.key === 'Escape'`; подписка на монтировании,
  снятие на размонтировании. Пять компонентов З18 переводятся на него с `escape: false`; тело их
  `onClickOutside` становится колбэком (`MultiSelect` закрывает и `open`, и `popoverVisible` —
  `MultiSelect.vue:178-183`; `DatePicker` и `MultiSelect` в своём `onMounted` делают ещё другое —
  это остаётся на месте, уходит только подписка). Спека `useDismiss.spec.ts`: клик внутри — нет
  вызова, снаружи — есть; `Escape` без опции — нет, с опцией — есть; после размонтирования — нет.
  Инверсия: убрать проверку `contains` — краснеет. Приёмка шага:
  `grep -rn "function onClickOutside" frontend_vue/src` → пусто;
  `grep -rln "useDismiss" frontend_vue/src/components/admin/ui` → пять файлов.

- **Флаг** `orderSalesHistory: true` — в трёх файлах (З25, питфолл #48) и в `ALL_FLAGS_ENABLED`.
- **`useSalesHistory()`**: `open(productId, clientId)` → `{ data, loading, error: string | null }`;
  один запрос на открытие; кэш по паре (товар, клиент) на время жизни страницы, `invalidate()`
  (Р5-14); ошибка — строкой, коды через `apiErrorCode` (как соседние композаблы).
- **`SalesHistoryPopover.vue`**: пропсы `productId`, `clientId: string | null`, `orderCurrency`,
  `canTakePrice: boolean`, `lineUomId: string | null`, `lineMeasure: LineMeasure | null` (единица
  и мера строки, куда берётся цена; в модалке — `null`); событие `take(pricePerLineUnit: number)`.
  Пересчёт — внутри поповера, один раз: `priceIn(price, data.priceUomId, lineUomId, lineMeasure)`
  (сигнатура этапа 1 — `metal-trader-stage1-plan.md`, блок `domain/measure.ts`: `priceIn(pricePerFrom,
  fromUomId, toUomId, m)`, на вход **id** единиц, а не код строки). Перед созданием — греп на готовый
  компонент выпадающей панели (#61); закрытие — `useDismiss(root, close, { escape: true })`
  (Р5-21). Загрузка — скелетом, не текстом (#43). Три блока с `data-test`:
  - `sales-history-client` — дата, количество в своей единице, цена в единице цены (или «в другой
    единице»), маржа (только если пришла), номер заказа `router-link` на карточку (#32, #62);
    клиента нет — подпись «выберите клиента», а не пустая таблица;
  - `sales-history-all` — «за N дней»: по строке на валюту — мин / сред / макс / последняя (с
    датой) / объём; `excludedOtherUnit > 0` — подпись «ещё N продаж в другой единице»;
  - `sales-history-cost` — себестоимость склада в единице цены (только если пришла).
  Кнопка «взять» у записи и у средней — только при `canTakePrice`, валюте записи = `orderCurrency`
  (Р5-5) и `priceIn(…) !== null` (пересчёт в единицу строки есть). Числа — функцией `ПОКАЗ_ЦЕНЫ`
  (задача 0 п. 1), единицы — `unitLabel`, не строками.
- i18n — все тексты в `src/i18n/admin/orders.ts`, три языка, префикс `orders.sales_history_*`.

**Спека `useSalesHistory.spec.ts`:** два открытия той же пары — один запрос; `invalidate` — снова
запрос; ошибка `CATALOG_PRODUCT_NOT_FOUND` — строка ошибки, не исключение. Компонентный тест
`SalesHistoryPopover.spec.ts` (vitest + `@vue/test-utils` — уже в зависимостях, `package.json:40`):
без пришедшей маржи колонки нет; запись в чужой валюте без кнопки «взять»; клиента нет — подпись
вместо таблицы; цена 850 за т при строке в м с мерой 11,71 кг/м — `take` несёт
`priceIn(850, 'uom-t', 'uom-m', мера)`, а не 850; строка без меры в единице ≠ единице цены — кнопки
нет. Инверсия: показать кнопку при чужой валюте — краснеет; отдать `take` без пересчёта —
краснеет.

Приёмка: `npm run verify`. Линзы Л1, Л2, Л6, Л7, Л9.

### Задача 7 — подсказка в строке заказа и в модалке
Зависит от: 6, 5. Файлы: таблица строк этапа 1 (`src/views/admin/orders/OrderItemsTable.vue` —
сначала греп, что этап 1 вынес её именно туда), `src/views/admin/orders/AddOrderItemsModal.vue`,
`src/views/admin/orders/OrderCreatePage.vue`, `src/views/admin/orders/OrderCardPage.vue`,
`src/composables/useOrderCard.ts`, `src/composables/useOrderCreate.ts`.

- **Строка заказа:** значок рядом с ценой (`data-test="line-sales-history-btn"`, под флагом) →
  поповер с `lineUomId = uomIdFromOrderLineUnit(line.unit)` (`domain/uom.ts:82`: в строке хранится
  код `'pcs'`/`'m'`, `orderLineUnit` — `:69`, а `priceIn` ждёт id) и `lineMeasure = line.measure`.
  `take(value)` (уже в единице строки — задача 6) → **то же событие, которым таблица строк этапа 1
  отдаёт ручной ввод цены** (Р5-13): этап 1 выносит таблицу в `OrderItemsTable.vue` с событием
  `edit(lineId, op)` и переносит туда `opFor`/`onCellCommit` (`metal-trader-stage1-plan.md`, задача
  выноса таблицы товаров: «События: `edit(lineId, op)`»); сегодня ручной ввод — `onCellCommit` →
  `opFor('unitPrice', value)` = `{ field: 'unitPrice', value }` (`services/orderLineCells.ts`, функция `opFor`).
  Значит, `take` эмитит `edit(lineId, { field: 'unitPrice', value })`, а страницы обрабатывают его
  так же, как ручной ввод, — обе сразу, потому что таблица общая. В начале задачи — греп
  `grep -n "edit" frontend_vue/src/views/admin/orders/OrderItemsTable.vue | grep -i "emit"`; пусто или
  файла нет — задача **падает** с текстом «этап 1 не вынес таблицу строк». `canTakePrice` — строка правится (`canEdit` этапа 1), иначе кнопки нет.
- **Модалка добавления:** новые пропсы `clientId: string | null`, `orderCurrency: string`; значок у
  выбранной позиции, поповер с `canTakePrice = false`. Оба вызова модалки (`OrderCreatePage.vue:570`,
  `OrderCardPage.vue` (тег `<AddOrderItemsModal`) передают клиента и валюту.
- После успешного сохранения заказа — `invalidate()` кэша (Р5-14).

Приёмка: `npm run verify`; `npx vitest run src/composables/useOrderCard.spec.ts
src/composables/useOrderCreate.spec.ts` — дополнить: «взять цену» даёт ту же строку, что ручной
ввод той же цены (сравнение строк целиком). Линзы Л1, Л5, Л6, Л8.

### Задача 8 — бэкенд
Зависит от: 3 (общие случаи) и от чужих задач, перечисленных в шапке: этап 2 — задачи 6, 13, 17,
22; план бэкенда товаров — С11 и сужение `get_product_by_id`. Скил `create-api-feature.md` целиком.

**Предусловия** — каждая команда непуста, иначе задача **падает** с текстом в скобках (догадка и
«напишу сам, раз нет» запрещены — это чужие задачи со своими приёмками):
- `grep -n "async def list_sales_lines" backend/app/modules/orders/internal_api/interface.py`
  («этап 2 не дошёл до задачи 22»);
- `grep -n "async def get_client_snapshot" backend/app/modules/clients/internal_api/interface.py`
  («этап 2 не дошёл до задачи 6»);
- у **возврата** есть внешний ключ на отгрузку — проверка по метаданным, а не грепом по файлу:
  голый `grep shipment_id models.py` ложно проходит, потому что `order_shipment_lines` (С1, задача 9
  этапа 2) несёт свой `shipment_id` задолго до задачи 17 (С8, П130). Команда (выход `0` — есть,
  `1` — нет; на 2026-12-02 печатает `[]` и выходит с `1`):
  `cd backend && python3 -c "import app.modules.orders.shared.models; from app.core.base import Base; ts=[Base.metadata.tables.get(n) for n in ('order_returns','order_return_lines')]; r=[x.name+'.'+fk.parent.name for x in ts if x is not None for fk in x.foreign_keys if fk.column.table.name=='order_shipments']; print(r); raise SystemExit(0 if r else 1)"`
  («этап 2 не дошёл до задачи 17, П130»);
- `grep -n "avg_cost_price" backend/app/modules/products/shared/models.py` («план товаров не дошёл
  до С11, П72»). Колонку **средней продажи** задача 8 не читает и не проверяет: `avgSalePrices` в
  `GET /api/products` — работа С11 в редакции Р5-20 (§7);
- `grep -n -A3 "async def get_product_by_id" backend/app/modules/products/internal_api/interface.py | grep tenant_id`
  («чтение товара не сужено по арендатору»; на 2026-12-02 пусто — З15б).

Шаги:
- `settings`: колонка `sales_history_days` (умолчание 90) в `GlobalConstants`
  (`settings/shared/models.py:39`) — миграцией; схемы `crud/schemas.py:63-84`, `:87-106`;
  `CONSTANT_BOUNDS` (`crud/domain.py:749`) — `(1, 3650)`; чтение окна — через
  `settings/internal_api/interface.py`: если к этому моменту там есть общий читатель констант
  (`grep -n "def .*constants" backend/app/modules/settings/internal_api/interface.py`), берётся он,
  иначе дописывается `get_sales_history_days(db, *, tenant_id)`.
- **Факты — только `list_sales_lines`** (З15а, Р5-1). Слайс не пишет своего `select` по таблицам
  отгрузок и возвратов. Если её строке не хватает полей ответа §3 (`shippedAt` и id отгрузки, id и
  номер заказа, `client_id`, себестоимость строки в базовой валюте), поля **дописываются в эту же
  функцию** вместе с утверждением в её тесте; вторая функция «что продано» (как
  `list_product_sale_facts` первой редакции) запрещена — проверка:
  `grep -rn "def list_.*sale" backend/app/modules` → одна функция. Возврат приписан к отгрузке
  ссылкой (П130), поэтому серверу `attributeReturns` не нужен (Р5-2); единица цены и мера — как их
  отдаёт `list_sales_lines` (порт `domain/measure.ts`, задача 13 этапа 2), свой пересчёт единиц
  в слайсе не пишется. `marginPercent` записи — её `margin_percent` как есть (этап 2 считает его
  функцией маржи строки), своей формулы маржи слайс не пишет. «Этому клиенту» — вызов с
  `since=None` и `limit=5` (Р5-8), сводка «всем» — `since = now − days`.
- **Стык с этапом 4а (Р5-16, Р4а-8)** — условный шаг: `grep -rn '__tablename__ = "historical_sales"'
  backend/app/modules/orders` непуст — этап 4а слит: строки `historical_sales` попадают в ответ
  **через `list_sales_lines`** (дописываются в неё с `source = 'import'`, `order_id`/`shipment_id`
  = `null`, себестоимость и маржа `null`), а не отдельным чтением в слайсе; тест «импорт входит в
  среднюю своей валюты». Пусто — запись в журнал «подключит задача 13 этапа 4а».
- **Клиент:** `clientId` передан → `get_client_snapshot(db, tenant_id=…, client_id=…)`; `None` →
  `CLIENT_NOT_FOUND` 404 (тот же отказ, что у заказа — §6). Клиент чужого арендатора — тоже
  `CLIENT_NOT_FOUND`, а не 403.
- **Товар:** `products/internal_api.get_product_by_id` (суженный) — `None` →
  `CATALOG_PRODUCT_NOT_FOUND` 404; оттуда же единица цены, мера и колонка-копия `avg_cost_price`
  для `stockCost` (Р5-10, Р5-17). Склад не опрашивается: `warehouse/internal_api` слайс **не
  импортирует** (`grep -n "warehouse" backend/app/modules/orders/features/sales_history/*.py` →
  пусто).
- **`days`:** принимается строкой, в домене — целое 1–3650, иначе `INVALID_HISTORY_DAYS` 422
  (Р5-12) через тот же механизм отказов, что у остальных слайсов заказов этапа 2.
- Слайс `orders/features/sales_history/` — `schemas.py` → `repository.py` → `domain.py` →
  `action.py`; `router = APIRouter(prefix="/api/orders")`, путь `/sales-history` (литеральный —
  регистрируется раньше роутеров с `{order_id}`, З16); право `seeCost` — тем механизмом, каким этап 2
  закрывает права заказа (`orders-backend-plan.md`, таблица сквозных правил, строка «1 | Права §6»),
  без второго механизма.
- Тесты `backend/tests/modules/orders/test_sales_history.py`: случаи читаются из
  `frontend_vue/src/domain/salesHistory.cases.json` — те же числа, что у спеки задачи 3; у случаев
  с возвратом JSON несёт отгрузку, к которой Р5-2 приписал возврат, и сервер строит возврат с этой
  ссылкой — итоги обязаны совпасть. Плюс: арендатор Б не видит продаж арендатора А; роль без права —
  `marginPercent`/`stockCost` `null`, ключи есть; неизвестный и чужой `clientId` —
  `CLIENT_NOT_FOUND`; неизвестный `productId` — `CATALOG_PRODUCT_NOT_FOUND`; `days` = `0`, `3651`,
  `1.5` — `INVALID_HISTORY_DAYS`; `GET /api/orders/sales-history` не уходит в обработчик
  `/{order_id}`. Инверсия: убрать фильтр валюты — краснеет; убрать проверку клиента — краснеет тест
  `CLIENT_NOT_FOUND` (в журнал).
- Write-back: `Бэкенд:` в разделе `api/orders.md` — `файл:строка`.

Приёмка (`verify.md` «Бэкенд»): `cd backend && python3 -m unittest discover -s tests -t .`;
`python3 -c "from app.main import app; print('приложение импортируется')"`;
`python3 -c "from app.modules.orders.features.sales_history.action import router"`;
`alembic upgrade head`; `python3 -m alembic check` молчит; `/api/orders/sales-history` есть в
`app.openapi()['paths']`; `tests/test_module_boundaries.py` и `tests/test_tenant_scope.py` зелёные.
Линзы Б1–Б5, К1–К7.

### Задача 9 — e2e и финальный свип
Зависит от: 7 (и 8, если она сделана в этом прогоне).

Сначала прочитать `tests/e2e/admin/orders/orders.spec.ts` (отгрузка — тест `:1493`) и
`tests/e2e/helpers/` (`openAdminCard`, `SNAPSHOT_OPTIONS` — `visual.ts:47`). Новый файл
`tests/e2e/admin/orders/order-sales-history.spec.ts`:
- данные создаются тестом, а не берутся из сида (#15): заказ клиенту на товар, отгрузка; затем
  второй заказ тому же клиенту на тот же товар — в подсказке строки блок «этому клиенту» содержит
  номер первого заказа и его цену (ожидание — по пришедшим данным, #64);
- «взять цену» меняет цену строки и маржу; после Save и перечтения карточки цена та же (#68 — до
  нажатия цена другая, иначе утверждение устраивает бездействие);
- флаг `orderSalesHistory` выключен — значка нет (#66: в том же тесте при включённом — есть);
- карточка товара после отгрузки показывает среднюю с валютой заказа;
- снимок поповера по секции с `SNAPSHOT_OPTIONS` (#74).

**Инверсия на каждое утверждение** (Л9, #71) — в журнал.

Свип по `verify.md` до чистого (лимит 30): Л1–Л10 (+Б1–Б5, К1–К7, если была задача 8);
`npm run test:audit`; `npm run test:unit:coverage` (`salesHistory.ts` в отчёте); `npm run deadcode`
— `ShippedSalesView` и `avgSalePriceFor` исчезли, рост экспортов объяснён; `npm run audit`. E2E
**уровня 2**: правились `mocks/index.ts` и i18n — общий пол, полный набор дважды подряд на одном
дереве (`npx playwright test --reporter=line > run.txt 2>&1; echo "exit=$?"`, вердикт по коду и
строкам `failed`/`flaky`). Греп на остатки — по коду, где имена обязаны исчезнуть, а не по планам,
которые называют их нарочно (этот план, мастер-план, история аудитов в `api/products.md`):
`grep -rnE "avgSalePriceFor|ShippedSalesView|\bavgSalePrice\??:|\.avgSalePrice\b" frontend_vue/src --include=*.ts --include=*.vue | grep -v "say('"`
→ пусто (`say('…')` — текст находки 27 в `order-audit-avg-prices.spec.ts:179`, история, а не чтение
поля); по документам — грепы приёмки задачи 1 (форма ответа в `api/products.md`, С11, К3 п. 4).
Отчёт по форме `verify.md`. Мерж — человек.

---

## 5. Порядок и параллельность

| Задача | Зависит от | Можно параллельно с |
|---|---|---|
| 0 | — | — |
| 1 | 0 | — |
| 2 | 1 | — |
| 3 | 2 | 5 |
| 4 | 3 | 5 |
| 5 | 2 | 3, 4, 6 |
| 6 | 4 | 5 |
| 7 | 5, 6 | 8 |
| 8 | 3 + этап 2 (задачи 6, 13, 17, 22) + план товаров (С11, сужение `get_product_by_id`) | 6, 7 |
| 9 | 7 (+8) | — |

---

## 6. Фазы `create-page.md` → задачи

| Фаза | Где | Примечание |
|---|---|---|
| 0 контекст и чекпоинт | замер §1, задача 0 | предусловие «этап 1 слит» — машинное |
| 3a контракт | задача 1 | до типов — порядок `create-plan.md` |
| 1 типы | задачи 2, 3 | `avgSalePrices` — в задаче 3 вместе с читателями |
| 2 моки и регистрация | задачи 3, 4 | маршрут — литеральный, выше карточки заказа (`mocks/index.ts:729`, З12); `/translated`-вариант (как у списка, `:663`) не нужен — имён каталога в ответе нет |
| 3b сервис | задача 4 | write-back и снятие «спроектировано» — там же |
| 4 композаблы | задача 6 | quick-read: подсказка только читает; запись — путь `editLine` (clean-slate карточки не меняется) |
| 5 i18n | задачи 5, 6; паритет RU = EN = LT — задача 9 (Л2) | |
| 6–7 разметка и привязки | задачи 6, 7 | страниц не добавляется — скелет страницы не нужен |
| 8 интеграция | флаг `orderSalesHistory` (задача 6) | роут, сайдбар, `ScreensPage` — **не нужны**: страниц нет |
| 9 проверка | задача 9 | |
| 10 Playwright | задача 9 | |

---

## 7. Чего этап не делает

- Отчёт «цены по клиентам» отдельной страницей аналитики — не назван.
- Рыночные индексы, цены конкурентов — не названы.
- Связь возврата с отгрузкой как поле — этап 2 (С8, П130); здесь только правило приписки (Р5-2).
- Колонки-копии средних цен товара на сервере (план бэкенда товаров, С11) и события, которые их двигают (этап 2, С12; П72). Этап **правит текст** С11 под список по валютам (задача 1, Р5-20) — без этой правки `GET /api/products` сервера разошёлся бы с контрактом задачи 1; реализует копию С11. Задача 8 читает только `avg_cost_price`.
- Импорт истории продаж — этап 4а; здесь только место подключения (Р5-16).

---

## 8. Вопросы владельцу

Блокирующих нет: всё, что понадобилось, решено в разделе 2 по П137. Неблокирующее, на просмотр:

1. Умолчания Р5-8 и Р5-12 — «последние 5 продаж клиенту без окна» и «всем за 90 дней» — взяты из
   слов заказчика Б («за 2–3 месяца») и обычной практики ERP. Окно — настройка; число 5 — нет.
   Нужно ли и его вынести в настройки?
2. Р5-17 кладёт историю цен в домен заказов (`/api/orders/sales-history`), чтобы не делать
   исключения из П72: факты продажи — данные заказов, и сводка по ним при чтении — это П68. Если
   нужен путь от товара (`/api/products/:id/sales-history`), это исключение из П72 решает только
   владелец. План от ответа не зависит: по умолчанию путь — заказов, и мастер-план (К3 п. 4)
   приводится к нему задачей 1 (Р5-22).
