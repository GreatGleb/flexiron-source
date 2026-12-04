# Задача 10е — таблица товаров на странице создания

Звено задачи 10 плана `roo_code/plans/orders/metal-trader-stage1-plan.md`: страница
создания получает общую таблицу товаров и правку в строке. Замер З9 плана закрывается
здесь.

## Что изменено

**1. Одна таблица на две страницы.** В `OrderCreatePage.vue` текстовая таблица товаров
(`data-test="order-create-items"`, строки `order-create-item-row`, кнопка
`order-create-add-item-btn`) заменена на `OrderItemsTable` с `mode="create"`. Пропсы —
`items`, `can-see-cost`, `can-set-manual-cost="false"`, `returned-by-line`, `mode`;
события `add`, `edit`, `remove`. Собственной разметки строк товара на странице создания
не осталось: `grep -rn "order-create-item-row\|order-create-items\|order-create-add-item-btn"`
по `frontend_vue/src` и `frontend_vue/tests` после правки не находит ни одного
совпадения. Заголовок панели и кнопка добавления — свои у компонента (`order-items`,
`order-add-item-btn`), как на карточке. Второй таблицы товаров в проекте нет.

**2. Выбор партии на создании не предлагается.** В `OrderItemsTable.vue` кнопка
`line-batch-pick-btn` и чип `line-batch-chip` были под одним `v-if="batchPickOn"` без
оглядки на режим; теперь оба условия дополнены `mode !== 'create'`. На карточке
(`mode="card"` по умолчанию) поведение прежнее — обе видны при включённом
`orderBatchPick`. Причина в шапке компонента: у несохранённого заказа нет ни
`orderId`, ни `lineId`, без которых `free` на партии считается не для этой строки, нет
удержаний и нет раскладки у местной строки. Кнопка, которая не может открыть диалог,
хуже отсутствующей.

**3. Токены e2e — те, что рисует компонент.** В `orders.spec.ts` и
`order-offcuts.spec.ts` заменены `order-create-items` → `order-items`,
`order-create-add-item-btn` → `order-add-item-btn`, `order-create-item-row` →
`order-item-row`. Смысл каждого утверждения сохранён: где был клик по кнопке
добавления — тот же клик (семь мест), где был счёт строк — тот же счёт, где ждали
открытия страницы по токену панели — ждут панель. Новых эталонов снимков не
заведено, существующие не перезаписаны.

**4. Правка в строке на создании — через `applyLineEdit`.** В `useOrderCreate.ts`
появился `editLine(lineId, kind, op)`: находит местную строку, собирает
`LineEditContext` (`defaultDiscountPercent` из `settings.constants`), зовёт
`applyLineEdit`, ловит отказ тем же `lineEditErrorKey` и тем же тостом, что карточка,
возвращает `false` при отказе и `true` при успехе; при успехе пересчитывает локальные
итоги уже существующим `recalcLocalTotals`. Второго счёта цены, маржи или суммы
в композабле нет — `applyLineEdit` единственный путь правки строки.

**5. Пункт плана про `batchPicks` — разобран, а не забыт.** `handleSave` шлёт `unit`
строки (он уже лежит в `item.unit`, который собирает модалка) и **не** шлёт
`batchPicks`. Причина: выбор партии — операция, которой нужны `orderId`, `lineId` и
предложения `GET /warehouse/batches/offers` от склада. У несохранённого заказа нет ни
идентификаторов строки, ни её раскладки, ни ответа склада; ветка, которая никогда не
выполняется, была бы вторым путём к тому же полю, который придёт только на карточке
(задача 9). Решение записано комментарием в `handleSave` рядом с аргументом
`offcutIds`, чтобы читатель видел: пункт разобран, а не забыт.

**6. Tab между клетками и коммит по `change`.** Порядок обхода задан разметкой
таблицы: клетки идут колонками в `LINE_CELLS` (`quantity`, `unitCost`,
`marginPercent`, `discountPercent`, `unitPrice`, `lineTotal`), а внутри ячейки
количества — `UnitAmountInput` (`input` + `SuffixSelect`, оба в потоке DOM). Ни одна
клетка не перехватывает `keydown`, `Tab` не отменяется, поэтому порядок —
естественный DOM: по колонкам, затем переход к следующей строке. Коммит — по
`@change`: у `UnitAmountInput` (`@change="onTyped"` и `@keyup.enter="onTyped"`,
`@blur` нет), у остальных клеток таблицы — `@change="onCellCommit"` и `@keyup.enter`.
Разметка страницы создания порядок не ломает: таблица идёт в потоке
`main-card-content` одной панелью, ничего абсолютно позиционированного между клетками
нет.

