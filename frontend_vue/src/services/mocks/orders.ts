import type {
  Order,
  OrderListItem,
  OrderItem,
  OrderLineAllocation,
  OrderService,
  OrderFile,
  OrderStatus,
  OrderDocumentType,
  Shipment,
  Invoice,
  Payment,
  InvoiceKind,
  PaymentPurpose,
  ShippableLine,
  WholePieceRange,
  ShipmentShortage,
  ShipmentHold,
  OrderReturn,
  OrderReturnLine,
  ReturnCondition,
  ReturnableLine,
  StatusTransitionPlan,
  SalesCrmStats,
  OrderAuditEntry,
  LineEditEnvelope,
} from '@/types/order'
import type { CostSource } from '@/types/order'
import type { ClientInvoice, ClientInvoiceSummary, ClientUnassignedPayment } from '@/types/client'
import type { Receivable } from '@/types/finance'
import type { BatchPick, StockReservation } from '@/types/warehouse'
import { ApiRequestError, type PaginatedResponse, type PaginationParams } from '@/types/api'
import {
  type PricingLine,
  calcLine,
  round2,
  rollupOrder,
  validateLine,
  paidPercent,
  outstandingAmount,
  allocateGrossTotal,
  netToGross,
  grossToNet,
  splitLine as splitPricingLine,
  applyPriceEdit,
  applyDiscountEdit,
  applyCorrection,
  applyCostCorrection,
  canEditPrice,
  formatCents,
  isCostFrozen,
  computeAvailable,
  syncLineState,
} from '@/domain/orderPricing'
import {
  invoiceBalances,
  isInvoiceWithdrawn,
  receivableDueDate,
  receivableStatus,
} from '@/domain/receivable'
import {
  baseCurrencyOf,
  batchQuantityInLineUnit,
  buildOrderItem as buildItem,
  buildOrderService as buildService,
  catalogPriceInLineUnit,
  claimsInBatchUnits,
  fifoShareInLineUnit,
  lineQuantityInBatchUnit,
  stockInLineUnit,
  toPricingLine,
  applyPricing,
  projectItem,
  projectService,
  pricingSeedFor,
  measureForProduct,
  measureForLine,
  batchFactsForPicks,
  type ProductMeasureSource,
  splitAllocations,
  batchPickShares,
  costFromAllocations,
  settleStockCost,
  weightOfLines,
  wholePieceRanges,
} from '@/services/orderLines'
import {
  applyLineEdit,
  canDeleteLine,
  deltaToOps,
  unitChangeRefusal,
  type LineEditContext,
  type LineEditDelta,
} from '@/services/orderLineEdits'

/**
 * The body of one line edit as it arrives — the edit itself plus the envelope
 * around it. Same type `ordersService` sends under the name `LineEditPayload`;
 * spelled out here rather than imported so the reference implementation of the
 * server does not depend on the client that talks to it.
 */
type LineEditPayload = LineEditDelta & LineEditEnvelope
import {
  findReservations,
  holdOnBatch,
  releaseFromLine,
  releaseFromLineOnBatches,
  releaseLine,
  releaseOrder,
  reservedForLine,
  reservedForLineOnBatch,
  reservedForLineOnOffcut,
  reservedOn,
  reservedOnOffcut,
} from './reservations'
import { mockGetClients, registerClientOrderLookup } from './clients'
import { shiftDemoDate } from './demoClock'
import { mockGetSettings } from './settings'
import { STORE as PRODUCTS_STORE, registerProductSalesLookup } from './products'
import { compareDocumentNumbers } from '@/services/documentNumbers'
import {
  batchById,
  batchesForProduct,
  clearShortages,
  mockFifoAllocation,
  mockGetBatchOffers,
  mockGetMovementsFor,
  mockOffcutAllocations,
  recordShortage,
  registerOffcutClaimLookup,
  shelvedOffcut,
  writeMovement,
} from './warehouse'
import { allServices, serviceById } from './services'
import {
  notifyOrderStatusChanged,
  notifyPaymentReceived,
  notifyWarehouseReady,
  seedQuietly,
} from './notifications'
import {
  convertibleUnits,
  priceAnchoredToUom,
  priceIn,
  toWarehouseQuantity,
  wholeInPieces,
} from '@/domain/measure'
import type { LineMeasure } from '@/domain/measure'
import { roundQuantity } from '@/domain/quantity'
import { countsAsSale, isActive, isOrderStatus } from '@/domain/orderStatus'
import { orderLineUnit, uomIdFromOrderLineUnit } from '@/domain/uom'
import type { AuditSource } from '@/types/audit'

interface StoreOrder extends Order {
  /**
   * Always a number in the store, even though the wire type calls it optional —
   * absent there means "the client never read one", which is a statement only a
   * request can make.
   */
  version: number
  _nextLineSeq: number
  _nextServiceSeq: number
  _nextShipmentSeq: number
  _nextReturnSeq: number
  _nextInvoiceSeq: number
  _nextPaymentSeq: number
  /**
   * Numbers the history entries. Counts entries ever written, not entries held:
   * a counter derived from `auditLog.length` would hand a deleted entry's name
   * to the next one written, and a deletion aimed at the first would land on the
   * second (§2, the ids are unique inside the order).
   */
  _nextAuditSeq: number
  /** Scenario setup: a payment sized as a share of the total, known only after the rollup. */
  _pendingAdvanceShare?: number
  /** Scenario setup: issue an invoice for this shipment once the prices are projected. */
  _pendingInvoiceForShipment?: string
  /**
   * Scenario setup: shipments to create for real once the store exists.
   *
   * A shipment object pushed straight onto the order would say the goods left
   * while the shelf still held them — the demo would contradict the one rule the
   * warehouse runs on.
   */
  _pendingShipments?: Array<{
    lines: Array<{ lineId: string; quantity: number }>
    carrier?: string | null
    vehicle?: string | null
    shippedAt?: string
  }>
}

function orderPricingLines(order: StoreOrder): PricingLine[] {
  return [...order.items, ...order.services].map(toPricingLine)
}

/**
 * Single place where an order's derived numbers are produced. Everything here is
 * computed — nothing is trusted from the caller.
 */
function recalcOrder(order: StoreOrder): void {
  order.items.forEach(projectItem)
  order.services.forEach(projectService)

  const lines = orderPricingLines(order)
  // Bad data fails at the door instead of quietly becoming wrong money.
  lines.forEach(validateLine)

  // Lines are addressed by id (allocation, shipments, invoices), so a duplicate
  // would quietly send money or goods to the wrong place.
  const ids = new Set<string>()
  for (const line of lines) {
    if (ids.has(line.id)) throw refuse(`DUPLICATE_LINE_ID: ${line.id}`)
    ids.add(line.id)
  }

  // A breakdown can cover less than the line (a shortage priced as an estimate)
  // but never more — that would write off stock the order never asked for.
  //
  // Обе стороны округляются ОДНИМ правилом, и это правило — складское
  // (`roundQuantity`, шесть знаков, `domain/quantity.ts`). Раньше слева стоял
  // `round2`, а справа сырое количество, и сравнение рубля с копейкой отклоняло
  // честную строку: 0,10656 т раскладки превращались в 0,11 и «превышали»
  // ровно те же 0,10656 т строки. На штуках и килограммах это не всплывало —
  // там два знака и есть вся точность, — а строка в тоннах (0,888 кг/м × 120 м)
  // не сохранялась вовсе. Копейка здесь не мера металла: 0,01 т — это десять
  // килограммов. Та же правка и по той же причине уже стоит у соседа на этой
  // стороне границы — `syncShortages` считает недостачу `roundQuantity`.
  for (const item of order.items) {
    const allocated = roundQuantity(item.allocations.reduce((sum, a) => sum + a.quantity, 0))
    if (allocated > roundQuantity(item.quantity)) {
      throw refuse(`ALLOCATION_EXCEEDS_QUANTITY: ${item.id}`)
    }
  }

  const totals = rollupOrder(lines, order.vatMode, order.vatPercent)
  order.totalCost = totals.totalCost
  order.totalAmount = totals.totalNet
  order.totalVat = totals.totalVat
  order.totalWithVat = totals.totalGross
  order.actualMarginPercent = totals.actualMarginPercent
  order.effectiveDiscountPercent = totals.effectiveDiscountPercent

  const amounts = order.payments.map((p) => p.amount)
  order.paidAmount = round2(amounts.reduce((sum, a) => sum + a, 0))
  order.paidPercent = paidPercent(order.totalWithVat, amounts)
  order.outstandingAmount = outstandingAmount(order.totalWithVat, amounts)

  // Вес заказа — производное (Р10), ровно как `totalAmount` и `totalVat` выше:
  // сумма весов тех строк, чья мера знает килограммы. Считает его общая
  // `weightOfLines` — та же, что зовут карточка и страница создания (Л5).
  // Услуга веса не имеет — у неё нет ни меры, ни складской единицы. Строка,
  // чья мера килограммов не знает, в сумму не входит и нулём не подставляется;
  // сколько таких строк, спрашивают у той же функции там, где это показывают.
  order.totalWeight = weightOfLines(order.items).kg
}

/**
 * Share of the order that has left the warehouse, measured in money.
 *
 * Quantities cannot be summed across lines — pieces, tonnes and metres are not
 * the same thing, and adding them gives a number that means nothing. Money is
 * the one unit every line shares.
 */
function shippedPercentOf(order: StoreOrder): number {
  const ordered = order.items.reduce((sum, i) => sum + i.quantity * i.unitPrice, 0)
  if (ordered <= 0) return 0
  const shipped = order.items.reduce((sum, i) => sum + i.shippedQuantity * i.unitPrice, 0)
  return round2((shipped / ordered) * 100)
}

// ─── Reservations ───────────────────────────────────────────────────────────
// The store itself lives in `./reservations` — the warehouse has to subtract
// reservations to show what is available, and neither module can import the other.

export function mockGetReservations(filter?: {
  orderId?: string
  batchId?: string
  lineId?: string
}): StockReservation[] {
  if (filter?.orderId !== undefined && !STORE.some((o) => o.id === filter.orderId)) {
    throw refuse('ORDER_NOT_FOUND')
  }
  return findReservations(filter).map((r) => ({ ...r }))
}

/** What every order has promised itself out of this batch. */
export function mockReservedQuantity(batchId: string): number {
  return reservedOn(batchId)
}

// ── Product catalog for generating realistic line items ────────────────────
interface ProductSpec {
  id: string
  name: string
  unit: string
  price: number
}

/**
 * Mulberry32 — a simple seeded PRNG that produces deterministic output
 * for the same seed value.
 */
