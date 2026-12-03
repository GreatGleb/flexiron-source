# Цикл проверок: stage1-03v-measure-boundary (`domain/measure.ts`, часть 3 задачи 3)

Задачу 3 плана `roo_code/plans/orders/metal-trader-stage1-plan.md` брали трижды и ни разу не
приняли: `stage1-03-measure` — eslint (`.sort()` без компаратора); `stage1-03r-measure-graph` —
журнал назвал покраснение, которого инверсия дать не могла; `stage1-03s-measure-domain` — запасной
путь `rebindWithoutEdges` отвечал на вопрос «создаёт ли фактический вес связь с килограммами»
иначе, чем основной путь. Эта задача — третья (последняя) из трёх частей, на которые разрезана
задача 3: первая (`stage1-03t-measure-graph`) написала `productMeasure`, `convertQuantity`,
`priceIn`, `priceText`; вторая (`stage1-03u-measure-batch-actuals`) — `withBatchActuals`,
`convertibleUnits`, `wholePieces`; ни одна не трогается. Здесь дописаны `toWarehouseQuantity` и
`fromWarehouseQuantity` (Р4 — единственная граница строка ↔ партия) и принято решение по
`resolveOffcutWeight` (Л5).

Правила этой задачи, ровно по формулировке задания: журнал называет только те покраснения, которые
автор видел на экране, с командой и выводом; второй формулы пересчёта не заводить ни под каким
видом.

## Код

`toWarehouseQuantity(lineQty, lineUnit, m)` и `fromWarehouseQuantity(whQty, lineUnit, m)` —
тонкие обёртки над уже написанным `convertQuantity`: своей арифметики пересчёта в них нет. Мера
`null` — возвращается исходное количество без изменений (явный `if (m === null) return …`,
раньше любого обращения к `m.baseUomId`). Мера есть, но у неё нет пути до `lineUnit` (нужного ключа
в `perBase` нет) — `convertQuantity` сам отвечает `null`, обёртка подставляет `?? lineQty` —
тоже исходное количество, без второй проверки «есть ли ключ». Оба случая дают множитель 1 одним и
тем же способом (отсутствие результата у `convertQuantity`), а не двумя разными проверками с
разным поведением.

## Таблица: функция → случаи спеки

| Функция | Случаи `measure.spec.ts`, которые её проверяют |
|---|---|
| `toWarehouseQuantity` / `fromWarehouseQuantity` | товар продаётся в кг, хранится в т: 100 кг строки = 0.1 т партии и обратно; мера `null` — множитель 1, исходное количество без изменений (обе функции); мера есть, но не знает единицы строки (`uom-kg` у меры трубы без веса) — множитель 1, исходное количество без изменений (обе функции); обратимость — `fromWarehouseQuantity(toWarehouseQuantity(q, …), …) = q` на мере с нетривиальным путём строка→штуки→метры (труба, хлыст 6 м: 120 шт → 720 м → 120 шт) |

Случаи прежних частей (`stage1-03t`, `stage1-03u`) не правились — новый `describe` добавлен
отдельным блоком, импорт дополнен двумя именами.

## Решение по `resolveOffcutWeight` (Л5) — перенос НЕ сделан

Задание разрешает перенос линейной ветки `resolveOffcutWeight` (`domain/cutting.ts`) на
`convertQuantity`, только если это не требует новой подписи, нового аргумента со справочником
пересчётов и не требует правки вызывающих. Проверено по коду, а не на словах.

Линейная ветка сегодня (`domain/cutting.ts`, функция `resolveOffcutWeight`, ветка
`offcut.offcutType === 'linear'`) получает `product` типа:

```ts
product: {
  fieldValues?: { fieldId: string; value: unknown }[]
  weightPerWarehouseUnitKg?: number | null
  warehouseUomId?: string | null
} | null
```

Чтобы посчитать тот же пересчёт через `convertQuantity`, функции нужна `LineMeasure`, а
`productMeasure(p, conversions)` (которая её строит) требует `p.saleUomId` и, главное,
`conversions: UomConversion[]` (справочник `settings.conversions`) — ни того, ни другого
`resolveOffcutWeight` сегодня не получает. Добавить их можно только новым параметром — то есть
новой подписью, что задание прямо запрещает. Альтернатива — построить суррогатную меру внутри
`resolveOffcutWeight` без настоящего справочника — это и есть вторая реализация того же правила
пересчёта («длина/вес куска → кг»), от которой задача 3 как раз уходит (Л5, формулировка задания:
«второй формулы пересчёта не заводить ни под каким видом»).

