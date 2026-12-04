import { describe, it, expect } from 'vitest'
import {
  applyLineEdit,
  canEditLineField,
  deltaToOps,
  lineEditDelta,
  lineEditErrorKey,
  lineKindOf,
  type LineEditContext,
  type LineEditOp,
} from './orderLineEdits'
import {
  mockAddOrderItem,
  mockAddOrderService,
  mockCreateOrder,
  mockGetOrder,
  mockPatchOrder,
  mockUpdateOrderItem,
  mockUpdateOrderService,
} from './mocks/orders'
import { ApiRequestError } from '@/types/api'
import { mockGetClients } from './mocks/clients'
import { batchesForProduct, mockCreateBatch, mockGetBatchOffers } from './mocks/warehouse'
import { STORE as PRODUCTS_STORE } from './mocks/products'
import { mockGetSettings, mockPatchConstants } from './mocks/settings'
import type { Order, OrderItem, OrderService } from '@/types/order'
import type { PricingLine } from '@/domain/orderPricing'

/**
 * The shelf these fixtures price against.
 *
 * A cost is the warehouse's answer and the orders API takes none from the body
 * (contract §4.2), so the 100,00 every line here has always been costed at is
 * stated where a cost actually lives: on the batches behind the product. The
 * lines below then get exactly the same figure they used to be handed, only by
 * the route a real client has.
 */
/**
 * Из чего карточка снимает меру строки заново (Р3).
 *
 * У сервера каталог и настройки под рукой, у чистой функции их нет: то же самое
 * приносит ей контекст правки. Собирается это здесь одной строкой, чтобы в
 * каждом случае было видно, что обе стороны читают ОДИН источник — тот же
 * товар и те же настройки арендатора.
 */
function measureSourceFor(productId: string): LineEditContext['measureSource'] {
  const settings = mockGetSettings()
  return {
    product: PRODUCTS_STORE.find((p) => p.id === productId)!,
    conversions: settings.conversions,
    weightBasis: settings.constants.weightBasis,
  }
}

const STOCK_UNIT_COST = 100
for (const batch of batchesForProduct('prod-001')) {
  batch.unitPrice = STOCK_UNIT_COST
  batch.totalCost = batch.quantity * STOCK_UNIT_COST
}

/**
 * A catalogue product the warehouse holds nothing of.
 *
 * It has to be a real one: an id the catalogue does not know is refused outright
 * (`CATALOG_PRODUCT_NOT_FOUND`), so "no stock" cannot be expressed by inventing
 * a product — only by naming one whose shelf is empty.
 */
const PRODUCT_OUT_OF_STOCK = 'prod-043'

function freshOrder(): Order {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' })
}

/** An order with one goods line and one service line, both untouched. */
function orderWithLines(quantity = 10, unitPrice = 120) {
  const created = freshOrder()
  const item = mockAddOrderItem(created.id, {
    productId: 'prod-001',
    quantity,
    unit: 'pcs',
    unitPrice,
  })
  const svc = mockAddOrderService(created.id, { serviceId: 'svc-001', quantity: 2, price: 60 })
  return { orderId: created.id, item, svc }
}

/** A line whose cost has a batch behind it — the only kind a reset can undo. */
function orderWithBatchLine() {
  const created = freshOrder()
  const itemWithBatch = mockAddOrderItem(created.id, {
    productId: 'prod-001',
    quantity: 10,
    unit: 'pcs',
    unitPrice: 120,
  })
  return { orderId: created.id, itemWithBatch }
}

function copy<T>(value: T): T {
  return structuredClone(value)
}

/**
 * The invariant the editable table stands on: the client applies an edit locally
 * for immediate feedback, and sends the same edit on Save. If those two ever
 * disagreed, a deferred save would hide it until the next reload.
 */
function expectSameOnBothSides(op: LineEditOp, quantity = 10, unitPrice = 120) {
  const { orderId, item } = orderWithLines(quantity, unitPrice)
  const local = copy(item)

  applyLineEdit(local, op, { defaultDiscountPercent: 0 })
  const stored = mockUpdateOrderItem(orderId, item.id, lineEditDelta(op, 'item'))

  expect(local).toEqual(stored)
}

