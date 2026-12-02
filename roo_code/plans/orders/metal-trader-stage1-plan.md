# Этап 1: единицы, маржа в строке, выбор партии (К1 + К2 + К4)

**Статус:** план утверждён владельцем 2026-12-01 (Р1–Р12, с условием к Р1 — эхо цены);
решения записаны в реестр как П138–П149. Реализация не начата. Задача 0 п. 3 (запись в реестр)
этим выполнена.
**Требования:** [metal-trader-feedback-2026-11-plan.md](metal-trader-feedback-2026-11-plan.md) — К1, К2, К4,
раздел «Замена таблицы — критерий готовности».
**Решения владельца, на которые план опирается:** П135 (черновик без клиента — здесь не
реализуется, это К5, этап 6), П136 (различия заказчиков — настройки), П137 (поведение по
умолчанию по логике ERP; п. 7 — вес по теоретическому, фактический настройкой).
**Скилы:** `vue-rules.md` (весь), `verify.md` (цикл), `api-contract.md` (раздел контракта),
`create-plan.md` (форма плана). Это не новая страница, поэтому фазы `create-page.md`
отображены на задачи таблицей в конце, а неприменимые названы с причиной.

Ветка: `feat/orders-stage1-units-margin-batches` от `main`. Бэкенд этап не трогает (решение Р11).

---

## 1. Замер (2026-12-01) — от чего план отталкивается

Каждый пункт проверен чтением кода в этой сессии.

| # | Факт | Где |
|---|---|---|
| З1 | Строка заказа знает одну единицу `unit: string` (короткий код `'m'`, `'pcs'`) и деньги за неё. Сменить единицу в строке нельзя | `types/order.ts` `OrderItem`; `services/orderLines.ts` `buildOrderItem` |
| З2 | `weightPerUnitKg` у строки — `null` у всех; `Order.totalWeight` вводится руками в карточке (`field-total-weight`) | `types/order.ts`; `OrderCardPage.vue` ~1572 |
| З3 | У товара: три единицы, `warehouseToSaleFactor`, `weightPerWarehouseUnitKg` (кг на складскую единицу). **Длины хлыста и площади листа нет.** Базовой единицы цены нет: `price` — за единицу продажи | `types/product.ts` |
| З4 | Справочник пересчётов: `t→kg` (1000), `m→mm` (1000) статические; `m→kg`, `m²→kg`, `pcs→kg` — динамические, то есть число берётся у товара | `services/mocks/settings.ts` `conversions` |
| З5 | Мок-товаров 114: 87 — шт/шт без веса, 13 — м/м с весом метра, 13 — кг/кг, 1 (`prod-003`) — продаётся в кг, хранится в т, коэффициент 1000 | замер скриптом по `mocks/products.ts` `STORE` |
| З6 | **Дефект:** `coverFromStock` (мок заказов) кладёт количество строки в единице ПРОДАЖИ прямо на партии в единице СКЛАДА. Для `prod-003` заказ 100 кг заберёт 100 т. Пока у 113 товаров из 114 единицы совпадают, этого не видно | `mocks/orders.ts` `coverFromStock`, `syncShortages`, `topUpLadder` |
| З7 | Пересчёт склад→продажа уже написан второй раз: `getAvailableInSaleUoM` и `saleQtyToWarehouseQty` в модалке добавления, на `warehouseToSaleFactor` мимо справочника | `AddOrderItemsModal.vue` ~113–151 |
| З8 | Вес из геометрии и плотности уже есть — `productDensityKgM3` (поле категории `f-1-3`) и `resolveOffcutWeight`; сверка кг/м с независимой геометрией — `weightPerUnitCrossCheck.spec.ts` | `domain/cutting.ts` |
| З9 | Страница создания: в таблице товаров №, товар, количество, единица, цена, сумма — **текстом**, без полей и без себестоимости/маржи. Правка в строке есть только в карточке: `LINE_CELLS`, `cellValue`, `opFor`, `onCellCommit`, `canEdit` живут внутри `OrderCardPage.vue` | `OrderCreatePage.vue` ~396–432; `OrderCardPage.vue` ~263–380 |
| З10 | Правка строки — одна функция для клиента и сервера: `applyLineEdit` (`services/orderLineEdits.ts`), операции `LineEditOp`. `calcLine` держит цену за единицу в полной точности и округляет только сумму строки до цента | `domain/orderPricing.ts` `calcLine`, `rawUnitPrice` |
| З11 | Раскладка по партиям — `allocations[]`, но строит её только FIFO. Обрезки уже выбираются руками (`offcutIds`) по правилу «выбранное — первым, остальное добирает FIFO» | `mocks/orders.ts` `mockAddOrderItem`, `coverFromStock` |
| З12 | `POST items` принимает `batchId`, но **ни один вызывающий его не шлёт**, а путь ошибочен: раскладка называет выбранную партию, а цену берёт средневзвешенную по FIFO, свободный остаток не проверяет | `services/ordersService.ts:133`; `mocks/orders.ts` `mockAddOrderItem` (`allocations: data.batchId ? undefined : …`) |
| З13 | У партии нет длины хлыста, фактического веса, марки, плавки. Есть `lotCode`, `certificateRef`, `supplierName`, `receivedAt`, `location` | `types/warehouse.ts` `WarehouseBatch` |
| З14 | Порога маржи в настройках нет: `GlobalConstants` = `vatRate`, `defaultMargin`, `defaultCurrency`, `defaultDiscountPercent` | `types/settings.ts` |
| З15 | Количество строки встречается с количеством партии примерно в 36 местах мока заказов (резерв, отгрузка, возврат, дефицит, лестница добора, план отгрузки) | `grep -n "allocations\|heldReleased\|restored" mocks/orders.ts` |
| З16 | Бэкенд: у `products` нет даже `weight_per_warehouse_unit_kg` (БАГ-09 в `api/products.md`); эндпоинтов заказов нет вовсе | `backend/app/modules/products/shared/models.py`; `api/orders.md` |
| З17 | E2E заказов: `orders.spec.ts` — 126 тестов, `order-offcuts.spec.ts` — 3 | `grep -c "test("` |