Проверка по вызывающим — ни один не передаёт ни `saleUomId`, ни `conversions`, значит перенос
потребовал бы правки всех трёх, а они в эту задачу не входят:

```
$ grep -n "resolveOffcutWeight" src/composables/useWarehouseOffcutCreate.ts src/composables/useWarehouseOffcutCard.ts src/composables/useWarehouseCutting.ts -A6
src/composables/useWarehouseOffcutCard.ts:15:import { resolveOffcutWeight } from '@/domain/cutting'
src/composables/useWarehouseOffcutCard.ts-16-import { useDirtyCheck } from './useDirtyCheck'
src/composables/useWarehouseOffcutCard.ts-17-import { useToast } from './useToast'
src/composables/useWarehouseOffcutCard.ts-18-import { useTranslatedField } from './useTranslatedData'
src/composables/useWarehouseOffcutCard.ts-19-import type {
src/composables/useWarehouseOffcutCard.ts-20-  WarehouseOffcut,
src/composables/useWarehouseOffcutCard.ts-21-  OffcutPatchPayload,
--
src/composables/useWarehouseOffcutCard.ts:252:      ? resolveOffcutWeight({
src/composables/useWarehouseOffcutCard.ts-253-          offcut: { ...offcut.value, quantity: 1 },
src/composables/useWarehouseOffcutCard.ts-254-          product: batchProduct.value,
src/composables/useWarehouseOffcutCard.ts-255-        })
src/composables/useWarehouseOffcutCard.ts-256-      : null,
src/composables/useWarehouseOffcutCard.ts-257-  )
src/composables/useWarehouseOffcutCard.ts-258-
src/composables/useWarehouseOffcutCreate.ts:8:import { resolveOffcutWeight } from '@/domain/cutting'
src/composables/useWarehouseOffcutCreate.ts-9-import type { OffcutCreatePayload, WarehouseOffcut, BatchListItem } from '@/types/warehouse'
src/composables/useWarehouseOffcutCreate.ts-10-import type { Product, ProductListItem } from '@/types/product'
src/composables/useWarehouseOffcutCreate.ts-11-import { errorMessageKey } from '@/services/apiErrorCode'
src/composables/useWarehouseOffcutCreate.ts-12-// ─── Location compose helper (same pattern as useWarehouseBatch / useWarehouseOffcutCard) ──
src/composables/useWarehouseOffcutCreate.ts-13-function composeLocation(rack: string, row: string, cell: string, notes: string): string | null {
src/composables/useWarehouseOffcutCreate.ts-14-  const parts: string[] = []
--
src/composables/useWarehouseOffcutCreate.ts:253:    resolveOffcutWeight({
src/composables/useWarehouseOffcutCreate.ts-254-      offcut: {
src/composables/useWarehouseOffcutCreate.ts-255-        quantity: form.quantity,
src/composables/useWarehouseOffcutCreate.ts-256-        offcutType: form.offcutType ?? null,
src/composables/useWarehouseOffcutCreate.ts-257-        lengthMm: form.lengthMm,
src/composables/useWarehouseOffcutCreate.ts-258-        widthMm: form.widthMm,
src/composables/useWarehouseOffcutCreate.ts-259-        thicknessMm: form.thicknessMm,
src/composables/useWarehouseCutting.ts:11:  resolveOffcutWeight,
src/composables/useWarehouseCutting.ts-12-  type OffcutWeightResult,
src/composables/useWarehouseCutting.ts-13-  type ConsumptionFailureReason,
src/composables/useWarehouseCutting.ts-14-  type CuttingConsumption,
src/composables/useWarehouseCutting.ts-15-} from '@/domain/cutting'
src/composables/useWarehouseCutting.ts-16-import { roundQuantity } from '@/domain/quantity'
src/composables/useWarehouseCutting.ts-17-import { ensureProductNames } from './useProductNames'
--
src/composables/useWarehouseCutting.ts:256:   * Спрашивается у того же `resolveOffcutWeight`, что и на карточке обрезка, и в
src/composables/useWarehouseCutting.ts-257-   * форме его создания: три экрана, один расчёт. Считается для ОДНОГО куска —
src/composables/useWarehouseCutting.ts-258-   * `quantity` подменяется единицей, потому что вес куска к их числу не относится.
src/composables/useWarehouseCutting.ts-259-   */
src/composables/useWarehouseCutting.ts-260-  function derivedWeight(row: CuttingRow): OffcutWeightResult {
src/composables/useWarehouseCutting.ts:261:    return resolveOffcutWeight({
src/composables/useWarehouseCutting.ts-262-      offcut: {
src/composables/useWarehouseCutting.ts-263-        quantity: 1,
src/composables/useWarehouseCutting.ts-264-        offcutType: row.offcutType,
src/composables/useWarehouseCutting.ts-265-        lengthMm: row.lengthMm,
src/composables/useWarehouseCutting.ts-266-        widthMm: row.widthMm,
src/composables/useWarehouseCutting.ts-267-        thicknessMm: row.thicknessMm,
```