function mulberry32(seed: number): () => number {
  return function () {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Quantity for a generated line.
 *
 * Ordering more than the shelf holds is NOT a lie — that is ordinary trade, and the
 * deficit report exists for it. The lie was the seeded shipment claiming to have
 * moved goods nobody had, and that is fixed where shipments are created: every one
 * of them now goes through the write-off and takes only what is there.
 *
 * What is left is a question of proportion. Forty-odd generated orders drawing on
 * the same batches at 10–500 units each empty the warehouse the demo exists to
 * show, and then nothing can be shipped, reserved or costed off a batch anywhere.
 * So the FILLER orders take a slice of what is really on the shelf.
 *
 * The nine hand-built scenarios take the same slice, and they especially need to:
 * each one is a story about goods moving — a truck that took part of a line, two
 * trucks against one order — and a scenario whose quantities the shelf cannot back
 * simply does not happen. They used to be exempt so that one order came to a
 * figure quoted in the plans; the figure is not worth a demo that cannot ship.
 */
function generatedQuantity(prod: ProductSpec, rng: () => number): number {
  const fractional = prod.unit === 'kg' || prod.unit === 'm'
  const invented = fractional
    ? Math.round((10 + rng() * 490) * 10) / 10
    : 1 + Math.floor(rng() * 50)
  const round = (value: number) =>
    fractional ? Math.max(0.1, Math.round(value * 10) / 10) : Math.max(1, Math.floor(value))

  // Sized by money as well as by the shelf. A quantity drawn from 1–50 without
  // looking at the price put forty overhead cranes at 185 000 apiece on one order
  // and reported it as a two-million-euro sale; nobody places that order, and a
  // demo that says otherwise teaches the reader to distrust the figures.
  const affordable = prod.price > 0 ? Math.max(1, Math.floor(LINE_BUDGET / prod.price)) : invented
  const wanted = Math.min(invented, affordable)

  const onShelf = batchesForProduct(prod.id).reduce((sum, b) => sum + b.quantityRemaining, 0)
  if (onShelf <= 0) return round(wanted)
  return round(Math.min(wanted, onShelf * (0.02 + rng() * 0.08)))
}

/** Roughly what one generated line is worth. Demo proportion, nothing more. */
const LINE_BUDGET = 25000

/**
 * Номер партии для доли, которую вернул FIFO (Р9, К4).
 *
 * Доля FIFO знает только `batchId` — номер живёт в складской записи, и спросить
 * её может лишь тот, у кого склад есть: сервер. Поэтому номер кладётся в долю
 * здесь, на выходе очереди, а не ищется потом в карточке, где склада нет.
 *
 * `null` — у доли, которая партии не называет: доля обрезка (`offcutId`) ушла с
 * полки отдельно от партии, а партия, которой на полке больше нет, имени строке
 * дать не может. Это та же развилка, что у `offcutAllocation` в
 * `services/orderLines.ts`, и выдумывать номер ни одна из сторон не вправе.
 */
function allocationBatchNumber(allocation: { batchId: string | null }): string | null {
  if (!allocation.batchId) return null
  return batchById(allocation.batchId)?.batchNumber ?? null
}

/**
 * The products the demo trades in — read from the catalogue, not copied.
 *
 * The copy that used to sit here listed thirty products with their own names and
 * their own prices, and the ids meant different things in the two lists: prod-007
 * was "Rebar 12mm" at 0,85 here and "Angle Grinder 125mm" at 89,00 in the
 * catalogue. Lines were priced from this list and costed from the warehouse, and
 * the two had never heard of each other — which is where margins of −91% and
 * +2 106% came from, and why one demo line in six was sold below cost.
 */
function catalogueProducts(): ProductSpec[] {
  const conversions = mockGetSettings().conversions
  return PRODUCTS_STORE.filter((p) => p.price != null && p.price > 0).map((p) => {
    // 'uom-pcs' → 'pcs'; the table and the pickers label units by this code.
    const unit = orderLineUnit(p.saleUomId ?? p.warehouseUomId)
    const lineUomId = uomIdFromOrderLineUnit(unit)
    const catalogue = p.price as number
    // Каталожная цена названа за ЕДИНИЦУ ЦЕНЫ товара (`priceUomId`) — у арматуры
    // за тонну, у листа за килограмм, — а строка заказа держит деньги за ОДНУ
    // свою единицу (Р1). Перевод делает `catalogPriceInLineUnit` из
    // `services/orderLines` — та же функция, что зовёт модалка добавления:
    // она и есть одно место на проект.
    //
    // Считает она `priceIn` домена на том же снимке меры, что снимает строке
    // `measureForProduct`: своё деление на `weightPerWarehouseUnitKg` отвечало бы
    // на вопрос про вес ЦЕЛОГО хлыста, а не одной единицы продажи, и у арматуры
    // с хлыстом 12 м разошлось бы с мерой ровно в двенадцать раз.
    const inLineUnit = catalogPriceInLineUnit(
      catalogue,
      p.priceUomId ?? null,
      lineUomId,
      measureForProduct(p, conversions),
    )
    return {
      id: p.id,
      name: p.name.en,
      unit,
      // `catalogPriceInLineUnit` возвращает число всегда (пути перевода нет —
      // отдаёт каталожное), поэтому второго `?? catalogue` здесь не нужно:
      // это была бы вторая проверка того же ответа.
      price: inLineUnit,
    }
  })
}

const PRODUCTS: ProductSpec[] = catalogueProducts()

/**
 * The service catalogue, read live — see `serviceById`.
 *
 * There is no copy of it here on purpose. The copy that used to live in this file
 * knew five services and fell back to the first of them for anything else, so a
 * service created later came into an order under someone else's name and someone
 * else's cost, and a cost corrected in the services page never arrived at all.
 */
/**
 * The language the catalogue is kept in, and the only one the server writes in.
 *
 * `productName` and `serviceName` on a line are a snapshot: what this thing was
 * called at the moment it entered the order, kept so a later rename of the
 * catalogue cannot rewrite a document that has already gone out. A snapshot has
 * to be one thing, and it was three — the server read `flexiron_lang` out of the
 * browser and wrote whichever language the admin who typed happened to be
 * reading, so one product sat in one order twice, as "Электроды ESAB OK 48.00
 * 4мм" and as "ESAB OK 48.00 Elektrodai 4mm", forever (contract §4.2).
 *
 * It is also code a backend cannot run: a server has no `localStorage` and no
 * reader, so there is no language there to pick up. The choice belongs to the
 * catalogue, is made once, and the reader's language is applied where reading
 * happens — in the interface, off the catalogue, and never onto the record.
 */
const CATALOGUE_LANGUAGE = 'en' as const

function serviceEntry(id: string): { name: string; cost: number; price: number } {
  const svc = serviceById(id)
  // Named so it is not a substring of `ORDER_SERVICE_NOT_FOUND`: the frontend
  // matches error codes by substring (§6), so "the service is not in the
  // catalogue" and "this order has no such service line" would read as one.
  if (!svc) throw refuse('CATALOG_SERVICE_NOT_FOUND')
  return {
    name: svc.name[CATALOGUE_LANGUAGE],
    cost: svc.costPrice,
    price: svc.sellingPrice,
  }
}

// ── Generate 100 realistic orders (deterministic — same seed = same data) ────
const TOTAL_ORDERS = 100

function generateOrders(): StoreOrder[] {
  const clients = mockGetClients()
  // Настройки читаются один раз на весь прогон: справочник пересчётов у всех строк
  // один и тот же, и клон на строку был бы сотней копий одного ответа.
  const settings = mockGetSettings()
  const orders: StoreOrder[] = []
  const allStatuses: OrderStatus[] = [
    'new',
    'confirmed',
    'picking',
    'packing',
    'shipped',
    'delivered',
    'paid',
    'cancelled',
  ]
  const statusWeights = [0.08, 0.1, 0.1, 0.08, 0.2, 0.28, 0.08, 0.08]

  for (let i = 0; i < TOTAL_ORDERS; i++) {
    const seq = String(i + 1).padStart(3, '0')
    const client = clients[i % clients.length]!
    const docType: OrderDocumentType = i % 2 === 0 ? 'local' : 'export'

    // Seeded PRNG — every order index always produces the same "random" values
    const rng = mulberry32(i * 9973 + 1)

    // Weighted random status
    const totalW = statusWeights.reduce((s, w) => s + w, 0)
    let r = rng() * totalW
    let statusIdx = 0
    for (let si = 0; si < statusWeights.length; si++) {
      r -= statusWeights[si]!
      if (r <= 0) {
        statusIdx = si
        break
      }
    }
    const status = allStatuses[statusIdx]!

    // 1–4 line items
    const itemCount = 1 + Math.floor(rng() * 4)
    const usedIds = new Set<string>()
    const items: OrderItem[] = []
    for (let j = 0; j < itemCount; j++) {
      let prod = PRODUCTS[Math.floor(rng() * PRODUCTS.length)]!
      let attempts = 0
      while (usedIds.has(prod.id) && attempts < 30) {
        prod = PRODUCTS[Math.floor(rng() * PRODUCTS.length)]!
        attempts++
      }
      usedIds.add(prod.id)

      const fullProd = PRODUCTS_STORE.find((p) => p.id === prod.id)
      // The first nine are the hand-built scenarios — see `applyScenario`.
      const qty = generatedQuantity(prod, rng)
      const discount = rng() < 0.15 ? Math.round(rng() * 15) : 0
      const costRatio = 0.6 + rng() * 0.25 // 60–85% of selling price
      // Costed off the warehouse, oldest batches first — and carrying the
      // breakdown, because a line with no batches behind it cannot ship, and a
      // cost of "catalogue price × a ratio" is exactly the invented number the
      // model refuses. A product the warehouse does not stock keeps the seeded
      // figure and says it is an estimate.
      const fifo = mockFifoAllocation(prod.id, qty)
      const fromStock = fifo.weightedUnitCost > 0
      // Partial coverage is kept, not discarded: the warehouse rarely holds a
      // whole order, and the part it does hold has real batches behind it and can
      // really be shipped. Only the gap is an estimate.
      const unitCost = fromStock
        ? round2(fifo.weightedUnitCost)
        : Math.round(prod.price * costRatio * 100) / 100

      // The price stays the catalogue price; the margin is whatever gets there
      // from the real cost.
      items.push(
        buildItem({
          id: `oi-${i * 20 + j}`,
          lineNumber: j + 1,
          productId: prod.id,
          productName: fullProd ? fullProd.name[CATALOGUE_LANGUAGE] : prod.name,
          quantity: qty,
          unit: prod.unit,
          unitCost,
          costSource: fifo.shortageQuantity > 0 || !fromStock ? 'estimate' : 'stock',
          allocations: fromStock
            ? fifo.allocations.map((a) => ({
                batchId: a.batchId,
                // Номер — у складской записи той же партии, по которой FIFO и
                // прошёл: `allocationBatchNumber` спрашивает её один раз на доле.
                batchNumber: allocationBatchNumber(a),
                offcutId: a.offcutId,
                quantity: a.quantity,
                unitCost: a.unitCost,
                currency: a.currency,
                source: a.source,
                // FIFO ничего не выбирает руками: он обходит полку по дате (Р9).
                pinned: false,
              }))
            : undefined,
          ...pricingSeedFor(unitCost, prod.price),
          discountPercent: discount,
          receivedCurrency: baseCurrencyOf(settings),
          // Снимок меры товара (Р3) — той же функцией, что и у строки, добавленной
          // через эндпоинт: демо-заказ не вправе утверждать, что мера его строки
          // неизвестна, когда товар её знает (Л4).
          measure: fullProd ? measureForProduct(fullProd, settings.conversions) : null,
          // Якорь цены (Р1) — тем же правилом, что у `mockAddOrderItem`:
          // `product.priceUomId ?? null`, и ничем больше. Без него демо не
          // показало бы ни одной цены, названной за тонну или килограмм, хотя
          // шесть товаров каталога названы именно так.
          priceUomId: fullProd ? (fullProd.priceUomId ?? null) : null,
        }),
      )
    }

    // 0–1 services (30% chance)
    const services: OrderService[] = []
    const catalogue = allServices()
    if (rng() < 0.3 && catalogue.length > 0) {
      const picked = catalogue[Math.floor(rng() * catalogue.length)]!
      const svc = serviceEntry(picked.id)
      services.push(
        buildService({
          id: `os-${i * 10}`,
          serviceId: picked.id,
          serviceName: svc.name,
          quantity: 1,
          unitCost: svc.cost,
          ...pricingSeedFor(svc.cost, svc.price),
        }),
      )
    }

    // Заготовка поля: вес выводит `recalcOrder` ниже, из мер строк (Р10).
    const totalWeight = 0

    // Half a year of trading, ending on the day the demo is opened — see
    // `demoClock`. Written as a fixed calendar it went stale on its own, and a
    // dashboard whose month-to-date numbers are permanently zero teaches the
    // reader that the numbers are broken.
    const dayOffset = Math.floor((i / TOTAL_ORDERS) * 180)
    const orderDate = shiftDemoDate(
      new Date(2026, 0, 1 + dayOffset, 8 + Math.floor(rng() * 10), Math.floor(rng() * 60)),
    )
    const createdAt = orderDate.toISOString()

    const updatedOffset =
      status === 'delivered' || status === 'shipped'
        ? dayOffset + 1 + Math.floor(rng() * 5)
        : dayOffset
    const updatedDate = shiftDemoDate(
      new Date(
        2026,
        0,
        1 + Math.min(updatedOffset, 180),
        8 + Math.floor(rng() * 10),
        Math.floor(rng() * 60),
      ),
    )
    const updatedAt = updatedDate.toISOString()

    // Written the way the endpoints write it: an id of its own on every entry,
    // and the same full ISO-8601 stamp the order's own dates carry — the demo
    // store is held to the rules the API is held to, or it is not a demo of it.
    const auditLog: OrderAuditEntry[] = [
      {
        id: 'au-1',
        timestamp: createdAt,
        user: { ru: 'Система', en: 'System', lt: 'Sistema' },
        userInitials: 'SY',
        property: { ru: 'Заказ создан', en: 'Order created', lt: 'Užsakymas sukurtas' },
        oldValue: '',
        newValue: `ORD-2026-${seq}`,
        sensitive: null,
      },
    ]
    if (status !== 'new') {
      auditLog.push({
        id: 'au-2',
        timestamp: updatedAt,
        user: { ru: 'Иван Н.', en: 'Ivan N.', lt: 'Ivan N.' },
        userInitials: 'IN',
        property: { ru: 'Статус', en: 'Status', lt: 'Būsena' },
        oldValue: 'new',
        newValue: status,
        sensitive: null,
      })
    }

    const notesPool: Array<string | null> = [
      null,
      null,
      null,
      null,
      'Urgent — priority processing',
      'Export documentation required',
      'Delivery to construction site required',
      'Quality certificate needed',
      'Weekend delivery requested',
      'Partial delivery allowed',
      'Consolidate with next week order',
      null,
      null,
      null,
    ]
    const note = notesPool[Math.floor(rng() * notesPool.length)]!

    const order: StoreOrder = {
      id: `ORD-${seq}`,
      orderNumber: `ORD-2026-${seq}`,
      clientId: client.id,
      clientName: client.name,
      clientVatCode: client.vatCode,
      clientAddress: client.address,
      clientPaymentTermsDays: client.paymentTermsDays,
      documentType: docType,
      status,
      items,
      services,
      defaultMarginPercent: mockGetSettings().constants.defaultMargin,
      defaultDiscountPercent: 0,
      vatMode: 'standard',
      vatPercent: 21,
      currency: 'EUR',
      totalCost: 0,
      totalAmount: 0,
      totalVat: 0,
      totalWithVat: 0,
      actualMarginPercent: 0,
      effectiveDiscountPercent: 0,
      paidAmount: 0,
      paidPercent: 0,
      outstandingAmount: 0,
      totalWeight,
      shipments: [],
      returns: [],
      invoices: [],
      payments: [],
      notes: note,
      documents: [],
      files: [],
      auditLog,
      createdAt,
      updatedAt,
      // Where every order starts. The generator writes to it below through the
      // ordinary paths, so a freshly generated order does not claim to be
      // untouched.
      version: 1,
      _nextLineSeq: items.length + 1,
      _nextServiceSeq: services.length + 1,
      _nextShipmentSeq: 1,
      _nextReturnSeq: 1,
      _nextInvoiceSeq: 1,
      _nextPaymentSeq: 1,
      _nextAuditSeq: auditLog.length + 1,
    }

    applyScenario(order, i)
    if (i >= 9) makeStatusConsistent(order)
    recalcOrder(order)
    // Payments and invoices are sized from the total, so they need a second pass.
    resolvePendingScenario(order)
    recalcOrder(order)
    // Only now are the real amounts known, so the status can follow the facts.
    if (i < 9) order.status = statusFromFacts(order)
    orders.push(order)
  }

  return orders
}

/**
 * The first orders get fixed, hand-built situations so every case in the model
 * can be opened by number. The store lives in memory and resets on reload, so
 * building these by hand each time is not an option.
 */
const SCENARIOS: Record<number, string> = {
  0: 'plain — nothing edited',
  1: 'order-wide discount of 5%',
  2: 'manual price on the first line only',
  3: 'partially shipped: 6 of 10 gone',
  4: '25% advance paid',
  5: 'paid in full',
  6: 'manual cost with a reason',
  7: 'export — VAT 0%',
  8: 'two shipments, an invoice and a part payment',
  // ORD-100 — built after the store exists, through the endpoints. See
  // `buildShowcaseOrder`: this entry only gives it a name in the scenario list.
  99: 'the full picture — every state the module can show',
}

export function mockOrderScenarios(): Array<{ id: string; scenario: string }> {
  return Object.entries(SCENARIOS).map(([index, scenario]) => ({
    id: `ORD-${String(Number(index) + 1).padStart(3, '0')}`,
    scenario,
  }))
}

/**
 * Backs a randomly chosen status with facts.
 *
 * 'shipped' and 'delivered' are statements about goods, so they need a shipment
 * — otherwise the list shows "Delivered" next to "0% shipped" and nobody trusts
 * the data again. 'paid' is a statement about money only: paying in full before
 * anything leaves the warehouse is an ordinary prepayment, not a contradiction.
 */
function makeStatusConsistent(order: StoreOrder): void {
  if (!order.items.length) return

  if (order.status === 'shipped' || order.status === 'delivered') {
    // RECORDED, not performed — the same mechanism the hand-built scenarios use.
    // A shipment object pushed straight onto the order says the goods left while
    // the shelf still holds them, and the demo then contradicts the one rule the
    // warehouse runs on. What the shelf cannot back simply does not go, and the
    // status follows the facts afterwards: a demo warehouse holding 5 units cannot
    // send 1500, and pretending otherwise is the falsehood, not the empty truck.
    order._pendingShipments = [
      {
        lines: order.items.map((i) => ({ lineId: i.id, quantity: i.quantity })),
        carrier: 'Own transport',
        shippedAt: order.updatedAt,
      },
    ]
  }

  if (order.status === 'paid') {
    order.payments.push({
      id: `${order.id}-PAY-1`,
      orderId: order.id,
      amount: 0,
      paidAt: order.updatedAt,
      purpose: 'balance',
      invoiceId: null,
      note: null,
    })
    order._nextPaymentSeq = 2
    order._pendingAdvanceShare = 1
  }
}

/**
 * The other direction, for the hand-built scenarios: their facts are the point,
 * so the status follows them instead of the other way round.
 */
function statusFromFacts(order: StoreOrder): OrderStatus {
  if (order.status === 'cancelled') return 'cancelled'
  // Paid in full outranks the rest: a fully prepaid order that has not shipped
  // yet is still a paid order.
  if (order.paidPercent >= 100) return 'paid'

  const shipped = order.items.reduce((sum, i) => sum + i.shippedQuantity, 0)
  const ordered = order.items.reduce((sum, i) => sum + i.quantity, 0)

  if (shipped <= 0) return order.payments.length > 0 ? 'confirmed' : 'new'
  if (shipped < ordered) return 'shipped'
  return 'delivered'
}

function resolvePendingScenario(order: StoreOrder): void {
  const share = order._pendingAdvanceShare
  if (share !== undefined) {
    const amount = round2(order.totalWithVat * share)
    order.payments.forEach((p) => {
      if (p.amount === 0) p.amount = amount
    })
    delete order._pendingAdvanceShare
  }

  issuePendingInvoice(order)
}

/**
 * Даёт предоплате документ — там, где заказу предстоит документы иметь.
 *
 * Деньги, не названные ни на одном счёте, ничей долг не закрывают (это правило
 * модели, а не упрощение мока), и на заказе БЕЗ документов спорить не о чем:
 * реестру «Входящих» нечего показать, расходиться не с чем. А вот на заказе с
 * документами такая предоплата ровно та болезнь, ради которой заведён пункт 13:
 * ORD-2026-009 получил 22 256,26, и карточка показывала их полученными, пока
 * реестр рядом рисовал по его же счёту красную пилюлю «Просрочен» и «оплачено
 * 0.00». Клиент платит вперёд по проформе — она здесь и выписывается, а платёж
 * называет её, как это сделано в собранном руками ORD-2026-100.
 */
function issueProformaForPrepayment(order: StoreOrder): void {
  if (!order._pendingInvoiceForShipment) return
  const unnamed = order.payments.filter((p) => p.invoiceId === null && p.amount > 0)
  const amount = round2(unnamed.reduce((sum, p) => round2(sum + p.amount), 0))
  if (amount <= 0) return

  // Через тот же путь, которым проформу выписывает администратор.
  mockCreateInvoice(order.id, { kind: 'advance', amountGross: amount })
  const proforma = order.invoices[order.invoices.length - 1]
  if (!proforma) return
  // Документ старше денег: сначала счёт, потом оплата по нему.
  proforma.issuedAt = order.createdAt
  unnamed.forEach((p) => {
    p.invoiceId = proforma.id
  })
}

/**
 * Issues the scenario's invoice for its first real shipment.
 *
 * Split out because an invoice is issued FOR a shipment, and the seeded shipments
 * only become real once the store exists — until then there is nothing to invoice.
 */
function issuePendingInvoice(order: StoreOrder): void {
  if (!order._pendingInvoiceForShipment) return
  const shipment = order.shipments[0]
  if (!shipment) return
  // Through the same path an admin's invoice takes. Pushing the record directly
  // would skip the freeze it puts on the lines it covers, and the demo would show
  // a freely editable line against a document the client is holding — the same
  // trap the seeded shipments fell into before they were made real.
  mockCreateInvoice(order.id, { kind: 'regular', shipmentId: shipment.id })
  const issued = order.invoices[order.invoices.length - 1]
  // Dated with the delivery, not with page load: the panel sorts by this.
  if (issued) issued.issuedAt = shipment.shippedAt
  delete order._pendingInvoiceForShipment
}

function applyScenario(order: StoreOrder, index: number): void {
  const first = order.items[0]
  if (!first) return

  switch (index) {
    // ORD-001 — plain order, nothing edited. Left as generated.
    case 0:
      order.items.forEach((i) => {
        i.discountPercent = 0
      })
      return

    // ORD-002 — one discount agreed for the whole order.
    case 1:
      order.defaultDiscountPercent = 5
      order.items.forEach((i) => applyPricing(i, applyDiscountEdit(toPricingLine(i), 5)))
      order.services.forEach((s) => applyPricing(s, applyDiscountEdit(toPricingLine(s), 5)))
      return

    // ORD-003 — the admin typed a price on the first line only.
    case 2:
      applyPricing(first, applyPriceEdit(toPricingLine(first), round2(first.unitCost * 1.1)))
      return

    // ORD-004 — the first truck took part of the first line.
    case 3: {
      const shippedQty = round2(first.quantity * 0.6)
      if (shippedQty <= 0 || shippedQty >= first.quantity) return
      // Recorded, not performed: a seeded shipment object would say goods left
      // while the shelf still held them, and a shipment is the only thing that
      // moves the warehouse. The real one is created once the store exists.
      order._pendingShipments = [
        {
          lines: [{ lineId: first.id, quantity: shippedQty }],
          carrier: 'Own transport',
          vehicle: 'ABC-123',
          shippedAt: order.updatedAt,
        },
      ]
      order.status = 'shipped'
      return
    }

    // ORD-005 — a quarter paid up front. The percentage is never stored.
    case 4:
      order.payments.push({
        id: `${order.id}-PAY-1`,
        orderId: order.id,
        amount: 0, // filled in below, once the total is known
        paidAt: order.createdAt,
        purpose: 'advance',
        invoiceId: null,
        note: 'Advance 25%',
      })
      order._nextPaymentSeq = 2
      // The total is not computed yet, so the amount is set after the rollup.
      order._pendingAdvanceShare = 0.25
      return

    // ORD-006 — paid in full.
    case 5:
      order.status = 'paid'
      order.payments.push({
        id: `${order.id}-PAY-1`,
        orderId: order.id,
        amount: 0,
        paidAt: order.updatedAt,
        purpose: 'balance',
        invoiceId: null,
        note: 'Paid in full',
      })
      order._nextPaymentSeq = 2
      order._pendingAdvanceShare = 1
      return

    // ORD-007 — the batch was not booked in yet, so the cost was typed by hand.
    //
    // Through the very edit `PATCH /items/:id` runs, not by assignment: a cost
    // written straight onto the line leaves the price behind on the old figure,
    // and the demo then shows a line whose stated margin does not produce its own
    // price. Scenario data is held to the model like everything else — one rule,
    // one path, here as well.
    case 6:
      applyLineEdit(
        first,
        {
          field: 'unitCost',
          value: round2(first.unitCost * 1.08),
          reason: 'Batch not booked in — supplier invoice price used',
        },
        { defaultDiscountPercent: order.defaultDiscountPercent },
      )
      // Nothing was booked in, so there is no batch breakdown behind this cost.
      first.allocations = []
      return

    // ORD-008 — export, zero-rated.
    case 7:
      order.documentType = 'export'
      order.vatMode = 'export_zero'
      return

    // ORD-009 — the full story: two trucks, an invoice, a part payment.
    case 8: {
      // Chosen by what the shelf can back, not by position: this scenario is a
      // story about two trucks, and a line the warehouse has never stocked cannot
      // be on either of them. Picked blindly, it put an overhead crane nobody
      // holds on the second truck and the scenario quietly became a one-truck one.
      const canShip = order.items.filter((i) => i.allocations.length > 0)
      if (canShip.length === 0) return
      if (canShip.length < 2) {
        const template = canShip[0]!
        const quantity = 4
        const fifo = mockFifoAllocation(template.productId, quantity)
        if (fifo.allocations.length === 0) return
        const templateProduct = PRODUCTS_STORE.find((p) => p.id === template.productId)
        const extra = buildItem({
          id: `${order.id}-oi-extra`,
          lineNumber: order.items.length + 1,
          productId: template.productId,
          productName: template.productName,
          quantity,
          unit: template.unit,
          unitCost: round2(fifo.weightedUnitCost),
          marginPercent: template.marginPercent,
          receivedCurrency: template.receivedCurrency,
          measure: templateProduct
            ? measureForProduct(templateProduct, mockGetSettings().conversions)
            : null,
          // Тем же правилом, что у `mockAddOrderItem` и у строк сида выше:
          // добавочная строка второго грузовика — та же строка того же товара,
          // и якорь цены у неё не вправе отличаться от соседней по заказу.
          priceUomId: templateProduct ? (templateProduct.priceUomId ?? null) : null,
          allocations: fifo.allocations.map((a) => ({
            batchId: a.batchId,
            batchNumber: allocationBatchNumber(a),
            offcutId: a.offcutId,
            quantity: a.quantity,
            unitCost: a.unitCost,
            currency: a.currency,
            source: a.source,
            // Вторая дорога к FIFO — та же отметка, что у первой: сценарий не
            // выбирал партию глазами, её выбрала очередь.
            pinned: false,
          })),
        })
        order.items.push(extra)
        canShip.push(extra)
        order._nextLineSeq = order.items.length + 1
      }
      const [lineA, lineB] = [canShip[0]!, canShip[1]!]
      // Nothing is marked as invoiced here: the invoice below does that, and only
      // if its truck really goes. A flag set by hand would claim a document the
      // scenario failed to issue.
      order.status = 'shipped'
      // Two trucks, created for real once the store exists — see `_pendingShipments`.
      order._pendingShipments = [
        {
          lines: [{ lineId: lineA.id, quantity: lineA.quantity }],
          carrier: 'Own transport',
          vehicle: 'ABC-123',
          shippedAt: order.createdAt,
        },
        {
          lines: [{ lineId: lineB.id, quantity: round2(lineB.quantity / 2) }],
          carrier: 'Hired carrier',
          vehicle: 'XYZ-987',
          shippedAt: order.updatedAt,
        },
      ]
      order.payments.push({
        id: `${order.id}-PAY-1`,
        orderId: order.id,
        amount: 0,
        paidAt: order.updatedAt,
        purpose: 'advance',
        invoiceId: null,
        note: 'Part payment',
      })
      order._nextPaymentSeq = 2
      order._pendingAdvanceShare = 0.4
      order._pendingInvoiceForShipment = `${order.id}-SHP-1`
      return
    }

    default:
      return
  }
}

const STORE: StoreOrder[] = generateOrders()

/**
 * Turns the scenarios' intended shipments into real ones.
 *
 * Runs after the store exists, because a shipment goes through the same code an
 * admin's does — that is the point. Seeding a shipment object directly would put
 * "shipped" on the order while the warehouse still held the goods, and the demo
 * would contradict the rule the whole warehouse runs on.
 *
 * A shipment the shelf cannot back is skipped rather than thrown: this runs while
 * the module is loading, and a demo order that is one truck short beats an
 * application that will not start.
 */
function createScenarioShipments(): void {
  for (const order of STORE) {
    const pending = order._pendingShipments
    if (!pending) continue
    delete order._pendingShipments
    for (const shipment of pending) {
      // Cut to what the shelf can actually back. Demo data is written against
      // quantities somebody made up; the warehouse is the one that decides.
      const shippable = new Map(
        mockPlanOrderShipment(order.id).map((line) => [line.lineId, line.shippable]),
      )
      const lines = shipment.lines
        .map((line) => ({
          lineId: line.lineId,
          quantity: round2(Math.min(line.quantity, shippable.get(line.lineId) ?? 0)),
        }))
        .filter((line) => line.quantity > 0)
      if (lines.length === 0) continue
      try {
        mockCreateShipment(order.id, { ...shipment, lines })
      } catch {
        // The shelf moved under us; this seeded truck simply does not go.
      }
    }
    // Only now is there a shipment to invoice — and the prepayment that came in
    // before it needs a document of its own, or the order's own money is money the
    // incoming registry cannot see.
    issueProformaForPrepayment(order)
    issuePendingInvoice(order)
    // The scenario said what the order should look like; the facts now say it.
    order.status = statusFromFacts(order)
  }
}

createScenarioShipments()

/**
 * ORD-100 — the order that shows everything.
 *
 * The list opens on it (newest first), so it is the first thing anybody sees, and
 * the demo is worth more if that first order exercises every state the module can
 * express rather than being two plain lines. What it carries: a line shipped and
 * invoiced, a line half gone, a hand-priced line, a hand-costed line with its
 * reason, a line the shelf cannot cover, a service already billed and a service
 * that is not, three deliveries of which one came back, four documents including
 * a correction, three payments including a refund, held stock, files and a
 * history that wrote itself.
 *
 * Built by CALLING THE ENDPOINTS, never by assembling objects. That is the same
 * rule the hand-built scenarios follow and it is the whole point: a demo assembled
 * by hand says goods left while the shelf still holds them, prices that no margin
 * produces, and invoices whose amount no delivery backs. Everything below goes
 * through the code an admin's click goes through, so every figure on the screen is
 * one the application really computed.
 *
 * Defensive throughout, like `createScenarioShipments`: this runs while the module
 * is loading, the shelf is shared with a hundred other orders, and a demo one
 * truck short beats an application that will not start.
 */
function buildShowcaseOrder(): void {
  const order = STORE.find((o) => o.id === SHOWCASE_ORDER_ID)
  if (!order) return

  // ── Clean ground ──────────────────────────────────────────────────────────
  // The generated content goes back where it came from: its holds to the shelf
  // and its shortages to the buying list. Dropping the lines without this would
  // leave both pointing at rows that no longer exist.
  releaseOrder(order.id)
  clearShortages({ orderId: order.id })
  order.items = []
  order.services = []
  order.shipments = []
  order.invoices = []
  order.payments = []
  order.files = []
  order.auditLog = []
  order._nextLineSeq = 1
  order._nextServiceSeq = 1
  order._nextShipmentSeq = 1
  order._nextInvoiceSeq = 1
  order._nextPaymentSeq = 1
  order._nextAuditSeq = 1
  order.status = 'confirmed'
  order.notes =
    'Showcase order — every state the module can show. Built through the endpoints, not seeded.'
  // No weight, deliberately. Products carry none, so an order's total weight is
  // hand-entered — and a seeded figure would be exactly the invention the store's
  // own spec forbids. A showcase is worth nothing if it decorates.
  order.defaultMarginPercent = 22
  order.defaultDiscountPercent = 5

  /** The goods this order trades in: real catalogue rows the shelf can back. */
  const pick = (id: string) => PRODUCTS.find((p) => p.id === id)
  const onShelf = (id: string) =>
    batchesForProduct(id).reduce((sum, b) => sum + b.quantityRemaining, 0)

  /** Adds a line only if the shelf can really cover it. */
  function addLine(productId: string, quantity: number, price?: number): OrderItem | null {
    const spec = pick(productId)
    if (!spec || onShelf(productId) < quantity) return null
    try {
      return mockAddOrderItem(order!.id, {
        productId,
        quantity,
        unit: spec.unit,
        unitPrice: price ?? spec.price,
      })
    } catch {
      return null
    }
  }

  // ── The lines ─────────────────────────────────────────────────────────────
  const shipped = addLine('prod-001', 12) // goes out whole, then gets invoiced
  const partial = addLine('prod-021', 40) // one truck takes part of it
  const handPriced = addLine('prod-107', 300) // a price agreed by hand
  const handCosted = addLine('prod-036', 60) // a cost typed by hand, with a reason
  const plain = addLine('prod-009', 8) // an ordinary draft line

  // An ordinary draft line, touched by nothing — the state the other five are
  // read against.
  addLine('prod-021', 5)

  // A line the warehouse cannot cover: the covered part is real, the rest is a
  // guess (`costSource: 'estimate'`) and goes on the buying list. Asking for more
  // than the shelf holds is the only way to produce that state honestly — which
  // means picking a product the shelf is genuinely short of rather than one with
  // no price, whose line would say nothing about cost at all.
  //
  // Считается это в единице СТРОКИ, а не партии — `stockInLineUnit` из
  // `services/orderLines`; причина и правило перевода — в её описании.
  const inLine = (productId: string, unit: string) =>
    stockInLineUnit(
      onShelf(productId),
      unit,
      PRODUCTS_STORE.find((row) => row.id === productId),
      mockGetSettings().conversions,
    )
  const short = PRODUCTS.find((p) => {
    const stock = inLine(p.id, p.unit)
    return stock > 0 && stock < 40
  })
  if (short) {
    try {
      // Целое для штук (Р5) — отказ `QUANTITY_NOT_WHOLE` иначе съедался `catch`
      // ниже, и showcase молча оставался без строки «с недостачей». Вверх —
      // только увеличивает недостачу, ради которой строка и создаётся.
      const wanted = inLine(short.id, short.unit) + 25
      const quantity = short.unit === 'pcs' ? Math.ceil(wanted) : round2(wanted)
      mockAddOrderItem(order.id, {
        productId: short.id,
        quantity,
        unit: short.unit,
        unitPrice: short.price,
      })
    } catch {
      // The catalogue moved; the demo does without this one.
    }
  }

  // A price somebody named. Through the edit, so the discount it implies is the
  // one the model derives rather than a number written next to it.
  if (handPriced) {
    try {
      mockUpdateOrderItem(order.id, handPriced.id, {
        manualUnitPrice: round2(handPriced.unitPrice * 0.92),
      })
    } catch {
      /* refused — the line simply keeps its computed price */
    }
  }

  // A cost somebody typed, and the sentence that says why. The right is checked
  // by the endpoint, and the entry it writes is the first row of the history.
  if (handCosted) {
    try {
      mockUpdateOrderItem(order.id, handCosted.id, {
        manualUnitCost: round2(handCosted.unitCost * 1.15),
        manualCostReason: 'Batch not booked in yet — supplier invoice price used',
      })
    } catch {
      /* the acting role may not type costs; the line keeps the warehouse figure */
    }
  }

  if (plain) {
    try {
      mockUpdateOrderItem(order.id, plain.id, { discountPercent: 12 })
    } catch {
      /* out of range for this line — it stays at the order default */
    }
  }

  // ── Services ──────────────────────────────────────────────────────────────
  // The first two ride on the invoice below. The third is added AFTER it, which
  // is the case §4.6 exists for: a live order may gain a service, and it has to
  // be billable on a later document rather than stranded.
  const service = (serviceId: string, quantity: number, price: number) => {
    try {
      return mockAddOrderService(order!.id, { serviceId, quantity, price })
    } catch {
      return null
    }
  }
  service('svc-001', 6, 45)
  service('svc-002', 1, 180)

  // ── Deliveries ────────────────────────────────────────────────────────────
  const truck = (lines: Array<{ lineId: string; quantity: number }>, vehicle: string) => {
    const shippable = new Map(
      mockPlanOrderShipment(order!.id).map((line) => [line.lineId, line.shippable]),
    )
    const real = lines
      .map((l) => ({
        lineId: l.lineId,
        quantity: round2(Math.min(l.quantity, shippable.get(l.lineId) ?? 0)),
      }))
      .filter((l) => l.quantity > 0)
    if (real.length === 0) return null
    try {
      return mockCreateShipment(order!.id, { lines: real, carrier: 'Own transport', vehicle })
    } catch {
      return null
    }
  }

  const truck1 = shipped
    ? truck([{ lineId: shipped.id, quantity: shipped.quantity }], 'ABC-123')
    : null
  // Part of a line, so it lands in `partially_shipped` — the state that offers
  // the split, and the only one from which a remainder can be repriced.
  if (partial) truck([{ lineId: partial.id, quantity: 16 }], 'XYZ-987')
  // A third delivery that came back. Cancelled through the endpoint, so the goods
  // return by opposite movements instead of the record quietly disappearing.
  const truck3 = plain ? truck([{ lineId: plain.id, quantity: 3 }], 'LMN-456') : null
  if (truck3) {
    try {
      mockCancelShipment(order.id, truck3.id)
    } catch {
      /* it stays on the road */
    }
  }

  // ── Documents ─────────────────────────────────────────────────────────────
  // The regular invoice takes its amount off the delivery and carries the two
  // services that exist at this moment — which is what makes the third one below
  // an unbilled service rather than a duplicate.
  let regular: Invoice | null = null
  if (truck1) {
    try {
      regular = mockCreateInvoice(order.id, { kind: 'regular', shipmentId: truck1.id })
    } catch {
      /* the delivery is already billed */
    }
  }
  // Added after the document: the service §4.6 is about.
  service('svc-003', 2, 95)

  // A price put right after the client already held the document — the one door
  // through the freeze (§4.2.1). It writes the history entry with author, before,
  // after and reason, AND issues the correcting invoice for the difference, which
  // is why it comes before anything else that might correct that document: one
  // invoice is corrected once, and a rebate drawn by hand here simply took the
  // slot and left the line uncorrected with nothing to say so.
  if (shipped && regular) {
    try {
      mockCorrectOrderLine(order.id, shipped.id, {
        unitPrice: round2(shipped.unitPrice * 0.97),
        reason: 'Price agreed lower after the truck had left',
      })
    } catch {
      /* the acting role may not correct; the line keeps its price */
    }
  }

  // Держится в переменной, потому что аванс ниже платится ИМЕННО по нему: платёж
  // без ссылки на документ не закрывает ничей долг, и реестр входящих показал бы
  // проформу на 1500 неоплаченной рядом с пришедшими 1500.
  let advance: Invoice | null = null
  try {
    advance = mockCreateInvoice(order.id, { kind: 'advance', amountGross: 1500 })
  } catch {
    /* nothing to advance against */
  }

  // ── Money ─────────────────────────────────────────────────────────────────
  const pay = (amount: number, purpose: PaymentPurpose, note: string, invoiceId?: string) => {
    try {
      mockAddOrderPayment(order!.id, { amount, purpose, note, invoiceId: invoiceId ?? null })
    } catch {
      /* refused — the demo does without this record */
    }
  }
  // Named on the document it pays, because it IS that document's money: the note
  // says "against the proforma", the proforma is two lines up, and the client's
  // summary asks each document what came in on it. Left unnamed, the demo showed a
  // 1500 debt on a document paid to the cent — the client card's own first client.
  pay(1500, 'advance', 'Advance against the proforma', advance?.id ?? undefined)
  pay(2000, 'balance', 'Part payment on the first delivery', regular?.id)
  // A refund is a negative amount, never a deleted payment: money that went back
  // is a fact, and facts are not removed from the record. It names the document it
  // goes back on — the rebate was agreed on the delivery this invoice covers, and
  // money leaving names what it leaves against (§14). Left unnamed, this very
  // record made the card say 3380 while the incoming registry said 3500 on the
  // same order: the demo store broke the app's own rule on the first screen.
  pay(-120, 'refund', 'Rebate returned to the client', regular?.id)

  // ── Held stock, files ─────────────────────────────────────────────────────
  try {
    mockReserveOrder(order.id)
  } catch {
    /* nothing left to hold */
  }
  mockAddOrderFile(order.id, 'showcase-file-1', 'Signed order confirmation.pdf')
  mockAddOrderFile(order.id, 'showcase-file-2', 'Delivery photos.zip')

  recalcOrder(order)
  order.status = statusFromFacts(order)
}

/** The order the list opens on — see `buildShowcaseOrder`. */
const SHOWCASE_ORDER_ID = 'ORD-100'

// "Can this client be deleted?" is a question about orders, so the orders module
// answers it. Registered rather than imported the other way round: clients know
// nothing about orders, and a cycle here would decide at import time whether the
// demo store exists.
registerClientOrderLookup((clientId) =>
  STORE.filter((o) => o.clientId === clientId).map((o) => ({ id: o.id })),
)

// "What did this product actually sell for?" is a question about orders too, and
// it is answered the same way — the catalogue asks, it does not import.
//
// Only what SHIPPED counts, and only from orders that count as a sale: an
// average sale price built from what was merely ordered would move every time
// somebody drafts a line and abandons it. The net is recomputed for the shipped
// quantity rather than taken from the line total, because a partly shipped line
// bills the part that left, not the whole.
//
// And what came back is taken off both sides. Goods returned were not sold, and
// leaving them in names an average price for something nobody ended up buying
// (§7.2). The whole order can also come back — status `returned` — and then none
// of it counts, the same way an annulled one does not.
registerProductSalesLookup((productId) => {
  let quantity = 0
  let net = 0
  for (const order of STORE) {
    if (!countsAsSale(order.status)) continue
    for (const item of order.items) {
      if (item.productId !== productId) continue
      const sold = round2(item.shippedQuantity - item.returnedQuantity)
      if (sold <= 0) continue
      quantity = round2(quantity + sold)
      net = round2(net + calcLine({ ...toPricingLine(item), quantity: sold }).lineNet)
    }
  }
  return quantity > 0 ? { quantity, net } : null
})

// "Занят ли этот кусок?" — тоже вопрос о заказах, и отвечает он тем же способом.
// Склад обязан вычитать занятое, чтобы ответить «что свободно», но записан хват куска
// в разбивке СТРОКИ, и знать о нём склад может только спросив.
//
// Кусок неделим, поэтому занят он целиком с той минуты, как его назвали в строке, — а
// не с резервирования: между добавлением позиции и резервом заказ уже стоит на куске, и
// показать этот кусок второму менеджеру значит продать один металл дважды. Партия так
// себя не ведёт и вести не может: у неё есть количество, из которого чужой хват
// вычитается, а у куска вычитать нечего.
//
// Статус заказа тут не спрашивается ни у кого. Кусок отпускает СТРОКА — тем, что её
// удалили или что удалили весь заказ; аннулированный заказ со списком живых строк
// держит свой металл дальше, ровно как держит хват на партии. Одна оговорка на два
// случая лучше, чем правило, которое для куска и для партии звучит по-разному.
registerOffcutClaimLookup(() => {
  const taken = new Set<string>()
  for (const order of STORE) {
    for (const item of order.items) {
      for (const allocation of item.allocations) {
        if (allocation.offcutId) taken.add(allocation.offcutId)
      }
    }
  }
  return taken
})

let nextSeq = TOTAL_ORDERS + 1

function nextId(): string {
  return `ORD-${String(nextSeq++).padStart(3, '0')}`
}

function clone<T>(data: T): T {
  return JSON.parse(JSON.stringify(data))
}

/**
 * Strips the store's own bookkeeping — a real server would not send it — and
 * adds back the one thing that is computed rather than kept: what the shelf
 * would give each goods line next.
 */
function publicOrder(order: StoreOrder): Order {
  const copy = clone(order) as StoreOrder & Record<string, unknown>
  for (const key of Object.keys(copy)) {
    if (key.startsWith('_')) delete copy[key]
  }
  copy.costTopUp = Object.fromEntries(order.items.map((i) => [i.id, topUpLadder(order, i)]))
  // A history entry that names a cost is a cost, and §5 says the server does not
  // send one to a user who may not see it. Hiding it in the card would be the
  // curtain the contract calls out by name — the card hides it too, but that is
  // the second lock, not the first.
  //
  // Everything else §5 asks for — `unitCost`, `costSource`, `allocations`,
  // `marginPercent` on the lines — is still sent to everyone, deliberately: the
  // card recomputes prices from the cost, and stripping those needs the other
  // half of §5 (the server sending computed prices, the card ceasing to compute)
  // which is not built. The history has no such tie: nothing is derived from it.
  if (!maySeeCost()) {
    copy.auditLog = copy.auditLog.filter((entry) => entry.sensitive !== 'cost')
  }
  return copy as Order
}

/** The `seeCost` right of whoever is asking — model §12, contract §5. */
function maySeeCost(): boolean {
  const settings = mockGetSettings()
  return settings.orderPermissions.seeCost.includes(settings.profile.role)
}

// ─── List ───

/**
 * The columns the list can be ordered by — the ones the user actually sees.
 *
 * A key outside this set is refused rather than ignored. `default: return 0` is
 * how it used to end, and that answers a request nobody made: `totalCost` (a
 * real column that never reached the switch) and the typo `clientNmae` both came
 * back in raw storage order — not the order asked for, and not even the default
 * of newest first. Indistinguishable from "sorting is broken" (contract §4.1).
 */
const ORDER_SORT_KEYS = [
  'orderNumber',
  'clientName',
  'status',
  'totalAmount',
  'totalWithVat',
  'paidPercent',
  'shippedPercent',
  'createdAt',
] as const

type OrderSortKey = (typeof ORDER_SORT_KEYS)[number]

/** A day, as the filter means it: `YYYY-MM-DD` that is a real date on a calendar. */
function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

/**
 * The list parameters, checked before they are believed — contract §4.1.
 *
 * Every one of these used to fail silently, and two of them failed in opposite
 * directions from the same cause: compared as strings, `dateFrom="not-a-date"`
 * sits above every date and hid everything, while a broken `dateTo` sits above
 * every date at the other end and hid nothing. An empty list is the answer to
 * "nothing matched"; it must never also be the answer to "your request is
 * broken", because then neither the user nor the developer can tell them apart.
 */
function validateListRequest(
  filters: { dateFrom: string; dateTo: string; sortBy: string | null; sortDir: string },
  pagination: PaginationParams,
): { sortBy: OrderSortKey | null; descending: boolean } {
  if (filters.sortBy && !ORDER_SORT_KEYS.includes(filters.sortBy as OrderSortKey)) {
    // The key is named in the refusal: "sorting failed" without it sends whoever
    // reads the log looking through eight columns for the one that was asked for.
    throw refuse(`UNKNOWN_SORT_KEY: ${filters.sortBy}`)
  }
  const dir = filters.sortDir || 'asc'
  if (dir !== 'asc' && dir !== 'desc') throw refuse(`UNKNOWN_SORT_DIRECTION: ${filters.sortDir}`)

  for (const [name, value] of [
    ['dateFrom', filters.dateFrom],
    ['dateTo', filters.dateTo],
  ] as const) {
    if (value && !isCalendarDay(value)) throw refuse(`INVALID_DATE_FILTER: ${name}=${value}`)
  }

  // `page = -1` became `slice(-14, -7)` and handed back the tail of the list: a
  // client that asked for a page it can name got a page it did not. `pageSize` is
  // the same request read from the other end, and it was left out of the same
  // check: a size below one answered with `totalPages: Infinity`, a number that
  // goes on to be rendered. One rule, so one refusal — §4.1 now names both.
  for (const [name, value] of [
    ['page', pagination.page],
    ['pageSize', pagination.pageSize],
  ] as const) {
    if (!Number.isInteger(value) || value < 1) throw refuse(`INVALID_PAGE: ${name}=${value}`)
  }

  return { sortBy: (filters.sortBy as OrderSortKey | null) || null, descending: dir === 'desc' }
}

export function mockGetOrders(
  filters: {
    search: string
    status: string
    clientId: string | null
    dateFrom: string
    dateTo: string
    sortBy: string | null
    sortDir: string
  },
  pagination: PaginationParams,
): PaginatedResponse<OrderListItem> {
  const { sortBy, descending } = validateListRequest(filters, pagination)

  let filtered = STORE.map((o) => ({
    id: o.id,
    orderNumber: o.orderNumber,
    clientId: o.clientId,
    clientName: o.clientName,
    status: o.status,
    totalAmount: o.totalAmount,
    totalWithVat: o.totalWithVat,
    currency: o.currency,
    itemCount: o.items.length + o.services.length,
    createdAt: o.createdAt,
    paidPercent: o.paidPercent,
    shippedPercent: shippedPercentOf(o),
  }))

  const search = filters.search.toLowerCase()
  if (search) {
    filtered = filtered.filter(
      (o) =>
        o.orderNumber.toLowerCase().includes(search) || o.clientName.toLowerCase().includes(search),
    )
  }

  const status = filters.status
  if (status && status !== 'all') {
    filtered = filtered.filter((o) => o.status === status)
  }

  if (filters.clientId) {
    filtered = filtered.filter((o) => o.clientId === filters.clientId)
  }

  // Both ends are inclusive, and both are days rather than instants: an order
  // placed at 17:00 on the day named in `dateTo` was placed on that day. The
  // parameters were accepted and thrown away before, which is the worst of the
  // three possible behaviours — a filter that answers with the unfiltered list
  // is indistinguishable from a range that happens to hold everything.
  if (filters.dateFrom) {
    filtered = filtered.filter((o) => o.createdAt.slice(0, 10) >= filters.dateFrom)
  }
  if (filters.dateTo) {
    filtered = filtered.filter((o) => o.createdAt.slice(0, 10) <= filters.dateTo)
  }

  // Apply sorting. The key was checked against `ORDER_SORT_KEYS` before a single
  // row was read, so every key that gets here names a column of the row — sorted
  // by what the column actually shows: with VAT modes differing per order, the
  // net order and the gross order are not the same order.
  const sortDir = descending ? -1 : 1
  if (sortBy) {
    filtered.sort((a, b) => {
      const va: string | number = a[sortBy]
      const vb: string | number = b[sortBy]
      // The order number is a counter written as text, and text order stops
      // being counter order at the thousandth — see `compareDocumentNumbers`.
      if (sortBy === 'orderNumber') {
        return compareDocumentNumbers(String(va), String(vb)) * sortDir
      }
      if (va < vb) return -1 * sortDir
      if (va > vb) return 1 * sortDir
      return 0
    })
  } else {
    // Default sort by createdAt DESC
    filtered.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  }

  const page = pagination.page
  const pageSize = pagination.pageSize
  const start = (page - 1) * pageSize
  const items = filtered.slice(start, start + pageSize)

  return {
    items: clone(items),
    total: filtered.length,
    page,
    pageSize,
    totalPages: Math.ceil(filtered.length / pageSize),
  }
}

// ─── Dashboard statistics ───

/**
 * The sales dashboard's numbers, counted over the whole store.
 *
 * They are the server's to compute for the same reason the order totals are:
 * the client only ever holds a page. The dashboard used to count "active" and
 * "pending" over the first hundred orders it fetched, which is every order
 * there was — so the hundred-and-first pushed the oldest out of the window and
 * the counts stood still while the business grew.
 */
export function mockGetSalesCrmStats(): SalesCrmStats {
  const monthStart = new Date()
  monthStart.setDate(1)
  monthStart.setHours(0, 0, 0, 0)

  // Stated as "counts as revenue", not as a list of statuses. The list version
  // named `confirmed | shipped | delivered` and went stale the moment a status
  // was added — which is exactly what happened (§4.7).
  const salesMtd = STORE.filter(
    (o) => countsAsSale(o.status) && new Date(o.createdAt) >= monthStart,
  ).reduce((sum, o) => round2(sum + o.totalAmount), 0)

  return {
    activeOrders: STORE.filter((o) => isActive(o.status)).length,
    pendingOrders: STORE.filter((o) => o.status === 'new' || o.status === 'confirmed').length,
    salesMtd,
    newClientsThisMonth: mockGetClients().filter((c) => new Date(c.createdAt) >= monthStart).length,
  }
}

// ─── Single ───

// An id nobody knows is refused, like every other read of this domain — the
// status plan, the shipments, the ship plan, the returns, the return plan, the
// payments and the invoices all answer ORDER_NOT_FOUND. This one answered
// `undefined`, and the caller was typed on `Order` (ordersService.getOrder) and
// dereferenced it straight away, so a stale link produced a TypeError that no
// error catalogue could name instead of the domain code that says what happened.
export function mockGetOrder(id: string): Order {
  const order = STORE.find((o) => o.id === id)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  return publicOrder(order)
}

// ─── Create ───

export function mockCreateOrder(data: {
  clientId: string
  documentType: 'local' | 'export'
  currency?: string
}): Order {
  const clients = mockGetClients()
  const client = clients.find((c) => c.id === data.clientId)
  if (!client) throw refuse('CLIENT_NOT_FOUND')

  // Derived from the same counter as the id: taking it from STORE.length would
  // repeat a number after a deletion, and waybill and invoice numbers are built
  // from it.
  const id = nextId()
  const orderNumber = `ORD-2026-${id.slice('ORD-'.length)}`
  const order: StoreOrder = {
    id,
    orderNumber,
    clientId: data.clientId,
    clientName: client.name,
    clientVatCode: client.vatCode,
    clientAddress: client.address,
    // Условия оплаты подтягиваются вместе с реквизитами — ТЗ Process 2.1 §1.
    clientPaymentTermsDays: client.paymentTermsDays,
    documentType: data.documentType,
    status: 'new',
    items: [],
    services: [],
    defaultMarginPercent: mockGetSettings().constants.defaultMargin,
    defaultDiscountPercent: 0,
    // Export documents are zero-rated by default; the admin can override.
    vatMode: data.documentType === 'export' ? 'export_zero' : 'standard',
    vatPercent: 21,
    currency: data.currency ?? 'EUR',
    totalCost: 0,
    totalAmount: 0,
    totalVat: 0,
    totalWithVat: 0,
    actualMarginPercent: 0,
    effectiveDiscountPercent: 0,
    paidAmount: 0,
    paidPercent: 0,
    outstandingAmount: 0,
    totalWeight: 0,
    shipments: [],
    returns: [],
    invoices: [],
    payments: [],
    notes: null,
    documents: [],
    files: [],
    auditLog: [
      {
        id: 'au-1',
        timestamp: new Date().toISOString(),
        user: { ru: 'Система', en: 'System', lt: 'Sistema' },
        userInitials: 'SY',
        property: { ru: 'Заказ создан', en: 'Order created', lt: 'Užsakymas sukurtas' },
        oldValue: '',
        newValue: orderNumber,
        sensitive: null,
      },
    ],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    version: 1,
    _nextLineSeq: 1,
    _nextServiceSeq: 1,
    _nextShipmentSeq: 1,
    _nextReturnSeq: 1,
    _nextInvoiceSeq: 1,
    _nextPaymentSeq: 1,
    _nextAuditSeq: 2,
  }
  STORE.push(order)
  return publicOrder(order)
}

// ─── Patch ───

/**
 * Fields the client is allowed to set. Everything else on an order is derived —
 * totals, VAT, margin, the paid share — and is produced here, never accepted
 * from the caller. A client that could dictate the total would make the invoice
 * and the lines disagree.
 */
export function mockPatchOrder(
  id: string,
  // The two legacy aliases are what the current card still sends; they go away
  // with the form rework.
  delta: Partial<Order> & { marginPercent?: number; orderDiscount?: number },
): Order {
  const order = STORE.find((o) => o.id === id)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, delta.version)
  requireFiniteNumbers({
    vatPercent: delta.vatPercent,
    defaultMarginPercent: delta.defaultMarginPercent,
    defaultDiscountPercent: delta.defaultDiscountPercent,
    marginPercent: delta.marginPercent,
    orderDiscount: delta.orderDiscount,
  })

  if (delta.notes !== undefined) order.notes = delta.notes
  if (delta.documentType !== undefined) order.documentType = delta.documentType
  if (delta.currency !== undefined) order.currency = delta.currency
  if (delta.vatMode !== undefined) order.vatMode = delta.vatMode
  if (delta.vatPercent !== undefined) order.vatPercent = delta.vatPercent
  if (delta.defaultMarginPercent !== undefined)
    order.defaultMarginPercent = delta.defaultMarginPercent
  if (delta.defaultDiscountPercent !== undefined)
    order.defaultDiscountPercent = delta.defaultDiscountPercent
  if (delta.marginPercent !== undefined) order.defaultMarginPercent = delta.marginPercent
  if (delta.orderDiscount !== undefined) order.defaultDiscountPercent = delta.orderDiscount

  // Everything else on an order is derived and is produced below, never taken
  // from the caller: a client that could dictate the total would make the
  // invoice and the lines disagree — `version` included, which is the server's
  // count of its own writes and is never read out of the body.
  recalcOrder(order)
  bumpVersion(order)
  return publicOrder(order)
}

function statusRules(status: OrderStatus): { reserves: boolean; writesOff: boolean } {
  const settings = mockGetSettings()
  const entry = settings.orderStatuses.find((s) => s.id === `st-${status}`)
  return {
    reserves: entry?.reserveOnTransition === true,
    writesOff: entry?.writeOffOnTransition === true,
  }
}

/** Lines with something still to ship. Services are not goods and never appear. */
function unshippedLines(order: StoreOrder): Array<{ lineId: string; quantity: number }> {
  return order.items
    .map((item) => ({ lineId: item.id, quantity: round2(item.quantity - item.shippedQuantity) }))
    .filter((line) => line.quantity > 0)
}

/**
 * Is every unshipped line of the order held on the shelf right now?
 *
 * This is what "ready at the warehouse" means for an order: nothing left to
 * ship that is not already reserved against a batch. An order with nothing left
 * to ship is not ready — it is shipped, which is a different fact and has its
 * own status.
 *
 * The tolerance is there because both sides are sums of rounded quantities: a
 * hold of 3.33 + 3.33 + 3.34 against a line of 10 must count as covered, and
 * bare `>=` on binary floats occasionally says it is not.
 *
 * Р4: хват живёт в единице ПАРТИИ, а `line.quantity` — в единице СТРОКИ, и
 * сравнивать их напрямую нельзя. Переводится хват, и переводится снимком меры
 * ТОЙ ЖЕ строки заказа: у двух строк одного товара единицы вправе быть разными.
 * Строки в `order.items` нет — переводить нечем, и сравнение остаётся прежним;
 * `unshippedLines` строит список из тех же `order.items`, так что этот случай
 * недостижим, а не выбран.
 */
function fullyReserved(order: StoreOrder): boolean {
  const lines = unshippedLines(order)
  if (lines.length === 0) return false
  return lines.every((line) => {
    const item = order.items.find((i) => i.id === line.lineId)
    const held = reservedForLine(order.id, line.lineId)
    const heldInLineUnit = item ? batchQuantityInLineUnit(held, item) : held
    return heldInLineUnit >= line.quantity - 0.005
  })
}

export function mockPlanStatusTransition(
  orderId: string,
  status: OrderStatus,
): StatusTransitionPlan {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  const rules = statusRules(status)

  const requested = rules.writesOff ? unshippedLines(order) : []
  const plan = requested.length > 0 ? planShipment(order, requested) : { lines: [], shortages: [] }

  return {
    status,
    reserves: rules.reserves,
    // An order of nothing but services creates no shipment at all.
    writesOff: rules.writesOff && requested.length > 0,
    lines: plan.lines.map(({ lineId, productName, unit, quantity }) => ({
      lineId,
      productName,
      unit,
      quantity,
    })),
    shortages: plan.shortages,
  }
}

export function mockPatchOrderStatus(
  id: string,
  status: OrderStatus,
  /** The order version the caller was looking at — contract §3. */
  version?: number,
): Order {
  const order = STORE.find((o) => o.id === id)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  // Before the version, because a status nobody recognises is not a write worth
  // arbitrating. This used to record whatever string arrived: `statusRules` then
  // failed to find `st-<typo>` in the settings and quietly answered "reserves
  // nothing, writes off nothing", leaving an order in a state no list, no filter
  // and no pill knows — without an error (§4.5).
  if (!isOrderStatus(status)) throw refuse('UNKNOWN_ORDER_STATUS')
  assertVersion(order, version)
  const oldStatus = order.status
  const rules = statusRules(status)

  // The warehouse moves BEFORE the status is recorded: if the goods are not there,
  // the order must not end up saying they left.
  if (rules.writesOff) {
    const requested = unshippedLines(order)
    if (requested.length > 0) {
      const plan = planShipment(order, requested)
      // Written down to the last unit or not at all — nobody may ship what is not
      // on the shelf, in any scenario.
      if (plan.shortages.length > 0) throw refuse('STATUS_BLOCKED_BY_STOCK')
      mockCreateShipment(id, { lines: requested })
    }
  }
  if (rules.reserves) mockReserveOrder(id)

  order.status = status
  bumpVersion(order)
  appendHistory(order, {
    user: { ru: 'Система', en: 'System', lt: 'Sistema' },
    userInitials: 'SY',
    property: { ru: 'Статус', en: 'Status', lt: 'Būsena' },
    oldValue: oldStatus,
    newValue: status,
  })
  // Only a status that actually moved is an event. Re-sending the status the
  // order already had is a write that changed nothing, and a feed that records
  // it tells the user something happened when nothing did.
  if (oldStatus !== status) notifyOrderStatusChanged(order, status)
  return publicOrder(order)
}

// ─── Rights ─────────────────────────────────────────────────────────────────
// Model section 12. The server is the one that has to refuse, not the button: a
// hidden button is a suggestion, and anything that talks to this API directly —
// the next client, a script, a curl — is not looking at buttons.

/** Who is acting. One user in the mock; a real server takes this from the session. */
function actingUser(): { role: string; name: string; initials: string } {
  const profile = mockGetSettings().profile
  const name = `${profile.firstName} ${profile.lastName}`.trim() || profile.email
  const initials =
    (profile.firstName?.[0] ?? '') + (profile.lastName?.[0] ?? '') || profile.email.slice(0, 2)
  return { role: profile.role, name, initials: initials.toUpperCase() }
}

function requireRight(right: 'manualCost' | 'correction'): { name: string; initials: string } {
  const user = actingUser()
  const allowed = mockGetSettings().orderPermissions[right]
  if (!allowed.includes(user.role)) throw refuse('FORBIDDEN_' + right.toUpperCase())
  return user
}

/**
 * Appends one entry to an order's history — the only way an entry gets written.
 *
 * It hands out the two things the entry owes whoever reads it back. A name of
 * its own, because a history is deleted from while other people are reading it,
 * and a position is not a name (§2, §4.1). And a timestamp in the one format
 * every other timestamp in the payload uses: full ISO-8601. The stamp used to be
 * cut to `"2026-08-08 17:30"` here and left whole in `mockCreateOrder`, so one
 * array carried two formats — same type, `string`, so nothing type-checked
 * catches it, and sorted as strings the short ones land ahead of the long ones
 * whatever the clock said (§3).
 */
function appendHistory(
  order: StoreOrder,
  entry: Omit<OrderAuditEntry, 'id' | 'timestamp' | 'sensitive'> & { sensitive?: 'cost' | null },
): OrderAuditEntry {
  const stored: OrderAuditEntry = {
    id: `au-${order._nextAuditSeq++}`,
    timestamp: new Date().toISOString(),
    ...entry,
    // Never `undefined`: an absent key and a key holding null read the same
    // through JSON and differently to everything else (§3).
    sensitive: entry.sensitive ?? null,
  }
  order.auditLog.push(stored)
  return stored
}

/**
 * Writes the order's own history entry.
 *
 * The model asks for all three gated actions to be recorded with author and
 * reason — a right that leaves no trace is a right nobody can audit.
 */
function recordInHistory(
  order: StoreOrder,
  property: { ru: string; en: string; lt: string },
  oldValue: string,
  newValue: string,
  user: { name: string; initials: string },
  /** Set when the values are a cost — the card hides those without `seeCost`. */
  sensitive: 'cost' | null = null,
): void {
  appendHistory(order, {
    user: { ru: user.name, en: user.name, lt: user.name },
    userInitials: user.initials,
    property,
    oldValue,
    newValue,
    sensitive,
  })
}

// ─── Two people, one order ──────────────────────────────────────────────────
// Contract §3: the order carries a version, the server counts it up on every
// write, and a client sends back the version it was looking at.
//
// Why it is CHECKED only when one was sent, rather than demanded: a version is a
// statement about what the caller read, and a caller that never read the order
// cannot make it. The mock's own functions are called directly — by the demo
// generator that fills the store, by the shipping code that creates an invoice
// while it works, and by every test that drives the server without a card in
// front of it — and none of those has a version to send. Demanding one would not
// make those callers safe, it would only stop them working. Two tabs on one
// order is what this exists for, and a tab always has a version, because it
// always read the order first.
//
// What it costs to leave out is written down in §3 and was reproduced whole:
// 130,00 and 80,00 typed into the same line in two tabs, saved one after the
// other, leave the order worth 800,00 with nobody told anything and the first
// card still showing 1 300,00.

/**
 * Refuses a write made against an order the caller has not seen — and refuses it
 * BEFORE anything is written, so the order is left byte for byte as it was.
 */
function assertVersion(order: StoreOrder, sent: number | undefined): void {
  if (sent === undefined) return
  if (sent !== order.version) throw refuse('ORDER_VERSION_CONFLICT')
}

/**
 * One accepted write, one step. Called exactly once at the end of each endpoint
 * that changes an order, which is what lets a client that is sending several
 * requests for one save follow along: it knows the version it is on after each
 * answer without asking again.
 *
 * `updatedAt` moves with it — they say the same thing, and a version that had
 * moved while the timestamp had not would let a reader believe either.
 */
function bumpVersion(order: StoreOrder): void {
  order.version += 1
  order.updatedAt = new Date().toISOString()
}

// ─── Input validation ───────────────────────────────────────────────────────
// Contract §1, rule 6: the input is checked before anything believes it.
//
// Written once and called from everywhere, on purpose. The checks that stood
// here before were comparisons spelled out at each call site — and a comparison
// with NaN is false, so `NaN` and `Infinity` walked through every one of them:
// a line stored with `quantity: NaN` goes on the wire as `null` and collapses
// the order's total to 0, which on a server is a NOT NULL numeric column and a
// 500. Spelled out per call site, the next endpoint added would miss it again;
// this is the same shape of defect as the unknown product below.

/**
 * Refuses anything that is not a finite number, and says which field it was.
 *
 * Absent is not the same as wrong: an optional field that was not sent is not an
 * edit, and `null` is how "clear this" travels — neither is a number to check.
 */
function requireFiniteNumbers(fields: Record<string, unknown>): void {
  for (const [field, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw refuse(`NUMBER_NOT_FINITE: ${field}`)
    }
  }
}

/**
 * A cost stated on the line that is being created is refused — contract §4.2.
 *
 * There is no way to make it legitimate here: this endpoint asks for no right,
 * carries no reason, and would store the client's figure wearing the label
 * `stock`. One move around the right, the mandatory reason, the `manual` mark
 * and the history entry all at once. A cost is typed by hand through
 * `PATCH manualUnitCost` with a reason, and nowhere else.
 *
 * The right is still asked for first, so a role that does not have it hears the
 * very same `FORBIDDEN_MANUALCOST` it hears at the door that was already watched
 * — the two doors answer alike because they guard the same thing.
 */
function refuseStatedCost(stated: number | undefined): void {
  if (stated === undefined) return
  requireRight('manualCost')
  throw refuse('MANUAL_COST_REASON_REQUIRED')
}

/**
 * What "reset to computed" resets the line to.
 *
 * The number rides with the edit, because it belongs to the moment the button
 * was pressed and not to the moment the request is read (contract §4.2). This is
 * the ONE line edit whose result depends on a field of the order, so it is the
 * one that comes apart when the order fields and the line edits travel as
 * separate requests — and they do: the card sends its own fields first, so a
 * default typed AFTER the reset used to reach a line that had already been
 * settled without it. Deferring to the order's own field when nothing was sent
 * keeps every direct caller working exactly as before.
 */
function lineEditContext(order: StoreOrder, delta: LineEditPayload): LineEditContext {
  return { defaultDiscountPercent: delta.defaultDiscountPercent ?? order.defaultDiscountPercent }
}

/** Every number a line edit can carry, and the one field it may not carry. */
function validateLineEdit(delta: LineEditPayload): void {
  requireFiniteNumbers({
    defaultDiscountPercent: delta.defaultDiscountPercent,
    quantity: delta.quantity,
    manualUnitPrice: delta.manualUnitPrice,
    lineTotal: delta.lineTotal,
    discountPercent: delta.discountPercent,
    marginPercent: delta.marginPercent,
    manualUnitCost: delta.manualUnitCost,
    unitCost: delta.unitCost,
  })
  // The batch breakdown is the warehouse's record of which batches this line
  // consumes, and warehouse data is not written through the orders API
  // (contract §4.2). Taken from the body, it let a client name a batch nobody
  // has: the line stored, and then could never ship — the planner skips an
  // unknown batch — with nothing anywhere saying why.
  const { allocations: stated } = delta
  if (stated !== undefined) throw refuse('ALLOCATIONS_NOT_ACCEPTED')
}

// ─── Delete ───

/**
 * Deleting an order is only allowed while nothing irreversible has happened to it.
 *
 * A document in the client's hands, goods off the shelf and money received are
 * facts outside this system: dropping the order would leave an invoice nobody can
 * explain, 'sale' movements pointing at an order that does not exist, and a
 * payment with nothing to attach it to. Each of them has a proper way back —
 * correct the invoice, cancel the shipment, delete the payment — and after that
 * the order deletes. The refusal says which one is in the way.
 */
export function mockDeleteOrder(
  id: string,
  /** The order version the caller was looking at — contract §3. */
  version?: number,
): void {
  const idx = STORE.findIndex((o) => o.id === id)
  // A delete that deleted nothing is not a delete — the line, the service, the
  // history entry and the file deletions all stopped answering "fine" to a
  // request they had not carried out. Here the silence sat BEFORE the version
  // check, so a stale request against an order somebody else had already removed
  // was told "done" instead of being refused.
  if (idx === -1) throw refuse('ORDER_NOT_FOUND')
  const order = STORE[idx]!
  assertVersion(order, version)
  if (order.invoices.some((i) => i.kind !== 'correction' && !isWithdrawn(order, i.id))) {
    throw refuse('ORDER_HAS_INVOICE')
  }
  if (order.shipments.some((s) => !s.cancelled)) throw refuse('ORDER_HAS_SHIPMENT')
  if (order.payments.length > 0) throw refuse('ORDER_HAS_PAYMENT')
  STORE.splice(idx, 1)
  // Everything this order was holding goes back on the shelf. Left behind, the
  // holds would belong to an order nobody can open, and nothing could ever
  // release them — the goods would be promised away for the rest of the session.
  releaseOrder(id)
  // And everything it asked somebody to buy is withdrawn with it, for the same
  // reason and by the same rule: a shortage naming an order that cannot be opened
  // is a purchase nobody can justify (§4.2).
  clearShortages({ orderId: id })
}

// ─── Items ───

/**
 * Снимок меры строки на стороне сервера (Р3) — ОДНА функция, общая с карточкой.
 *
 * Своего снимка у мока нет: он зовёт `measureForLine`, а «одна ли партия названа
 * и какие у неё факты» отвечает `batchFactsForPicks`. Серверу остаётся то, чего
 * у карточки нет, — складская запись партии: факты читаются у неё, а не у списка
 * предложений, потому что спросить их надо ДО того, как предложения понадобятся.
 *
 * Настройки читаются здесь же, при каждом снимке: `weightBasis` — настройка
 * арендатора, и строка, заведённая после её смены, берёт уже новое основание.
 */
function lineMeasureFor(
  product: ProductMeasureSource,
  picks: readonly BatchPick[] | null | undefined,
): LineMeasure | null {
  const settings = mockGetSettings()
  return measureForLine({
    product,
    conversions: settings.conversions,
    batch: batchFactsForPicks(picks, (batchId) => batchById(batchId)),
    weightBasis: settings.constants.weightBasis,
  })
}

/**
 * Доли выбранных партий в единице СТРОКИ (Р9, контракт §4.2).
 *
 * Возвращает раскладку, готовую лечь перед FIFO: количество переведено из единицы
 * партии в единицу строки, цена пересчитана в цену за единицу строки, отметка
 * `pinned: true` стоит. Своего пересчёта здесь нет — им занимаются
 * `fromWarehouseQuantity` и `priceIn` домена, обе на том же снимке меры, что снят
 * для строки (Р3): вторая арифметика рядом с первой разошлась бы с ней молча.
 *
 * Свободное на партии берётся у списка ПРЕДЛОЖЕНИЙ (`mockGetBatchOffers`) — у
 * того же ответа, что видит менеджер в диалоге. Второй формулы свободного в моке
 * заказов нет: она разошлась бы с первой на первом же чужом резерве. Своих
 * удержаний у новой строки быть не может — строки ещё нет, — поэтому свободное
 * считается по всем резервам как чужим, что для неё и верно.
 *
 * Отказы названы поимённо и проверяются до первой записи — §1 правило 6: строка,
 * запись о дефиците и версия не должны пережить отказ. `BATCH_PICK_NOT_FOUND`
 * выбран не ради краткости: `BATCH_NOT_FOUND` занят складом и целиком лежит
 * внутри `SHIPMENT_BATCH_NOT_FOUND`, а клиент сопоставляет коды подстрокой (§2
 * соглашений).
 */
function resolveBatchPicks(input: {
  productId: string
  unit: string
  measure: LineMeasure | null
  quantity: number
  picks: readonly BatchPick[]
  /** Строка, которая выбирает, — чтобы её СОБСТВЕННОЕ удержание не считалось чужим. */
  orderId?: string
  lineId?: string
}): OrderLineAllocation[] {
  if (input.picks.length === 0) return []
  const lineUnitId = uomIdFromOrderLineUnit(input.unit)
  const offers = mockGetBatchOffers(input.productId, {
    orderId: input.orderId,
    lineId: input.lineId,
  })
  const byBatch = new Map(offers.map((offer) => [offer.batchId, offer]))

  // Первый проход — то, на что способен только сервер: у него есть склад целиком,
  // и он один может сказать, существует ли партия и от того ли она товара.
  for (const pick of input.picks) {
    // Каждое число проверяется до того, как ему поверили: `NaN` и `Infinity`
    // проходят мимо любого сравнения, а количество пика уходит прямо в раскладку.
    requireFiniteNumbers({ batchPickQuantity: pick.quantity })
    // Нулевой пик ничего не выбирает — это «не выбирал», а не «выбрал ноль».
    if (pick.quantity <= 0) continue
    const batch = batchById(pick.batchId)
    if (!batch) throw refuse('BATCH_PICK_NOT_FOUND')
    if (batch.productId !== input.productId) throw refuse('BATCH_PRODUCT_MISMATCH')
  }

  // Второй проход — правило, общее с карточкой (`batchPickShares`): партия среди
  // предложений, свободного хватает, количество и цена переходят границу Р4 одной
  // парой на снимке меры строки, суммарный выбор помещается в строку. Своей
  // арифметики и своей формулы свободного здесь нет.
  try {
    return batchPickShares({
      picks: input.picks,
      offerOf: (batchId) => byBatch.get(batchId),
      lineUomId: lineUnitId,
      measure: input.measure,
      lineQuantity: input.quantity,
    })
  } catch (e) {
    // Общее правило отдаёт код строкой; статус к нему приставляет тот, у кого есть
    // каталог статусов, — ровно как у `unitChangeRefusal`.
    throw refuse((e as Error).message)
  }
}

/**
 * Пересборка раскладки строки по выбранным партиям (Р9, контракт §4.2).
 *
 * Сервер пересобирает её САМ, тем же разбором пиков, что и добавление строки:
 * второй разбор рядом с `resolveBatchPicks` разошёлся бы с первым на первом же
 * чужом резерве. Свободное берётся у списка предложений, запрошенного С ЭТОЙ
 * строкой (`orderId`, `lineId`): собственное удержание правимой строки не чужое,
 * и без этих параметров строка конкурировала бы сама с собой.
 *
 * `picks === null` — назад к чистому FIFO: ни одной доли, выбранной руками, не
 * остаётся, а остальное добирает очередь, как если бы выбора не было вовсе.
 *
 * Что пересборка НЕ трогает:
 * - **отгруженное**. Первые `shippedQuantity` долей названы накладной, и
 *   переписать их значило бы сказать, что с полки ушло другое железо. Поэтому
 *   выбор распоряжается только неотгруженным остатком — и помещается он в
 *   остаток, а не в количество строки целиком;
 * - **обрезки**. Куски выбирают отдельным полем (`offcutIds`) и глазами по
 *   размеру; `batchPicks` ими не распоряжается, и в раскладке они по-прежнему
 *   стоят первыми — порядок Р9 — обрезки, партии, FIFO.
 */
function rebuildFromBatchPicks(
  order: StoreOrder,
  item: OrderItem,
  picks: readonly BatchPick[] | null,
): void {
  // Товар строки нужен снимку меры: без него пересобрать её не из чего, а
  // оставить прежнюю значило бы ответить номиналом на выбор партии.
  const product = PRODUCTS_STORE.find((p) => p.id === item.productId)
  if (!product) throw refuse('CATALOG_PRODUCT_NOT_FOUND')
  // Снимок — ДО первого перевода количеств (Р3): ниже `resolveBatchPicks`
  // переводит пики в единицу строки, и переводит он их уже этой мерой.
  const next = lineMeasureFor(product, picks)
  const pricing = toPricingLine(item)
  // Якорь Р1 — та же функция домена, что у карточки: цена за единицу цены
  // товара переживает смену меры, хранимая цена за единицу строки — нет.
  const anchored = priceAnchoredToUom(
    pricing.manualUnitPrice,
    uomIdFromOrderLineUnit(item.unit),
    item.priceUomId,
    item.measure,
    next,
  )

  const { shipped, remainder } = splitAllocations(item.allocations, item.shippedQuantity)
  const offcuts = remainder.filter((a) => a.offcutId !== null)
  const picked =
    picks === null
      ? []
      : resolveBatchPicks({
          productId: item.productId,
          unit: item.unit,
          measure: next,
          // Остаток строки — с точностью количества (`roundQuantity`), а не до
          // сотых: иначе пик на всю строку 1,234 кг сравнивался бы с 1,23 (БАГ-01).
          quantity: roundQuantity(item.quantity - item.shippedQuantity),
          picks,
          orderId: order.id,
          lineId: item.id,
        })
  // Отказы разбора уже позади: ниже — только запись.
  item.measure = next
  applyPricing(item, { ...pricing, manualUnitPrice: anchored })
  item.allocations = [...shipped, ...offcuts, ...picked]
  // Остальное добирает FIFO — той же функцией, что покрывает строку при создании
  // и при росте количества (§4.2, правило 3: раскладку считает одна функция).
  const covered = coverFromStock(order, item)
  item.allocations = covered.allocations
  settleCostOnItem(item, covered)
  projectItem(item)
}

export function mockAddOrderItem(
  orderId: string,
  data: {
    productId: string
    quantity: number
    unit: string
    /** Price from the catalogue. Ignored when `marginPercent` says how to price. */
    unitPrice: number
    unitCost?: number
    /** Markup to apply when the product carries no price to quote. */
    marginPercent?: number
    discountPercent?: number
    /**
     * Партии, выбранные РУКАМИ — каждая со своим количеством В ЕДИНИЦЕ ПАРТИИ
     * (Р9, контракт §4.2). Порядок покрытия строки: обрезки, партии, FIFO.
     */
    batchPicks?: BatchPick[]
    /**
     * Обрезки, выбранные РУКАМИ — куски, с которых строка начинает своё покрытие.
     *
     * В автоматический FIFO обрезки не попадают и не попадут (пункт 7 плана
     * `review-followups.md`): кусок выбирают глазами по размеру, а не по дате
     * поступления. Поэтому это единственный способ назвать обрезок в строке.
     */
    offcutIds?: string[]
    /** The order version the caller was looking at — see `assertVersion`. */
    version?: number
  },
): OrderItem {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, data.version)
  // Checked before a single figure is read — §1, rule 6. Nothing below writes
  // anything until every one of these has passed.
  requireFiniteNumbers({
    quantity: data.quantity,
    unitPrice: data.unitPrice,
    marginPercent: data.marginPercent,
    discountPercent: data.discountPercent,
  })
  // A line for nothing is not a line. The domain has always known this refusal —
  // it just was never asked for here, so the one endpoint that creates lines was
  // the one place it did not apply.
  if (data.quantity === 0) throw refuse('ZERO_QUANTITY')
  // Whatever cost came with the request is not a cost — see `refuseStatedCost`.
  const { unitCost: statedCost } = data
  refuseStatedCost(statedCost)
  // The catalogue names the product — in the catalogue's own language, not the
  // reader's (see `CATALOGUE_LANGUAGE`) — and it has to BE in the catalogue. An
  // unknown id used to become a line named after its own id with a cost of zero,
  // while an unknown service was refused: one rule, written for services and
  // forgotten next door (§1, rule 6).
  const fullProduct = PRODUCTS_STORE.find((p) => p.id === data.productId)
  if (!fullProduct) throw refuse('CATALOG_PRODUCT_NOT_FOUND')
  let productName = fullProduct.name[CATALOGUE_LANGUAGE]
  if (!productName) productName = data.productId

  // ── The unit the line is written in ──────────────────────────────────────
  // Two questions, both answered before the first write — §1 rule 6: a refusal
  // must not leave a line, a shortage record or a bumped version behind it.
  //
  // Мера строки снимается здесь, ОДИН раз, и снимается ПЕРВОЙ — до единого
  // перевода количеств (Р3): ниже ею переводятся и доли выбранных кусков, и
  // доли выбранных партий, и ответ FIFO, и другой меры в этом вызове нет.
  // От единицы, которую прислал вызывающий, она не зависит; а вот от выбора
  // партии зависит: строка, закреплённая за ОДНОЙ партией, берёт её длину
  // хлыста всегда, а её фактический вес — при `weightBasis = 'actual'`.
  // The list of convertible units comes from the domain (`convertibleUnits`);
  // a second list here would be a second copy of the same rule and would part
  // company with the first on the next edit (Л5). The order line keeps a short
  // code (`pcs`, `kg`), so the code is turned into a directory id by
  // `uomIdFromOrderLineUnit` — the one place that convention is written down.
  const settingsForUnits = mockGetSettings()
  const unitId = uomIdFromOrderLineUnit(data.unit)
  if (!settingsForUnits.uoms.some((u) => u.id === unitId)) {
    throw refuse('UNIT_NOT_IN_CATALOG')
  }
  const measure = lineMeasureFor(fullProduct, data.batchPicks)
  // A product is sold in its sale unit, or, with none, in its warehouse unit.
  const ownUnitId = fullProduct.saleUomId ?? fullProduct.warehouseUomId ?? 'uom-pcs'
  if (!convertibleUnits(measure, ownUnitId).includes(unitId)) {
    throw refuse('UNIT_NOT_CONVERTIBLE')
  }
  // Р5: pieces are whole only; metres and kilograms are free. Metres that do
  // not divide by the piece length are a "needs cutting" hint, not a refusal —
  // that hint is task 8 of the plan, not this one. Какая единица считается
  // штуками, знает `domain/measure.ts` и только он: вторая такая проверка
  // рядом со сменой единицы разошлась бы с этой на первой правке (Л5).
  if (!wholeInPieces(data.quantity, unitId)) {
    throw refuse('QUANTITY_NOT_WHOLE')
  }

  // The caller hands over a selling price; cost and margin are what the model
  // actually stores, so the margin is derived to land on that price.
  //
  // The cost itself is read off the warehouse, oldest batches first — through the
  // same `stockCostFor` the card runs before Save, so the row does not change
  // under the admin the moment it is stored. A product with no batches has no
  // cost, and gets none: an invented number dressed up as a warehouse figure is
  // worse than no number at all, and two sides inventing separately is worse still.
  // Выбранные куски — это то, ЧЕМ строка уже покрыта; остальное добирает FIFO из
  // партий. Порядок именно такой: обрезки, партии, FIFO (Р9). Кусок и партию
  // выбрали руками, и подменять их очередью, которая пришла раньше, значило бы
  // отменить решение менеджера.
  //
  // Р4: склад отдаёт долю куска в единице ПАРТИИ — `offcutAllocation` считает материал
  // `resolveOffcutMaterial`'ом по `batch.uomId`, а цену берёт ценой партии за её
  // единицу. В строку доля входит ЗДЕСЬ, и здесь же переходит границу — той же парой
  // и тем же снимком меры (Р3), что доли FIFO в `coverFromStock`: количество и цена
  // вместе, иначе строка ответила бы деньгами за тонну на вопрос о килограммах.
  // Перевод стоит ДО проверки `OFFCUTS_EXCEED_QUANTITY` ниже: она сравнивает сумму
  // долей с `data.quantity`, то есть с количеством в единице СТРОКИ.
  const chosen = mockOffcutAllocations(data.productId, data.offcutIds ?? []).map((a) => ({
    ...a,
    ...fifoShareInLineUnit(a, unitId, measure),
  }))
  // Кусков набрали больше, чем в строке. Отказ, а не усечение: обрезок неделим —
  // урезать аллокацию до количества строки значит списать половину куска, которого
  // в природе нет, а молча выбросить лишний кусок значит потерять выбор менеджера.
  // Сравнение — правилом количества (`roundQuantity`), как у инварианта `recalcOrder`:
  // до сотых обрезок 1,00008 кг проходил под строку 1 кг и падал 500 уже на записи.
  if (
    chosen.length > 0 &&
    roundQuantity(chosen.reduce((sum, a) => sum + a.quantity, 0)) > roundQuantity(data.quantity)
  ) {
    throw refuse('OFFCUTS_EXCEED_QUANTITY')
  }
  // Выбранные партии — проверены и переведены в единицу строки до первой записи
  // (контракт §1, правило 6), тем же снимком меры (Р3) и той же границей
  // `fromWarehouseQuantity` (Р4), что и всё остальное в строке. Свободное — из
  // списка предложений, а не своей формулой.
  const picked = resolveBatchPicks({
    productId: data.productId,
    unit: data.unit,
    measure,
    quantity: data.quantity,
    picks: data.batchPicks ?? [],
  })
  // Единица и мера строки уходят на границу вместе с количеством (Р4): без них
  // `coverFromStock` не может ни спросить склад в единице ПАРТИИ, ни перевести
  // ответ в единицу строки, и молча кладёт тонны в килограммы (задача 5б).
  const covered = coverFromStock(order, {
    id: null,
    productId: data.productId,
    quantity: data.quantity,
    unit: data.unit,
    measure,
    shippedQuantity: 0,
    allocations: [...chosen, ...picked],
  })
  const { unitCost, costSource } = covered

  // What the admin decided, not what was derived from it: a catalogue price, or
  // a markup when the product carries no price. Never both — two ways to say the
  // same thing can disagree, and then the line follows whichever is read first.
  const seed =
    data.marginPercent !== undefined
      ? { marginPercent: data.marginPercent, manualUnitPrice: null }
      : pricingSeedFor(unitCost, data.unitPrice)

  const priceUomId = fullProduct.priceUomId ?? null
  const item = buildItem({
    // A line the warehouse cannot fully cover is costed partly on a guess, and
    // says so — the covered part still carries its real batches.
    costSource,
    measure,
    priceUomId,
    id: `oi-${order._nextLineSeq}`,
    lineNumber: order._nextLineSeq,
    productId: data.productId,
    productName: productName ?? data.productId,
    quantity: data.quantity,
    unit: data.unit,
    unitCost,
    ...seed,
    discountPercent: data.discountPercent ?? order.defaultDiscountPercent,
    // The caption on a warehouse cost is the base currency, not the currency the
    // product is SOLD in — see `baseCurrencyOf`. Reading it off the product put a
    // sale-price currency on a warehouse-derived number.
    receivedCurrency: baseCurrencyOf(mockGetSettings()),
    // Which batches this line consumes. FIFO routinely spans several, and without
    // the breakdown a partial shipment cannot write off the very batches it took.
    //
    // `batchId` здесь не передаётся: это проекция первой доли раскладки, и ставит
    // её `projectItem` — из раскладки, а не из запроса (Р9). Поле в запросе
    // выражало только «партия целиком», а частичный выбор — это `batchPicks`.
    allocations: covered.allocations,
  })
  // Checked BEFORE it goes into the store: `recalcOrder` validates every line and
  // throws, and a line pushed first would stay behind and take every later
  // recalculation of this order down with it.
  validateLine(toPricingLine(item))
  order._nextLineSeq++
  order.items.push(item)
  recalcOrder(order)
  bumpVersion(order)
  // What the warehouse cannot cover is written down as a shortage: the order can
  // be taken, but nobody may ship goods that are not there, and a shortage with
  // no record is one nobody will ever buy. Filed after the line is in the store,
  // not before — a refusal must not leave a purchase request behind it.
  syncShortages(order, data.productId)
  return clone(item)
}

