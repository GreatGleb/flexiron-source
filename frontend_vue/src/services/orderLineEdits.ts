/**
 * One line edit — applied identically on the client and on the server.
 *
 * The card applies the edit locally so the row and the totals move at once, and
 * sends the same edit on Save. Both go through `applyLineEdit`, so "what I saw"
 * and "what was stored" cannot drift apart — with a deferred save that drift
 * would stay hidden until the next reload.
 *
 * ONE edit per call, in the order the admin made them. An accumulated delta
 * cannot express order, and order decides the outcome: margin-then-price keeps
 * the manual price, price-then-margin clears the lock and reprices.
 */
import type { OrderItem, OrderLineAllocation, OrderService } from '@/types/order'
import type { UomConversion, WeightBasis } from '@/types/settings'
import type { BatchOffer, BatchPick } from '@/types/warehouse'
import { errorMessageKey } from './apiErrorCode'
import {
  convertQuantity,
  convertibleUnits,
  priceAnchoredToUom,
  priceIn,
  wholeInPieces,
} from '@/domain/measure'
import { orderLineUnit, uomIdFromOrderLineUnit } from '@/domain/uom'
import { roundQuantity } from '@/domain/quantity'
import {
  applyCostChange,
  applyDiscountEdit,
  applyLineTotalEdit,
  applyMarginEdit,
  applyPriceEdit,
  applyQuantityEdit,
  canEditPrice,
  canEditQuantity,
  isCostFrozen,
  resetLinePrice,
  type PricingLine,
} from '@/domain/orderPricing'
import {
  allocatedUnitCost,
  applyPricing,
  batchFactsForPicks,
  batchPickShares,
  costFromAllocations,
  measureForLine,
  projectItem,
  projectService,
  settleStockCost,
  splitAllocations,
  splitsWholePiece,
  takeFromLadder,
  toPricingLine,
  wholePieceRanges,
  type ProductMeasureSource,
} from './orderLines'

export type LineEditField =
  | 'quantity'
  | 'unitPrice'
  | 'lineTotal'
  | 'discountPercent'
  | 'marginPercent'
  | 'unitCost'
  | 'resetPrice'
  | 'resetCost'

export type LineEditOp =
  | { field: 'quantity'; value: number }
  | { field: 'unitPrice'; value: number }
  | { field: 'lineTotal'; value: number }
  | { field: 'discountPercent'; value: number }
  | { field: 'marginPercent'; value: number }
  /** A cost entered by hand. On goods the reason is mandatory — see below. */
  | { field: 'unitCost'; value: number; reason?: string }
  /**
   * Единица, в которой строка выражает своё количество (Р2). Значение — код
   * строки заказа (`'kg'`, `'t'`), тот же, что лежит в `OrderItem.unit`.
   *
   * Не «подпись», а операция: количество, себестоимость и цены за единицу
   * пересчитываются вместе, и сумма строки от этого не двигается. Присвоение
   * одного поля `unit` оставляло бы количество и деньги в ПРЕЖНЕЙ единице —
   * строка после такой «смены» врала бы и о весе, и о цене.
   */
  | { field: 'unit'; value: string }
  /**
   * Партии, выбранные РУКАМИ, и сколько брать из каждой (Р9). Количество — в
   * единице ПАРТИИ: заказ спрашивает партию в её собственной мере.
   *
   * `null` — не «пустой выбор», а отдельное решение: назад к чистому FIFO.
   * Пустой массив выражает то же самое, но `null` говорит это явно, и карточке
   * не приходится угадывать, означает ли `[]` «ничего не выбрано» или «выбор
   * снят».
   *
   * Стоит ПОСЛЕ количества (`deltaToOps`): сколько долей помещается в строку,
   * решает количество, а не наоборот.
   */
  | { field: 'batchPicks'; picks: BatchPick[] | null }
  | { field: 'resetPrice' }
  | { field: 'resetCost' }

/**
 * Wire shape of a line edit — what `PATCH .../items/:id` accepts.
 *
 * Тип собран из `Partial<OrderItem & OrderService>`, и по виду ключа нельзя
 * сказать, поле это или правка. Решает `deltaToOps`: что он разбирает в
 * операцию — правка, остальное сервер кладёт в строку как есть. Полем сегодня
 * остаётся один `productName`; `unit` им быть перестал (задача 5г этапа 1,
 * решение Р2) — до неё мок клал его в строку присваиванием, и количество, обе
 * цены за единицу и раскладка оставались в ПРЕЖНЕЙ единице.
 */
export type LineEditDelta = Partial<OrderItem & OrderService> & {
  lineTotal?: number
  resetPrice?: boolean
  /** Выбор партий (Р9): массив — выбранное первым, `null` — назад к FIFO. */
  batchPicks?: BatchPick[] | null
}

export type LineKind = 'item' | 'service'