(Вывод — дословная копия `grep`, ничего не сокращено и не достроено руками.) Ни в одном месте
`product:` не содержит `saleUomId` или `conversions` — `batchProduct.value` (карточка обрезка) и
объекты, собранные вручную в форме создания и в резке, несут только `fieldValues`,
`weightPerWarehouseUnitKg`, `warehouseUomId`.

**Чего функции не хватает:** справочника статических правил пересчёта (`settings.conversions`,
`UomConversion[]`) и единицы продажи товара (`saleUomId`) — без них `productMeasure` не строит
`LineMeasure`, а без неё `convertQuantity` считать нечем.

**Решение: перенос не делается.** `domain/cutting.ts` не тронут. `cutting.spec.ts` и
`offcutWeight.spec.ts` не трогались ни разу (ни код, ни ожидания) и остаются зелёными как есть
(прогон ниже).

```
$ cd frontend_vue && npx vitest run src/domain/cutting.spec.ts src/domain/offcutWeight.spec.ts
 Test Files  2 passed (2)
      Tests  58 passed (58)
$ echo $?
0
```

## Покрытие

```
$ cd frontend_vue && npm run test:unit:coverage
...
File               | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
-------------------|---------|----------|---------|---------|-------------------
All files          |     100 |    99.55 |     100 |     100 |
 cutting.ts        |     100 |    97.14 |     100 |     100 | 155,324
-------------------|---------|----------|---------|---------|-------------------
Statements   : 100% ( 589/589 )
Branches     : 99.55% ( 446/448 )
Functions    : 100% ( 148/148 )
Lines        : 100% ( 487/487 )
$ echo $?
0
```

`measure.ts` снова не печатается отдельной строкой — у него 100 % по всем четырём метрикам (как у
`stage1-03u`), и он учтён в строке «All files»: 589 выражений и 148 функций против 583 и 146 в
замере `stage1-03u` — разница (6 выражений, 2 функции) ровно новый код этой части (две функции,
`if` внутри каждой и выражение `?? lineQty` / `?? whQty`). Единственная непокрытая пара строк
(155, 324) по-прежнему принадлежит `cutting.ts` и этой задачей не создана и не изменена — `cutting.ts`
не тронут, см. решение выше. Общий процент веток чуть вырос (99.55 против 99.54 у `stage1-03u`)
за счёт роста знаменателя, а не за счёт новой непокрытой ветки в `measure.ts`.

## Линза Л9 — инверсия (обязательна по заданию)

**Инверсия — `toWarehouseQuantity` возвращает исходное количество без пересчёта.**

```diff
 export function toWarehouseQuantity(lineQty: number, lineUnit: string, m: LineMeasure | null): number {
-  if (m === null) return lineQty
-  return convertQuantity(lineQty, lineUnit, m.baseUomId, m) ?? lineQty
+  return lineQty
 }
```

```
$ cd frontend_vue && npx vitest run src/domain/measure.spec.ts --reporter=verbose
...
 × src/domain/measure.spec.ts > toWarehouseQuantity / fromWarehouseQuantity — граница строка↔партия (Р4) > товар продаётся в кг, хранится в т: 100 кг строки = 0.1 т партии и обратно 7ms
 × src/domain/measure.spec.ts > toWarehouseQuantity / fromWarehouseQuantity — граница строка↔партия (Р4) > обратимость: fromWarehouseQuantity(toWarehouseQuantity(q, …), …) = q с точностью roundQuantity 1ms
 FAIL  src/domain/measure.spec.ts > toWarehouseQuantity / fromWarehouseQuantity — граница строка↔партия (Р4) > товар продаётся в кг, хранится в т: 100 кг строки = 0.1 т партии и обратно
AssertionError: expected 100 to be 0.1 // Object.is equality
 FAIL  src/domain/measure.spec.ts > toWarehouseQuantity / fromWarehouseQuantity — граница строка↔партия (Р4) > обратимость: fromWarehouseQuantity(toWarehouseQuantity(q, …), …) = q с точностью roundQuantity
AssertionError: expected 20 to be 120 // Object.is equality
 Test Files  1 failed (1)
      Tests  2 failed | 48 passed (50)
$ echo $?
1
```