/**
 * Line edit. Every price-moving field goes through the pricing module, so the
 * documented rules apply here too: a price edit becomes a discount, a margin
 * edit reprices, a cost change cannot move a locked price, and a frozen line
 * refuses the edit instead of accepting it quietly.
 *
 * `unitPrice` / `totalPrice` / `discount` are projections and are ignored as
 * input — the caller sends `manualUnitPrice`, `discountPercent`, `marginPercent`.
 */
export function mockUpdateOrderItem(
  orderId: string,
  lineId: string,
  delta: LineEditPayload,
): OrderItem {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, delta.version)
  const idx = order.items.findIndex((i) => i.id === lineId)
  if (idx === -1) throw refuse('ORDER_ITEM_NOT_FOUND')

  // Everything the body claims, checked before anything acts on it — §1, rule 6.
  validateLineEdit(delta)

  const before = order.items[idx]!
  // ── Смена единицы: отказы ДО первой записи (§1, правило 6) ───────────────
  //
  // Сервер отвечает за всё, что клиент мог не проверить, и отвечает ДО того,
  // как что-нибудь изменится: отказ не вправе оставить ни строку, ни запись о
  // дефиците, ни поднятую версию заказа.
  //
  // Справочник единиц спрашивается здесь, а не в `unitChangeRefusal`: настройки
  // арендатора есть у сервера и нет у строки. Остальные три отказа — правило
  // домена, и у него один экземпляр на проект (`unitChangeRefusal`): карточка
  // отказывает тем же правилом, не отправляя запрос.
  if (delta.unit !== undefined) {
    const nextUnitId = uomIdFromOrderLineUnit(delta.unit)
    if (!mockGetSettings().uoms.some((u) => u.id === nextUnitId)) {
      throw refuse('UNIT_NOT_IN_CATALOG')
    }
    const refusal = unitChangeRefusal(before, nextUnitId)
    if (refusal) throw refuse(refusal)
  }

  // Typing a cost by hand is behind a right, and it is refused here rather than in
  // the card: the button is a suggestion, the server is the answer.
  // `manualUnitCost: null` is the wire form of "back to the warehouse figure" —
  // still a cost decision, so it goes through the same right.
  const settingCost = delta.manualUnitCost !== undefined
  const actor = settingCost ? requireRight('manualCost') : null

  // Applied to a copy and swapped in only once every edit went through: a delta
  // carrying two edits must not leave the first one applied and the second refused.
  const draft = clone(before)
  const ctx = lineEditContext(order, delta)
  for (const op of deltaToOps(delta, 'item')) {
    // Выбор партий — единственная правка, которую применяет не `applyLineEdit`, а
    // сам сервер: разбор пиков спрашивает склад, а у чистой функции склада нет.
    // Карточка делает то же самое из предложений и лестницы добора, которые ей
    // прислал сервер, и `expectSameOnBothSides` сторожит, чтобы два ответа на один
    // вопрос не разошлись. Операция стоит ПОСЛЕ количества (`deltaToOps`): сколько
    // долей помещается в строку, решает количество.
    if (op.field === 'batchPicks') {
      rebuildFromBatchPicks(order, draft, op.picks)
      continue
    }
    applyLineEdit(draft, op, ctx)
  }

  // The one non-pricing field that passes through untouched. `unit` is no longer
  // one of them: it travelled this way until stage 1, task 5г, and a line whose
  // caption changed while its quantity, its cost and its price stayed in the old
  // unit lied about all three. It is an edit now and it went through `deltaToOps`
  // above — first in the list, before the quantity.
  if (delta.productName !== undefined) draft.productName = delta.productName

  order.items[idx] = draft
  if (actor && draft.unitCost !== before.unitCost) {
    // The line goes in the property, not smuggled into "old value": the history
    // table reads as date · who · what · from · to, and "what" is this line's cost.
    recordInHistory(
      order,
      {
        ru: `Себестоимость вручную — ${draft.productName}`,
        en: `Manual cost — ${draft.productName}`,
        lt: `Rankinė savikaina — ${draft.productName}`,
      },
      String(before.unitCost),
      `${draft.unitCost} — ${draft.manualCostReason ?? '—'}`,
      actor,
      'cost',
    )
  }
  // A grown line gets batches for the units it gained; a shrunk one gives its
  // surplus hold back. Holding MORE stays the reservation's job, not an edit's.
  topUpAllocation(order, draft)
  trimHoldToLine(orderId, draft)
  recalcOrder(order)
  bumpVersion(order)
  // Whatever the shelf still cannot cover, restated: growing a line files what it
  // could not get, and shrinking one takes back what it no longer needs.
  syncShortages(order, draft.productId)
  return clone(draft)
}