describe('one edit, applied the same way on both sides', () => {
  it('quantity', () => {
    expectSameOnBothSides({ field: 'quantity', value: 4 })
  })

  it('unit price', () => {
    expectSameOnBothSides({ field: 'unitPrice', value: 111.5 })
  })

  it('line total', () => {
    expectSameOnBothSides({ field: 'lineTotal', value: 999.99 })
  })

  it('discount', () => {
    expectSameOnBothSides({ field: 'discountPercent', value: 7.5 })
  })

  it('planned margin', () => {
    expectSameOnBothSides({ field: 'marginPercent', value: 33.5 })
  })

  it('manual cost with a reason', () => {
    expectSameOnBothSides({ field: 'unitCost', value: 105, reason: 'Supplier invoice' })
  })

  it('unit', () => {
    // `prod-001` продаётся в штуках, и переводить его некуда: строка для этой
    // правки берётся на `prod-003` — склад в тоннах, продажа в килограммах.
    // Инвариант тот же: правка, применённая на клиенте, и та же правка,
    // применённая моком, дают ОДНУ строку. Разойдись они — отложенное
    // сохранение спрятало бы расхождение до следующей перезагрузки.
    const orderId = freshOrder().id
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 3.2,
    })
    const op: LineEditOp = { field: 'unit', value: 't' }
    const local = copy(item)

    applyLineEdit(local, op, { defaultDiscountPercent: 0 })
    const stored = mockUpdateOrderItem(orderId, item.id, lineEditDelta(op, 'item'))

    expect(local).toEqual(stored)
  })

  it('batch picks', async () => {
    // Выбор партий — единственная правка, которую клиент и сервер применяют РАЗНЫМ
    // кодом: у сервера склад, у карточки — присланные им предложения и лестница
    // добора. Значит именно здесь инвариант «одна правка — одна строка» и может
    // разойтись, и именно здесь его надо утверждать.
    //
    // Строка на `prod-003`: склад в тоннах, продажа в килограммах (план §1, З5).
    // Выбор назван в единице ПАРТИИ, цена партии — за тонну, а в строке и то и
    // другое обязано оказаться в килограммах. Партия своя и вдвое дешевле сидовых:
    // выбор переписывает и раскладку, и себестоимость, иначе сравнение
    // устраивалось бы бездействием.
    const chosen = await mockCreateBatch({
      productId: 'prod-003',
      batchNumber: 'TEST-EDITS-PICK',
      lotCode: 'TEST-EDITS-PICK-LOT',
      quantity: 1,
      uomId: batchesForProduct('prod-003')[0]!.uomId,
      unitPrice: 1000,
      receivedAt: '2026-08-01T00:00:00Z',
    })
    const orderId = freshOrder().id
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 3.2,
    })
    expect(item.allocations.some((a) => a.batchId === chosen.id)).toBe(false)

    const op: LineEditOp = { field: 'batchPicks', picks: [{ batchId: chosen.id, quantity: 0.1 }] }
    // Всё, чего у чистой функции нет, приходит полями того же контекста: список
    // предложений, запрошенный С ЭТОЙ строкой, и лестница добора из заказа.
    const ctx: LineEditContext = {
      defaultDiscountPercent: 0,
      batchOffers: mockGetBatchOffers('prod-003', { orderId, lineId: item.id }),
      costTopUp: mockGetOrder(orderId)!.costTopUp?.[item.id] ?? [],
      measureSource: measureSourceFor('prod-003'),
    }
    const local = copy(item)

    applyLineEdit(local, op, ctx)
    const stored = mockUpdateOrderItem(orderId, item.id, lineEditDelta(op, 'item'))

    expect(local).toEqual(stored)
    // И правка действительно произошла: 0,1 т выбранной партии легли в строку
    // сотней килограммов, а 1000 €/т — одним евро за килограмм.
    expect(stored.allocations).toEqual([
      {
        batchId: chosen.id,
        // Номер той же партии, которую выбрали, — и он ВХОДИТ в сравнение
        // `local` c `stored` выше: сервер и карточка берут его из одного и того же
        // предложения (К4), и разойтись им здесь негде.
        batchNumber: 'TEST-EDITS-PICK',
        offcutId: null,
        quantity: 100,
        unitCost: 1,
        currency: stored.allocations[0]!.currency,
        source: 'stock',
        pinned: true,
      },
    ])
    expect(stored.unitCost).toBe(1)
  })

  it('batch picks on a batch that carries its own length and weight', () => {
    // Тот же инвариант, но на правке, которая МЕНЯЕТ МЕРУ строки (Р3): партия
    // `whb-077` несёт фактический хлыст 12 м против номинальных 6 м товара и
    // фактический вес 11,48 кг/м против номинальных 11,71. При основании веса
    // «фактическое» это переписывает и меру, и — якорем Р1 — хранимую цену за
    // метр. Запиши это правило дважды, и клиент с сервером разойдутся здесь:
    // у `prod-003` из случая выше партийных фактов нет, и расхождения не видно.
    mockPatchConstants({ weightBasis: 'actual' })
    try {
      const orderId = freshOrder().id
      const item = mockAddOrderItem(orderId, {
        productId: 'prod-004',
        quantity: 50,
        unit: 'm',
        unitPrice: 20,
      })
      expect(item.measure!.perBase['uom-kg']).toBe(11.71)

      const op: LineEditOp = {
        field: 'batchPicks',
        picks: [{ batchId: 'whb-077', quantity: 50 }],
      }
      const ctx: LineEditContext = {
        defaultDiscountPercent: 0,
        batchOffers: mockGetBatchOffers('prod-004', { orderId, lineId: item.id }),
        costTopUp: mockGetOrder(orderId)!.costTopUp?.[item.id] ?? [],
        measureSource: measureSourceFor('prod-004'),
      }
      const local = copy(item)

      applyLineEdit(local, op, ctx)
      const stored = mockUpdateOrderItem(orderId, item.id, lineEditDelta(op, 'item'))

      expect(local).toEqual(stored)
      // И правка действительно сдвинула обе величины, а не сравнялась бездействием.
      expect(stored.measure!.perBase['uom-kg']).toBe(11.48)
      expect(stored.namedUnitPrice).not.toBe(20)
    } finally {
      mockPatchConstants({ weightBasis: 'theoretical' })
    }
  })

  it('reset to the computed price, re-applying the order default', () => {
    const { orderId, item } = orderWithLines()
    // The order default is what "computed" means, and the server reads it from
    // its own copy — which is why the card saves the fields before the edits.
    mockPatchOrder(orderId, { defaultDiscountPercent: 3 })
    mockUpdateOrderItem(orderId, item.id, lineEditDelta({ field: 'unitPrice', value: 90 }, 'item'))
    const priced = mockGetOrder(orderId)!.items[0]!
    expect(priced.manualUnitPrice).not.toBeNull()

    const local = copy(priced)
    applyLineEdit(local, { field: 'resetPrice' }, { defaultDiscountPercent: 3 })
    const stored = mockUpdateOrderItem(
      orderId,
      item.id,
      lineEditDelta({ field: 'resetPrice' }, 'item'),
    )

    expect(local).toEqual(stored)
    expect(stored.manualUnitPrice).toBeNull()
    expect(stored.discountPercent).toBe(3)
  })

  it('reset of a manual cost, back to the warehouse figure', () => {
    const { orderId, itemWithBatch } = orderWithBatchLine()
    mockUpdateOrderItem(orderId, itemWithBatch.id, {
      manualUnitCost: 140,
      manualCostReason: 'Typed by hand',
    })
    const manual = mockGetOrder(orderId)!.items[0]!
    expect(manual.costSource).toBe('manual')
    expect(manual.unitCost).toBe(140)

    const local = copy(manual)
    applyLineEdit(local, { field: 'resetCost' }, { defaultDiscountPercent: 0 })
    const stored = mockUpdateOrderItem(orderId, itemWithBatch.id, { manualUnitCost: null })

    expect(local).toEqual(stored)
    expect(stored.manualCostReason).toBeNull()
    expect(stored.costSource).toBe('stock')
    expect(stored.unitCost).toBe(100)
  })

  it('a second cost edit keeps the reason already on the line', () => {
    // The reason says why this cost is hand-entered at all, not what the exact
    // number is, so a follow-up correction does not have to repeat it. The card
    // still shows it prefilled, which is where it gets rewritten.
    const { orderId, item } = orderWithLines()
    mockUpdateOrderItem(orderId, item.id, {
      manualUnitCost: 120,
      manualCostReason: 'Batch not booked in',
    })
    const first = mockGetOrder(orderId)!.items[0]!

    const local = copy(first)
    const op: LineEditOp = { field: 'unitCost', value: 130 }
    applyLineEdit(local, op, { defaultDiscountPercent: 0 })
    const stored = mockUpdateOrderItem(orderId, item.id, lineEditDelta(op, 'item'))

    expect(local).toEqual(stored)
    expect(stored.unitCost).toBe(130)
    expect(stored.manualCostReason).toBe('Batch not booked in')
  })

  it('a service line — same rules, cost taken directly', () => {
    const { orderId, svc } = orderWithLines()
    const op: LineEditOp = { field: 'unitCost', value: 25 }
    const local = copy(svc)

    applyLineEdit(local, op, { defaultDiscountPercent: 0 })
    const stored = mockUpdateOrderService(orderId, svc.id, lineEditDelta(op, 'service'))

    expect(local).toEqual(stored)
    expect(stored.unitCost).toBe(25)
    expect(stored.cost).toBe(25)
  })

  it('a shrinking quantity trims the batch breakdown on both sides', () => {
    const { orderId, itemWithBatch } = orderWithBatchLine()
    expect(itemWithBatch.allocations.length).toBeGreaterThan(0)
    const local = copy(itemWithBatch)

    applyLineEdit(local, { field: 'quantity', value: 3 }, { defaultDiscountPercent: 0 })
    const stored = mockUpdateOrderItem(orderId, itemWithBatch.id, { quantity: 3 })

    expect(local).toEqual(stored)
    const allocated = stored.allocations.reduce((sum, a) => sum + a.quantity, 0)
    expect(allocated).toBeLessThanOrEqual(3)
  })
})