Покрасневшие случаи (имена и коды возврата скопированы из фактического вывода): `toWarehouseQuantity
/ fromWarehouseQuantity — граница строка↔партия (Р4) > товар продаётся в кг, хранится в т: 100 кг
строки = 0.1 т партии и обратно` (ожидали `0.1`, получили `100` — мутация вернула исходное
количество нетронутым) и `… > обратимость: fromWarehouseQuantity(toWarehouseQuantity(q, …), …) = q
с точностью roundQuantity` (ожидали `120`, получили `20` — `fromWarehouseQuantity` получила на
входе немутированное `whQty=120`, а не настоящее складское количество, и перевела его в штуки как
если бы оно уже было в метрах партии). Ровно два случая — это все случаи `describe`, которые
реально зовут `toWarehouseQuantity` на мере с нетривиальным путём пересчёта; случай «мера `null`» и
случай «мера не знает единицы» эту мутацию не видят, потому что оба и так ожидают возврат исходного
количества без изменений — мутация для них неотличима от правильного поведения, и это ожидаемо,
не находка.

Правка отменена сразу после записи покрасневших случаев:

```
$ cd frontend_vue && diff src/domain/measure.ts <копия до мутации>
$ echo $?
0

$ cd frontend_vue && npx vitest run src/domain/measure.spec.ts
 Test Files  1 passed (1)
      Tests  50 passed (50)
$ echo $?
0
```

Других покраснений, которых эта мутация дать не может, в журнале нет: блок выше — дословная копия
вывода `vitest --reporter=verbose` на временной правке, список случаев не сокращён и не дополнен
вручную.

## Машинная приёмка

```
$ cd frontend_vue && npm run verify
...
[ссылки] документов 68 · ссылок 15314 · битых 1004
[контракт] сведено доменов: 17 · описано эндпоинтов: 175 из 175 · спроектировано впрок: 2
 Test Files  99 passed (99)
      Tests  1527 passed | 3 skipped (1530)
$ echo $?
0
```

Счётчик битых ссылок (1004) — тот же, что у `stage1-03t` и `stage1-03u`: эта задача не ставит ни
одной ссылки вида `файл:строка`, только имена функций (`toWarehouseQuantity`,
`fromWarehouseQuantity`, `resolveOffcutWeight`) без номеров. typecheck, eslint (`sonarjs`,
`--max-warnings=0`), `dupes`, `format:check` — зелёные внутри `npm run verify` (после
`prettier --write` на два изменённых файла — перенос строк у новых многострочных сигнатур,
логика не затронута, проверено повторным прогоном спеки).

```
$ cd frontend_vue && npm run test:audit
 Test Files  22 passed (22)
      Tests  97 passed (97)
$ echo $?
0
```

## Вывод

Критерии задачи выполнены: `toWarehouseQuantity`/`fromWarehouseQuantity` добавлены в
`domain/measure.ts` по подписям §3 плана, считают через `convertQuantity`, своей формулы
пересчёта не содержат; мера `null` и мера без пути до единицы строки дают множитель 1 — отдельный
случай спеки на оба подслучая; товар, продаваемый в кг и хранимый в т, переводится 100 кг ↔ 0.1 т
в обе стороны; `resolveOffcutWeight` не тронут, решение и grep по вызывающим — в журнале; инверсия
красит ровно два ожидаемых случая, имена и коды возврата скопированы из вывода, правка отменена
(`diff` пуст). `measure.ts` — 100 % по всем четырём метрикам покрытия; `cutting.ts` не изменён,
его единственные непокрытые строки (155, 324) те же, что были. `npm run verify` и
`npm run test:audit` зелёные.

Задача 3 плана (все три части — `03t`, `03u`, `03v`) закрыта полностью: домен `measure.ts` несёт
весь список функций §3 (`productMeasure`, `withBatchActuals`, `convertQuantity`,
`convertibleUnits`, `priceIn`, `priceText`, `toWarehouseQuantity`, `fromWarehouseQuantity`,
`wholePieces`), запасных путей и вторых формул пересчёта в модуле нет.

```
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Цикл проверок: stage1-03v-measure-boundary
Итераций: 1 из 30 (полных свипов 1, проверок починки 0)    Вердикт: чистый свип
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Машинная приёмка:  typecheck OK · lint OK · dupes OK · format OK · unit OK (включая test:audit)
Вне гейта:         не трогался (npm run audit, npm run deadcode — эта задача их не касается)
Линзы:             Л5 подтверждена (перенос не сделан, решение и грep в журнале, вторых формул нет), Л9 подтверждена (одна инверсия, журнал выше)
Найдено за прогон: 0 (блокеров 0, существенных 0, мелочей 0)   Починено: 0   Отклонено: 0
Мелочи:            нет
В bugs-file ушло:  0
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```
