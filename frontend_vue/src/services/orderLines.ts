/**
 * Building and projecting order lines.
 *
 * One construction path for the mock store, the composables and (later) the API
 * layer, so no call site can forget a field or invent its own defaults.
 *
 * The pricing fields are the truth. `unitPrice`, `totalPrice`, `discount`,
 * `cost` and `marginAmount` are projections computed by the pricing module —
 * they exist for the older parts of the UI and must never be assigned directly.
 */
import type {
  OrderItem,
  OrderService,
  OrderLineAllocation,
  CostSource,
  WholePieceRange,
} from '@/types/order'
import {
  convertQuantity,
  fromWarehouseQuantity,
  priceIn,
  productMeasure,
  toWarehouseQuantity,
  withBatchActuals,
  type LineMeasure,
  type MeasureProductInput,
} from '@/domain/measure'
import { roundQuantity } from '@/domain/quantity'
import { uomIdFromOrderLineUnit } from '@/domain/uom'
import type { UomConversion, WeightBasis } from '@/types/settings'
import { resolveOffcutMaterial, type OffcutMaterialInput } from '@/domain/cutting'
import type { BatchOffer, BatchPick } from '@/types/warehouse'
import {
  type PricingLine,
  calcLine,
  isCostFrozen,
  isPriceLocked,
  round2,
  roundStored,
} from '@/domain/orderPricing'

// ─── Pricing bridge ─────────────────────────────────────────────────────────

/**
 * A stored line keeps the two meanings of "the price" in two fields, because the
 * rest of the app reads them: `manualUnitPrice` is the 🔒 — a price named by hand
 * that no longer follows the cost — and `namedUnitPrice` is a price that is
 * stored but still followed by the cost, which is what a catalogue price is.
 * The pricing module works with one field and a flag; this is the seam.
 */
export function toPricingLine(line: OrderItem | OrderService): PricingLine {
  const named = line.namedUnitPrice ?? null
  return {
    id: line.id,
    quantity: line.quantity,
    unitCost: line.unitCost,
    costSource: line.costSource,
    marginPercent: line.marginPercent,
    discountPercent: line.discountPercent,
    manualUnitPrice: line.manualUnitPrice ?? named,
    priceFollowsCost: line.manualUnitPrice === null && named !== null,
    state: line.state,
    shippedQuantity: line.shippedQuantity,
    documentIssued: line.documentIssued,
  }
}

/** Copies the pricing result back onto a line, leaving everything else alone. */
export function applyPricing(line: OrderItem | OrderService, pricing: PricingLine): void {
  line.quantity = pricing.quantity
  line.unitCost = pricing.unitCost
  line.costSource = pricing.costSource
  line.marginPercent = pricing.marginPercent
  line.discountPercent = pricing.discountPercent
  // Which of the two fields the stored price belongs in is exactly the question
  // `isPriceLocked` answers — the lock is never inferred twice.
  const locked = isPriceLocked(pricing)
  line.manualUnitPrice = locked ? pricing.manualUnitPrice : null
  line.namedUnitPrice = locked ? null : pricing.manualUnitPrice
  line.state = pricing.state
  line.shippedQuantity = pricing.shippedQuantity
  line.documentIssued = pricing.documentIssued
}

export function projectItem(item: OrderItem): void {
  const totals = calcLine(toPricingLine(item))
  item.unitPrice = totals.unitPrice
  item.totalPrice = totals.lineNet
  item.discount = item.discountPercent
  item.batchId = item.allocations[0]?.batchId ?? item.batchId
  item.offcutId = item.allocations[0]?.offcutId ?? item.offcutId
}

export function projectService(svc: OrderService): void {
  const totals = calcLine(toPricingLine(svc))
  svc.cost = svc.unitCost
  svc.price = totals.unitPrice
  svc.marginAmount = totals.marginAmount
  svc.totalPrice = totals.lineNet
}

/**
 * Margin that turns a known cost into a known selling price.
 *
 * Kept at storage precision, not display precision: this is the rule the price is
 * rebuilt from when the COST moves, so rounding it to two places would move the
 * money. A cost of 90 and a price of 120 need 33.333…%, and a rounded 33.33%
 * rebuilds 119.997 — a price nobody quoted. Round it when showing it, never here.
 *
 * Ten digits are enough for the rule and not enough for the price: see
 * `pricingSeedFor`, which stores the price itself alongside it.
 */
export function marginFor(unitCost: number, sellingPrice: number): number {
  return unitCost > 0 ? roundStored((sellingPrice / unitCost - 1) * 100) : 0
}

/**
 * Turns "I know the cost and the price I want" into the fields a line stores.
 *
 * BOTH numbers are stored, and they are not the same statement (contract §7).
 * The price is what the line shows, totals and invoices — kept as a price,
 * because rebuilding it from a percentage lands a cent below the number that was
 * quoted, at any storage precision. The margin is the rule for where that price
 * goes when the warehouse cost actually moves, which is what keeps a draft
 * following FIFO. `priceFollowsCost` is what says the price is stored and NOT
 * locked — a catalogue line carries no 🔒.
 *
 * Without a cost there is nothing to mark up — a margin of 0% on a cost of 0
 * gives a price of 0, not the price asked for — so the price is stated outright
 * and the line is locked on it. Every caller must go through this, or a service
 * added without a cost quietly shows up as free.
 */
