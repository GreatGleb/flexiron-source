# Этап 1 · Задача 5д (первая половина) — мок предложений партий (Р9)

Ветка: `auto/night-2026-12-03-0021`. Дата: 2026-12-03.

Третий заход на этот кусок задачи 5 плана `metal-trader-stage1-plan.md`. Первые два
(`stage1-05e-batch-offers`, `stage1-05f-batch-offers`) не прошли приёмку — оба раза из-за
документов контракта и провода, которых в ЭТОЙ задаче нет вовсе: здесь только функция мока
и её спека.

## Что сделано

**`frontend_vue/src/services/mocks/warehouse.ts`** — добавлена функция
`mockGetBatchOffers(productId, { orderId?, lineId? }): BatchOffer[]`, стиль — по образцу
`mockGetOffcutOffers` (синхронная, не `async`).

- Партии берутся `batchesForProduct(productId)` — тем же порядком FIFO (дата прихода).
- `free` — `computeAvailable(b.quantityRemaining, reservedOn(b.id, { exceptLine }))`:
  буквально те же два помощника и тот же аргумент `exceptLine`, которыми
  `mockFifoAllocation` считает `availableQuantity` для той же партии. Второй формулы
  свободного в файле не заведено.
- `heldByLine` — `reservedForLineOnBatch(orderId, lineId, b.id)`, если `orderId`/`lineId`
  переданы, иначе `0`. `reservedForLineOnBatch` сам построен на фильтре по `RESERVATIONS` —
  том же хранилище, что и `findReservations` — а не на вычитании `quantityRemaining − free`.
- `orderId`/`lineId` — оба опциональны: у несохранённой строки их нет, и тогда `exceptLine`
  не строится — `heldByLine` отвечает `0`, а `free` не исключает ничьего резерва (исключать
  нечего, своего резерва по построению ещё нет).
- `unitCost: b.unitPrice` — без подстановки нуля: партия без цены приходит с `unitCost: null`.
  Это единственное расхождение с `mockFifoAllocation`, где неизвестная цена читается нулём
  (комментарий у `mockFifoAllocation` называет причину: модуль заказов не умеет хранить
  «неизвестно»). Здесь человек выбирает глазами, и пробел обязан остаться пробелом.
- Неизвестный `productId` — `throw deny(404, 'CATALOG_PRODUCT_NOT_FOUND')`. Код не новый:
  это тот же код, которым `mockAddOrderItem` в `mocks/orders.ts` отказывает несуществующему
  товару кодом `CATALOG_PRODUCT_NOT_FOUND`. `WarehouseRefusalCode` его не перечисляет (это код из домена
  заказов), но `deny()` принимает `WarehouseRefusalCode | string` ровно для таких
  одолженных кодов — новый код домена склада не заведён.
- **Блок стоит в самом конце файла**, после `deny()`, а импорт типа `BatchOffer` — отдельной
  строкой прямо перед блоком, а не в общем блоке типов наверху. Причина — та же, что уже
  объясняет позицию `deny()` в этом же файле: «на `mocks/warehouse.ts:<строка>` ссылаются 144
  места в документах контракта». Это измерено, а не предположено — см. раздел «Ссылки» ниже.

**`frontend_vue/src/types/warehouse.ts`** — не тронут. Задание разрешало править JSDoc
`BatchOffer.free` ровно при одном условии: если код отвечает не то, что комментарий обещает.
Комментарий говорит «за вычетом резервов ДРУГИХ строк и материала обрезков» — и то, и
другое верно: резервы других строк вычитает `reservedOn`, а материал обрезков уже вычтен
из `quantityRemaining` движением `offcut` (`writeMovement`/`syncBatchQuantities`), так что
второй раз вычитать его не нужно. Комментарий и код совпадают, поэтому файл не правился.

**Новый файл `frontend_vue/src/services/mocks/batch-offers.spec.ts`** — 7 случаев:

1. товар с партиями отдаёт непустой список, и `uomId` каждого предложения — единица
   партии (сверено с `batchesForProduct`, а не с константой);
