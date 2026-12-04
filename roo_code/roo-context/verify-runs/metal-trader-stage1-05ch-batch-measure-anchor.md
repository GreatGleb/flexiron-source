# Задача 5ч — мера строки от закреплённой партии (Р3) и якорь цены (Р1)

Журнал прогона. Только то, что действительно запускалось и что было видно в выводе.

Задача шла в два захода. Первый закончился **blocked**: правка требовала поля `measureSource`
в контексте, а заполнить его мог только `composables/useOrderCard.ts`, которого в `outputs` не
было, — и два теста `useOrderCard.spec.ts` падали. Контроллер добавил `useOrderCard.ts` и
`useOrderCard.spec.ts` в `outputs`; второй заход — раздел «Доработка» ниже — проводку
дописал. Всё, что было сделано в первом заходе, в этом checkout сохранилось и перепроверено
заново.

## Что было до правки (замер, а не память)

```
$ grep -rn "withBatchActuals" frontend_vue/src
frontend_vue/src/domain/measure.ts:13   (строка комментария)
frontend_vue/src/domain/measure.ts:205  (объявление)
frontend_vue/src/domain/measure.spec.ts (вызовы только из спеки домена)
```

То есть Р3 в части фактов партии не был реализован нигде: `measureForProduct`
(`services/orderLines.ts`) собирала `MeasureProductInput` из полей ОДНОГО товара и ни одного
поля партии не читала. Якоря цены при смене меры в дереве не было вовсе.

## Что сделано

1. **Один снимок меры.** В `services/orderLines.ts` заведена `measureForLine({ product,
   conversions, batch, weightBasis })` — единственная реализация снимка. Партия названа —
   результат проходит через `withBatchActuals` домена. `measureForProduct` осталась её частным
   случаем: тело — один вызов `measureForLine` с `batch: null`.
2. **Правило «одна партия» — тоже один раз.** `batchFactsForPicks(picks, factsOf)` там же:
   `picks` длиной ровно 1 → факты этой партии, иначе `null`. Решает ВХОД, не раскладка.
   Факты сервер берёт у складской записи (`batchById`), карточка — у `BatchOffer`.
3. **Сервер.** `lineMeasureFor` в `services/mocks/orders.ts` (обёртка над `measureForLine`,
   читающая `mockGetSettings()`), зовётся из `mockAddOrderItem` и из `rebuildFromBatchPicks`.
   В обоих снимок берётся ДО первого перевода количеств.
4. **Якорь Р1.** `priceAnchoredToUom(stored, lineUomId, priceUomId, before, after)` в
   `domain/measure.ts` — одна функция, зовут обе стороны. `priceUomId === null` → цена
   возвращается как есть.
5. **Клиент.** `applyBatchPicks` в `services/orderLineEdits.ts` делает то же самое; товар,
   справочник пересчётов и основание веса приходят полем `measureSource` контекста правки.
6. **Попутная починка в `withBatchActuals`** (см. раздел «Что пришлось починить по дороге»).

Данные сида править не понадобилось — нужный случай в нём уже есть, см. следующий раздел.

## Стенд: случай в сиде уже был

```
$ python3 (разбор services/mocks/products.ts)
prod-004 warehouseUomId 'uom-m', saleUomId 'uom-m', weightPerWarehouseUnitKg 11.71,
         pieceLengthM 6, priceUomId 'uom-t'
prod-027 warehouseUomId 'uom-m', saleUomId 'uom-m', weightPerWarehouseUnitKg 1.38,
         pieceLengthM 6, priceUomId отсутствует (значит null)
```

```
$ mockGetBatchOffers('prod-004', { orderId }) — фактический вывод прогона
whb-077  uom-m  free 143.7  unitCost 4045.38  actualWeightPerUnitKg 11.48  pieceLengthM 12
whb-078  uom-m  free 97     unitCost 5282.44  actualWeightPerUnitKg 11.95  pieceLengthM 12
whb-079  uom-m  free 80     unitCost 4870.09  (фактов нет)

$ mockGetBatchOffers('prod-027', { orderId })
whb-020  uom-m  free 216.5  unitCost 24.5  actualWeightPerUnitKg 1.41  pieceLengthM 12
```

`prod-004` + `whb-077` — ровно то, чего требует пункт 6 задачи: номинальный хлыст 6 м против
фактических 12 м и номинальный вес 11,71 кг/м против фактических 11,48. `prod-027` + `whb-020` —
тот же случай у товара БЕЗ единицы цены: якорить нечего. Поэтому `services/mocks/products.ts`
и `services/mocks/warehouse.ts` не тронуты: добавлять в сид было нечего.

