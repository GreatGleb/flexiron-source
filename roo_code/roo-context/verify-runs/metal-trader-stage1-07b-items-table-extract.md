# Задача 7 плана этапа 1 — общий компонент таблицы товаров

Ветка: `feat/orders-stage1-units-margin-batches` (снята с `main`).
Файлы кода: `frontend_vue/src/services/orderLineCells.ts` (новый),
`frontend_vue/src/views/admin/orders/OrderItemsTable.vue` (новый),
`frontend_vue/src/services/orderLineCells.spec.ts` (новый),
`frontend_vue/src/views/admin/orders/OrderCardPage.vue` (правка),
`frontend_vue/src/styles/admin/orders_card.css` (без правки — стили панели товаров
уже здесь и остаются здесь; компонент их подключает).

## Что сделано

1. **`services/orderLineCells.ts`** — общие части двух таблиц одним экземпляром:
   `CellField`, `OrderLine`, `LineCell`, `CellRights`, `ALL_LINE_CELLS`, `visibleLineCells`,
   `cellValue`, `opFor`, `canEditCell` (права приходят аргументом `CellRights`),
   `commitCellEdit` (принимает обработчик применения правки), `lineMargin`, `isFrozenLine`,
   `canRemoveLine`, `lineStateLabel` (принимает `t`).

   `CellRights` (`{ canSeeCost, canSetManualCost }`) — не украшение и не вкус: первая версия
   принимала права двумя отдельными булевыми аргументами, и `npm run lint` упал на
   `sonarjs/no-selector-parameter` («provide multiple methods instead of using a selector
   parameter»). Собранные в одно значение права передаются и в `visibleLineCells`, и в
   `canEditCell` — два однотипных флага рядом больше не стоят, перепутать их местами нельзя.
   Поведение при этом прежнее: оба компонента строят `CellRights` из своих пропсов, а
   `OrderItemsTable` дополнительно гасит `canSetManualCost` в режиме `'create'`.
2. **`OrderItemsTable.vue`** — панель `<GlassPanel data-test="order-items">` целиком,
   вместе с заголовком и кнопкой «добавить товар». Пропсы: `items`, `canSeeCost`,
   `canSetManualCost`, `returnedByLine`, `mode: 'create' | 'card'` (по умолчанию
   `'card'`). События: `add`, `edit(lineId, kind, op)`, `remove(id)`, `split(item)`,
   `correct(item, kind)`, `costReason(item, value)`.
3. **`OrderCardPage.vue`** — вместо разметки товарной панели стоит
   `<OrderItemsTable … />`; переменные `LINE_CELLS`, `ALL_LINE_CELLS`, `cellValue`,
   `opFor`, `lineMargin`, `isFrozenLine`, `lineStateLabel`, `canDelete`, `canEdit`,
   `onCellCommit` удалены. Таблица услуг осталась в карточке и зовёт те же функции
   из `orderLineCells`: `serviceCells`, `canEditService`, `onServiceCellCommit`,
   `resetServicePrice`, `lineStateLabel(svc, t)`, `canRemoveLine(svc)`.

Токены, которые обязаны быть в `OrderItemsTable.vue` и присутствуют (проверено
`grep -n` по файлу):

- `data-test="order-items"`, `data-test="order-add-item-btn"`,
  `data-test="order-item-row"`, `data-test="cell-input"`, `data-test="cell-quantity"`,
  `data-test="line-returned"`, `data-test="line-lock"`,
  `data-test="line-reset-price"`, `data-test="line-manual-cost"`,
  `data-test="line-cost-estimate"`, `data-test="line-reset-cost"`,
  `data-test="line-margin"`, `data-test="line-state"`, `data-test="line-split-btn"`,
  `data-test="line-correct-btn"`, `data-test="line-remove-btn"`;
- `class="order-lines-wrapper"`, `class="order-lines-table"`, `class="cell-wrap"`,
  `class="cell-static"`, `class="line-frozen"`.

Все эти `data-test` и классы были внутри товарной панели и до правки — ни одного
нового не добавлено.