/** Same rules for services — they are lines like any other. */
export function mockUpdateOrderService(
  orderId: string,
  serviceLineId: string,
  delta: LineEditPayload,
): OrderService {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, delta.version)
  const idx = order.services.findIndex((s) => s.id === serviceLineId)
  if (idx === -1) throw refuse('ORDER_SERVICE_NOT_FOUND')

  // The same validator as goods: one rule written twice is how the last six of
  // these were missed.
  validateLineEdit(delta)

  const before = order.services[idx]!
  // The `manualCost` right, asked here for the same reason `PATCH /items/:id`
  // asks it: §5 says the server checks the two write rights itself, and §1 rule 6
  // says it checks them in the function that writes. A service's cost is typed by
  // hand by definition — that is not a reason to stop asking who may type it. The
  // card already refuses the cell to a role without the right, and a rule the
  // client keeps and the server does not is the shape this module keeps growing.
  //
  // A reason is not demanded, and that IS by definition: a reason exists to say
  // why a warehouse figure was overridden, and a service has no warehouse figure.
  const actor = delta.unitCost !== undefined ? requireRight('manualCost') : null

  const draft = clone(before)
  const ctx = lineEditContext(order, delta)
  for (const op of deltaToOps(delta, 'service')) {
    applyLineEdit(draft, op, ctx)
  }

  order.services[idx] = draft
  // A right that leaves no trace is a right nobody can audit — the same entry
  // goods get, and it was missing here alongside the check itself.
  if (actor && draft.unitCost !== before.unitCost) {
    recordInHistory(
      order,
      {
        ru: `Себестоимость вручную — ${draft.serviceName}`,
        en: `Manual cost — ${draft.serviceName}`,
        lt: `Rankinė savikaina — ${draft.serviceName}`,
      },
      String(before.unitCost),
      String(draft.unitCost),
      actor,
      'cost',
    )
  }
  recalcOrder(order)
  bumpVersion(order)
  return clone(draft)
}

/**
 * Refuses an id it does not know rather than reporting success.
 *
 * A deletion accepted as a no-op is indistinguishable from one that worked: the
 * card said "saved", reloaded, and the line the admin had just removed was back
 * on screen with the order's total still counting it.
 *
 * And refuses a line that has gone out on paper — see `assertDeletable`.
 */
export function mockDeleteOrderItem(
  orderId: string,
  lineId: string,
  /** The order version the caller was looking at — contract §3. */
  version?: number,
): void {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, version)
  const idx = order.items.findIndex((i) => i.id === lineId)
  if (idx === -1) throw refuse('ORDER_ITEM_NOT_FOUND')
  const removed = order.items[idx]!
  assertDeletable(removed)
  order.items.splice(idx, 1)
  // The line is gone; anything it was holding is nobody's and goes back — and so
  // is anything it asked somebody to buy. A reservation and a shortage are both
  // things the line produced, and a delete that takes back only one of them
  // leaves the buying list ordering goods for a line that no longer exists.
  releaseLine(orderId, lineId)
  recalcOrder(order)
  bumpVersion(order)
  syncShortages(order, removed.productId)
}

/**
 * The freeze covers removal too, and the server is where it is enforced: a hidden
 * button is a suggestion, and this one was not even hidden.
 *
 * Deleting a shipped line left the waybill naming a line that no longer existed,
 * the 'sale' movements holding goods off the shelf for it, and the client's
 * invoice asking for money the order no longer contained. The refusal names the
 * obstacle, because each one has its own way back — cancel the shipment, which
 * returns the goods and withdraws the document, and the line deletes freely.
 */
function assertDeletable(line: OrderItem | OrderService): void {
  const pricing = toPricingLine(line)
  if (canDeleteLine(pricing)) return
  // One predicate decides it — the card reads the same one. This only picks
  // which of the two obstacles to name.
  throw refuse(pricing.shippedQuantity > 0 ? 'LINE_HAS_SHIPMENT' : 'LINE_ON_INVOICE')
}

// ─── Services ───

export function mockAddOrderService(
  orderId: string,
  data: {
    serviceId: string
    quantity: number
    price?: number
    discountPercent?: number
    /** The order version the caller was looking at — see `assertVersion`. */
    version?: number
  },
): OrderService {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, data.version)
  requireFiniteNumbers({
    quantity: data.quantity,
    price: data.price,
    discountPercent: data.discountPercent,
  })
  // Same refusal as `mockAddOrderItem`. A rule written for one entity and
  // forgotten next door is the commonest defect in this module (contract §1,
  // rule 6) — and `validateLine` does not catch it: it tests `quantity < 0`.
  if (data.quantity === 0) throw refuse('ZERO_QUANTITY')
  // From the catalogue, and refused if it is not in it: falling back to some
  // other service stored the line under a name nobody picked.
  const svcEntry = serviceEntry(data.serviceId)
  const price = data.price ?? svcEntry.price
  const service = buildService({
    id: `os-${order._nextServiceSeq}`,
    serviceId: data.serviceId,
    serviceName: svcEntry.name,
    quantity: data.quantity,
    unitCost: svcEntry.cost,
    ...pricingSeedFor(svcEntry.cost, price),
    discountPercent: data.discountPercent ?? order.defaultDiscountPercent,
  })
  validateLine(toPricingLine(service))
  order._nextServiceSeq++
  order.services.push(service)
  recalcOrder(order)
  bumpVersion(order)
  return clone(service)
}

/** Same rules as `mockDeleteOrderItem`: an unknown id is a refusal, and a service
 *  the client has an invoice for is not removed behind the document's back. */
export function mockDeleteOrderService(
  orderId: string,
  serviceId: string,
  /** The order version the caller was looking at — contract §3. */
  version?: number,
): void {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, version)
  const idx = order.services.findIndex((s) => s.id === serviceId)
  if (idx === -1) throw refuse('ORDER_SERVICE_NOT_FOUND')
  assertDeletable(order.services[idx]!)
  order.services.splice(idx, 1)
  recalcOrder(order)
  bumpVersion(order)
}

// ─── Audit ───