---

## 2. Решения этапа (записать в реестр — задача 0)

Владелец поручил решать по логике ERP и записывать (П137). Ниже — решения, без которых план
не исполняется. Каждое станет пунктом реестра `00-решения-владельца.md` (П138 и далее) **после
того, как владелец просмотрит план**.

**Р1. Деньги строки остаются в единице строки; единица цены товара — вид и якорь.**
Себестоимость, цена и наценка строки хранятся за ОДНУ единицу строки, как сейчас. Цена в
единице цены товара (€/кг, €/т) выводится: `цена за ед. строки ÷ (ед. цены в одной ед. строки)`.
Сумма строки при этом та же, что «кг × €/кг»: `calcLine` берёт цену в полной точности и
округляет только произведение (З10), значит `round2(37.472 €/м × 120 м) = round2(3.20 €/кг ×
1405.2 кг)`. Это отступление от буквы К1 п. 2 («хранится в базовой единице цены»), и причина
одна: при хранении за кг пришлось бы перевести на вторую единицу модуль цены, отгрузки,
разделение строки и возвраты — всё, что сравнивает `quantity` с `shippedQuantity`; аудит
заказов вырос именно из таких вторых записей правила. Якорь сохраняется явно: когда меняется
мера строки (Р3 — выбрана партия с фактическим весом при `weightBasis = 'actual'`), цена за
единицу строки пересчитывается так, чтобы цена за единицу цены товара осталась прежней.

**Условие владельца к Р1 (2026-12-01):** цена, названная в любой единице (850 €/т, 1,25 €/м,
3,456 €/кг), показывается обратно **ровно так, как введена** — без 849,99 и без 1,2499. Отсюда
три правила реализации: (а) цена за единицу строки хранится в полной точности (`roundStored`),
до цента не округляется нигде, кроме суммы строки; (б) показ цены в любой единице — `priceIn` от
хранимого числа, затем округление до точности показа цены (до 4 знаков, лишние нули справа
срезаются, минимум 2), а не `money()` до цента от промежуточного значения; (в) ячейка, в которой
закоммитили то же число, что она показывала, правкой не считается (уже так — `onCellCommit`).
Доказывается отдельным тестом — задача 13, «тест эха цены».

**Р2. Единица строки — та, в которой последний раз ввели количество.** «Что ввели последним, то
и держится». Смена единицы — операция `{ field: 'unit', value }`: количество и цены за единицу
пересчитываются, сумма строки не меняется (проверяется спекой до цента). Разрешена, пока по
строке ничего не отгружено (`UNIT_CHANGE_AFTER_SHIPMENT`), и только в единицу, в которую у
строки есть пересчёт (`UNIT_NOT_CONVERTIBLE`). Единица, которой нет в справочнике, — отказ
`UNIT_NOT_IN_CATALOG` (контракт давно требует проверять `unit` на сервере).

**Р3. Мера строки — снимок при создании.** `OrderItem.measure` — сколько каждой единицы в одной
складской единице товара. Берётся из товара (номинал). Если строка закреплена за ОДНОЙ партией
и у партии есть фактическая длина хлыста — длина берётся от партии; фактический вес партии —
только при настройке `weightBasis = 'actual'` (П137 п. 7, по умолчанию `'theoretical'`). Правка
товара не меняет существующие строки: выписанный документ обязан воспроизводиться.

**Р4. Граница единиц одна.** Раскладка строки (`allocations`), строки отгрузки и возврата — в
единице СТРОКИ. Удержания на партии, движения склада, восстановление на партию при возврате,
дефицит и запрос к `GET /api/warehouse/stock/:id/cost` — в единице ПАРТИИ (они складские
факты). Переход через одну пару функций `toWarehouseQuantity` / `fromWarehouseQuantity`
(домен `measure.ts`). У товаров, где единицы совпадают, множитель 1 — поведение не меняется.

**Р5. Округление количества.** Штуки — только целые (`QUANTITY_NOT_WHOLE`). Метры и
килограммы — свободно. Метры, не кратные длине хлыста, — подсказка «потребует реза»,
не отказ: продажа резом — К7, этап 4.

**Р6. Вес метра в этапе 1 — числом** (сортамент или ввод): `weightPerWarehouseUnitKg` как
есть. Формула «геометрия × плотность марки» — этап 4 вместе с К7: там появляется справочник
марок и геометрия сечения, нужные и цене реза. Две формулы веса до этого не заводятся (З8).

**Р7. Новые поля товара:** `priceUomId` (единица цены; `null` — единица продажи, то есть
нынешнее поведение), `pieceLengthM` (длина одного хлыста или листа, м), `pieceAreaM2`
(площадь одного листа, м²). Наследование единицы цены от категории — не в этом этапе.

**Р8. Порог маржи — настройка арендатора** `constants.lowMarginPercent`, по умолчанию **5 %**.
Сравнивается фактическая маржа строки (после скидки, доля выручки). Ниже порога — жёлтый,
меньше нуля — красный, без себестоимости — подсветки нет («—»).

