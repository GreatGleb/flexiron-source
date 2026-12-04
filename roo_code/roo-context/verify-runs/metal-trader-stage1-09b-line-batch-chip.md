# Задача 9б — чип партии в строке (К4, первый пункт задачи 9)

**Область:** первый пункт «Задачи 9 — К4: выбор партии» плана
`roo_code/plans/orders/metal-trader-stage1-plan.md` — «в строке — чип партии: «Авто (FIFO)»
или «П-0012», «П-0012 +1»». Серверная половина Р9 и диалог выбора (задача 9а) написаны
раньше и не трогались: `mockGetBatchOffers`, `resolveBatchPicks`, `rebuildFromBatchPicks`,
`applyBatchPicks`, `BatchPickModal.vue` и кнопка `line-batch-pick-btn` остались на месте.
Коды отказов выбора не переименовывались: `BATCH_PICK_NOT_FOUND` как был, так и есть.

Задача делала две вещи: довела до доли раскладки номер партии и показала его чипом.

## Что тронуто

```
$ git diff --stat
 frontend_vue/src/composables/useOrderCard.spec.ts  |  3 +
 frontend_vue/src/i18n/admin/orders.ts              | 14 ++++
 frontend_vue/src/services/batchPickDraft.spec.ts   |  1 +
 .../services/mocks/order-audit-authority-1.spec.ts |  1 +
 .../src/services/mocks/order-batch-picks.spec.ts   | 75 +++++++++++++++++++
 frontend_vue/src/services/mocks/orders.spec.ts     |  1 +
 frontend_vue/src/services/mocks/orders.ts          | 23 ++++++
 frontend_vue/src/services/orderLineCells.spec.ts   | 86 +++++++++++++++++++++-
 frontend_vue/src/services/orderLineCells.ts        | 41 +++++++++++
 frontend_vue/src/services/orderLineEdits.spec.ts   |  4 +
 frontend_vue/src/services/orderLines.spec.ts       | 29 ++++++++
 frontend_vue/src/services/orderLines.ts            | 14 ++++
 frontend_vue/src/styles/admin/orders_card.css      | 33 +++++++++
 frontend_vue/src/types/order.ts                    | 17 +++++
 .../src/views/admin/orders/OrderItemsTable.vue     | 33 +++++++++
 roo_code/plans/orders/orders-backend-contract.md   |  4 +-
 roo_code/roo-context/api/orders.md                 |  2 +
 17 files changed, 378 insertions(+), 3 deletions(-)
```

`BatchPickModal.vue`, `OrderCardPage.vue`, `useOrderCard.ts`, `batchPickDraft.ts` и
`services/orderLines.spec.ts` в части диалога были в разрешённых файлах, но менять в них
оказалось нечего: `batchPickDraft.ts` доли только ЧИТАЕТ (`draftFromAllocations`), а
`useOrderCard.ts` и модалка их вовсе не строят. Правлены только спеки, где доля
создаётся литералом, — их назвал typecheck.

## 1. Номер в доле раскладки

Поле обязательное, рядом с `pinned` и по той же причине.

```
$ cd frontend_vue && npm run typecheck   # ПЕРВЫЙ прогон, сразу после правки типа
src/services/batchPickDraft.spec.ts(76,3): error TS2322: ... batchNumber?: string | null | undefined ...
src/services/mocks/order-audit-authority-1.spec.ts(141,11): error TS2741: Property 'batchNumber' is missing ...
src/services/mocks/orders.spec.ts(833,11): error TS2741: Property 'batchNumber' is missing ...
src/services/mocks/orders.ts(527,11): error TS2322: ...
src/services/mocks/orders.ts(994,11): error TS2322: ...
src/services/mocks/orders.ts(3352,3): error TS2322: ...
src/services/mocks/orders.ts(3422,19): error TS2345: ...
src/services/orderLines.spec.ts(296,5): error TS2322: ...
src/services/orderLines.ts(569,3): error TS2741: Property 'batchNumber' is missing ...
src/services/orderLines.ts(754,17): error TS2345: ...
src/services/orderLines.ts(826,9): error TS2322: ...
```