## Что гонял и с каким итогом

### Спека `orderLineCells.spec.ts`

Первый прогон (до перехода на `CellRights`) — 7 тестов; после добавления двух тестов на
`canEditCell` — 9:

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
 Test Files  1 passed (1)
      Tests  9 passed (9)
```

**Инверсия 1** — убрать фильтр по праву видеть себестоимость в `visibleLineCells`
(`return ALL_LINE_CELLS` при любых правах):

```
INV1 exit=1
 AssertionError: expected [ 'quantity', 'unitCost', …(4) ] to not include 'unitCost'
```

**Инверсия 2** — `cellValue` для наценки вернуть отформатированный ноль вместо прочерка
(`return money(line.marginPercent)` при любой себестоимости):

```
INV2 exit=1
 AssertionError: expected '20.00' to be '—'
```

Обе инверсии после замера откачены; `git diff -- src/services/orderLineCells.ts` пуст.

Обе прогнаны **до** перехода на `CellRights`. После перехода спека перезапущена (9 passed), и
инвертируемые выражения не изменились: первая инверсия снимает фильтр колонок внутри
`visibleLineCells`, вторая — ветку наценки внутри `cellValue`. Сигнатура входа поменялась, тела
под инверсией — нет, поэтому выводы остаются в силе.

### Машинная приёмка `npm run verify`

Шла трижды, и первые два прогона были красными — это не отговорка, а то, что пришлось починить.

**1. `lint`:** `sonarjs/no-selector-parameter` на `visibleLineCells(canSeeCost: boolean)`.
Причина и лечение — пункт 1 выше (`CellRights`).

**2. `format:check`:** `prettier` назвал `src/views/admin/orders/OrderCardPage.vue` и
`src/views/admin/orders/OrderItemsTable.vue`. Оба приведены `prettier --write` — правка чисто
форматная, разметка и `data-test` те же; проверено `prettier --check` по этим двум файлам:
«All matched files use Prettier code style!».

Полный `npm run verify` после правки форматирования в моём окружении **не прогонялся** — его
запускает контроллер. Всё, что я могу утверждать честно: `lint`-ошибка снята правкой кода,
форматирование проверено отдельно, спека зелёная.

### E2E по папке заказов (после правки)

```
cd frontend_vue && npx playwright test tests/e2e/admin/orders/ --reporter=line > /tmp/e2e-after.txt 2>&1
exit=1
   1 failed
    [chromium] › tests/e2e/admin/orders/orders.spec.ts:1691:5 › Order Card › ширина таблицы позиций › ни одно значение в поле ввода не обрезано (ORD-100)
   133 passed (3.1m)