export function pricingSeedFor(
  unitCost: number,
  sellingPrice: number,
): { marginPercent: number; manualUnitPrice: number | null; priceFollowsCost?: boolean } {
  // A price of zero is a stated price, not a markup: expressing it as one gives
  // exactly −100%, which the model refuses as impossible — and the line would be
  // rejected at the door instead of showing the zero somebody actually entered.
  if (unitCost > 0 && sellingPrice > 0) {
    return {
      marginPercent: marginFor(unitCost, sellingPrice),
      manualUnitPrice: sellingPrice,
      priceFollowsCost: true,
    }
  }
  // The flag is left off rather than set to false: everywhere it is absent it
  // means the older reading — a stored price that also locks the line — and that
  // is exactly what a price named without a cost behind it is.
  return { marginPercent: 0, manualUnitPrice: sellingPrice }
}

/**
 * The currency a warehouse cost is stated in.
 *
 * There is exactly one right answer and it is not per product: the warehouse
 * layer speaks the base currency and no other — `mockCreateBatch` refuses a batch
 * in anything else (`BATCH_CURRENCY_NOT_BASE`), and `WarehouseBatch.currency` is
 * documented as "the base currency, and nothing else" (contract §7.1). So a
 * line's `receivedCurrency` — the caption on the cost it was seeded with — is the
 * base currency, in the form the warehouse and the order already use: the code.
 *
 * It used to be the literal `'cur-eur'` on the client and the PRODUCT's currency
 * on the server. A product's currency captions its SALE price, a different number
 * in a different place; putting it on a warehouse-derived cost is the same class
 * of error as adding 25 000 USD to 190,30 EUR.
 */
export function baseCurrencyOf(settings: {
  // Optional because the same fact is stated twice and either statement answers:
  // the directory flags its default, and the constants name it outright. A
  // settings object carrying only the second one is still answerable.
  currencies?: ReadonlyArray<{ code: string; isDefault: boolean }>
  constants: { defaultCurrency: string }
}): string {
  return settings.currencies?.find((c) => c.isDefault)?.code ?? settings.constants.defaultCurrency
}

/**
 * The cost a new line starts with, read off what the warehouse could answer.
 *
 * A product with no batch behind it has NO cost — not "some share of the price".
 * Inventing one puts a made-up margin into every report, and inventing it in two
 * places puts a DIFFERENT made-up number on the card than on the server: the card
 * showed a cost of 0 "from stock" and the same line came back at 0.75 × price
 * "estimated", moving the order's cost and its margin the moment it was saved.
 *
 * The model already answers this case (section 11.9): a line without a cost is
 * sold at the price it was named at, its margin column reads "—", and percentages
 * leave it alone. Nothing has to be guessed.
 *
 * `fifoUnitCost` is null when the warehouse could not be asked at all, and zero
 * when it was asked and has nothing. Both mean the same thing here.
 */
export function stockCostFor(
  fifoUnitCost: number | null,
  hasShortage = false,
): { unitCost: number; costSource: CostSource } {
  if (fifoUnitCost === null || fifoUnitCost <= 0) return { unitCost: 0, costSource: 'estimate' }
  // Partly covered: the covered part has real batches, the gap is a guess, and
  // one line carries one source — so the whole line says "estimate".
  return { unitCost: round2(fifoUnitCost), costSource: hasShortage ? 'estimate' : 'stock' }
}

// ─── Measure ────────────────────────────────────────────────────────────────

/**
 * Поля товара, из которых собирается мера строки (Р3).
 *
 * Отдельный тип, а не `Product`: снимку нужны ровно эти поля, и перечислены они
 * поимённо, чтобы добавление поля в товар не попадало в меру само собой.
 * Геометрия необязательна — у `Product` она `number | null | undefined`: поле
 * объявлено раньше, чем его начали отдавать.
 */
export interface ProductMeasureSource {
  warehouseUomId: string | null
  saleUomId: string | null
  warehouseToSaleFactor: number | null
  weightPerWarehouseUnitKg: number | null
  pieceLengthM?: number | null
  pieceAreaM2?: number | null
}

/**
 * Факты партии, которыми она вправе поправить меру строки (Р3).
 *
 * Ровно два поля и оба необязательны: длина одного хлыста и вес одной складской
 * единицы, измеренные при приёмке. Отдельный тип, а не `WarehouseBatch` и не
 * `BatchOffer`: мере от партии нужно только это, и перечислено оно поимённо —
 * чтобы новое поле партии не попадало в меру само собой.
 */
export interface BatchMeasureFacts {
  actualWeightPerUnitKg: number | null
  pieceLengthM: number | null
}

/**
 * Снимок меры строки — ЕДИНСТВЕННАЯ его реализация (Р3).
 *
 * Строка запоминает, сколько каждой единицы в одной складской единице товара, и
 * запоминает навсегда: правка товара не переписывает выписанный документ. Значит
 * снимок делает эта функция, а не каждый вызывающий сам: мок заказов и слой
 * правки строки обязаны получить одну и ту же меру, а вторая копия разошлась бы
 * с первой на первой же правке (Л5).
 *
 * Своего пересчёта здесь нет. `warehouseToSaleFactor` товара — ребро графа внутри
 * `productMeasure`, рядом со статическими правилами справочника; второе умножение
 * на него рядом с графом и было бы той второй записью одного правила. Факты
 * партии накладывает `withBatchActuals` домена — тоже одна функция на проект.
 *
 * `null` — у товара нет складской единицы, и переводить нечего. Это ответ, а не
 * пропуск: строка живёт с пустой мерой и показывает единицу, в которой её ввели.
 */