Одиннадцать мест — это и есть полный список тех, кто долю СОЗДАЁТ: четыре в мок-сервере,
три в `orderLines.ts` (`offcutAllocation`, `batchPickShares`, `buildOrderItem`) и четыре
фабрики в спеках. Все пройдены:

- `offcutAllocation` — `null`: кусок ушёл с полки отдельно от партии и партии не называет
  (у него и `batchId` равен `null`).
- `batchPickShares` — `offer.batchNumber`. Это ОДИН вызов на обе стороны: его зовёт
  `resolveBatchPicks` мока и `applyBatchPicks` карточки, поэтому назвать партию
  по-разному им негде.
- `buildOrderItem` — `seed.batchNumber ?? null`: сид имени партии не выдумывает.
- мок-сервер — новый хелпер `allocationBatchNumber`, один вызов `batchById` на долю.
  Доли FIFO знают только `batchId`, а номер живёт в складской записи, и спросить её может
  только тот, у кого склад есть.
- `order.costTopUp` — те же доли, их наполняет `topUpLadder` того же мока; клиент номер
  не придумывает.

```
$ cd frontend_vue && npm run typecheck
> vue-tsc --noEmit
(пусто, exit=0)

$ cd frontend_vue && grep -rn "batchNumber: undefined" src
src/composables/useWarehouse.ts:107:    batchNumber: undefined,
src/composables/useWarehouse.ts:118:    batchNumber: undefined,
```

Обе строки — к доле раскладки отношения не имеют: это `WarehouseFilters.batchNumber`
(`?: string`) в фильтрах обрезков и движений, то есть «по номеру не фильтруем». Ни одна
доля `OrderLineAllocation` с `undefined` в коде не создаётся — поле обязательное, и
typecheck это и проверяет.

## 2. Чип

Правило — чистая функция `batchChipState` в `services/orderLineCells.ts`, рядом с
правилами прочих клеток. Разметки и перевода в ней нет: отдаёт либо `{ kind: 'auto' }`,
либо `{ kind: 'picked', batchNumber, more }`, где `more` — число ОСТАЛЬНЫХ различных
выбранных партий. «Выбрано» — доли с `pinned: true` и непустой партией, тем же предикатом,
каким открывает диалог `draftFromAllocations`.

Имена классов проверены на свободу ДО объявления, по снимку HEAD:

```
$ cd /tmp/headcopy2/frontend_vue && grep -rn "batch-chip" src --include=*.css --include=*.vue
exit=1 (ни строки)
$ grep -rho "line-batch[a-z-]*" src --include=*.css --include=*.vue | sort -u
line-batch-pick-btn
```

Подпись собирает таблица, ключами с параметрами (`batch_chip_auto`, `batch_chip_one`,
`batch_chip_more`) в трёх языках; склейки строк в шаблоне нет. CSS — в том же
`orders_card.css`, который таблица уже подключает, специфичностью `.order-lines-table …`,
как у соседей.

## 3. Приёмка

```
$ cd frontend_vue && npm run verify
VERIFY_EXIT=0
[ссылки] документов 68 · ссылок 15264 · битых 1058
[контракт] сведено доменов: 17 · описано эндпоинтов: 176 из 176 · спроектировано впрок: 1
 Test Files  125 passed (125)
      Tests  1925 passed | 3 skipped (1928)

$ cd frontend_vue && npm run test:audit
AUDIT_EXIT=0
 Test Files  22 passed (22)
      Tests  97 passed (97)
```

## 4. Мутационный критерий

Серверной доле выбранной партии отняли номер — правка одной строки в `batchPickShares`
(`batchNumber: offer.batchNumber` → `batchNumber: null`):

