# Orders

Заказ клиента: строки, услуги, склад, отгрузки, возвраты, счета, платежи, файлы и история.
**Тридцать три эндпоинта** — второй по величине домен проекта после `warehouse` (37) и первый по
сложности: половина эндпоинтов пишет, и каждая запись двигает либо склад, либо документы, либо
деньги.

Общие соглашения — [`00-conventions.md`](00-conventions.md), и здесь они не повторяются. Конверт
ответа и разбор ошибки — §1; коды ядра — §2; `PATCH` против `PUT` — §3; мультиарендность — §4;
заголовки — §5; права — §6; аудит-лог — §9; уведомления — §10; идемпотентность — §11;
`TranslatedString` — §12; пагинация и сортировка — §13; даты, деньги и валюта — §14; clean-slate
против quick-action — §15; файлы — §16; производные значения — §17; чем мок отличается от
обязанностей сервера — §18; непрозрачность `id` — §19.

Аудит, из которого написан файл:
[`roo_code/plans/api/audit/orders.md`](../../plans/api/audit/orders.md).
Находки про код: [`contract-sync-orders-bugs.md`](../../plans/bugs/contract-sync-orders-bugs.md).

## Где у этого домена уже лежит контракт, и почему он остаётся на месте

У `orders` есть **свой** документ, написанный раньше этого сведения:
[`roo_code/plans/orders/orders-backend-contract.md`](../../plans/orders/orders-backend-contract.md),
498 строк, восемь разделов. Ниже он называется **контрактом домена** и цитируется как `§N`.

Он не поглощён и не переписан сюда, и на то две причины.

1. **Его §6 читает машина.** `frontend_vue/src/services/mocks/order-audit-contract-conformance.spec.ts:43-48`
   открывает файл через `readFileSync`, режет по заголовку `## 6. Коды ошибок` и сверяет три
   множества: коды, которые мок действительно бросает, коды, названные в §6, и коды, у которых
   есть сообщение человеку (`orderLineEdits.ts`, таблица `ERROR_KEYS`). Перенести каталог сюда
   значит либо сломать спеку, либо завести **второй экземпляр** каталога — а расхождение двух
   экземпляров одного правила и есть тот дефект, который она ловит.
2. **Он объясняет, а не только перечисляет.** §7 (деньги и округление), §7.1 (валюта как подпись,
   а не множитель), §7.2 (средние цены товара) — это рассуждения, у которых нет места в разделе
   эндпоинта.

Поэтому **каталог кодов ошибок домена — §6 контракта домена**, и ниже он не дублируется: у
каждого эндпоинта перечислены его коды с `файл:строка` броска, а смысл и статус кода — там.
Разделение обязанностей: этот файл отвечает на вопрос «какие эндпоинты и какие у них формы»,
контракт домена — на вопрос «по каким правилам считаются деньги и что означает каждый код».

**Контракт домена сам объявляет мок старшим** (`roo_code/plans/orders/orders-backend-contract.md:5`:
«Если что-то здесь расходится с моком — прав мок»), поэтому там, где он разошёлся с кодом, ниже
стоит расхождение, а не пересказ. Таких мест **три**, и все три названы в «Чего в домене нет».

## Источник истины — мок и клиент

**Модуля бэкенда у домена нет.** `ls backend/app/modules/` даёт десять модулей — `auth`, `bcc`,
`billing`, `finance`, `notifications`, `products`, `services`, `settings`, `suppliers`,
`warehouse`, — среди них `orders` отсутствует. Таблицы заказа, строки заказа, отгрузки, счёта и
платежа на схеме нет ни одной. Значит по всем тридцати трём эндпоинтам источник истины — второй
уровень старшинства, мок плюс клиент.

**В прежнем монолите раздела у домена нет ни одного.**
`grep -c "^### .*api/orders" roo_code/roo-context/03-api-contract.md` → `0`; путь встречается там
шесть раз, и все шесть — проза внутри чужих разделов. Поэтому «Чего в домене нет» ниже фиксирует
расхождения с **контрактом домена**, а не с монолитом: утверждений монолита о заказе не
существует.

**Метка `Статус: спроектировано` домену не подходит:** все тридцать три эндпоинта зовёт живой
клиент.

## Три сквозных механизма — здесь один раз, дальше по ссылке

**Версия заказа.** У заказа есть `version` (`types/order.ts:591`); сервер поднимает её на каждой
принятой записи (`bumpVersion`, `mocks/orders.ts:2014-2017`), клиент возвращает ту, которую видел,
и отставшая отклоняется **без единой записи** (`assertVersion`, `:1938-1941`;
`ORDER_VERSION_CONFLICT`, `:1940`). У запроса с телом версия едет **полем** `version`
(`withVersion`, `composables/useOrderCard.ts:226-228`), у `DELETE` — **заголовком** `If-Match`
(`services/ordersService.ts:41-43`), который мок разбирает (`ifMatchVersion`,
`mocks/index.ts:1435-1440`, применение `:1441`). `undefined` означает «клиент версии не читал» и
проверку **не включает** (`mocks/orders.ts:2001`). Ниже это не повторяется: где написано «версия —
полем» или «версия — `If-Match`», имеется в виду ровно этот механизм.

**Идемпотентность.** `Idempotency-Key` шлют **четыре** POST — отгрузка, платёж, возврат
(`services/ordersService.ts:312`, `:369`, `:403`) и отмена отгрузки (`cancelOrderShipment`); мок
кеширует ответ по ключу (`withIdempotency`, `mocks/index.ts:262-270`, применение `:1043-1070`).
Остальные заголовка не шлют:
`grep -c "Idempotency" frontend_vue/src/services/ordersService.ts` → `5` (импорт плюс четыре вызова).

**Конверт.** Мок отдаёт голое значение (`delay(...)`, `mocks/index.ts:256-258`), живой клиент
разворачивает `ApiResponse<T>` (`services/api.ts:128-138`). Формы ответа ниже записаны так, как их
обязан прислать сервер, — **в конверте**.

---

## Заказ

### GET /api/orders

Список заказов. Единственный эндпоинт домена, у которого есть проверка запроса **до** чтения
первой строки.

Реализация: `services/ordersService.ts:57` (`getOrders`) · мок `mocks/index.ts:546` →
`mocks/orders.ts:1525` (`mockGetOrders`)
Бэкенд: **не реализован**.

**Запрос — девять query-параметров:** `search`, `status`, `clientId`, `dateFrom`, `dateTo`,
`sortBy`, `sortDir` из `OrderFilters` (`types/order.ts:662-670`) плюс `page`, `pageSize`
(`services/ordersService.ts:61-65`); разбор — `mocks/index.ts:547-560`. Поиск идёт по номеру
заказа и имени клиента (`mocks/orders.ts:1558`); `status: 'all'` означает «без фильтра»
(`:1508-1511`); обе границы дат — **дни включительно**, сравниваются срезом `createdAt.slice(0, 10)`
(`:1523`, `:1526`). Допустимых ключей сортировки восемь (`ORDER_SORT_KEYS`, `:1407-1418`), и
`orderNumber` сортируется **числом, а не строкой** (`:1541` → `services/documentNumbers.ts`).

**Ответ** — `ApiResponse<PaginatedResponse<OrderListItem>>` (`types/api.ts:8-14`,
`types/order.ts:18-39`). `totalPages` производный (`mocks/orders.ts:1616`), `shippedPercent`
считается при чтении и **в деньгах**, а не в количествах (`:1497` → `shippedPercentOf`,
`:235-240`) — количества разных единиц не складываются.

Ошибки: `UNKNOWN_SORT_KEY` (`mocks/orders.ts:1498`), `UNKNOWN_SORT_DIRECTION` (`:1498`),
`INVALID_DATE_FILTER` (`:1453`), `INVALID_PAGE` — и для `page`, и для `pageSize` (`:1465`). Все
четыре в `validateListRequest` (`:1437-1469`, вызов `:1484`).

**Фильтр `status` — единственный из семи, который не проверяется.** Остальные шесть отвергаются
на входе, а неизвестный статус просто отфильтровывает всё (`mocks/orders.ts:1562-1565`) и
отвечает пустым списком — ровно то, что §4.1 контракта домена запрещает для остальных
параметров (`orders-backend-contract.md:134`). Тип это допускает: `status: string`, а не
перечисление (`types/order.ts:664`). **Сервер обязан отвергать неизвестный статус**
`VALIDATION_ERROR`, иначе опечатка в фильтре неотличима от «заказов нет».

Save-режим: только чтение, четыре вызывающих — список заказов (`composables/useOrders.ts:33`),
дашборд CRM (`composables/useSalesCrmDashboard.ts:32`, пять свежих), карточка клиента
(`composables/useClientCard.ts:179-190`, страницами до `total`), список клиентов
(`views/admin/clients/ClientsListPage.vue:105-116`, `pageSize: 1` ради одного `total`).

**Без явного `sortBy` список сортируется по `createdAt` вниз** (`mocks/orders.ts:1588-1603`) — это
умолчание, а не порядок хранилища; у соседнего домена то же место отдаёт сырой порядок, и два
списка, ведущих себя по-разному без параметра, — два разных API.

---

### POST /api/orders

Создание пустого заказа. Единственная мутация домена **без** версии: заказа ещё нет.

Реализация: `services/ordersService.ts:72` (`createOrder`) · мок `mocks/index.ts:989` →
`mocks/orders.ts:1660` (`mockCreateOrder`)
Бэкенд: **не реализован**.

**Запрос** — `{ clientId, documentType, currency? }` (`services/ordersService.ts:72-77`). Ветка
мока типизирует тело только двумя первыми полями (`mocks/index.ts:991`), но до реализации третье
доезжает: она читает `data.currency` (`mocks/orders.ts:1692`).

**Ответ** — `ApiResponse<Order>`: пустой заказ со `status: 'new'` (`mocks/orders.ts:1684`),
`version: 1` (`:1670`) и одной записью истории «Заказ создан» (`:1662`), автор которой —
переводимая строка «Система», а не пользователь (`:1660`).

Ошибки: `CLIENT_NOT_FOUND` (`mocks/orders.ts:1667`).