export function measureForLine(input: {
  product: ProductMeasureSource
  conversions: UomConversion[]
  /** Факты ЗАКРЕПЛЁННОЙ партии или `null` — партия строку не называет. */
  batch: BatchMeasureFacts | null
  /** Настройка арендатора: от чего считать вес (`constants.weightBasis`). */
  weightBasis: WeightBasis
}): LineMeasure | null {
  const source: MeasureProductInput = {
    warehouseUomId: input.product.warehouseUomId,
    saleUomId: input.product.saleUomId,
    warehouseToSaleFactor: input.product.warehouseToSaleFactor,
    weightPerWarehouseUnitKg: input.product.weightPerWarehouseUnitKg,
    pieceLengthM: input.product.pieceLengthM ?? null,
    pieceAreaM2: input.product.pieceAreaM2 ?? null,
  }
  const nominal = productMeasure(source, input.conversions)
  if (nominal === null || input.batch === null) return nominal
  // Какую из двух величин партия вправе подменить и при каком `weightBasis` —
  // решает `withBatchActuals` домена, и только она: длина хлыста берётся
  // всегда, фактический вес — только при `'actual'`.
  return withBatchActuals(nominal, input.batch, input.weightBasis)
}

/**
 * Частный случай снимка: партии нет, мера целиком номинальная.
 *
 * Отдельная функция, а не второй снимок: тело у неё — один вызов `measureForLine`.
 * Зовут её те, у кого партии в руках нет вовсе — сид заказов, шаблон повторного
 * заказа, остаток полки в единице строки. `weightBasis` им безразличен: без
 * партии подменять вес нечем, и `'theoretical'` здесь — не выбор настройки, а
 * признание, что вопрос не задан.
 */
export function measureForProduct(
  product: ProductMeasureSource,
  conversions: UomConversion[],
): LineMeasure | null {
  return measureForLine({ product, conversions, batch: null, weightBasis: 'theoretical' })
}

/**
 * Факты ЗАКРЕПЛЁННОЙ партии, и только когда вход назвал ОДНУ партию (Р3).
 *
 * Решает ВХОД — `batchPicks` длиной ровно один, — а не вычисленная раскладка:
 * раскладку считают уже по снимку меры, и снимок, зависящий от неё, зависел бы
 * от самого себя. Два пика, пустой выбор и `null` оставляют меру номинальной:
 * строка, покрытая двумя партиями с разными хлыстами, не может взять длину ни
 * у одной из них, не соврав про другую.
 *
 * Откуда брать сами факты, решает вызывающий: у сервера это складская запись
 * партии, у карточки — предложение `BatchOffer`, в котором те же два поля уже
 * приехали. Правило «одна партия — её факты» живёт здесь, один раз, и зовут
 * его обе стороны.
 */
export function batchFactsForPicks(
  picks: readonly BatchPick[] | null | undefined,
  factsOf: (batchId: string) => BatchMeasureFacts | undefined,
): BatchMeasureFacts | null {
  if (!picks || picks.length !== 1) return null
  return factsOf(picks[0]!.batchId) ?? null
}

// ─── The line ↔ batch boundary (Р4) ─────────────────────────────────────────

/**
 * Одна доля ответа FIFO, переведённая в единицу СТРОКИ заказа.
 *
 * Склад называет количество и цену в единице ПАРТИИ — в тоннах, если товар
 * хранится в тоннах; раскладка строки и её себестоимость живут в единице
 * СТРОКИ. Оба поля переводятся здесь и только здесь: строка, которая умножила
 * количество и оставила цену, ответила бы деньгами за тонну на вопрос о
 * килограммах. Живёт рядом с `measureForProduct` по той же причине: граница
 * пересчёта — правило домена, и второй его экземпляр в моке разошёлся бы с
 * этим на первой правке.
 */
export function fifoShareInLineUnit(
  a: { quantity: number; unitCost: number },
  lineUomId: string,
  measure: LineMeasure | null,
): { quantity: number; unitCost: number } {
  return {
    quantity: fromWarehouseQuantity(a.quantity, lineUomId, measure),
    unitCost:
      priceIn(a.unitCost, measure?.baseUomId ?? lineUomId, lineUomId, measure) ?? a.unitCost,
  }
}

/**
 * Заявка строки по партиям, переведённая в единицу ПАРТИИ — вход границы (Р4).
 *
 * `claimedByLine` читает разбивку строки, поэтому её количества выражены в
 * единице строки, а FIFO вычитает их из остатка партии в её собственной единице.
 * Ключ карты — `batchId` — не переводится: у партии нет единицы измерения, её
 * id это имя, а не количество.
 */
export function claimsInBatchUnits(
  claimed: Map<string, number>,
  lineUomId: string,
  measure: LineMeasure | null,
): Map<string, number> {
  const out = new Map<string, number>()
  for (const [batchId, quantity] of claimed) {
    out.set(batchId, toWarehouseQuantity(quantity, lineUomId, measure))
  }
  return out
}

/**
 * Строка заказа в тех двух полях, которыми она называет свою единицу (Р4).
 *
 * `unit` — короткий код строки (`'kg'`), `measure` — её снимок меры (Р3), чей
 * `baseUomId` и есть единица ПАРТИИ. Отдельный тип, а не `OrderItem`: граница
 * переводит количество, а не строку, и читать из строки ей больше нечего.
 */
export interface LineUnits {
  unit: string
  measure: LineMeasure | null
}