/**
 * `DELETE /orders/:id/audit/:entryId` — one record, named by its own id.
 *
 * It used to take the entry's POSITION, and a position is not a name for a
 * record other people are deleting from. Two clients read the same four-entry
 * history; the first deletes entry 1, every index below it slides up by one, and
 * the second — asking, correctly, for what it read at 2 — takes the neighbour
 * and leaves its own. Nobody is told, because a position always names something.
 *
 * An address that names nothing is refused, for the reason `DELETE /items/:id`
 * refuses an unknown line: a silent success cannot be told apart from "it was
 * already gone", and the caller that got its id from a stale list needs to hear
 * that its list is stale (§4.1).
 */
export function mockDeleteOrderAuditEntry(
  orderId: string,
  entryId: string,
  /** The order version the caller was looking at — contract §3. */
  version?: number,
): void {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, version)
  const idx = order.auditLog.findIndex((entry) => entry.id === entryId)
  if (idx === -1) throw refuse('ORDER_AUDIT_ENTRY_NOT_FOUND')
  order.auditLog.splice(idx, 1)
  bumpVersion(order)
}

// ─── Files ───

let fileSeq = 1

export function mockAddOrderFile(
  orderId: string,
  fileId: string,
  originalName?: string,
  /** The order version the caller was looking at — contract §3. */
  version?: number,
): OrderFile {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, version)
  const file: OrderFile = {
    id: `ord-file-${fileSeq++}`,
    name: originalName ?? `File ${fileSeq - 1}`,
    fileId,
    url: '#',
    size: 0,
    mime: 'application/octet-stream',
    uploadedAt: new Date().toISOString(),
  }
  order.files.push(file)
  bumpVersion(order)
  return structuredClone(file)
}

export function mockRemoveOrderFile(
  orderId: string,
  fileId: string,
  /** The order version the caller was looking at — contract §3. */
  version?: number,
): void {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, version)
  const idx = order.files.findIndex((f) => f.fileId === fileId)
  // An id nobody knows is refused, like its two neighbours — the line deletion
  // and the history deletion both stopped answering "fine" to a request they had
  // not carried out. Here it was worse than untidy, and only the version made it
  // visible: the bump sat INSIDE the branch, so a removal that matched nothing
  // wrote nothing and stepped nothing, while the card stepped its own counter
  // regardless. From then on the card was a version ahead of the server, and
  // every later request of that save was refused as a conflict that never
  // happened.
  if (idx === -1) throw refuse('ORDER_FILE_NOT_FOUND')
  order.files.splice(idx, 1)
  bumpVersion(order)
}

// ─── Total allocation ───────────────────────────────────────────────────────

/**
 * Spreads a manually entered gross total across the editable lines.
 *
 * Returns the preview rows and the total the order will REALLY come to: with
 * VAT rounded to cents some gross amounts are unreachable (at 21% there is no
 * cent-exact net that grosses up to 100.00), and the admin has to be told rather
 * than handed a total a cent away from what they typed.
 */
export function mockAllocateOrderTotal(
  orderId: string,
  targetGross: number,
  /** The order version the caller was looking at — contract §3. */
  version?: number,
): {
  order: Order
  requestedGross: number
  achievedGross: number
  rows: Array<{ lineId: string; before: number; after: number }>
} {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, version)
  requireFiniteNumbers({ targetGross })

  const result = allocateGrossTotal(
    orderPricingLines(order),
    targetGross,
    order.vatMode,
    order.vatPercent,
  )

  // Matched by id, not by position: a positional match would silently put money
  // on the wrong line if the two lists were ever built in a different order.
  const byId = new Map<string, OrderItem | OrderService>(
    [...order.items, ...order.services].map((line) => [line.id, line]),
  )
  result.lines.forEach((pricing) => {
    const target = byId.get(pricing.id)
    if (!target) throw refuse('ALLOCATION_LINE_NOT_FOUND')
    applyPricing(target, pricing)
  })

  recalcOrder(order)
  bumpVersion(order)
  return {
    order: publicOrder(order),
    requestedGross: result.requestedGross,
    achievedGross: result.achievedGross,
    rows: result.rows,
  }
}

// ─── Correcting a frozen line ───────────────────────────────────────────────

/**
 * The only way past the freeze — model, sections 6, 11.4 and 12.
 *
 * A line goes rigid the moment it is named by a document the client holds: a
 * waybill for goods, an invoice for a service. That is the point of the freeze,
 * and it left exactly one problem — a price typed wrong before the truck left
 * could never be put right. The alternatives were both lies: split the line, which
 * only reaches the part that has not gone, or cancel the whole delivery, which
 * returns goods that never came back.
 *
 * So it is done in the open instead. Behind a right, with a reason that is
 * mandatory, written into the order's history, and — where the client is holding
 * a document — followed by a correcting invoice for the DIFFERENCE. The document
 * already issued is not rewritten; a second one adjusts it, and the two together
 * say what was really agreed.
 *
 * The warehouse is not touched at all. Nothing moved, so nothing moves back: this
 * corrects a figure, not a delivery. A wrong QUANTITY is a different operation —
 * cancel the shipment and send the right one.
 */
export function mockCorrectOrderLine(
  orderId: string,
  lineId: string,
  data: { unitPrice?: number; unitCost?: number; reason?: string; version?: number },
): OrderItem | OrderService {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, data.version)
  const item = order.items.find((i) => i.id === lineId)
  const service = item ? undefined : order.services.find((s) => s.id === lineId)
  const line = item ?? service
  if (!line) throw refuse('ORDER_ITEM_NOT_FOUND')
  requireFiniteNumbers({ unitPrice: data.unitPrice, unitCost: data.unitCost })

  const reason = data.reason?.trim() ?? ''
  // Checked before the right, so a user without it still learns what else is wrong.
  if (!reason) throw refuse('CORRECTION_REASON_REQUIRED')
  if (data.unitPrice === undefined && data.unitCost === undefined) {
    throw refuse('CORRECTION_NEEDS_CHANGE')
  }
  const actor = requireRight('correction')

  const before = toPricingLine(line)
  // An open line is edited the ordinary way. Letting this path touch one would put
  // a correcting document against a delivery that never happened, and skip every
  // check an ordinary edit makes on the way.
  if (canEditPrice(before) && !isCostFrozen(before)) throw refuse('LINE_NOT_FROZEN')

  // ── The plan ───────────────────────────────────────────────────────────────
  // Everything this operation would do is worked out before any of it is done —
  // §1 rule 3, and this is the one operation in the module that used to break it.
  // The price went onto the line, the correcting documents were issued after it
  // and the rollup came last, so a refusal from the second document left the line
  // repriced, the order's total stale and the difference on no document at all:
  // 20,00 € on a two-line invoice, 2 612,00 € once the fuzzer got hold of it
  // (contract §4.2.1). A refused correction has to leave the order untouched.

  // Cost first: the corrected price is expressed against the corrected cost, so
  // the margin that comes out of it is the one that was really earned.
  let pricing = before
  if (data.unitCost !== undefined) pricing = applyCostCorrection(pricing, data.unitCost, 'manual')
  if (data.unitPrice !== undefined) pricing = applyCorrection(pricing, data.unitPrice)
  // The corrected line has to be one the order can hold. `recalcOrder` validates
  // every line and it runs at the END of this operation — by which time the price
  // would already be stored.
  validateLine(pricing)

  // What each document that names this line would have said, before and after.
  // Through `calcLine` rather than a unit price multiplied out, for the reason
  // `shippedLineNet` exists: the stored price carries more decimals than it shows.
  const netFor = (state: PricingLine, quantity: number) => calcLine({ ...state, quantity }).lineNet

  const documents = item
    ? liveInvoicesCovering(order, item)
    : liveInvoicesCoveringService(order, line.id)

  // One correcting document per document the client is holding, each for the
  // difference on the quantity that document actually billed. A delivery that was
  // never invoiced needs none: there is nothing out there to adjust.
  const corrections =
    data.unitPrice === undefined
      ? []
      : documents
          .map((invoice) => {
            const quantity = item ? invoicedQuantityOf(order, invoice, item.id) : line.quantity
            return {
              invoice,
              delta: round2(netFor(pricing, quantity) - netFor(before, quantity)),
            }
          })
          .filter(({ delta }) => delta !== 0)

  // One document is adjusted once (§4.6). Asked here, where the answer still
  // costs nothing — this is the refusal that used to arrive after the write.
  for (const { invoice } of corrections) {
    if (hasCorrection(order, invoice.id)) throw refuse('INVOICE_ALREADY_CORRECTED')
  }

  // ── Everything is checked; from here on it only writes. ────────────────────
  applyPricing(line, pricing)
  if (item) projectItem(item)
  else projectService(line as OrderService)

  if (data.unitCost !== undefined && before.unitCost !== pricing.unitCost) {
    recordInHistory(
      order,
      {
        ru: `Корректировка себестоимости — ${lineNameOf(line)}`,
        en: `Cost correction — ${lineNameOf(line)}`,
        lt: `Savikainos korekcija — ${lineNameOf(line)}`,
      },
      String(before.unitCost),
      `${pricing.unitCost} — ${reason}`,
      actor,
      'cost',
    )
  }

  if (data.unitPrice !== undefined) {
    recordInHistory(
      order,
      {
        ru: `Корректировка цены — ${lineNameOf(line)}`,
        en: `Price correction — ${lineNameOf(line)}`,
        lt: `Kainos korekcija — ${lineNameOf(line)}`,
      },
      formatCents(netFor(before, 1)),
      `${formatCents(netFor(pricing, 1))} — ${reason}`,
      actor,
    )

    for (const { invoice, delta } of corrections) {
      mockCreateInvoice(order.id, {
        kind: 'correction',
        correctsInvoiceId: invoice.id,
        amountNet: delta,
        reason,
      })
    }
  }

  recalcOrder(order)
  bumpVersion(order)
  return clone(line)
}

function lineNameOf(line: OrderItem | OrderService): string {
  return 'productName' in line ? line.productName : line.serviceName
}

/** Documents the client still holds that name this goods line. */
function liveInvoicesCovering(order: StoreOrder, item: OrderItem): Invoice[] {
  return order.invoices.filter((invoice) => {
    if (invoice.kind === 'correction' || isWithdrawn(order, invoice.id)) return false
    const shipment = order.shipments.find((s) => s.id === invoice.shipmentId)
    return shipment?.lines.some((sl) => sl.lineId === item.id) ?? false
  })
}

/** How much of the line that document billed — the correction covers no more. */
function invoicedQuantityOf(order: StoreOrder, invoice: Invoice, lineId: string): number {
  const shipment = order.shipments.find((s) => s.id === invoice.shipmentId)
  return round2(
    shipment?.lines.reduce((sum, sl) => (sl.lineId === lineId ? sum + sl.quantity : sum), 0) ?? 0,
  )
}

// ─── Split a partially shipped line ─────────────────────────────────────────

/**
 * Cuts a partially shipped line into the part that left with the waybill and a
 * free remainder, so the remainder can be repriced without touching a printed
 * document.
 */
export function mockSplitOrderItem(
  orderId: string,
  lineId: string,
  shippedQuantity: number,
  /** The order version the caller was looking at — contract §3. */
  version?: number,
): { shipped: OrderItem; remainder: OrderItem } {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, version)
  const idx = order.items.findIndex((i) => i.id === lineId)
  if (idx === -1) throw refuse('ORDER_ITEM_NOT_FOUND')
  requireFiniteNumbers({ shippedQuantity })
  const item = order.items[idx]!

  const split = splitPricingLine(toPricingLine(item), shippedQuantity)
  // The batches follow the goods: the shipped part consumed the earliest ones.
  const allocations = splitAllocations(item.allocations, shippedQuantity)

  const shipped: OrderItem = { ...item, allocations: allocations.shipped }
  applyPricing(shipped, split.shipped)

  const remainder: OrderItem = {
    ...item,
    id: `oi-${order._nextLineSeq}`,
    lineNumber: order._nextLineSeq,
    allocations: allocations.remainder,
    documentIssued: false,
  }
  applyPricing(remainder, { ...split.remainder, id: remainder.id })
  order._nextLineSeq++

  order.items.splice(idx, 1, shipped, remainder)
  order.items.forEach((line, position) => {
    line.lineNumber = position + 1
  })
  // The shipped half owes nothing more, so it holds nothing; the remainder is a
  // fresh line and is reserved like any other.
  trimHoldToLine(orderId, shipped)
  recalcOrder(order)
  bumpVersion(order)
  return { shipped: clone(shipped), remainder: clone(remainder) }
}

// ─── Shipments ──────────────────────────────────────────────────────────────

export function mockGetShipments(orderId: string): Shipment[] {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  return clone(order.shipments)
}

/**
 * One truck leaves. This is the only thing that moves goods out of the order —
 * status-driven write-off calls it too, so there is a single path to the
 * warehouse instead of two.
 */
/**
 * Tops the batch breakdown up to cover the whole line — and re-reads what that
 * makes the line cost.
 *
 * A line that grows needs batches for the units it just gained, or they can be
 * neither reserved nor shipped and nobody is told why. Only the shortfall is
 * planned: the part already worked out — and especially the part already shipped
 * — is left exactly as it is, so an edit cannot re-plan goods that have gone.
 *
 * This runs on a partially shipped line too, and must: "the truck has left and
 * the client wants two more" is the case the whole model is built around. Adding
 * to the end of the breakdown cannot disturb the prefix the first truck took.
 *
 * The units that were just added come off real batches at real prices, so the
 * cost follows them — through `coverFromStock`, the one function that answers
 * this for every road a line gets stock by. The comment that used to stand here
 * said the cost was deliberately not re-read so the card's local preview would
 * agree with the server; what it actually bought was a line of 405 costed at the
 * first batch's 9,45, 123,00 under the truth and labelled "from stock". A preview
 * that agrees with a wrong number is not agreement.
 *
 * A cost named by a person is not re-read, and a cost that has gone out on paper
 * cannot move at all — that is what `correct` is for (§4.2.1).
 *
 * What it does NOT do is move the price. A quantity edit "keeps the price per
 * unit; the line total follows" — that is `applyQuantityEdit`'s own rule, and it
 * held until the cost started being re-read underneath it: on a line whose price
 * is computed, cost × margin IS the price, so a blend two cents dearer quietly
 * repriced goods the admin had already agreed. The units that were in the line
 * did not get more expensive; only the average did, because cheaper ones ran out
 * and dearer ones were added. So the price stays where it was and the planned
 * margin takes the difference — the same rule §4.2.1 states for a corrected cost
 * and the same shape `pricingSeedFor` uses at creation, where the price is the
 * decision and the margin is derived from it.
 *
 * This is also the only honest answer to a second question: the card cannot
 * predict this figure. Which batches the shelf offers next is warehouse
 * knowledge, and reproducing the blend in the browser would be a second copy of
 * this very function — the mistake at the root of every finding in this audit.
 * Holding the price means the card does not have to predict it: what it showed
 * is what gets stored, and the cost it could not know shows up where it belongs,
 * in the margin the server sends back.
 */
function topUpAllocation(order: StoreOrder, item: OrderItem): void {
  const before = round2(item.allocations.reduce((sum, a) => sum + a.quantity, 0))
  const covered = coverFromStock(order, item)
  item.allocations = covered.allocations
  // Only when the shelf really answered: an edit that added no batches has
  // nothing new to say about the cost, and rewriting it anyway would move the
  // figure on every unrelated save.
  const after = round2(item.allocations.reduce((sum, a) => sum + a.quantity, 0))
  if (after <= before) return
  settleCostOnItem(item, covered)
}

/**
 * Себестоимость строки после того, как полка ответила: цена держится, разницу
 * берёт наценка. Само правило — `settleStockCost` в `orderLines.ts`, общее с
 * карточкой; здесь только запись трёх полей, которые оно меняет.
 *
 * Зовут его двое: добор остатка (`topUpAllocation`) и пересборка раскладки по
 * выбранным партиям. Второй зовёт его БЕЗ сторожа «новых долей не прибавилось»:
 * выбор партий меняет не количество долей, а то, ЧЕМ строка покрыта, и
 * себестоимость обязана переехать вслед за выбором, даже когда сумма долей та же.
 */
function settleCostOnItem(
  item: OrderItem,
  covered: { unitCost: number; costSource: CostSource },
): void {
  const settled = settleStockCost(toPricingLine(item), covered)
  item.unitCost = settled.unitCost
  item.costSource = settled.costSource
  item.marginPercent = settled.marginPercent
}

/**
 * Which batches a line draws on, and what they make it cost.
 *
 * ONE function answers that, for every road a line gets stock by — being created,
 * and being grown (contract §4.2, rule 3). It used to be answered in two places,
 * and the second knew none of the first's rules: it read availability without
 * noticing that the line asking already stood on the batch in its own breakdown,
 * so it handed the same 305 units out a second time; it filed no shortage; and it
 * left `costSource` saying "stock" over a number the warehouse had never given.
 * The same order reached by two roads has to come back with the same figures.
 *
 * The cost is stored with room to spare and shown in cents (§7). Rounded to the
 * cent before it is multiplied by the quantity, a weighted 9,753703… becomes 9,75
 * and the order's cost lands 1,50 below the batches it is made of.
 */
/**
 * What this line already claims and has not shipped, per batch.
 *
 * Not free shelf, and the physical remainder cannot say so — a breakdown is not
 * a reservation — so the asking line has to declare it, or FIFO offers it the
 * batch it is already standing on. That is finding 3 in one sentence: the same
 * 305 units handed out twice, a cost 3,1% under the truth, labelled `stock`.
 */
function claimedByLine(
  allocations: OrderLineAllocation[],
  shippedQuantity: number,
): Map<string, number> {
  const claimed = new Map<string, number>()
  for (const a of splitAllocations(allocations, shippedQuantity).remainder) {
    if (a.batchId) claimed.set(a.batchId, round2((claimed.get(a.batchId) ?? 0) + a.quantity))
  }
  return claimed
}

/**
 * Everything the shelf would still give this line, oldest batch first.
 *
 * The same question `coverFromStock` asks, asked open-ended: not "cover these
 * four more" but "and then what?". It goes out with the order so a card can show
 * what a quantity change will really cost without asking again per keystroke and
 * without running FIFO itself — the rule (which batches, minus other orders'
 * holds, minus this line's own claims) is answered here, once, and the card only
 * takes units off the front of the answer.
 *
 * Never stored: the shelf moves under it, and a kept copy would be a promise the
 * warehouse never made (§1, rule 5).
 *
 * Выражена в единице СТРОКИ (Р4), как и всякий `OrderLineAllocation`: потребитель
 * (`settleCostAfterQuantity` в `composables/useOrderCard.ts`) сравнивает ступеньку
 * с нехваткой, посчитанной из `line.quantity`, и кладёт её прямо в раскладку. Склад
 * же называет и количество, и цену в единице ПАРТИИ, поэтому переход делает пара
 * границы — `claimsInBatchUnits` на входе и `fifoShareInLineUnit` на выходе.
 */
function topUpLadder(order: StoreOrder, item: OrderItem): OrderLineAllocation[] {
  // `free` — вопрос к СКЛАДУ: сколько металла лежит на полке. Он остаётся в
  // единице ПАРТИИ и переводить его нельзя — FIFO обходит те же остатки в той же
  // единице, и перевод здесь спросил бы у склада чужое число.
  const free = batchesForProduct(item.productId).reduce((sum, b) => sum + b.quantityRemaining, 0)
  if (free <= 0) return []
  // Один вопрос о единицах на оба края границы — ровно как в `coverFromStock`.
  const lineUomId = uomIdFromOrderLineUnit(item.unit)
  const fifo = mockFifoAllocation(item.productId, free, {
    exceptLine: { orderId: order.id, lineId: item.id },
    // Вход границы (Р4): `claimedByLine` читает раскладку строки, то есть считает
    // в единице СТРОКИ, а FIFO вычитает заявку из остатка партии в единице ПАРТИИ.
    // Без перевода строка на 100 кг объявляла бы заявку в сто ТОНН, и партия, на
    // которой она же и стоит, выпадала бы из лестницы целиком.
    claimed: claimsInBatchUnits(
      claimedByLine(item.allocations, item.shippedQuantity),
      lineUomId,
      item.measure,
    ),
  })
  return fifo.allocations.map((a) => {
    // Выход границы (Р4): ступенька — `OrderLineAllocation`, то есть единица
    // СТРОКИ. Количество и цена переводятся ОДНИМ снимком меры: лестница, которая
    // умножила количество и оставила цену, обещала бы килограммы по цене за тонну.
    const inLine = fifoShareInLineUnit(a, lineUomId, item.measure)
    return {
      batchId: a.batchId,
      batchNumber: allocationBatchNumber(a),
      offcutId: a.offcutId ?? null,
      quantity: inLine.quantity,
      unitCost: inLine.unitCost,
      currency: a.currency,
      source: a.source,
      // Лестница добора — предложение очереди: выбором руками станет то, что
      // клиент возьмёт с неё и запишет в `batchPicks` (Р9), а не сама лестница.
      pinned: false,
    }
  })
}

function coverFromStock(
  order: StoreOrder,
  line: {
    id: string | null
    productId: string
    quantity: number
    /**
     * Единица, в которой выражено `quantity`, — короткий код строки (`'kg'`),
     * а не id справочника. В id его переводит `uomIdFromOrderLineUnit` — одна
     * сторона правила, а не второй его экземпляр.
     */
    unit: string
    /** Снимок меры строки (Р3). `null` — переводить нечего, множитель 1. */
    measure: LineMeasure | null
    shippedQuantity: number
    allocations: OrderLineAllocation[]
  },
): { allocations: OrderLineAllocation[]; unitCost: number; costSource: CostSource } {
  const merged = line.allocations.map((a) => ({ ...a }))
  // Количество строки хранится с точностью `roundQuantity` (шесть знаков), а не до
  // сотых: `round2` здесь обрезал бы недостачу 0,333333 до 0,33.
  const missing = roundQuantity(line.quantity - merged.reduce((sum, a) => sum + a.quantity, 0))
  // Один вопрос о единицах на оба края границы: и для запроса к складу, и для
  // перевода ответа единица строки одна и та же.
  const lineUomId = uomIdFromOrderLineUnit(line.unit)

  if (missing > 0) {
    // Вход границы: `missing` посчитано в единице СТРОКИ, а FIFO обходит остатки
    // партий в единице ПАРТИИ. Без перевода строка 100 кг спрашивала бы у склада
    // 100 тонн, а строка 0,1 т — 0,1 кг.
    const asked = toWarehouseQuantity(missing, lineUomId, line.measure)
    const fifo = mockFifoAllocation(line.productId, asked, {
      exceptLine: line.id ? { orderId: order.id, lineId: line.id } : undefined,
      claimed: claimsInBatchUnits(
        claimedByLine(merged, line.shippedQuantity),
        lineUomId,
        line.measure,
      ),
    })
    // One entry per batch, in the order consumed. Two entries for one batch would
    // still add up, but every rule read per entry — how much shipped, how much is
    // held — would see half the story. EXCEPT a share chosen by hand (Р9): FIFO never
    // grows it, else its `pinned: true` covered units nobody chose. Top-ups land beside.
    // Выход границы (Р4). Каждый перевод округлён `roundQuantity`, и путь
    // строка → партия → строка не возвращает исходное: 120 кг / 47,1 = 2,547771 шт,
    // × 47,1 = 120,000014 кг — раскладка больше строки на 14 мг, и `recalcOrder`
    // отказывает `ALLOCATION_EXCEEDS_QUANTITY`. Склад ответил ровно тем, что у
    // него спросили, в своей единице, — значит доли в единице строки складываются
    // ровно в `missing`: погрешность обратного перевода уходит в последнюю долю.
    // Склад, отдавший БОЛЬШЕ спрошенного, не выравнивается — это нарушение, и его
    // ловит инвариант `recalcOrder`.
    const shares = fifo.allocations.map((a) => ({
      a,
      inLine: fifoShareInLineUnit(a, lineUomId, line.measure),
    }))
    const given = roundQuantity(fifo.allocations.reduce((sum, a) => sum + a.quantity, 0))
    if (shares.length > 0 && given === roundQuantity(asked)) {
      const before = shares.slice(0, -1).reduce((sum, s) => sum + s.inLine.quantity, 0)
      shares[shares.length - 1]!.inLine.quantity = roundQuantity(missing - before)
    }
    for (const { a, inLine } of shares) {
      const existing = merged.find((m) => !m.pinned && sameSource(m, a))
      if (existing) {
        existing.quantity = roundQuantity(existing.quantity + inLine.quantity)
        continue
      }
      merged.push({
        batchId: a.batchId,
        batchNumber: allocationBatchNumber(a),
        offcutId: a.offcutId,
        quantity: inLine.quantity,
        unitCost: inLine.unitCost,
        currency: a.currency,
        source: a.source,
        // Добор недостающего — это FIFO по определению; выбор руками уже в
        // `merged` и приходит со своей отметкой.
        pinned: false,
      })
    }
  }

  // `stockCostFor` still decides WHAT the figure is — a cost of nothing is no
  // cost, and a line the shelf cannot fully cover carries an estimate. Only the
  // precision it is kept at differs; the cent is for showing. Сама арифметика —
  // `costFromAllocations`, общая с карточкой и с пересборкой выбора партий.
  return { allocations: merged, ...costFromAllocations(merged, line.quantity) }
}

/**
 * Files what this order cannot cover for one product — and nothing else.
 *
 * The record says "Order X" and names a product, which is all it can say, so it
 * is rewritten from the lines rather than added to. That is what makes it
 * disappear when it should: a line that shrank, or went away, or an order that
 * was deleted, takes its share of the shortage with it (§4.2). Left behind, it
 * asks somebody to buy goods for an order nobody can open.
 *
 * The gap is read off the breakdown — quantity the batches did not cover — and
 * not asked of the warehouse a second time: the two questions would drift apart
 * the moment somebody else reserved something in between.
 *
 * Р4: запись дефицита — складской факт, поэтому количество в ней выражено в
 * единице ПАРТИИ, а недостача строки считается в единице СТРОКИ. Граница одна и
 * проходит внутри цикла: каждый `gap` переводится `toWarehouseQuantity` ДО того,
 * как попадёт в сумму. Две строки одного товара вправе быть выражены в разных
 * единицах — тонны и килограммы, — и сложение до перевода сложило бы их как
 * одинаковые числа.
 */
function syncShortages(order: StoreOrder, productId: string): void {
  clearShortages({ orderId: order.id, productId })
  let missing = 0
  let productName = ''
  let uomId = ''
  for (const item of order.items) {
    if (item.productId !== productId) continue
    // Недостача строки — КОЛИЧЕСТВО, а не деньги: округлять её копейками значит
    // терять третий знак у тонн и метров. 1000 кг недостачи — это 1 т, но 1001,5 кг
    // у товара в тоннах — 1,0015 т, и `round2` превращал это в 1,001 (замер:
    // запись говорила «2», а две строки вместе просили 2,0015). Складское округление
    // то же, что у остальных количеств на этой стороне (`roundQuantity`, шесть знаков).
    const gap = roundQuantity(
      item.quantity - item.allocations.reduce((sum, a) => sum + a.quantity, 0),
    )
    if (gap <= 0) continue
    // Единица строки — тот же id справочника без начала, что и везде на границе:
    // `uomIdFromOrderLineUnit` — обратная сторона того, чем строка заказа этот код
    // и получила, а не второе правило рядом с первым.
    const lineUomId = uomIdFromOrderLineUnit(item.unit)
    // Two lines of one product are two claims on the same shelf, so what they
    // lack adds up — `max` of the two would send somebody shopping for less than
    // the order needs. Складываются они уже на стороне партии: килограммы и
    // тонны до перевода — разные величины, записанные одинаковыми цифрами.
    // Округление здесь складское (`roundQuantity`, шесть знаков), а не денежное:
    // один килограмм недостачи у товара в тоннах — это 0,001 т, и `round2`
    // обнулил бы его, то есть недостача исчезла бы вовсе.
    missing = roundQuantity(missing + toWarehouseQuantity(gap, lineUomId, item.measure))
    productName = productName || item.productName
    // Единица записи — единица ПАРТИИ, то есть база снимка меры строки (Р3).
    // Меры нет — переводить было нечего, множитель 1, и единицы совпадают.
    uomId = uomId || (item.measure?.baseUomId ?? lineUomId)
  }
  if (missing <= 0) return
  // Дефицит — складская запись, и единицу он хранит ссылкой на справочник (п. 4d).
  recordShortage({
    productId,
    productName,
    quantity: missing,
    uomId,
    orderId: order.id,
  })
}

