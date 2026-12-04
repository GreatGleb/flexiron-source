# Задача 9а — экранная часть К4: выбор партии

**Область:** экранная половина «Задачи 9 — К4: выбор партии» плана
`roo_code/plans/orders/metal-trader-stage1-plan.md`. Серверная половина (Р9) была написана
раньше и НЕ трогалась: маршрут `GET /api/warehouse/batches/offers`, `mockGetBatchOffers`,
`getBatchOffers`, операция `{ field: 'batchPicks', picks }`, `batchPickShares`,
`applyBatchPicks` и четвёртый аргумент `editLine` существовали до задачи и остались
побайтово прежними. Делался только экран, который всё это зовёт, — до задачи его не было
ни одного.

**Что тронуто.** Семь файлов правлены (`7 files changed, 257 insertions(+)` — удалённых строк
ноль), три созданы (191 + 228 + 277 строк), плюс этот журнал:

| файл | что |
|---|---|
| `src/types/features.ts` | поле `orderBatchPick: boolean` |
| `src/config/featureFlags.ts` | умолчание `orderBatchPick: true` в блоке флагов заказов |
| `tests/e2e/helpers/flags.ts` | `orderBatchPick: true` в `ALL_FLAGS_ENABLED` |
| `src/services/batchPickDraft.ts` | **новый** — весь счёт диалога |
| `src/services/batchPickDraft.spec.ts` | **новый** — 21 случай |
| `src/views/admin/orders/BatchPickModal.vue` | **новый** — диалог на `AppModal` |
| `src/views/admin/orders/OrderItemsTable.vue` | кнопка `line-batch-pick-btn`, событие `batchPick` |
| `src/views/admin/orders/OrderCardPage.vue` | склад, товар, диалог, применение через `editLine` |
| `src/i18n/admin/orders.ts` | 19 ключей × 3 языка |
| `src/styles/admin/orders_card.css` | блок `batch-pick-*` и модификатор `is-over-free` |

`services/orderLineCells.ts`, `composables/useOrderCard.ts` и их спеки были в разрешённых
файлах задачи, но **не понадобились**: `isFrozenLine` уже есть, а `editLine` уже принимает
`pickSource` — дописывать туда было бы нечего, и второй путь применения правки запрещён
самой задачей.

---

## 1. Флаг Р12 — три места регистрации

До задачи флага не было нигде:

```
$ cd frontend_vue && grep -rn "orderBatchPick" src tests
exit=1 (ни строки вывода)
```