/**
 * Складское количество (остаток партии, удержание на ней) — в единице СТРОКИ.
 *
 * Та же граница Р4, что у `fifoShareInLineUnit`, но для ГОЛОГО количества: у
 * удержания нет цены, и доли ответа FIFO у него тоже нет. Пока этой функции не
 * было, пересчёт на стороне удержаний не делался вовсе — хват на партии в
 * тоннах сравнивался с количеством строки в килограммах напрямую.
 *
 * Единица строки берётся здесь, а не у вызывающего: `uomIdFromOrderLineUnit` —
 * одна сторона правила «код строки это id справочника без начала», и третий его
 * экземпляр рядом с удержаниями разошёлся бы с первыми двумя (Л5).
 */
export function batchQuantityInLineUnit(whQty: number, line: LineUnits): number {
  return fromWarehouseQuantity(whQty, uomIdFromOrderLineUnit(line.unit), line.measure)
}

/**
 * Обратное направление той же границы: количество строки — в единицу ПАРТИИ.
 *
 * Округление здесь складское и делает его `toWarehouseQuantity` (`roundQuantity`,
 * шесть знаков). Обернуть результат в `round2` значило бы обнулить хват в один
 * килограмм у товара, который хранится в тоннах: 0,001 т — это ноль копеек, но
 * не ноль металла.
 */
export function lineQuantityInBatchUnit(lineQty: number, line: LineUnits): number {
  return toWarehouseQuantity(lineQty, uomIdFromOrderLineUnit(line.unit), line.measure)
}

/**
 * Строка в том виде, в каком у неё можно спросить вес: количество и та же пара
 * полей, которой она называет свою единицу. Услуге весить нечем — у неё нет ни
 * меры, ни складской единицы, — поэтому тип называет строку товара, а не
 * `OrderItem | OrderService`.
 */
export interface WeighedLine extends LineUnits {
  quantity: number
}

/**
 * Вес ОДНОЙ строки в весовой единице `uomId` — единственная его реализация (Р10).
 *
 * Килограммы строки выводятся через вес ОДНОЙ её единицы — `convertQuantity`
 * по снимку меры строки. Не через вес хлыста: у `prod-107` (арматура, хлыст 12 м,
 * 0,888 кг/м) вес одного хлыста — 10,656 кг, и умножение количества в метрах на
 * него дало бы двенадцатикратный вес. Мера для того и снята, что знает обе
 * величины и не путает их. Своего перевода «сколько килограммов в тонне» здесь
 * нет и быть не может: переводы единиц даёт мера, а не литерал рядом с формулой.
 *
 * `null` означает «строка веса не знает» — нет меры вовсе или в ней нет пути до
 * этой единицы. Ноль не подставляется: он читается как «невесомо», а не как
 * «неизвестно», и строка штучного товара без веса показала бы честные с виду 0 кг.
 *
 * Округление складское — `roundQuantity`, то же правило, что у самих количеств.
 */
export function lineWeightIn(line: WeighedLine, uomId: string): number | null {
  const weight = convertQuantity(
    line.quantity,
    uomIdFromOrderLineUnit(line.unit),
    uomId,
    line.measure,
  )
  return weight === null ? null : roundQuantity(weight)
}

/** Ответ `weightOfLines`: сумма и то, из-за чего сумма неполна. */
export interface LinesWeight {
  /** Килограммы тех строк, чья мера килограммы знает. */
  kg: number
  /** Сколько строк веса не знают. Их не сложили — их сосчитали. */
  withoutWeight: number
}

/**
 * Вес набора строк в килограммах — сумма над `lineWeightIn`, а не второй счёт.
 *
 * Зовут её трое: `recalcOrder` мок-сервера (там рождается `Order.totalWeight`),
 * карточка заказа и страница создания. Вес ОДНОЙ строки спрашивают ещё две
 * ячейки таблицы — колонка веса (`lineWeightText`) и маржа на единицу веса
 * (`marginPerWeightText`), — и все стороны обязаны получать его одним и тем же
 * вызовом: вторая формула веса строки рядом с этой разошлась бы с ней на первой
 * же правке (Л5). Поэтому и счётчик «без веса» отдаётся тем же вызовом, а не
 * считается заново у показа.
 *
 * Килограмм — та единица, к которой привязано само поле `totalWeight`; это уже
 * зашито в его имени, а не вторая копия справочника единиц.
 *
 * `null` от `lineWeightIn` означает «строка веса не знает». Такая строка не
 * складывается и нулём не подменяется: ноль читается как «невесомо», а не как
 * «неизвестно», и заказ из одних только таких строк показал бы честный с виду
 * вес 0 кг.
 */
export function weightOfLines(lines: readonly WeighedLine[]): LinesWeight {
  let kg = 0
  let withoutWeight = 0
  for (const line of lines) {
    const inKg = lineWeightIn(line, 'uom-kg')
    if (inKg === null) {
      withoutWeight += 1
      continue
    }
    kg += inKg
  }
  // Складское правило округления, то же, что у самих количеств: сумма шести
  // знаков в плавающей точке иначе однажды покажет 106.55999999999999.
  return { kg: roundQuantity(kg), withoutWeight }
}

/**
 * Остаток полки товара, выраженный в единице СТРОКИ (Р4).
 *
 * `onShelf` отвечает остатком в единице ПАРТИИ, а количество строки задаётся в
 * единице продажи. Пока их путали, `prod-003` (склад — тонны, продажа —
 * килограммы) проходил проверку «меньше 40» с тремя тоннами на полке — то есть
 * с тремя тысячами килограммов, — и строка «с недостачей» оказывалась покрыта
 * полностью: состояния «недостача» в showcase не появлялось вовсе.
 */