**Решение владельца, ещё не в коде:** `clientId` может быть `null` — черновик без клиента
([П135](../../plans/api/audit/00-решения-владельца.md#p-135)). Тогда снимок реквизитов снимается
при назначении клиента, а вывод заказа из `new` без клиента отклоняется.

**Реквизиты клиента замораживаются снимком.** Имя, код НДС, адрес и условия оплаты копируются из
карточки клиента в заказ (`mocks/orders.ts:1679-1682`, причина — `types/order.ts:483-491`):
документ обязан помнить, кому он был выставлен, а не показывать сегодняшние реквизиты.

**Три умолчания из четырёх взяты литералами, и это находка, а не решение.** Маржа приходит из
настроек арендатора (`mocks/orders.ts:1687`), а скидка (`:1685`), ставка НДС (`:1688`) и валюта
(`:1638`) стоят литералами `0`, `21` и `'EUR'` — при том что настройки владеют всеми тремя
(`defaultDiscountPercent`, `vatRate`, `defaultCurrency`, `types/settings.ts:15-18`, сид
`mocks/settings.ts:55-58`), а функция «взять базовую валюту» в домене уже есть и здесь не зовётся
(`baseCurrencyOf`, `services/orderLines.ts:167-175`). Цена расхождения измерима на месте: страница
создания считает превью итога по `settings.constants.vatRate`
(`composables/useOrderCreate.ts:365`) и подставляет `settings.constants.defaultCurrency` в форму
(`:43`), а сервер запишет `21` и `'EUR'`. **Сервер обязан брать все четыре из настроек арендатора.**

Save-режим: quick-action страницы создания — один POST, затем `PATCH` заметок, затем по запросу на
строку, услугу и файл, и в конце `GET /orders/:id`
(`composables/useOrderCreate.ts:423-481`).

---

### GET /api/orders/:id

Карточка заказа целиком.

Реализация: `services/ordersService.ts:68` (`getOrder`) · мок `mocks/index.ts:612` →
`mocks/orders.ts:1653` (`mockGetOrder`)
Бэкенд: **не реализован**.

**Запрос** — только сегмент пути, параметров нет.

**Ответ** — `ApiResponse<Order>` (`types/order.ts:476-592`): со строками, услугами, отгрузками,
возвратами, счетами, платежами, файлами и историей внутри. Плюс **`costTopUp`** — лестница «что
полка даст каждой товарной строке следующим», собираемая при каждом чтении и никогда не хранимая
(`mocks/orders.ts:1427` → `topUpLadder`, `:3126`; тип и причина — `types/order.ts:539-573`).
Ключ — id строки, и держать её **на самой строке нельзя**: строку сравнивают полем к полю между
локально применённой правкой и сохранённой, а величина, зависящая от полки, развела бы их по
причине, к правке не относящейся. Отсутствующая запись означает «от склада ответа нет», и клиент
тогда себестоимость не трогает.

**Ответ никогда не содержит внутренней бухгалтерии сервера.** `publicOrder` вырезает все поля,
начинающиеся с `_` (`mocks/orders.ts:1423-1426`) — семь счётчиков и три поля подготовки сценариев
(`:139-168`). Это не деталь мока: схема, снятая с такого ответа без вырезания, получила бы
колонки `_nextLineSeq` и `_pendingShipments`.

Ошибки: **ни одной.** `mockGetOrder` отдаёт `undefined` на неизвестный id
(`mocks/orders.ts:1659-1661`), тогда как остальные девять чтений домена бросают `ORDER_NOT_FOUND`
(`:1772`, `:2813`, `:3239`, `:3628`, `:3637`, `:3941`, `:4025`). **Сервер обязан отвечать
`ORDER_NOT_FOUND`** — БАГ-01.

**По праву `seeCost` этот ответ режет ровно одно:** записи истории с `sensitive: 'cost'`
(`mocks/orders.ts:1438-1440`, право — `maySeeCost`, `:1442-1445`). `unitCost`, `costSource`,
`allocations` и `marginPercent` отдаются всем, и §5 контракта домена называет это занавеской, а не
правом, и объясняет, почему вторую половину пока нельзя включить
(`orders-backend-contract.md:414-421`).

Save-режим: только чтение; перечитывается после каждой quick-action карточки
(`composables/useOrderCard.ts:390`).

---

### PATCH /api/orders/:id

Правка полей заказа. Merge-patch по белому списку.

Реализация: `services/ordersService.ts:80` (`patchOrder`) · мок `mocks/index.ts:1305` →
`mocks/orders.ts:1745` (`mockPatchOrder`)
Бэкенд: **не реализован**.

**Запрос** — только поля, которыми владеет админ, плюс `version`. Клиент шлёт **семь**:
`notes`, `documentType`, `currency`, `vatMode`, `vatPercent`, `defaultMarginPercent`,
`defaultDiscountPercent` (список — `SAVABLE_FIELDS` в `composables/useOrderCard.ts`, тело
собирает `saveFormFields` там же). Мок принимает те же семь по белому списку —
`mockPatchOrder`. Подпись клиента при этом `Partial<Order>`
(`services/ordersService.ts:80`) — типом разрешено прислать что угодно из заказа, поэтому
**белый список на сервере обязателен**: всё лишнее отбрасывается молча, а не записывается.

`clientPaymentTermsDays` этот эндпоинт **не принимает** — снимок условий клиента заморожен при
создании. Сегодня правило держится отсутствием строки в белом списке, а не проверкой.

**`totalWeight` в теле не принимается (решение Р10).** Вес заказа — производное: сумма весов тех строк, чья мера знает килограммы. Считает его общая `weightOfLines` (`services/orderLines.ts`), зовёт — `recalcOrder`. Присланный в теле вес мок не читает вовсе, ровно как `totalAmount` и `totalVat`; отдельного кода отказа на него нет и заводить его не нужно — белый список молча отбрасывает лишнее. Строки, чья мера килограммов не знает, в сумму не входят и нулём не подставляются: их считает та же функция, а карточка показывает рядом «без веса: N».

**Ответ** — `ApiResponse<Order>` целиком, включая пересчитанные производные: их производит
`recalcOrder`, а версию поднимает `bumpVersion` — оба зовутся в конце `mockPatchOrder`.

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:1752`), `ORDER_VERSION_CONFLICT` (`:1750`),
`NUMBER_NOT_FINITE` по пяти числовым полям (`requireFiniteNumbers`), плюс инварианты пересчёта —
`INVALID_LINE`, `DUPLICATE_LINE_ID` (`:191`), `ALLOCATION_EXCEEDS_QUANTITY` (`:200`),
`INVALID_VAT_RATE`. Последние §6 контракта домена помечает **внутренними**: наружу выставлять
нельзя (`orders-backend-contract.md:461`).

**Смена `currency` числа не пересчитывает** (`mocks/orders.ts:1764`). Это решение, а не упущение —
§7.1 контракта домена: валюта в проекте это подпись к числу, а не множитель, курса нет нигде.
Ни кода ошибки, ни предупреждения смену не сопровождает.

Save-режим: clean-slate, **шаг 1** сохранения карточки — поля уходят первыми, потому что правки
строк ниже читаются против умолчаний заказа (`composables/useOrderCard.ts:296-309`, порядок
объяснён `:422-427`).

---

### DELETE /api/orders/:id

Реализация: `services/ordersService.ts:112` (`deleteOrder`) · мок `mocks/index.ts:1592` →
`mocks/orders.ts:2113` (`mockDeleteOrder`)
Бэкенд: **не реализован**.

**Запрос** — тела нет; версия — заголовком `If-Match` (`services/ordersService.ts:112-113`).

**Ответ** — `ApiResponse<void>` (`services/ordersService.ts:112`, мок `mocks/index.ts:1595`).

Ошибки: `ORDER_HAS_INVOICE` (`mocks/orders.ts:2123`), `ORDER_HAS_SHIPMENT` (`:2122`),
`ORDER_HAS_PAYMENT` (`:2065`), `ORDER_VERSION_CONFLICT` (`:2060`). `ORDER_NOT_FOUND`
**не бросается**: неизвестный id — молчаливый выход (`:2058`), тогда как соседние удаления домена
бросают `*_NOT_FOUND` (`:2356`, `:2446`, `:2479`, `:2530`). **Сервер обязан отвечать
`ORDER_NOT_FOUND`** — БАГ-02.

**Удаление уносит за собой два чужих следа:** резервы (`releaseOrder`, `mocks/orders.ts:2131`) и
записи дефицита (`clearShortages`, `:2074`). В таблице §4.1 контракта домена этих эффектов нет
(`orders-backend-contract.md:125`), они названы только прозой §4.2 (`:204`).

Save-режим: quick-action, два вызывающих — список (`composables/useOrders.ts:46`, **без версии**)
и карточка (`composables/useOrderCard.ts:583`, `atVersion()`). Удаление из списка версии не шлёт,
при том что §3 требует её «на каждой мутации» (`orders-backend-contract.md:105`) — БАГ-03.

---

### PATCH /api/orders/:id/status

Смена статуса. Записывающая половина двухшаговой операции: сначала читается план (`GET
/status-plan`), потом пишется статус.

Реализация: `services/ordersService.ts:99` (`patchOrderStatus`) · мок `mocks/index.ts:1274` →
`mocks/orders.ts:1855` (`mockPatchOrderStatus`)
Бэкенд: **не реализован**.

**Запрос** — `{ status, version }` (`services/ordersService.ts:99-105`, разбор
`mocks/index.ts:1275-1280`). Допустимых значений пятнадцать (`ORDER_STATUSES`,
`domain/orderStatus.ts:15-31`).

**Ответ** — `ApiResponse<Order>` целиком (`mocks/orders.ts:1900`).

Ошибки: `UNKNOWN_ORDER_STATUS` — **до** проверки версии, потому что нераспознанный статус не
стоит арбитража (`mocks/orders.ts:1868`, объяснение `:1858-1864`), `ORDER_NOT_FOUND` (`:1859`),
`ORDER_VERSION_CONFLICT` (`:1807`), `STATUS_BLOCKED_BY_STOCK` (`:1819`), плюс всё, что может
бросить вложенная отгрузка (`:1820`).

**Эта мутация поднимает версию больше одного раза.** `mockCreateShipment`
(`mocks/orders.ts:1882`) и `mockReserveOrder` (`:1882`) сами зовут `bumpVersion` (`:3768`,
`:3928`), и следом шагает сам статус (`:1826`) — §3 «одна принятая запись — один шаг»
(`orders-backend-contract.md:109`) здесь нарушено на два-три шага. Карточку это не ломает только
потому, что она перечитывает заказ целиком (`composables/useOrderCard.ts:675`). **Сервер обязан
сделать всю смену статуса одной транзакцией с одним шагом версии** — БАГ-06.

Save-режим: quick-action, двухшаговый; перед вызовом карточка обязана сбросить несохранённое
(`flushBeforeReload`, `composables/useOrderCard.ts:670`).

---

### GET /api/orders/:id/status-plan

Что смена статуса сделает со складом — до того, как её примут.

Реализация: `services/ordersService.ts:92` (`planOrderStatus`) · мок `mocks/index.ts:564` →
`mocks/orders.ts:1824` (`mockPlanStatusTransition`)
Бэкенд: **не реализован**.

**Запрос** — сегмент пути плюс обязательный query-параметр `status`
(`services/ordersService.ts:92-97`); мок подставляет `'new'`, если параметр не пришёл
(`mocks/index.ts:567-570`).

**Ответ** — `ApiResponse<StatusTransitionPlan>`: `{ status, reserves, writesOff, lines[],
shortages[] }` (`types/order.ts:314-321`, сборка — `mocks/orders.ts:1840-1852`).
`reserves`/`writesOff` берутся из справочника статусов домена `settings` по соглашению об имени
`st-<status>` (`:1733-1740`, применение `:1780`); `writesOff` дополнительно гасится, когда
отгружать нечего (`:1782`); недостача едет полем ответа (`:1789`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:1834`). **Неизвестный статус здесь не отвергается:**
`isOrderStatus` проверяется только на записи (`:1806`), а план по несуществующему `st-<опечатка>`
вернёт «не резервирует, не списывает» (`:1736-1739`). Сервер обязан отвергать его и здесь.

**Мост между перечислением статусов и справочником держится на имени и на входе не проверяется.**
Настройки хранят пятнадцать записей `st-<имя>` (`mocks/settings.ts:212-350`), фронт хранит те же
пятнадцать имён константой (`domain/orderStatus.ts:15-31`), а `statusRules` соединяет их
конкатенацией `` `st-${status}` `` (`mocks/orders.ts:1785`). Статус, заведённый через настройки,
получает id `st-<N>` (`mocks/settings.ts:660`) — такого имени в перечислении нет, `isOrderStatus`
его отвергнет, а `statusRules` не найдёт никогда.

**Под моком весь этот путь мёртв:** `grep -c "reserveOnTransition: true" frontend_vue/src/services/mocks/settings.ts`
→ `0`, `writeOffOnTransition: true` → `0` при пятнадцати записях, то есть ни один статус не
резервирует и не списывает, и §4.5 «смена статуса — это рабочий процесс отгрузки»
(`orders-backend-contract.md:259`) под моком не проверяется ничем — БАГ-05.

Save-режим: только чтение, но читается **перед** записью
(`composables/useOrderCard.ts:615`, применение `:673`).

---

## Строки заказа

### POST /api/orders/:id/items

Реализация: `services/ordersService.ts:121` (`addOrderItem`) · мок `mocks/index.ts:1086` →
`mocks/orders.ts:2140` (`mockAddOrderItem`)
Бэкенд: **не реализован**.

**Запрос** — `{ productId, quantity, unit, unitPrice, marginPercent?, discountPercent?,
batchPicks?, offcutIds?, version? }` (`addOrderItem`, `services/ordersService.ts`).

**Выбор партии — `batchPicks?: BatchPick[]`; поля `batchId` в запросе нет.** Обрезки и партии выбираются вместе, и порядок покрытия — обрезки, партии, FIFO: выбранные доли раскладки помечаются `pinned: true`, остальное добирает FIFO и получает `pinned: false`. `BatchPick` — пара `{ batchId, quantity }`, количество **в единице партии**, не строки: в единицу строки его переводит сервер одной границей `fromWarehouseQuantity` на снимке меры (`Р4`, `Р9`), а цену за единицу строки даёт `priceIn` из доменного модуля. Свободное на партии берётся у того же списка предложений (`GET /api/warehouse/batches/offers`), а не считается второй формулой. Отказы названы поимённо: `BATCH_PICK_NOT_FOUND`, `BATCH_PRODUCT_MISMATCH`, `BATCH_PICK_EXCEEDS_FREE`, `BATCH_PICKS_EXCEED_QUANTITY`. Прежний код `OFFCUTS_WITH_BATCH` удалён вместе с полем `batchId`.

**`unit` проверяется, а не принимается как есть.** На входе сервер обязан сверить его со справочником единиц настроек (`UNIT_NOT_IN_CATALOG`) и с мерой товара — пересчёт в эту единицу должен существовать (`UNIT_NOT_CONVERTIBLE`); штучный товар принимает только целые количества (`QUANTITY_NOT_WHOLE`). Сегодня клиент присылает строку, и обратное преобразование в id справочника делается только при записи дефицита — то есть сервер узнаёт о единице тогда, когда уже поздно.

**`unitPrice` — за `unit`, а не за единицу цены товара.** Деньги строки живут в её единице (решение Р1); цена в единице цены товара (€/кг, €/т) выводится из неё, и это подпись, а не второе хранимое число. Поэтому у строки появилось поле `priceUomId` — снимок `product.priceUomId ?? product.saleUomId` на момент создания.

**Себестоимости в теле нет и быть не может:** её читает сервер со склада —
`mocks/orders.ts:2405` → `coverFromStock`, а присланная отвергается вместе с проверкой права
(`refuseStatedCost`, `:2024`, вызов `:2238`). `offcutIds` — **единственный** способ назвать обрезок: в
автоматический FIFO куски не попадают (`services/ordersService.ts:131-137`, разбор
`mocks/orders.ts:2327`).

**Ответ** — `ApiResponse<OrderItem>`: строка целиком с раскладкой по партиям
(`mocks/orders.ts:2465`).

**Этап 1 добавляет к строке три поля, о которых сегодня ответ молчит:** `measure` — снимок меры товара (`LineMeasure` из домена `domain/measure.ts`: `baseUomId`, `perBase`, `source`), `priceUomId` — единица цены строки, и `pinned` у каждой доли `allocations` — `true` у того, что выбрано человеком, `false` у добранного FIFO. `measure` заменяет `weightPerUnitKg`, которого в форме строки больше нет: правка карточки товара не имеет права менять уже выписанный документ.

Ошибки: `ORDER_NOT_FOUND`, `ORDER_VERSION_CONFLICT`, `NUMBER_NOT_FINITE`, `ZERO_QUANTITY`,
`UNIT_NOT_IN_CATALOG`, `UNIT_NOT_CONVERTIBLE`, `QUANTITY_NOT_WHOLE`, `FORBIDDEN_MANUALCOST` и
`MANUAL_COST_REASON_REQUIRED` (`refuseStatedCost`), `CATALOG_PRODUCT_NOT_FOUND`,
`OFFCUTS_EXCEED_QUANTITY`, `BATCH_PICK_NOT_FOUND`, `BATCH_PRODUCT_MISMATCH`,
`BATCH_PICK_EXCEEDS_FREE`, `BATCH_PICKS_EXCEED_QUANTITY`, плюс **четыре кода чужого домена**,
которые бросает разбор выбранных кусков (`mockOffcutAllocations`, `mocks/warehouse.ts`):
`OFFCUT_NOT_FOUND`, `OFFCUT_PRODUCT_MISMATCH`, `OFFCUT_NOT_AVAILABLE`,
`OFFCUT_SIZE_NOT_EXPRESSIBLE`.

Три правила формы, каждое — задание серверу:

- **`unit` приходит строкой и на входе не проверяется ничем** (`services/ordersService.ts:126`);
  обратное преобразование в id справочника делает мок — `uomIdFromOrderLineUnit` в
  `mocks/orders.ts`, в том числе при записи дефицита (`syncShortages`). Сервер обязан
  проверять его по справочнику;
- **имя товара — снимок на языке каталога, а не читателя** (`CATALOGUE_LANGUAGE = 'en'`,
  `mocks/orders.ts:392`, применение `:2312`): документ обязан читаться одинаково у всех;
- **`receivedCurrency` строки — базовая валюта арендатора, а не валюта товара**
  (`mocks/orders.ts:2443` → `baseCurrencyOf`), §7.1 контракта домена.

Save-режим: clean-slate, **шаг 2** — новые строки уходят раньше своих правок, чтобы правке было на
что лечь (`composables/useOrderCard.ts:445-465`); `discountPercent` шлётся **явно**, иначе сервер
подставил бы своё умолчание и строка изменилась бы под админом (`:447-449`). Второй вызывающий —
создание заказа (`composables/useOrderCreate.ts:444-455`).

---

### PATCH /api/orders/:id/items/:id

Правка одной строки. **Одна правка за раз**, и порядок правок решает результат.

Реализация: `services/ordersService.ts:153` (`updateOrderItem`) · мок `mocks/index.ts:1294` →
`mocks/orders.ts:2477` (`mockUpdateOrderItem`)
Бэкенд: **не реализован**.

**Запрос** — `LineEditPayload` = `LineEditDelta & LineEditEnvelope` (`services/ordersService.ts:32`,
`services/orderLineEdits.ts:66-69`, `types/order.ts:601-618`). Карточка шлёт по запросу на правку в
том порядке, в каком их сделал человек (`composables/useOrderCard.ts:484-499`). Тело строится
только через `lineEditDelta` (`services/orderLineEdits.ts`), обратный разбор — `deltaToOps` там же,
в фиксированном порядке «**единица** → количество → **выбор партий** → сброс цены → наценка →
скидка → ручная цена → сумма строки → себестоимость»: единица стоит перед количеством, потому что
количество в теле выражено уже в новой единице, а выбор партий — после него, потому что сколько
выбранных долей поместится в строку, решает количество.

**`resetPrice` обязан нести `defaultDiscountPercent`** — число момента нажатия, а не момента
чтения (`types/order.ts:601-615`, отправка `composables/useOrderCard.ts:494`, применение
`mocks/orders.ts:2076-2077`).

**Ответ** — `ApiResponse<OrderItem>`: строка целиком (`types/order.ts:98-190`;
`mocks/orders.ts:2557`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:2471`), `ORDER_VERSION_CONFLICT` (`:2469`),
`ORDER_ITEM_NOT_FOUND` (`:2226`), `NUMBER_NOT_FINITE` по девяти полям (`validateLineEdit`,
`:2019-2038`), `ALLOCATIONS_NOT_ACCEPTED` (`:2037`), `FORBIDDEN_MANUALCOST` (`requireRight`,
`:2237` → `:1858`), `MANUAL_COST_REASON_REQUIRED` (`services/orderLineEdits.ts:158`),
`RESET_COST_NOT_SUPPORTED` (`:112`), `COST_FROZEN_BY_SHIPMENT` (`:114`), `NO_STOCK_COST` (`:119`),
`QUANTITY_SPLITS_OFFCUT` (`:159`), четыре отказа смены единицы — `UNIT_NOT_IN_CATALOG` (сверка
единицы тела со справочником `mockGetSettings().uoms`, её делает сам `mockUpdateOrderItem`:
справочник арендатора есть только у сервера), `UNIT_CHANGE_AFTER_SHIPMENT` (сторож
`line.shippedQuantity > 0` в `unitChangeRefusal`, `services/orderLineEdits.ts`),
`UNIT_NOT_CONVERTIBLE` (сторож `convertibleUnits` там же) и `QUANTITY_NOT_WHOLE` (сторож
`wholeInPieces` там же), плюс отказы арифметики из `domain/orderPricing.ts` —
`PRICE_FROZEN_BY_SHIPMENT` (`:216`), `LINE_FULLY_SHIPPED` (`:379`), `BELOW_SHIPPED_QUANTITY`
(`:388`), `DISCOUNT_OUT_OF_RANGE`, `MARGIN_OUT_OF_RANGE`, `NEGATIVE_PRICE`, `NEGATIVE_COST`,
`NEGATIVE_QUANTITY`, `ZERO_QUANTITY`, `NO_COST_TO_MARK_UP`.

И четыре отказа выбора партии, каждый со своим сторожем и каждый назван отдельно:

- `BATCH_PICK_NOT_FOUND` — партии нет на складе вовсе (сторож `batchById` в `resolveBatchPicks`,
  `services/mocks/orders.ts`) либо партия есть, но этой строке её не предлагают (сторож `offerOf`
  в `batchPickShares`, `services/orderLines.ts`). Имя именно такое, а не `BATCH_NOT_FOUND`:
  короткое занято складом и целиком лежит внутри `SHIPMENT_BATCH_NOT_FOUND`;
- `BATCH_PRODUCT_MISMATCH` — партия принадлежит другому товару (сторож
  `batch.productId !== input.productId` в `resolveBatchPicks`, `services/mocks/orders.ts`: склад
  целиком есть только у сервера);
- `BATCH_PICK_EXCEEDS_FREE` — пик больше `offer.free` (сторож в `batchPickShares`,
  `services/orderLines.ts`; сравнение идёт в единице ПАРТИИ, к ней относятся оба числа);
- `BATCH_PICKS_EXCEED_QUANTITY` — сумма переведённых долей больше неотгруженного остатка строки
  (сторож `total > input.lineQuantity` в `batchPickShares`, `services/orderLines.ts`).

Коды те же, что у `POST /items`, и это не совпадение имён: разбор один, вызванный из двух мест.
Статусы тоже общие — 404 у первого, 422 у трёх остальных.

**Правка перечитывает себестоимость и переносит разницу в наценку, а не в цену**
(`topUpAllocation`, `mocks/orders.ts:2550` → `:3097-3122`): цена, названная человеком, не должна
меняться от того, что полка отдала другое. §4.2 контракта домена описывает это прозой
(`orders-backend-contract.md:192`), в таблице форм правки (`:147-155`) такого эффекта нет.

**Непрайсинговое поле тела здесь одно** — `productName`: `mockUpdateOrderItem` кладёт его в
строку как есть, и в таблице §4.2 оно не названо вовсе. `unit` тем же телом приходит, но полем
быть перестал — он разбирается в правку (см. ниже). `weightPerUnitKg` из кода ушёл совсем
(`grep -rn weightPerUnitKg frontend_vue/src` — пусто), и на бэкенде его не было никогда
(`grep -rn "weight_per" backend/` — пусто).

**Смена единицы — операция, и она уже в коде (этап 1, задача 5г).** `unit` перестал быть простым присваиванием: `deltaToOps` разбирает его в правку и ставит её ПЕРВОЙ, до количества — количество в теле выражено уже в новой единице. `applyLineEdit` пересчитывает одним снимком меры строки количество, себестоимость, хранимую цену, себестоимость, введённую руками, и обе величины каждой доли раскладки; сумма строки при этом остаётся прежней — проверяется до цента (`mocks/order-unit-change.spec.ts`). Действует правило «что ввели последним, то и держится» (решение Р2): разрешено, пока по строке ничего не отгружено (`UNIT_CHANGE_AFTER_SHIPMENT`), единица обязана быть в справочнике (`UNIT_NOT_IN_CATALOG`) и иметь пересчёт в мере строки (`UNIT_NOT_CONVERTIBLE`), штуки принимают только целые (`QUANTITY_NOT_WHOLE`). Якорь Р1 держится тем же пересчётом: цена за единицу цены товара (`OrderItem.priceUomId`), посчитанная `priceIn` от хранимого числа, после смены единицы та же, что до неё. `weightPerUnitKg` из тела ушёл вовсе — его место заняла `measure`, снятая при создании строки.

**`batchPicks: BatchPick[] | null` — второй новый ключ, и он тоже уже в коде (этап 1, задача 5г).** Массив означает «эти партии выбранными долями, остальное FIFO», `null` — «назад к чистому FIFO», отсутствие ключа — «выбора эта правка не касается». Раскладку пересобирает СЕРВЕР, тем же разбором пиков, которым пользуется `POST /items` (`resolveBatchPicks` в `services/mocks/orders.ts`), и выбранные доли получают `pinned: true`. Свободное спрашивается у предложений партий **с парой `orderId`/`lineId` этой строки** (`GET /api/warehouse/batches/offers`): собственное удержание правимой строки не чужой резерв, и без пары строка отказывала бы себе в партии, которую сама же держит. Порядок долей тот же, что при добавлении: обрезки, выбранные партии, FIFO; отгруженный префикс раскладки не переписывается вовсе, и выбор помещается в НЕотгруженный остаток строки. Себестоимость переезжает вслед за выбором, цена держится, разницу берёт наценка — то же правило, что у добора остатка.

Отказы называют причину поимённо, а не «не удалось сохранить»: партии нет (`BATCH_PICK_NOT_FOUND`), она от другого товара (`BATCH_PRODUCT_MISMATCH`), свободного меньше выбранного с учётом чужих резервов (`BATCH_PICK_EXCEEDS_FREE`), сумма выбора больше того, что строка готова принять (`BATCH_PICKS_EXCEED_QUANTITY`). Каждый проверяется ДО первой записи: отказ не оставляет ни изменённой раскладки, ни удержания, ни записи о дефиците, ни поднятой версии. Уменьшение количества режет сначала хвост FIFO и только потом выбранное с конца — иначе человек терял бы ровно то, что выбрал руками; держится это не отдельной веткой, а порядком долей: `splitAllocations` обрезает раскладку префиксом, а выбранное стоит перед очередью.

Клиент применяет ту же правку локально, до сохранения, но СВОИМ кодом: FIFO он не считает — остаток добирает с лестницы `order.costTopUp`, а цену и единицу выбранной партии берёт из `BatchOffer`. Два разных кода на один вопрос — место, где карточка и сервер могут разойтись, поэтому равенство утверждается спекой (`expectSameOnBothSides` в `services/orderLineEdits.spec.ts`), а не обещанием. Граница у этого равенства одна и она названа вслух: лестницы может не быть вовсе (строка, о которой сервер ещё не говорил) или в ней может не хватить ступенек — тогда превью показывает строку покрытой настолько, насколько клиент ЗНАЕТ, то есть с `costSource: 'estimate'`, и ответ сервера на сохранении его заменяет. Достраивать очередь по полке клиент не вправе: это была бы вторая FIFO.

Save-режим: clean-slate, **шаг 3** — очередь `pendingLineEdits` (`composables/useOrderCard.ts:484-499`);
та же функция `applyLineEdit` применяет правку локально до сохранения (`services/orderLineEdits.ts`),
поэтому «что видел» и «что сохранилось» не могут разойтись. Единственное исключение — `batchPicks`:
у мока его применяет не `applyLineEdit`, а сам сервер (см. выше), и равенство двух сторон держится
спекой, а не построением.

---

### DELETE /api/orders/:id/items/:id

Реализация: `services/ordersService.ts:177` (`deleteOrderItem`) · мок `mocks/index.ts:1562` →
`mocks/orders.ts:2637` (`mockDeleteOrderItem`)
Бэкенд: **не реализован**.

**Запрос** — тела нет; версия — `If-Match`.

**Ответ** — `ApiResponse<void>` (`services/ordersService.ts:181`; мок `mocks/index.ts:1569`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:2632`), `ORDER_ITEM_NOT_FOUND` (`:2632`),
`LINE_HAS_SHIPMENT` / `LINE_ON_INVOICE` (`assertDeletable`, `:2358` → `:2385`),
`ORDER_VERSION_CONFLICT` (`:2354`).

**Удаление снимает резерв** (`releaseLine`, `mocks/orders.ts:2643`) **и пересобирает дефицит**
(`syncShortages`, `:2367`) — §4.2 контракта домена называет оба эффекта прозой
(`orders-backend-contract.md:204`), а в таблице эндпоинтов (`:148`) их нет.

Save-режим: clean-slate, **шаг 4**, последний из правок строк
(`composables/useOrderCard.ts:513-517`); адресуется через `serverLineId`, потому что строку мог
создать предыдущий сорвавшийся Save (`:246-250`, `:507`).

---

### POST /api/orders/:id/items/:id/split

Отрезать от строки уехавшее количество.

Реализация: `services/ordersService.ts:260` (`splitOrderItem`) · мок `mocks/index.ts:1001` →
`mocks/orders.ts:3044` (`mockSplitOrderItem`)
Бэкенд: **не реализован**.

**Запрос** — `{ shippedQuantity, version }` (`services/ordersService.ts:260-266`).

**Ответ** — `ApiResponse<{ shipped: OrderItem; remainder: OrderItem }>`
(`services/ordersService.ts:265`; `mocks/orders.ts:3085`). Остаток получает новый id `oi-N` из
счётчика заказа (`:2789`), а нумерация строк пересобирается по позициям (`:2799`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:3052`), `ORDER_VERSION_CONFLICT` (`:3050`),
`ORDER_ITEM_NOT_FOUND` (`:2776`), `NUMBER_NOT_FINITE` (`:2777`), плюс `SPLIT_MUST_MATCH_SHIPPED` и
`INVALID_SPLIT_QUANTITY` из арифметики (`domain/orderPricing.ts`, вызов `mocks/orders.ts:3059`).

**Разделение не спрашивает про неделимый кусок**, в отличие от правки количества
(`QUANTITY_SPLITS_OFFCUT`, `services/orderLineEdits.ts:384`): `splitAllocations` режет разбивку по
количеству (`mocks/orders.ts:3061`). §6 контракта домена сам называет четыре места, где
неделимость обязана стоять, — добавление, правка количества, отгрузка, возврат
(`orders-backend-contract.md:439`), — а разделение среди них не названо — БАГ-08.

Save-режим: quick-action, вызывается ровно с `line.shippedQuantity`
(`composables/useOrderCard.ts:1585`).

---

### POST /api/orders/:id/items/:id/correct

Корректировка замороженной строки — цены или себестоимости, с обязательной причиной.

Реализация: `services/ordersService.ts:277` (`correctOrderLine`) · мок `mocks/index.ts:1014` →
`mocks/orders.ts:2890` (`mockCorrectOrderLine`)
Бэкенд: **не реализован**.

**Запрос** — `{ unitPrice?, unitCost?, reason, version? }`. `reason` обязателен и проверяется
**до** права, чтобы пользователь без права всё равно узнал, что ещё не так
(`mocks/orders.ts:2906`, объяснение `:2902`).

**Ответ** — `ApiResponse<OrderItem | OrderService>`: путь называет `items`, но корректируется и
услуга — сегмент ищется сначала среди строк, затем среди услуг
(`services/ordersService.ts:281`, `mocks/orders.ts:2898-2901`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:2896`), `ORDER_VERSION_CONFLICT` (`:2894`),
`ORDER_ITEM_NOT_FOUND` (`:2622`), `NUMBER_NOT_FINITE` (`:2623`), `CORRECTION_REASON_REQUIRED`
(`:2627`), `CORRECTION_NEEDS_CHANGE` (`:2629`), `FORBIDDEN_CORRECTION` (`:2631` → `:1858`),
`LINE_NOT_FROZEN` (`:2637`), `INVOICE_ALREADY_CORRECTED` (`:2686`).

**Операция целиком планируется до первой записи** — себестоимость, цена, проверка `validateLine`,
перечень затронутых документов и проверка «этот документ уже корректировали»
(`mocks/orders.ts:2927-2966`), и лишь потом пишет (`:2965-3007`). §4.2.1 контракта домена
требование формулирует и называет цену его нарушения (`orders-backend-contract.md:220`), но в семи
шагах самого §4.2.1 (`:187-193`) порядок «сначала весь план» не выражен.

**Каждая выпускаемая корректировка — отдельный вызов** `mockCreateInvoice`
(`mocks/orders.ts:3002`), то есть отдельный шаг версии — БАГ-06.

Save-режим: quick-action; перед вызовом сбрасывается всё несохранённое, после — полное
перечитывание и обновление панели отгрузок (`composables/useOrderCard.ts:1615-1619`).

---

### POST /api/orders/:id/allocate-total

Разложить заданный итог по строкам.

Реализация: `services/ordersService.ts:246` (`allocateOrderTotal`) · мок `mocks/index.ts:995` →
`mocks/orders.ts:2824` (`mockAllocateOrderTotal`)
Бэкенд: **не реализован**.

**Запрос** — `{ targetGross, version }`.

**Ответ** — `ApiResponse<{ order, requestedGross, achievedGross, rows[] }>`
(`services/ordersService.ts:250-255`, сборка `mocks/orders.ts:2860-2865`). **`achievedGross`
отличается от `requestedGross`**, потому что из-за центового округления НДС не любой итог
достижим, и сервер отвечает тем, что получилось (`:2540-2543`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:2836`), `ORDER_VERSION_CONFLICT` (`:2834`),
`NUMBER_NOT_FINITE` (`:2559`), `ALLOCATION_LINE_NOT_FOUND` (`:2575`), плюс из арифметики —
`BELOW_FROZEN_MINIMUM`, `NO_EDITABLE_LINES`, `ZERO_BASE_TOTAL`, `NEGATIVE_TARGET`
(`domain/orderPricing.ts`, вызов `mocks/orders.ts:2840-2845`). **Первые два фронт разбирает
подстрокой** в превью итога, то есть сервер обязан вернуть ровно эти строки
(`orders-backend-contract.md:463`).

**Раскладка трогает только строки, которые ещё можно править** — отгруженные не двигаются
(`orders-backend-contract.md:224`, `targetGross`); правило живёт в `allocateGrossTotal` доменного
слоя, а в самом эндпоинте проверки «есть ли что раскладывать» нет ни одной
(`mocks/orders.ts:2834-2857`).

Save-режим: quick-action; перед записью — превью тем же расчётом, затем запись и полное
перечитывание (`composables/useOrderCard.ts:1733-1735`).

---

## Услуги заказа

### POST /api/orders/:id/services

Реализация: `services/ordersService.ts:185` (`addOrderService`) · мок `mocks/index.ts:1096` →
`mocks/orders.ts:2669` (`mockAddOrderService`)
Бэкенд: **не реализован**.

**Запрос** — `{ serviceId, quantity, price?, discountPercent?, version? }`. **Себестоимость и имя
берутся из каталога услуг, а не от клиента** (`serviceEntry`, `mocks/orders.ts:394-405`, вызов
`:2415`), имя — на языке каталога (`:378`).

**Ответ** — `ApiResponse<OrderService>` (`types/order.ts:197-227`; `mocks/orders.ts:2710`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:2681`), `ORDER_VERSION_CONFLICT` (`:2679`),
`NUMBER_NOT_FINITE` (`:2404-2408`), `ZERO_QUANTITY` (`:2412`), `CATALOG_SERVICE_NOT_FOUND`
(`:376`) — имя кода выбрано так, чтобы **не быть подстрокой** `ORDER_SERVICE_NOT_FOUND`
(`:373-375`).

**Услуга рождается без `unit` и без валюты** — их у строки услуги нет вовсе
(`types/order.ts:197-227`), тогда как каталог хранит и то, и другое (`currencyId`, `uomId`). То
есть подпись цены услуги в заказе не воспроизводима, и §4.2 контракта домена этого не оговаривает.

Save-режим: clean-slate, **шаг 2**, сразу после товарных строк
(`composables/useOrderCard.ts:465-480`); второй вызывающий — создание заказа
(`composables/useOrderCreate.ts:462-469`).

---

### PATCH /api/orders/:id/services/:id

Тот же `LineEditPayload`, что у товарной строки, **с тремя отличиями** — и все три правила домена.

Реализация: `services/ordersService.ts:233` (`updateOrderService`) · мок `mocks/index.ts:1283` →
`mocks/orders.ts:2561` (`mockUpdateOrderService`)
Бэкенд: **не реализован**.

**Запрос** — `LineEditPayload`, но:

1. себестоимость приходит полем **`unitCost`**, а не `manualUnitCost`
   (`services/orderLineEdits.ts:437-440`, разбор `:505`);
2. **причина не требуется**: перекрывать нечего, складской себестоимости у услуги нет
   (`:80-86`, реализация `:94`, где ветка услуги выходит до проверки причины `:96`);
3. **`resetCost` для услуги запрещён вовсе** — `RESET_COST_NOT_SUPPORTED` (`:112`).

§4.2 контракта домена сводит услуги к строке «то же для услуг»
(`orders-backend-contract.md:151`); три отличия там не названы ни строкой.

**Ответ** — `ApiResponse<OrderService>` (`types/order.ts:197-227`; `mocks/orders.ts:2613`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:2567`), `ORDER_VERSION_CONFLICT` (`:2565`),
`ORDER_SERVICE_NOT_FOUND` (`:2291`), `NUMBER_NOT_FINITE` и `ALLOCATIONS_NOT_ACCEPTED`
(`validateLineEdit`, `:2294`), `FORBIDDEN_MANUALCOST` (`:2307`), плюс те же отказы арифметики.

Save-режим: clean-slate, тот же **шаг 3**, ветка `kind === 'service'`
(`composables/useOrderCard.ts:495-496`).

---

### DELETE /api/orders/:id/services/:id

Реализация: `services/ordersService.ts:199` (`deleteOrderService`) · мок `mocks/index.ts:1582` →
`mocks/orders.ts:2715` (`mockDeleteOrderService`)
Бэкенд: **не реализован**.

**Запрос** — тела нет; версия — `If-Match`. **Второй сегмент — id строки услуги** (`os-N`,
выдаётся при добавлении, `mocks/orders.ts:2697`), а не id услуги в каталоге: мок ищет
`order.services.findIndex((s) => s.id === serviceId)` (`:2460`). Параметр клиента при этом назван
`serviceId` (`services/ordersService.ts:201`), а §4.2 контракта домена пишет тот же сегмент как
`:lineId` (`orders-backend-contract.md:151`) — **два имени одного сегмента**.

**Ответ** — `ApiResponse<void>` (`services/ordersService.ts:203`; мок `mocks/index.ts:1589`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:2722`), `ORDER_SERVICE_NOT_FOUND` (`:2722`),
`LINE_ON_INVOICE` (`assertDeletable`, `:2447` → `:2385`), `ORDER_VERSION_CONFLICT` (`:2444`).
Второй код `assertDeletable`, `LINE_HAS_SHIPMENT`, здесь **недостижим по построению**: у услуги
`shippedQuantity` всегда `0` (`types/order.ts:215`, причина — `:194-196`), а ветку выбирает
именно он (`mocks/orders.ts:2664`).

Save-режим: clean-slate, `pendingServiceDeletions`, **шаг 4**
(`composables/useOrderCard.ts:519-523`).

---

## Склад: резерв и планы

### POST /api/orders/:id/reserve

Зарезервировать весь неотгруженный остаток.

Реализация: `services/ordersService.ts:383` (`reserveOrderStock`) · мок `mocks/index.ts:1071` →
`mocks/orders.ts:4308` (`mockReserveOrder`)
Бэкенд: **не реализован**.

**Запрос** — `{ version }` и больше ничего.

**Ответ** — `ApiResponse<StockReservation[]>`: **только вновь созданные** удержания
(`mocks/orders.ts:4422`), а не все резервы заказа. Повторный вызов на полностью зарезервированном
заказе вернёт пустой массив, и карточка именно так различает два случая в тосте
(`composables/useOrderCard.ts:908-910`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:4314`), `ORDER_VERSION_CONFLICT` (`:4312`).
**Нехватка отказом не является:** держится только то, что действительно свободно
(`computeAvailable`, `:3904`), остальное молча не держится.

**Удержание ставится по строке, а не по заказу**, и своё же удержание из доступного вычитается
через `exceptLine` (`mocks/orders.ts:4347-4349`, `:4377`; механизм —
`mocks/reservations.ts:56-69`) — иначе заказ конкурировал бы сам с собой. §4.4 контракта домена
это называет (`orders-backend-contract.md:234`), а формы ответа не описывает вовсе.

**Резерв рождает уведомление «склад готов», и только на переходе** (`mocks/orders.ts:4321`,
`:3929`) — обязанность, которой в контракте домена нет ни строки.

Save-режим: quick-action со сбросом несохранённого перед вызовом
(`composables/useOrderCard.ts:905-907`).

---

### GET /api/orders/:id/reservations

Реализация: `services/ordersService.ts:390` (`getOrderReservations`) · мок
`mocks/index.ts:607` → `mocks/orders.ts:266` (`mockGetReservations`)
Бэкенд: **не реализован**.

**Запрос** — только сегмент пути.

**Ответ** — `ApiResponse<StockReservation[]>`, и тип **складской, а не заказный**
(`types/warehouse.ts:712-721`, импорт — `services/ordersService.ts:44`). Хранилище резервов лежит
третьим модулем, до которого дотягиваются обе стороны (`mocks/reservations.ts:1-27`, причина —
`:1-23`).

Ошибки: **ни одной** — ветка мока зовёт `mockGetReservations({ orderId })`
(`mocks/index.ts:609`), а тот просто фильтрует хранилище (`mocks/reservations.ts:33-43`):
неизвестный заказ отвечает пустым массивом, а не `ORDER_NOT_FOUND`. **Сервер обязан отвечать
отказом.**

Save-режим: только чтение. **Вызывающего в интерфейсе нет:**
`grep -rn "getOrderReservations" frontend_vue/src` даёт объявление и четыре спеки.

---

### GET /api/orders/:id/ship-plan

Что можно отгрузить прямо сейчас.

Реализация: `services/ordersService.ts:286` (`planOrderShipment`) · мок `mocks/index.ts:575` →
`mocks/orders.ts:3611` (`mockPlanOrderShipment`)
Бэкенд: **не реализован**.

**Запрос** — только сегмент пути.

**Ответ** — `ApiResponse<ShippableLine[]>`: `{ lineId, productName, unit, remaining, shippable,
wholePieces }` (`types/order.ts:276-296`). **`shippable` берётся у самого планировщика**
(`ShipmentPlanLine.offerable`, `mocks/orders.ts:3586`, чтение `:3622`), а не вычитанием недостачи
из остатка, — причина названа в коде (`:3186-3197`). `wholePieces` — запретные отрезки количества,
занятые неделимыми кусками (`:3226-3235` → `wholePieceRanges` из `services/orderLines.ts`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:3613`). Отказы самого планировщика
(`DUPLICATE_SHIPMENT_LINE`, `SHIPMENT_EXCEEDS_REMAINING`, `SHIPMENT_QUANTITY_MUST_BE_POSITIVE`)
здесь недостижимы: план строится по `unshippedLines` (`:3241`), а те по построению уникальны и
положительны (`:1743-1749`).

**Недостача сюда не попадает.** `planShipment` возвращает `shortages` (`mocks/orders.ts:1845-1858`), а
`mockPlanOrderShipment` их отбрасывает (`:3242-3254`) — диалог видит только урезанное
`shippable`. §4.4 контракта домена перечисляет три поля ответа
(`orders-backend-contract.md:230`) и о недостаче в плане не говорит, хотя у смены статуса она в
плане **есть** (`types/order.ts:320`). Два плана одного склада, отвечающих по-разному.

Save-режим: только чтение, вместе с заказом (`composables/useOrderCard.ts:721`).

---

## Отгрузки

### POST /api/orders/:id/shipments

**Единственное, что двигает склад.**

Реализация: `services/ordersService.ts:294` (`createOrderShipment`) · мок `mocks/index.ts:1047` →
`mocks/orders.ts:3643` (`mockCreateShipment`)
Бэкенд: **не реализован**.

**Запрос** — `{ lines: [{ lineId, quantity }], carrier?, vehicle?, waybillNumber?, shippedAt?,
version? }` (`services/ordersService.ts:294-313`), с обязательным `Idempotency-Key` (`:312`,
причина — `:289-293`).

**Ответ** — `ApiResponse<Shipment>` (`types/order.ts:323-334`; объект `Shipment` собирается в
`mocks/orders.ts:3684`, отдаётся `clone(shipment)` — `:3784`). Номер накладной сервер выдаёт сам,
если клиент не назвал (`waybillNumber`, `:3575`); `heldReleased` на строке — `null` при создании
(`:3580`) и заполняется тем, что реально снято (`:3614`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:3656`), `ORDER_VERSION_CONFLICT` (вызов
`assertVersion` — `:3541`, бросок — `:2006`), `SHIPMENT_HAS_NO_LINES` (`:3542`),
`SHIPMENT_EXCEEDS_STOCK` (`:3546` — недостача в плане, `:3563` — кусок ушёл с полки), плюс отказы
планировщика: `ORDER_ITEM_NOT_FOUND` (`:3370`), `DUPLICATE_SHIPMENT_LINE` (`:3376`),
`SHIPMENT_QUANTITY_MUST_BE_POSITIVE` (`:3383`), `SHIPMENT_EXCEEDS_REMAINING` (`:3385`).

Две обязанности, которые контракт домена называет не полностью:

- **движение пишется одно на партию** (`writeMovement`, `mocks/orders.ts:3765`), а движение по
  куску — против его **родительской партии** с заполненным `offcutId`, и металл партии второй раз
  не уходит (`pieceParent` — `:3558`, подстановка родителя в движение — `:3637`). §4.5 это
  описывает (`orders-backend-contract.md:253`), но в списке шагов (`:246-251` — от заголовка
  `Что обязан делать сервер при создании отгрузки:` до пункта 4) случая с куском нет;
- **снятие удержания идёт с тех же партий, что и списание** (`releaseFromLineOnBatches`,
  `mocks/orders.ts:3721`) — правило §2 (`orders-backend-contract.md:75`), а в перечне
  обязанностей §4.5 названо только «запомнить, сколько сняли» (`:241` — пункт
  `Снять резерв на отгруженное и **запомнить, сколько сняли и с каких партий**`).

Save-режим: quick-action со сбросом несохранённого перед вызовом — строки, на которые ссылается
отгрузка, обязаны уже существовать на сервере (`composables/useOrderCard.ts:734-741`).

---

### GET /api/orders/:id/shipments

Реализация: `services/ordersService.ts:290` (`getOrderShipments`) · мок `mocks/index.ts:580` →
`mocks/orders.ts:3090` (`mockGetShipments`)
Бэкенд: **не реализован**.

**Запрос** — только сегмент пути.
**Ответ** — `ApiResponse<Shipment[]>` (`types/order.ts:323-334`), глубокая копия
(`mocks/orders.ts:3093`). На строке отгрузки — `heldReleased`, присутствующий **всегда**, со
значением `null`, когда снимать было нечего (`types/order.ts:244-262`, реализация
`mocks/orders.ts:3684`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:3092`).

`Order.shipments` едет и внутри заказа (`types/order.ts:527`), то есть панель могла бы читать
оттуда, как читает счета и платежи; §4.5 контракта домена причины отдельного GET не называет
(`orders-backend-contract.md:240`).

Save-режим: только чтение, отдельная панель со своим флагом загрузки
(`composables/useOrderCard.ts:704`), перечитывается после отгрузки, отмены, корректировки и смены
статуса.

---

### POST /api/orders/:id/shipments/:id/cancel

Отгрузка **никогда не удаляется**: отмена делается обратными движениями `return`
(`writeMovement`, `mocks/orders.ts:3856`).

Реализация: `services/ordersService.ts:322` (`cancelOrderShipment`) · мок `mocks/index.ts:1025` →
`mocks/orders.ts:3796` (`mockCancelShipment`)
Бэкенд: **не реализован**.

**Запрос** — `{ correctionReason?, version? }`, тело со значением по умолчанию `{}`
(`services/ordersService.ts:322-327`). **`Idempotency-Key` шлётся**, как у трёх соседних POST, —
операция двигает склад и выпускает документы, ровно те две причины, по которым §3 требует ключ у
отгрузки и возврата (`orders-backend-contract.md:101`). БАГ-09 закрыт.

**Ответ** — `ApiResponse<Shipment>`: отгрузка с `cancelled: true` (`mocks/orders.ts:3847`),
отдаётся `clone(shipment)` (`:3817`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:3802`), `ORDER_VERSION_CONFLICT` (вызов
`assertVersion` — `:3688`, бросок — `:2006`), `SHIPMENT_NOT_FOUND` (`:3690`),
`SHIPMENT_ALREADY_CANCELLED` (`:3691`), `SHIPMENT_ALREADY_INVOICED` — когда документ у клиента
есть, а причина не названа (`:3698`), `FORBIDDEN_CORRECTION` (вызов `requireRight('correction')` —
`:3702`, бросок — `:1924`), `SHIPMENT_BATCH_NOT_FOUND` (`:3715`).

**Отмена возвращает удержание — но только в пределах того, что сейчас реально свободно**
(`holdOnBatch` в `mockCancelShipment`, `mocks/orders.ts:3908`, и `computeAvailable` — `:3921`), и
разница с возвратом товара названа прямо (`is NOT put back`, `:4144`): отмена означает «товар не
уезжал», а возврат — «уехал и приехал назад». §4.5 сводит это к полуфразе
(`orders-backend-contract.md:255`).

**Отмена выпускает корректирующий счёт по каждому живому документу отгрузки**
(`mockCreateInvoice`, `mocks/orders.ts:3840`), то есть поднимает версию столько раз, сколько
документов, плюс свой шаг (`bumpVersion`, `:3816`) — БАГ-06.

Save-режим: quick-action со сбросом несохранённого (`composables/useOrderCard.ts:757-768`).

---

## Возвраты

### GET /api/orders/:id/return-plan

Реализация: `services/ordersService.ts:347` (`planOrderReturn`) · мок `mocks/index.ts:587` →
`mocks/orders.ts:4081` (`mockPlanReturn`)
Бэкенд: **не реализован**.

**Запрос** — только сегмент пути.

**Ответ** — `ApiResponse<ReturnableLine[]>`: `{ lineId, productName, unit, shipped,
alreadyReturned, returnable }` (`types/order.ts:393-401`), считается при чтении
(`mocks/orders.ts:4081-4094`) и отдаёт только строки с `returnable > 0` (`:4105`). **Услуг здесь
не бывает по построению:** они не отгружаются, и выборка идёт по `order.items` (`:3638`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:4083`).

§4.5.1 контракта домена описывает ответ **тремя** полями (`orders-backend-contract.md:270`), а тип
несёт **пять**: там нет `productName` и `unit` (`types/order.ts:393-401`).

Save-режим: только чтение; карточка перечитывает его после каждой записи, меняющей отгруженное
(`composables/useOrderCard.ts:799`).

---

### POST /api/orders/:id/returns

Реализация: `services/ordersService.ts:360` (`createOrderReturn`) · мок `mocks/index.ts:1063` →
`mocks/orders.ts:4115` (`mockCreateReturn`)
Бэкенд: **не реализован**.

**Запрос** — `{ lines: [{ lineId, quantity, condition, compensated }], reason, returnedAt?,
version? }` (`services/ordersService.ts:360-380`), с обязательным `Idempotency-Key` (`:369`).
**Две оси строки независимы:** состояние товара и возврат денег — разные вопросы
(`types/order.ts:338-352`).

**Ответ** — `ApiResponse<OrderReturn>` (`types/order.ts:374-388`; `mocks/orders.ts:4303`), с
`restored` на каждой строке и с идентификаторами выпущенных корректировок (`:3752`, `:3813`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:4119`), `ORDER_VERSION_CONFLICT` (`:4117`),
`RETURN_REASON_REQUIRED` (`:3677`), `RETURN_HAS_NO_LINES` (`:3678`), `DUPLICATE_RETURN_LINE`
(`:3682`), `NUMBER_NOT_FINITE` (`:3686`), `RETURN_QUANTITY_MUST_BE_POSITIVE` (`:3687`),
`ORDER_ITEM_NOT_FOUND` (`:3694`), `RETURN_EXCEEDS_SHIPPED` (`:3696`), `RETURN_BATCH_NOT_FOUND`
(`:3704`, `:3721`), `RETURN_SPLITS_OFFCUT` (`:3721`).

Четыре правила, каждое — обязанность сервера:

1. **бракованная строка пишет два движения** — `return`, затем `write-off`
   (`mocks/orders.ts:4235`, `:4244-4245`): металл вернулся на склад и тут же списан, иначе
   история склада теряет факт возврата. Правило §2 (`orders-backend-contract.md:87`), а в шагах
   §4.5.1 названо одной фразой (`:256`);
2. **`shippedQuantity` не уменьшается** — растёт отдельное `returnedQuantity`
   (`mocks/orders.ts:4268`, причина — `types/order.ts:134-140`): «сколько уехало» и «сколько
   вернулось» — разные факты, и вычитание одного из другого стёрло бы оба;
3. **удержание назад не ставится**, в отличие от отмены отгрузки (`mocks/orders.ts:4298-4300`);
4. **каждая корректировка — отдельный `mockCreateInvoice`** (`:3807`), то есть отдельный шаг
   версии — БАГ-06.

Save-режим: quick-action (`composables/useOrderCard.ts:822`).

---

### GET /api/orders/:id/returns

Реализация: `services/ordersService.ts:342` (`getOrderReturns`) · мок `mocks/index.ts:592` →
`mocks/orders.ts:4072` (`mockGetReturns`)
Бэкенд: **не реализован**.

**Запрос** — только сегмент пути.
**Ответ** — `ApiResponse<OrderReturn[]>` (`types/order.ts:374-388`), глубокая копия
(`mocks/orders.ts:4075`). На строке возврата — две независимые оси (`condition`, `compensated`) и
`restored`, присутствующий **всегда**, со значением `null`, когда никуда не легло
(`types/order.ts:347-363`, реализация `mocks/orders.ts:4209`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:4074`).

`Order.returns` уже везёт то же самое внутри карточки (`types/order.ts:528`) — третий
эндпоинт-дубль после `payments` и `invoices`.

Save-режим: только чтение; карточка держит собственный список
(`composables/useOrderCard.ts:791`).

---

## Счета и платежи

### POST /api/orders/:id/invoices

Самый сложный эндпоинт домена: шестнадцать кодов отказа, из них четырнадцать не встречаются
больше нигде.

Реализация: `services/ordersService.ts:429` (`createOrderInvoice`) · мок `mocks/index.ts:1077` →
`mocks/orders.ts:4746` (`mockCreateInvoice`)
Бэкенд: **не реализован**.

**Запрос** — `{ kind?, shipmentId?, correctsInvoiceId?, amountNet? | amountGross?, reason?,
version? }` (`services/ordersService.ts:424-438`). **Обе суммы сразу — отказ** (`statedAmounts`,
`mocks/orders.ts:4958-4981`, проверка `:4960`); заявленный брутто побеждает вычисленный, чтобы
документ назвал ровно набранную сумму (`:4448-4465`, применение `:4382`).

**Ответ** — `ApiResponse<Invoice>` (`types/order.ts:407-451`; `mocks/orders.ts:4937`).
**`withdrawsOriginal` ставит сервер**: зеркальная сумма отзывает документ, названная только
поправляет (`:4393`, вычисление — `:4337`, смысл — `types/order.ts:416-426`).
**`coveredServiceIds` решается один раз при выпуске** и едет с документом
(`mocks/orders.ts:4887`, отбор — `unbilledServices`, `:4708-4712`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:4761`), `ORDER_VERSION_CONFLICT` (`:4759`),
`INVOICE_NEEDS_SHIPMENT` (`:4292`), `ADVANCE_HAS_NO_SHIPMENT` (`:4296`),
`CORRECTION_NEEDS_ORIGINAL` (`:4300`), `CORRECTION_REASON_REQUIRED` (`:4303`),
`ORIGINAL_INVOICE_NOT_FOUND` (`:4305`), `CANNOT_CORRECT_A_CORRECTION` (`:4307`),
`INVOICE_ALREADY_CORRECTED` (`:4310`), `CORRECTION_EXCEEDS_ORIGINAL` (`:4328`),
`CORRECTION_NEEDS_KIND` (`:4331`), `SHIPMENT_NOT_FOUND` (`:4354`), `SHIPMENT_CANCELLED` (`:4356`),
`SHIPMENT_ALREADY_INVOICED` (`:4360`), `INVOICE_AMOUNT_REQUIRED` (`:4375`),
`INVOICE_AMOUNT_AMBIGUOUS` (`:4471`).

**Счёт без отгрузки законен ровно в одном случае** — когда несёт только невыставленные услуги
(`mocks/orders.ts:4784`, причина `:4775-4780`); это единственное место, где
`INVOICE_NEEDS_SHIPMENT` не срабатывает. Правило названо в §4.6
(`orders-backend-contract.md:308`) и в таблице форм запроса не отражено.

**Выпуск корректировки, отзывающей документ с услугами, сам создаёт ещё один счёт**
(`mocks/orders.ts:4916`) — рекурсивный вызов, поднимающий версию второй раз. §4.6 описывает
следствие прозой (`orders-backend-contract.md:306-308`), но что это **отдельная запись с отдельным
шагом версии**, не сказано — БАГ-06.

Save-режим: quick-action, три разных вызова — счёт по отгрузке
(`composables/useOrderCard.ts:1068`), счёт только за услуги без отгрузки (`:1118`) и авансовый
(`:1131`).

---

### GET /api/orders/:id/invoices

Реализация: `services/ordersService.ts:425` (`getOrderInvoices`) · мок `mocks/index.ts:602` →
`mocks/orders.ts:4515` (`mockGetInvoices`)
Бэкенд: **не реализован**.

**Запрос** — только сегмент пути.
**Ответ** — `ApiResponse<Invoice[]>` (`types/order.ts:407-451`), глубокая копия
(`mocks/orders.ts:4518`). Те же счета уже приходят внутри `Order.invoices`
(`types/order.ts:529`), и карточка читает именно их (`composables/useOrderCard.ts:923`), а не этот
эндпоинт.

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:4517`).

**Вызывающего в интерфейсе нет:** `grep -rn "getOrderInvoices" frontend_vue/src` даёт объявление и
спеку — экрана, который его зовёт, нет ни одного. §4.6 перечисляет `GET/POST /invoices` одной
строкой (`orders-backend-contract.md:295`) и не говорит, зачем нужен отдельный GET, если список
едет в заказе.

Save-режим: только чтение.

---

### POST /api/orders/:id/payments

Реализация: `services/ordersService.ts:398` (`addOrderPayment`) · мок `mocks/index.ts:1054` →
`mocks/orders.ts:4438` (`mockAddOrderPayment`)
Бэкенд: **не реализован**.

**Запрос** — `{ amount, purpose?, paidAt?, invoiceId?, note?, version? }`
(`services/ordersService.ts:398-414`), с обязательным `Idempotency-Key` (`:403`).

**Ответ** — `ApiResponse<Payment>` (`types/order.ts:455-464`; `mocks/orders.ts:4494`).
**`purpose` выводится из знака суммы**, а не берётся из ярлыка: минус всегда `refund` (`:3972`,
причина `:3967-3971`) — иначе ярлык и знак могли бы разойтись, и деньги пошли бы не в ту сторону.

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:4451`), `ORDER_VERSION_CONFLICT` (`:4449`),
`NUMBER_NOT_FINITE` (`:3964`), `PAYMENT_AMOUNT_REQUIRED` (`:3965`), `REFUND_MUST_BE_NEGATIVE`
(`:3966`), `REFUND_INVOICE_REQUIRED` (`:3979`), `PAYMENT_INVOICE_NOT_FOUND` (`:3983`).

**У пришедших денег `invoiceId` необязателен, у возврата обязателен** (`mocks/orders.ts:4471`) —
правило §4.6 (`orders-backend-contract.md:319`). Но проверка «названный документ принадлежит этому
заказу» **шире, чем сказано**: она принимает и корректировку (`mocks/orders.ts:4474`), тогда как
сводка счетов клиента корректировку без исходного документа в привязку не берёт (`:4069-4074`).

**`paidAt` принимается от клиента без проверки формата** (`:3990`), при том что §3 требует
однородного ISO-8601 (`orders-backend-contract.md:111`).

Save-режим: quick-action, с полным перечитыванием после
(`composables/useOrderCard.ts:1023`).

---

### GET /api/orders/:id/payments

Реализация: `services/ordersService.ts:394` (`getOrderPayments`) · мок `mocks/index.ts:597` →
`mocks/orders.ts:4431` (`mockGetOrderPayments`)
Бэкенд: **не реализован**.

**Запрос** — только сегмент пути.
**Ответ** — `ApiResponse<Payment[]>` (`types/order.ts:455-464`), глубокая копия
(`mocks/orders.ts:4434`). Дубль того, что уже лежит в `Order.payments` (`types/order.ts:530`);
карточка считает оплату по нему (`composables/useOrderCard.ts:922`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:4433`).