describe('the order of edits is part of the edit', () => {
  it('margin then price keeps the manual price; price then margin clears it', () => {
    const { item } = orderWithLines()

    const marginFirst = copy(item)
    applyLineEdit(marginFirst, { field: 'marginPercent', value: 50 }, { defaultDiscountPercent: 0 })
    applyLineEdit(marginFirst, { field: 'unitPrice', value: 130 }, { defaultDiscountPercent: 0 })

    const priceFirst = copy(item)
    applyLineEdit(priceFirst, { field: 'unitPrice', value: 130 }, { defaultDiscountPercent: 0 })
    applyLineEdit(priceFirst, { field: 'marginPercent', value: 50 }, { defaultDiscountPercent: 0 })

    expect(marginFirst.manualUnitPrice).toBe(130)
    expect(marginFirst.unitPrice).toBe(130)
    // A margin edit is a rule, not a price: it releases the lock and reprices.
    expect(priceFirst.manualUnitPrice).toBeNull()
    expect(priceFirst.unitPrice).toBe(150)
  })

  it('is why edits go out one at a time and not as one accumulated delta', () => {
    const { orderId, item } = orderWithLines()
    // Sent as a single delta, the server can only apply a documented order —
    // margin before price — whatever the admin actually did.
    const stored = mockUpdateOrderItem(orderId, item.id, {
      marginPercent: 50,
      manualUnitPrice: 130,
    })
    expect(stored.manualUnitPrice).toBe(130)
  })
})