export interface LineEditContext {
  /** What "reset to computed" re-applies. The order's default, not the line's. */
  defaultDiscountPercent: number
  /**
   * Предложения партий для товара ЭТОЙ строки — ответ `GET /warehouse/batches/offers`,
   * запрошенный с `orderId` и `lineId` строки (Р9).
   *
   * У чистой функции склада нет, а правка `batchPicks` без него невозможна: в
   * предложении лежат единица партии, её цена и свободное за вычетом ЧУЖИХ
   * резервов. Поле этого же контекста, а не второй контекст рядом: вопрос один —
   * «чего правке не хватает, кроме самой строки», — и ответ на него один.
   */
  batchOffers?: readonly BatchOffer[]
  /**
   * Лестница добора этой строки — `order.costTopUp[line.id]`, в единице СТРОКИ.
   *
   * Клиент FIFO не считает (комментарий к `costTopUp` в `types/order.ts`): какие
   * партии и в каком порядке отдаст полка — знание склада, и оно приезжает
   * лестницей. Здесь с неё снимается то, что не покрыли обрезки и выбранные
   * партии. Лестница расходуется — см. `takeFromLadder`.
   */
  costTopUp?: OrderLineAllocation[]
  /**
   * Из чего снимается мера строки заново, когда меняется выбор партий (Р3):
   * товар строки, справочник пересчётов арендатора и основание веса.
   *
   * У сервера это каталог и настройки, которые у него под рукой; у карточки их
   * нет, и приносит их сюда тот же, кто спрашивал склад (модал выбора партии).
   * Поле того же контекста, а не второй контекст рядом: вопрос один — «чего
   * правке не хватает, кроме самой строки».
   *
   * Без него правка `batchPicks` отказывает, а не считает меру по-своему:
   * мера, оставленная прежней, разошлась бы с серверной молча, и увидели бы это
   * на сумме — через перезагрузку.
   */
  measureSource?: {
    product: ProductMeasureSource
    conversions: UomConversion[]
    weightBasis: WeightBasis
  }
}

function isGoods(line: OrderItem | OrderService): line is OrderItem {
  return 'productId' in line
}

export function lineKindOf(line: OrderItem | OrderService): LineKind {
  return isGoods(line) ? 'item' : 'service'
}

/**
 * A cost typed by hand overrides a warehouse figure, so goods carry a mandatory
 * reason: months later the only way to tell a corrected supplier price from a
 * typo is the sentence someone wrote at the time.
 *
 * Services have no warehouse figure to override — their cost is hand-entered by
 * definition — so they take the number directly and `manualUnitCost` stays unused.
 */
function applyManualCost(
  line: OrderItem | OrderService,
  pricing: PricingLine,
  value: number,
  reason: string | undefined,
): PricingLine {
  if (!isGoods(line)) return applyCostChange(pricing, value, 'manual')

  if (!reason && !line.manualCostReason) throw new Error('MANUAL_COST_REASON_REQUIRED')
  // Throws before anything is written, so a refused edit leaves no marker behind.
  const next = applyCostChange(pricing, value, 'manual')
  line.manualUnitCost = value
  if (reason) line.manualCostReason = reason
  return next
}

/**
 * Back to the warehouse figure the batch breakdown implies.
 *
 * Refuses rather than half-doing it. Dropping the marker while the hand-typed
 * number stays would leave a cost that claims to come from the warehouse and
 * no longer says who typed it — the provenance the reason exists to record.
 */
function clearManualCost(line: OrderItem | OrderService, pricing: PricingLine): PricingLine {
  if (!isGoods(line)) throw new Error('RESET_COST_NOT_SUPPORTED')
  // The cost on a shipped line may not move at all.
  if (isCostFrozen(pricing)) throw new Error('COST_FROZEN_BY_SHIPMENT')

  const fromStock = allocatedUnitCost(line.allocations)
  // Nothing to go back to: the batch was never booked in, which is usually why
  // the cost was typed in the first place.
  if (fromStock === null) throw new Error('NO_STOCK_COST')

  const next = applyCostChange(pricing, fromStock, 'stock')
  line.manualUnitCost = null
  line.manualCostReason = null
  return next
}

/**
 * Почему строку нельзя перевести в эту единицу — или `null`, если можно.
 *
 * ОДИН ответ на вопрос, который задают двое: клиент — чтобы отказать на месте и
 * не отправлять запрос, мок-сервер — чтобы отказать статусом и не оставить
 * следов (§1 правило 6 аудита). Записанный у каждого отдельно, он разошёлся бы
 * на первой правке, и карточка начала бы обещать то, что сервер отклоняет (Л5).
 *
 * Своего справочника единиц здесь нет и своей таблицы кодов тоже: «какие
 * единицы строке доступны» отвечает `convertibleUnits`, «сколько это в другой
 * единице» — `convertQuantity`, «бывает ли такое количество в штуках» —
 * `wholeInPieces`. Все три живут в `domain/measure.ts`.
 *
 * `UNIT_NOT_IN_CATALOG` сюда не входит намеренно: справочник единиц — это
 * настройки арендатора, которых у строки нет. Его спрашивает тот, у кого он
 * есть, — сервер, перед вызовом этой функции.
 */