export function stockInLineUnit(
  onShelf: number,
  unit: string,
  product: ProductMeasureSource | undefined,
  conversions: UomConversion[],
): number {
  if (!product) return 0
  // Перевод — тот же `batchQuantityInLineUnit`, что у удержаний: здесь отличается
  // только источник снимка (товар, а не уже заведённая строка), а не правило.
  return batchQuantityInLineUnit(onShelf, {
    unit,
    measure: measureForProduct(product, conversions),
  })
}

// ─── Allocations ────────────────────────────────────────────────────────────

/**
 * Cuts the batch breakdown at a quantity, oldest batches first — they are the
 * ones that physically left. Used when a line is split and when its quantity
 * shrinks; without it the shipped part would claim every batch and the
 * breakdown would exceed the line quantity.
 */
export function splitAllocations(
  allocations: OrderLineAllocation[],
  shippedQuantity: number,
): { shipped: OrderLineAllocation[]; remainder: OrderLineAllocation[] } {
  const shipped: OrderLineAllocation[] = []
  const remainder: OrderLineAllocation[] = []
  let left = shippedQuantity

  for (const allocation of allocations) {
    if (left <= 0) {
      remainder.push({ ...allocation })
      continue
    }
    const take = Math.min(allocation.quantity, left)
    if (take > 0) shipped.push({ ...allocation, quantity: take })
    const rest = round2(allocation.quantity - take)
    if (rest > 0) remainder.push({ ...allocation, quantity: rest })
    left = round2(left - take)
  }

  return { shipped, remainder }
}

/**
 * Что одна выбранная штука обрезка даёт строке заказа.
 *
 * `batchId` здесь `null` НАМЕРЕННО, и это не пропуск. Материал обрезка ушёл с партии в
 * тот момент, когда обрезок создали: `mockCreateOffcut` пишет движение типа `offcut`, а
 * движение — единственный владелец количества партии. Кусок лежит на полке отдельно от
 * своей партии, и аллокация, назвавшая партию, вычла бы его из неё второй раз — то есть
 * пообещала бы заказу металл, которого на партии уже нет.
 *
 * Количество аллокации — это МАТЕРИАЛ куска в единице ПАРТИИ, а не `offcut.quantity`
 * (счётчик кусков, обычно «1 шт»). Правило перевода одно на проект —
 * `resolveOffcutMaterial`; здесь оно вызывается, а не повторяется.
 *
 * **Обе величины здесь — в единице ПАРТИИ, и это не оговорка, а место границы (Р4).**
 * Это заготовка доли, а не готовая доля строки: про меру строки функция не знает
 * ничего и знать не должна — её второй вызывающий, `mockGetOffcutOffers`, отдаёт
 * ровно складские числа и подписывает их `batchUomId`, потому что в диалоге кусок
 * меряют складом. В единицу СТРОКИ долю переводит ОДНО место — `mockAddOrderItem`,
 * там же, где `fifoShareInLineUnit` переводит доли FIFO, и тем же вызовом. Второй
 * перевод (например, здесь, по переданной мере) был бы вторым путём одного правила:
 * доля, пришедшая из предложений, и доля, пришедшая из выбора, разошлись бы молча.
 *
 * Себестоимость — цена партии-родителя за единицу: обрезок отрезан от неё и стоит
 * ровно столько же за метр или килограмм. Партия без цены даёт 0, и `stockCostFor`
 * дальше называет такую строку оценкой — тот же ответ, что у партии без цены в FIFO.
 *
 * `null` — отказ, а не ноль: у куска, размер которого в единице партии невыразим,
 * нет количества, которое можно списать.
 */
export function offcutAllocation(
  offcut: OffcutMaterialInput & { id: string },
  batch: { uomId: string; unitPrice: number | null; currency: string },
): OrderLineAllocation | null {
  const material = resolveOffcutMaterial(offcut, batch.uomId)
  if (!material.ok) return null
  return {
    batchId: null,
    // Партии доля не называет — и номера у неё нет: `batchId` здесь `null` по
    // причине, разобранной выше, а номер чужой партии в доле обрезка был бы
    // обещанием списать его с полки второй раз.
    batchNumber: null,
    offcutId: offcut.id,
    quantity: material.material,
    unitCost: batch.unitPrice ?? 0,
    currency: batch.currency,
    source: 'stock',
    // Обрезок выбран РУКАМИ по определению — в автоматический FIFO он не попадает
    // (`mockGetOffcutOffers`). Значит и доля раскладки, которую он породил, —
    // выбранная: очередь из партий не вправе её вытеснить (Р9).
    pinned: true,
  }
}

/**
 * Где в количестве стоят неделимые куски этой разбивки.
 *
 * Разбивку потребляют префиксом — и `splitAllocations`, и списание, — поэтому «где стоит
 * кусок» выражается парой чисел: сколько количества идёт до него и сколько после. Число
 * строго между ними режет кусок пополам.
 *
 * Правило геометрии одно на проект и живёт здесь, потому что спрашивают его из трёх
 * разных мест: план отгрузки (`ShippableLine.wholePieces`) считает отрезки по
 * НЕОТГРУЖЕННОМУ остатку разбивки, правка количества — по всей разбивке целиком, а
 * карточка читает уже готовые отрезки. Вторая копия этого прохода рядом с первой — ровно
 * тот дефект, из-за которого правка количества резала кусок молча: защита стояла в трёх
 * местах из четырёх.
 *
 * Про доступность куска здесь не решается ничего — только геометрия.
 */