describe('a refused edit changes nothing', () => {
  it('leaves the local line untouched when the price is frozen', () => {
    const { item } = orderWithLines()
    const frozen = { ...copy(item), documentIssued: true }
    const before = copy(frozen)

    expect(() =>
      applyLineEdit(frozen, { field: 'unitPrice', value: 99 }, { defaultDiscountPercent: 0 }),
    ).toThrow('PRICE_FROZEN_BY_SHIPMENT')
    expect(frozen).toEqual(before)
  })

  it('writes no manual-cost marker when the reason is missing', () => {
    const { item } = orderWithLines()
    const local = copy(item)

    expect(() =>
      applyLineEdit(local, { field: 'unitCost', value: 130 }, { defaultDiscountPercent: 0 }),
    ).toThrow('MANUAL_COST_REASON_REQUIRED')
    expect(local.manualUnitCost).toBeNull()
    expect(local.manualCostReason).toBeNull()
    expect(local.unitCost).toBe(100)
  })

  it('keeps the stored line whole when one edit in a delta is refused', () => {
    const { orderId, item } = orderWithLines()

    expect(() =>
      mockUpdateOrderItem(orderId, item.id, { marginPercent: 40, discountPercent: 150 }),
    ).toThrow('DISCOUNT_OUT_OF_RANGE')

    const after = mockGetOrder(orderId)!.items[0]!
    expect(after.marginPercent).toBe(item.marginPercent)
    expect(after.discountPercent).toBe(item.discountPercent)
    expect(after.unitPrice).toBe(item.unitPrice)
  })

  it('refuses to reset a cost with no warehouse figure behind it', () => {
    // ORD-007's case: the batch was never booked in, which is exactly why the
    // cost was typed. Clearing the marker would leave a hand-typed number
    // claiming to come from the warehouse.
    const created = freshOrder()
    const item = mockAddOrderItem(created.id, {
      productId: PRODUCT_OUT_OF_STOCK,
      quantity: 10,
      unit: 'pcs',
      unitPrice: 120,
    })
    const orderId = created.id
    mockUpdateOrderItem(orderId, item.id, { manualUnitCost: 140, manualCostReason: 'No batch yet' })
    const manual = mockGetOrder(orderId)!.items[0]!
    expect(manual.allocations).toEqual([])

    const local = copy(manual)
    expect(() =>
      applyLineEdit(local, { field: 'resetCost' }, { defaultDiscountPercent: 0 }),
    ).toThrow('NO_STOCK_COST')
    expect(local.manualUnitCost).toBe(140)
    expect(local.manualCostReason).toBe('No batch yet')
    expect(() => mockUpdateOrderItem(orderId, item.id, { manualUnitCost: null })).toThrow(
      'NO_STOCK_COST',
    )
  })

  it('refuses to reset the cost of a line that has shipped', () => {
    const { orderId, itemWithBatch } = orderWithBatchLine()
    mockUpdateOrderItem(orderId, itemWithBatch.id, {
      manualUnitCost: 140,
      manualCostReason: 'Typed by hand',
    })
    const frozen = { ...copy(mockGetOrder(orderId)!.items[0]!), documentIssued: true }
    const before = copy(frozen)

    expect(() =>
      applyLineEdit(frozen, { field: 'resetCost' }, { defaultDiscountPercent: 0 }),
    ).toThrow('COST_FROZEN_BY_SHIPMENT')
    expect(frozen).toEqual(before)
  })

  it('refuses to reset a cost a service never read off the warehouse', () => {
    const { svc } = orderWithLines()
    const local = copy(svc)
    expect(() =>
      applyLineEdit(local, { field: 'resetCost' }, { defaultDiscountPercent: 0 }),
    ).toThrow('RESET_COST_NOT_SUPPORTED')
  })
})