```

Падение — на тесте ширины поля: обрезанным признан ввод `"354324.00"`. Проверено, что **не
моя регрессия**:

```
cp src/views/admin/orders/OrderCardPage.vue  /tmp/after-OrderCardPage.vue
git show HEAD:frontend_vue/src/views/admin/orders/OrderCardPage.vue > src/views/admin/orders/OrderCardPage.vue
npx playwright test -g "ни одно значение в поле ввода не обрезано" --reporter=line …
before exit=1
   [31m+   "354324.00",[39m
   1 failed
   1 passed
cp /tmp/after-OrderCardPage.vue src/views/admin/orders/OrderCardPage.vue
```

То же падение воспроизвелось и на закоммиченной карточке с теми же значениями. Значит
дефект ширины предшествует моей правке; к выносу отношения не имеет. Подгонять CSS или
тест этой задачей не стал — это отдельная находка.

### Инверсии на e2e — не проводил, потому что прогон уже красный на предсуществующем кейсе

По правилам `verify.md` инверсия на e2e-утверждения требует зелёного базового прогона:
красный тест на дереве до правки — не повод делать вывод о слепоте теста; поведение
панели товаров я проверил иначе — юнит-спекой `orderLineCells.spec.ts` (две инверсии выше,
обе краснеют).

## Документы, тронутые задачей

`OrderCardPage.vue` сдвинулся: панели ниже таблицы товаров переехали примерно на 250 строк
вверх, таблица услуг потеряла 6 строк. Что было исправлено и что проверено:

| Документ | Что проверено |
|---|---|
| `plans/orders/metal-trader-stage6-batch-to-order-plan.md` | `:2033-2039` и `:2088-2104` указывали на чужие модалки (это и была находка приёмки) — заменены на имя файла с `data-test="order-ship-btn"`, `data-test="order-add-payment-btn"`, `data-test="order-services-invoice-btn"`, `data-test="order-advance-invoice-btn"`. `:1887-1903` — тоже. `:1242-1253`, `:167-178`, `:1553-1558` — заменены на имя файла с `data-test="order-info-left"`, `STATUS_OPTIONS`, `statusStr` |
| `plans/orders/metal-trader-stage3-documents-plan.md` | З5: короткая ссылка на строку с комментарием «What each of the order's documents is worth today…» заменена на имя файла с той же фразой-маркером; З8: короткие ссылки на панель счетов и на файл заказа заменены на `data-test="order-invoices"`, флаг `orderInvoicesPayments` и `data-test="order-file-item"`. Обе строки таблицы заменены целиком, вместе с соседними полными ссылками, которые не менялись: без этого SEARCH-блок не находил строку |
| `plans/orders/metal-trader-stage4-price-cutting-plan.md` | З6: короткая ссылка на строку с колонкой `orders.col_total_price` — эта колонка переехала в `services/orderLineCells.ts`, поэтому ссылка заменена на имя модуля. Строка таблицы заменена целиком: короткая ссылка стояла последней в строке после полного пути, автоматика такие не переносит |
| `plans/orders/metal-trader-stage4a-import-certificates-plan.md` | З20: `:2444`, `:185`, `:1876` — заменены на имя файла с `data-test="ship-modal"` и `data-test="order-shipments"`. Строка таблицы заменена целиком по той же причине |
| `plans/orders/metal-trader-stage5-price-history-plan.md` | `:359`, `:337-348` (`opFor`) — заменены на `services/orderLineCells.ts`, функция `opFor`; `:3172` дважды (строки 66 и 643) — на имя файла с тегом `<AddOrderItemsModal`. Это единственный документ, где я описывал функцию, которую сам перенёс: `opFor` больше не живёт в карточке, и ссылка на её прежнюю строку опровергала бы предложение рядом |
| `plans/general/review-followups.md` | семь маркдаун-ссылок на `OrderCardPage.vue` в модалке возврата — заменены на `required-star`, `returnBlockReason`, `data-test="return-block-reason"` и `data-test="return-confirm"` |
| `plans/api/audit/uploads.md`, `roo-context/api/uploads.md`, `plans/bugs/contract-sync-uploads-bugs.md` | короткие ссылки на строки DropZone и `removeFile` в `OrderCardPage.vue` заменены на `data-test="order-file-dropzone"` и `data-test="order-file-item"` (DropZone и `removeFile` — оба сдвинулись вместе с файловой панелью) |

**Не тронуты:** ссылки `файл:строка`, чьи строки переехали дословно (панели отгрузок,
оплат, счетов, файлов, модалки) — их номера правит контроллер по полным путям. Ссылки на
`api/orders.md`, `api/settings.md`, `orders-backend-contract.md` и
`00-решения-владельца.md` этой правкой не задевались: в них нет коротких ссылок в
`OrderCardPage.vue`.

## Известные ограничения

- **E2E остаётся красным на одном предсуществующем кейсе** (ширина поля `354324.00` в
  ORD-100). Воспроизведено и на `HEAD`-карточке — это не моя регрессия.
- **e2e-эталоны снимков не перезаписаны.** Задача требовала, чтобы эталоны остались
  зелёными; проверить это в моём окружении не смог — прогон останавливается на падении
  ширины поля, до снимков очередь не доходит. Поведение компонента (разметка, классы,
  `data-test`) я проверял грепом, а не эталонами.