## Что пришлось починить по дороге: тонна отставала от килограмма

Первый прогон якоря показал, что цена за тонну у `prod-004` не двигается НИКОГДА — и не потому,
что якорь работает, а потому, что якорю нечего было держать:

```
after (до починки)
"measure":{"uom-m":1,"uom-kg":11.48,"uom-pcs":0.0833…,"uom-t":0.011710000000000002}
"named":20
```

`applyActualWeight` подменяла только `uom-kg` и оставляла `uom-t` номинальным: в мере одной
строки в тонне переставала быть тысяча килограммов. Это ломает ровно тот случай, ради которого
якорь и писался, — чёрный прокат с ценой за тонну. Починено тем же приёмом, которым рядом уже
масштабируется миллиметр вслед за метром: множитель читается из самого снимка, литерала `1000`
не появилось. Ограничение: нулевой номинальный вес подмены не делает (иначе тонна стала бы `NaN`).

```
after (после починки)
"measure":{"uom-m":1,"uom-kg":11.48,"uom-pcs":0.0833…,"uom-t":0.01148}
"named":19.60717335610589   total 980.36  (было 20 / 1000)
back  "named":19.999999999999996  total 1000
```

20 €/м ÷ 0,01171 т/м = 1707,9419… €/т; 19,60717335610589 €/м ÷ 0,01148 т/м = те же 1707,9419… €/т.
Сумма изменилась ровно настолько, насколько изменился вес тех же пятидесяти метров (0,5855 т →
0,574 т). Два случая на это добавлены в `domain/measure.spec.ts`.

## Доработка: проводка до карточки заказа

Границы расширены, `composables/useOrderCard.ts` и его спека в `outputs`. Сделано:

**`editLine` получил `pickSource` вместо `batchOffers`.** Было — четвёртым аргументом список
предложений; стало — ОДИН объект `{ offers, product }`. Два соседних необязательных аргумента
допускали ровно то состояние, в котором правка отказывает (предложения есть, товара нет), а
собрать предложения без товара вызывающему всё равно неоткуда: и то, и другое приносит тот, кто
спрашивал склад. Справочник пересчётов и основание веса в аргумент НЕ попали — это настройки
арендатора, они уже у карточки (`useSettings`), и второй их источник на экране разошёлся бы с
первым.

**Номинал берётся из товара, а не из нынешней меры строки.** Это не придирка: строка, уже
закреплённая за партией, несёт поправленную меру, и вернуть её к номиналу из неё самой нечем —
фактический хлыст затёр номинальный безвозвратно. Поэтому снимок каждый раз пересобирается с
товара и только потом принимает факты партии.

Других вызывающих `editLine` с четвёртым аргументом в дереве нет — замер:

```
$ grep -rn "editLine" frontend_vue/src --include=*.ts --include=*.vue | grep -v orderLineEdits
```

дал 28 строк (замер на дереве ПОСЛЕ правки), из которых четвёртый аргумент передают только
случаи `useOrderCard.spec.ts`. `OrderCardPage.vue` зовёт `editLine` четырьмя разными правками и
все — тремя аргументами:

```
375:    else editLine(line.id, kind, opFor(field, typed))
417:  editLine(line.id, kind, { field: 'resetPrice' })
421:  editLine(item.id, 'item', { field: 'resetCost' })
442:  editLine(pending.lineId, 'item', { field: 'unitCost', value: pending.to, reason })
```

Поэтому смена формы четвёртого аргумента не задела ни одного рабочего вызывающего: модала
выбора партии, ради которого он и существует, в дереве ещё нет (задача 9 плана этапа 1).

### Спека карточки

`useOrderCard.spec.ts`: мок настроек стал ЖИВЫМ объектом `settingsStub` (прежде — литерал в
фабрике), потому что основание веса — настройка, и случаю, которому нужно фактическое, надо её
поставить; умолчание в самом стабе осталось `'theoretical'`, и случай возвращает его обратно в
`finally`. Из двух прежних случаев убрана мера, которую они клали строке руками: теперь её
снимает сама правка, и подложенная мера проверяла бы не то, с чем строка останется. Добавлен
третий случай — «факты закреплённой партии доезжают до меры строки, и цена за килограмм их
переживает»: партия с хлыстом 12 м против номинальных 6 и весом 11,48 кг/м против 11,71,
основание веса `'actual'`; проверяется, что `perBase['uom-pcs']` стал 1/12, `perBase['uom-kg']`
— 11,48, цена за килограмм осталась 20/11,71, а цена за метр изменилась.