describe('which cells the table opens', () => {
  const draft: PricingLine = {
    id: 'l1',
    quantity: 10,
    unitCost: 100,
    costSource: 'stock',
    marginPercent: 20,
    discountPercent: 0,
    manualUnitPrice: null,
    state: 'draft',
    shippedQuantity: 0,
    documentIssued: false,
  }

  it('opens everything on a draft line', () => {
    for (const field of [
      'quantity',
      'unitPrice',
      'lineTotal',
      'discountPercent',
      'marginPercent',
      'unitCost',
      'resetPrice',
      'resetCost',
    ] as const) {
      expect(canEditLineField(draft, field)).toBe(true)
    }
  })

  it('keeps the quantity open on a partially shipped line, but not the money', () => {
    const partial: PricingLine = { ...draft, state: 'partially_shipped', shippedQuantity: 6 }
    expect(canEditLineField(partial, 'quantity')).toBe(true)
    expect(canEditLineField(partial, 'unitPrice')).toBe(false)
    expect(canEditLineField(partial, 'discountPercent')).toBe(false)
    expect(canEditLineField(partial, 'unitCost')).toBe(false)
  })

  it('closes everything once the line has fully shipped', () => {
    const shipped: PricingLine = { ...draft, state: 'shipped', shippedQuantity: 10 }
    expect(canEditLineField(shipped, 'quantity')).toBe(false)
    expect(canEditLineField(shipped, 'unitPrice')).toBe(false)
    expect(canEditLineField(shipped, 'unitCost')).toBe(false)
  })

  it('closes the percentages on a line priced outright, keeps price and quantity', () => {
    // No cost means no computed price, and both percentages are shares of it.
    const noCost: PricingLine = { ...draft, unitCost: 0, marginPercent: 0, manualUnitPrice: 5 }
    expect(canEditLineField(noCost, 'marginPercent')).toBe(false)
    expect(canEditLineField(noCost, 'discountPercent')).toBe(false)
    expect(canEditLineField(noCost, 'resetPrice')).toBe(false)
    expect(canEditLineField(noCost, 'unitPrice')).toBe(true)
    expect(canEditLineField(noCost, 'lineTotal')).toBe(true)
    expect(canEditLineField(noCost, 'quantity')).toBe(true)
  })

  it('closes the money on a service whose invoice is out', () => {
    const invoiced: PricingLine = { ...draft, documentIssued: true }
    expect(canEditLineField(invoiced, 'unitPrice')).toBe(false)
    expect(canEditLineField(invoiced, 'unitCost')).toBe(false)
    // The document covers the quantity too (contract §4.2). This line used to say
    // the opposite — "nothing has shipped, so the quantity is still a live
    // question" — which is true of goods and false of a service: a service never
    // ships, so shipped quantity was never going to close it. The invoiced 302,50
    // service could be set to zero, leaving the order at 200,00 against a document
    // for 502,50 the client is holding.
    expect(canEditLineField(invoiced, 'quantity')).toBe(false)
  })
})