**Р9. Выбор партии — то же правило, что у обрезков: «выбранное первым, остальное FIFO».**
`batchPicks: [{ batchId, quantity }]`, количество — в единице партии. Отказы:
`BATCH_PICK_NOT_FOUND`, `BATCH_PRODUCT_MISMATCH`, `BATCH_PICK_EXCEEDS_FREE` (больше свободного за
вычетом чужих резервов), `BATCH_PICKS_EXCEED_QUANTITY` (выбрано больше количества строки).
Выбранные доли раскладки помечаются `pinned: true`. Уменьшение количества режет сначала хвост
FIFO, потом выбранное с конца. `batchId` из `POST items` удаляется (З12). Обрезки и партии
выбираются вместе: порядок — обрезки, партии, FIFO.

**Р10. Вес заказа — производный:** сумма весов строк, у которых мера знает кг. Ручное поле
убирается. Строк без веса — счётчик «без веса: N» рядом с итогом, ноль не подставляется.

**Р11. Бэкенд в этапе 1 не трогается.** Заказов на бэкенде нет (З16), товары с бэкендом уже
расходятся (БАГ-09). Новые поля товара, партии и настроек записываются в контракт, сервер их
получает этапом 2 и закрытием БАГ-09.

**Р12. Флаг раздела `orderBatchPick`** (по умолчанию `true`) прячет выбор партии. Единицы и
маржа флагом не закрываются — это правильность и видимость расчёта, как у переделки цены
(комментарий в `featureFlags.ts` ~62).

---

## 3. Формы (TypeScript) — истина для задач 1–3

```ts
// domain/measure.ts — новый модуль, единственный владелец пересчёта единиц
export interface LineMeasure {
  /** Складская единица товара (`Uom.id`) — в ней выражены коэффициенты. */
  baseUomId: string
  /** Сколько каждой единицы в ОДНОЙ базовой. Базовая — 1. Нет ключа — пересчёта нет. */
  perBase: Record<string, number>
  /** Откуда длина и вес: номинал товара или факт закреплённой партии (Р3). */
  source: 'product' | 'batch'
}

export interface MeasureProductInput {
  warehouseUomId: string | null
  saleUomId: string | null
  warehouseToSaleFactor: number | null
  weightPerWarehouseUnitKg: number | null
  pieceLengthM: number | null
  pieceAreaM2: number | null
}

/** Граф пересчёта товара: статические правила справочника + числа товара. null — товар без складской единицы. */
export function productMeasure(p: MeasureProductInput, conversions: UomConversion[]): LineMeasure | null
/** Р3: длина от партии всегда, вес — только при weightBasis 'actual'. */
export function withBatchActuals(
  m: LineMeasure,
  batch: { actualWeightPerUnitKg: number | null; pieceLengthM: number | null },
  weightBasis: WeightBasis,
): LineMeasure
export function convertQuantity(q: number, fromUomId: string, toUomId: string, m: LineMeasure | null): number | null
/** Единицы, в которые строку можно перевести: категории weight | length | area | quantity. */
export function convertibleUnits(m: LineMeasure | null, ownUomId: string): string[]
/** Цена за `to`, если известна цена за `from`. */
export function priceIn(pricePerFrom: number, fromUomId: string, toUomId: string, m: LineMeasure | null): number | null
/** Р4 — единственная граница строка ↔ партия. */
export function toWarehouseQuantity(lineQty: number, lineUnit: string, m: LineMeasure | null): number
export function fromWarehouseQuantity(whQty: number, lineUnit: string, m: LineMeasure | null): number
/** Р5: целые хлысты/листы в количестве; whole=false — потребует реза. */
export function wholePieces(q: number, uomId: string, m: LineMeasure | null): { pieces: number; whole: boolean } | null
```

```ts
// types/order.ts — изменения
export interface OrderLineAllocation { /* … */ pinned: boolean }   // Р9
export interface OrderItem {
  /* … */
  measure: LineMeasure | null      // Р3; заменяет weightPerUnitKg (поле удаляется)
  priceUomId: string               // Р1; снимок product.priceUomId ?? saleUomId
}
// Order.totalWeight — производное (Р10), из PATCH заказа больше не принимается

// types/product.ts — Product и ProductListItem
priceUomId: string | null; pieceLengthM: number | null; pieceAreaM2: number | null
// ProductListItem дополнительно: purchaseUomId? нет; weightPerWarehouseUnitKg — да (модалке нужна мера)

// types/warehouse.ts
// WarehouseBatch: actualWeightPerUnitKg: number | null; pieceLengthM: number | null
export interface BatchOffer {
  batchId: string; batchNumber: string; lotCode: string; productId: string
  receivedAt: string; supplierName: TranslatedString | null; location: string | null
  certificateRef: string | null
  uomId: string
  /** Свободно за вычетом резервов ДРУГИХ строк и материала обрезков, в единице партии. */
  free: number
  /** Сколько из партии уже держит эта строка (0 для несохранённой). */
  heldByLine: number
  unitCost: number | null; currency: string
  actualWeightPerUnitKg: number | null; pieceLengthM: number | null
}
export interface BatchPick { batchId: string; quantity: number }  // единица партии

// types/settings.ts — GlobalConstants
lowMarginPercent: number              // Р8, по умолчанию 5
weightBasis: 'theoretical' | 'actual' // П137 п. 7, по умолчанию 'theoretical'
```

**Провод:**

