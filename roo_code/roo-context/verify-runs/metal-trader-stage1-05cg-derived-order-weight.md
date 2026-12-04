# Цикл проверок: stage1-05cg-derived-order-weight

Задача 5 (подпункт 5г, часть про вес) и пункт задачи 6 плана
`roo_code/plans/orders/metal-trader-stage1-plan.md`, решение Р10: вес заказа перестаёт
вводиться руками и становится производным.

До этой задачи `recalcOrder` веса не трогал вовсе (комментарий «The order's `totalWeight` is
NOT derived here … Deriving the total from it is task 5 of the stage plan (Р10)»), `mockPatchOrder`
принимал его из тела, а карточка держала поле ввода `field-total-weight`.

## Что сделано

### Общее правило — одна реализация на три стороны

`services/orderLines.ts`, рядом с `batchQuantityInLineUnit` и `lineQuantityInBatchUnit`:
`weightOfLines(lines)` отдаёт `{ kg, withoutWeight }` — сумму килограммов тех строк, чья мера
килограммы знает, и счёт строк, которые их не знают. Вес одной строки берётся только через её
снимок меры: `convertQuantity(quantity, uomIdFromOrderLineUnit(unit), 'uom-kg', measure)`. `null`
оттуда означает «строка веса не знает»: такая строка не складывается и нулём не подменяется, а
увеличивает счётчик. Сумма округляется складским `roundQuantity` — тем же правилом, что и сами
количества.

Зовут функцию трое, второй формулы веса строки в дереве нет:
`grep -rn "weightOfLines" frontend_vue/src` даёт одно объявление (`services/orderLines.ts`) и по
одному вызову из `services/mocks/orders.ts` (`recalcOrder`), `composables/useOrderCard.ts`
(`weight`) и `composables/useOrderCreate.ts` (`recalcLocalTotals`); остальные вхождения —
импорты, комментарии и спеки.

Ловушка «вес хлыста вместо веса метра» закрыта построением: мера знает и вес метра
(`uom-m → uom-kg` = 0,888 у `prod-107`), и длину хлыста (`uom-pcs → uom-m` = 12), а функция
спрашивает килограммы у ЕДИНИЦЫ СТРОКИ. Счёт по хлысту дал бы ×12 — это отдельный случай спеки
и отдельная инверсия (И3 ниже).

### Сервер (`services/mocks/orders.ts`)

- `recalcOrder` ставит `order.totalWeight = weightOfLines(order.items).kg` — там же, где
  `totalAmount` и `totalVat`. Услуги в сумму не входят: у них нет ни меры, ни складской единицы;
- `mockPatchOrder` не читает `delta.totalWeight` ни в одном месте: убраны и присваивание с
  комментарием «Hand-entered until products carry a weight», и ключ `totalWeight` из
  `requireFiniteNumbers` (там осталось пять ключей). **Нового кода отказа не появилось** — вес
  стал производным ровно как `totalAmount`, и белый список отбрасывает присланное молча;
- в генераторе демо-заказов `const totalWeight = 0` остался заготовкой поля: оба прохода
  `recalcOrder` в генераторе перезаписывают его выведенным числом.

### Клиент

- `composables/useOrderCard.ts`: `totalWeight` ушёл из `OrderFormFields`, из `SAVABLE_FIELDS`, из
  инициализации формы, из нормализатора NaN и из `load()`. Взамен — `weight`, computed над
  `order.value.items` той же `weightOfLines`; это производное на показ, в теле сохранения его нет;
- `views/admin/orders/OrderCardPage.vue`: на месте `<input v-model.number="form.totalWeight">`
  производное число только на показ (`readonly`, `data-test="order-total-weight"`, подпись «kg»
  осталась), под ним подсказка «считается, не вводится», и рядом «Без веса: N» —
  `data-test="order-weight-missing"`, показывается только когда такие строки есть. Ноль вместо
  неизвестного веса не подставляется;