describe('the wire format round-trips', () => {
  const ops: LineEditOp[] = [
    { field: 'quantity', value: 4 },
    { field: 'unitPrice', value: 111.5 },
    { field: 'lineTotal', value: 900 },
    { field: 'discountPercent', value: 7.5 },
    { field: 'marginPercent', value: 33.5 },
    { field: 'unitCost', value: 105, reason: 'Supplier invoice' },
    { field: 'resetPrice' },
    { field: 'resetCost' },
  ]

  it('turns every goods edit into a delta and back', () => {
    const goodsOnly: LineEditOp[] = [
      { field: 'unit', value: 't' },
      { field: 'batchPicks', picks: [{ batchId: 'whb-001', quantity: 2 }] },
      // `null` — тоже правка («назад к FIFO»), и круг по проводу она обязана
      // пройти целой: прочитанное как «ключа нет» решение молча исчезло бы.
      { field: 'batchPicks', picks: null },
    ]
    for (const op of [...ops, ...goodsOnly]) {
      expect(deltaToOps(lineEditDelta(op, 'item'), 'item')).toEqual([op])
    }
  })

  it('turns every service edit into a delta and back', () => {
    for (const op of ops.filter((o) => o.field !== 'resetCost')) {
      const expected = op.field === 'unitCost' ? [{ field: 'unitCost', value: op.value }] : [op]
      expect(deltaToOps(lineEditDelta(op, 'service'), 'service')).toEqual(expected)
    }
  })

  it('reads a null price as no edit at all, not as an unlock', () => {
    expect(deltaToOps({ manualUnitPrice: null }, 'item')).toEqual([])
  })

  it('reads a multi-field delta in the documented order', () => {
    expect(deltaToOps({ manualUnitPrice: 130, quantity: 5, marginPercent: 40 }, 'item')).toEqual([
      { field: 'quantity', value: 5 },
      { field: 'marginPercent', value: 40 },
      { field: 'unitPrice', value: 130 },
    ])
  })

  it('puts the unit BEFORE the quantity — the quantity in the body is already in it', () => {
    // Порядок здесь и есть правильность: количество в теле выражено в НОВОЙ
    // единице, и применённое раньше смены оно было бы прочитано как старая, а
    // потом переведено ещё раз — то есть умножено на коэффициент дважды.
    expect(deltaToOps({ quantity: 0.1, unit: 't' }, 'item')).toEqual([
      { field: 'unit', value: 't' },
      { field: 'quantity', value: 0.1 },
    ])
  })

  it('ставит выбор партий ПОСЛЕ количества — сколько долей влезет, решает количество', () => {
    // Разобранный раньше количества, выбор мерился бы против прежнего числа, а
    // следом уменьшение строки срезало бы с конца ровно то, что человек выбрал.
    expect(
      deltaToOps({ batchPicks: [{ batchId: 'whb-001', quantity: 2 }], quantity: 4 }, 'item'),
    ).toEqual([
      { field: 'quantity', value: 4 },
      { field: 'batchPicks', picks: [{ batchId: 'whb-001', quantity: 2 }] },
    ])
  })

  it('не собирает выбор партий из тела услуги — партий у услуги нет', () => {
    expect(deltaToOps({ batchPicks: null, quantity: 3 }, 'service')).toEqual([
      { field: 'quantity', value: 3 },
    ])
  })

  it('не собирает правку единицы из тела услуги — единицы у услуги нет вовсе', () => {
    expect(deltaToOps({ unit: 't', quantity: 3 }, 'service')).toEqual([
      { field: 'quantity', value: 3 },
    ])
  })

  it('tells goods from services without being told', () => {
    const { item, svc } = orderWithLines()
    expect(lineKindOf(item as OrderItem)).toBe('item')
    expect(lineKindOf(svc as OrderService)).toBe('service')
  })
})