Мера «до» в этом случае тоже не выписана руками, а снята `measureForProduct` — той же
единственной реализацией снимка. Первый прогон случая это и показал: без меры «до» якорь
вернул цену как есть (`priceIn` с `before = null` отвечает «перевести нечем»), и ожидание
1,7079… получило 1,7421… = 20/11,48. Это поведение верное — якорить не от чего, — и правкой
ожидания оно не затиралось: строке дана та мера, с которой она приходит с сервера.

### Инверсии проводки (две сверх трёх обязательных)

**4. Товар приходит без номинальной длины хлыста** (`pieceLengthM: null` в `measureSource`
карточки):

```
$ ./node_modules/.bin/vitest run src/composables/useOrderCard.spec.ts
 × факты закреплённой партии доезжают до меры строки, и цена за килограмм их переживает
AssertionError: expected undefined to be close to 0.08333333333333333, received difference is NaN
      Tests  1 failed | 17 passed (18)
```

**5. Карточка не кладёт `measureSource` вовсе** (ровно то состояние, в котором задача упиралась
в blocked):

```
$ ./node_modules/.bin/vitest run src/composables/useOrderCard.spec.ts
      Tests  3 failed | 15 passed (18)
AssertionError: expected false to be true          (ok === false, правка отказала)
AssertionError: expected "vi.fn()" to be called with arguments: [ Array(1) ]
  -   "orders.error_batch_pick_exceeds_free"
  +   "orders.error_internal_invariant"
```

Откат обеих:

```
$ ./node_modules/.bin/vitest run src/composables/useOrderCard.spec.ts
 Test Files  1 passed (1)
      Tests  18 passed (18)
```

## Прогоны

### `orders.spec.ts` — до и после правки

```
# ДО (первый запуск сессии, дерево чистое)
$ ./node_modules/.bin/vitest run src/services/mocks/orders.spec.ts
 Test Files  1 passed (1)
      Tests  203 passed (203)
   Duration  2.19s

# ПОСЛЕ всех правок
$ ./node_modules/.bin/vitest run src/services/mocks/orders.spec.ts
 Test Files  1 passed (1)
      Tests  203 passed (203)
   Duration  2.25s
```

Инварианты демо-мока заказов не сдвинулись: 203 из 203 и до, и после.

### Новая спека и соседние

```
$ ./node_modules/.bin/vitest run src/services/mocks/order-batch-measure.spec.ts
 Test Files  1 passed (1)
      Tests  10 passed (10)

$ ./node_modules/.bin/vitest run src/services/orderLineEdits.spec.ts \
    src/services/mocks/order-batch-measure.spec.ts
 Test Files  2 passed (2)
      Tests  71 passed (71)

$ ./node_modules/.bin/vitest run src/domain/measure.spec.ts
 Test Files  1 passed (1)
      Tests  52 passed (52)   (было 50 — добавлено два случая про тонну и нулевой вес)
```

### Наборы целиком

```
$ npm run test:audit
 Test Files  22 passed (22)
      Tests  97 passed (97)
   Duration  19.73s

$ npm run typecheck      — чисто, без вывода
$ npm run lint           — чисто, без вывода
$ npx prettier --check src/   — All matched files use Prettier code style!
$ npx jscpd src          — Found 667 clones (столько же, сколько и было; порог не нарушен)

$ npm run test:unit
 Test Files  1 failed | 120 passed (121)
      Tests  2 failed | 1828 passed | 3 skipped (1833)
```

Падали ровно два теста и оба — в `src/composables/useOrderCard.spec.ts`, файле, которого тогда
не было в `outputs`. Это и была причина `blocked`.

### Наборы целиком — ПОСЛЕ доработки (проводка до карточки)

```
$ ./node_modules/.bin/vitest run src/composables/useOrderCard.spec.ts
 Test Files  1 passed (1)
      Tests  18 passed (18)      (было 17; добавлен случай про факты партии)

$ ./node_modules/.bin/vitest run src/services/mocks/orders.spec.ts
 Test Files  1 passed (1)
      Tests  203 passed (203)    (столько же, сколько до и после первого захода)

$ npm run test:audit
 Test Files  22 passed (22)
      Tests  97 passed (97)

$ npm run test:unit
 Test Files  121 passed (121)
      Tests  1833 passed | 3 skipped (1836)
[контракт] сведено доменов: 17 · описано эндпоинтов: 176 из 176 · спроектировано впрок: 1
[ссылки] документов 68 · ссылок 15268 · битых 1044

$ npm run typecheck        — чисто, без вывода
$ npm run lint             — чисто, без вывода
$ npx prettier --check src/   — All matched files use Prettier code style!
```