- `composables/useOrderCreate.ts`: в `recalcLocalTotals` строка
  `totalWeight: localOrder.value.totalWeight` с комментарием «Nothing to compute it from while
  products carry no weight» заменена вызовом той же `weightOfLines`;
- `i18n/admin/orders.ts`: `field_total_weight_hint` и `weight_missing_lines` заведены сразу в
  `ru`, `en`, `lt` (паритет сторожит `npm run verify`);
- `types/order.ts`: комментарий к `totalWeight` переписан — «Entered by hand» заменено описанием
  производного.

### Документы

`roo-context/api/orders.md` (запрос PATCH — семь ключей вместо восьми; абзац про `totalWeight`;
коды ошибок — пять числовых полей вместо шести; список производных — десять на заказе),
`plans/api/audit/orders.md` (те же три места), `plans/orders/orders-backend-contract.md` (§4.2,
абзац Р10). В том же §4.2 поправлен соседний маркер «форма спроектирована, в коде ещё не
реализована» у `measure`, `priceUomId` и `pinned`: все три объявлены в `types/order.ts` и
заполняются `buildOrderItem`, то есть утверждение было ложным.

## Прогоны — команды и фактический вывод

**1. Инварианты демо-мока заказов ДО правки.**
`cd frontend_vue && npx vitest run src/services/mocks/orders.spec.ts`
→ `exit=0`, `Test Files 1 passed (1)`, `Tests 203 passed (203)`.

**2. Они же ПОСЛЕ правки** (с двумя переписанными утверждениями).
`cd frontend_vue && npx vitest run src/services/mocks/orders.spec.ts`
→ `exit=0`, `Test Files 1 passed (1)`, `Tests 203 passed (203)`.
Число тестов то же: оба `expect(order.totalWeight).toBe(0)` переписаны на месте, а не удалены.
Цена продажи и себестоимость строки остались в одной единице цены — ни одного сида мока эта
задача не трогала (`git diff` по `mocks/orders.ts` не содержит ни одного литерала данных).

**3. Новая спека задачи.**
`cd frontend_vue && npx vitest run src/services/mocks/order-derived-weight.spec.ts`
→ `exit=0`, `Test Files 1 passed (1)`, `Tests 5 passed (5)`.

**4. Карточка.**
`cd frontend_vue && npx vitest run src/composables/useOrderCard.spec.ts`
→ `Tests 17 passed (17)` (было 15).
`cd frontend_vue && npx vitest run src/composables/useOrderCard.review.spec.ts`
→ `Tests 10 passed (10)` (было 9).

**5. Страница создания.**
`cd frontend_vue && npx vitest run src/composables/useOrderCreate.spec.ts`
→ `Tests 13 passed (13)` (было 12).

**6. Машинная приёмка.**
`cd frontend_vue && npm run verify`
→ `exit=0`, `Test Files 120 passed (120)`, `Tests 1819 passed | 3 skipped (1822)`.
Счётчики из вывода: `[ссылки] документов 68 · ссылок 15286 · битых 1039`,
`[контракт] сведено доменов: 17 · описано эндпоинтов: 176 из 176 · спроектировано впрок: 1`.

**7. Аудит заказов.**
`cd frontend_vue && npm run test:audit`
→ `exit=0`, `Test Files 22 passed (22)`, `Tests 97 passed (97)`.
Каталог кодов §6 и множество кодов, которые бросает мок, не изменились — именно это и сверяет
`order-audit-contract-conformance.spec.ts` внутри этого прогона.

**Playwright не запускался.** В проверки задачи он не поставлен, и я его не гонял; про
`tests/e2e/admin/orders/orders.spec.ts` ниже сказано отдельно. Свои финальные `npm run verify`,
`task.checks` и проверку ссылок контроллер выполняет сам.

### Промежуточный красный — и почему он был настоящим