## Что гонял и с каким итогом

- `cd frontend_vue && npx vitest run src/composables/useOrderCreate.spec.ts`
  — **19 passed (19)**. Четыре из них — новые случаи правки строки на создании:
  отказ не меняет строку ни одним полем, смена единицы м → кг не двигает сумму до
  цента, правка маржи меняет цену, правка цены меняет маржу.
- `cd frontend_vue && npm run typecheck` (`vue-tsc --noEmit`) — **exit 0**.
  Первая попытка была с несуществующими `tsconfig.app.json` / `tsconfig.vitest.json`
  (TS5058) — имена не те; в проекте один `tsconfig.json`, скрипт `typecheck` его и
  берёт.
- `cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
  src/composables/useOrderCreate.spec.ts` — **68 passed (2 files)**.
- `cd frontend_vue && npm run test:audit` — **22 files, 97 tests, all passed**.
- `cd frontend_vue && npm run verify` — **exit 0** (`typecheck` чистый, `lint`
  чистый, `dupes` и `format:check` зелёные, `test:unit` — **125 files, 1937
  passed | 3 skipped**). Строки `dupes` про клоны в `assets/images/*.svg`,
  `AdminSidebar/AdminTopbar`, `SupplierFormSections` и `OrderCardPage`, а также
  997 битых ссылок в `[ссылки] документов 68` — пре-существующий фон: ни один из
  этих клонов и ссылок не задет правкой этой задачи. Строка `[контракт] сведено
  доменов: 17 · описано эндпоинтов: 176 из 176` — тоже пре-существующая, новых
  эндпоинтов задача не заводит.
- `grep -rn "order-create-item-row\|order-create-items\|order-create-add-item-btn"
  frontend_vue/src frontend_vue/tests` — **exit 1, совпадений нет**: второй таблицы
  товаров в проекте не осталось.

## Мутационный критерий

Задача требует: заставить `editLine` менять локальную строку в обход
`applyLineEdit` — краснеет случай «смена единицы не меняет сумму» или «правка цены
меняет маржу». Мутация применялась и откатывалась sed'ом; файл `useOrderCreate.ts`
возвращён в исходное состояние, что подтверждено
`grep -n "applyLineEdit(line, op, ctx)"` → строка на месте.

```
sed -i 's/      applyLineEdit(line, op, ctx)/      void applyLineEdit;/' \
  src/composables/useOrderCreate.ts
npx vitest run src/composables/useOrderCreate.spec.ts
```

Фактический вывод (последние блоки). Упавшее утверждение
`expect(line.unitPrice).toBeCloseTo(150, 2)` стоит на строке
`src/composables/useOrderCreate.spec.ts:547` (случай «правка цены меняет маржу
строки»).

```
 FAIL  src/composables/useOrderCreate.spec.ts > useOrderCreate — правка строки на
       создании > правка цены меняет маржу строки
AssertionError: expected 120 to be close to 150, received difference is 30, but
expected 0.005
 ❯ src/composables/useOrderCreate.spec.ts:547:28
    547|     expect(line.unitPrice).toBeCloseTo(150, 2)

 Test Files  1 failed (1)
      Tests  4 failed | 15 passed (19)
```

Четыре случая краснеют именно те, что и должны: правка обходит `applyLineEdit` —
смена единицы, маржа и цена перестают двигаться. Мутация откачена, повторный прогон
на исходном файле — 68 passed (см. выше).

## Что в этой задаче не прогнано и почему

Playwright в песочнице исполнителя не гонялся: браузер и порт даёт контроллер, а
новая спека `order-units-margin.spec.ts` — задача 14 плана, не эта. Правок в
существующие эталоны снимков не было, перезаписи нет. e2e-файлы заказов правились
только по токенам (п. 3) и ждут прогона контроллера.

Финальный свип (задача 15 плана) этой задачей не выполняется по плану: он идёт после
всех задач этапа, и линзы Л1–Л10 по нему — отдельная приёмка.