2. у несохранённой строки (без `orderId`/`lineId`) `heldByLine` — `0` у каждого предложения;
3. неизвестный товар — `toMatchObject({ code: 'CATALOG_PRODUCT_NOT_FOUND', status: 404 })`,
   а не пустой список;
4. партия без назначенной цены (создана `mockCreateBatch` без `unitPrice`/
   `receivedUnitPrice` — посылка `batch.unitPrice === null` проверяется явно) — `unitCost:
   null`, не `0`;
5. чужой резерв уменьшает `free` (резерв на свежей партии, без `exceptLine`);
6. свой резерв `free` не уменьшает, `heldByLine` равен ему (резерв на свежей партии, с
   `exceptLine`);
7. **Л5**: `free` по партии с ОДНОВРЕМЕННО своим и чужим резервом совпадает с тем, что
   `mockFifoAllocation` (большой запрошенный объём, та же партия, тот же `exceptLine`)
   возвращает для той же партии в `allocations[].quantity`.

Партии под тесты 4–7 — свежесозданные `mockCreateBatch`, не сиды: кейсы изолированы друг от
друга и от посторонних резервов в общем хранилище `RESERVATIONS` (см. `#freshBatch`).

## Фактический вывод

```
$ cd frontend_vue && npx vitest run src/services/mocks/batch-offers.spec.ts

 Test Files  1 passed (1)
      Tests  7 passed (7)
```

```
$ cd frontend_vue && npx vue-tsc --noEmit -p tsconfig.json
(без вывода, exit 0)

$ cd frontend_vue && npx eslint --max-warnings=0 src/services/mocks/warehouse.ts src/services/mocks/batch-offers.spec.ts
(без вывода, exit 0)

$ cd frontend_vue && npx prettier --check src/services/mocks/warehouse.ts src/services/mocks/batch-offers.spec.ts
Checking formatting...
All matched files use Prettier code style!

$ cd frontend_vue && npm run dupes
... typescript │ 362 │ … │ 7842 (6.68%) │ …   (порог 10%, см. verify.md)
exit 0
```

Приёмка задачи — `npm run test:audit`:

```
$ cd frontend_vue && npm run test:audit

 Test Files  22 passed (22)
      Tests  97 passed (97)
```

Полный гейт (`npm run verify` = typecheck · lint · dupes · format:check · test:unit):

```
$ cd frontend_vue && npm run verify
...
[ссылки] документов 68 · ссылок 15314 · битых 1004
[контракт] сведено доменов: 17 · описано эндпоинтов: 175 из 175 · спроектировано впрок: 2

 Test Files  103 passed (103)
      Tests  1572 passed | 3 skipped (1575)
exit 0
```

`[контракт] 175 из 175` и `17 доменов` — те же числа, что до правки: эта задача не трогает
ни один документ контракта и не регистрирует маршрут, поэтому инвентарь `scanCode()` видит
ровно то же, что видел до неё. Это и обещал заголовок задания («ни один счётчик эндпоинтов
не сдвигается») — проверено, не принято на слово.

## Ссылки `файл:строка` на `mocks/warehouse.ts` — измерено, не предположено

Это ровно та причина, по которой первые две попытки этой задачи срывались (первая — правка
документа вне outputs, вторая — забракованные ссылки в переписанном пункте аудита). В этой
задаче документов контракта нет вообще, но строка внутри `mocks/warehouse.ts` — файл, на
который 144 места в документах контракта ссылаются по номеру строки, — и любая вставка
сдвигает то, что лежит ниже нее.

Проверено сравнением `npm run test:unit` **до** и **после** правки (`git stash` / `git stash
pop`, число `[ссылки] … битых N` и построчный отчёт по каждому документу):

- до правки: `битых 1004`;
- первый черновик (новая функция вставлена перед `// ─── Export ───`, новый тип — в общем
  блоке импортов наверху файла): `битых 1019` — выросло у трёх документов
  (`roo-context/api/warehouse.md` 67→76, `plans/api/audit/warehouse.md` 21→24 с ростом
  «глазами» 186→211, `plans/bugs/contract-sync-warehouse-bugs.md` 8→10);