Первый `npm run verify` после правки спеков упал: `exit=1`,
`src/services/expectBudget.spec.ts > бюджеты в спеке заказов не сняты` —
`AssertionError: expected 293 to be greater than or equal to 294`. Удаление из теста «saving
stores the fields the admin owns» проверки `field-total-weight` унесло с собой один
`{ timeout: DATA_READY_TIMEOUT }`, а храповик сторожит их число.

Сторож `src/services/expectBudget.spec.ts` в outputs задачи не входит, и опускать его порог я не
стал. Вместо этого спек заказов получил СВОЙ тест на новое поведение — «the order weight is
derived from the lines, not typed in»: вес доступен только на чтение
(`toHaveJSProperty('readOnly', true)`), сам по себе карточку грязной не делает, и после круга
через сервер остаётся числом. Счёт бюджетов после этого — 296
(`grep -c "timeout: DATA_READY_TIMEOUT" tests/e2e/admin/orders/orders.spec.ts`), гейт зелёный.
Это не обход храповика: тест закрывает ровно то поведение, которое задача завела, и написан он
не ради числа.

## Инверсии (Л9) — каждая с командой и выводом

Файлы перед инверсиями скопированы, после каждой возвращены; совпадение подтверждено `md5sum`
(`orderLines.ts` 8671e2b1…, `mocks/orders.ts` aee23017…, `useOrderCard.ts` cbf16926…,
`useOrderCreate.ts` efa20b61…).