| Эндпоинт | Изменение |
|---|---|
| `POST /api/orders/:id/items` | `+ batchPicks?: BatchPick[]`; `− batchId`; `unit` проверяется по справочнику и по мере товара; `unitPrice` — за `unit`; ответ несёт `measure`, `priceUomId`, `allocations[].pinned` |
| `PATCH /api/orders/:id/items/:id` | `unit` теперь пересчитывает (Р2), а не переписывает строку; `+ batchPicks: BatchPick[] \| null` (`null` — назад к FIFO); `weightPerUnitKg` больше не принимается |
| `PATCH /api/orders/:id` | `totalWeight` больше не принимается (Р10) |
| `GET /api/warehouse/batches/offers?productId=&orderId=&lineId=` | **новый**, `ApiResponse<BatchOffer[]>`; `orderId`/`lineId` — чтобы свои удержания строки не считались чужими |
| `GET /api/products*`, `PATCH /api/products/:id` | `priceUomId`, `pieceLengthM`, `pieceAreaM2` |
| `GET/PATCH` партии | `actualWeightPerUnitKg`, `pieceLengthM` |
| настройки, `constants` | `lowMarginPercent`, `weightBasis` |

Коды ошибок (новые): `UNIT_NOT_IN_CATALOG`, `UNIT_NOT_CONVERTIBLE`, `UNIT_CHANGE_AFTER_SHIPMENT`,
`QUANTITY_NOT_WHOLE`, `BATCH_PICK_NOT_FOUND`, `BATCH_PRODUCT_MISMATCH`, `BATCH_PICK_EXCEEDS_FREE`,
`BATCH_PICKS_EXCEED_QUANTITY`. Удаляется `OFFCUTS_WITH_BATCH` (вместе с `batchId`). Точные
строки — по §2 `00-conventions.md`, проверяется в задаче 1.

---

## 4. Задачи

Порядок объявлен: «зависит от» называет номер. Независимые помечены — их можно вести
параллельно, они не трогают одних и тех же файлов. После каждой задачи — машинная приёмка
`cd frontend_vue && npm run verify`; трогавшие мок заказов или домен — плюс `npm run test:audit`.
Линзы — из `verify.md`, номера указаны у задачи; полный свип — задача 15.

### Задача 0 — подготовка и решения в реестр
Зависит от: — (после «да» владельца на этот план).

1. Проверить, нет ли второй живой сессии на этой ветке и на порту 5173 (память «Две сессии на
   одной ветке»): `ps aux | grep -E "vite|claude"`. Есть — стоп и сказать.
2. `git switch -c feat/orders-stage1-units-margin-batches`.
3. Записать Р1–Р12 в `roo_code/plans/api/audit/00-решения-владельца.md` пунктами П138…П149 с
   якорями `<a id="p-138">`, форматом соседних П135–П137 («Источник», текст, «Затронуто»).
4. В требованиях (`metal-trader-feedback-2026-11-plan.md`, таблица «Порядок», этап 1) — ссылка
   на этот план.
5. Создать журнал цикла `roo_code/roo-context/verify-runs/metal-trader-stage1.md`.

Приёмка: `CONTRACT_REFS=roo_code/plans/api/audit/00-решения-владельца.md npx vitest run
src/services/contractRefs.spec.ts` — битых ссылок в файле не больше, чем до правки (сравнить
построчный отчёт, `verify.md` «Два счётчика»).

### Задача 1 — контракт (contract-first)
Зависит от: 0. Скил `api-contract.md` целиком, линзы К1–К7.

Записать по разделу §3 этого плана:
- `roo-context/api/orders.md` — `POST items`, `PATCH items`, `PATCH /orders/:id` (`totalWeight`),
  форма `OrderItem` и `OrderLineAllocation`;
- `plans/orders/orders-backend-contract.md` — §2 «Строка заказа» (мера, единица цены,
  `pinned`), §4.2 (смена единицы, `batchPicks`), **§6 каталог кодов** (его читает
  `order-audit-contract-conformance.spec.ts` — переносить нельзя), §7 — абзац Р1 о том, почему
  сумма строки совпадает с «кг × €/кг»;
- `roo-context/api/warehouse.md` — новый `GET /api/warehouse/batches/offers`, поля партии,
  и что `GET /stock/:id/cost` принимает количество в единице склада;
- `roo-context/api/products.md` — три поля товара (Р7), с пометкой к БАГ-09;
- `roo-context/api/settings.md` — два поля `constants`.

Ссылки `файл:строка` на ещё не написанный код не ставить — только имена функций; строки
дописываются write-back'ом в задачах 5, 6, 10.

Приёмка: `npm run test:unit` — строка `[контракт]` не краснеет; резолвер ссылок по каждому
тронутому файлу без роста битых. Линзы К1–К7, Л3.

### Задача 2 — типы
Зависит от: 1.

По §3: `types/order.ts`, `types/product.ts`, `types/warehouse.ts`, `types/settings.ts`. Не
перезаписывать файлы — дописывать. Правила: без `any`, `T | null` вместо `undefined`, строки-
объединения вместо `enum`. `weightPerUnitKg` удалить из `OrderItem` и из `OrderItemSeed`
(`services/orderLines.ts`), читателей 4 файла (`grep -rn weightPerUnitKg src tests`) — каждый
переписать на `measure` в этой же задаче, иначе typecheck красный.

Приёмка: `npm run verify`. Линзы Л5 (тип не дублирует существующий), Л10.

### Задача 3 — домен `domain/measure.ts`
Зависит от: 2. **Независима от задачи 4** (разные файлы).

Функции по §3. Требования:
- граф пересчёта строится из `settings.conversions` (статические правила) и чисел товара; ни
  одного литерала `1000` для тонн в модуле — замер `grep -n "1000" src/domain/measure.ts`;