```
$ cd frontend_vue && npx vitest run src/services/mocks/order-batch-picks.spec.ts src/services/orderLineEdits.spec.ts
 FAIL  src/services/orderLineEdits.spec.ts > one edit, applied the same way on both sides > batch picks
AssertionError: expected [ { batchId: 'whb-101', …(7) } ] to deeply equal [ { batchId: 'whb-101', …(7) } ]
 FAIL  src/services/mocks/order-batch-picks.spec.ts > строка называет выбранную партию (чип) > номер выбранной партии доезжает до чипа строки
AssertionError: expected null to be 'TEST-PICKS-5' // Object.is equality
 FAIL  src/services/mocks/order-batch-picks.spec.ts > строка называет выбранную партию (чип) > две выбранные партии — номер первой и ещё одна
AssertionError: expected { kind: 'auto' } to deeply equal { kind: 'picked', …(2) }
 Test Files  2 failed (2)
      Tests  3 failed | 77 passed (80)
```

Краснеет и случай `batch picks` (там номер входит в `expect(local).toEqual(stored)`, а не
обходится им), и спека чипа над серверной строкой. Правка откачена:

```
$ cd frontend_vue && grep -n "batchNumber: offer.batchNumber" src/services/orderLines.ts
763:      batchNumber: offer.batchNumber,
$ git diff --stat frontend_vue/src/services/orderLines.ts
 frontend_vue/src/services/orderLines.ts | 14 ++++++++++++++
 1 file changed, 14 insertions(+)
```

Удалённых строк в файле ноль — значит откат дословный.

Чистая спека чипа (`orderLineCells.spec.ts`) мутацию мок-сервера не видит и видеть не
должна: она судит правило над фабричными долями. Поэтому серверная половина критерия
стоит отдельной спекой в `mocks/order-batch-picks.spec.ts` — она же проверяет, что номер
в доле ТОТ ЖЕ, что в списке предложений, а не второе имя той же партии.

## 5. Ссылки

Ссылочный свип до задачи и после:

```
$ cd /tmp/headcopy2/frontend_vue && ./node_modules/.bin/vitest run src/services/contractRefs.spec.ts   # снимок HEAD
[ссылки] документов 68 · ссылок 15264 · битых 992

$ cd frontend_vue && ./node_modules/.bin/vitest run src/services/contractRefs.spec.ts   # рабочее дерево
[ссылки] документов 68 · ссылок 15264 · битых 1058
```

Разница — 66, и вся она одного рода: чужие документы ссылаются по номерам строк на
`types/order.ts` и `mocks/orders.ts`, куда задача ВСТАВИЛА строки. Дословно переехавшие
строки перенумеровывает контроллер; `refs_shift.py` здесь не запускался. Контроллер
его прогнал после этого замера — см. раздел 6, свип вернулся к 992.

Новых ссылок `файл:строка` задача не вводит вовсе: оба абзаца контракта называют места
цитатой — `batchPickShares`, `offcutAllocation`, `BatchOffer.batchNumber`,
`batchChipState`, — и резолверу их судить нечем.

Правка `orders-backend-contract.md` сделана **без изменения числа строк** (две строки
переписаны на месте, 63 и 67) ровно затем, чтобы чужие ссылки на этот файл не поехали:
первая версия правки добавляла буллет отдельной строкой и давала +3 битых ссылки
(`contract-sync-orders-bugs.md:187 → :109`, `api/orders.md → :126` и `→ :228`). После
перестройки свип вернулся к 1058 — ровно к числу, которое дают одни только вставки в код.
Ни на строку 63, ни на строку 67 этого файла ни один документ не ссылается
(`grep -rn "orders-backend-contract.md:[0-9]"` — ближайшие номера 5, 101, 105, 109).

## 6. Доработка после машинных проверок (раунд 1)

Из шести проверок контроллера красной была одна — `doc_claims.py`:

```
✗ roo_code/roo-context/api/orders.md:199 — код `ORDER_NOT_FOUND` не стоит в целевых строках ссылки
✗ roo_code/roo-context/api/orders.md:938 — код `ORDER_ITEM_NOT_FOUND` не стоит в целевых строках ссылки
утверждений о кодах отказа, ставших ложью: 2
```