export function unitChangeRefusal(line: OrderItem | OrderService, toUomId: string): string | null {
  // У услуги нет ни единицы, ни меры: переводить нечего, и «ничего» — это не
  // разрешение, а отсутствие пути (`OrderService` не объявляет поля `unit`).
  if (!isGoods(line)) return 'UNIT_NOT_CONVERTIBLE'
  // Р2: единица держится, пока по строке ничего не уехало. Отгруженное названо
  // в накладной в ТОЙ единице, и перевыражение строки сделало бы накладную
  // непроверяемой. Проверяется первым — это запрет на операцию целиком, а не
  // свойство выбранной единицы.
  if (line.shippedQuantity > 0) return 'UNIT_CHANGE_AFTER_SHIPMENT'
  const fromUomId = uomIdFromOrderLineUnit(line.unit)
  if (!convertibleUnits(line.measure, fromUomId).includes(toUomId)) return 'UNIT_NOT_CONVERTIBLE'
  const quantity = convertQuantity(line.quantity, fromUomId, toUomId, line.measure)
  if (quantity === null) return 'UNIT_NOT_CONVERTIBLE'
  if (!wholeInPieces(quantity, toUomId)) return 'QUANTITY_NOT_WHOLE'
  return null
}

/**
 * Р2: смена единицы строки — пересчёт, а не новая подпись.
 *
 * Пересчитываются ВМЕСТЕ количество и всё, что названо «за единицу»:
 * себестоимость, хранимая цена (`manualUnitPrice` / `namedUnitPrice` — модулю
 * цены они приходят одним полем), себестоимость, введённая руками, и обе
 * величины каждой доли раскладки. Количество идёт через `convertQuantity`,
 * деньги — через `priceIn`, и это один и тот же снимок меры строки (Р3):
 * второго множителя единиц в этом файле нет.
 *
 * Доля раскладки переводится ОБОИМИ полями по той же причине, по которой их
 * вместе переводит `fifoShareInLineUnit`: доля, у которой умножили количество
 * и оставили цену, отвечает деньгами за тонну на вопрос о килограммах.
 *
 * Проценты — наценка и скидка — не трогаются: цена и себестоимость умножились
 * на одно и то же число, и их отношение не изменилось. Отсюда же и приёмка:
 * сумма строки остаётся прежней до цента, потому что `calcLine` округляет
 * только произведение, а цена хранится в полной точности (Р1).
 */
function applyUnitChange(
  line: OrderItem | OrderService,
  pricing: PricingLine,
  value: string,
): PricingLine {
  const toUomId = uomIdFromOrderLineUnit(value)
  const refusal = unitChangeRefusal(line, toUomId)
  if (refusal) throw new Error(refusal)
  // `unitChangeRefusal` уже пропустило только товар с путём до этой единицы,
  // поэтому ниже `isGoods` — сужение типа, а не вторая проверка.
  if (!isGoods(line)) throw new Error('UNIT_NOT_CONVERTIBLE')

  const measure = line.measure
  const fromUomId = uomIdFromOrderLineUnit(line.unit)
  // Путь между этими двумя единицами `unitChangeRefusal` уже нашёл, поэтому
  // `null` ниже недостижим; сторож оставлен, чтобы недостижимость была видна
  // как отказ, а не как молчаливая подстановка исходного числа.
  const amountIn = (q: number): number => {
    const value = convertQuantity(q, fromUomId, toUomId, measure)
    if (value === null) throw new Error('UNIT_NOT_CONVERTIBLE')
    return value
  }
  const moneyIn = (p: number): number => {
    const value = priceIn(p, fromUomId, toUomId, measure)
    if (value === null) throw new Error('UNIT_NOT_CONVERTIBLE')
    return value
  }

  const stored = pricing.manualUnitPrice
  const manualCost = line.manualUnitCost
  const quantity = amountIn(pricing.quantity)
  const unitCost = moneyIn(pricing.unitCost)
  const price = stored === null ? null : moneyIn(stored)
  const nextManualCost = manualCost === null ? null : moneyIn(manualCost)
  const allocations = line.allocations.map((a) => ({
    ...a,
    quantity: amountIn(a.quantity),
    unitCost: moneyIn(a.unitCost),
  }))

  // Количество идёт через правку количества модуля цены: её отказы — часть
  // смены единицы, а не что-то, что смена единицы обходит.
  const next = applyQuantityEdit(pricing, quantity)

  // Дальше — только запись: всё, что могло отказать, уже отказало.
  line.unit = orderLineUnit(toUomId)
  line.manualUnitCost = nextManualCost
  line.allocations = allocations
  return { ...next, unitCost, manualUnitPrice: price }
}