export function wholePieceRanges(allocations: OrderLineAllocation[]): WholePieceRange[] {
  const ranges: WholePieceRange[] = []
  let at = 0
  let lastOffcutId: string | null = null
  for (const allocation of allocations) {
    const next = round2(at + allocation.quantity)
    if (allocation.offcutId) {
      // Один кусок — один отрезок, даже если разбивка назвала его двумя строками
      // подряд: неделим он целиком, а не построчно.
      if (allocation.offcutId === lastOffcutId) ranges[ranges.length - 1]!.to = next
      else ranges.push({ from: at, to: next })
    }
    lastOffcutId = allocation.offcutId
    at = next
  }
  return ranges
}

/**
 * Режет ли это количество неделимый кусок.
 *
 * Границы считает `wholePieceRanges` — по плану отгрузки для диалога, по всей разбивке
 * для правки количества. Число строго внутри отрезка означает «увезти половину куска» —
 * то, чего списание не делает. Живёт здесь, а не в шаблоне карточки: диалогу нужно
 * спросить это до отправки, а спеке — проверить без отрисовки страницы.
 *
 * Ноль и не-число ничего не режут: пустое поле — это «строку не отгружаем», а не отказ.
 */
export function splitsWholePiece(quantity: number, pieces: WholePieceRange[]): boolean {
  if (!Number.isFinite(quantity) || quantity <= 0) return false
  return pieces.some((piece) => quantity > piece.from && quantity < piece.to)
}

/**
 * Себестоимость строки по её раскладке — одна арифметика на обе стороны.
 *
 * Средневзвешенная по долям, хранимая в полной точности (§7): до цента
 * округляется только показ, а дважды округлённая себестоимость перестаёт
 * совпадать с тем, во что заказ действительно обошёлся. Решает «что это за
 * число» по-прежнему `stockCostFor` — себестоимость ничего есть не
 * себестоимость, а строка, которую полка покрыла не целиком, несёт оценку.
 *
 * Вынесена сюда, потому что считают её трое: сервер при покрытии строки
 * (`coverFromStock`), карточка в превью добора и правка выбора партий. Три
 * копии одной формулы разошлись бы молча — ровно тот корень, из которого вырос
 * каждый из аудитов заказа (Л5).
 */
export function costFromAllocations(
  allocations: readonly OrderLineAllocation[],
  lineQuantity: number,
): { unitCost: number; costSource: CostSource } {
  const covered = round2(allocations.reduce((sum, a) => sum + a.quantity, 0))
  const spent = allocations.reduce((sum, a) => sum + a.quantity * a.unitCost, 0)
  const weighted = covered > 0 ? roundStored(spent / covered) : 0
  const { unitCost, costSource } = stockCostFor(weighted, round2(lineQuantity - covered) > 0)
  return { unitCost: unitCost === 0 ? 0 : weighted, costSource }
}

/**
 * Что делать с ценой, когда полка ответила другой себестоимостью.
 *
 * Цена держится, разницу берёт плановая наценка — то же правило, что у
 * корректировки себестоимости (§4.2.1, правило 4): единицы, уже лежащие в
 * строке, дороже не стали, подорожало среднее, потому что дешёвые кончились.
 * Себестоимость, введённая руками, и строка, замороженная документом, не
 * двигаются вовсе: первая не принадлежит полке, вторая уже у клиента на бумаге.
 *
 * Строка, которая цену ХРАНИТ (названную или введённую руками), оставляет её
 * как есть и наценку не пересчитывает — пересчитывает только та, что цену
 * ВЫЧИСЛЯЕТ. Для такой строки `manualUnitPrice` в `PricingLine` равен `null`:
 * `toPricingLine` кладёт в это поле любую хранимую цену, и обе формы хранения
 * различать здесь не нужно.
 */
export function settleStockCost(
  pricing: PricingLine,
  cover: { unitCost: number; costSource: CostSource },
): PricingLine {
  if (pricing.costSource === 'manual' || isCostFrozen(pricing)) return pricing
  const computesItsPrice = pricing.manualUnitPrice === null
  const priceBefore = pricing.unitCost * (1 + pricing.marginPercent / 100)
  const next: PricingLine = { ...pricing, unitCost: cover.unitCost, costSource: cover.costSource }
  if (computesItsPrice && priceBefore > 0 && cover.unitCost > 0) {
    return { ...next, marginPercent: marginFor(cover.unitCost, priceBefore) }
  }
  return next
}

/**
 * Доли добора, снятые с ГОЛОВЫ лестницы под недостающее количество.
 *
 * Клиент FIFO не считает: какие партии и в каком порядке отдаст полка — правило
 * сервера, и оно остаётся там, где живёт (комментарий к `costTopUp` в
 * `types/order.ts`). Здесь только арифметика: взять с начала лестницы столько,
 * сколько строке не хватает.
 *
 * **Лестница расходуется** — это не побочный эффект, а смысл: две правки подряд
 * не вправе взять с полки одни и те же единицы дважды.
 */
export function takeFromLadder(
  ladder: OrderLineAllocation[],
  missing: number,
): OrderLineAllocation[] {
  const taken: OrderLineAllocation[] = []
  let left = round2(missing)
  while (left > 0 && ladder.length > 0) {
    const next = ladder[0]!
    const take = Math.min(left, next.quantity)
    taken.push({ ...next, quantity: take })
    next.quantity = round2(next.quantity - take)
    if (next.quantity <= 0) ladder.shift()
    left = round2(left - take)
  }
  return taken
}