`npm run verify` (125 файлов, 1925 тестов) и `npm run test:audit` (22 файла, 97 тестов) в
том же прогоне были зелёными, ссылочные свипы — тоже.

**Причина.** Оба утверждения опирались на КОРОТКИЕ ссылки — на строки 2847 и 3694 без
имени файла. `refs_shift.py` контроллера правит только ссылки с именем файла (в том же
абзаце он сдвинул ссылку с именем на `mockGetOrder` в `mocks/orders.ts`, а соседние
короткие — 1806, 2847 и прочие — не тронул). Строки, на которые они указывали, задача
сдвинула вставками в `mocks/orders.ts`: на участке после 994 сдвиг +21, после 3422 — +23.

Замер, какая именно из семи ссылок несла код (через сам `doc_claims`, его же разбор тел
функций):

```
$ python3 -I -c "... dc.target_text(lines,[(n,n)]) ..."
HEAD 2847 ORDER_NOT_FOUND=True   ' * refuses an unknown line: a silent success cannot be told '
WORK 2847 ORDER_NOT_FOUND=False  '  assertVersion(order, version)'
HEAD 3694 ORDER_ITEM_NOT_FOUND=True   '}'
WORK 3694 ORDER_ITEM_NOT_FOUND=False  '        consume.push({ ...allocation, quantity: take })'
```

То есть код нёс 2847 (комментарий над объявлением — `body()` разворачивает его в тело
функции) и 3694 (закрывающая `}` — то же тело). Остальные ссылки в обоих предложениях
были битыми ещё в HEAD и остаются унаследованными.

**Правка.** Два числа, ровно те, чьи строки переехали дословно: 2847 → 2868 и
3694 → 3717. Проверено, что новые номера несут код:

```
$ python3 -I -c "... dc.target_text(lines,[(n,n)]) ..."   # рабочее дерево
2868 ' * refuses an unknown line: a silent success cannot be told apart from "it was' ONF= True
3717 '}' OINF= True
```

Текст предложений не менялся — только цифры. Это важно: ключ наследования в `doc_claims`
— предложение с заменёнными на `#` цифрами, и переписанная формулировка превратила бы
старые ложные утверждения того же абзаца (например отрицание «ни одной» про `mockGetOrder`,
ложное и в HEAD) в «новые», то есть в красное.

```
$ python3 -I roo_code/workflows/doc_claims.py --root . roo_code/roo-context/api/orders.md     roo_code/plans/orders/orders-backend-contract.md roo_code/plans/api/audit/orders.md     roo_code/plans/bugs/contract-sync-orders-bugs.md     roo_code/roo-context/verify-runs/metal-trader-stage1-09b-line-batch-chip.md
утверждений о кодах отказа, ставших ложью: 0
RC=0
```

Ссылочный свип от правки не шелохнулся — до и после набор битых ссылок `api/orders.md`
совпадает построчно:

```
$ cd frontend_vue && CONTRACT_REFS=roo_code/roo-context/api/orders.md     ./node_modules/.bin/vitest run src/services/contractRefs.spec.ts
[ссылки] документов 1 · ссылок 549 · битых 73      # и до правки, и после
$ diff /tmp/links_before.txt /tmp/links_after.txt && echo IDENTICAL
IDENTICAL

$ cd frontend_vue && ./node_modules/.bin/vitest run src/services/contractRefs.spec.ts
[ссылки] документов 68 · ссылок 15264 · битых 992   # весь репозиторий, ровно уровень HEAD
```

Ни 2868, ни 3717 в списке битых нет (`grep -n "2868\|3717" /tmp/links_after.txt` —
ничего). Прогон задачи после правки:

```
$ cd frontend_vue && npm run test:audit
 Test Files  22 passed (22)
      Tests  97 passed (97)
```

`npm run verify` и проверку ссылок по всем outputs прогоняет контроллер — здесь они не
выдаются за пройденные; выше стоит только то, что действительно запускалось.