describe('every refusal reaches the admin as a sentence', () => {
  it.each([
    ['PRICE_FROZEN_BY_SHIPMENT', 'orders.error_line_price_frozen'],
    ['COST_FROZEN_BY_SHIPMENT', 'orders.error_line_cost_frozen'],
    ['LINE_FULLY_SHIPPED', 'orders.error_line_fully_shipped'],
    ['BELOW_SHIPPED_QUANTITY', 'orders.error_below_shipped'],
    ['DISCOUNT_OUT_OF_RANGE', 'orders.error_discount_range'],
    ['MARGIN_OUT_OF_RANGE', 'orders.error_margin_range'],
    ['ZERO_QUANTITY', 'orders.error_zero_quantity'],
    ['MANUAL_COST_REASON_REQUIRED', 'orders.error_cost_reason_required'],
    ['RESET_COST_NOT_SUPPORTED', 'orders.error_reset_cost_unsupported'],
    ['SPLIT_MUST_MATCH_SHIPPED', 'orders.error_split_not_possible'],
    ['INVALID_SPLIT_QUANTITY', 'orders.error_split_not_possible'],
    ['NEGATIVE_QUANTITY', 'orders.error_negative_value'],
    ['NEGATIVE_PRICE', 'orders.error_negative_value'],
    ['NEGATIVE_COST', 'orders.error_negative_value'],
    // Единицы строки и выбор партии — этап 1 металлотрейдера. Каждый код обязан
    // доходить до человека фразой, а не кодом: иначе экран скажет «не удалось
    // сохранить» ровно там, где человеку нужно знать, что именно поправить.
    ['UNIT_NOT_IN_CATALOG', 'orders.error_unit_not_in_catalog'],
    ['UNIT_NOT_CONVERTIBLE', 'orders.error_unit_not_convertible'],
    ['UNIT_CHANGE_AFTER_SHIPMENT', 'orders.error_unit_change_after_shipment'],
    ['QUANTITY_NOT_WHOLE', 'orders.error_quantity_not_whole'],
    ['BATCH_PICK_NOT_FOUND', 'orders.error_batch_pick_not_found'],
    ['BATCH_PRODUCT_MISMATCH', 'orders.error_batch_product_mismatch'],
    ['BATCH_PICK_EXCEEDS_FREE', 'orders.error_batch_pick_exceeds_free'],
    ['BATCH_PICKS_EXCEED_QUANTITY', 'orders.error_batch_picks_exceed_quantity'],
  ])('%s', (code, key) => {
    expect(lineEditErrorKey(new Error(code))).toBe(key)
  })

  it('falls back to a generic save error rather than showing a code', () => {
    expect(lineEditErrorKey(new Error('SOMETHING_NOBODY_MAPPED'))).toBe('orders.toast_error_save')
    expect(lineEditErrorKey('a string nobody mapped')).toBe('orders.toast_error_save')
  })

  /**
   * Все случаи выше строят ошибку так, как её бросает мок, — кодом в тексте. Настоящий
   * сервер так не делает, и до 2026-09-11 на его форме ни один из 91 кода не находился:
   * двадцать вызовов в карточке и списке отдавали общий «не удалось сохранить».
   */
  it('reads the code the real server sends — the field, not its sentence', () => {
    const fromServer = new ApiRequestError({
      status: 409,
      message: 'The line is already on an invoice and cannot be changed',
      code: 'LINE_ON_INVOICE',
    })
    expect(lineEditErrorKey(fromServer)).toBe('orders.error_line_on_invoice')
  })

  it('does not let the server sentence stand in for the code', () => {
    const misleading = new ApiRequestError({
      status: 409,
      message: 'ZERO_QUANTITY appears in this sentence',
      code: 'LINE_FULLY_SHIPPED',
    })
    expect(lineEditErrorKey(misleading)).toBe('orders.error_line_fully_shipped')
  })
})