/**
 * Выбранные руками партии — долями раскладки в единице СТРОКИ (Р9).
 *
 * ОДИН экземпляр правила на обе стороны: мок-сервер зовёт его из
 * `resolveBatchPicks`, карточка — из `applyLineEdit`, и расходиться им негде.
 * Отличается у сторон только то, чего у клиента нет: склад целиком. Поэтому
 * «партия вообще существует» и «партия того же товара» проверяет тот, у кого
 * есть склад, а здесь остаётся то, на что хватает списка предложений.
 *
 * Отказ отдаётся кодом в `Error` — ровно как у `applyLineEdit`: сторона, у
 * которой есть каталог статусов, оборачивает его своим `refuse`.
 *
 * Р4: количество пика названо в единице ПАРТИИ, доля — в единице СТРОКИ, и
 * границу переходят ОБА числа вместе, одной парой `fromWarehouseQuantity` /
 * `priceIn` на одном снимке меры строки (Р3). Доля, у которой перевели только
 * количество, отвечала бы деньгами за тонну на вопрос о килограммах.
 */
export function batchPickShares(input: {
  picks: readonly BatchPick[]
  offerOf: (batchId: string) => BatchOffer | undefined
  /** Единица строки — ИДЕНТИФИКАТОРОМ справочника: снимок меры ключуется ими. */
  lineUomId: string
  measure: LineMeasure | null
  /** Сколько строка готова принять — в единице СТРОКИ. */
  lineQuantity: number
}): OrderLineAllocation[] {
  const shares: OrderLineAllocation[] = []
  let picked = 0
  for (const pick of input.picks) {
    // Нулевой пик ничего не выбирает — это «не выбирал», а не «выбрал ноль».
    if (!(pick.quantity > 0)) continue
    const offer = input.offerOf(pick.batchId)
    // Партии нет среди предложений — значит этой строке её не дают.
    if (!offer) throw new Error('BATCH_PICK_NOT_FOUND')
    // Сравнение — в единице ПАРТИИ: к ней относится и пик, и свободное. Чужие
    // резервы из свободного уже вычтены, своё удержание этой строки — нет.
    if (pick.quantity > offer.free + 1e-9) throw new Error('BATCH_PICK_EXCEEDS_FREE')
    const quantity = fromWarehouseQuantity(pick.quantity, input.lineUomId, input.measure)
    if (quantity <= 0) continue
    picked += pick.quantity
    shares.push({
      batchId: pick.batchId,
      // Номер берётся из того же предложения, из которого взяты единица, цена и
      // свободное: у обеих сторон (`resolveBatchPicks` мока и `applyBatchPicks`
      // карточки) это ОДИН вызов, поэтому назвать партию по-разному им негде.
      batchNumber: offer.batchNumber,
      offcutId: null,
      quantity,
      unitCost: priceIn(offer.unitCost ?? 0, offer.uomId, input.lineUomId, input.measure) ?? 0,
      currency: offer.currency,
      source: 'stock',
      pinned: true,
    })
  }
  // Обратный перевод округлён `roundQuantity` на каждой доле, и путь строка →
  // партия → строка не возвращает исходное: строка 7 кг товара с 11,71 кг/м, пик
  // 0,59778 м, обратно 7,000004 кг — раскладка больше строки (БАГ-01). Пик,
  // который ровно равен строке в единице партии, и есть вся строка: последняя
  // доля берёт остаток строки, а не свой перевод. Пик больше строки не
  // выравнивается — его ловит проверка ниже.
  const lineInBatch = toWarehouseQuantity(input.lineQuantity, input.lineUomId, input.measure)
  if (shares.length > 0 && roundQuantity(picked) === roundQuantity(lineInBatch)) {
    const before = shares.slice(0, -1).reduce((sum, s) => sum + s.quantity, 0)
    shares[shares.length - 1]!.quantity = roundQuantity(input.lineQuantity - before)
  }
  const total = roundQuantity(shares.reduce((sum, s) => sum + s.quantity, 0))
  // Суммарный выбор не превышает того, что строка готова принять. Проверяется
  // ДО первой записи: `recalcOrder` отклонил бы это же, но уже после того, как
  // доли легли в строку. Сравнение — тем же правилом `roundQuantity`, что у
  // инварианта `recalcOrder`, а не до сотых.
  if (total > roundQuantity(input.lineQuantity)) throw new Error('BATCH_PICKS_EXCEED_QUANTITY')
  return shares
}

/** Cost per unit implied by the batch breakdown, or null when there is none. */
export function allocatedUnitCost(allocations: OrderLineAllocation[]): number | null {
  const quantity = allocations.reduce((sum, a) => sum + a.quantity, 0)
  if (quantity <= 0) return null
  return round2(allocations.reduce((sum, a) => sum + a.quantity * a.unitCost, 0) / quantity)
}

// ─── Factories ──────────────────────────────────────────────────────────────

/**
 * Where a seeded price lands: the 🔒 field when it was named outright, the
 * followed field when the cost is still allowed to reprice it. One decision in
 * one place, so goods and services cannot disagree about it.
 */
function storedPrice(seed: { manualUnitPrice?: number | null; priceFollowsCost?: boolean }): {
  manualUnitPrice: number | null
  namedUnitPrice: number | null
} {
  const price = seed.manualUnitPrice ?? null
  return seed.priceFollowsCost
    ? { manualUnitPrice: null, namedUnitPrice: price }
    : { manualUnitPrice: price, namedUnitPrice: null }
}