Красных не осталось: 121 файл из 121, падавшие два случая зелёные. По дороге `typecheck` и
`lint` краснели на самой новой спеке (`manualUnitPrice` типа `number | null` под `priceIn` и
`no-useless-assignment` на `let ok = false`) — поправлено в спеке, обе проверки перепрогнаны
начисто, и это тот самый случай, ради которого приёмка не ограничивается `vitest`.

## Инверсии (Л9): три мутации, три покраснения, три отката

Записи ниже сняты в ПЕРВОМ заходе. После доработки все три прогнаны заново на нынешнем дереве —
краснеют те же случаи, но счётчики сдвинулись, и вот фактические числа второго прогона:

| мутация | первый заход | повтор после доработки |
|---|---|---|
| 1. снимок без фактов партии | 6 failed \| 4 passed (10) | 6 failed \| 4 passed (10) — те же шесть имён |
| 2. якорь снят | 3 failed \| 68 passed (71) | 4 failed \| 85 passed (89) |
| 3. фактический вес при `'theoretical'` | 2 failed \| 58 passed (60) | 2 failed \| 60 passed (62) |

Расхождения объяснены, а не замазаны. У мутации 2 в повтор добавлена третья спека
(`useOrderCard.spec.ts`), и четвёртым краснеет новый случай карточки — якорь зовут ОБЕ стороны
и теперь ещё и карточка, то есть мутация бьёт по всем трём сразу. У мутации 3 разошлось само
число тестов: `60` в записи первого захода снято до того, как в `domain/measure.spec.ts` легли
два случая про тонну (раздел «тонна отставала от килограмма»), и 52 + 10 = 62 — верное число,
а `(60)` в блоке ниже — число на момент того прогона. Покраснение в обоих случаях одно и то же:
два случая, `expected 12.4 to be 11.71` и `expected 11.48 to be 11.71`.

Откат каждой мутации проверен прогоном: 10 из 10, 89 из 89, 62 из 62 соответственно. Отдельно
проверено, что в дереве не осталось следов мутаций:

```
$ grep -rn "void weightBasis\|void picks\|МУТАЦИЯ\|if (before || after)" frontend_vue/src
(нет)
```

### 1. Снимок без фактов партии (`measureForProduct` вместо `measureForLine`)

Мутация в `lineMeasureFor` (`services/mocks/orders.ts`): `return measureForProduct(product,
settings.conversions)`.

```
$ ./node_modules/.bin/vitest run src/services/mocks/order-batch-measure.spec.ts
 × пик одной партии даёт количество строки по фактическому хлысту, а не по номиналу
 × длина хлыста партии берётся и при теоретическом основании веса, вес — нет
 × фактический вес партии берётся только при основании веса «фактическое»
 × правка `batchPicks: null` возвращает номинальную меру
 × цена за тонну та же, а сумма строки меняется ровно как количество в тоннах
 × без единицы цены хранимая цена не трогается вовсе
AssertionError: expected 'product' to be 'batch'
AssertionError: expected 0.16666666666666666 to be close to 0.08333333333333333
AssertionError: expected 11.71 to be 11.48
      Tests  6 failed | 4 passed (10)
```

Откат:

```
 Test Files  1 passed (1)
      Tests  10 passed (10)
```

### 2. Якорь снят (хранимая цена остаётся как есть)

Мутация в `priceAnchoredToUom` (`domain/measure.ts`): ранний `return storedPrice`.

```
$ ./node_modules/.bin/vitest run src/services/mocks/order-batch-measure.spec.ts \
    src/services/orderLineEdits.spec.ts
 × цена за тонну та же, а сумма строки меняется ровно как количество в тоннах
 × цена, названная руками, якорится тем же правилом, что и цена каталога
 × batch picks on a batch that carries its own length and weight
AssertionError: expected 20 not to be 20
AssertionError: expected 25 not to be 25
      Tests  3 failed | 68 passed (71)
```

Откат:

```
 Test Files  2 passed (2)
      Tests  71 passed (71)
```