- `warehouseToSaleFactor` товара — ребро склад→продажа графа, а не отдельная ветка;
- точность — `roundQuantity` (`domain/quantity.ts`) на выходе количеств, цены — без округления
  (Р1, хранение в полной точности);
- `convertQuantity` туда и обратно возвращает исходное с точностью `roundQuantity`.

Спека `domain/measure.spec.ts`, случаи: `prod-003` (кг ↔ т через склад); труба м/м с весом метра
и хлыстом 6 м: `120 м = 20 шт = 1,40520 т` при 11.71 кг/м; лист шт с площадью и весом листа:
шт ↔ м² ↔ кг; товар без веса — пересчёта нет (`null`, а не 0); `withBatchActuals` при
`theoretical` не трогает вес, при `actual` — трогает; `wholePieces` — 120 м при 6 м целые, 125 м
нет. **Инверсия (Л9):** сломать коэффициент ребра — краснеют пересчёты; поменять местами
`from`/`to` — краснеет.

Отдельно (Л5): `resolveOffcutWeight`, линейная ветка (`domain/cutting.ts`), считает
«длина куска × кг/м» — тот же пересчёт м→кг. Перевести её на `convertQuantity`, если спеки
`cutting.spec.ts` и `offcutWeight.spec.ts` остаются зелёными без правки ожиданий; иначе — не
трогать и записать причину в журнал.

Приёмка: `npm run verify`; `npm run test:unit:coverage` — `measure.ts` есть в отчёте (если нет,
как у `quantity.ts`, — записать в журнал, `verify.md` «Что этот процент НЕ покрывает»). Линзы
Л5, Л9.

### Задача 4 — мок-данные (правда)
Зависит от: 2. **Независима от задачи 3.**

Правило «мок = правда» (Л4): числа считаются, а не придумываются.
- **Товары** (`mocks/products.ts`): у металлических товаров с геометрией — `pieceLengthM`
  (хлыст 6 или 12 м по виду проката), у листов — `pieceAreaM2` из формата в названии/полях и
  `weightPerWarehouseUnitKg` = толщина × площадь × плотность категории (`productDensityKgM3`).
  Неметалл (смазка, болгарка) — без меры. Посчитать одноразовым скриптом в scratchpad, вписать
  числами. Расширить `weightPerUnitCrossCheck.spec.ts` на листы (независимая геометрия, допуск
  тот же 5 %).
- **Чёрный и цветной металл в демо (К1 п. 7):** не меньше трёх товаров чёрного проката с
  табличным весом по открытому сортаменту (двутавр, швеллер, арматура — EN 10365 / ГОСТ 8240,
  5781) и `priceUomId = 'uom-t'`; не меньше трёх цветных (алюминиевый пруток, труба, лист) с
  `priceUomId = 'uom-kg'`. Их `price` — за единицу цены, пересчитана из нынешней цены честно, а
  не подобрана. **Ни одного значения из таблиц заказчика** (раздел «Замена таблицы»).
- **Партии** (`mocks/warehouse.ts`): у нескольких партий метрового проката — `pieceLengthM`
  (12 м против номинала 6 м — чтобы разница была видна) и `actualWeightPerUnitKg` в пределах
  ±3 % от номинала.
- **Настройки:** `lowMarginPercent: 5`, `weightBasis: 'theoretical'`.
- Засеянные заказы с `prod-003` (З6): найти (`grep -n "prod-003" mocks/orders.ts`) и привести
  их раскладку к Р4 — иначе задача 5 получит сид, противоречащий новому правилу.
- Сид `price` товара **меняет смысл** у товаров с `priceUomId` — проверить читателей
  `product.price` (`grep -rn "\.price\b" src --include=*.vue --include=*.ts | grep -i product`)
  и записать в журнал, кого это касается.

Приёмка: `npm run verify`, `npm run test:audit`. Линзы Л4, Л5.

### Задача 5 — мок заказов и склада: граница единиц, выбор партий, мера строки
Зависит от: 3, 4. Самая рискованная задача этапа; файлы `mocks/orders.ts`, `mocks/warehouse.ts`,
`mocks/reservations.ts` (там `reservedOn`), `mocks/index.ts`, `services/orderLines.ts`, `services/ordersService.ts`,
`services/warehouseService.ts`. Идёт одна, параллельно ничего в этих файлах.

**5а. Перепись границы (до правок).** Каждое из ~36 мест З15 и каждое место в
`mocks/warehouse.ts`, где читается раскладка заказа, — в таблицу журнала с пометкой «сторона
строки» или «сторона партии» (Р4). Без таблицы правки не начинать: граница, переписанная на
глаз, — это следующий аудит.

**5б. Граница.** Сторона партии ходит через `toWarehouseQuantity`/`fromWarehouseQuantity`:
`mockFifoAllocation` (свободное на партии → в единицу строки), удержания (`reservedOn`,
`mockReserveOrder`, `trimHoldToLine`), движения `sale`, восстановление при возврате, дефицит
(`syncShortages` пишет недостачу в единице склада), `topUpLadder`. Цена партии за её единицу →
`unitCost` доли раскладки за единицу строки.

**5в. Мера при добавлении.** `mockAddOrderItem`: проверка `unit` (`UNIT_NOT_IN_CATALOG`,
`UNIT_NOT_CONVERTIBLE`, `QUANTITY_NOT_WHOLE`), снимок `measure` и `priceUomId`; `batchPicks`
по Р9 — разбор рядом с `mockOffcutAllocations`, тем же порядком: обрезки, партии, FIFO.
`batchId` и `OFFCUTS_WITH_BATCH` удалить.

