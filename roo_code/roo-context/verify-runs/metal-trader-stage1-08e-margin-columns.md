# Задача 8д — колонки маржи и подсветка порога Р8

**Область:** последний незакрытый пункт задачи 8 плана
`roo_code/plans/orders/metal-trader-stage1-plan.md` («**Маржа:** колонки «маржа %», «маржа €»,
«маржа €/т» или «€/кг» … Подсветка Р8 — классы `is-margin-low` / `is-margin-negative`»).
Три прежних пункта задачи 8 (количество с выбором единицы, колонка веса строки, цена в единице
цены товара) в эту задачу НЕ входили и не трогались. Колонки «Маржа %» (`marginPercent`) и
«Маржа» в евро (`line-margin`) уже были — вторых таких не заводилось.

**Что тронуто:** `domain/measure.ts` (экспорт `isWeightUom` поверх существующей
`CONVERTIBLE_CATEGORY`), `domain/measure.spec.ts` (4 случая), `services/orderLineCells.ts`
(приватный `hasKnownCost`, новые `marginWeightUom`, `marginPerWeightText`, `marginClass`),
`services/orderLineCells.spec.ts` (16 новых случаев: 26 было, стало 42),
`services/orderLines.ts` (только комментарий `weightOfLines` — у веса строки стало три
спрашивающих), `views/admin/orders/OrderItemsTable.vue` (новая колонка
`line-margin-per-weight`, `useSettings`, подсветка обеих клеток),
`views/admin/orders/OrderCardPage.vue` (подсветка маржи в таблице УСЛУГ),
`i18n/admin/orders.ts` (`col_margin_per_weight` ×3), `styles/admin/orders_card.css`
(`.is-margin-low`, `.is-margin-negative`, плюс правка устаревшего комментария о числе
столбцов).

---

## 1. Имена классов Р8 были свободны

```
# снято ДО правки
cd frontend_vue && grep -rn "is-margin-low|is-margin-negative" src
(ни строки вывода, exit=1)
```