**Вызывающего в интерфейсе нет:** `grep -rn "getOrderPayments" frontend_vue/src` даёт объявление и
спеку.

Save-режим: только чтение.

---

### DELETE /api/orders/:id/payments/:id

Реализация: `services/ordersService.ts:417` (`deleteOrderPayment`) · мок `mocks/index.ts:1572` →
`mocks/orders.ts:4509` (`mockDeleteOrderPayment`)
Бэкенд: **не реализован**.

**Запрос** — тела нет; версия — `If-Match`.
**Ответ** — `ApiResponse<void>` (`services/ordersService.ts:421`; мок `mocks/index.ts:1579`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:4516`), `PAYMENT_NOT_FOUND` (`:4519`),
`ORDER_VERSION_CONFLICT` (вызов `assertVersion` — `:4340`, бросок — `:2006`).

**Ни одной проверки связности здесь нет** (`mockDeleteOrderPayment`, `mocks/orders.ts:4509-4523`):
платёж удаляется и тогда, когда он назвал счёт, и тогда, когда это возврат, обязанный назвать
документ (`REFUND_INVOICE_REQUIRED`, `:4306`). При этом
удаление платежа — **единственный законный путь назад** для отказа `ORDER_HAS_PAYMENT`
(`orders-backend-contract.md:138`). Что делать с уже выпущенной корректировкой, оплаченной этим
платежом, не сказано ни в моке, ни в контракте домена — см. «Что осталось нерешённым», вопрос сверх шести
строк владельца.

Save-режим: quick-action (`composables/useOrderCard.ts:1040`).

---

## Файлы и история

### POST /api/orders/:id/files

Реализация: `services/ordersService.ts:215` (`addOrderFile`) · мок `mocks/index.ts:1106` →
`mocks/orders.ts:2767` (`mockAddOrderFile`)
Бэкенд: **не реализован**.

**Запрос** — `{ fileId, version }` (`services/ordersService.ts:215-220`); `fileId` выдаёт загрузка
домена `uploads` (§16 соглашений), и ветка мока достаёт по нему исходное имя из реестра загрузок
(`mocks/index.ts:1108-1109`).

**Ответ расходится с объявлением.** Клиент объявляет `Promise<void>`
(`services/ordersService.ts:219`), мок возвращает `OrderFile` целиком (`mocks/orders.ts:2788`,
тип — `types/order.ts:652-660`), а карточка ответ выбрасывает
(`composables/useOrderCard.ts:528`) и рисует строку из своих данных (`:1638-1648`). **Серверу
следует отдавать запись:** без неё клиент не может узнать ни размера, ни ссылки.

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:2775`), `ORDER_VERSION_CONFLICT` (`:2773`).
**Несуществующий `fileId` не отвергается**: имя оказывается `undefined` и подменяется заглушкой
`File N` (`:2500`). Сервер обязан отвечать отказом.