**5г. Правка.** `mockUpdateOrderItem`: `unit` — через новую операцию (задача 6 пишет её в
`applyLineEdit`, здесь мок её вызывает); `batchPicks` — пересборка раскладки сервером;
`weightPerUnitKg` больше не принимается. `mockPatchOrder`: `totalWeight` не принимается;
`recalcOrder` считает его (Р10).

**5д. Предложения партий.** `mockGetBatchOffers(productId, { orderId, lineId })` в
`mocks/warehouse.ts`, маршрут в `mocks/index.ts`, `getBatchOffers` в `warehouseService.ts`.
Свободное — тем же `computeAvailable`, что у FIFO, а не своей формулой.

**Спеки (новые, `mocks/order-units-boundary.spec.ts`, `mocks/order-batch-picks.spec.ts`):**
- жизненный цикл на `prod-003` и на метровом товаре, проданном в штуках: добавить → резерв →
  частичная отгрузка → возврат → отмена отгрузки; на каждом шаге остаток партии в единице
  склада = количество строки × коэффициент (проверка по движениям, а не по строке);
- заказ 100 кг `prod-003` снимает с партии 0,1 т (З6 — регресс-тест дефекта);
- выбор партий: первым — выбранное, остальное FIFO; отказы Р9 поимённо; уменьшение количества
  режет хвост FIFO, потом выбранное с конца; чужой резерв в `free` не входит, свой — входит;
- смена единицы: сумма строки до цента та же, `shippedQuantity > 0` — отказ.

**Инверсия (Л9):** убрать пересчёт на одной границе (например, в удержаниях) — краснеет спека
жизненного цикла; разрешить пик сверх свободного — краснеет спека отказов.

Приёмка: `npm run verify`, `npm run test:audit` (фаззеры домена и мока обязаны остаться
зелёными — у 113 товаров множитель 1). Write-back строк в контракт (задача 1 оставила имена).
Линзы Л3, Л4, Л5, Л9.

### Задача 6 — слой правки строки
Зависит от: 5.

`services/orderLineEdits.ts`:
- `LineEditOp` += `{ field: 'unit'; value: string }` и `{ field: 'batchPicks'; picks: BatchPick[] | null }`;
- `applyLineEdit` для `unit`: Р2 — количество, `unitCost`, `manualUnitPrice`/`namedUnitPrice`
  и раскладка пересчитываются одним множителем, `quantity` идёт через `applyQuantityEdit`
  (отказы модуля цены сохраняются);
- `batchPicks` локально: выбранные доли с ценой из `BatchOffer`, остальное — с лестницы
  `order.costTopUp` (клиент FIFO не считает, `types/order.ts` комментарий к `costTopUp`);
- `lineEditDelta` / `deltaToOps`: порядок `deltaToOps` — `unit` **первым** (до количества:
  количество в запросе выражено уже в новой единице), `batchPicks` — после количества;
- якорь Р1 при смене меры: отдельная функция в `domain/measure.ts` или здесь — одна.

`composables/useOrderCard.ts`: `editLine` принимает новые операции; ручной `totalWeight` из
формы и dirty-check убрать (Р10).

Спека `orderLineEdits.spec.ts`: `expectSameOnBothSides` на обе новые операции (клиент и мок
дают одну и ту же строку). Инверсия: поменять порядок `deltaToOps` — краснеет.

Приёмка: `npm run verify`, `npm run test:audit`. Линзы Л1, Л5, Л8, Л9.

### Задача 7 — общий компонент таблицы товаров (вынос без изменений вида)
Зависит от: 6.

Вынести таблицу товаров карточки (`OrderCardPage.vue`, `<GlassPanel data-test="order-items">`)
в `views/admin/orders/OrderItemsTable.vue`, а `LINE_CELLS`, `cellValue`, `opFor`,
`onCellCommit`, `canEdit`, `lineMargin`, `isFrozenLine`, `lineStateLabel` — туда же или в
`services/orderLineCells.ts`, если их зовёт кто-то ещё (греп). Пропсы: `items`, `canSeeCost`,
`canSetManualCost`, `returnedByLine`, `mode: 'create' | 'card'`. События: `edit(lineId, op)`,
`remove`, `split`, `correct`, `costReason`. **Разметка, классы и `data-test` — байт в байт
прежние.**