/**
 * Р9: выбор партий — пересборка раскладки, а не пометка на ней.
 *
 * Порядок покрытия строки один на весь проект: **обрезки, партии, FIFO**.
 * Обрезки выбирают отдельным полем (`offcutIds`) и глазами по размеру — выбор
 * партий ими не распоряжается и оставляет их на месте. Выбранные партии ложатся
 * следом с отметкой `pinned: true`, остальное добирается с лестницы `costTopUp`.
 * Отметка нужна не ради вида: уменьшение количества режет раскладку с конца
 * (`splitAllocations`), и выбранное, стоящее ПЕРЕД FIFO, уходит последним.
 *
 * Отгруженные доли не трогаются вовсе: они названы накладной, и переписать их
 * значило бы сказать, что с полки ушло другое железо. Поэтому выбор помещается в
 * НЕотгруженный остаток строки — то же, что делает сервер.
 *
 * FIFO здесь не считается: его считает сервер и присылает лестницей
 * (`ctx.costTopUp`). Своя очередь по полке была бы вторым экземпляром правила —
 * того самого, из которого вырос каждый аудит заказа.
 */
function applyBatchPicks(
  line: OrderItem | OrderService,
  pricing: PricingLine,
  picks: BatchPick[] | null,
  ctx: LineEditContext,
): PricingLine {
  // Партия — это товар, а у услуги товара нет. Через `deltaToOps` такая операция
  // не собирается никогда (она строится только для `kind === 'item'`), поэтому
  // это инвариант сервера, а не ответ человеку, — §6 контракта домена.
  if (!isGoods(line)) throw new Error('INVALID_LINE')
  // Пересматривать меру не из чего — значит и выбор применять нечем: см.
  // `measureSource` в `LineEditContext`. Инвариант вызывающего, а не ответ
  // человеку, — ровно как `INVALID_LINE` строкой выше.
  const source = ctx.measureSource
  if (!source) throw new Error('BATCH_PICKS_WITHOUT_MEASURE')

  const lineUomId = uomIdFromOrderLineUnit(line.unit)
  const offers = ctx.batchOffers ?? []
  // Снимок меры — ПЕРВЫМ, до единого перевода количеств (Р3): дальше в этом
  // вызове `batchPickShares` переводит пик в единицу строки, и переводить его
  // он обязан той мерой, которую строка получит, а не той, что у неё была.
  // Факты партии берутся из предложения — в `BatchOffer` те же два поля, что у
  // складской записи, и второго их источника у карточки нет.
  const next = measureForLine({
    product: source.product,
    conversions: source.conversions,
    batch: batchFactsForPicks(picks, (batchId) =>
      offers.find((offer) => offer.batchId === batchId),
    ),
    weightBasis: source.weightBasis,
  })
  // Якорь Р1: мера сменилась — цена за единицу цены товара обязана остаться
  // прежней, и держит её одна функция домена на обе стороны границы.
  const anchored = priceAnchoredToUom(
    pricing.manualUnitPrice,
    lineUomId,
    line.priceUomId,
    line.measure,
    next,
  )

  const { shipped, remainder } = splitAllocations(line.allocations, line.shippedQuantity)
  const offcuts = remainder.filter((a) => a.offcutId !== null)
  const picked =
    picks === null
      ? []
      : batchPickShares({
          picks,
          offerOf: (batchId) => offers.find((offer) => offer.batchId === batchId),
          // Единица строки — идентификатором справочника: снимок меры ключуется ими.
          lineUomId,
          measure: next,
          // Точность количества, а не сотые — та же, что в моке (БАГ-01).
          lineQuantity: roundQuantity(line.quantity - line.shippedQuantity),
        })

  // Дальше — только запись: всё, что могло отказать, уже отказало.
  line.measure = next
  const chosen = [...shipped, ...offcuts, ...picked]
  const missing = roundQuantity(line.quantity - chosen.reduce((sum, a) => sum + a.quantity, 0))
  // Лестницы может не быть (строка, о которой сервер ещё не говорил) или в ней
  // может не хватить ступенек. Тогда клиент показывает строку покрытой лишь
  // настолько, насколько он ЗНАЕТ, — то есть с оценкой вместо складской
  // себестоимости, — и не достраивает очередь по полке сам. Ответ сервера на
  // сохранении заменит превью: гадать здесь значило бы завести вторую FIFO.
  const topUp = missing > 0 ? takeFromLadder(ctx.costTopUp ?? [], missing) : []
  line.allocations = [...chosen, ...topUp]
  // Себестоимость переезжает вслед за выбором: строка покрыта другим железом, и
  // цена держится, а разницу берёт наценка — то же правило, что у добора.
  // Себестоимость якорем не держится и держаться не может: она приходит с
  // партий и пересобирается раскладкой, а не выражает одно и то же число в
  // другой единице.
  return settleStockCost(
    { ...pricing, manualUnitPrice: anchored },
    costFromAllocations(line.allocations, line.quantity),
  )
}

/**
 * Applies one edit to a line in place, including the projection the older parts
 * of the UI read. Throws on anything the model refuses, and throws BEFORE
 * writing anything, so a rejected edit leaves the line exactly as it was.
 */