export interface OrderItemSeed {
  id: string
  lineNumber: number
  productId: string
  productName: string
  quantity: number
  unit: string
  /** Cost per unit. */
  unitCost: number
  marginPercent: number
  receivedCurrency: string
  batchId?: string | null
  /**
   * Номер той партии — чтобы строка могла её назвать. Отсутствует — доля
   * выходит с `null`: сид не выдумывает имя партии, которого ему не дали.
   */
  batchNumber?: string | null
  /** The full FIFO breakdown, when it is known. Wins over `batchId`. */
  allocations?: OrderLineAllocation[]
  discountPercent?: number
  /** Снимок меры строки — что передал вызывающий; по умолчанию меры нет (Р3). */
  measure?: LineMeasure | null
  /**
   * Единица цены строки (Р1). `null` — за единицу строки, то есть нынешнее
   * поведение; так заведены все строки, у которых единицы цены нет в товаре.
   */
  priceUomId?: string | null
  /** 'estimate' when the cost was guessed rather than read off a batch. */
  costSource?: CostSource
  /** The price the line was given, if it was given one — see pricingSeedFor. */
  manualUnitPrice?: number | null
  /** That price is stored but not locked: the cost still reprices it. */
  priceFollowsCost?: boolean
}

export function buildOrderItem(seed: OrderItemSeed): OrderItem {
  const allocations: OrderLineAllocation[] = seed.allocations
    ? seed.allocations.map((a) => ({ ...a }))
    : seed.batchId
      ? [
          {
            batchId: seed.batchId,
            batchNumber: seed.batchNumber ?? null,
            offcutId: null,
            quantity: seed.quantity,
            unitCost: seed.unitCost,
            currency: seed.receivedCurrency,
            source: seed.costSource ?? 'stock',
            // Партия, названная целиком, — не выбор по одной: её взял FIFO, и
            // отметка «выбрано руками» ей не принадлежит (Р9).
            pinned: false,
          },
        ]
      : []

  const item: OrderItem = {
    id: seed.id,
    lineNumber: seed.lineNumber,
    productId: seed.productId,
    productName: seed.productName,
    quantity: seed.quantity,
    unit: seed.unit,
    unitCost: seed.unitCost,
    costSource: seed.costSource ?? 'stock',
    manualUnitCost: null,
    manualCostReason: null,
    allocations,
    marginPercent: seed.marginPercent,
    discountPercent: seed.discountPercent ?? 0,
    ...storedPrice(seed),
    state: 'draft',
    shippedQuantity: 0,
    returnedQuantity: 0,
    documentIssued: false,
    measure: seed.measure ?? null,
    priceUomId: seed.priceUomId ?? null,
    unitPrice: 0,
    totalPrice: 0,
    discount: 0,
    batchId: seed.batchId ?? null,
    offcutId: null,
    receivedCurrency: seed.receivedCurrency,
  }
  projectItem(item)
  return item
}

/**
 * Каталожная цена товара, выраженная в единице СТРОКИ заказа (Р1).
 *
 * `price` товара названа за его собственную единицу цены (`priceUomId`): у
 * арматуры за тонну, у листа за килограмм. Строка заказа держит деньги за ОДНУ
 * свою единицу, и переводит их `priceIn` домена на снимке меры товара (Р3).
 * Одно место на проект: модалка добавления строки и сид заказов зовут эту
 * функцию, а не повторяют `priceIn` у себя — вторая копия разошлась бы с
 * первой на первой правке (Л5). Напрямую передавать `product.price` в строку
 * нельзя: 1351,35 €/т у товара с весом 0,888 кг/м — это 1,20 €/м, а не
 * 1351,35.
 *
 * `priceUomId === null` значит «как единица строки», то есть нынешнее поведение.
 *
 * Ловушка, ради которой стоит подпись отдельной функцией: цена за единицу
 * цены выводится через вес ОДНОЙ единицы продажи, а не целого хлыста. У
 * арматуры хлыст 12 м; умножение на 12 даёт 14,40 €/м — цены, которой нет.
 * `productMeasure` кладёт в `perBase` вес МЕТРА (0,888), а не хлыста, и
 * потому `priceIn` даёт верное число. Формула, повторяющая геометрию хлыста,
 * получила бы заведомо другой ответ.
 *
 * `null` от `priceIn` означает «пути перевода нет», и тогда цена остаётся
 * каталожной: подменить её нулём значило бы сказать, что товар бесплатен,
 * а это уже не «не смогли перевести», а «перевели в ноль».
 */
export function catalogPriceInLineUnit(
  catalogPrice: number,
  priceUomId: string | null,
  lineUomId: string,
  measure: LineMeasure | null,
): number {
  const from = priceUomId ?? lineUomId
  if (from === lineUomId) return catalogPrice
  return priceIn(catalogPrice, from, lineUomId, measure) ?? catalogPrice
}

export interface OrderServiceSeed {
  id: string
  serviceId: string
  serviceName: string
  quantity: number
  unitCost: number
  marginPercent: number
  discountPercent?: number
  /** The price the line was given, if it was given one — see pricingSeedFor. */
  manualUnitPrice?: number | null
  /** That price is stored but not locked: the cost still reprices it. */
  priceFollowsCost?: boolean
}

export function buildOrderService(seed: OrderServiceSeed): OrderService {
  const svc: OrderService = {
    id: seed.id,
    serviceId: seed.serviceId,
    serviceName: seed.serviceName,
    quantity: seed.quantity,
    unitCost: seed.unitCost,
    costSource: 'manual',
    manualUnitCost: null,
    manualCostReason: null,
    marginPercent: seed.marginPercent,
    discountPercent: seed.discountPercent ?? 0,
    ...storedPrice(seed),
    state: 'draft',
    // Services never ship; an issued invoice freezes them instead.
    shippedQuantity: 0,
    documentIssued: false,
    cost: 0,
    price: 0,
    marginAmount: 0,
    totalPrice: 0,
  }
  projectService(svc)
  return svc
}