Доказательство «вид не изменился»: `npx playwright test tests/e2e/admin/orders/` до и после
на одном дереве, эталоны карточки не перезаписываются и зелёные (порог `threshold: 0`,
питфолл #69). Перезапись эталона в этой задаче — провал задачи.

Приёмка: `npm run verify`; e2e уровня 1 по папке заказов. Линзы Л5, Л6, Л9.

### Задача 8 — К1 и К2 в таблице: единицы, вес, маржа
Зависит от: 7.

- Компонент `components/admin/ui/UnitAmountInput.vue` — число + `CustomSelect` единицы
  (питфолл #14 — без нативного `<select>`). Перед созданием — греп на похожие (`SuffixSelect`
  из памяти «Общие UI-компоненты»: если подходит — расширить его, а не писать второй).
- **Количество:** `UnitAmountInput`, единицы — `convertibleUnits`; под полем — производная
  строка `= 20 шт × 6 м = 1,405 т` и, если не целые хлысты, — «потребует реза» (Р5).
  Выбор единицы — операция `unit`, ввод числа — `quantity`.
- **Вес строки, кг** — колонка; без меры — «—».
- **Цена:** поле за единицу строки + подпись «3,20 €/кг» в единице цены товара; в подписи —
  ввод цены за единицу цены (переводится `priceIn` в цену за единицу строки → `unitPrice`).
- **Маржа:** колонки «маржа %», «маржа €», «маржа €/т» или «€/кг» (по `priceUomId`, если он
  весовой, иначе кг, иначе «—»). Подсветка Р8 — классы `is-margin-low` / `is-margin-negative`
  (питфолл #12 — BEM-модификаторы; проверить, что имена свободны грепом по `src/styles`).
- Всё про себестоимость и маржу — под `canSeeCost`, как сейчас.

i18n — ключи этой задачи сразу в `src/i18n/admin/orders.ts`, три языка. Числа и единицы —
через `unitLabel` / `uomCode` (`domain/uom.ts`), не строками.

Приёмка: `npm run verify`. Линзы Л1, Л2, Л6.

### Задача 9 — К4: выбор партии
Зависит от: 8. Флаг `orderBatchPick` (Р12) — зарегистрировать в трёх местах (питфолл #48) и
в `ALL_FLAGS_ENABLED` (`tests/e2e/helpers/flags.ts`).

- В строке — «чип» партии: «Авто (FIFO)» или «П-0012», «П-0012 +1».
- `views/admin/orders/BatchPickModal.vue` на `AppModal`: таблица `BatchOffer` — номер, дата
  прихода, поставщик (`tf`), свободно (в единице партии и строки), себестоимость (под
  `canSeeCost`), `lotCode`, сертификат, место, длина хлыста и факт. вес, если есть. Ввод
  количества по партии — в единице строки, переводится в единицу партии `toWarehouseQuantity`;
  больше свободного ввести нельзя (поле ограничено, кнопка «применить» заблокирована, текст
  причины рядом). Кнопка «Авто (FIFO)» — `batchPicks: null`.
- Итог выбора в модалке: «выбрано N из M, остальное по FIFO».

Приёмка: `npm run verify`. Линзы Л1, Л2, Л6, Л7.

### Задача 10 — страница создания: правка в строке и итоги
Зависит от: 9.

- `useOrderCreate`: `editLine(lineId, op)` — локально через `applyLineEdit` (та же функция, что
  у карточки, вторая реализация запрещена); `addItem` принимает `unit`, снимает `measure` и
  `priceUomId` тем же путём, что мок (общая функция в `services/orderLines.ts`, не копия);
  `handleSave` шлёт `unit` и `batchPicks`. Ручная себестоимость на создании недоступна
  (`POST items` её отвергает — `refuseStatedCost`), режим таблицы `'create'`.
- `OrderCreatePage.vue`: таблица товаров — `OrderItemsTable` (З9 закрыт).
- **Плашка итогов** `views/admin/orders/OrderTotalsBar.vue` (К2 п. 5): выручка, себестоимость,
  маржа €, маржа %, маржа на единицу веса, вес заказа, «без веса: N». Прилипает к низу видимой
  области (`position: sticky`), видна всё время. Числа — из `rollupOrder` и `measure`, не
  повторным расчётом. Те же поля, что старая панель итогов, — старую убрать, не держать две.
- `AddOrderItemsModal.vue`: единица ввода у выбранного товара; доступность и
  `getBatchCostBreakdown` — через `measure` (единица склада на запросе). **Удалить**
  `getAvailableInSaleUoM` и `saleQtyToWarehouseQty` (З7).
- Tab между клетками: коммит по `change`, порядок обхода — по колонкам строки.

Приёмка: `npm run verify`; `npm run test:unit` (`useOrderCreate.spec.ts` дополнить: правка
маржи → цена, правка цены → маржа, смена единицы → сумма та же). Линзы Л1, Л5, Л8.

### Задача 11 — карточка заказа
Зависит от: 10.

`OrderCardPage.vue`: `OrderTotalsBar` вместо разрозненных итогов там, где они дублируют
плашку; поле `field-total-weight` убрать, вес — производный (Р10). Сохранение — clean-slate как
сейчас, новые операции идут тем же шагом 3.

Приёмка: `npm run verify`. Линзы Л1, Л6, Л8.

### Задача 12 — формы ввода новых данных
Зависит от: 2, 4. **Независима от задач 5–11** (другие файлы).

- Карточка товара (`ProductCardPage.vue`): `priceUomId` (`CustomSelect` из справочника, пусто =
  «как единица продажи»), `pieceLengthM`, `pieceAreaM2`; нормализатор `NaN → null` (питфолл
  #25), пустая строка → `null` (#50).
- Партия: карточка и создание (`useWarehouseBatch*`) — `actualWeightPerUnitKg`, `pieceLengthM`.
- Настройки, финансовые константы: `lowMarginPercent`, `weightBasis` (два варианта, `_radio.css`).
- Моки этих форм принимают поля (`mockPatchProduct`, партия, настройки) — с проверкой
  `requireFiniteNumbers`-подобной, как соседние поля.

Приёмка: `npm run verify`. Линзы Л1, Л2, Л4, Л8.

### Задача 13 — эталоны приёмки (критерий «цифры совпадают до цента»)
Зависит от: 3. Независима от 5–12.

`domain/measure.golden.spec.ts` — эталонные строки на **выдуманных** значениях:
- А (цветной, €/кг): пруток Ø40, плотность 2700, хлыст 3 м: 2 шт, 7 м, 15,3 кг — каждое при
  цене за кг даёт сумму `round2(кг × €/кг)`, и та же сумма получается из цены за единицу строки;
- Б (чёрный, €/т): двутавр 200 по сортаменту, 12 м хлыст: 120 м → т → сумма при цене за т.

Плюс локальная сверка формул с книгами А (`toDo/client-excel/`, закрыто от git): те же входы в
книгу — те же числа. Результат сверки — строкой в журнал («сверено N случаев, расхождений 0»),
**ни одного значения из книги в репозиторий**.

**Тест эха цены (условие владельца к Р1)** — `domain/measure.price-echo.spec.ts`:
- цены 850 €/т, 1,25 €/м, 3,456 €/кг, 0,01 €/кг, 12 345,67 €/т вводятся в единице цены и в
  единице строки на товарах с «неудобной» мерой (11,71 кг/м; 0,888 кг/м; лист 49,0625 кг);
- после ввода показ в той же единице равен введённому **строкой** (`'850,00'`, `'1,25'`,
  `'3,456'`), а не числом с допуском;
- то же после цепочки смен единицы строки м → шт → т → м (Р2) и после круга «сохранить →
  перечитать» через мок (`mockAddOrderItem` → `mockGetOrder`);
- инверсия: заменить показ на `money(priceIn(...))` от цены, округлённой до цента, — тест
  краснеет хотя бы на одном случае (иначе набор случаев слаб, и его надо усилить).
Плюс в задаче 14 одно e2e-утверждение: ввели 850 в цену за т — после сохранения и перечтения
карточки ячейка показывает `850,00`.

Приёмка: `npm run test:unit`. Инверсия: округлить цену за единицу строки до цента перед
умножением — эталон краснеет (это и есть причина Р1).

### Задача 14 — Playwright
Зависит от: 11, 12.

Сначала прочитать `tests/e2e/admin/orders/orders.spec.ts` и `order-offcuts.spec.ts` — стиль,
`openAdminPage`/`openAdminCard`, `fixtures.ts`. Новый файл `tests/e2e/admin/orders/order-units-margin.spec.ts`:
- создание: добавить товар → в строке поля количества, цены, маржи; ввод маржи меняет цену,
  ввод цены — маржу, смена единицы м → шт меняет количество, а сумма та же; Tab переходит;
- подсветка порога: маржа ниже `lowMarginPercent` → класс `is-margin-low`, отрицательная →
  `is-margin-negative`;
- плашка итогов видна при прокрутке таблицы до низа (`toBeInViewport`);
- выбор партии: открыть модалку, выбрать партию, ввести больше свободного — «применить»
  заблокирован; применить в пределах — чип показывает партию; «Авто» — снова FIFO;
- карточка: смена единицы и выбор партии переживают сохранение (перечитать карточку, а не
  верить экрану);
- снимки по секциям с `SNAPSHOT_OPTIONS` (питфолл #74), `threshold: 0` уже в конфиге.

Данные — не хардкодом: товар с мерой искать по признаку (`data-*` с единицами), а не по имени
(питфолл #15). Ожидания — по пришедшим данным (#64), утверждения не устраивают бездействие
(#68). **Инверсия на каждое утверждение** (Л9, #71: убедиться, что что-то покраснело).

Приёмка: спека зелёная; инверсии записаны в журнал.

### Задача 15 — финальный свип
Зависит от: всё.

Цикл `verify.md` до чистого свипа (лимит 30): Л1–Л10; `npm run test:audit`;
`npm run test:unit:coverage`; `npm run deadcode` — рост экспортов против базы объяснён;
`npm run audit`. E2E **уровня 2**: правка i18n — общий пол, значит полный набор дважды подряд на
одном дереве (`--reporter=line > run.txt 2>&1; echo "exit=$?"`, вердикт по коду и строкам
`failed`/`flaky`). Write-back контракта: ни одной ссылки на удалённое (`batchId`,
`weightPerUnitKg`, `OFFCUTS_WITH_BATCH`, `getAvailableInSaleUoM`) —
`grep -rn` по `roo_code/roo-context/api roo_code/plans/orders frontend_vue/src`. Отчёт по форме
`verify.md`. Мерж — человек.

---

## 5. Фазы `create-page.md` → задачи

| Фаза | Где | Примечание |
|---|---|---|
| 0 контекст и чекпоинт | замер §1, задача 0 | |
| 3a контракт | задача 1 | до типов — порядок `create-plan.md` |
| 1 типы | задача 2 | |
| 2 моки и регистрация | задачи 4, 5 | |
| 3b сервис | задача 5 (`getBatchOffers`, `addOrderItem`) | |
| 4 композаблы | задачи 6, 10 | clean-slate остаётся (vue-rules «Save UX») |
| 5 i18n | в каждой UI-задаче; паритет RU = EN = LT — задача 15 (Л2) | |
| 6–7 разметка и привязки | задачи 7–12 | новых страниц нет — скелет страницы не нужен |
| 8 интеграция | флаг `orderBatchPick` (задача 9) | роут, сайдбар, `ScreensPage` — **не нужны**: страниц не добавляется |
| 9 проверка | задача 15 | |
| 10 Playwright | задача 14 | |

## 6. Чего этап не делает

- Цена от базовой цены × группа клиента, калькулятор резки, формула веса из геометрии — К7, этап 4.
- Черновик без клиента и «в заказ» из партии — К5 (П135), этап 6.
- Марка, плавка, сертификат 3.1 у партии как поля — этап 4а; здесь в списке партий показывается
  то, что уже есть (`lotCode`, `certificateRef`).
- Бэкенд — этап 2 и БАГ-09 (Р11).
- История цен — К3, этап 5.