/**
 * A hold may never outlast what it is for.
 *
 * Shrink a line and the goods it no longer needs go back on the shelf. Without
 * this they stay promised to an order that will never take them — invisible to
 * everyone, because a reservation is only ever seen through what it subtracts.
 */
function trimHoldToLine(orderId: string, item: OrderItem): void {
  // Р4: долг строки — в единице СТРОКИ, хват — в единице ПАРТИИ. Сравниваются
  // они в единице строки (туда переводится хват), а излишек уходит обратно в
  // единицу партии — `releaseFromLine` списывает его со складских записей.
  // Обратный перевод НЕ оборачивается в `round2`: у товара, который хранится в
  // тоннах, излишек в один килограмм — это 0,001 т, и копеечное округление
  // превратило бы его в ноль, то есть хват остался бы висеть навсегда.
  const owed = round2(item.quantity - item.shippedQuantity)
  const held = batchQuantityInLineUnit(reservedForLine(orderId, item.id), item)
  if (held > owed) {
    releaseFromLine(orderId, item.id, lineQuantityInBatchUnit(round2(held - owed), item))
  }
}

/** One line of a shipment as it would happen, with the batches it would take. */
export interface ShipmentPlanLine {
  lineId: string
  productName: string
  unit: string
  quantity: number
  consume: OrderLineAllocation[]
  /**
   * Наибольшее количество ОТ НАЧАЛА запроса, которое это же списание примет.
   *
   * Не «остаток минус недостача»: недостача складывается со всей разбивки, а
   * потребляют её префиксом. Партия, свободная наполовину, обрывает строку ВНУТРИ
   * своей аллокации — за неё уже не добраться, и то, что стоит за ней, в предложение
   * не входит, хотя в вычитание входило.
   *
   * Считается здесь же, в том цикле, который решает по каждой аллокации: отдельный
   * проход по разбивке был бы вторым экземпляром того же правила и разошёлся бы с
   * ним — а расхождение здесь означает диалог, предлагающий количество, которое
   * списание отклонит.
   */
  offerable: number
}

export interface ShipmentPlan {
  lines: ShipmentPlanLine[]
  shortages: ShipmentShortage[]
}

/**
 * Works out what a shipment would consume, without moving anything.
 *
 * A shipment writes stock off the warehouse, and half a shipment — goods gone
 * from one batch, the next batch refusing — is not something a ledger recovers
 * from. So the whole thing is planned first and written afterwards.
 *
 * A shortage comes back as DATA, not as an exception: the admin has to be shown
 * what is missing and how much, and only then refused. A caller mistake — an
 * unknown line, a negative quantity, more than the line has left — still throws.
 */
export function planShipment(
  order: StoreOrder,
  requested: Array<{ lineId: string; quantity: number }>,
): ShipmentPlan {
  const lines: ShipmentPlanLine[] = []
  const shortages: ShipmentShortage[] = []
  const seen = new Set<string>()

  for (const shipLine of requested) {
    const item = order.items.find((i) => i.id === shipLine.lineId)
    if (!item) throw refuse('ORDER_ITEM_NOT_FOUND')
    // The same line twice in one shipment reads its remaining quantity twice from
    // the same starting point, so two 3s pass a check for 5 — and each takes the
    // same slice of the breakdown, writing the same units off the shelf twice.
    // Caught here, before the movements; the line validation at the end of the
    // operation would catch it only after the goods were gone.
    if (seen.has(shipLine.lineId)) throw refuse('DUPLICATE_SHIPMENT_LINE')
    seen.add(shipLine.lineId)
    // Before the comparison, because `NaN <= 0` is false and `Infinity <= 0` is
    // false: the quantity that is not a number is exactly the one the positive
    // check waves through. Planning happens before anything moves, so a refusal
    // here leaves the warehouse and the order untouched.
    requireFiniteNumbers({ quantity: shipLine.quantity })
    if (shipLine.quantity <= 0) throw refuse('SHIPMENT_QUANTITY_MUST_BE_POSITIVE')
    const remaining = round2(item.quantity - item.shippedQuantity)
    if (shipLine.quantity > remaining) throw refuse('SHIPMENT_EXCEEDS_REMAINING')

    // The part of the breakdown this shipment takes: whatever earlier shipments
    // already consumed is skipped, so the second truck writes off the next
    // batches rather than the same ones again.
    const unshipped = splitAllocations(item.allocations, item.shippedQuantity).remainder
    // Сколько куска осталось неотгруженным — целиком, до нарезки под эту машину.
    // Кусок неделим: он либо уезжает весь, либо не уезжает вовсе, и «половина куска»
    // в срезе означает, что в эту машину он не поместился, а не что его нет.
    const wholePieces = new Map<string, number>()
    for (const allocation of unshipped) {
      if (!allocation.offcutId) continue
      const already = wholePieces.get(allocation.offcutId) ?? 0
      wholePieces.set(allocation.offcutId, round2(already + allocation.quantity))
    }
    const consume: OrderLineAllocation[] = []
    let missing = shipLine.quantity
    // Предложение собирается тем же проходом: `at` — сколько количества уже позади,
    // `offerable` — последняя точка, до которой списание доходит без недостачи, а
    // `blocked` ставится первой же аллокацией, которая прошла не целиком. Дальше неё
    // предлагать нечего: разбивку потребляют префиксом, и всё, что стоит за пропуском,
    // достаётся только вместе с ним.
    let at = 0
    let offerable = 0
    let blocked = false

    for (const allocation of splitAllocations(unshipped, shipLine.quantity).shipped) {
      const size = allocation.quantity
      if (allocation.offcutId && !allocation.batchId) {
        // Кусок лежит на полке отдельно от своей партии, поэтому и спрашивают о нём
        // самого его, а не партию: партия своего куска давно не содержит.
        //
        // Три условия, и все три — «весь или никак». В срез поместилась только часть
        // куска: распилить его на погрузке нельзя, эта машина уедет без него, а
        // недостача покажет менеджеру ровно то, чего не хватило. Куска нет на полке:
        // кладовщик успел отправить его в утиль или в производство. Кусок держит другая
        // строка: то же правило, что у партии, — отгружают не «что лежит», а «что лежит
        // и никому не обещано».
        const whole = wholePieces.get(allocation.offcutId) ?? 0
        const takeable =
          round2(whole - size) <= 0 &&
          shelvedOffcut(allocation.offcutId) &&
          reservedOnOffcut(allocation.offcutId, {
            exceptLine: { orderId: order.id, lineId: item.id },
          }) === 0
        if (takeable) {
          consume.push({ ...allocation })
          missing = round2(missing - size)
          if (!blocked) offerable = round2(at + size)
        } else {
          blocked = true
        }
        at = round2(at + size)
        continue
      }
      // A line costed on a guess has no batch behind it, and goods that are on no
      // shelf cannot leave one.
      const batch = allocation.batchId ? batchById(allocation.batchId) : undefined
      // Not just what is on the shelf — what is on the shelf and not promised to
      // somebody else. Shipping straight off the remainder would walk past every
      // reservation another order is holding, which is the same tonne sold twice
      // by a different route.
      //
      // Р4: `computeAvailable` отвечает в единице ПАРТИИ, `size` пришёл из
      // раскладки строки — в единице СТРОКИ. Сравнивать их напрямую значит
      // сравнивать тонны с килограммами. Переводится складская величина, а не
      // строчная: `size`, `take`, `offerable`, `missing` и `shortages`
      // описывают строку и остаются в её единице.
      const free = batch
        ? batchQuantityInLineUnit(
            computeAvailable(
              batch.quantityRemaining,
              reservedOn(batch.id, { exceptLine: { orderId: order.id, lineId: item.id } }),
            ),
            item,
          )
        : 0
      const take = round2(Math.min(size, free))
      if (take > 0) {
        consume.push({ ...allocation, quantity: take })
        missing = round2(missing - take)
        if (!blocked) offerable = round2(at + take)
      }
      // Взяли не всё, что стояло в аллокации, — дальше по разбивке хода нет.
      if (take < size) blocked = true
      at = round2(at + size)
    }

    if (missing > 0) {
      shortages.push({ lineId: item.id, productName: item.productName, unit: item.unit, missing })
    }
    lines.push({
      lineId: item.id,
      productName: item.productName,
      unit: item.unit,
      quantity: shipLine.quantity,
      consume,
      offerable,
    })
  }

  return { lines, shortages }
}

/**
 * Куски в НЕОТГРУЖЕННОЙ части строки, выраженные в количестве.
 *
 * Отрезки считает `wholePieceRanges` из `orderLines` — одно правило геометрии на проект;
 * здесь только выбирается, по какой части разбивки его спросить. Ничего про доступность
 * куска не решается: её считает `planShipment`, и второй раз она тут не повторяется.
 */
function unshippedPieceRanges(item: OrderItem): WholePieceRange[] {
  return wholePieceRanges(splitAllocations(item.allocations, item.shippedQuantity).remainder)
}

/**
 * The lines a shipment could take right now, and how much of each.
 *
 * Same planner as the shipment itself, so the dialog cannot offer a quantity the
 * write-off would then refuse — и предложенное число берётся у самого плана
 * (`ShipmentPlanLine.offerable`), а не вычитается из остатка задним числом.
 */
export function mockPlanOrderShipment(orderId: string): ShippableLine[] {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  const requested = unshippedLines(order)
  if (requested.length === 0) return []

  const plan = planShipment(order, requested)
  return plan.lines.map((line) => {
    const item = order.items.find((i) => i.id === line.lineId)!
    return {
      lineId: line.lineId,
      productName: line.productName,
      unit: line.unit,
      remaining: line.quantity,
      shippable: line.offerable,
      wholePieces: unshippedPieceRanges(item),
    }
  })
}

export function mockCreateShipment(
  orderId: string,
  data: {
    lines: Array<{ lineId: string; quantity: number }>
    carrier?: string | null
    vehicle?: string | null
    waybillNumber?: string | null
    shippedAt?: string
    /** The order version the caller was looking at — contract §3. */
    version?: number
  },
): Shipment {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, data.version)
  if (!data.lines.length) throw refuse('SHIPMENT_HAS_NO_LINES')

  // Everything is checked before anything moves — see `planShipment`.
  const plan = planShipment(order, data.lines)
  if (plan.shortages.length > 0) throw refuse('SHIPMENT_EXCEEDS_STOCK')
  const planned = plan.lines

  // Движение по куску пишется против его РОДИТЕЛЬСКОЙ партии: `writeMovement` без
  // партии не пишет ничего, и номер, товар, единица и цена у движения берутся оттуда.
  // Металл с партии при этом не уходит второй раз — она отдала его в момент резки, и
  // `writeMovement` узнаёт этот случай по заполненному `offcutId`.
  //
  // Родители разрешаются здесь, ДО первой записи, по той же причине, по которой
  // планируется вся отгрузка: половина отгрузки — не то состояние, из которого склад
  // выбирается. `planShipment` кусок уже проверил, так что пусто тут не бывает; пусто
  // означало бы, что план и запись разошлись, а это отказ, а не пропуск.
  const pieceParent = new Map<string, string>()
  for (const line of plan.lines) {
    for (const allocation of line.consume) {
      if (allocation.batchId || !allocation.offcutId) continue
      const piece = shelvedOffcut(allocation.offcutId)
      if (!piece) throw refuse('SHIPMENT_EXCEEDS_STOCK')
      pieceParent.set(allocation.offcutId, piece.batchId)
    }
  }

  const shipment: Shipment = {
    id: `${order.id}-SHP-${order._nextShipmentSeq}`,
    orderId: order.id,
    number: `${order.orderNumber}/${order._nextShipmentSeq}`,
    shippedAt: data.shippedAt ?? new Date().toISOString(),
    carrier: data.carrier ?? null,
    vehicle: data.vehicle ?? null,
    waybillNumber: data.waybillNumber ?? `WB-${order.orderNumber}-${order._nextShipmentSeq}`,
    // Field by field, and `heldReleased` starts at `null`: the shipment line is
    // the server's record, not the request's, so nothing rides in on a spread —
    // and the key is on the object from the first moment, because a field that
    // appears only sometimes is a column nobody reading one response can see (§3).
    lines: data.lines.map((l) => ({ lineId: l.lineId, quantity: l.quantity, heldReleased: null })),
    cancelled: false,
  }
  order._nextShipmentSeq++
  order.shipments.push(shipment)

  for (const shipLine of shipment.lines) {
    const item = order.items.find((i) => i.id === shipLine.lineId)!
    item.shippedQuantity = round2(item.shippedQuantity + shipLine.quantity)
    // State follows the quantities — never set by hand.
    applyPricing(item, syncLineState(toPricingLine(item)))
    // What shipped is no longer reserved: the hold is replaced by a real
    // write-off. Off the SAME batches the write-off takes, because it is one
    // decision and not two — see `releaseFromLineOnBatches`. Recorded on the line,
    // because cancelling has to put back exactly this much off exactly these
    // batches, and a record of the wrong batch puts it back in the wrong place.
    const consumed = planned.find((l) => l.lineId === item.id)?.consume ?? []
    // Р4: `consumed` и `shipLine.quantity` — единица СТРОКИ, а `RESERVATIONS`
    // после задачи 05bt живут в единице ПАРТИИ. Переводятся ВСЕ доли и бюджет
    // снятия — доля обрезка в том числе: с задачи 05cd она входит в строку
    // переведённой (`mockAddOrderItem`), и хват на кусок ставится той же парой
    // границы, что хват на партию (`mockReserveOrder`). Особого случая «кусок не
    // переводится» здесь больше нет: он снимал бы хват числом в единице партии с
    // доли, выраженной в единице строки. `heldReleased` пишется в единице ПАРТИИ:
    // его читает отмена отгрузки.
    const released = releaseFromLineOnBatches(
      order.id,
      item.id,
      consumed.map((allocation) => ({
        ...allocation,
        quantity: lineQuantityInBatchUnit(allocation.quantity, item),
      })),
      lineQuantityInBatchUnit(shipLine.quantity, item),
    )
    // Nothing held is `null`, not an absent key — see the shipment above.
    shipLine.heldReleased = released.length > 0 ? released : null
  }

  // ── The only thing in the system that takes goods off the shelf ──
  // One 'sale' movement per batch actually consumed, pointing back at this
  // shipment. Movements are never edited or deleted afterwards; a cancellation
  // adds the opposite ones, so the warehouse history always adds up.
  for (const line of planned) {
    const item = order.items.find((i) => i.id === line.lineId)!
    for (const allocation of line.consume) {
      // Движение склада — складской факт (Р4): количество и цена выражены в
      // единице ПАРТИИ. Переводит их ОДНА пара той же границы, что и остальные
      // складские величины: `lineQuantityInBatchUnit` и `priceIn` на снимке меры
      // строки. Здесь нет своего `convertQuantity` в `batch.uomId` — это была бы
      // вторая арифметика рядом с первой. У `prod-021`/`prod-022` база снимка и
      // единица партии расходятся (мера в метрах, партия в килограммах), и второй
      // перевод разошёлся с тем, которым считает `planShipment`: полка отдавала
      // меньше, чем списывалось, и сидовые отгрузки уводили остаток в минус
      // (замер: `sale=498.42` при `received 350`). Цена переводится на том же
      // снимке, иначе произведение «количество × цена» перестанет совпадать с
      // себестоимостью доли раскладки. Доля обрезка переводится ТАК ЖЕ, как доля
      // партии: с задачи 05cd она входит в строку в единице СТРОКИ
      // (`mockAddOrderItem`), и особого случая «её материал уже складской» здесь
      // больше нет — он записал бы в движение строчное число под видом складского.
      const batchId = allocation.batchId ?? pieceParent.get(allocation.offcutId!)!
      const lineUomId = uomIdFromOrderLineUnit(item.unit)
      const quantity = lineQuantityInBatchUnit(allocation.quantity, item)
      const unitPrice =
        priceIn(
          allocation.unitCost,
          lineUomId,
          item.measure?.baseUomId ?? lineUomId,
          item.measure,
        ) ?? allocation.unitCost
      writeMovement({
        type: 'sale',
        batchId,
        offcutId: allocation.offcutId,
        quantity,
        unitPrice,
        referenceType: 'order-shipment',
        referenceId: shipment.id,
        // The day the goods left, not the moment the record was written. A
        // shipment entered late is still a January shipment, and a movement
        // stamped "now" puts January's sale in this month's report.
        movedAt: shipment.shippedAt,
        notes: `${order.orderNumber} · ${shipment.waybillNumber ?? shipment.number}`,
      })
    }
  }

  recalcOrder(order)
  bumpVersion(order)
  return clone(shipment)
}

/**
 * Reverse movements, never a deletion — the warehouse history has to add up.
 *
 * `correctionReason` is what makes an invoiced delivery cancellable: the document
 * in the client's hands is withdrawn by a correcting invoice, not silently. Both
 * happen here, in one call, for the reason every warehouse write does: a
 * correction issued and then a cancellation that fails leaves the client holding
 * a credit note for goods the system still says they have.
 */
export function mockCancelShipment(
  orderId: string,
  shipmentId: string,
  opts?: { correctionReason?: string | null; version?: number },
): Shipment {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, opts?.version)
  const shipment = order.shipments.find((s) => s.id === shipmentId)
  if (!shipment) throw refuse('SHIPMENT_NOT_FOUND')
  if (shipment.cancelled) throw refuse('SHIPMENT_ALREADY_CANCELLED')
  // An invoice for this delivery is already in the client's hands. Undoing the
  // delivery behind it would leave them holding a document for goods the system
  // says never left — and the model is explicit that an issued document is
  // corrected by a correcting one, never silently withdrawn.
  const live = liveInvoicesFor(order, shipment.id)
  const reason = opts?.correctionReason?.trim() ?? ''
  if (live.length > 0 && !reason) throw refuse('SHIPMENT_ALREADY_INVOICED')
  // Withdrawing a document the client holds is the "correction" of model section
  // 12, and it is behind a right. An ordinary cancellation of an uninvoiced truck
  // is not — nobody outside the warehouse has been told about it yet.
  const actor = live.length > 0 ? requireRight('correction') : null

  // The goods come back by an opposite movement, never by deleting the sale: the
  // sale happened, and a ledger that forgets it cannot be reconciled with the
  // waybill the client is holding.
  //
  // Checked before anything changes, for the same reason the shipment itself is:
  // a cancellation that marks the shipment cancelled and then fails to return the
  // goods leaves the order saying nothing shipped while the shelf still misses it.
  const returns = mockGetMovementsFor('order-shipment', shipment.id).filter(
    (m) => m.type === 'sale',
  )
  for (const movement of returns) {
    if (!batchById(movement.batchId)) throw refuse('SHIPMENT_BATCH_NOT_FOUND')
  }

  // Everything is checked; from here on it only writes — and it really does now.
  // The withdrawal below used to be refused whenever the invoice had already been
  // adjusted by a price correction ("one document is corrected once"), so a line
  // whose price had been put right could not be shipped back at all. Withdrawing a
  // document and fixing a figure on it are different events, and the second does
  // not close the first — see `mockCreateInvoice` and §4.5.
  for (const invoice of live) {
    mockCreateInvoice(order.id, {
      kind: 'correction',
      correctsInvoiceId: invoice.id,
      reason,
    })
  }

  shipment.cancelled = true
  for (const shipLine of shipment.lines) {
    const item = order.items.find((i) => i.id === shipLine.lineId)
    if (!item) continue
    item.shippedQuantity = Math.max(0, round2(item.shippedQuantity - shipLine.quantity))
    applyPricing(item, syncLineState(toPricingLine(item)))
  }

  for (const movement of returns) {
    writeMovement({
      type: 'return',
      batchId: movement.batchId,
      offcutId: movement.offcutId,
      quantity: movement.quantity,
      unitPrice: movement.unitPrice,
      referenceType: 'order-shipment-cancelled',
      referenceId: shipment.id,
      notes: `Cancelled ${shipment.waybillNumber ?? shipment.number}`,
    })
  }

  if (actor) {
    recordInHistory(
      order,
      { ru: 'Корректировка отгрузки', en: 'Shipment correction', lt: 'Išsiuntimo korekcija' },
      live.map((i) => i.number).join(', '),
      reason,
      actor,
    )
  }

  // The hold goes back on, now that the goods are back on the shelf.
  //
  // Without this the order still owes the client the quantity that came back, but
  // holds nothing against it, and the next order to look at that batch takes the
  // goods — the cancellation would quietly cost the client their place in the
  // queue. Capped by what is really free: while these goods were away somebody
  // else may have claimed the shelf, and a hold that cannot be honoured is worse
  // than none. Whatever cannot go back is left to the "reserve the remainder"
  // button, which is the same operation done deliberately.
  for (const shipLine of shipment.lines) {
    const item = order.items.find((i) => i.id === shipLine.lineId)
    if (!item || !shipLine.heldReleased) continue
    const owed = round2(item.quantity - item.shippedQuantity)
    let left = round2(Math.max(0, owed - reservedForLine(order.id, item.id)))
    for (const hold of shipLine.heldReleased) {
      if (left <= 0) break
      if (!hold.batchId && hold.offcutId) {
        // Кусок вернулся на полку возвратным движением выше, и хват на него ставится
        // обратно по тому же правилу, что на партию: только то, что действительно
        // свободно. Свободного КОЛИЧЕСТВА у куска нет — есть «свободен или нет», —
        // поэтому вместо вычитания чужого хвата здесь проверка, что чужого хвата нет.
        if (!shelvedOffcut(hold.offcutId)) continue
        if (reservedOnOffcut(hold.offcutId) > 0) continue
        // Р4, как в ветке партии ниже: `hold.quantity` — снятый отгрузкой хват, то
        // есть складской факт в единице ПАРТИИ, а `left` считан из строки. С задачи
        // 05cd хват на кусок ставится переведённым, значит и сравнивать его с
        // бюджетом надо через границу, а не напрямую.
        const held = batchQuantityInLineUnit(hold.quantity, item)
        const quantity = round2(Math.min(held, left))
        if (quantity <= 0) continue
        holdOnBatch({
          orderId: order.id,
          lineId: item.id,
          batchId: null,
          offcutId: hold.offcutId,
          quantity: lineQuantityInBatchUnit(quantity, item),
        })
        left = round2(left - quantity)
        continue
      }
      if (!hold.batchId) continue
      const batch = batchById(hold.batchId)
      if (!batch) continue
      // Р4: решение принимается в единице СТРОКИ, как в `mockReserveOrder`.
      // `hold.quantity` — снятый отгрузкой хват, то есть складской факт в единице
      // ПАРТИИ; `free` приходит из остатка партии — тоже единица ПАРТИИ; а `owed`
      // и `left` считаны из строки. Переводятся складские числа, а не строчные:
      // `left` делит этот цикл с веткой обрезков, и она с задачи 05cd читает свой
      // хват той же границей, то есть бюджет у обеих ветвей один и строчный.
      const free = batchQuantityInLineUnit(
        computeAvailable(batch.quantityRemaining, reservedOn(hold.batchId)),
        item,
      )
      const held = batchQuantityInLineUnit(hold.quantity, item)
      const quantity = round2(Math.min(held, left, free))
      if (quantity <= 0) continue
      holdOnBatch({
        orderId: order.id,
        lineId: item.id,
        batchId: hold.batchId,
        offcutId: hold.offcutId,
        // Обратно в единицу ПАРТИИ ровно в точке записи, и округляет перевод сам
        // (`roundQuantity`, шесть знаков). Пока сравнение шло в единице партии,
        // `round2` поверх тонн решал за склад: хват в 1 кг (0,001 т) исчезал
        // нулём, а хват в 6 кг (0,006 т) возвращался как 0,01 т — десятью
        // килограммами, которых отгрузка не снимала.
        quantity: lineQuantityInBatchUnit(quantity, item),
      })
      left = round2(left - quantity)
    }
  }

  recalcOrder(order)
  bumpVersion(order)
  return clone(shipment)
}

// ─── Returns ────────────────────────────────────────────────────────────────

/** One rung of the ladder a return climbs: a batch that took goods off this line. */
interface ReturnPlacement {
  batchId: string
  offcutId: string | null
  quantity: number
  unitCost: number
}

/**
 * Which batches this line's goods can go back onto, newest departure first.
 *
 * Deliberately the reverse of the shipping order. Writing off goes FIFO — oldest
 * batch first — so a return that also went oldest-first would put goods back
 * into a batch they never left once a line had shipped twice: the cost of the
 * return would then disagree with the cost of the sale, and the batch that
 * actually gave up the goods would stay short forever.
 *
 * What earlier returns already took is subtracted off the front, because they
 * took from the front as well: the ladder is the same sequence seen from where
 * it now stands.
 *
 * Р4: ступенька выражена в единице ПАРТИИ — и количество, и цена. Обе берутся у
 * движения `sale`, а движение склада — складской факт: его единицу задала
 * `mockCreateShipment` (задача 05bw). Переводить их здесь нечего и нельзя: второй
 * перевод поделил бы на коэффициент дважды, а цена ступеньки обязана остаться той,
 * по которой товар ушёл, иначе себестоимость возврата разойдётся с себестоимостью
 * продажи. Вычитание уже возвращённого идёт в той же единице: `restored[].quantity`
 * пишет `mockCreateReturn` из этих же ступенек.
 */
function returnLadder(order: StoreOrder, item: OrderItem): ReturnPlacement[] {
  const shipments = order.shipments
    .filter((s) => !s.cancelled && s.lines.some((l) => l.lineId === item.id))
    .sort((a, b) => b.shippedAt.localeCompare(a.shippedAt))

  const ladder: ReturnPlacement[] = []
  for (const shipment of shipments) {
    for (const movement of mockGetMovementsFor('order-shipment', shipment.id)) {
      if (movement.type !== 'sale' || !movement.batchId) continue
      const batch = batchById(movement.batchId)
      // A shipment carries several lines; the movements do not name one, so the
      // line is recognised by the product its batch holds.
      if (!batch || batch.productId !== item.productId) continue
      ladder.push({
        batchId: movement.batchId,
        offcutId: movement.offcutId ?? null,
        quantity: movement.quantity,
        unitCost: movement.unitPrice,
      })
    }
  }

  for (const ret of order.returns) {
    for (const line of ret.lines) {
      if (line.lineId !== item.id || !line.restored) continue
      for (const hold of line.restored) {
        let left = hold.quantity
        for (const rung of ladder) {
          if (left <= 0) break
          if (rung.batchId !== hold.batchId) continue
          const taken = Math.min(rung.quantity, left)
          // Округление складское (`roundQuantity`, шесть знаков), а не денежное:
          // обе стороны вычитания — единица ПАРТИИ, и `round2` поверх тонн стёр бы
          // возврат в один килограмм (0,001 т) в ноль, оставив ступеньку целой.
          rung.quantity = roundQuantity(rung.quantity - taken)
          left = roundQuantity(left - taken)
        }
      }
    }
  }

  return ladder.filter((rung) => rung.quantity > 0)
}

/** How much of this line has already come back. */
function returnedQuantityOf(item: OrderItem): number {
  return round2(item.returnedQuantity)
}

/**
 * Live ordinary documents that charged for this line, oldest first — the order a
 * refund eats through them.
 */
function invoicesBillingLine(order: StoreOrder, lineId: string): Invoice[] {
  return liveRegularInvoices(order)
    .filter((invoice) => {
      if (!invoice.shipmentId) return false
      const shipment = order.shipments.find((s) => s.id === invoice.shipmentId)
      return !!shipment && !shipment.cancelled && shipment.lines.some((l) => l.lineId === lineId)
    })
    .sort((a, b) => a.issuedAt.localeCompare(b.issuedAt))
}

/** A correcting invoice this return will issue: which document, and for how much. */
interface CorrectionPlan {
  invoiceId: string
  /** Negative — money coming off a document the client holds. */
  net: number
}