export function applyLineEdit(
  line: OrderItem | OrderService,
  op: LineEditOp,
  ctx: LineEditContext,
): void {
  const before = toPricingLine(line)
  let pricing = before

  switch (op.field) {
    case 'quantity':
      pricing = applyQuantityEdit(before, op.value)
      // Fewer goods need fewer batches: trim the breakdown, oldest kept first.
      //
      // У партии обрезать аллокацию можно — металл делится. У куска нельзя: он один
      // предмет на полке, и `splitAllocations`, срезав его до количества строки,
      // оставила бы в заказе половину куска, которого в природе нет. Дальше это
      // доезжает до склада молча: план видит уже усечённую аллокацию, считает её целым
      // куском, продажа списывает половину, а кусок помечается `sold` целиком — вторая
      // половина металла исчезает без единой записи.
      //
      // Поэтому отказ, а не усечение — то же решение, что при добавлении строки
      // (`OFFCUTS_EXCEED_QUANTITY`), при отгрузке и при возврате
      // (`RETURN_SPLITS_OFFCUT`). Кусок целиком не нужен — его убирает количество,
      // которое до него не доходит или проходит его насквозь: разрез ЗА границей куска
      // отбрасывает аллокацию целиком и возвращает кусок в продажу.
      if (isGoods(line)) {
        if (splitsWholePiece(op.value, wholePieceRanges(line.allocations))) {
          throw new Error('QUANTITY_SPLITS_OFFCUT')
        }
        line.allocations = splitAllocations(line.allocations, op.value).shipped
      }
      break
    case 'unitPrice':
      pricing = applyPriceEdit(before, op.value)
      break
    case 'lineTotal':
      pricing = applyLineTotalEdit(before, op.value)
      break
    case 'discountPercent':
      pricing = applyDiscountEdit(before, op.value)
      break
    case 'marginPercent':
      pricing = applyMarginEdit(before, op.value)
      break
    case 'resetPrice':
      pricing = resetLinePrice(before, ctx.defaultDiscountPercent)
      break
    case 'unitCost':
      pricing = applyManualCost(line, before, op.value, op.reason)
      break
    case 'resetCost':
      pricing = clearManualCost(line, before)
      break
    case 'unit':
      pricing = applyUnitChange(line, before, op.value)
      break
    case 'batchPicks':
      pricing = applyBatchPicks(line, before, op.picks, ctx)
      break
  }

  applyPricing(line, pricing)
  if (isGoods(line)) projectItem(line)
  else projectService(line)
}

/** What goes on the wire for one edit. */
export function lineEditDelta(op: LineEditOp, kind: LineKind): LineEditDelta {
  switch (op.field) {
    case 'quantity':
      return { quantity: op.value }
    case 'unitPrice':
      return { manualUnitPrice: op.value }
    case 'lineTotal':
      return { lineTotal: op.value }
    case 'discountPercent':
      return { discountPercent: op.value }
    case 'marginPercent':
      return { marginPercent: op.value }
    case 'resetPrice':
      return { resetPrice: true }
    case 'unitCost':
      return kind === 'item'
        ? { manualUnitCost: op.value, manualCostReason: op.reason ?? null }
        : { unitCost: op.value }
    case 'resetCost':
      return { manualUnitCost: null }
    case 'unit':
      return { unit: op.value }
    case 'batchPicks':
      return { batchPicks: op.picks }
  }
}

/**
 * The inverse: a delta off the wire, read as edits in a fixed, documented order.
 *
 * The order matters and is the one the model describes — the unit first, then
 * quantity, then the rules (margin, discount), then a price that overrides them,
 * then the cost. A caller that needs a different order sends the edits one
 * request at a time.
 *
 * Единица идёт ПЕРЕД количеством, и это не вкус: количество в теле выражено уже
 * в НОВОЙ единице — его туда положил тот же человек, который единицу и сменил.
 * Применить его раньше смены значило бы прочитать новое число как старую
 * единицу, а потом ещё раз перевести — то есть умножить на коэффициент дважды.
 *
 * У услуги единицы нет вовсе (`OrderService` не объявляет поля `unit`), поэтому
 * из её тела правка единицы и не собирается.
 */
export function deltaToOps(delta: LineEditDelta, kind: LineKind): LineEditOp[] {
  const ops: LineEditOp[] = []
  if (kind === 'item' && delta.unit !== undefined) ops.push({ field: 'unit', value: delta.unit })
  if (delta.quantity !== undefined) ops.push({ field: 'quantity', value: delta.quantity })
  // Выбор партий — ПОСЛЕ количества, и это не вкус: сколько выбранных долей
  // помещается в строку, решает количество, а то же тело вправе его менять.
  // Разобранный раньше, выбор мерился бы против прежнего количества, а потом
  // уменьшение строки срезало бы с конца ровно то, что человек только что выбрал.
  // `null` — тоже операция («назад к FIFO»), поэтому сравнение с `undefined`.
  if (kind === 'item' && delta.batchPicks !== undefined) {
    ops.push({ field: 'batchPicks', picks: delta.batchPicks })
  }
  if (delta.resetPrice) ops.push({ field: 'resetPrice' })
  if (delta.marginPercent !== undefined) {
    ops.push({ field: 'marginPercent', value: delta.marginPercent })
  }
  if (delta.discountPercent !== undefined) {
    ops.push({ field: 'discountPercent', value: delta.discountPercent })
  }
  // null is not an edit — a price is unlocked with resetPrice, which also says
  // what happens to the discount that came with it.
  if (delta.manualUnitPrice !== undefined && delta.manualUnitPrice !== null) {
    ops.push({ field: 'unitPrice', value: delta.manualUnitPrice })
  }
  if (delta.lineTotal !== undefined) ops.push({ field: 'lineTotal', value: delta.lineTotal })

  if (kind === 'item') {
    if (delta.manualUnitCost !== undefined) {
      ops.push(
        delta.manualUnitCost === null
          ? { field: 'resetCost' }
          : {
              field: 'unitCost',
              value: delta.manualUnitCost,
              ...(delta.manualCostReason ? { reason: delta.manualCostReason } : {}),
            },
      )
    }
  } else if (delta.unitCost !== undefined) {
    ops.push({ field: 'unitCost', value: delta.unitCost })
  }

  return ops
}

