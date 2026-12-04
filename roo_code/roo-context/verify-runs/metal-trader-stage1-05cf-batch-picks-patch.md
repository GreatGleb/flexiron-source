# Цикл проверок: stage1-05cf-batch-picks-patch

Задача 5г плана `roo_code/plans/orders/metal-trader-stage1-plan.md` в части «выбор партий при
правке» и третий пункт задачи 6 (операция `batchPicks` в `applyLineEdit`), решение Р9.
До этой задачи пики принимало только добавление строки (`05ae`); `PATCH .../items/:id` о них
не знал вовсе.

## Что сделано

### Общее правило — один экземпляр на две стороны

В `services/orderLines.ts` заведены четыре общие функции; все четыре вызываются и мок-сервером,
и карточкой, поэтому расходиться им негде:

- `batchPickShares` — доли выбранных партий в единице СТРОКИ. Граница Р4 проходит ровно здесь и
  одной парой: количество — `fromWarehouseQuantity`, цена — `priceIn`, оба на одном снимке меры
  строки. Здесь же сравнение пика со свободным (`BATCH_PICK_EXCEEDS_FREE`) и сумма выбора против
  того, что строка готова принять (`BATCH_PICKS_EXCEED_QUANTITY`). Отказ отдаётся кодом в `Error`,
  а статус к нему приставляет тот, у кого есть каталог статусов, — ровно как у `unitChangeRefusal`;
- `costFromAllocations` — средневзвешенная себестоимость по раскладке. Раньше эта арифметика была
  записана трижды: в `coverFromStock`, в `settleCostAfterQuantity` карточки и была бы записана
  четвёртый раз здесь;
- `settleStockCost` — «цена держится, разницу берёт наценка»; хвост `topUpAllocation`, вынесенный
  из мока;
- `takeFromLadder` — снять с головы лестницы `costTopUp` недостающее. Выделено из
  `settleCostAfterQuantity`.

### Сервер (`services/mocks/orders.ts`)

- `resolveBatchPicks` теперь принимает `orderId`/`lineId` и спрашивает
  `mockGetBatchOffers(productId, { orderId, lineId })`: собственное удержание правимой строки не
  чужой резерв. Сам разбор разделён на два прохода — складской (`batchById`,
  `BATCH_PICK_NOT_FOUND` / `BATCH_PRODUCT_MISMATCH`; у сервера есть склад целиком) и общий
  (`batchPickShares`). Второго разбора пиков и второй формулы свободного в моке нет;
- `rebuildFromBatchPicks` — пересборка раскладки строки: отгруженный префикс
  (`splitAllocations(…, shippedQuantity).shipped`) остаётся нетронутым, обрезки остаются своими,
  следом ложатся выбранные партии, остальное добирает `coverFromStock`. `picks === null` — назад
  к чистому FIFO. Себестоимость после пересборки settlится всегда, без сторожа «долей не
  прибавилось»: выбор меняет не количество долей, а то, ЧЕМ строка покрыта;
- `mockUpdateOrderItem` перехватывает операцию `batchPicks` в цикле `deltaToOps` и отдаёт её
  серверной пересборке; остальные операции по-прежнему идут в `applyLineEdit`.

### Клиент (`services/orderLineEdits.ts`, `composables/useOrderCard.ts`)

- `LineEditOp` += `{ field: 'batchPicks'; picks: BatchPick[] | null }`; `LineEditDelta` += ключ
  `batchPicks`; `lineEditDelta` кладёт его в тело, `deltaToOps` возвращает его ПОСЛЕ `quantity`
  и только для `kind === 'item'`;
- `applyBatchPicks` в `applyLineEdit`: выбранные доли — из `BatchOffer` через те же
  `batchPickShares`, остаток — с лестницы `order.costTopUp` через `takeFromLadder`, себестоимость —
  `settleStockCost(costFromAllocations(...))`. FIFO клиент не считает;