/**
 * What the compensated part of one line costs the documents.
 *
 * Whatever the invoices cannot absorb produces no correction at all, and that is
 * correct rather than a shortfall: the client was never billed for it, so there
 * is nothing on paper to take back.
 */
function planCorrections(
  order: StoreOrder,
  item: OrderItem,
  quantity: number,
  alreadyReturned: number,
): CorrectionPlan[] {
  // The running-total trick the invoices themselves use: successive slices of
  // one line add up to the line exactly, instead of each rounding on its own.
  let left = billableLineNet(item, alreadyReturned, quantity)
  const plans: CorrectionPlan[] = []
  for (const invoice of invoicesBillingLine(order, item.id)) {
    if (left <= 0) break
    const room = round2(outstandingNetOf(order, invoice))
    if (room <= 0) continue
    const take = round2(Math.min(left, room))
    plans.push({ invoiceId: invoice.id, net: round2(-take) })
    left = round2(left - take)
  }
  return plans
}

export function mockGetReturns(orderId: string): OrderReturn[] {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  return clone(order.returns)
}

/**
 * What can still come back. Services never ship, so they never appear here.
 */
export function mockPlanReturn(orderId: string): ReturnableLine[] {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  return order.items
    .map((item) => ({
      lineId: item.id,
      productName: item.productName,
      unit: item.unit,
      shipped: round2(item.shippedQuantity),
      alreadyReturned: returnedQuantityOf(item),
      returnable: round2(item.shippedQuantity - returnedQuantityOf(item)),
    }))
    .filter((line) => line.returnable > 0)
}

/**
 * Goods coming back from the client.
 *
 * Built the way `mockCreateShipment` is built, and for the same reason: the
 * warehouse journal has no undo, so everything is planned — the batches, the
 * documents — before a single record is written.
 */
export function mockCreateReturn(
  orderId: string,
  data: {
    lines: Array<{
      lineId: string
      quantity: number
      condition: ReturnCondition
      compensated: boolean
    }>
    reason: string
    returnedAt?: string
    /** The order version the caller was looking at — contract §3. */
    version?: number
  },
): OrderReturn {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, data.version)

  const reason = data.reason.trim()
  if (!reason) throw refuse('RETURN_REASON_REQUIRED')
  if (!data.lines.length) throw refuse('RETURN_HAS_NO_LINES')

  const seen = new Set<string>()
  for (const line of data.lines) {
    if (seen.has(line.lineId)) throw refuse('DUPLICATE_RETURN_LINE')
    seen.add(line.lineId)
    // Compared, not merely bounded: `NaN < 0` is false, so a bare comparison
    // waves it through and the quantity reaches the ledger (§1, rule 6).
    requireFiniteNumbers({ quantity: line.quantity })
    if (line.quantity <= 0) throw refuse('RETURN_QUANTITY_MUST_BE_POSITIVE')
  }

  // ── Plan the shelf ──
  const placements = new Map<string, ReturnPlacement[]>()
  for (const request of data.lines) {
    const item = order.items.find((i) => i.id === request.lineId)
    if (!item) throw refuse('ORDER_ITEM_NOT_FOUND')
    const returnable = round2(item.shippedQuantity - returnedQuantityOf(item))
    if (request.quantity > returnable) throw refuse('RETURN_EXCEEDS_SHIPPED')

    const ladder = returnLadder(order, item)
    const taken: ReturnPlacement[] = []
    // Р4: ступеньки лестницы — складские факты в единице ПАРТИИ, а запрос называет
    // количество в единице СТРОКИ. Переводится БЮДЖЕТ, и ровно один раз: всё, что
    // из него выходит — `placement.quantity`, `restored[].quantity`, движения
    // `return` и `write-off`, — остаётся складским. Обратный перевод был бы третьим
    // пересчётом: `item.returnedQuantity`, `RETURN_EXCEEDS_SHIPPED` и `planCorrections`
    // считают по `request.quantity`, то есть по строке, и границы не переходят.
    // Для `prod-003` (склад — тонны, продажа — килограммы) без этой строки возврат
    // 100 кг искал на лестнице сто тонн: либо `RETURN_BATCH_NOT_FOUND`, либо приход
    // на партию в тысячу раз больше того, что уезжало.
    let left = lineQuantityInBatchUnit(request.quantity, item)
    let pieceSkipped = false
    for (const rung of ladder) {
      if (left <= 0) break
      if (!batchById(rung.batchId)) throw refuse('RETURN_BATCH_NOT_FOUND')
      // Кусок неделим и на возврате тоже — то же правило, что на погрузке. Только
      // отказ здесь не сразу: возврат меньше куска чаще всего означает, что вернули
      // не кусок, а металл из партии, уехавшей той же машиной, — и такой возврат
      // ложится на следующую ступеньку лестницы, не тронув куска. Отказ остаётся на
      // случай, когда положить остаток больше некуда: тогда вернуть просили именно
      // ПОЛОВИНУ куска, а половины у куска нет.
      if (rung.offcutId && rung.quantity > left) {
        pieceSkipped = true
        continue
      }
      // Складское округление по той же причине, что в `returnLadder`: оба числа
      // выражены в единице ПАРТИИ, и `round2` поверх тонн обнулил бы килограмм.
      const quantity = roundQuantity(Math.min(rung.quantity, left))
      taken.push({ ...rung, quantity })
      left = roundQuantity(left - quantity)
    }
    // The line says it shipped, and no batch will own the goods back. Something
    // upstream is inconsistent, and guessing a batch here would invent a cost.
    if (left > 0) throw refuse(pieceSkipped ? 'RETURN_SPLITS_OFFCUT' : 'RETURN_BATCH_NOT_FOUND')
    placements.set(request.lineId, taken)
  }

  // ── Plan the documents ──
  const corrections = new Map<string, CorrectionPlan[]>()
  for (const request of data.lines) {
    if (!request.compensated) continue
    const item = order.items.find((i) => i.id === request.lineId)!
    corrections.set(
      request.lineId,
      planCorrections(order, item, request.quantity, returnedQuantityOf(item)),
    )
  }

  // ── Everything is checked; from here it only writes ──
  const seq = order._nextReturnSeq
  const orderReturn: OrderReturn = {
    id: `${order.id}-RET-${seq}`,
    orderId: order.id,
    number: `${order.orderNumber}/RET-${seq}`,
    returnedAt: data.returnedAt ?? new Date().toISOString(),
    reason,
    lines: data.lines.map<OrderReturnLine>((request) => {
      const taken = placements.get(request.lineId) ?? []
      return {
        lineId: request.lineId,
        // Р4: строка возврата говорит о строке заказа, поэтому её количество — в
        // единице СТРОКИ, как и `item.returnedQuantity` ниже. `restored` рядом с
        // ним — складской факт того же рода, что `heldReleased` у отгрузки, и
        // живёт в единице ПАРТИИ: его читают движения и следующая лестница.
        quantity: round2(request.quantity),
        condition: request.condition,
        compensated: request.compensated,
        // Never an absent key — §3, on responses being the same shape every time.
        restored:
          taken.length > 0
            ? taken.map<ShipmentHold>((p) => ({
                batchId: p.batchId,
                offcutId: p.offcutId,
                quantity: p.quantity,
              }))
            : null,
      }
    }),
    correctionInvoiceIds: [],
  }
  order._nextReturnSeq++
  order.returns.push(orderReturn)

  for (const request of data.lines) {
    const item = order.items.find((i) => i.id === request.lineId)!
    for (const placement of placements.get(request.lineId) ?? []) {
      // The goods really did come back — the batch gets them, at the cost they
      // left at. Faulty ones are written off immediately afterwards rather than
      // never arriving: the shelf has to read true at every moment, and a loss
      // belongs in the write-off report, not in a gap.
      //
      // Р4: количество и цена движения — единица ПАРТИИ, и обе пришли готовыми со
      // ступеньки лестницы, то есть с движения `sale`. Своего пересчёта здесь нет:
      // бюджет перевела одна строка выше, и второй перевод в точке записи был бы
      // той самой второй арифметикой рядом с первой.
      writeMovement({
        type: 'return',
        batchId: placement.batchId,
        offcutId: placement.offcutId,
        quantity: placement.quantity,
        unitPrice: placement.unitCost,
        referenceType: 'order-return',
        referenceId: orderReturn.id,
        movedAt: orderReturn.returnedAt,
        notes: `${order.orderNumber} · ${orderReturn.number}`,
      })
      if (request.condition === 'defective') {
        writeMovement({
          type: 'write-off',
          batchId: placement.batchId,
          offcutId: placement.offcutId,
          quantity: placement.quantity,
          unitPrice: placement.unitCost,
          referenceType: 'order-return-writeoff',
          referenceId: orderReturn.id,
          movedAt: orderReturn.returnedAt,
          notes: `${orderReturn.number} · ${reason}`,
        })
      }
    }

    // Counted beside what shipped, never subtracted from it: the goods did leave
    // on a waybill the client signed.
    item.returnedQuantity = round2(item.returnedQuantity + request.quantity)
  }

  for (const request of data.lines) {
    for (const plan of corrections.get(request.lineId) ?? []) {
      const correction = mockCreateInvoice(order.id, {
        kind: 'correction',
        correctsInvoiceId: plan.invoiceId,
        amountNet: plan.net,
        reason,
      })
      orderReturn.correctionInvoiceIds.push(correction.id)
    }
  }

  recordInHistory(
    order,
    { ru: 'Возврат', en: 'Return', lt: 'Grąžinimas' },
    orderReturn.lines
      .map(
        (l) =>
          `${lineNameOf(order.items.find((i) => i.id === l.lineId)!)} — ${l.quantity}` +
          (l.condition === 'defective' ? ' (defective)' : '') +
          (l.compensated ? '' : ' (not compensated)'),
      )
      .join(', '),
    reason,
    actingUser(),
  )

  // The hold is NOT put back, unlike a cancelled shipment. There the order still
  // owes the client those goods and has to keep its place in the queue; here the
  // client gave them back and is not waiting for them.
  recalcOrder(order)
  bumpVersion(order)
  return clone(orderReturn)
}

// ─── Reservations ───────────────────────────────────────────────────────────

export function mockReserveOrder(
  orderId: string,
  /** The order version the caller was looking at — contract §3. */
  version?: number,
): StockReservation[] {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, version)

  // Taken BEFORE anything is held: "ready" is a transition, and an order that
  // was already covered has nothing to announce. Without this, every repeated
  // reserve — and the status transitions that call this function — would file
  // the same "prepare the metal" note again.
  const wasReady = fullyReserved(order)

  const created: StockReservation[] = []
  for (const item of order.items) {
    const unshipped = round2(item.quantity - item.shippedQuantity)
    if (unshipped <= 0) continue
    const already = reservedForLine(order.id, item.id)
    const toReserve = round2(unshipped - already)
    if (toReserve <= 0) continue

    // Reserve against the batches the line is allocated to — but only as much as
    // is REALLY free right now. The breakdown was worked out when the line was
    // added, before anybody had reserved anything, so two orders drafted off the
    // same shelf both planned the same goods. Holding on the strength of that plan
    // is how twenty units get promised out of a batch of ten.
    let left = toReserve
    for (const allocation of item.allocations) {
      if (left <= 0) break
      if (allocation.offcutId) {
        // Обрезок — ОДИН физический кусок, и лежит он отдельно от своей партии: его
        // материал ушёл с неё в момент резки. Поэтому свободен он не «сколько осталось
        // на партии», а «пока его не держит кто-то другой», и держится он целиком.
        if (
          reservedOnOffcut(allocation.offcutId, {
            exceptLine: { orderId: order.id, lineId: item.id },
          }) > 0
        )
          continue
        //
        // Р4, ровно как в ветке партии ниже: удержание — складской факт и хранится в
        // единице ПАРТИИ, а решение принимается в единице СТРОКИ. Поэтому уже
        // поставленный хват читается через границу, а новый через неё же пишется.
        // Бюджет `left` цикл делит с веткой партии и остаётся строчным.
        const mine = batchQuantityInLineUnit(
          reservedForLineOnOffcut(order.id, item.id, allocation.offcutId),
          item,
        )
        const quantity = round2(Math.min(round2(allocation.quantity - mine), left))
        if (quantity <= 0) continue
        created.push(
          holdOnBatch({
            orderId: order.id,
            lineId: item.id,
            batchId: null,
            offcutId: allocation.offcutId,
            // Округляет перевод сам (`roundQuantity`, шесть знаков): `round2` поверх
            // тонн обнулил бы хват в один килограмм.
            quantity: lineQuantityInBatchUnit(quantity, item),
          }),
        )
        left = round2(left - quantity)
        continue
      }
      if (!allocation.batchId) continue
      const batch = batchById(allocation.batchId)
      if (!batch) continue

      // What nobody holds yet — including the holds of other lines of this same
      // order, which are separate claims on the same shelf.
      //
      // Р4: обе эти величины — складские, то есть в единице ПАРТИИ, а
      // `allocation.quantity` и `left` считаны из строки. Решение принимается в
      // единице СТРОКИ, поэтому переводятся складские числа, а не строчные:
      // `left` делит этот цикл с веткой обрезков, которая с задачи 05cd читает и
      // пишет свой хват той же парой границы.
      const free = batchQuantityInLineUnit(
        computeAvailable(batch.quantityRemaining, reservedOn(allocation.batchId)),
        item,
      )
      const mine = batchQuantityInLineUnit(
        reservedForLineOnBatch(order.id, item.id, allocation.batchId),
        item,
      )
      // Never more than the breakdown says, never more than is left to hold, and
      // never more than the shelf can actually back.
      const quantity = round2(Math.min(round2(allocation.quantity - mine), left, free))
      if (quantity <= 0) continue

      created.push(
        holdOnBatch({
          orderId: order.id,
          lineId: item.id,
          batchId: allocation.batchId,
          offcutId: allocation.offcutId,
          // Удержание — складской факт (Р4), поэтому на запись количество уходит
          // в единице ПАРТИИ. Округляет перевод сам (`roundQuantity`, шесть
          // знаков); `round2` поверх него обнулил бы хват в один килограмм у
          // товара, который хранится в тоннах.
          quantity: lineQuantityInBatchUnit(quantity, item),
        }),
      )
      left = round2(left - quantity)
    }

    // The line state is deliberately not touched: reservation lives in its own
    // records, because a line can be partially shipped and hold a reserved
    // remainder at the same time — one enum cannot say both.
  }
  recalcOrder(order)
  bumpVersion(order)
  if (!wasReady && fullyReserved(order)) notifyWarehouseReady(order)
  return created.map((r) => ({ ...r }))
}

export function mockReleaseOrderReservations(orderId: string): void {
  releaseOrder(orderId)
}

// ─── Payments ───────────────────────────────────────────────────────────────

export function mockGetOrderPayments(orderId: string): Payment[] {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  return clone(order.payments)
}

/** The paid percentage is never stored — it is recomputed from these records. */
export function mockAddOrderPayment(
  orderId: string,
  data: {
    amount: number
    purpose?: PaymentPurpose
    paidAt?: string
    invoiceId?: string | null
    note?: string | null
    /** The order version the caller was looking at — contract §3. */
    version?: number
  },
): Payment {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, data.version)
  // Before the zero check, because the zero check is where this used to be got
  // around: `round2(NaN)` is NaN, `NaN === 0` is false, and the payment was
  // written with an amount of zero — the very thing the next line refuses.
  requireFiniteNumbers({ amount: data.amount })
  if (data.amount === 0) throw refuse('PAYMENT_AMOUNT_REQUIRED')
  if (data.purpose === 'refund' && data.amount > 0) throw refuse('REFUND_MUST_BE_NEGATIVE')
  // Возврат — это ЗНАК суммы, а не ярлык над ней. Минус — деньги, ушедшие
  // обратно, как бы вызывающий их ни назвал: `purpose` приходит снаружи, и
  // проверка ярлыка запирала одну дверь из двух — `{ amount: -50, purpose:
  // 'balance' }` проходила мимо неё. Отсюда назначение выводится из знака, а
  // переданное имя решает только среди пришедших денег.
  const purpose: PaymentPurpose = data.amount < 0 ? 'refund' : (data.purpose ?? 'balance')
  // Возврат обязан назвать документ (пункт 14 `review-followups.md`). Деньги
  // ПРИШЕДШИЕ могут не называть ничего — аванс приходит раньше проформы, «на
  // счёт» не называет ничей документ. Деньги УШЕДШИЕ так не бывают: они уходят
  // по тому, что клиент держит на руках. Безымянный возврат попадал в
  // `paidAmount` заказа и не попадал ни в один баланс документа, и карточка
  // заказа расходилась с реестром «Входящих» ровно на его сумму.
  if (purpose === 'refund' && !data.invoiceId) throw refuse('REFUND_INVOICE_REQUIRED')
  // A payment against a document nobody issued points at nothing: the panel would
  // show a dash where the invoice number belongs and never say why.
  if (data.invoiceId && !order.invoices.some((i) => i.id === data.invoiceId)) {
    throw refuse('PAYMENT_INVOICE_NOT_FOUND')
  }

  const payment: Payment = {
    id: `${order.id}-PAY-${order._nextPaymentSeq}`,
    orderId: order.id,
    amount: round2(data.amount),
    paidAt: data.paidAt ?? new Date().toISOString(),
    purpose,
    invoiceId: data.invoiceId ?? null,
    note: data.note ?? null,
  }
  order._nextPaymentSeq++
  order.payments.push(payment)
  recalcOrder(order)
  bumpVersion(order)
  // Money that came IN. A refund is a payment record too, and telling the user
  // "payment received" when the company just paid money back would be false.
  if (payment.amount > 0) notifyPaymentReceived(order, payment.amount)
  return clone(payment)
}

export function mockDeleteOrderPayment(
  orderId: string,
  paymentId: string,
  /** The order version the caller was looking at — contract §3. */
  version?: number,
): void {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, version)
  const idx = order.payments.findIndex((p) => p.id === paymentId)
  if (idx === -1) throw refuse('PAYMENT_NOT_FOUND')
  order.payments.splice(idx, 1)
  recalcOrder(order)
  bumpVersion(order)
}

// ─── Invoices ───────────────────────────────────────────────────────────────

export function mockGetInvoices(orderId: string): Invoice[] {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  return clone(order.invoices)
}

/**
 * Everything this client was billed, and every euro of theirs the orders hold.
 *
 * Answered by the side that holds the orders, and not assembled in the card out
 * of a list of orders and a request per order: "is the client still holding this
 * document" is `isWithdrawn`, and a second copy of that rule on the client side
 * would drift from this one the first time a correction changed meaning. The
 * card gets rows that already know it.
 *
 * Corrections get no row of their own. A correction is not a document the client
 * was billed on — it changes the amount on one they already have — so it lands in
 * `amountGrossCurrent` and, when it takes the document back, in `withdrawn`. Money
 * paid against a correction follows its amount into the SAME row, because a row
 * whose amount counts corrections and whose paid figure does not is one balance
 * computed by two rules, and the difference is money nobody can see.
 *
 * Money that names no document at all is not swallowed either — it comes back in
 * `unassignedPayments`. `payment.invoiceId` is optional for money COMING IN by
 * design (an advance arrives before the proforma; "paid on account" names
 * nothing) — never for a refund, which must name the document it goes back on
 * (§14). Counted, not remembered: 11 orders of the seeded 100 hold such money
 * today, and none of it is a refund. Attaching it to some invoice would be an
 * invention; dropping it made the card say a client who had paid 6971,72 EUR had
 * paid 2000. So every payment lands in exactly one of the two lists, and the sum
 * of the summary agrees with the orders' own `paidAmount` to the cent.
 */
export function mockGetClientInvoiceSummary(clientId: string): ClientInvoiceSummary {
  const invoices: ClientInvoice[] = []
  const unassignedPayments: ClientUnassignedPayment[] = []

  for (const order of STORE) {
    if (order.clientId !== clientId) continue

    // Which row a payment belongs to, what a document is worth today and what
    // came in on it — all three answered by `invoiceBalances` in the domain, the
    // same call the incoming registry and the payment dialog make. A second copy
    // of this arithmetic living here is what let the two views disagree.
    const balances = invoiceBalances(order.invoices, order.payments)
    // What a payment may name and still be counted: this order's own invoices, and
    // corrections that have a document to correct.
    const attachable = new Set(
      order.invoices
        .filter((i) => i.kind !== 'correction' || i.correctsInvoiceId !== null)
        .map((i) => i.id),
    )

    for (const balance of balances) {
      const invoice = order.invoices.find((i) => i.id === balance.id)!
      invoices.push({
        id: invoice.id,
        orderId: order.id,
        orderNumber: order.orderNumber,
        number: invoice.number,
        issuedAt: invoice.issuedAt,
        kind: invoice.kind,
        currency: order.currency,
        amountGross: invoice.amountGross,
        amountGrossCurrent: balance.amount,
        withdrawn: balance.withdrawn,
        paidAmount: balance.paidAmount,
        outstanding: balance.outstanding,
      })
    }

    // One line per order, not per payment: the card's question is how much of this
    // client's money is standing against no document, and the order it came in on
    // is where the individual records are read.
    const loose = order.payments.filter((p) => !p.invoiceId || !attachable.has(p.invoiceId))
    if (loose.length > 0) {
      unassignedPayments.push({
        orderId: order.id,
        orderNumber: order.orderNumber,
        currency: order.currency,
        paidAt: loose.reduce(
          (latest, p) => (p.paidAt > latest ? p.paidAt : latest),
          loose[0]!.paidAt,
        ),
        amount: round2(loose.reduce((sum, p) => sum + p.amount, 0)),
      })
    }
  }

  // Newest first — the same order the card's history reads in.
  invoices.sort((a, b) => b.issuedAt.localeCompare(a.issuedAt))
  unassignedPayments.sort((a, b) => b.paidAt.localeCompare(a.paidAt))
  return { invoices, unassignedPayments }
}

/**
 * What a quantity off one line comes to — through the pricing module, from the
 * price the line actually stores.
 *
 * `line.unitPrice` is a projection rounded to four places for display; the price
 * itself is kept at full precision precisely so a spread total lands on the cent
 * (see `allocateTotal`). Billing off the projection put the invoice three cents
 * under its own waybill on a line of 396,1 and five over on one of 999,9.
 */
function shippedLineNet(line: OrderItem, quantity: number): number {
  return calcLine({ ...toPricingLine(line), quantity }).lineNet
}

/** How much of one line the documents the client still holds have charged for. */
function billedQuantityOf(order: StoreOrder, lineId: string): number {
  return order.invoices.reduce((sum, invoice) => {
    if (invoice.kind !== 'regular' || !invoice.shipmentId) return sum
    if (isWithdrawn(order, invoice.id)) return sum
    const shipment = order.shipments.find((s) => s.id === invoice.shipmentId)
    if (!shipment || shipment.cancelled) return sum
    return round2(sum + (shipment.lines.find((l) => l.lineId === lineId)?.quantity ?? 0))
  }, 0)
}

/**
 * What this document may charge for a quantity off one line.
 *
 * Rounding belongs where the sum is NAMED, not on every piece of it (§7), and the
 * sum a line is named at is the line — once, over its whole quantity. Rounded per
 * truck instead, a price of 11,5575 became 11,56 on each of six one-unit
 * shipments: 69,36 billed against an order that says 69,35, a cent on every
 * shipment after the first, and the documents no longer adding up to the order.
 *
 * Cured the way the order total is spread across lines — `allocateTotal` puts the
 * remainder in the last piece. Each document is the running total up to and
 * including it, less the running total before it; the last one absorbs whatever
 * the cent left over, and the documents come to the line exactly however many
 * pieces it left in.
 */
function billableLineNet(line: OrderItem, alreadyBilled: number, quantity: number): number {
  return round2(
    shippedLineNet(line, round2(alreadyBilled + quantity)) - shippedLineNet(line, alreadyBilled),
  )
}

/**
 * Has this document been WITHDRAWN by a correcting one?
 *
 * A corrected invoice is not deleted — the client received it — so "does the
 * client still hold a valid document for this" is a question about corrections,
 * not about the invoice itself.
 *
 * Withdrawn is not the same as corrected, and the difference decides real things.
 * A correction with the mirror amount takes the document back: the two together
 * come to zero and the client holds nothing. A correction with a stated smaller
 * amount only ADJUSTS it — a price fixed after the goods left — and the client is
 * still holding the original. Treated as withdrawn, that second kind would
 * unfreeze the line it just corrected, hand the order's services to the next
 * invoice to bill a second time, and let the order be deleted out from under a
 * document nobody had taken back.
 */
function isWithdrawn(order: StoreOrder, invoiceId: string): boolean {
  return isInvoiceWithdrawn(order.invoices, invoiceId)
}

/**
 * Has it been corrected at all, whichever way?
 *
 * One document is corrected once (model, section 8) — otherwise one invoice would
 * be reversed twice over. That limit counts every correction, not just withdrawals.
 */
function hasCorrection(order: StoreOrder, invoiceId: string): boolean {
  return order.invoices.some((i) => i.kind === 'correction' && i.correctsInvoiceId === invoiceId)
}

/** Invoices the client still holds for this delivery. */
function liveInvoicesFor(order: StoreOrder, shipmentId: string): Invoice[] {
  return order.invoices.filter(
    (i) => i.shipmentId === shipmentId && i.kind !== 'correction' && !isWithdrawn(order, i.id),
  )
}

/**
 * Ordinary documents of this order the client is still holding.
 *
 * An advance is deliberately not one of them: it is a promise to pay ahead, not a
 * charge for work presented, and services do not travel on it.
 */
function liveRegularInvoices(order: StoreOrder): Invoice[] {
  return order.invoices.filter((i) => i.kind === 'regular' && !isWithdrawn(order, i.id))
}

/** Which services a live document has already charged for. */
function billedServiceIds(order: StoreOrder): Set<string> {
  const billed = new Set<string>()
  for (const invoice of liveRegularInvoices(order)) {
    for (const id of invoice.coveredServiceIds) billed.add(id)
  }
  return billed
}

/** Services no live document has charged for — what the next one carries. */
function unbilledServices(order: StoreOrder): OrderService[] {
  const billed = billedServiceIds(order)
  return order.services.filter((s) => !billed.has(s.id))
}

/** Documents the client still holds that charged for this service line. */
function liveInvoicesCoveringService(order: StoreOrder, serviceLineId: string): Invoice[] {
  return liveRegularInvoices(order).filter((i) => i.coveredServiceIds.includes(serviceLineId))
}

/** What a set of service lines comes to, net. */
function servicesNet(services: OrderService[]): number {
  return services.reduce((sum, s) => round2(sum + calcLine(toPricingLine(s)).lineNet), 0)
}

/**
 * What the client is still holding on this document — the invoice and whatever
 * correction has already adjusted it.
 *
 * Withdrawing it mirrors THIS, not the figure it was first issued for: an
 * adjustment left standing against a document that no longer exists is money on
 * no paper, which is the whole disease this module is being treated for.
 */
function outstandingNetOf(order: StoreOrder, invoice: Invoice): number {
  return order.invoices.reduce(
    (sum, i) => (i.correctsInvoiceId === invoice.id ? round2(sum + i.amountNet) : sum),
    invoice.amountNet,
  )
}

/**
 * An invoice is tied to a shipment, which is why adding lines after one is
 * issued is not a problem: the new lines leave on their own truck and land on
 * their own invoice. A correcting invoice is only for fixing an issued one.
 */