- после переноса функции в конец файла (рядом с `deny()`), но с типом всё ещё в общем блоке
  импортов: `битых 1016` — `plans/api/audit/warehouse.md` вернулся к 21 (функция была
  причиной этой части), но `warehouse.md` и `contract-sync-warehouse-bugs.md` остались
  выше базы, и добавился четвёртый документ — `roo-context/api/analytics.md` (9→10,
  конкретно сломалась ссылка на `services/mocks/warehouse.ts:42` → `MOCK_SETTINGS`,
  сдвинутая на одну строку добавленным именем типа в общем блоке импорта);
- после переноса и самого импорта типа (`import type { BatchOffer } from
  '@/types/warehouse'` — отдельной строкой прямо перед новым блоком, в конце файла):
  `битых 1004` — **совпадает с базой документ-в-документ** (`diff` построчных отчётов по
  всем 68 документам — пусто).

Итог: ни функция, ни её импорт не сдвинули ни одной существующей строки, на которую
ссылается хоть один документ контракта. Старые битые ссылки (1004 — число, которое копилось
годами, см. `verify.md` «Два счётчика») этой задачей не чинились и не обязаны были.

## Что НЕ сделано и почему — не обойдено, а оставлено следующей задаче

- **Маршрута `batches/offers` в `mocks/index.ts` нет.** Контракт
  (`roo-context/api/warehouse.md`, раздел `GET /api/warehouse/batches/offers`) требует
  порядок разбора «раньше `/batches/{batch_id}`» — это провод, провод делает задача 9/вторая
  половина 5д, и без него маршрута заводить нельзя: ровно тот тип работы, который в прошлой
  попытке сдвинул счётчик эндпоинтов и был забракован. Функция экспортирована и ждёт
  вызывающего — это не недосмотр, а граница этой задачи, названная в самом задании.
- **`getBatchOffers` в `warehouseService.ts` нет** — по той же причине, тем же следующим
  шагом.
- **Проверка «чужой `orderId`» (раздел контракта: «неизвестный `productId` или чужой
  `orderId` — отказ») здесь не реализована.** Склад не хранит заказы: `orders.ts` уже
  импортирует `warehouse.ts`, и обратный импорт закрыл бы модуль в кольцо. Функция проверяет
  только существование товара (то, что ей действительно подвластно); принадлежность
  `orderId` вызывающему заказу — обязанность вызывающего слоя (провод в задаче 9), который
  и держит заказы. `orderId`/`lineId` в этой функции используются ровно для одной вещи —
  пары для `exceptLine`, — и не являются предметом проверки прав. Названо явно в комментарии
  у функции, чтобы при следующей попытке не читалось как забытое.

## Инверсия (Л9)

Обе половины формулы свободного проверены раздельно — так, чтобы несовпадение любой из них
(а не обеих разом совпадением в ноль) покраснело явно.

**1. `computeAvailable(...)` заменён на голый остаток партии** (`free: b.quantityRemaining`):

```
$ cd frontend_vue && npx vitest run src/services/mocks/batch-offers.spec.ts
 × чужой резерв уменьшает free
   AssertionError: expected 50 to be 30
 × free по партии совпадает с тем, что по ней же даёт FIFO (одно правило — одно число)
   AssertionError: expected 100 to be 93
 Tests  2 failed | 5 passed (7)
```

**2. `exceptLine` убран из `reservedOn`** (`reservedOn(b.id)` вместо
`reservedOn(b.id, { exceptLine })`):

```
$ cd frontend_vue && npx vitest run src/services/mocks/batch-offers.spec.ts
 × свой резерв free не уменьшает, а heldByLine равен ему
   AssertionError: expected 30 to be 50
 × free по партии совпадает с тем, что по ней же даёт FIFO (одно правило — одно число)
   AssertionError: expected 81 to be 93
 Tests  2 failed | 5 passed (7)
```

Обе правки отменены сразу после снятия вывода; финальный код — `free:
computeAvailable(b.quantityRemaining, reservedOn(b.id, { exceptLine }))`, подтверждено
повторным зелёным прогоном (раздел «Фактический вывод» выше).