- `LineEditContext` += `batchOffers` и `costTopUp`. Второй контекст рядом не заведён;
- `editLine` принимает четвёртым аргументом `batchOffers` и сам подставляет лестницу из заказа.

### Документы

`plans/api/audit/orders.md` (блок `PATCH /items/:id`), `roo-context/api/orders.md` (тот же блок),
`roo-context/api/warehouse.md` (`GET /batches/offers`), `plans/orders/orders-backend-contract.md`
§4.2 и §6.

## Прогоны — команды и фактический вывод

**1. Спека задачи.**
`cd frontend_vue && npx vitest run src/services/mocks/order-batch-picks.spec.ts`
→ `Test Files 1 passed (1)`, `Tests 16 passed (16)`, exit 0. (Было 8 до задачи.)

**2. Спека слоя правки.**
`cd frontend_vue && npx vitest run src/services/orderLineEdits.spec.ts`
→ `Test Files 1 passed (1)`, `Tests 60 passed (60)`, exit 0.

**3. Спека карточки.**
`cd frontend_vue && npx vitest run src/composables/useOrderCard.spec.ts`
→ `Test Files 1 passed (1)`, `Tests 15 passed (15)`, exit 0.

**4. Инварианты демо-мока ДО и ПОСЛЕ правки.**
`cd frontend_vue && npx vitest run src/services/mocks/orders.spec.ts` — зелёная до правки (в составе
прогона `3 passed (3) / 268 tests` вместе со спеками 1 и 2) и зелёная после, внутри `npm run verify`.
Цена продажи и себестоимость строки остались в одной единице цены: ни один сид мока заказов и
склада этой задачей не менялся.

**5. Машинная приёмка.**
`cd frontend_vue && npm run verify`
→ `exit=0`, `Test Files 119 passed (119)`, `Tests 1810 passed | 3 skipped (1813)`.
Счётчики из вывода: `[ссылки] документов 68 · ссылок 15307 · битых 1040`,
`[контракт] сведено доменов: 17 · описано эндпоинтов: 176 из 176 · спроектировано впрок: 1`.

**6. Аудит заказов.**
`cd frontend_vue && npm run test:audit`
→ `exit=0`, `Test Files 22 passed (22)`, `Tests 97 passed (97)`.

Прогоны 5 и 6 повторены после правки документов — числа те же до единицы. Свои финальные
`npm run verify`, `task.checks` и проверку ссылок контроллер выполняет сам; здесь записано
только то, что я действительно запускал и видел.

## Инверсии (Л9) — каждая с командой и выводом

Все шесть — правка, прогон, возврат правки; возврат подтверждён совпадением `md5sum` с копией,
снятой до инверсии.

**И1. Снято сравнение пика со свободным** (`batchPickShares`, строка
`if (pick.quantity > offer.free + 1e-9) …` заменена на `void offer.free`).
`npx vitest run src/services/mocks/order-batch-picks.spec.ts` → `exit=1`,
`Tests 3 failed | 13 passed (16)`; красные:
«BATCH_PICK_EXCEEDS_FREE — пик больше свободного с учётом ЧУЖОГО резерва»,
«своё удержание строки входит в свободное, чужой резерв — нет»,
«BATCH_PICK_EXCEEDS_FREE — пик больше свободного за вычетом чужого резерва».
Та же инверсия против карточки:
`npx vitest run src/composables/useOrderCard.spec.ts` → `Tests 1 failed | 14 passed (15)`,
красный «отказ модели оставляет строку нетронутой и ничего не ставит в очередь».

**И2. Порядок долей вывернут — выбранное ПОСЛЕ FIFO** (`rebuildFromBatchPicks`: сначала
`coverFromStock`, потом `picked`).
`npx vitest run src/services/mocks/order-batch-picks.spec.ts` → `exit=1`,
`Tests 2 failed | 14 passed (16)`; красные «кладёт выбранное первым, остальное добирает FIFO» и
«своё удержание строки входит в свободное, чужой резерв — нет».