/** Which cells the table may let the admin into. */
export function canEditLineField(line: PricingLine, field: LineEditField): boolean {
  switch (field) {
    case 'quantity':
      return canEditQuantity(line)
    case 'unitCost':
    case 'resetCost':
      return !isCostFrozen(line)
    // All three go through the computed price, and there is no cost here to
    // compute one from — the price on such a line was stated outright. Only the
    // price itself, the line total and the quantity remain.
    case 'marginPercent':
    case 'discountPercent':
    case 'resetPrice':
      return canEditPrice(line) && line.unitCost > 0
    default:
      return canEditPrice(line)
  }
}

/**
 * Whether the line can be removed from the order at all.
 *
 * Removal is not an edit, it is the strongest edit there is, and the freeze has to
 * cover it too. A line that has left the warehouse is named by a waybill, by the
 * 'sale' movements that emptied the shelf, and possibly by an invoice the client
 * is holding; deleting it left all three pointing at nothing — the order total
 * dropped to zero while the invoice still asked for the full amount.
 *
 * There is a way back and it is the same one as everywhere else: cancel the
 * shipment, which returns the goods by opposite movements and withdraws the
 * document, and the line deletes freely afterwards.
 */
export function canDeleteLine(line: PricingLine): boolean {
  return line.shippedQuantity <= 0 && !line.documentIssued
}

/**
 * Every refusal the model can produce, as a message the admin can act on.
 *
 * Сопоставление — равенством (`errorMessageKey`, `apiErrorCode.ts`). До 2026-09-12 оно
 * шло подстрокой, и тогда ПОРЯДОК строк был частью правильности: код, содержащийся в
 * другом, обязан был идти вторым, иначе короткий перехватывал длинный. Дисциплина эта
 * была ручной, ничем не проверялась и опиралась на требование §2 соглашений «ни один код
 * не является подстрокой другого» — уже нарушенное массово (находка заведена в баг-файл
 * соглашений). Теперь порядок строк — вопрос читаемости и только: группы ниже стоят так,
 * чтобы родственные отказы были рядом.
 */