Греп по `src` целиком, а не по `src/styles`: объявление могло лежать в `<style>` внутри
`.vue`, и там отсутствие `scoped` делает правило глобальным (питфолл #73). Отдельно
проверено, что таких блоков в заказах нет вовсе:

```
# снято ДО правки
cd frontend_vue && grep -rn "margin-negative" src --include=*.css --include=*.scss --include=*.vue
src/styles/admin/orders_card.css:263:.order-lines-table .margin-negative {
src/views/admin/orders/OrderCardPage.vue:1678:                    :class="{ 'margin-negative': lineMargin(svc) < 0 }"
src/views/admin/orders/OrderCardPage.vue:2290:                :class="{ 'margin-negative': line.shippable < line.remaining }"
src/views/admin/orders/OrderItemsTable.vue:459:              :class="{ 'margin-negative': lineMargin(item) < 0 }"
```

Это состояние ДО правки: одно объявление и три читателя. Новые имена и новые символы
задачи во всём дереве на HEAD тоже отсутствовали:

```
# HEAD — то есть дерево ДО этой задачи
git grep -n "line-margin-per-weight|marginPerWeightText|marginWeightUom|isWeightUom|marginClass" HEAD -- frontend_vue/src frontend_vue/tests
(ни строки вывода, exit=1)
```

## 2. Читатели `margin-negative` ПОСЛЕ правки

```
cd frontend_vue && grep -rn "margin-negative" src --include=*.css --include=*.scss --include=*.vue | sort
src/styles/admin/orders_card.css:299:.order-lines-table .margin-negative {
src/styles/admin/orders_card.css:318:.order-lines-table .is-margin-negative {
src/views/admin/orders/OrderCardPage.vue:2301:                :class="{ 'margin-negative': line.shippable < line.remaining }"
src/views/admin/orders/OrderItemsTable.vue:70: * and the tenant's `constants.lowMarginPercent`, and the old `margin-negative`
```

Из таблицы товаров (`OrderItemsTable.vue`) и из таблицы услуг (клетка `line-margin`
в `OrderCardPage.vue`) класс ушёл; в плане отгрузки (`line.shippable < line.remaining`) он остался
нетронутым вместе со своим объявлением — ровно как требует задание. Две лишние строки в
выводе — не читатели: `is-margin-negative` в `orders_card.css` попадает в выдачу потому,
что `margin-negative` — её подстрока, а строка в `OrderItemsTable.vue` — упоминание
старого имени в комментарии, объясняющем, куда оно делось.

Оба новых имени на месте:

```
cd frontend_vue && grep -rn "is-margin-low\|is-margin-negative" src --include=*.css --include=*.vue --include=*.ts | grep -v spec | sort
src/services/orderLineCells.ts:398:  if (totals.marginAmount < 0) return 'is-margin-negative'
src/services/orderLineCells.ts:399:  return totals.actualMarginPercent < lowMarginPercent ? 'is-margin-low' : ''
src/styles/admin/orders_card.css:314:.order-lines-table .is-margin-low {
src/styles/admin/orders_card.css:318:.order-lines-table .is-margin-negative {
```

Имена классов рождаются ровно в одном месте — в `marginClass`; шаблоны зовут её, строковых
литералов классов в них нет.

### Замер, который расходится с посылкой задания

Задание говорит: «объявление `.margin-negative` в CSS остаётся ради неё [строки плана
отгрузки]». Фактически объявление до строки плана отгрузки **не достаёт и никогда не
доставало**: единственное объявление — `.order-lines-table .margin-negative`, а таблица
плана отгрузки живёт в модалке отгрузки и класса `order-lines-table` не несёт:

```
cd frontend_vue && sed -n '2207,2210p' src/views/admin/orders/OrderCardPage.vue
      <div class="data-table-wrapper">
        <table class="data-table">
          <thead>
            <tr>
```

То есть красным это количество не было и до задачи. Объявление и строку я **не трогал** —
задание велит оставить их нетронутыми, и это выполнено буквально; расхождение записано
здесь, а не исправлено молча. Чинить его — отдельное решение (вторая реализация не
заводилась, поведение не менялось).

## 3. Весовая единица спрашивается у домена, второго списка нет

```
cd frontend_vue && grep -rn "'weight'" src --include=*.ts --include=*.vue | sort
src/domain/measure.ts:333:const CONVERTIBLE_CATEGORY: Record<string, 'weight' | 'length' | 'area' | 'quantity'> = {
src/domain/measure.ts:334:  [UOM_KG]: 'weight',
src/domain/measure.ts:335:  [UOM_T]: 'weight',
src/domain/measure.ts:356:  return CONVERTIBLE_CATEGORY[uomId] === 'weight'
src/services/mocks/settings.ts:104:      category: 'weight',
src/services/mocks/settings.ts:98:      category: 'weight',
src/types/settings.ts:55:  | 'weight'
src/views/admin/settings/SettingsLayout.vue:179:  category: 'weight',
src/views/admin/settings/SettingsLayout.vue:267:  { value: 'weight', label: t('settingsUom.category_weight') },
src/views/admin/settings/SettingsLayout.vue:372:  newUom.value = { code: '', name: '', category: 'weight' }
```

Четыре вхождения в `measure.ts` — это ОДНА таблица категорий и единственное обращение к
ней (`isWeightUom`). Остальные пять — сам справочник единиц: форма настроек, тип
`UomCategory` и мок справочника. Второго списка весовых единиц в заказах нет.

## 4. Вес берётся одним вызовом, второй формулы нет

```
cd frontend_vue && grep -rn "lineWeightIn(\|weightOfLines(" src --include=*.ts --include=*.vue | grep -v "\.spec\.ts" | sort
src/composables/useOrderCard.ts:371:  const weight = computed(() => weightOfLines(order.value?.items ?? []))
src/composables/useOrderCreate.ts:399:      totalWeight: weightOfLines(localOrder.value.items).kg,
src/services/mocks/orders.ts:255:  order.totalWeight = weightOfLines(order.items).kg
src/services/orderLineCells.ts:318:  const kg = lineWeightIn(line, 'uom-kg')
src/services/orderLineCells.ts:362:  const weight = lineWeightIn(line, marginWeightUom(line))
src/services/orderLines.ts:426:export function lineWeightIn(line: WeighedLine, uomId: string): number | null {
src/services/orderLines.ts:463:export function weightOfLines(lines: readonly WeighedLine[]): LinesWeight {
src/services/orderLines.ts:467:    const inKg = lineWeightIn(line, 'uom-kg')
```

Объявление `lineWeightIn` одно, и вызовов у него три: сумма
`weightOfLines`, колонка веса строки (`lineWeightText`) и новая колонка маржи на единицу
веса. Сама `weightOfLines` объявлена один раз и зовётся тремя местами, где рождается
`Order.totalWeight`. Второй формулы веса строки нет ни у кого.

Арифметики по `perBase` в `orderLineCells.ts` тоже нет ни одной — единственное вхождение
слова лежит в комментарии, который это и объясняет:

```
cd frontend_vue && grep -n "perBase" src/services/orderLineCells.ts
350: * веса строки и сумма `weightOfLines` (Р10). Своей арифметики по `perBase`
```

## 5. Предикат «себестоимость известна» записан один раз

```
cd frontend_vue && grep -n "unitCost > 0\|hasKnownCost" src/services/orderLineCells.ts
89:function hasKnownCost(line: OrderLine): boolean {
90:  return line.unitCost > 0
102:      return hasKnownCost(line) ? money(line.marginPercent) : '—'
361:  if (!hasKnownCost(line)) return '—'
393: * `hasKnownCost`, что у клетки наценки.
396:  if (!hasKnownCost(line)) return ''
```

Сравнение `unitCost > 0` стоит ровно в одной строке — теле `hasKnownCost`. Ниже три
вызова: клетка наценки (`cellValue`), прочерк в колонке маржи на вес
(`marginPerWeightText`) и отсутствие подсветки (`marginClass`); шестое вхождение —
упоминание имени в комментарии.

## 6. Ключ заголовка в трёх языках

```
cd frontend_vue && grep -n "col_margin_per_weight" src/i18n/admin/orders.ts
173:      col_margin_per_weight: 'Маржа/вес',
707:      col_margin_per_weight: 'Margin/weight',
1240:      col_margin_per_weight: 'Marža/svoris',
```

По одному на `ru`, `en`, `lt`, каждый сразу за `col_margin_amount`. Счётчики ключей по
локалям сходятся:

```
cd frontend_vue && npx vitest run src/i18n
 Test Files  2 passed (2)
      Tests  9 passed (9)
```

## 7. Красное и жёлтое — почему знак берётся у `marginAmount`

Р8 называет три исхода: ниже порога — жёлтый, меньше нуля — красный, без себестоимости —
подсветки нет. Оба числа берутся из ОДНОГО вызова `calcLine`, и пока выручка строки не
ноль, их знаки совпадают по построению: `actualMarginPercent = marginAmount / lineNet × 100`.

Расходятся они ровно в одном месте, и место это не теоретическое — товар, отданный даром
при известной себестоимости (`marginPercent: 0, manualUnitPrice: 0`; такая строка штатно
строится `pricingSeedFor`, см. `orderLines.spec.ts` → `a price of zero`). Замер:

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts -t 'выручка ноль'
 Test Files  1 passed (1)
      Tests  1 passed | 41 skipped (42)
```

Случай утверждает три факта разом: `lineMargin` = −1000 (маржа отрицательна),
`actualMarginPercent` = 0 (`calcLine` отдаёт ноль сторожем от деления на ноль, а не
утверждением о марже) и класс = `is-margin-negative`. Если бы красное решалось долей,
худший из случаев — продажа в полный убыток — был бы покрашен жёлтым, то есть
предупреждение гасилось бы именно там, ради чего оно заведено. Доля продолжает решать
ЖЁЛТОЕ, то есть сравнение с порогом идёт по фактической марже, а не по плановой наценке —
это и проверяет инверсия № 1 ниже.

## 8. Прогоны и инверсии (Л9)

### 8.1. Новые случаи

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
exit=0
 Test Files  1 passed (1)
      Tests  42 passed (42)
```

```
cd frontend_vue && npx vitest run src/domain/measure.spec.ts
exit=0
 Test Files  1 passed (1)
      Tests  56 passed (56)
```

### 8.2. Инверсия № 1 — подсветка смотрит на плановую наценку вместо фактической маржи

Мутация в `marginClass`:

```ts
  return line.marginPercent < lowMarginPercent ? 'is-margin-low' : ''
```

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
 FAIL  … > marginClass > фактическая маржа ниже порога — жёлтый, хотя плановая наценка выше
AssertionError: expected '' to be 'is-margin-low' // Object.is equality
 FAIL  … > marginClass > порог — именно аргумент: та же строка краснеет при пороге выше её маржи
AssertionError: expected '' to be 'is-margin-low' // Object.is equality
      Tests  2 failed | 40 passed (42)
```

Случай ровно тот, что назван критерием: наценка 20 % (выше порога 5), скидка 14 %, после
неё от выручки остаётся 3.1008 % — ниже порога. Мутация откачена.

### 8.3. Инверсия № 2 — жёлтая ветка убрана

Мутация в `marginClass`:

```ts
  void lowMarginPercent
  return ''
```

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
 FAIL  … > marginClass > фактическая маржа ниже порога — жёлтый, хотя плановая наценка выше
AssertionError: expected '' to be 'is-margin-low' // Object.is equality
 FAIL  … > marginClass > порог — именно аргумент: та же строка краснеет при пороге выше её маржи
AssertionError: expected '' to be 'is-margin-low' // Object.is equality
      Tests  2 failed | 40 passed (42)
```

Мутация откачена.

### 8.4. Инверсия № 3 — маржа на вес считается по весу ХЛЫСТА

Ловушка, названная заданием. Числа настоящие — мера арматуры `prod-107` (склад и продажа
в метрах, 0,888 кг/м, хлыст 12 м), построенная `productMeasure`.

Мутация в `marginPerWeightText` (количество строки читается как штуки, то есть вес берётся
хлыстами):

```ts
  const weight = convertQuantity(line.quantity, 'uom-pcs', marginWeightUom(line), line.measure)
```

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
 FAIL  … > marginPerWeightText > весовая единица цены: 200 евро на 0,1171 т — это 1707.94 за тонну
AssertionError: expected '—' to be '1707.94' // Object.is equality
 FAIL  … > marginPerWeightText > невесовая единица цены: те же 200 евро на 117,1 кг — это 1.71 за килограмм
AssertionError: expected '—' to be '1.71' // Object.is equality
 FAIL  … > вес одной единицы, а не хлыста (prod-107) > 200 евро на 0,00888 т — это 22522.52 за тонну, а не 1876.88 (счёт по хлысту)
AssertionError: expected '1876.88' to be '22522.52' // Object.is equality
      Tests  3 failed | 39 passed (42)
```

`1876.88` против `22522.52` — отношение ровно двенадцать: десять метров весят 8,88 кг,
а счёт по хлысту взял вес одного двенадцатиметрового хлыста, 10,656 кг. Число совершенно
обычного вида, и молча такое не замечается. Два первых падения — у трубы из опорного
случая штук в мере нет вовсе, поэтому мутация там отдаёт `null` и вместо числа встаёт
прочерк: второй способ той же мутации выдать себя. Мутация откачена.

### 8.5. Инверсия № 4 — единица цены берётся без проверки, весит ли она

Мутация в `marginWeightUom`:

```ts
  return priceUomId !== null ? priceUomId : 'uom-kg'
```

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
 FAIL  … > marginWeightUom > единица цены не весит или её нет вовсе — килограмм
AssertionError: expected 'uom-m' to be 'uom-kg' // Object.is equality
 FAIL  … > marginPerWeightText > невесовая единица цены: те же 200 евро на 117,1 кг — это 1.71 за килограмм
AssertionError: expected '20.00' to be '1.71' // Object.is equality
```

`20.00` — это маржа на МЕТР, которая встала бы в колонку, обещающую вес. Мутация откачена.

### 8.6. Инверсия № 5 — `isWeightUom` считает весовой любую известную единицу

Мутация в `domain/measure.ts`:

```ts
  return CONVERTIBLE_CATEGORY[uomId] !== undefined
```

```
cd frontend_vue && npx vitest run src/domain/measure.spec.ts src/services/orderLineCells.spec.ts
 FAIL  src/domain/measure.spec.ts > isWeightUom > метр, штука и квадратный метр — не весовые
AssertionError: expected true to be false // Object.is equality
 FAIL  src/domain/measure.spec.ts > isWeightUom > весовых единиц среди перечисленных ровно две
AssertionError: expected [ 'uom-kg', 'uom-t', 'uom-m', …(2) ] to deeply equal [ 'uom-kg', 'uom-t' ]
 FAIL  src/services/orderLineCells.spec.ts > … > marginWeightUom > единица цены не весит или её нет вовсе — килограмм
AssertionError: expected 'uom-m' to be 'uom-kg' // Object.is equality
 FAIL  src/services/orderLineCells.spec.ts > … > marginPerWeightText > невесовая единица цены: те же 200 евро на 117,1 кг — это 1.71 за килограмм
AssertionError: expected '20.00' to be '1.71' // Object.is equality
      Tests  4 failed | 94 passed (98)
```

Покраснели обе стороны — и спека домена, и спека клеток: функция действительно общая, а
не продублированная. Мутация откачена.

### 8.7. Инверсия № 6 — сторож «себестоимость известна» снят с подсветки

Мутация в `marginClass` (первая строка удалена):

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
 FAIL  … > marginClass > себестоимость не известна — подсветки нет вовсе
AssertionError: expected 'is-margin-low' to be '' // Object.is equality
      Tests  1 failed | 41 passed (42)
```

Строка без себестоимости покрасилась бы жёлтым — то есть предупреждала бы о марже,
которой не с чем сравнивать. Мутация откачена.

### 8.8. Инверсия № 7 — прочерк заменён нулём

Мутация в `marginPerWeightText`:

```ts
  if (weight === null || weight === 0) return money(0)
```

```
cd frontend_vue && npx vitest run src/services/orderLineCells.spec.ts
 FAIL  … > marginPerWeightText > строка без меры — прочерк, а не ноль
AssertionError: expected '0.00' to be '—' // Object.is equality
 FAIL  … > marginPerWeightText > мера без пути до веса — прочерк
AssertionError: expected '0.00' to be '—' // Object.is equality
 FAIL  … > marginPerWeightText > нулевое количество — вес нулевой, делить не на что
AssertionError: expected '0.00' to be '—' // Object.is equality
      Tests  3 failed | 39 passed (42)
```

Все три случая прочерка краснеют поимённо. Мутация откачена; дерево после отката
побайтово совпало с доинверсионным (`diff` без вывода).

### 8.9. Машинная приёмка на итоговом дереве

Прогнана здесь целиком; вердикт всё равно за контроллером, который прогонит её заново на
дереве, которое примет.

```
cd frontend_vue && npm run verify
exit=0
All matched files use Prettier code style!
[ссылки] документов 68 · ссылок 15264 · битых 992
[контракт] сведено доменов: 17 · описано эндпоинтов: 176 из 176 · спроектировано впрок: 1
 Test Files  123 passed (123)
      Tests  1888 passed | 3 skipped (1891)
```

```
cd frontend_vue && npm run test:audit
exit=0
 Test Files  22 passed (22)
      Tests  97 passed (97)
```

`битых 992` — то же число, что записал журнал задачи 8г: ни один из 68 документов счётчика
не тронут (они лежат в `roo-context/api`, `plans/api/audit` и `plans/bugs`, а этот журнал —
в `roo-context/verify-runs/`).

### 8.10. Полей `cell-input` в черновой строке по-прежнему шесть

```
cd frontend_vue && grep -n 'data-test="cell-input"\|input-test="cell-input"' src/views/admin/orders/OrderItemsTable.vue
337:                input-test="cell-input"
352:                  data-test="cell-input"
```

Два вхождения, и оба прежние: `input-test` у `UnitAmountInput` (количество) и `data-test`
у `<input>` остальных пяти клеток — итого шесть элементов `[data-test="cell-input"]` в
черновой строке. Новая клетка своего `cell-input` не несёт, поэтому три `toHaveCount(6)` в
`tests/e2e/admin/orders/orders.spec.ts` не задеты. Текст самой клетки `line-margin` не
изменился: `{{ lineMargin(item).toFixed(2) }}` как и был, менялся только её `:class` —
значит `Number(await row.locator('[data-test="line-margin"]').textContent())`
(`orders.spec.ts`) читает ровно то же.

---

## Линзы

- **Л1 (реактивность).** Нового реактивного состояния не заведено.
  `grep -n "structuredClone\|toRaw(\|useHead(\|watch(" src/services/orderLineCells.ts
  src/domain/measure.ts src/views/admin/orders/OrderItemsTable.vue` — ни одного вхождения
  (exit=1). `lowMarginPercent` в обоих представлениях — `computed` над реактивным стором
  `useSettings` (питфолл #36 не задет: ни клонирования, ни `watch` с `deep`).
  `marginClassFor`, `marginPerWeightText` и `marginWeightUom` — чистые функции от пропса,
  пересчитываются перерисовкой, как соседние `cellValue` и `lineWeightText`. Подтверждена.
- **Л2 (i18n).** Один новый ключ в трёх языках (п. 6), спеки i18n сходятся. `@`, `|` и `{`
  в тексте нет — питфолл #1 не задет. Единица в клетке рисуется `unitLabel(marginWeightUom(item))`,
  то есть справочником настроек, а не литералом «т»/«кг»: `domain/uom.ts` остаётся
  единственным источником подписей единиц. Подтверждена.
- **Л3 (контракт и HTTP).** Ни одного вызова, ни одной формы запроса, ни одного нового
  поля: обе новые функции только читают строку и считают. Эндпоинтов задача не трогает,
  write-back контракта не требуется. Подтверждена.
- **Л4 (мок = правда).** `services/mocks/*` не изменены — проверено `git status --porcelain`
  (восемь изменённых файлов, ни одного в `mocks/`). Подтверждена.
- **Л5 (один источник правила).** Три грепа: весовые единицы называет одна таблица
  категорий (п. 3), вес строки считает одна `lineWeightIn` (п. 4), предикат «себестоимость
  известна» записан одной строкой (п. 5). Плюс четвёртый — подсветка: литералов
  `is-margin-*` в шаблонах нет, класс рождается только в `marginClass`, и зовут её обе
  таблицы карточки (п. 2). Машинная часть линзы — `dupes` и sonarjs внутри `npm run verify`
  — зелёная. Подтверждена.
- **Л6 (UI и CSS).** Имена были свободны (п. 1), объявлены в постраничном файле карточки
  рядом с `.margin-negative`, селекторы `.order-lines-table …` — та же специфичность, что у
  соседей, питфолл #73 не задет. Модификаторы BEM-подобные (`is-`), питфолл #12 соблюдён.
  Жёлтый `#e9a23b` — тот же, каким этот файл уже красит подсказку «потребует реза»
  (`.cell-hint`) и наценку, заданную руками; красный `#ff4d4f` — тот же, что у
  `.margin-negative`. Подтверждена с оговоркой из раздела «Чего здесь НЕ проверено»:
  браузерного замера ширины у тринадцатой колонки не было.
- **Л7 (права, флаги, роутинг).** Обе клетки маржи стоят под тем же `v-if="canSeeCost"`,
  что и раньше; новая колонка и её заголовок — тоже. Читатель без права видеть
  себестоимость не получает ни числа, ни подсветки: столбцов у него по-прежнему девять.
  Обходного пути к марже через новую клетку нет — она ничего не редактирует и операций не
  порождает. Флагов и роутов задача не трогает. Подтверждена.
- **Л8 (сохранение и потеря данных).** Клетка нередактируемая, ввода и коммита у неё нет
  вовсе; подсветка — класс, а не значение. Ни одно хранимое число не меняется. Подтверждена.
- **Л9 (тесты).** Семь инверсий (пп. 8.2–8.8), каждая покраснела поимённо, у каждой свой
  набор упавших случаев — то есть сломано было то место. Утверждения парные там, где
  бездействие могло бы их устроить (питфолл #68): «равно `1707.94`» и «не равно `1.71`»,
  «равно `22522.52`» и «не равно `1876.88`» (плюс отдельное утверждение, что отношение
  этих двух — ровно 12), «прочерк» и «не `0.00`», «`is-margin-negative`» и «не
  `is-margin-low`». Подтверждена.
- **Л10 (целостность).** `npm run verify` и `npm run test:audit` зелёные целиком;
  `i18n/admin/index.ts`, `src/router/index.ts` и `config/featureFlags.ts` не менялись
  (`git status --porcelain` — восемь файлов, ни одного из трёх). Подтверждена.

---

## Чего здесь НЕ проверено

- **e2e не гонялся и ни один эталон снимка не перезаписывался** — заданием запрещено.
  Колонка новая, поэтому снимки карточки заказа и страницы создания после этой задачи с
  деревом разойдутся: решение, когда обновлять эталоны, — человека, не этой задачи.
- **Ширина таблицы при 1440 не перемеряна.** Столбцов у читателя с правом видеть
  себестоимость стало тринадцать вместо двенадцати; комментарий в `orders_card.css`,
  который называл число, поправлен по факту и прямо говорит, что браузерного замера не
  было. Доказать, что строка не переполняется, может только замер в браузере.
- **`npm run audit` и `npm run deadcode`** не гонялись — они вне гейта итерации.
- **Компонентного теста на разметку колонки нет.** Проверены чистые функции; то, что
  `OrderItemsTable.vue` зовёт именно их, именно под `canSeeCost` и рисует подпись единицы
  через `unitLabel`, подтверждено чтением шаблона и грепом, а не тестом.
- **Расхождение из п. 2** (объявление `.margin-negative` не достаёт до плана отгрузки)
  записано, но не починено: задание велит эти два места не трогать.

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Цикл проверок: колонки маржи и подсветка порога Р8 (задача 8д)
Итераций: 4 из 30 (полных свипов 2, проверок починки 2)    Вердикт: чистый свип
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Машинная приёмка:  typecheck OK · lint OK · dupes OK · format OK · unit OK · test:audit OK ·
                   e2e не гонялся (запрещён заданием)
Вне гейта:         npm run audit и npm run deadcode не гонялись
Линзы:             Л1–Л10 подтверждены
Найдено за прогон: 2 (блокеров 0, существенных 0, мелочей 2)   Починено: 1   Отклонено: 0
                   Записано как измерено: 1
Мелочи:            1) комментарий в `orders_card.css` утверждал «столбцов снова
                   двенадцать», а их стало тринадцать, и комментарий `weightOfLines` в
                   `orderLines.ts` называл двух спрашивающих вес строки из трёх — оба
                   поправлены по факту (это места, которые опровергал мой же дифф);
                   2) посылка задания «объявление `.margin-negative` остаётся ради плана
                   отгрузки» при замере неверна — селектор до него не достаёт и не
                   доставал; записано, не починено (задание велит не трогать).
Итерации:          1 — проверка починки (гейт после правки кода и спек: verify и
                       test:audit зелёные);
                   2 — полный свип (инверсии № 1–7, линзы Л1–Л10, грепы Л5);
                   3 — проверка починки после правки двух устаревших комментариев и
                       одного неверного числа в комментарии `marginClass` (там стояла
                       скидка 18 %, при которой маржа уходит в минус, а не ниже порога;
                       поставлены настоящие 14 % → 3,1 %);
                   4 — полный свип на итоговом дереве: verify и test:audit перегнаны,
                       зелёные, все грепы журнала пересняты на нём же.
В bugs-file ушло:  0
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