export function mockCreateInvoice(
  orderId: string,
  data: {
    kind?: InvoiceKind
    shipmentId?: string | null
    correctsInvoiceId?: string | null
    amountNet?: number
    /** What the client pays. Converted here, so the caller never does VAT arithmetic. */
    amountGross?: number
    reason?: string | null
    /** The order version the caller was looking at — contract §3. */
    version?: number
  },
): Invoice {
  const order = STORE.find((o) => o.id === orderId)
  if (!order) throw refuse('ORDER_NOT_FOUND')
  assertVersion(order, data.version)
  const kind: InvoiceKind = data.kind ?? 'regular'
  const reason = data.reason?.trim() ?? ''

  // Services never ship, so no delivery can carry them: they ride on an ordinary
  // invoice of the order — the same document that freezes them, because the
  // amount and the freeze have to be one decision, or a service ends up frozen by
  // a document that never charged for it.
  //
  // WHICH services is decided here, once, and recorded: those no live document has
  // charged for yet. "The first regular invoice carries them" was one rule too
  // many — a service added to a live order afterwards (model §6 allows it) could
  // then never reach a document at all, while every correction froze it against
  // the document that had charged for none of it (§4.6).
  const carried = kind === 'regular' ? unbilledServices(order) : []

  // An ordinary invoice is billed off a delivery — for GOODS. Services do not
  // ship, so there is no waybill to demand of them: an invoice that carries
  // nothing but unbilled services stands on its own (§4.6), and its amount comes
  // from them. It is still an ordinary invoice and not an advance — an advance is
  // a promise to pay ahead, and this is work done and presented.
  if (kind === 'regular' && !data.shipmentId && carried.length === 0) {
    throw refuse('INVOICE_NEEDS_SHIPMENT')
  }
  // An advance is paid before anything ships — a shipment of its own would make
  // it an ordinary invoice, and the delivery would then be billed twice.
  if (kind === 'advance' && data.shipmentId) throw refuse('ADVANCE_HAS_NO_SHIPMENT')

  let original: Invoice | undefined
  if (kind === 'correction') {
    if (!data.correctsInvoiceId) throw refuse('CORRECTION_NEEDS_ORIGINAL')
    // The reason travels to the client's accountant with the document. "The
    // amount changed" is not something they can file, so it is mandatory.
    if (!reason) throw refuse('CORRECTION_REASON_REQUIRED')
    original = order.invoices.find((i) => i.id === data.correctsInvoiceId)
    if (!original) throw refuse('ORIGINAL_INVOICE_NOT_FOUND')
    // A correction corrects an issued document, not another correction.
    if (original.kind === 'correction') throw refuse('CANNOT_CORRECT_A_CORRECTION')
    // Taken back once: a second withdrawal would reverse the same document twice
    // over, and there is nothing left of it to take back anyway.
    if (isWithdrawn(order, original.id)) throw refuse('INVOICE_ALREADY_CORRECTED')
    // A stated amount ADJUSTS the document, and adjustments are limited by the
    // amount, not by their number. "One document is adjusted once" was a proxy
    // for the invariant that actually matters — corrections must not add up past
    // what the client is holding — and on the first partial return the proxy and
    // the invariant part company: a delivery could be returned in pieces exactly
    // once, and the second piece was refused with money still left on the paper.
    // So the real thing is checked instead (§4.6).
    // Only downwards. A credit cannot give back more than the document still
    // has on it; charging MORE is not bounded by that number at all — the client
    // simply owes more than before. Bounding both directions refused a legitimate
    // price correction upwards, and the fuzzer found it inside a minute.
    const adjustment = statedAmounts(order, data)?.net
    if (
      adjustment !== undefined &&
      adjustment < 0 &&
      round2(-adjustment) > round2(outstandingNetOf(order, original))
    ) {
      throw refuse('CORRECTION_EXCEEDS_ORIGINAL')
    }
  } else if (data.correctsInvoiceId) {
    throw refuse('CORRECTION_NEEDS_KIND')
  }

  // Mirror amount → the document is taken back. Stated amount → it is adjusted and
  // the client goes on holding it. See `withdrawsOriginal`.
  const stated = original ? statedAmounts(order, data) : undefined
  const withdrawsOriginal = original !== undefined && stated === undefined

  let net: number
  /**
   * Брутто, НАЗВАННЫЙ вызывающим, если он был назван. Документ обязан показать
   * именно его: пересчёт из округлённого нетто уводит сумму на копейку от набранной.
   */
  let statedGross: number | undefined
  if (original) {
    // Withdrawing the document means the mirror image of what the client is
    // holding — see `outstandingNetOf`. An explicit amount is still allowed — a
    // price corrected downwards is a partial correction — but the default is the
    // whole thing, because that is what a cancellation is.
    net = stated?.net ?? round2(-outstandingNetOf(order, original))
    statedGross = stated?.gross
  } else if (data.shipmentId) {
    const shipment = order.shipments.find((s) => s.id === data.shipmentId)
    if (!shipment) throw refuse('SHIPMENT_NOT_FOUND')
    // Goods that came back cannot be billed.
    if (shipment.cancelled) throw refuse('SHIPMENT_CANCELLED')
    // One delivery, one invoice — a second one would bill the client twice. A
    // corrected one no longer counts: the client is not holding it any more.
    if (liveInvoicesFor(order, shipment.id).length > 0) {
      throw refuse('SHIPMENT_ALREADY_INVOICED')
    }
    // The amount comes from the delivery, not from the caller: an invoice that
    // disagrees with its own waybill is the thing this whole model avoids.
    const goods = shipment.lines.reduce((sum, sl) => {
      const line = order.items.find((i) => i.id === sl.lineId)
      if (!line) return sum
      return round2(sum + billableLineNet(line, billedQuantityOf(order, sl.lineId), sl.quantity))
    }, 0)
    net = round2(goods + servicesNet(carried))
  } else if (kind === 'regular') {
    // Nothing but services — the case above with no delivery under it.
    net = servicesNet(carried)
  } else {
    const amount = statedAmounts(order, data)
    if (amount === undefined) throw refuse('INVOICE_AMOUNT_REQUIRED')
    net = amount.net
    statedGross = amount.gross
  }

  // Заявленный брутто побеждает вычисленный: см. `statedAmounts`. Там, где его не
  // называли (счёт по отгрузке, счёт за услуги), брутто как и раньше выводится из нетто.
  const gross = statedGross ?? netToGross(net, order.vatMode, order.vatPercent)
  const invoice: Invoice = {
    id: `${order.id}-INV-${order._nextInvoiceSeq}`,
    orderId: order.id,
    number: `${order.orderNumber}/INV-${order._nextInvoiceSeq}`,
    issuedAt: new Date().toISOString(),
    kind,
    // A correction belongs to the same delivery as the document it withdraws,
    // even when the caller only names the invoice.
    shipmentId: data.shipmentId ?? original?.shipmentId ?? null,
    correctsInvoiceId: data.correctsInvoiceId ?? null,
    withdrawsOriginal,
    // What this document charged for, decided once and travelling with it.
    coveredServiceIds: carried.map((s) => s.id),
    amountNet: net,
    amountVat: round2(gross - net),
    amountGross: gross,
    reason: reason || null,
  }
  order._nextInvoiceSeq++
  order.invoices.push(invoice)

  if (kind === 'correction') {
    // The document has been withdrawn, so what it froze is frozen no longer —
    // unless another live invoice still covers it. Without this the "correction"
    // operation would be pointless: the line it exists to fix stays uneditable.
    refreshDocumentFreeze(order)

    // A withdrawal takes the services it carried off paper with it, and they have
    // to land somewhere. While the client holds no other ordinary document for
    // this order, nothing is stranded: the next regular invoice picks them up the
    // ordinary way. But when other deliveries are already invoiced, that next
    // invoice need never come — every delivery has its document — and the money
    // sits on nothing at all (§4.6, finding 4). So the withdrawal puts it straight
    // back on an ordinary invoice of its own, which needs no delivery under it.
    const released = original?.coveredServiceIds ?? []
    if (
      withdrawsOriginal &&
      released.length > 0 &&
      liveRegularInvoices(order).length > 0 &&
      unbilledServices(order).length > 0
    ) {
      mockCreateInvoice(order.id, { kind: 'regular' })
    }
  } else {
    // Everything on an issued invoice is frozen from now on — including services,
    // which never ship and would otherwise stay editable forever.
    if (invoice.shipmentId) {
      const shipment = order.shipments.find((s) => s.id === invoice.shipmentId)
      shipment?.lines.forEach((sl) => {
        const item = order.items.find((i) => i.id === sl.lineId)
        if (item) item.documentIssued = true
      })
    }
    // Only the services this document actually billed, and no others: a service
    // the invoice predates was never charged for by it.
    carried.forEach((s) => {
      s.documentIssued = true
    })
  }

  recalcOrder(order)
  bumpVersion(order)
  return clone(invoice)
}

/**
 * Суммы, названные вызывающим, — из одного поля, никогда из обоих.
 *
 * Возвращает ОБЕ: и нетто, и брутто. Раньше возвращалось только нетто, а брутто
 * потом выводилось из него обратно — и на этом круге терялась копейка. При НДС 21 %
 * заявленные 15000 превращались в 12396.69 нетто (округление до копейки), а обратно
 * давали 14999.99. Документ называл не ту сумму, которую набрал человек.
 *
 * Развилка решена так: если брутто ЗАЯВЛЕН, документ обязан назвать именно его, а
 * нетто и НДС вывести из него. Второй возможный ответ — предупредить, что 15000 при
 * 21 % недостижим (`achievableGross` в домене умеет это считать) — верен для ИТОГА
 * ЗАКАЗА, где нетто раскладывается по строкам и обязано сойтись с их суммой. У
 * авансового счёта строк под ним нет: сумма заявлена целиком, и терять на ней копейку
 * не из чего.
 *
 * Обратное направление не меняется: заявлено нетто — брутто выводится из него, как и
 * было.
 */
function statedAmounts(
  order: StoreOrder,
  data: { amountNet?: number; amountGross?: number },
): { net: number; gross: number } | undefined {
  if (data.amountNet !== undefined && data.amountGross !== undefined) {
    throw refuse('INVOICE_AMOUNT_AMBIGUOUS')
  }
  if (data.amountNet !== undefined) {
    const net = round2(data.amountNet)
    return { net, gross: netToGross(net, order.vatMode, order.vatPercent) }
  }
  if (data.amountGross !== undefined) {
    const gross = round2(data.amountGross)
    return { gross, net: grossToNet(gross, order.vatMode, order.vatPercent) }
  }
  return undefined
}

/**
 * Recomputes `documentIssued` on every line and service from the invoices that
 * are still live.
 *
 * Derived rather than toggled: a line can be covered by two invoices, and
 * clearing the flag when one of them is corrected would unfreeze a line the
 * client still holds a document for.
 */
function refreshDocumentFreeze(order: StoreOrder): void {
  const live = order.invoices.filter((i) => i.kind !== 'correction' && !isWithdrawn(order, i.id))
  const covered = new Set<string>()
  for (const invoice of live) {
    if (!invoice.shipmentId) continue
    const shipment = order.shipments.find((s) => s.id === invoice.shipmentId)
    shipment?.lines.forEach((sl) => covered.add(sl.lineId))
  }
  for (const item of order.items) {
    item.documentIssued = covered.has(item.id)
    applyPricing(item, syncLineState(toPricingLine(item)))
  }
  // A service is frozen by the one document that billed IT, and by no other — a
  // question about that service, never about "some invoice covers services".
  const billed = billedServiceIds(order)
  for (const service of order.services) {
    service.documentIssued = billed.has(service.id)
  }
}

/**
 * One order that has taken goods back — the returns panel needs something in it.
 *
 * Built through the real endpoint rather than by pushing an object onto the
 * order, for the same reason the showcase shipments are: a return that skipped
 * `mockCreateReturn` would put no movements on the shelf and no correction on
 * the documents, and the demo would then contradict the module it demonstrates.
 *
 * Two lines, deliberately different: one sound and refunded, one faulty and not.
 * That is the pair the card's two axes exist for, and a demo showing only the
 * simple case teaches the wrong model.
 */
function buildShowcaseReturn(): void {
  // Never a hand-built scenario and never the showcase: those orders exist to
  // demonstrate exact states, and tests pin their document counts. A return
  // dropped onto one of them changes a fixture somebody else is reading.
  const reserved = new Set(mockOrderScenarios().map((s) => s.id))
  reserved.add('ORD-100')

  const candidate = STORE.find(
    (order) =>
      !reserved.has(order.id) &&
      order.shipments.some((s) => !s.cancelled) &&
      order.items.filter((i) => i.shippedQuantity > 0).length >= 2,
  )
  if (!candidate) return

  const [first, second] = candidate.items.filter((i) => i.shippedQuantity > 0)
  if (!first || !second) return

  try {
    mockCreateReturn(candidate.id, {
      lines: [
        {
          lineId: first.id,
          quantity: round2(Math.min(1, first.shippedQuantity)),
          condition: 'good',
          compensated: true,
        },
        {
          lineId: second.id,
          quantity: round2(Math.min(1, second.shippedQuantity)),
          condition: 'defective',
          compensated: false,
        },
      ],
      reason: 'Wrong profile delivered; one length arrived bent',
      version: candidate.version,
    })
  } catch {
    // The demo warehouse is generated, so the batches a line left from may no
    // longer hold what a return needs. A missing demo return is worth less than a
    // module that refuses to load.
  }
}

// Last in the file, and it has to be: the showcase drives the real endpoints, and
// those read counters and helpers declared further down. Called any earlier it
// walks into the temporal dead zone of the first one it touches.
// The showcase pays invoices and orders goods the shelf cannot cover, and it does
// it through the real endpoints — which emit notifications. Loading a module is
// not an event, so the seed is built with the feed muted; see `seedQuietly` in
// `notifications.ts`. Nothing else in this file's seed reaches an emitter today,
// and nothing needs to be wrapped in advance: the guard against the next one is
// the load-time check in `notification-triggers.spec.ts`, which compares the feed
// as it stands after import against the seeded records — whatever path wrote them.
seedQuietly(buildShowcaseOrder)

/**
 * Документы у ДОЛИ отгруженных заказов — решение владельца от 2026-08-30 (пункт 6).
 *
 * Было: секция «Выставленные счета» пуста у 43 клиентов из 55, а настоящие счета —
 * ровно у одного. Дыра не в отображении: секция ВЫВОДИТСЯ из счетов заказов, своего
 * хранилища у неё нет, а документы выписывались почти только у собранных руками.
 *
 * Доля, а не «всем отгруженным»: «отгружено, а счёт ещё не выписан» — законное
 * состояние, которое модуль умеет показывать, и стереть его значило бы украсить
 * демо-данные вместо того, чтобы их наполнить.
 *
 * Доля ДЕТЕРМИНИРОВАННАЯ, по остатку от деления индекса: случайная переставляла бы
 * демо-данные от прогона к прогону, и тесты флейкали бы по причине, к коду отношения
 * не имеющей. Три остатка — три состояния, и все три обязаны присутствовать:
 *
 *   index % 3 === 0 → счёт выписан и оплачен       (в реестре закрыт)
 *   index % 3 === 1 → счёт выписан, денег нет      (в реестре долг)
 *   index % 3 === 2 → отгружено, счёт не выписан   (в реестре его нет вовсе)
 *
 * Деньги НАЗЫВАЮТ свой документ. Платёж без ссылки на счёт ничей долг не закрывает —
 * это правило модели, а не упрощение мока, и именно на нём прошлый список ловил
 * расхождение: карточка показывала деньги полученными, а реестр рядом рисовал по
 * тому же счёту «Просрочен» и «оплачено 0.00».
 *
 * Сценарные заказы и показательный ORD-100 не трогаются: они существуют, чтобы
 * демонстрировать точные состояния, и тесты пиноют их числа документов. Ровно то же
 * правило соблюдает `buildShowcaseReturn` ниже.
 *
 * Всё — через настоящие эндпоинты. Счёт, положенный объектом в обход
 * `mockCreateInvoice`, не заморозил бы строки, которые он покрывает, и демо показало
 * бы свободно редактируемую строку против документа, который клиент держит в руках.
 */
function issueSeedInvoices(): void {
  const reserved = new Set(mockOrderScenarios().map((sc) => sc.id))
  reserved.add(SHOWCASE_ORDER_ID)

  STORE.forEach((order, index) => {
    if (reserved.has(order.id)) return
    if (index % 3 === 2) return

    const shipment = order.shipments.find((sh) => !sh.cancelled)
    if (!shipment) return
    if (liveInvoicesFor(order, shipment.id).length > 0) return
    // Деньги, не названные документом, на этом заказе уже есть — такой случай
    // разбирает `issueProformaForPrepayment`, и второй раз его решать здесь незачем.
    if (order.payments.some((pay) => pay.invoiceId === null && pay.amount > 0)) return

    try {
      mockCreateInvoice(order.id, { kind: 'regular', shipmentId: shipment.id })
    } catch {
      // Отгрузка, которую нельзя выставить (уже выставлена, отменена, пуста) —
      // демо обойдётся без этого документа.
      return
    }

    const issued = order.invoices[order.invoices.length - 1]
    if (!issued) return
    // Документ датируется отгрузкой, а не загрузкой страницы: панель сортирует по этому.
    issued.issuedAt = shipment.shippedAt

    if (index % 3 !== 0) return

    try {
      // Ровно сумма документа — до копейки, иначе реестр покажет «переплачено».
      mockAddOrderPayment(order.id, {
        amount: issued.amountGross,
        purpose: 'balance',
        note: 'Payment against invoice',
        invoiceId: issued.id,
      })
    } catch {
      // Платёж отклонён — счёт остаётся открытым, это тоже законное состояние.
    }
  })
}

/*
 * Вызывается ЗДЕСЬ, а не сразу после `createScenarioShipments()`, и это не вкусовщина:
 * `SHOWCASE_ORDER_ID` объявлен ниже того места через `const`, и вызов оттуда попал бы в
 * его временную мёртвую зону. Тот же порядок и по той же причине, о которой файл
 * предупреждает у `buildShowcaseOrder`.
 *
 * И раньше показательного возврата: тот выбирает первый неслужебный заказ с двумя
 * отгруженными строками, и если у заказа уже есть счёт, возврат ложится на документ
 * корректировкой — то есть ровно так, как это происходит в жизни.
 */
/*
 * Под `seedQuietly` — по той же причине, что и показательный заказ выше: проход идёт
 * через настоящие эндпоинты, а те шлют уведомления. Загрузка модуля — не событие, и
 * колокольчик не должен показывать десяток «выставлен счёт» при первом открытии
 * приложения.
 *
 * Это не предусмотрительность: первая версия правки была без обёртки, и её поймал
 * сторож `notification-triggers.spec.ts` — тот самый, который в комментарии к
 * `seedQuietly(buildShowcaseOrder)` назван защитой от следующего такого случая.
 */
seedQuietly(issueSeedInvoices)

buildShowcaseReturn()

// ─── Audit source ───────────────────────────────────────────────────────────

/** The order logs, for the merged audit feed — same store the card reads. */
export function orderAuditSources(): AuditSource[] {
  return STORE.filter((o) => o.auditLog.length).map((o) => ({
    entityType: 'order' as const,
    entityId: o.id,
    entityLabel: o.orderNumber,
    log: o.auditLog,
  }))
}

// ─── Реестр входящих: счета заказов, а не отдельные записи ──────────────────

/**
 * Счета к получению по всем заказам — то, из чего страница «Входящие» строит
 * свои строки (пункт 13 плана `review-followups.md`).
 *
 * Живёт здесь по той же причине, что и `orderAuditSources`: счета принадлежат
 * заказу. Сам расчёт «сколько выставлено и сколько по этому пришло» — не здесь,
 * а в домене (`invoiceBalances`): тот же вопрос задают сводка счетов клиента и
 * модалка регистрации оплаты, и три экземпляра одного расчёта разошлись бы в тот
 * день, когда корректировки поменяются. Два из них уже разошлись.
 *
 * Что НЕ попадает в реестр:
 * - корректировка сама по себе — она не самостоятельный долг, а поправка к сумме
 *   исходного счёта, и уже учтена в ней;
 * - счёт, отозванный корректировкой на зеркальную сумму: клиент не держит ничего,
 *   значит и требовать по нему нечего.
 */
export function orderReceivables(): Receivable[] {
  const rows: Receivable[] = []
  for (const order of STORE) {
    // «Сколько выставлено и сколько по этому пришло» считает домен, один раз на
    // все три места, где этот вопрос задаётся (`invoiceBalances`). Свой экземпляр
    // расчёта здесь и второй в сводке клиента уже разошлись на деньгах, названных
    // корректировкой: сводка засчитывала их, реестр — нет.
    const balances = invoiceBalances(order.invoices, order.payments)
    for (const balance of balances) {
      if (balance.withdrawn) continue
      const invoice = order.invoices.find((i) => i.id === balance.id)!
      const dueDate = receivableDueDate(invoice.issuedAt, order.clientPaymentTermsDays)

      rows.push({
        id: invoice.id,
        invoiceNumber: invoice.number,
        issuedAt: invoice.issuedAt,
        dueDate,
        orderId: order.id,
        orderNumber: order.orderNumber,
        clientId: order.clientId,
        clientName: order.clientName,
        currency: order.currency,
        amount: balance.amount,
        paidAmount: balance.paidAmount,
        // НЕ зажимается нулём. Домен рядом говорит прямо: «переплату скрывать
        // нельзя, её видно как есть» (`domain/receivable.ts`, поле `outstanding`),
        // и карточка заказа её так и показывает — `useOrderCard` разбирает
        // отрицательный остаток в состояние `overpaid`. Реестр, приводивший то же
        // число к нулю, спорил с обоими и делал переплату невидимой ровно там, где
        // деньги сводят. Решение владельца 2026-08-30: показывать как есть.
        outstandingAmount: balance.outstanding,
        paidAt: balance.paidAt,
        status: receivableStatus({
          amount: balance.amount,
          paidAmount: balance.paidAmount,
          dueDate,
        }),
      })
    }
  }
  return rows
}

/**
 * Каталог «код → статус» — источник правды для `refuse()`, один на весь домен заказов (Л5).
 * Распределение по классам — таблица §3.2 `orders-backend-plan.md`: `*_NOT_FOUND` → 404,
 * состояние записи мешает операции → 409, негодный вход → 422. Права `FORBIDDEN_*` собираются
 * динамически (`refuse()` распознаёт их по префиксу, не по этому каталогу) и внутренние
 * инварианты (`DUPLICATE_LINE_ID`, `ALLOCATION_EXCEEDS_QUANTITY`) остаются 500 — §6 контракта
 * домена запрещает выставлять их наружу как часть протокола.
 */
const ORDERS_REFUSAL_STATUS: Record<string, number> = {
  // Не найдено — 404
  ORDER_NOT_FOUND: 404,
  CLIENT_NOT_FOUND: 404,
  CATALOG_PRODUCT_NOT_FOUND: 404,
  CATALOG_SERVICE_NOT_FOUND: 404,
  ORDER_ITEM_NOT_FOUND: 404,
  ORDER_SERVICE_NOT_FOUND: 404,
  ORDER_AUDIT_ENTRY_NOT_FOUND: 404,
  ORDER_FILE_NOT_FOUND: 404,
  ALLOCATION_LINE_NOT_FOUND: 404,
  BATCH_PICK_NOT_FOUND: 404,
  SHIPMENT_NOT_FOUND: 404,
  SHIPMENT_BATCH_NOT_FOUND: 404,
  RETURN_BATCH_NOT_FOUND: 404,
  PAYMENT_NOT_FOUND: 404,
  PAYMENT_INVOICE_NOT_FOUND: 404,
  ORIGINAL_INVOICE_NOT_FOUND: 404,
  // Состояние записи мешает операции — 409
  ORDER_VERSION_CONFLICT: 409,
  ORDER_HAS_INVOICE: 409,
  ORDER_HAS_SHIPMENT: 409,
  ORDER_HAS_PAYMENT: 409,
  LINE_HAS_SHIPMENT: 409,
  LINE_ON_INVOICE: 409,
  LINE_NOT_FROZEN: 409,
  INVOICE_ALREADY_CORRECTED: 409,
  SHIPMENT_ALREADY_CANCELLED: 409,
  SHIPMENT_ALREADY_INVOICED: 409,
  SHIPMENT_CANCELLED: 409,
  CANNOT_CORRECT_A_CORRECTION: 409,
  STATUS_BLOCKED_BY_STOCK: 409,
  // Негодный вход — 422
  UNKNOWN_SORT_KEY: 422,
  UNKNOWN_SORT_DIRECTION: 422,
  INVALID_DATE_FILTER: 422,
  INVALID_PAGE: 422,
  UNKNOWN_ORDER_STATUS: 422,
  NUMBER_NOT_FINITE: 422,
  MANUAL_COST_REASON_REQUIRED: 422,
  ALLOCATIONS_NOT_ACCEPTED: 422,
  ZERO_QUANTITY: 422,
  UNIT_NOT_IN_CATALOG: 422,
  UNIT_NOT_CONVERTIBLE: 422,
  UNIT_CHANGE_AFTER_SHIPMENT: 422,
  QUANTITY_NOT_WHOLE: 422,
  OFFCUTS_EXCEED_QUANTITY: 422,
  BATCH_PRODUCT_MISMATCH: 422,
  BATCH_PICK_EXCEEDS_FREE: 422,
  BATCH_PICKS_EXCEED_QUANTITY: 422,
  CORRECTION_REASON_REQUIRED: 422,
  CORRECTION_NEEDS_CHANGE: 422,
  DUPLICATE_SHIPMENT_LINE: 422,
  SHIPMENT_QUANTITY_MUST_BE_POSITIVE: 422,
  SHIPMENT_EXCEEDS_REMAINING: 422,
  SHIPMENT_HAS_NO_LINES: 422,
  SHIPMENT_EXCEEDS_STOCK: 422,
  RETURN_REASON_REQUIRED: 422,
  RETURN_HAS_NO_LINES: 422,
  DUPLICATE_RETURN_LINE: 422,
  RETURN_QUANTITY_MUST_BE_POSITIVE: 422,
  RETURN_EXCEEDS_SHIPPED: 422,
  RETURN_SPLITS_OFFCUT: 422,
  PAYMENT_AMOUNT_REQUIRED: 422,
  REFUND_MUST_BE_NEGATIVE: 422,
  REFUND_INVOICE_REQUIRED: 422,
  INVOICE_NEEDS_SHIPMENT: 422,
  ADVANCE_HAS_NO_SHIPMENT: 422,
  CORRECTION_NEEDS_ORIGINAL: 422,
  CORRECTION_NEEDS_KIND: 422,
  CORRECTION_EXCEEDS_ORIGINAL: 422,
  INVOICE_AMOUNT_REQUIRED: 422,
  INVOICE_AMOUNT_AMBIGUOUS: 422,
  // Внутренние инварианты — 500, наружу не выставляются (§6 контракта)
  DUPLICATE_LINE_ID: 500,
  ALLOCATION_EXCEEDS_QUANTITY: 500,
}

/**
 * Отказ мока в форме настоящего сервера: код в поле `code`, статус — из каталога выше, а не
 * в тексте (`00-conventions.md` §2). `message` остаётся прежним текстом целиком — на него
 * смотрят уже написанные спеки домена; `code` — эта же строка целиком, либо, для сообщений
 * вида `CODE: подробности`, приставка до первого `: `.
 */
function refuse(message: string, fieldErrors?: Record<string, string>): ApiRequestError {
  const sep = message.indexOf(': ')
  const code = sep === -1 ? message : message.slice(0, sep)
  const status = code.startsWith('FORBIDDEN_') ? 403 : (ORDERS_REFUSAL_STATUS[code] ?? 500)
  return new ApiRequestError({ status, message, code, fieldErrors })
}

/**
 * Одна и та же ли это партия (и один и тот же кусок) — то, что решает, прирастить
 * существующую долю раскладки или завести рядом новую.
 *
 * Отдельной функцией — не ради переиспользования, а ради длины строки: условие с
 * `!m.pinned` не влезает в `printWidth` prettier. Перенос его на три строки сдвинул
 * бы весь файл ниже 3141, а вместе с ним и ссылки `файл:строка` из
 * `roo_code/roo-context/api/orders.md`, которые контроллер не перенумеровывает.
 * Объявление в конце файла ничьих номеров не двигает.
 */
function sameSource(
  a: { batchId: string | null; offcutId: string | null },
  b: { batchId: string | null; offcutId: string | null },
): boolean {
  return a.batchId === b.batchId && a.offcutId === b.offcutId
}