После — ровно три объявления, по одному в каждом обязательном файле (питфолл #48):

```
$ cd frontend_vue && grep -n "orderBatchPick" src/types/features.ts src/config/featureFlags.ts tests/e2e/helpers/flags.ts
tests/e2e/helpers/flags.ts:52:  orderBatchPick: true,
src/config/featureFlags.ts:74:  orderBatchPick: true,
src/types/features.ts:62:  orderBatchPick: boolean
```

Три списка сошлись по длине — 53 ключа в каждом, и это на один больше, чем на HEAD:

```
$ cd frontend_vue
$ git show HEAD:frontend_vue/src/types/features.ts | grep -cE "^  [a-zA-Z]+: boolean"
52
$ grep -cE "^  [a-zA-Z]+: boolean" src/types/features.ts
53
$ grep -cE "^  [a-zA-Z]+: true," tests/e2e/helpers/flags.ts
53
$ grep -cE "^  [a-zA-Z]+: (true|false)," src/config/featureFlags.ts
53
```

### Инверсия Л7 — третье место проверяется машиной, а не глазами

`ALL_FLAGS_ENABLED` аннотирован типом `FeatureFlags`, значит забытый там флаг обязан ронять
typecheck. Проверено снятием строки:

```
$ cd frontend_vue && python3 -c "...удалить 'orderBatchPick: true,' из tests/e2e/helpers/flags.ts..."
$ npm run typecheck
tests/e2e/helpers/flags.ts(12,14): error TS2741: Property 'orderBatchPick' is missing in type
'{ adminDashboard: true; … 41 more …; financeDocumentArchive: true; }' but required in type 'FeatureFlags'.
```

Строка возвращена, typecheck снова чист (`npm run typecheck` → exit 0, пустой вывод),
`git diff --stat tests/e2e/helpers/flags.ts` → `1 file changed, 1 insertion(+)`.

Читается флаг в таблице товаров через общий композабл, своего чтения `featureFlags` в
представлении нет:

```
$ cd frontend_vue && grep -n "useFeatureFlag\|batchPickOn" src/views/admin/orders/OrderItemsTable.vue
4:import { useFeatureFlag } from '@/composables/useFeatureFlag'
119:const batchPickOn = useFeatureFlag('orderBatchPick')
477:                v-if="batchPickOn && !isFrozenLine(item)"
```

---

## 2. Предел по партии — выражение и откуда оно списано

Сервер отказывает кодом `BATCH_PICK_EXCEEDS_FREE` в одном-единственном месте — функции
`batchPickShares` (`services/orderLines.ts`), и выражение там такое:

```
$ cd frontend_vue && grep -rn "BATCH_PICK_EXCEEDS_FREE" src --include=*.ts | grep -v spec
src/services/orderLines.ts:750:    if (pick.quantity > offer.free + 1e-9) throw new Error('BATCH_PICK_EXCEEDS_FREE')
src/services/mocks/orders.ts:5371:  BATCH_PICK_EXCEEDS_FREE: 422,
src/services/orderLineEdits.ts:735:  ['BATCH_PICK_EXCEEDS_FREE', 'orders.error_batch_pick_exceeds_free'],
```

Вторая и третья строки — каталог статуса и каталог фразы, а не второе правило: сравнение
записано один раз.

**Что такое `free`.** Его считает `mockGetBatchOffers`:
`computeAvailable(b.quantityRemaining, reservedOn(b.id, { exceptLine }))`, где `exceptLine` —
пара «заказ + строка» самой строки. То есть `reservedOn` складывает резервы ВСЕХ строк,
**кроме этой**, и вычитает их из остатка. Следствие, на котором и строится предел:

- резервы ЧУЖИХ строк в `free` **не входят** (они вычтены);
- то, что держит ЭТА строка, в `free` **входит** (её резерв исключён из вычитаемого).

`heldByLine` приходит отдельным полем (`reservedForLineOnBatch`) и нужен для показа, а не для
счёта: прибавлять или вычитать его из предела значило бы завести второй ответ на вопрос
«сколько можно взять».

**Что повторено в диалоге.** Ровно это число, названное в единице строки:

```
$ cd frontend_vue && sed -n '/^export function pickLimit/,/^}/p' src/services/batchPickDraft.ts
export function pickLimit(offer: BatchOffer, scope: DraftScope): number {
  return fromWarehouseQuantity(offer.free, scope.lineUomId, scope.measure)
}
$ sed -n '/^export function exceedsLimit/,/^}/p' src/services/batchPickDraft.ts
export function exceedsLimit(quantity: number, offer: BatchOffer, scope: DraftScope): boolean {
  return quantity > pickLimit(offer, scope) + FREE_TOLERANCE
}
```

`FREE_TOLERANCE` — те же `1e-9`, что у сервера, и объявлена она одной строкой с объяснением.
Арифметики над `free` в модуле нет никакой: `fromWarehouseQuantity` — граница Р4 из
`domain/measure.ts`, своей формулы пересчёта диалог не имеет.

Подтверждение, что чужой резерв в `free` уже вычтен, — спека мока, написанная раньше задачи
(`services/mocks/order-batch-picks.spec.ts`, случай «BATCH_PICK_EXCEEDS_FREE — пик больше
свободного с учётом ЧУЖОГО резерва»): партия на 10, чужой резерв 8, `offer.free` равен 2,
`offer.heldByLine` равен 0. Та же пара чисел проверяется и в черновике — случай «не прибавляет
и не вычитает удержание ЭТОЙ строки» (`free: 2, heldByLine: 8` даёт предел 2).

---

## 3. Граница Р4 — единственный переход и его направление

Количество вводится в единице СТРОКИ, в `BatchPick.quantity` уезжает единица ПАРТИИ. Переход
один, в `draftToPicks`, и делает его `toWarehouseQuantity`:

```
$ cd frontend_vue && grep -n "toWarehouseQuantity\|fromWarehouseQuantity" src/services/batchPickDraft.ts
13: * количество в единице ПАРТИИ — границу Р4 переходит `toWarehouseQuantity`, и
15: * направление — `fromWarehouseQuantity` в `pickLimit`. Обе функции домена
19:import { fromWarehouseQuantity, toWarehouseQuantity, type LineMeasure } from '@/domain/measure'
99:  return fromWarehouseQuantity(offer.free, scope.lineUomId, scope.measure)
138: * переходит оно `toWarehouseQuantity`. У товара со складом в тоннах и продажей
159:      quantity: toWarehouseQuantity(quantity, scope.lineUomId, scope.measure),
```

Шесть вхождений, из них **вызовов два** — строки 99 и 159, по одному на направление.
Остальное: один импорт и три упоминания имён в комментариях.

---

## 4. Счёт отделён от разметки

```
$ cd frontend_vue && grep -n "vue" src/services/batchPickDraft.ts
5: * (`views/admin/orders/BatchPickModal.vue`) рисует и зовёт, а считает этот
exit=0
```

Единственное вхождение слова — имя файла в комментарии; ни одного `import … from 'vue'`
в модуле нет. Диалог зовёт модуль и ничего не считает сам.

---

## 5. Один путь применения выбора

```
$ cd frontend_vue && grep -rn "field: 'batchPicks'" src/views src/composables
src/views/admin/orders/OrderCardPage.vue:1026:    { field: 'batchPicks', picks },
src/composables/useOrderCard.spec.ts:585:      { field: 'batchPicks', picks: [{ batchId: OFFER.batchId, quantity: 10 }] },
src/composables/useOrderCard.spec.ts:621:      { field: 'batchPicks', picks: [{ batchId: OFFER.batchId, quantity: 11 }] },
src/composables/useOrderCard.spec.ts:656:        { field: 'batchPicks', picks: [{ batchId: FACTUAL.batchId, quantity: 10 }] },
```

Одно место в коде (остальные три — спека, написанная до задачи). Там же единственный вызов:
`editLine(line.id, 'item', { field: 'batchPicks', picks }, { offers, product })`.

```
$ cd frontend_vue && grep -rn "LineEditContext\|batchOffers:\|measureSource:" src/views src/composables
src/composables/useOrderCard.ts:42:  type LineEditContext,
src/composables/useOrderCard.ts:201:    Array<{ lineId: string; kind: LineKind; op: LineEditOp; ctx: LineEditContext }>
src/composables/useOrderCard.ts:1563:    const ctx: LineEditContext = {
src/composables/useOrderCard.ts:1567:            batchOffers: pickSource.offers,
src/composables/useOrderCard.ts:1571:            measureSource: {
```

`LineEditContext` собирается ровно в одном месте — внутри `editLine`. Карточка его не строит
и не может: она передаёт `pickSource`, остальное `editLine` собирает сам.

Отказ показывается существующим способом — `editLine` ловит исключение и делает
`toast.error(t(lineEditErrorKey(e)))`; своего `catch` вокруг правки в карточке нет, второй
фразы отказа не заведено.

---

## 6. Имена классов CSS были свободны

Снято ДО объявления (питфолл #12 — BEM-модификаторы, питфолл #73 — глобальный `<style>` без
`scoped` тоже считается):

```
$ cd frontend_vue && grep -rn "\.batch-pick" src --include=*.css --include=*.scss --include=*.vue
exit=1 (ни строки вывода)
$ grep -rn "is-over-free\|batch-pick-table\|batch-pick-summary\|batchPickDraft" src tests
exit=1 (ни строки вывода)
```

`batch-pick` до задачи встречался только как `data-test` страницы резки
(`warehouse-cutting-batch-pick`) — это атрибут, не класс, и к заказам он не относится.

Имя иконки проверено по `SvgIcon.vue` (питфолл #17): `package` в списке есть. Диалог
импортирует свой CSS сам (питфолл #16) — `import '@styles/admin/orders_card.css'`.

---

## 7. Инверсии Л9 — каждая с выводом

### 7.1 Снять ограничение сверху — краснеет «больше свободного нельзя»

`pickLimit` заменена на `return Number.POSITIVE_INFINITY`:

```
$ cd frontend_vue && npx vitest run src/services/batchPickDraft.spec.ts
× совпадает со свободным партии, когда единицы строки и партии совпадают
× называет то же свободное в единице СТРОКИ: 0,1 т свободно = 100 кг
× не прибавляет и не вычитает удержание ЭТОЙ строки
× больше свободного — нельзя
× на товаре со складом в тоннах судит по тем же 100 кг
× одна партия сверх свободного блокирует применение и названа поимённо
Test Files  1 failed (1)
     Tests  6 failed | 15 passed (21)
```

Разбор ключевого падения:

```
FAIL src/services/batchPickDraft.spec.ts > overLimitBatches и draftBlocked >
     одна партия сверх свободного блокирует применение и названа поимённо
AssertionError: expected [] to deeply equal [ 'whb-002' ]
```

То есть без предела «применять нельзя» перестаёт срабатывать — ровно то, что инверсия и
должна была показать.

### 7.2 Класть в `BatchPick.quantity` единицу СТРОКИ — краснеет товар «тонны/килограммы»

`toWarehouseQuantity(...)` в `draftToPicks` заменено на голое `quantity`:

```
$ cd frontend_vue && npx vitest run src/services/batchPickDraft.spec.ts
× переводит количество строки в единицу ПАРТИИ: 100 кг → 0,1 т
Test Files  1 failed (1)
     Tests  1 failed | 20 passed (21)

FAIL … > draftToPicks > переводит количество строки в единицу ПАРТИИ: 100 кг → 0,1 т
AssertionError: expected [ { batchId: 'whb-001', …(1) } ] to deeply equal [ { batchId: 'whb-001', …(1) } ]
  [
    {
      "batchId": "whb-001",
-     "quantity": 0.1,
+     "quantity": 100,
    },
  ]
```

Сто тонн вместо ста килограммов — и спека это видит. Обе правки откачены, набор снова
зелёный: `Test Files 1 passed (1) · Tests 21 passed (21)`.

### 7.3 Приёмка самой инверсии (питфолл #71)

Оба раза краснело — значит ломалось то самое место, и вывод о зрячести спеки законен. Третья
инверсия (та же `pickLimit` → `Infinity`) прогнана ещё и против разметки диалога, и там
покраснели три проверки из двенадцати: «показывает свободное в единице ПАРТИИ и в единице
СТРОКИ», «поле ограничено сверху пределом в единице строки», «больше свободного — применить
нельзя, рядом причина». То есть предел держит одновременно подпись, атрибут `max` и
блокировку кнопки — все три из одной функции.

---

## 8. Поведение диалога и кнопки — чем проверено

Машинная приёмка задачи (`npm run verify`, `npm run test:audit`) компонентов не
отрисовывает: слой компонентных тестов в проекте есть, но спека к `OrderItemsTable` и к
`BatchPickModal` в разрешённые файлы задачи не входила, а Playwright задача запускать прямо
запрещает. Поэтому отрисовка проверена **разовым стендом вне репозитория** — конфиг и
проверки лежат в `/tmp`, в дерево не попали ни одним файлом (`git status --short` ниже это
показывает). Стенд собирает те же модули проекта через `@vitejs/plugin-vue` и те же алиасы.

Команда и вывод:

```
$ cd frontend_vue && npx vitest run --config /tmp/.../probe/vitest.config.ts
Test Files  2 passed (2)
     Tests  14 passed (14)
```

Что в этих четырнадцати (имена — дословно из стенда):

**Кнопка в строке** (`table.probe.ts`, 3):
- «флаг включён, строка черновик — кнопка есть, событие несёт строку» — кнопка ровно одна,
  клик даёт `batchPick` с объектом строки (`{ id: 'item-1' }`);
- «флаг выключен — кнопки нет» — `featureFlags.orderBatchPick = false` даёт ноль кнопок;
- «замороженная строка — кнопки нет, а у соседней черновой есть» — две строки, у первой
  `documentIssued = true`: кнопка одна, и она во второй строке.

**Диалог** (`modal.probe.ts`, 11), на товаре `prod-003` (склад в тоннах, продажа в
килограммах, коэффициент 1000), партия со свободным 0,15 т, строка на 200 кг:
- корень несёт `data-test="order-batch-pick-modal"` — атрибут долетает через `Teleport`
  (питфолл #23: `AppModal` уже чинён `inheritAttrs: false`);
- свободное показано дважды: `0.15 t` и `150 kg`;
- поставщик приходит переводом поля (`Metal Supply`), а не как строка;
- себестоимость есть при `canSeeCost: true` и отсутствует при `false`;
- длина хлыста и факт. вес — только у партий, где заданы: у двух партий, из которых одна
  несёт `pieceLengthM: 6` и `actualWeightPerUnitKg: 1010`, клетки дают `['6', '']` и
  `['1010', '']`, а когда их нет ни у кого — колонок нет вовсе;
- `max` поля равен `150` — пределу в единице строки;
- ввод `100` даёт `apply` с `[{ batchId: 'whb-001', quantity: 0.1 }]` — то есть 0,1 т,
  **не 100 т**;
- итог при вводе `120` читается `Picked 120 of 200 kg`;
- ввод `151` блокирует «Применить», рядом встаёт причина `over: B-0001`, и клик по
  заблокированной кнопке не испускает ничего;
- ровно `150` применять можно — уезжает `0.15` т;
- «Авто (FIFO)» испускает `null`, и делает это даже при перебранном черновике;
- начальный черновик берёт доли с `pinned: true`: при раскладке «40 выбрано руками + 60
  добрано FIFO» поля читаются `'40'` и `''`.

Стенд — не часть приёмки и в репозитории его нет; он доказывает поведение здесь и сейчас,
а постоянной охраной этих мест остаётся e2e, который задача запускать не вправе.

---

## 9. Машинная приёмка

```
$ cd frontend_vue && npm run verify
exit=0
[ссылки] документов 68 · ссылок 15264 · битых 993
[контракт] сведено доменов: 17 · описано эндпоинтов: 176 из 176 · спроектировано впрок: 1
Test Files  124 passed (124)
     Tests  1909 passed | 3 skipped (1912)

$ cd frontend_vue && npm run test:audit
exit=0
Test Files  22 passed (22)
     Tests  97 passed (97)
```

**Один прогон из четырёх упал не на коде, и это записано, а не скрыто.** Четвёртый запуск
`npm run verify` вернул exit=1 с `Errors 1 error`:

```
Error: [vitest-pool]: Failed to start forks worker for test files
  …/src/services/mocks/config-notifications-finance-refusals.spec.ts
Caused by: Error: [vitest-pool-runner]: Timeout waiting for worker to respond
Test Files  123 passed (123)
```

Упал не тест, а запуск воркера, и на файле, которого задача не касалась (`git status` его не
показывает). Шёл он при двух параллельных прогонах на машине. Атрибуция замером, как велит
`verify.md`: отдельный запуск на свободной машине — `exit=0`, `Test Files 124 passed (124)`,
`Tests 1909 passed | 3 skipped (1912)`, ошибок ноль. Итог: три зелёных прогона против одного
падения инструмента под нагрузкой.

Новых эндпоинтов задача не вводит — `getBatchOffers` и `getProduct` существовали и описаны
в контракте, поэтому счётчик контракта не сдвинулся (176 из 176).

Состояние дерева — ровно разрешённые файлы, ни одного снимка Playwright:

```
$ git status --short
 M frontend_vue/src/config/featureFlags.ts
 M frontend_vue/src/i18n/admin/orders.ts
 M frontend_vue/src/styles/admin/orders_card.css
 M frontend_vue/src/types/features.ts
 M frontend_vue/src/views/admin/orders/OrderCardPage.vue
 M frontend_vue/src/views/admin/orders/OrderItemsTable.vue
 M frontend_vue/tests/e2e/helpers/flags.ts
?? frontend_vue/src/services/batchPickDraft.spec.ts
?? frontend_vue/src/services/batchPickDraft.ts
?? frontend_vue/src/views/admin/orders/BatchPickModal.vue
?? roo_code/roo-context/verify-runs/metal-trader-stage1-09a-batch-pick-modal.md
```

---

## 10. Ссылки документов, которые сдвинула эта правка

Правка вставляет строки в `config/featureFlags.ts` (+4 после блока флагов заказов),
`types/features.ts` (+1) и `OrderCardPage.vue` (+1, +4, +73, +1, +9). Ни одна существующая
строка в этих файлах не изменена — только добавлены новые. Поэтому номера в чужих документах
уехали, а содержимое строк осталось ДОСЛОВНО прежним. Проверено сравнением
`git show HEAD:<файл>` со сдвинутым местом текущего файла:

```
featureFlags.ts:75    -> 79     дословно: True
featureFlags.ts:78    -> 82     дословно: True
featureFlags.ts:78-81 -> 82-85  дословно: True
featureFlags.ts:84-91 -> 88-95  дословно: True
types/features.ts:64  -> 65     дословно: True
types/features.ts:67  -> 68     дословно: True
OrderCardPage.vue:300-302   -> 305-307    дословно: True
OrderCardPage.vue:1065      -> 1143       дословно: True
OrderCardPage.vue:1944-1949 -> 2023-2028  дословно: True
featureFlags.ts:4-82  -> 4-86   дословно: False  ← блок вырос, см. ниже
```

Всего таких ссылок 21 в девяти документах трёх проверяемых каталогов
(`roo-context/api`, `plans/api/audit`, `plans/bugs`). Правка номеров в них — работа
контроллера: сами документы в разрешённые файлы задачи не входят, а `refs_shift.py` задача
запускать не вправе.

**Отдельная находка, не чинимая этой задачей.** Три ссылки указывают на блок умолчаний
целиком — от `const defaults: FeatureFlags = {` до его закрывающей скобки, — и рядом с каждой
стоит утверждение «52 ключа»:
`roo-context/api/00-conventions.md` (дважды) и `plans/api/audit/00-решения-владельца.md`
(однажды). Ключей теперь 53, и блок кончается строкой 86. Это не сдвиг номера, а устаревшее
число: сдвинуть его нельзя, надо переписать. Документы лежат вне разрешённых файлов задачи и
вне её источников, поэтому находка записана здесь, а не исправлена молча.

---

## 11. Линзы

| Линза | Чем проверена | Итог |
|---|---|---|
| Л1 реактивность | чтение `BatchPickModal.vue`: `watch` без `deep`, без `structuredClone` и `toRaw`; поле держит ТЕКСТ, поэтому `NaN` от `v-model.number` (#25) невозможен по построению; многооператорных inline-обработчиков нет (#67) — `format:check` зелёный | чисто |
| Л2 i18n | `npx vitest run src/i18n` → `Test Files 2 passed · Tests 9 passed`; все 19 новых ключей по три раза (`grep -c "batch_pick_col_number"` → 3); поставщик через `tf`, единицы через `unitLabel` | чисто |
| Л3 контракт | новых эндпоинтов нет; `[контракт] … 176 из 176` не сдвинулся | чисто |
| Л4 мок = правда | `services/mocks/*` не тронут ни одной строкой (`git status`) | неприменима |
| Л5 один источник | грепы §5: одно место правки `batchPicks`, один сборщик `LineEditContext`, один предел, два вызова границы Р4; `npm run dupes` внутри `verify` зелёный | чисто |
| Л6 UI/CSS | грепы §6: имена свободны, модификатор BEM, свой CSS импортирован, имя иконки существует | чисто |
| Л7 права и флаги | §1 целиком, включая инверсию с покраснением typecheck; кнопка под флагом И под `isFrozenLine` — проверено стендом §8 | чисто |
| Л8 потеря данных | правка идёт тем же `editLine` в `pendingLineEdits` — clean-slate как у всех прочих правок строки; своего пути сохранения не заведено | чисто |
| Л9 тесты | две обязательные инверсии §7 с выводом, плюс приёмка самой инверсии; `draftBlocked` проверяется и на «нельзя», и на «можно» (утверждение не устраивается бездействием, #68) | чисто |
| Л10 целостность | роутер не тронут; `npm run verify` → exit 0 | чисто |

**Вердикт: чистый свип.** Итераций 3 (1 проверка починки после форматирования `BatchPickModal.vue`,
2 полных свипа). Находок уровня блокер и существенная за прогон — 0. Находка §10 про «52 ключа»
лежит вне области задачи и записана как находка, свип она не пачкает.