**И3. У предложений отняты `orderId`/`lineId`** (`mockGetBatchOffers(input.productId)`).
`npx vitest run src/services/mocks/order-batch-picks.spec.ts` → `exit=1`,
`Tests 1 failed | 15 passed (16)`; красный «своё удержание строки входит в свободное, чужой резерв
— нет». Это и есть доказательство, что собственный хват строки входит в её свободное не по
совпадению.

**И4. `batchPicks` переставлен ПЕРЕД количеством в `deltaToOps`.**
`npx vitest run src/services/orderLineEdits.spec.ts` → `exit=1`, `Tests 1 failed | 59 passed (60)`;
красный «ставит выбор партий ПОСЛЕ количества — сколько долей влезет, решает количество».

**И5. У клиента снят пересчёт себестоимости** (`applyBatchPicks` возвращает `pricing` как есть).
`npx vitest run src/services/orderLineEdits.spec.ts` → `exit=1`, `Tests 1 failed | 59 passed (60)`;
красный «batch picks» в группе «one edit, applied the same way on both sides». То есть
`expectSameOnBothSides` действительно ловит расхождение двух реализаций, а не проходит по форме.

**И6. `batchPicks: null` прочитан как «ничего не делать»** (в `mockUpdateOrderItem` пересборка
вызывается только при `op.picks !== null`).
`npx vitest run src/services/mocks/order-batch-picks.spec.ts` → `exit=1`,
`Tests 1 failed | 15 passed (16)`; красный «batchPicks: null возвращает строку к чистому FIFO».

## Ссылки `файл:строка` — замер разницы, а не впечатление

Базовая линия снята ЗАМЕРОМ: содержимое четырёх изменённых файлов кода временно возвращено из
`HEAD` (`git show HEAD:<путь> > <путь>`), резолвер прогнан, файлы восстановлены из копий, совпадение
подтверждено `md5sum`.

| | битых всего |
|---|---|
| `HEAD` (до задачи) | 994 |
| после задачи | 1040 |

Рост — **+46, и все до единой это ДОСЛОВНО переехавшие строки**: правка убрала из
`mocks/orders.ts` четыре импорта, ставших неиспользуемыми, и prettier свёл блок
`@/domain/measure` в одну строку, отчего всё выше первой содержательной правки уехало ровно на
−6. Проверено поимённо на шести мишенях: `activeOrders` 1649 → 1643, `auditLog.push` 583 → 577,
`clone<T>` 1418 → 1412, `CATALOG_SERVICE_NOT_FOUND` 404 → 398, `function refuse` 5306 → 5300,
`o.totalAmount` — та же строка в `mockGetSalesCrmStats`. Такие номера перенумеровывает контроллер;
`refs_shift.py` я не запускал.

Пофайлово (битых до → после): `api/orders.md` 74 → 91, `api/sales-crm.md` 1 → 10,
`audit/sales-crm.md` 13 → 21, `00-conventions.md` 30 → 33, `finance.md` 39 → 41,
`audit/00-решения-владельца.md` 29 → 31, `contract-sync-services-bugs.md` 5 → 8,
`contract-sync-sales-crm-bugs.md` 4 → 7, `bcc.md` 24 → 25,
`contract-sync-conventions-bugs.md` 1 → 2; меньше стало у `audit/orders.md` 18 → 17,
`audit/clients.md` 4 → 3, `audit-feed.md` 15 → 14.

**Своих ссылок с номерами строк я не вводил ни одной.** Весь новый текст в аудите и в контракте
называет место в коде именем функции в бэктиках (`resolveBatchPicks`, `batchPickShares`,
`rebuildFromBatchPicks`, `applyBatchPicks`), а не `файл:строка`, — такую ссылку нечему сломать.
Это подтверждается счётчиком: у `api/orders.md` число ссылок после всех моих правок текста
осталось прежним, 556.