const ERROR_KEYS: Array<[string, string]> = [
  ['PRICE_FROZEN_BY_SHIPMENT', 'orders.error_line_price_frozen'],
  ['COST_FROZEN_BY_SHIPMENT', 'orders.error_line_cost_frozen'],
  ['LINE_FULLY_SHIPPED', 'orders.error_line_fully_shipped'],
  ['LINE_HAS_SHIPMENT', 'orders.error_line_has_shipment'],
  ['LINE_ON_INVOICE', 'orders.error_line_on_invoice'],
  ['BELOW_SHIPPED_QUANTITY', 'orders.error_below_shipped'],
  ['DISCOUNT_OUT_OF_RANGE', 'orders.error_discount_range'],
  ['MARGIN_OUT_OF_RANGE', 'orders.error_margin_range'],
  ['ZERO_QUANTITY', 'orders.error_zero_quantity'],
  ['MANUAL_COST_REASON_REQUIRED', 'orders.error_cost_reason_required'],
  ['RESET_COST_NOT_SUPPORTED', 'orders.error_reset_cost_unsupported'],
  ['NO_STOCK_COST', 'orders.error_no_stock_cost'],
  ['NO_COST_TO_MARK_UP', 'orders.error_no_cost_to_mark_up'],
  ['STATUS_BLOCKED_BY_STOCK', 'orders.error_status_blocked_by_stock'],
  ['SHIPMENT_EXCEEDS_STOCK', 'orders.error_shipment_exceeds_stock'],
  ['SHIPMENT_EXCEEDS_REMAINING', 'orders.error_shipment_exceeds_remaining'],
  ['DUPLICATE_SHIPMENT_LINE', 'orders.error_duplicate_shipment_line'],
  ['SHIPMENT_ALREADY_INVOICED', 'orders.error_shipment_already_invoiced'],
  ['SHIPMENT_ALREADY_CANCELLED', 'orders.error_shipment_already_cancelled'],
  ['SPLIT_MUST_MATCH_SHIPPED', 'orders.error_split_not_possible'],
  ['INVALID_SPLIT_QUANTITY', 'orders.error_split_not_possible'],
  // Money.
  ['PAYMENT_AMOUNT_REQUIRED', 'orders.error_payment_amount_required'],
  ['PAYMENT_NOT_FOUND', 'orders.error_payment_not_found'],
  ['PAYMENT_INVOICE_NOT_FOUND', 'orders.error_original_invoice_not_found'],
  ['REFUND_MUST_BE_NEGATIVE', 'orders.error_refund_must_be_negative'],
  ['REFUND_INVOICE_REQUIRED', 'orders.error_refund_invoice_required'],
  ['INVOICE_NEEDS_SHIPMENT', 'orders.error_invoice_needs_shipment'],
  ['ADVANCE_HAS_NO_SHIPMENT', 'orders.error_advance_has_no_shipment'],
  ['CORRECTION_NEEDS_ORIGINAL', 'orders.error_correction_needs_original'],
  ['CORRECTION_NEEDS_KIND', 'orders.error_correction_needs_kind'],
  ['CORRECTION_REASON_REQUIRED', 'orders.error_correction_reason_required'],
  ['CORRECTION_NEEDS_CHANGE', 'orders.error_correction_needs_change'],
  ['LINE_NOT_FROZEN', 'orders.error_line_not_frozen'],
  ['ORIGINAL_INVOICE_NOT_FOUND', 'orders.error_original_invoice_not_found'],
  ['CANNOT_CORRECT_A_CORRECTION', 'orders.error_cannot_correct_a_correction'],
  ['INVOICE_ALREADY_CORRECTED', 'orders.error_invoice_already_corrected'],
  ['INVOICE_AMOUNT_AMBIGUOUS', 'orders.error_invoice_amount_ambiguous'],
  ['INVOICE_AMOUNT_REQUIRED', 'orders.error_invoice_amount_required'],
  ['SHIPMENT_CANCELLED', 'orders.error_shipment_cancelled_no_invoice'],
  ['FORBIDDEN_MANUALCOST', 'orders.error_forbidden_manual_cost'],
  ['FORBIDDEN_CORRECTION', 'orders.error_forbidden_correction'],
  ['ORDER_HAS_INVOICE', 'orders.error_order_has_invoice'],
  ['ORDER_HAS_SHIPMENT', 'orders.error_order_has_shipment'],
  ['ORDER_HAS_PAYMENT', 'orders.error_order_has_payment'],
  ['NEGATIVE_QUANTITY', 'orders.error_negative_value'],
  ['NEGATIVE_PRICE', 'orders.error_negative_value'],
  ['NEGATIVE_COST', 'orders.error_negative_value'],
  // Not found. Every one of these used to fall through to "could not save" —
  // which is the outcome contract §3 describes as the bad one: the person is told
  // that something went wrong and nothing about what.
  ['ORDER_AUDIT_ENTRY_NOT_FOUND', 'orders.error_order_audit_entry_not_found'],
  ['ORDER_FILE_NOT_FOUND', 'orders.error_order_file_not_found'],
  ['ORDER_ITEM_NOT_FOUND', 'orders.error_order_item_not_found'],
  ['ORDER_SERVICE_NOT_FOUND', 'orders.error_order_service_not_found'],
  ['ORDER_NOT_FOUND', 'orders.error_order_not_found'],
  ['CLIENT_NOT_FOUND', 'orders.error_client_not_found'],
  ['CATALOG_PRODUCT_NOT_FOUND', 'orders.error_catalog_product_not_found'],
  ['CATALOG_SERVICE_NOT_FOUND', 'orders.error_catalog_service_not_found'],
  ['ALLOCATION_LINE_NOT_FOUND', 'orders.error_allocation_line_not_found'],
  ['SHIPMENT_BATCH_NOT_FOUND', 'orders.error_shipment_batch_not_found'],
  ['SHIPMENT_HAS_NO_LINES', 'orders.error_shipment_has_no_lines'],
  ['SHIPMENT_QUANTITY_MUST_BE_POSITIVE', 'orders.error_shipment_quantity_positive'],
  ['SHIPMENT_NOT_FOUND', 'orders.error_shipment_not_found'],
  // Input the server refuses before it writes anything.
  ['ORDER_VERSION_CONFLICT', 'orders.error_version_conflict'],
  ['ALLOCATIONS_NOT_ACCEPTED', 'orders.error_allocations_not_accepted'],
  ['NUMBER_NOT_FINITE', 'orders.error_number_not_finite'],
  ['UNKNOWN_SORT_KEY', 'orders.error_unknown_sort_key'],
  ['UNKNOWN_SORT_DIRECTION', 'orders.error_unknown_sort_direction'],
  ['INVALID_PAGE', 'orders.error_invalid_page'],
  ['INVALID_DATE_FILTER', 'orders.error_invalid_date_filter'],
  // Spreading a total by hand. `BELOW_FROZEN_MINIMUM` and `NO_EDITABLE_LINES` are
  // also matched, now by equality, in the card's total preview
  // (`useOrderCard.ts:1702-1703`), so the backend has to return these exact strings —
  // §6 says so, and equality makes «exact» mean exactly that.
  ['BELOW_FROZEN_MINIMUM', 'orders.error_below_frozen_minimum'],
  ['NO_EDITABLE_LINES', 'orders.error_no_editable_lines'],
  ['ZERO_BASE_TOTAL', 'orders.error_zero_base_total'],
  ['NEGATIVE_TARGET', 'orders.error_negative_target'],
  // Returns.
  ['RETURN_HAS_NO_LINES', 'orders.error_return_has_no_lines'],
  ['RETURN_REASON_REQUIRED', 'orders.error_return_reason_required'],
  ['RETURN_QUANTITY_MUST_BE_POSITIVE', 'orders.error_return_quantity_positive'],
  ['DUPLICATE_RETURN_LINE', 'orders.error_duplicate_return_line'],
  ['RETURN_EXCEEDS_SHIPPED', 'orders.error_return_exceeds_shipped'],
  ['RETURN_BATCH_NOT_FOUND', 'orders.error_return_batch_not_found'],
  ['RETURN_SPLITS_OFFCUT', 'orders.error_return_splits_offcut'],
  ['QUANTITY_SPLITS_OFFCUT', 'orders.error_quantity_splits_offcut'],
  ['CORRECTION_EXCEEDS_ORIGINAL', 'orders.error_correction_exceeds_original'],
  ['UNKNOWN_ORDER_STATUS', 'orders.error_unknown_order_status'],
  // Обрезки, выбранные руками. Каждый отказ свой: кусок исчез, кусок чужого товара,
  // кусок уже занят — это разные события, и «не удалось сохранить» на все три говорит
  // менеджеру ровно ничего.
  ['OFFCUTS_EXCEED_QUANTITY', 'orders.error_offcuts_exceed_quantity'],
  ['OFFCUT_NOT_FOUND', 'orders.error_offcut_not_found'],
  ['OFFCUT_PRODUCT_MISMATCH', 'orders.error_offcut_product_mismatch'],
  ['OFFCUT_NOT_AVAILABLE', 'orders.error_offcut_not_available'],
  ['OFFCUT_SIZE_NOT_EXPRESSIBLE', 'orders.error_offcut_size_not_expressible'],
  // Единицы строки и выбор партии — этап 1 металлотрейдера (решения П138–П149,
  // `roo_code/plans/orders/metal-trader-stage1-plan.md`). Коды называются по §2
  // соглашений: ни один не является подстрокой другого, поэтому «партии нет» здесь
  // `BATCH_PICK_NOT_FOUND`, а не `BATCH_NOT_FOUND` — второй занят складом и целиком
  // лежит внутри `SHIPMENT_BATCH_NOT_FOUND`.
  ['UNIT_NOT_IN_CATALOG', 'orders.error_unit_not_in_catalog'],
  ['UNIT_NOT_CONVERTIBLE', 'orders.error_unit_not_convertible'],
  ['UNIT_CHANGE_AFTER_SHIPMENT', 'orders.error_unit_change_after_shipment'],
  ['QUANTITY_NOT_WHOLE', 'orders.error_quantity_not_whole'],
  ['BATCH_PICK_NOT_FOUND', 'orders.error_batch_pick_not_found'],
  ['BATCH_PRODUCT_MISMATCH', 'orders.error_batch_product_mismatch'],
  ['BATCH_PICK_EXCEEDS_FREE', 'orders.error_batch_pick_exceeds_free'],
  ['BATCH_PICKS_EXCEED_QUANTITY', 'orders.error_batch_picks_exceed_quantity'],
  // Internal invariants — a bug in the server, not something the person did. They
  // are here so the sentence is honest rather than absent; on a real server they
  // are a 500 and the code itself must not travel outwards.
  ['INVALID_LINE', 'orders.error_internal_invariant'],
  ['BATCH_PICKS_WITHOUT_MEASURE', 'orders.error_internal_invariant'],
  ['DUPLICATE_LINE_ID', 'orders.error_internal_invariant'],
  ['ALLOCATION_EXCEEDS_QUANTITY', 'orders.error_internal_invariant'],
  ['INVALID_VAT_RATE', 'orders.error_internal_invariant'],
]

/**
 * `fallback` is for callers whose failure is not a save: "could not save" on a
 * refused deletion is a message about the wrong operation.
 *
 * Правило «код берётся из поля, а не из текста» живёт в
 * [`apiErrorCode.ts`](apiErrorCode.ts) и здесь только применяется: до 2026-09-11 эта
 * функция читала `error.message` сама, то есть против настоящего сервера не находила
 * ни одного из 91 кода и все 20 её вызовов отдавали общий `fallback`. Таблица остаётся
 * здесь — коды доменные, а орders-специфичному имени не место в шести чужих доменах.
 */
export function lineEditErrorKey(error: unknown, fallback = 'orders.toast_error_save'): string {
  return errorMessageKey(error, ERROR_KEYS, fallback)
}