Покраснел и `expectSameOnBothSides` — клиент и сервер зовут ОДНУ функцию якоря, и мутация
ударила по обоим сразу; случай про обе стороны взят нарочно на партии с собственными фактами.

### 3. Фактический вес применён и при `weightBasis = 'theoretical'`

Мутация в `withBatchActuals` (`domain/measure.ts`): условие `weightBasis === 'actual'` убрано.

```
$ ./node_modules/.bin/vitest run src/services/mocks/order-batch-measure.spec.ts \
    src/domain/measure.spec.ts
 × theoretical: вес меры не трогает, длина хлыста партии берётся всегда
 × длина хлыста партии берётся и при теоретическом основании веса, вес — нет
AssertionError: expected 12.4 to be 11.71
AssertionError: expected 11.48 to be 11.71
      Tests  2 failed | 58 passed (60)
```

Откат:

```
 Test Files  2 passed (2)
      Tests  60 passed (60)
```

Умолчание `'theoretical'` в сиде настроек не менялось; тест, которому нужен `'actual'`, ставит
его сам через `mockPatchConstants` и возвращает обратно в `afterEach` / `finally`.

## Счётчики ссылок — до и после

Резолвер: `cd frontend_vue && CONTRACT_REFS=<документ> ./node_modules/.bin/vitest run
src/services/contractRefs.spec.ts`.

| документ | до | после |
|---|---|---|
| `roo_code/roo-context/api/orders.md` | ссылок 549 · битых 73 | ссылок 549 · битых 93 |
| `roo_code/roo-context/api/warehouse.md` | ссылок 594 · битых 67 | ссылок 594 · битых 67 |
| `roo_code/plans/api/audit/orders.md` | ссылок 858 · битых 18 | ссылок 840 · битых 19 |
| `roo_code/plans/orders/orders-backend-contract.md` | ссылок 0 · битых 0 | ссылок 0 · битых 0 |

Доработка этих чисел НЕ сдвинула — перемерено после неё:
`orders.md` 549 · 93, `warehouse.md` 594 · 67, `audit/orders.md` 840 · 19, контракт 0 · 0.
Правка `useOrderCard.ts` вставила строки (импорт типа в начале файла и блок комментария перед
`editLine`), и это могло утащить ссылки документов в этот файл — они там есть. Проверено
прямым сравнением: версия `useOrderCard.ts` из `HEAD` положена в дерево, резолвер прогнан,
списки битых ссылок В ЭТОТ ФАЙЛ сняты в обоих состояниях и оказались посимвольно одинаковыми:

```
$ diff refs_before.txt refs_after.txt   → различий нет
  roo_code/roo-context/api/orders.md:276 → composables/useOrderCard.ts:583-583 — нет токена…
  roo_code/roo-context/api/orders.md:309 → composables/useOrderCard.ts:670-670 — нет токена…
  roo_code/plans/api/audit/orders.md:48  → …/useOrderCard.ts:226-228 — нет токена…
  roo_code/plans/api/audit/orders.md:357 → …/useOrderCard.ts:1585-1585 — нет токена…
```

Все четыре были битыми уже в `HEAD`: ни одна рабочая ссылка не сломана, ни одна битая не
починена случайно. Файл после замера возвращён в рабочее состояние.

Проектного итога «до» (битых по всем 68 документам) этот журнал не называет: чтобы его
померить, надо положить в дерево `HEAD`-версии всех десяти тронутых файлов разом, и такая
команда в этом прогоне была запрещена. Померено «после»: 1044. Вывод о задаче делается по
пофайловым числам выше, а не по проектному итогу.

Прирост в `orders.md` и `audit/orders.md` — **целиком сдвиг строк**: в `services/mocks/orders.ts`
добавлено около полусотни строк (импорты и `lineMeasureFor` в начале файла, тело
`rebuildFromBatchPicks` в середине), и каждая ссылка ниже точки вставки указывает на строку,
уехавшую ДОСЛОВНО. Проверено диффом двух прогонов резолвера (через `git stash` и обратно):

```
< roo_code/roo-context/api/orders.md:1021 → mocks/orders.ts:4572 … «mockGetInvoices»
> roo_code/roo-context/api/orders.md:1025 → mocks/orders.ts:4572 … «mockGetInvoices»
> roo_code/roo-context/api/orders.md:1098 → mocks/orders.ts:4566 … «mockDeleteOrderPayment»
```