Из этих +46 две ссылки добавила правка самих документов, и обе — тоже дословный переезд: ссылка
`api/orders.md` на §4.3 контракта домена (раздел уехал на +9 от вставленных абзацев §4.2) и его же
ссылка на `addOrderFile` в `services/ordersService.ts` (+8 от дописанного комментария к
`updateOrderItem`). Номера здесь намеренно не повторены: адрес, которого уже нет, ломается сам.
Трогать их руками правило запрещает.

## Линзы

- **Л3 (контракт и HTTP).** Метод не менялся: выбор партий — часть правки строки, значит PATCH.
  Форма тела описана в трёх местах и везде одна: `LineEditDelta` в коде, §4.2 контракта домена,
  раздел `PATCH /items/:id` в `api/orders.md`. Коды отказов сверены машинно —
  `order-audit-contract-conformance.spec.ts` внутри `npm run test:audit` зелёный, а он сравнивает
  три множества: что мок бросает, что перечислено в §6 и у чего есть сообщение человеку.
- **Л4 (мок = правда).** Отказ приходит `ApiRequestError` с кодом в поле и статусом из
  `ORDERS_REFUSAL_STATUS` — проверено спекой поимённо для всех четырёх кодов (404 / 422 / 422 / 422).
  Сиды мока не менялись: `git diff --stat` по `mocks/orders.ts` не трогает ни одного литерала
  данных, только функции.
- **Л5 (один источник правила).** `grep -n "costFromAllocations\|settleStockCost\|takeFromLadder\|
  batchPickShares" src/ -r` даёт по одному объявлению и по два-три вызова у каждой; второй формулы
  свободного, второго разбора пиков и второй средневзвешенной себестоимости в дереве нет.
  Машинная часть линзы — `npm run dupes` внутри `npm run verify` — зелёная.
- **Л8 (сохранение и потеря данных).** Отказ не оставляет следов: спека `expectNoTrace` сверяет
  раскладку, версию заказа, свободное на всех партиях товара и записи дефицита до и после каждого
  из четырёх отказов. Отгруженный префикс раскладки пересборка не трогает — иначе накладная
  называла бы одно железо, а строка другое.
- **Л9 (тесты, которые ничего не утверждают).** Шесть инверсий выше, каждая с командой и выводом;
  у каждой нашлось своё покраснение, то есть «сломано не то место» (#71) исключено.
- **Л1, Л2, Л6, Л7, Л10.** Вне области: экрана задача не добавляет (модал выбора партии — задача 9
  плана), переводы четырёх кодов уже были заведены задачей `05ae` и проверены здесь греп-ом по
  `src/i18n/admin/orders.ts` — по одной строке на код в `ru`, `en`, `lt`.

## Утверждения документов, которые опровергал мой же дифф

Три нашёл перечитыванием и поправил, а не оставил:

1. «обратный разбор — `deltaToOps` ... в фиксированном порядке `единица → количество → сброс
   цены → …`» — в `api/orders.md`, в аудите заказов и в §4.2 контракта. Порядок теперь другой:
   между количеством и сбросом цены стоит выбор партий;
2. «та же функция `applyLineEdit` применяет правку локально до сохранения, поэтому „что видел“ и
   „что сохранилось“ не могут разойтись» — в разделе Save-режим обоих документов. Для `batchPicks`
   это больше не так: у мока операцию применяет сервер, и равенство держится спекой, а не
   построением. Исключение названо прямо там же;
3. «**`batchPicks` этой задачей не делался** и в теле правки пока не разбирается» —
   в `api/orders.md`; абзац заменён описанием того, что в коде есть.

## Чего эта задача НЕ сделала

- **Модала выбора партии и чипа партии в строке нет** — задача 9 плана. `editLine` готов их
  принять (четвёртый аргумент), но вызывающего у него пока ни одного;
- **бэкенд не тронут ни одним файлом** (Р11): `git status` показывает изменения только в
  `frontend_vue/src` и в `roo_code/`.