**И0 (неудачная, записана как есть).** Первой попыткой я заменил ветку `null` на
`kg += inKg ?? 0`, ОСТАВИВ счётчик. Прогон
`npx vitest run src/services/mocks/order-derived-weight.spec.ts` → `Tests 5 passed (5)`, то есть
красного не случилось. Это не слепота спеки (#71), а неверная инверсия: прибавление нуля сумму
не меняет, и поведение не менялось вовсе. Настоящая порча — считать такую строку ВЗВЕШЕННЫМ
нулём, то есть и слагаемым ноль, и счётчиком ноль. Она ниже.

**И1. Строка без веса считается взвешенным нулём** (ветка `null` убрана целиком,
`kg += inKg ?? 0`, счётчик не растёт).
`npx vitest run src/services/mocks/order-derived-weight.spec.ts` → `exit=1`,
`Tests 1 failed | 4 passed (5)`; красный «строка без веса не становится нулём, а попадает в
счётчик»: `expected { kg: +0, withoutWeight: +0 } to deeply equal { kg: 0, withoutWeight: 2 }`.
Та же порча против карточки: `npx vitest run src/composables/useOrderCard.spec.ts` →
`Tests 1 failed | 16 passed (17)`, красный «показывается производным от строк, а строка без меры
идёт в счётчик».

**И2. Количество складывается без перевода в килограммы**
(`const inKg = line.measure === null ? null : line.quantity`).
`npx vitest run src/services/mocks/order-derived-weight.spec.ts` → `exit=1`, `Tests 5 failed (5)`;
случай `prod-003` краснеет именно тем, ради чего он заведён:
`AssertionError: expected 2.5 to be 2500` — 2,5 т строки приняты за 2,5 кг.

**И3. Вес выведен через длину хлыста, а не через вес одной единицы строки**
(`uomIdFromOrderLineUnit(line.unit)` заменён на `'uom-pcs'`).
`npx vitest run src/services/mocks/order-derived-weight.spec.ts` → `exit=1`, `Tests 5 failed (5)`;
случай `prod-107` краснеет ровно двенадцатикратной ошибкой:
`AssertionError: expected 1278.72 to be 106.56`.

**И4. `recalcOrder` перестал выводить вес** (`void weightOfLines` вместо присваивания).
`npx vitest run src/services/mocks/order-derived-weight.spec.ts src/services/mocks/orders.spec.ts`
→ `exit=1`, `Tests 6 failed | 202 passed (208)`; среди красных — оба переписанных утверждения
демо-мока: «weighs itself by its lines, and counts apart the lines it cannot weigh» и «invents
nothing: it is assembled by the endpoints, so it obeys the rollup» (`expected +0 to be 323`).
То есть переписанные утверждения действительно проверяют вывод, а не форму.

**И5. `totalWeight` возвращён в `requireFiniteNumbers` мока.**
`npx vitest run src/services/mocks/order-derived-weight.spec.ts` → `exit=1`,
`Tests 1 failed | 4 passed (5)`; красный «PATCH /orders/:id с присланным totalWeight производное
число не меняет» — `ApiRequestError: NUMBER_NOT_FINITE: totalWeight`.

Отдельно записано, чего эта инверсия НЕ доказывает. Я пробовал и более мягкую порчу — вернуть
`if (delta.totalWeight !== undefined) order.totalWeight = delta.totalWeight` на прежнее место, —
и она прошла зелёной: присваивание стоит ДО `recalcOrder`, который тут же перекрывает
записанное. То есть само присваивание наблюдаемого следа не оставляет. Наблюдаемый след
оставляет проверка числа, и ради неё в спеку добавлен второй запрос — с `totalWeight: Number.NaN`:
пока ключ стоял в `requireFiniteNumbers`, такой запрос отвечал отказом и не сохранял даже заметку.

**И6. `totalWeight` возвращён в `OrderFormFields` и в `SAVABLE_FIELDS` карточки.**
`npx vitest run src/composables/useOrderCard.spec.ts src/composables/useOrderCard.review.spec.ts`
→ `exit=1`, `Tests 3 failed | 24 passed (27)`; красные «форма его не хранит и не шлёт»,
«does not keep the order weight in the form, and never sends it» и «keeps the form fields numbers
when a box is emptied». Падают они на утверждении о ключах формы, поэтому отдельно проверено,
что живо и утверждение о ТЕЛЕ запроса, — инверсия И7.

**И7. Карточка снова кладёт вес в тело** (`payload.totalWeight = weight.value.kg` в
`saveFormFields`, форма при этом не трогалась).
`npx vitest run src/composables/useOrderCard.spec.ts src/composables/useOrderCard.review.spec.ts`
→ `exit=1`, `Tests 2 failed | 25 passed (27)`;
`AssertionError: expected { Object (notes, totalWeight, ...) } to not have property "totalWeight"`.

**И8. `recalcLocalTotals` страницы создания снова держит прежнее число.**
`npx vitest run src/composables/useOrderCreate.spec.ts` → `exit=1`,
`Tests 1 failed | 12 passed (13)`; красный «складывает вес строк с мерой и не выдумывает его у
строк без меры»: `expected +0 to be 0.888`.

У каждой инверсии нашлось своё покраснение (кроме И0, где покраснения не было и вывод сделан
обратный — порча была не та), то есть «сломано не то место» (#71) исключено.

## Ссылки `файл:строка` — замер разницы

База снята ДО правок тем же резолвером:
`cd frontend_vue && npx vitest run src/services/contractRefs.spec.ts`.

| | битых всего |
|---|---|
| рабочее дерево до задачи | 994 |
| после задачи | 1039 |

Рост **+45, и все до единой — ДОСЛОВНО переехавшие строки**: правка сдвинула содержимое пяти
файлов кода (`mocks/orders.ts` +1 импорт и −4 строки в `mockPatchOrder`, `orderLines.ts` +2
импорта и новый блок, `useOrderCard.ts`, `useOrderCreate.ts`, `types/order.ts`). Проверено
поимённо на шести мишенях: `STORE` 1006 → 1007, `mockGetOrders` 1524 → 1525, `activeOrders`
1643 → 1644, `pendingOrders` 1644 → 1645, `auditLog.push` 577 → 578, `shipments: Shipment[]`
525 → 527, `settings.constants.vatRate` 364 → 365. Такие номера перенумеровывает контроллер;
`refs_shift.py` я не запускал ни разу.

Пофайлово (битых до → после): `api/orders.md` 74 → 95, `api/sales-crm.md` 1 → 8,
`audit/sales-crm.md` 13 → 20, `audit/orders.md` 18 → 20, `api/clients.md` 50 → 51,
`00-conventions.md` 30 → 31, `api/services.md` 21 → 22, `audit/00-решения-владельца.md` 29 → 30,
`audit/clients.md` 4 → 5, `audit/uploads.md` 44 → 45, `contract-sync-sales-crm-bugs.md` 4 → 6,
`contract-sync-services-bugs.md` 5 → 6; меньше стало у `contract-sync-orders-bugs.md` 12 → 11.

**Своих ссылок с номерами строк я не вводил ни одной.** Весь новый текст называет место в коде
именем в бэктиках (`weightOfLines`, `recalcOrder`, `mockPatchOrder`, `requireFiniteNumbers`,
`SAVABLE_FIELDS`, `saveFormFields`, `patchOrder`, `buildOrderItem`).

Три ссылки, которые мои же предложения сделали неверными, я убрал, а не оставил и не
перенумеровал: `mocks/orders.ts:1790-1792` и `mocks/orders.ts:199-254` в `api/orders.md`,
`mocks/orders.ts:1790-1792` и `src/services/ordersService.ts:80` в `audit/orders.md`,
`mocks/orders.ts:235-245` и `types/order.ts:519-523` там же, где они стояли при старом
утверждении. Замер после этого показал, что ни одна новая битая ссылка в трёх моих документах не
принадлежит переписанному мной предложению: построчный дифф отчёта по `api/orders.md` и
`audit/orders.md` даёт только мишени в чужих абзацах, и все они — сдвиг на 1–4 строки.

## Линзы

- **Л1 (реактивность).** Добавлен один computed — `weight` в `useOrderCard.ts`, над
  `order.value?.items`. `structuredClone`, `toRaw` и `watch({deep:true})` задача не трогала;
  нормализатор NaN стал короче на одну строку и остался `watch` по форме. Проверено:
  `grep -n "structuredClone\|toRaw(\|useHead(\|watch(" src/composables/useOrderCard.ts` →
  одна строка, `282:  watch(` — тот самый нормализатор; ни `structuredClone`, ни `toRaw`,
  ни второго вотчера задача не добавила.
- **Л2 (i18n).** Два новых ключа заведены в трёх языках; паритет считает `npm run verify`
  (зелёный). В шаблоне оба идут через `t()`, интерполяция — `{ count }`, как у соседей
  (`add_item_modal_save_btn`). Сырых ключей в DOM не добавлено.
- **Л3 (контракт и HTTP).** Метод не менялся. Форма тела описана в трёх местах и везде теперь
  одна — семь ключей: `SAVABLE_FIELDS` в коде, раздел `PATCH /api/orders/:id` в `api/orders.md`,
  тот же блок в аудите. Коды отказов сверены машинно — `order-audit-contract-conformance.spec.ts`
  внутри `npm run test:audit` зелёный, а он сравнивает три множества: что мок бросает, что
  перечислено в §6 и у чего есть сообщение человеку. Нового кода не заведено.
- **Л4 (мок = правда).** Демо-мок после правки показывает не украшенный, а выведенный вес: из
  ста заказов у 55 он больше нуля, 202 строки веса не знают (замер скриптом по `mockGetOrders` +
  `weightOfLines`). Заказ целиком из невзвешиваемых строк показывает 0 кг — и спека отличает это
  от «взвешено в ноль» счётчиком, а не суммой.
- **Л5 (один источник правила).** `grep -rn "weightOfLines" src` — одно объявление, три вызова
  (мок, карточка, страница создания), остальное импорты и спеки. Второй формулы веса строки в
  дереве нет; машинная часть линзы (`npm run dupes` внутри `verify`) зелёная.
- **Л6 (UI и CSS).** Новых классов не заведено: `glass-input` + `input-with-suffix` +
  `field-hint` — ровно те же, что у соседнего `field-total-cost` в том же файле, поэтому
  источник стилей у них один и общий. Поле только на чтение сделано как у соседа — `:value` без
  `v-model` (питфолл #49 про `readonly` с `v-model`).
- **Л7 (права, флаги, роутинг).** Ни флагов, ни роутов, ни прав задача не трогает. Вес
  занавеской не закрыт и раньше не был.
- **Л8 (сохранение и потеря данных).** Поле ввода исчезло — терять стало нечего; dirty-check из-за
  веса карточку больше не пачкает (проверено тестом «форма его не хранит и не шлёт»: единственный
  `patchOrder` за сохранение несёт `notes` и не несёт `totalWeight`). `load()` больше не
  переписывает весом форму.
- **Л9 (тесты, которые ничего не утверждают).** Восемь инверсий выше плюс одна неудачная,
  записанная как неудачная. Отдельно разобрано, что утверждение «PATCH не меняет вес» само по
  себе устраивалось бездействием (#68), и ради настоящей проверки в него добавлен запрос с
  `NaN`.
- **Л10 (целостность).** Дублей имён в роутере не заводилось, i18n-домен тот же, `npm run verify`
  зелёный целиком.

## Утверждения документов, которые опровергал мой же дифф

Найдены перечитыванием трёх документов и поправлены, а не оставлены:

1. «Клиент шлёт **восемь**: … `totalWeight`» — в `api/orders.md` и в аудите. Теперь семь, и
   `totalWeight` среди них нет;
2. «**`totalWeight` из восьми ключей уходит — этап 1 (форма спроектирована, в коде ещё не
   реализована)**» — абзац целиком заменён описанием того, что в коде есть;
3. «`NUMBER_NOT_FINITE` по **шести** числовым полям» — их пять: `vatPercent`,
   `defaultMarginPercent`, `defaultDiscountPercent` и два легаси-алиаса;
4. «**Исключение — `totalWeight`:** он вводится руками, пока ни у одного товара нет веса» —
   исключения больше нет, производных на заказе стало десять;
5. «Вес заказа **становится** производным» в контракте домена — стал;
6. соседний маркер §4.2 «Мера строки, единица цены и выбранная партия — этап 1 (форма
   спроектирована, **в коде ещё не реализована**)»: `measure`, `priceUomId` и `pinned` объявлены
   в `types/order.ts` и заполняются `buildOrderItem`, то есть утверждение было ложным ещё до
   этой задачи. Поправлено на то, что во фронтенде они есть, а бэкенд их не получал (Р11).

## Чего эта задача НЕ сделала

- **Страница создания вес на экране не показывает.** `useOrderCreate` его считает и отдаёт, но
  ни один шаблон его не читает — плашка итогов это задача 10 плана. Счётчик «без веса» страница
  создания поэтому тоже не отдаёт: заводить экспорт, которого никто не зовёт, значит заводить
  мёртвый код;
- **модалка подбора товаров снимок меры строке не передаёт.** `addItem` в `useOrderCreate`
  строит строку без `measure` — снимок делает сервер при создании строки (задача 5в). Значит до
  сохранения местный вес на странице создания равен нулю у всех строк, а после сохранения
  карточка показывает настоящий. Это разрыв, но он не этой задачи: мера на клиенте появится
  вместе с задачами 8–10;
- **колонки «вес строки» в таблице заказа нет** — задача 8 плана;
- **Playwright не запускался.** Спека `tests/e2e/admin/orders/orders.spec.ts` приведена в
  соответствие с разметкой (`field-total-weight` убран отовсюду, добавлен тест на производное
  поле), но прогона браузером за ней нет;
- **бэкенд не тронут ни одним файлом** (Р11): `git status --porcelain` показывает только
  `frontend_vue/src`, `frontend_vue/tests` и `roo_code/`.