Ни одна из новых битых ссылок не указывает на строку, чей ТЕКСТ изменён этой задачей: изменены
комментарий о снимке меры в `mockAddOrderItem`, строка со снимком, тело `rebuildFromBatchPicks`
и блок импортов — ссылок на них в документах нет. Сдвиг правит контроллер; `refs_shift.py`
исполнителем не запускался. Новых ссылок вида `файл:строка` не введено ни одной — все новые
упоминания кода названы именем функции в бэктиках. Минус 18 ссылок в аудите — это снятые
номера в переписанном блоке `POST /api/orders/:id/items`: предложения там переписаны целиком,
и номера заменены именами сторожей.

## Документы

- `roo_code/roo-context/api/orders.md` — в `POST /items` добавлен абзац про смену меры одной
  партией; в `PATCH /items/:id` — абзац про якорь Р1 и два кода (`CATALOG_PRODUCT_NOT_FOUND`
  у `rebuildFromBatchPicks`, внутренний `BATCH_PICKS_WITHOUT_MEASURE` у карточки); абзац про
  три поля строки перестал говорить «о которых сегодня ответ молчит» — они в коде.
- `roo_code/plans/api/audit/orders.md` — блок `POST /items` переписан: формы `batchId?` и кода
  `OFFCUTS_WITH_BATCH` в моке нет, вместо них `batchPicks?`; каждый код отказа назвал свой
  сторож отдельной формулировкой, а не общим номером. В блоке `PATCH /items/:id` названы
  снимок меры, якорь и два новых кода.
- `roo_code/plans/orders/orders-backend-contract.md` — §3 (`measure` теперь «снимок меры
  строки», с правилом партии), §4.2 (абзац про смену меры и якорь), §6 (`BATCH_PICKS_WITHOUT_MEASURE`
  в списке внутренних инвариантов — этого требует `order-audit-contract-conformance.spec.ts`,
  и без записи он краснел).
- `roo_code/roo-context/api/warehouse.md` — утверждение «форма спроектирована, в коде ещё не
  реализована» про `actualWeightPerUnitKg` и `pieceLengthM` было **неверным**: поля в коде с
  типов до формы приёмки. Переписано; названо, кто их читает.

Доработкой дописаны два предложения — о том, КТО заполняет `measureSource` на стороне карточки
(`editLine` в `composables/useOrderCard.ts`, одним аргументом `pickSource`, а пересчёты и
основание веса — из `useSettings`), в `api/orders.md` (блок `PATCH /items/:id`) и в
`plans/api/audit/orders.md` (пункт «Пробел контракта», подпункт 3). Номеров строк в них нет —
только имена функций в бэктиках, и счётчики ссылок обоих документов после этой правки те же.
Названные токены проверены грепом (`grep -c`, то есть СТРОКИ, а не вхождения): `pickSource`
в `useOrderCard.ts` — 5 строк, `useSettings` — 2, а `ctx.measureSource` в
`services/orderLineEdits.ts` — одна, внутри `applyBatchPicks`. Блок, в который легло
предложение про карточку в `api/orders.md`, — `### PATCH /api/orders/:id/items/:id`.

## Чего эта задача не сделала

- **Не построила модал выбора партии** — он и есть единственный будущий рабочий вызывающий
  `editLine` с `pickSource`. Сегодня этот аргумент передают только спеки; на экране выбрать
  партию по-прежнему нечем. Это задача 9 плана этапа 1, и доработка её не приблизила ни на
  строку: она довела до карточки ПРАВИЛО, а не способ его вызвать.
- **Не проверила проводку в браузере.** Доказательства здесь — спеки и типы, не живая
  страница: `npm run dev` в этом прогоне не поднимался.
- **Не трогала бэкенд** — ни одного пути `backend/` в диффе (решение Р11).
- **Не трогала сид** `services/mocks/products.ts` и `services/mocks/warehouse.ts`: нужный
  случай в нём уже был, см. «Стенд».
- **Не трогала модал выбора партии и чип партии в таблице** — это задача 9 плана.
- **Не якорит себестоимость** — она приходит с партий и пересобирается раскладкой (так и
  записано в задаче).
- **Не разбиралась с ценой партии `prod-004`** (`unitCost` 4045,38 за метр при `unitPrice`
  партии 17,5 в сиде): число странное, но оно пришло из склада и до этой правки, в её предмет
  не входит и ею не тронуто. Отмечено как замеченное, не как починенное.
- **Не чинила унаследованные битые ссылки** (около тысячи по проекту) и не сдвигала номера
  руками.