Два наблюдения о форме: `id` файла в заказе (`ord-file-N`, `mocks/orders.ts:2778`) — счётчик
**модуля**, а не заказа, в отличие от строк (`oi-N`) и документов (`ORD-100-INV-1`), и §2
контракта домена, где области уникальности перечислены (`orders-backend-contract.md:50`), файлов
не упоминает; поля `size`, `mime`, `url` мок заполняет заглушками (`mocks/orders.ts:2781-2783`) —
их обязан заполнить сервер из реестра загрузок.

Save-режим: clean-slate, `pendingFileAdds`, **шаг 5** (`composables/useOrderCard.ts:527-530`).

---

### DELETE /api/orders/:id/files/:id

Реализация: `services/ordersService.ts:223` (`removeOrderFile`) · мок `mocks/index.ts:1611` →
`mocks/orders.ts:2791` (`mockRemoveOrderFile`)
Бэкенд: **не реализован**.

**Запрос** — тела нет; версия — `If-Match`. **Второй сегмент — `fileId` загрузки**, а не
`OrderFile.id`: клиент шлёт `fileId` (`services/ordersService.ts:223-228`, источник значения —
`composables/useOrderCard.ts:1655`), мок ищет по `f.fileId` (`mocks/orders.ts:2800`).

**Ответ** — `ApiResponse<void>` (`services/ordersService.ts:227`; мок `mocks/index.ts:1618`).

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:2798`), `ORDER_FILE_NOT_FOUND` (`:2806`),
`ORDER_VERSION_CONFLICT` (`:2520`).

В таблице эндпоинтов §4.1 контракта домена файлов нет вовсе
(`orders-backend-contract.md:119-126`); оба файловых эндпоинта названы там только прозой §3
(`:101`), а форму `OrderFile` (`types/order.ts:652-660`) контракт не описывает нигде.

Save-режим: clean-slate — снятие копится в `pendingFileRemoves`
(`composables/useOrderCard.ts:184`) и уходит **шагом 5** (`:532-535`).

---

### DELETE /api/orders/:id/audit/:id

Удаление записи истории. Второй вызывающий у него — общая лента аудита.

Реализация: `services/ordersService.ts:207` (`deleteOrderAuditEntry`) · мок
`mocks/index.ts:1601` → `mocks/orders.ts:2748` (`mockDeleteOrderAuditEntry`)
Бэкенд: **не реализован**.

**Запрос** — тела нет; **второй сегмент — `id` записи, а не её позиция**
(`services/ordersService.ts:207-213`; `id` живёт на `StockAuditEntry`,
`types/warehouse.ts:565-573`, и наследуется `OrderAuditEntry`, `types/order.ts:635`). Версия —
`If-Match` (`ordersService.ts:212`), но лента её **не шлёт** (`services/auditFeedService.ts:62`), и
мок проверку в этом случае пропускает намеренно (`mocks/orders.ts:2000-2003`): тот, кто заказа не
читал, версии заявить не может (`:1919-1927`). **Удаление из ленты от проверки версии
освобождено** — это правило, а не упущение.

**Ответ** — `ApiResponse<void>` (`services/ordersService.ts:211`; мок `mocks/index.ts:1608`).
Таблица §4.1 контракта домена называет здесь `Order` (`orders-backend-contract.md:126`) — это
расхождение, см. «Чего в домене нет».

Ошибки: `ORDER_NOT_FOUND` (`mocks/orders.ts:2755`), `ORDER_AUDIT_ENTRY_NOT_FOUND` (`:2755`),
`ORDER_VERSION_CONFLICT` (`:2477`).

Save-режим: quick-action из двух мест — карточка заказа
(`composables/useOrderCard.ts:339`) и общая лента аудита, маршрутизирующая удаление в эндпоинт
своей сущности (`services/auditFeedService.ts:62`; правило — [`audit-feed.md`](audit-feed.md),
правило домена 5). Лента свои **чтения** подписывает заголовками
(`services/auditFeedService.ts:20`, `:41`), а это удаление уходит без них.

---

## Обязанности сервера

Девять граф аудита. Сквозные правила — в соглашениях; ниже только наблюдения по коду домена и то,
чего во фронтенде не видно.

**Значения по умолчанию и их владелец.** **Из четырёх финансовых величин настроек заказ читает
одну.** Маржа приходит из справочника арендатора (`mockGetSettings().constants.defaultMargin`,
`mocks/orders.ts:1687`), а скидка, ставка НДС и валюта стоят литералами `0`, `21` и `'EUR'`
(`:1634`, `:1637`, `:1638`) — при том что настройки владеют всеми тремя
(`types/settings.ts:15-18`, сид `mocks/settings.ts:55-58`). Разобрано в `POST /api/orders`; сервер
обязан брать все четыре из настроек. `vatMode` выводится из `documentType` **дважды** — на сервере
(`mocks/orders.ts:1690`) и вторым экземпляром в форме создания
(`composables/useOrderCreate.ts:359-360`). Базовая валюта себестоимости строки берётся правильно,
через одну функцию (`baseCurrencyOf`, `services/orderLines.ts:167-175`, применение
`mocks/orders.ts:2443`). Прочие константы: статус нового заказа `'new'` (`mocks/orders.ts:1691`);
размер страницы `25` — дважды, дефолтом `usePagination()` (`composables/usePagination.ts:3`) и
дефолтом ветки мока (`mocks/index.ts:558`); перечень размеров `10/25/50/100` — константа
компонента (`views/admin/orders/OrdersListPage.vue:61-66`), справочника под него нет; глубина
дашборда — `pageSize: 5` (`composables/useSalesCrmDashboard.ts:42`). Кому принадлежат размер
страницы и почему три умолчания заказа — литералы, не решено: **строка владельца 1**.

**События и уведомления.** **Домен рождает три события, и все три — на переходе, а не на записи.**
`notifyOrderStatusChanged` только когда статус действительно сменился (`mocks/orders.ts:1899`),
`notifyWarehouseReady` только когда заказ стал полностью зарезервирован, а до этого не был
(`:3929`), `notifyPaymentReceived` только для положительной суммы — возврат денег не «поступление
оплаты» (`:4001`). Все три доказаны спекой (`mocks/notification-triggers.spec.ts`).

Замер: `grep -c "notify" frontend_vue/src/services/mocks/orders.ts` → `6`, из них три импорта
(`:123-125`) и три вызова (`:1837`, `:3929`, `:4001`). **Ничего не рождают** создание заказа
(`:1679`), добавление и правка строки, отгрузка (`:3356`), её отмена (`:3504`), возврат (`:3836`),
выпуск счёта (`:4444`), корректировка строки (`:2733`) и удаление заказа (`:2074`). Обязан ли
сервер сообщать о выпуске документа, об отмене отгрузки и о возврате — **строка владельца 2**.

**Запись в аудит-лог.** **Этот домен — единственный из девяти, который свой журнал пишет.** У
соседей лог засеян и не пополняется (см. аудиты `warehouse`, `products`, `clients`).

Устройство — два уровня, и это важно для схемы:

- **нижний писатель один** — `appendHistory` (`mocks/orders.ts:1936-1955`). Он же выдаёт записи
  две вещи, которые она обязана иметь: собственный `id` вида `au-N` из счётчика **когда-либо
  написанных**, а не из длины списка (`:1879`, причина — `:145-151`), и полный ISO-8601 в отметке
  времени (`:1880`, причина — `:1866-1872`);
- у него **два вызывающих**: смена статуса напрямую (`:1827`) и обёртка `recordInHistory`
  (`:1896-1913`, вызов `:1905`), которая добавляет автора и признак `sensitive`.
  Замер: `grep -n "appendHistory(" frontend_vue/src/services/mocks/orders.ts` → `1827`, `1874`
  (определение), `1905`.

**Пишущих операций семь**, и это `grep -n "recordInHistory(" …` → шесть вызовов (`:2256` ручная
себестоимость товара, `:2319` она же у услуги, `:2695` корректировка себестоимости, `:2710`
корректировка цены, `:3442` корректировка отгрузки, `:3817` возврат) плюс смена статуса напрямую
(`:1827`).

Автор — `actingUser()` из профиля настроек, то есть **отображаемое имя, а не id пользователя**
(`:1847-1853`). У настоящего сервера это была бы сессия, а в записи обязана остаться пара «ссылка
на пользователя плюс замороженное имя» — так это уже сделано на схеме у соседа
(`backend/app/modules/warehouse/shared/models.py:303-309`), и лента аудита строит по замороженной
половине и подпись, и ключ фильтра (см. [`audit-feed.md`](audit-feed.md), графа «Запись в
аудит-лог»).

Признак `sensitive: 'cost' | null` ставится записи при создании (`types/order.ts:635-650`) и
режется на чтении по праву `seeCost` (`mocks/orders.ts:1438-1440`) — **единственное место домена,
где право применяется к содержимому ответа**.

Полный перечень того, что обязано попадать в историю, и чем должен быть автор записи, — **строка
владельца 3**.

**Кастомные поля.** **У заказа их нет ни в каком виде.**
`grep -c "fieldValues\|FieldDefinition\|fieldId" frontend_vue/src/types/order.ts frontend_vue/src/services/mocks/orders.ts frontend_vue/src/services/ordersService.ts`
→ `0` у всех трёх. Библиотека определений домена `config` к заказу не привязана. Ближайшее к
«произвольным данным» — свободный `notes` (`types/order.ts:532`) и файлы (`:534`). Домен обходится
фиксированной схемой, как и `clients`. Жизненный цикл определений — сквозная обязанность, и она
принадлежит `config`, а не сюда.

**Настройки, которых мок не отслеживает.** Четыре:

1. **Справочник статусов принадлежит настройкам, а перечисление — фронту, и мост держится на
   имени.** Разобрано в `GET /api/orders/:id/status-plan`. Сервер обязан либо проверять
   существование `st-<status>` на входе, либо хранить статус ссылкой на справочник, а не строкой;
2. **оба флага перехода в сиде выключены у всех пятнадцати статусов** —
   `grep -c "reserveOnTransition: true" frontend_vue/src/services/mocks/settings.ts` → `0`,
   `writeOffOnTransition: true` → `0` (`mocks/settings.ts:212-350`): под моками смена статуса склад
   не двигает никогда, и весь путь §4.5 контракта домена ничем не проверяется — БАГ-05;
3. **права заказа живут в чужом домене** — `orderPermissions` в настройках
   (`mocks/settings.ts:782`), а не в матрице прав `config`:
   `grep -ci "seeCost\|manualCost\|correction" frontend_vue/src/services/mocks/config.ts` → `0`;
4. **округление и точность денег** заданы кодом домена (§7 контракта домена), а не настройкой:
   справочника под них нет ни в настройках, ни на схеме.

**Мультиарендность.** **Не выражена нигде.**
`grep -ci "tenant" frontend_vue/src/types/order.ts frontend_vue/src/services/mocks/orders.ts frontend_vue/src/services/ordersService.ts`
→ `0` у всех трёх; ни `tenantId` в форме, ни заголовка в клиенте — единственные заголовки домена
это `If-Match` (`services/ordersService.ts:42`) и `Idempotency-Key` (`:312`, `:369`, `:403`).
Хранилище мока — один плоский `STORE` на процесс (`mocks/orders.ts:1007`). На бэкенде модуля нет,
таблицы нет, `tenant_id` объявлен у моделей десяти других модулей — но не здесь. То есть чем
ограничивается выборка заказа, не задано **ни таблицей, ни колонкой, ни параметром**. **Строка
владельца 4.**

**Права — в какой функции проверяются.** **Два write-права из трёх проверяются в той же функции,
что пишет, и это единственный домен, где так.** `requireRight` (`mocks/orders.ts:1917-1922`)
зовётся из пяти мест: `POST /items` через `refuseStatedCost` (`:1998`), `PATCH /items/:id`
(`:2237`), `PATCH /services/:id` (`:2307`), `POST /items/:id/correct` (`:2631`) и
`POST /shipments/:id/cancel` — когда документ у клиента есть (`:3390`). Роль берётся из профиля
настроек (`:1847-1853`), у настоящего сервера это была бы сессия.

**Третье право, `seeCost`, применяется только к истории заказа** (`:1384-1386`): `unitCost`,
`costSource`, `allocations` и `marginPercent` отдаются всем, и §5 контракта домена называет это
занавеской, а не правом, и объясняет, почему вторую половину пока нельзя включить
(`orders-backend-contract.md:414-421`).

Три маршрута домена закрыты фича-флагом `adminOrders` (`router/index.ts:150`, `:156`, `:162`;
флаг — `config/featureFlags.ts:23`), а это признак **тарифа, а не роли** (§6 соглашений). На
бэкенде общая `check_permission` возвращает `True` безусловно
(`backend/app/modules/auth/internal_api/interface.py:33-44`). **Строка владельца 5.**

**Транзакционность и идемпотентность.**

`Idempotency-Key` шлют **четыре** POST — отгрузка, платёж, возврат (`services/ordersService.ts:312`,
`:352`, `:386`) и отмена отгрузки (`cancelOrderShipment`); мок кеширует ответ по паре «путь + ключ»
(`withIdempotency`, `mocks/index.ts:322`, применение `:1043-1070`). **Кеш привязан к пути и живёт
24 часа** (`mocks/index.ts:319-334`) — один и тот же ключ, посланный на отгрузку и на платёж,
выполняет обе операции, а не возвращает чужой ответ. §3 контракта домена требует именно это
(`orders-backend-contract.md:101`). **Незакрытым остаётся одно:** повтор с тем же ключом и другим
телом получает первый ответ, а не отказ, — отпечатка тела в кеше нет.

**Отмена отгрузки шлёт ключ**, как и три соседних POST, — БАГ-09 закрыт.

**Одно нажатие Save рассыпается на `1 + N + M + K + L` последовательных запросов**
(`composables/useOrderCard.ts:426-541`), и падение в середине оставляет первую половину
применённой. **Решено 2026-09-09 (П43, П46):** заказ атомарен — Save применяется целиком либо не
применяется вовсе, значит изменение уходит одним запросом; ключ идемпотентности живёт сутки, и
«тем же самым» считается пара «ключ + операция». См. пункт 6 раздела «Пробелы аудита»,
[§15](00-conventions.md) и [§11](00-conventions.md).

**Версию спрашивают 22 мутации из 23.** Замер:
`grep -c "assertVersion(order" frontend_vue/src/services/mocks/orders.ts` → `23`, из них одна —
само определение (`mocks/orders.ts:2000`); не спрашивает только создание заказа, у которого версии
ещё нет. §3 контракта домена говорит «все двадцать» (`orders-backend-contract.md:105`) — число
устарело.

**Правило «одна принятая запись — один шаг версии» нарушено в пяти местах:** смена статуса
(`mocks/orders.ts:1882`, `:1882`, `:1885`), корректировка строки (`:2999`, `:3009`), возврат
(`:3807`, `:3836`), отмена отгрузки (`:3413`, `:3504`) и выпуск корректировки, отзывающей документ
с услугами (`:4424`, `:4444`). Каждое из пяти — операция, которая внутри себя зовёт другую
мутацию, и та поднимает версию сама. **Серверу это чинится транзакцией:** вся операция — один шаг,
как и требует §3 (`orders-backend-contract.md:109`) — БАГ-06.

**Производные значения (считать, не хранить).** Десять на заказе, четыре на строке, три в списке и
одно отдельно.

- **на заказе** — `totalCost`, `totalAmount`, `totalVat`, `totalWithVat`, `actualMarginPercent`,
  `effectiveDiscountPercent`, `paidAmount`, `paidPercent`, `outstandingAmount` и `totalWeight`:
  один `recalcOrder` в `mocks/orders.ts`, он же валидирует каждую строку до записи. Вес
  исключением быть перестал (Р10): его считает там же общая `weightOfLines`, и из тела
  `PATCH /orders/:id` он не принимается;
- **на строке** — `unitPrice`, `totalPrice` и `discount` как проекция для старых частей интерфейса
  (`types/order.ts:168-174`, сборка `projectItem` из `services/orderLines.ts`), и `state`,
  выводимое из количеств, а не ставимое руками (`syncLineState`, `mocks/orders.ts:3694`);
- **в списке** — `itemCount` (`mocks/orders.ts:1548`), `shippedPercent` — доля, посчитанная **в
  деньгах**, потому что количества разных единиц не складываются (`:1497` → `:235-240`), и
  `totalPages` (`:1562`);
- **отдельно** — `costTopUp`, лестница ответа склада, собираемая при каждом чтении карточки
  (`:1376` → `:2938-2953`).

**Переплата не зажимается нулём:** `orderReceivables` отдаёт отрицательный остаток как есть
(`mocks/orders.ts:5233`), и причина с датой решения владельца записана рядом (`:5223-5229`).
Карточка разбирает такой остаток в состояние «переплачено», то есть три места согласованы
намеренно.

**Срок оплаты счёта выводится из снимка условий клиента, а не из карточки клиента:**
`receivableDueDate(invoice.issuedAt, order.clientPaymentTermsDays)` (`mocks/orders.ts:5213`);
снимок делается при создании заказа (`:1628`).

---

## Правила домена

Правила, которых **нет** в контракте домена или которые в нём расходятся с кодом. То, что там
описано верно, здесь не повторяется — деньги и округление §7, валюта §7.1, средние цены товара
§7.2 читаются там.

1. **`costTopUp` — поле ответа, которого контракт домена не знает.**
   `grep -c "costTopUp" roo_code/plans/orders/orders-backend-contract.md` → `0`. Между тем это
   обязательная часть `GET /api/orders/:id`; почему её нельзя держать на самой строке — разобрано
   в разделе этого эндпоинта.
2. **`namedUnitPrice` — тоже поле, которого контракт домена не знает.**
   `grep -c "namedUnitPrice" roo_code/plans/orders/orders-backend-contract.md` → `0`, при том что
   §7 описывает саму развилку прозой (`orders-backend-contract.md:483`): «цена хранится» и «цена
   зафиксирована» — разные утверждения, и строка делает ровно одно из двух. Поле есть и у товарной
   строки (`types/order.ts:129`), и у услуги (`:212`), и **никогда не ставится вместе с**
   `manualUnitPrice` (`:107-113`). Без него схема получит одну колонку под два разных смысла.
3. **Ответ никогда не содержит внутренней бухгалтерии сервера** — `publicOrder` вырезает все поля
   на `_` (`mocks/orders.ts:1423-1426`). Разобрано в `GET /api/orders/:id`.
4. **Порядок веток разбора — часть контракта, и в моке он зафиксирован комментарием.** Восемь
   вложенных GET-путей разбираются **раньше** голого `/api/orders/:id`: `status-plan`
   (`mocks/index.ts:564`), `ship-plan` (`:692`), `shipments` (`:580`), `return-plan` (`:704`),
   `returns` (`:591`), `payments` (`:596`), `invoices` (`:601`), `reservations` (`:723`) — и только
   потом карточка (`:611`); причина названа прямо (`:584-585`). У сервера с маршрутом
   `/{order_id}` порядок был бы обратным, и `/api/orders/ship-plan` уехал бы в карточку с
   `order_id = "ship-plan"`.
5. **Без явного `sortBy` список сортируется по `createdAt` вниз** (`mocks/orders.ts:1588-1603`) —
   это умолчание, а не порядок хранилища. У соседнего домена то же место отдаёт сырой порядок,
   поэтому назвать это здесь необходимо: два списка, ведущих себя по-разному без параметра, — два
   разных API.
6. **`STORE` — один плоский массив на процесс, и id выдаётся отдельным счётчиком, а не по длине
   массива** (`mocks/orders.ts:1007`, счётчик — `:1406-1408`, причина `:1666-1668`): иначе номер
   повторился бы после удаления, а из него собираются номера накладных и счетов. У двух соседей
   тот же дефект не закрыт — здесь закрыт.
7. **Демо-хранилище держится тех же правил, что приложение, и это выражено кодом.** Отгрузки
   сценариев создаются настоящим `mockCreateShipment` (`mocks/orders.ts:1021-1078`), а не объектом,
   положенным в заказ, — иначе демо утверждало бы, что товар уехал, пока он лежит на полке
   (причина — `:156-162`); показательный возврат — настоящим `mockCreateReturn` (`:4524`, причина
   `:4515-4523`); сборка сида глушит уведомления через `seedQuietly` (`:4578`, `:4676`). Заказ-
   витрина `ORD-100` и сценарные заказы **зарезервированы**: на них ничего не досеивается, потому
   что их состояние пришпилено тестами (`:4527-4531`, `:4613`). **Серверу ничего из этого делать
   не нужно** — правило записано, чтобы его не перенесли в контракт по ошибке.
8. **Ключ идемпотентности привязан к паре «путь + ключ» и живёт сутки**
   (`mocks/index.ts:319-334`) — разобрано в графе «Транзакционность». Незакрытым остаётся
   отсутствие отпечатка тела: повтор с тем же ключом и другим телом получает первый ответ, а не
   отказ.

---

## Чего в домене нет

У этого домена особый случай: **прежний монолит о заказе не говорит ничего**
(`grep -c "^### .*api/orders" roo_code/roo-context/03-api-contract.md` → `0`), поэтому вычёркивать
из него нечего. Вместо этого ниже — **три места, где контракт домена разошёлся с кодом**. Он сам
объявляет мок старшим (`orders-backend-contract.md:5`), значит это его правки, а не находки про
код.

| было в контракте домена | чем опровергнуто |
|---|---|
| §3: версию спрашивают «все **двадцать**» мутаций (`orders-backend-contract.md:105`) | мутаций, спрашивающих версию, **двадцать две**: `grep -c "assertVersion(order" frontend_vue/src/services/mocks/orders.ts` → `23` минус определение (`mocks/orders.ts:2000`). Не спрашивает только `POST /api/orders`, у которого версии ещё нет |
| §4.1: у `DELETE /api/orders/:id/audit/:id` ответ **`Order`** (`orders-backend-contract.md:126`) | и клиент, и мок дают `void` (`services/ordersService.ts:211`, `mocks/index.ts:1608`). Возвращать заказ целиком после удаления строки истории не нужно: карточка перечитывает его сама |
| §6: `SHIPMENT_ALREADY_INVOICED` отнесён к разделу склада (`orders-backend-contract.md:441`) | код принадлежит **двум** операциям: его бросает и отмена отгрузки (`mocks/orders.ts:3813`), и выпуск счёта (`:4577`) |

Плюс **два поля ответа, которых контракт домена не знает вовсе** — `costTopUp` и
`namedUnitPrice`; оба разобраны в «Правилах домена», пп. 1-2. Это не расхождение, а пробел: без
них схема получит либо недостающую производную, либо одну колонку под два смысла.

---

## Что осталось нерешённым

Шесть строк, все — решения владельца, стоящие в
[`00-решения-владельца.md`](../../plans/api/audit/00-решения-владельца.md), и совпадающие с ними
один к одному.

1. **решено 2026-09-07** — ставка НДС, скидка и валюта нового заказа берутся **из настроек в
   момент создания**, и дальше заказ хранит своё значение: смена умолчания старых заказов не
   переписывает (П19, [§14](00-conventions.md)). Размер страницы списка принадлежит коду, сервер его не
   назначает (П20, [§13](00-conventions.md)).
   Сегодня из четырёх констант одного литерала объекта настройку читает **одна**: маржа
   (`mocks/orders.ts:1687`) против литералов `0`, `21`, `'EUR'` (`:1685`, `:1688`, `:1689`) при
   том, что `GlobalConstants` владеет всеми четырьмя (`types/settings.ts:25-42`). Превью страницы
   создания при этом считает по `settings.constants.vatRate` (`useOrderCreate.ts:365`), то есть
   список и превью уже расходятся между собой. Это работа по коду, не открытый вопрос.
2. **Решено 2026-09-09 (П51): все три названы нужными типами** — заказ отгружен, счёт выставлен,
   возврат товара; корректировка выданного документа в перечень не вошла и уведомления не рождает
   ([§10.1](00-conventions.md)). Прежняя формулировка строки: обязан ли сервер сообщать об
   отгрузке, о выставленном счёте, о возврате товара и
   о корректировке выданного документа. Сегодня событий три, и все три на переходе; отгрузка
   (`mocks/orders.ts:3771`), её отмена (`:3921`), возврат (`:4299`) и выпуск счёта (`:4933`) не
   рождают ничего.
3. **осталось** — полный перечень того, что обязано попадать в историю заказа, и чем должен быть
   автор записи: именем или id пользователя. Сегодня автор — отображаемое имя из профиля настроек
   (`mocks/orders.ts:1909-1915`), а на схеме у соседа стоит пара «ссылка плюс замороженное имя»
   (`backend/app/modules/warehouse/shared/models.py:303-309`).
4. **снято 2026-09-10 (§4)** — тем же, чем во всех доменах: сервер узнаёт арендатора из токена и
   фильтрует по нему каждый запрос. Особенность домена в том, что таблицы заказа на бэкенде нет
   вовсе, и она обязана нести `tenant_id` с рождения — как все десять существующих модулей.
5. **решено 2026-09-07 (П5)** — в карточке заказа занавеска **остаётся**, и это осознанное
   решение, а не недоделка ([§6.7](00-conventions.md)). Причина техническая: базовая цена строки считается из
   себестоимости (`domain/orderPricing.ts:158`), поэтому сервер, переставший слать `unitCost`,
   обязан слать взамен посчитанную цену, а карточка — перестать считать её сама; эти две правки
   согласованы между собой и сегодня не делаются. Вырезание назначено истории и аналитике, не
   карточке. Сегодня право режет только записи истории с `sensitive: 'cost'`, а `unitCost`,
   `costSource`, `allocations` и `marginPercent` отдаются всем.
6. **Решено 2026-09-09 (П43, П46)** — заказ назван атомарным поимённо: **Save применяется целиком
   либо не применяется вовсе**. Сегодня одно нажатие рассыпается на `1 + N + M + K + L`
   последовательных запросов (`composables/useOrderCard.ts:426-541`), и падение в середине
   оставляет первую половину применённой — под П43 это меняется: изменение уходит одним запросом
   и применяется одной транзакцией. Область действия ключа идемпотентности задана там же: ключ
   живёт **сутки**, а «тем же самым» считается пара **«ключ + операция»** — один ключ на отгрузке
   и на платеже это два разных случая, а не один. **Сделано:** ключ лежит в `Map` на процесс,
   привязанной к паре «путь + ключ», с суточным сроком (`mocks/index.ts:319-334`). **Не сделано:**
   отпечатка тела в кеше нет — повтор с тем же ключом и другим телом получает первый ответ вместо
   отказа. См. [§15](00-conventions.md), [§11](00-conventions.md).

**Сверх этих шести — один вопрос, поднятый самим сведением и в файл решений ещё не занесённый:**
что делать с уже выпущенной корректировкой, оплаченной платежом, который удаляют.
`DELETE /api/orders/:id/payments/:id` не проверяет связность ни с чем
(`mocks/orders.ts:4497-4512`), при том что удаление платежа — единственный законный путь назад для
отказа `ORDER_HAS_PAYMENT`.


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
| [П94](../../plans/api/audit/00-решения-владельца.md#p-94) | Средняя закупочная цена и средняя цена продажи рассчитываются и отображаются отдельно для каждой валюты. Операции в другой валюте не отбрасываются из показателей и не складываются с ней одним числом; пересчёт курсов по П23 не вводится. Копии средних обновляются по П72. |
| [П103](../../plans/api/audit/00-решения-владельца.md#p-103) | Нельзя удалять платёж, которым оплачена выпущенная корректировка заказа, пока корректировка явно не отозвана или не исправлена. Автоматического отзыва документа как побочного действия удаления платежа нет. После исправления документа ошибочный платёж можно убрать. |
| [П104](../../plans/api/audit/00-решения-владельца.md#p-104) | Создание заказа сохраняет все введённые данные целиком либо не создаёт заказ. Сбой позиции, услуги или привязки файла не оставляет видимый частичный заказ. П43 распространяется на первое сохранение; непривязанные загрузки обрабатываются отдельно по П31. |
| [П109](../../plans/api/audit/00-решения-владельца.md#p-109) | Процент наценки по умолчанию допускается от −100% включительно, без делового верхнего предела. Это наценка в формуле цены, а не доля прибыли в выручке. Технические пределы чисел и точности согласуются с денежным контрактом; они не превращаются в произвольный бизнес-лимит. |
| [П110](../../plans/api/audit/00-решения-владельца.md#p-110) | Скидка по умолчанию допускается от 0 до 100% включительно. Необычное значение, в частности бесплатная позиция при 100%, должно быть явно видно до сохранения. Отрицательная скидка этим решением не разрешается. |
| [П115](../../plans/api/audit/00-решения-владельца.md#p-115) | После окончания срока бронь автоматически снимается, металл возвращается в доступный остаток. Факт освобождения отражается в истории, состояние обеспечения заказа пересчитывается. Сохранение просроченной блокирующей брони до ручного действия не выбрано. |
| [П118](../../plans/api/audit/00-решения-владельца.md#p-118) | Событие изменения цены услуги для незакрытых заказов возникает только при изменении цены продажи. Смена одной себестоимости это уведомление не порождает, но по П36 остаётся в истории с нужными ограничениями видимости. Исторические цены заказа автоматически не заменяются ценами каталога. |
| [П119](../../plans/api/audit/00-решения-владельца.md#p-119) | Уведомление о новой цене услуги направляется только по заказам до доставки. Доставленный, но финансово не закрытый заказ в этот отбор не входит. Финансовый статус и задолженность заказа этим правилом не меняются. |
| [П123](../../plans/api/audit/00-решения-владельца.md#p-123) | В отчёте о прибыли с выручкой по П69 сопоставляются себестоимость отгруженного товара и расходы, относящиеся к этому периоду. Даты оплат не подменяют признание выручки или расходов. Источники и отнесение расходов к периоду нужно обеспечить при реализации; отчёт не объявляется готовым из одной таблицы оплат. |
| [П128](../../plans/api/audit/00-решения-владельца.md#p-128) | В общий архив автоматически попадают документы заказов и все прикреплённые финансовые документы. Повторная загрузка или ручная отметка «В архив» не требуется. Файл сохраняет связь с исходной карточкой, общий список не создаёт лишнюю копию содержимого. |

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
