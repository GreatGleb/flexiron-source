import { describe, it, expect } from 'vitest'
import {
  allocatedUnitCost,
  batchQuantityInLineUnit,
  buildOrderItem,
  buildOrderService,
  catalogPriceInLineUnit,
  lineQuantityInBatchUnit,
  lineWeightIn,
  marginFor,
  offcutAllocation,
  pricingSeedFor,
  splitAllocations,
  stockCostFor,
  toPricingLine,
  weightOfLines,
} from './orderLines'
import type { OrderLineAllocation } from '@/types/order'
import { productMeasure, type LineMeasure } from '@/domain/measure'
import type { UomConversion } from '@/types/settings'
import { calcLine, isPriceLocked, validateLine, round2 } from '@/domain/orderPricing'

describe('marginFor', () => {
  it('gives the markup that turns a cost into the wanted price', () => {
    expect(marginFor(100, 120)).toBe(20)
    expect(marginFor(80, 100)).toBe(25)
  })

  it('rebuilds the price exactly, even when the percentage is not round', () => {
    // Rounding the margin to 33.33% would rebuild 119.997 — a price nobody quoted.
    for (const [cost, price] of [
      [90, 120],
      [0.85, 1.2],
      [812.4, 1000],
      [3, 7],
    ] as Array<[number, number]>) {
      const rebuilt = cost * (1 + marginFor(cost, price) / 100)
      expect(round2(rebuilt)).toBe(round2(price))
    }
  })

  it('returns nothing to add when there is no cost to add it to', () => {
    // A free item has no percentage that produces a price — the caller sets the
    // price directly instead.
    expect(marginFor(0, 50)).toBe(0)
    expect(marginFor(-5, 50)).toBe(0)
  })
})

describe('buildOrderItem', () => {
  const seed = {
    id: 'l1',
    lineNumber: 1,
    productId: 'prod-001',
    productName: 'Steel Sheet 3mm',
    quantity: 10,
    unit: 'pcs',
    unitCost: 100,
    marginPercent: 20,
    receivedCurrency: 'cur-eur',
  }

  it('produces a line that is valid and already projected', () => {
    const item = buildOrderItem(seed)
    expect(() => validateLine(toPricingLine(item))).not.toThrow()
    expect(item.unitPrice).toBe(120)
    expect(item.totalPrice).toBe(1200)
    expect(item.discount).toBe(0)
    expect(item.state).toBe('draft')
    expect(item.allocations).toEqual([])
  })

  it('records the batch it was taken from when one is given', () => {
    const item = buildOrderItem({ ...seed, batchId: 'batch-a' })
    expect(item.allocations).toEqual([
      {
        batchId: 'batch-a',
        // Номера сиду не дали — доля выходит с `null`, а не с выдуманным именем (К4).
        batchNumber: null,
        offcutId: null,
        quantity: 10,
        unitCost: 100,
        currency: 'cur-eur',
        source: 'stock',
        // Партия, названная целиком, — не выбор по одной: её взял FIFO (Р9).
        // Поле обязательное и приходит `false` всегда, поэтому ожидание его называет:
        // иначе тест проверял бы половину формы раскладки.
        pinned: false,
      },
    ])
    expect(item.batchId).toBe('batch-a')
  })

  it('carries the measure and the price unit when they are given, and null otherwise', () => {
    // Мера — снимок (Р3), единица цены — тоже (Р1): оба поля приходят от
    // вызывающего и оба обязаны вернуться той же формой, в какой пришли.
    const measure: LineMeasure = {
      baseUomId: 'uom-kg',
      perBase: { 'uom-kg': 1, 'uom-m': 1 / 11.71, 'uom-t': 1 / 1000 },
      source: 'product',
    }
    const withMeasure = buildOrderItem({ ...seed, measure, priceUomId: 'uom-t' })
    expect(withMeasure.measure).toEqual(measure)
    expect(withMeasure.priceUomId).toBe('uom-t')

    // Ни того, ни другого у строки без них — `null`, а не отсутствие ключа:
    // значение «переводить нечего» обязано читаться через JSON так же, как в
    // памяти (§3 контракта).
    const bare = buildOrderItem(seed)
    expect(bare.measure).toBeNull()
    expect(bare.priceUomId).toBeNull()
  })

  it('applies a starting discount', () => {
    const item = buildOrderItem({ ...seed, discountPercent: 10 })
    expect(item.unitPrice).toBe(108)
    expect(item.totalPrice).toBe(1080)
    expect(item.discount).toBe(10)
  })
})

describe('buildOrderService', () => {
  it('projects cost, price and margin in money', () => {
    const svc = buildOrderService({
      id: 's1',
      serviceId: 'svc-001',
      serviceName: 'Metal cutting',
      quantity: 3,
      unitCost: 5,
      marginPercent: 140,
    })
    expect(svc.cost).toBe(5)
    expect(svc.price).toBe(12)
    expect(svc.totalPrice).toBe(36)
    expect(svc.marginAmount).toBe(21) // 36 − 15
    expect(calcLine(toPricingLine(svc)).lineNet).toBe(36)
  })

  it('never ships — that is what the invoice freeze is for', () => {
    const svc = buildOrderService({
      id: 's1',
      serviceId: 'svc-001',
      serviceName: 'Metal cutting',
      quantity: 1,
      unitCost: 5,
      marginPercent: 140,
    })
    expect(svc.shippedQuantity).toBe(0)
    expect(svc.state).toBe('draft')
    expect(svc.documentIssued).toBe(false)
  })
})

describe('pricingSeedFor', () => {
  it('stores the price AND the markup when there is a cost to mark up', () => {
    // This test used to demand the opposite — that only the markup be stored —
    // and that demand was the defect. A price rebuilt from a percentage lands a
    // cent below the number that was quoted in 12% of catalogue-shaped
    // combinations, at any storage precision: a cost of 405,02 and a price of
    // 963,13 over 72,5 units billed 69 826,92 against a quoted 69 826,93.
    // Both numbers are stored now (contract §7) and they say different things.
    const seed = pricingSeedFor(100, 120)
    expect(seed.marginPercent).toBe(20)
    expect(seed.manualUnitPrice).toBe(120)

    // Stored is not the same as locked. The price follows the cost, so the line
    // carries no 🔒 and a FIFO refresh still reprices it — the markup is the rule
    // for where the price goes when the cost actually moves.
    expect(seed.priceFollowsCost).toBe(true)
    const line = buildOrderItem({
      id: 'l1',
      lineNumber: 1,
      productId: 'p1',
      productName: 'Steel Sheet 3mm',
      quantity: 4,
      unit: 'pcs',
      unitCost: 100,
      receivedCurrency: 'cur-eur',
      ...seed,
    })
    expect(isPriceLocked(toPricingLine(line))).toBe(false)
    expect(line.unitPrice).toBe(120)
  })

  it('states the price outright when there is no cost — never lets it fall to zero', () => {
    // A 0% margin on a cost of 0 gives a price of 0, so a service added without a
    // cost used to show up as free.
    const seed = pricingSeedFor(0, 12)
    expect(seed.manualUnitPrice).toBe(12)

    const svc = buildOrderService({
      id: 's1',
      serviceId: 'svc-001',
      serviceName: 'Metal cutting',
      quantity: 2,
      unitCost: 0,
      ...seed,
    })
    expect(svc.price).toBe(12)
    expect(svc.totalPrice).toBe(24)
  })

  it('does the same for goods with no known cost', () => {
    const item = buildOrderItem({
      id: 'l1',
      lineNumber: 1,
      productId: 'prod-001',
      productName: 'Steel Sheet 3mm',
      quantity: 4,
      unit: 'pcs',
      unitCost: 0,
      receivedCurrency: 'cur-eur',
      ...pricingSeedFor(0, 120.5),
    })
    expect(item.unitPrice).toBe(120.5)
    expect(item.totalPrice).toBe(482)
  })
})

describe('a price of zero', () => {
  it('is stated, not expressed as a markup of minus one hundred percent', () => {
    // (0 / 100 − 1) × 100 is exactly −100%, which the model calls impossible —
    // the line would be rejected at the door instead of showing the zero.
    const seed = pricingSeedFor(100, 0)
    expect(seed).toEqual({ marginPercent: 0, manualUnitPrice: 0 })
    const line = buildOrderItem({
      id: 'l1',
      lineNumber: 1,
      productId: 'p1',
      productName: 'Free of charge',
      quantity: 2,
      unit: 'pcs',
      unitCost: 100,
      ...seed,
      receivedCurrency: 'cur-eur',
    })
    expect(() => validateLine(toPricingLine(line))).not.toThrow()
    expect(line.unitPrice).toBe(0)
  })
})

describe('stockCostFor', () => {
  it('rounds a real warehouse figure to cents and calls it stock', () => {
    expect(stockCostFor(12.3456)).toEqual({ unitCost: 12.35, costSource: 'stock' })
  })

  it('says estimate when the batches cover only part of the line', () => {
    expect(stockCostFor(12.35, true)).toEqual({ unitCost: 12.35, costSource: 'estimate' })
  })

  it('invents nothing for a product it cannot cost', () => {
    // A share of the selling price is not a cost. The card guessed 70% of it and
    // called the result "from stock"; the server guessed 75% and called the same
    // line an estimate — so the cost of the order, its margin and the 🔒 on the
    // row all moved the moment it was saved. Neither number existed.
    expect(stockCostFor(null)).toEqual({ unitCost: 0, costSource: 'estimate' })
    // Asked and answered with nothing means the same as never asked.
    expect(stockCostFor(0)).toEqual({ unitCost: 0, costSource: 'estimate' })
  })
})

describe('the picker preview and the line it becomes', () => {
  /** How every caller builds a new line: a cost, a stated price, a discount. */
  function newLine(fifoUnitCost: number | null, statedPrice: number, orderDiscount: number) {
    const { unitCost } = stockCostFor(fifoUnitCost)
    return buildOrderItem({
      id: 'l1',
      lineNumber: 1,
      productId: 'p1',
      productName: 'Line',
      quantity: 2,
      unit: 'pcs',
      unitCost,
      ...pricingSeedFor(unitCost, statedPrice),
      // The rule the picker used not to know: a discount is a share of a computed
      // price, and a line without a cost has none.
      discountPercent: unitCost > 0 ? orderDiscount : 0,
      receivedCurrency: 'cur-eur',
    })
  }

  it('gives a costed line the order discount', () => {
    const line = newLine(300, 500, 12)
    expect(line.unitPrice).toBe(440)
    expect(line.totalPrice).toBe(880)
  })

  it('gives a line the warehouse cannot cost the price it was named at', () => {
    // The dialog quoted 880,00 for this row — price × (1 − 12%), spelled out in
    // the dialog instead of read off the line — and the order then showed 1000,00.
    const line = newLine(null, 500, 12)
    expect(line.discountPercent).toBe(0)
    expect(line.unitPrice).toBe(500)
    expect(line.totalPrice).toBe(1000)
  })
})

/**
 * Доля обрезка — та единственная, у которой номера партии НЕТ (К4).
 *
 * Кусок ушёл с партии в момент, когда его создали, и партию он не называет:
 * `batchId` у доли `null` по той же причине. Номер партии-родителя здесь был бы
 * обещанием списать металл с неё второй раз — и чип строки сказал бы «выбрана
 * П-0012» там, где выбран кусок с полки.
 */
describe('offcutAllocation', () => {
  it('несёт null вместо номера партии-родителя', () => {
    const allocation = offcutAllocation(
      { id: 'ofc-1', quantity: 1, lengthMm: 2000 },
      { uomId: 'uom-m', unitPrice: 7, currency: 'EUR' },
    )
    expect(allocation).not.toBeNull()
    expect(allocation!.batchNumber).toBeNull()
    // И это не «номера не нашли», а «партию не называем»: `batchId` тоже `null`,
    // а цена и мера при этом взяты у партии-родителя и на месте.
    expect(allocation!.batchId).toBeNull()
    expect(allocation!.offcutId).toBe('ofc-1')
    expect(allocation!.quantity).toBe(2)
    expect(allocation!.unitCost).toBe(7)
  })
})

describe('splitAllocations', () => {
  function allocation(over: Partial<OrderLineAllocation> = {}): OrderLineAllocation {
    return {
      batchId: 'b1',
      batchNumber: 'B-001',
      offcutId: null,
      quantity: 6,
      unitCost: 100,
      currency: 'cur-eur',
      source: 'stock',
      pinned: false,
      ...over,
    }
  }

  it('cuts at the quantity, oldest batches first', () => {
    const { shipped, remainder } = splitAllocations(
      [allocation({ batchId: 'old', quantity: 6 }), allocation({ batchId: 'new', quantity: 4 })],
      8,
    )
    expect(shipped.map((a) => [a.batchId, a.quantity])).toEqual([
      ['old', 6],
      ['new', 2],
    ])
    expect(remainder.map((a) => [a.batchId, a.quantity])).toEqual([['new', 2]])
  })

  it('drops an allocation that holds nothing instead of carrying it along', () => {
    // Degenerate data, but it must not end up as a zero-quantity row on the
    // shipped side, where it would look like a batch that was consumed.
    const { shipped, remainder } = splitAllocations(
      [allocation({ batchId: 'empty', quantity: 0 }), allocation({ batchId: 'real', quantity: 4 })],
      3,
    )
    expect(shipped.map((a) => [a.batchId, a.quantity])).toEqual([['real', 3]])
    expect(remainder.map((a) => [a.batchId, a.quantity])).toEqual([['real', 1]])
  })

  it('gives the whole breakdown to the shipped side when the cut is past its end', () => {
    const { shipped, remainder } = splitAllocations([allocation({ quantity: 4 })], 10)
    expect(shipped).toHaveLength(1)
    expect(remainder).toHaveLength(0)
  })

  it('reads a cost per unit off the breakdown, weighted by quantity', () => {
    expect(
      allocatedUnitCost([
        allocation({ quantity: 6, unitCost: 100 }),
        allocation({ quantity: 4, unitCost: 110 }),
      ]),
    ).toBe(104)
    // Nothing to read: the caller has to say what that means, not guess a zero.
    expect(allocatedUnitCost([])).toBeNull()
  })
})

describe('граница строка ↔ партия для голого количества (Р4)', () => {
  // Снимок меры товара, который хранится в тоннах и продаётся в килограммах
  // (`prod-003` в сиде). База снимка — единица ПАРТИИ, по определению `LineMeasure`.
  const tonnesAndKilos: LineMeasure = {
    baseUomId: 'uom-t',
    perBase: { 'uom-t': 1, 'uom-kg': 1000 },
    source: 'product',
  }

  it('переводит складское количество в единицу строки и обратно', () => {
    const line = { unit: 'kg', measure: tonnesAndKilos }
    expect(batchQuantityInLineUnit(0.1, line)).toBe(100)
    expect(lineQuantityInBatchUnit(100, line)).toBe(0.1)
  })

  it('мелкое количество не обнуляется: килограмм — это 0,001 тонны', () => {
    // Копеечное округление (`round2`) дало бы здесь ноль, и хват в один
    // килограмм исчез бы вместе с металлом, который он держит.
    expect(lineQuantityInBatchUnit(1, { unit: 'kg', measure: tonnesAndKilos })).toBe(0.001)
    expect(batchQuantityInLineUnit(0.001, { unit: 'kg', measure: tonnesAndKilos })).toBe(1)
  })

  it('принимает и короткий код строки, и id справочника — это одно и то же', () => {
    expect(lineQuantityInBatchUnit(100, { unit: 'uom-kg', measure: tonnesAndKilos })).toBe(0.1)
    expect(batchQuantityInLineUnit(0.1, { unit: 'uom-kg', measure: tonnesAndKilos })).toBe(100)
  })

  it('без меры и при совпадающих единицах множитель равен единице', () => {
    expect(batchQuantityInLineUnit(7, { unit: 'pcs', measure: null })).toBe(7)
    expect(lineQuantityInBatchUnit(7, { unit: 'pcs', measure: null })).toBe(7)
    const pieces: LineMeasure = {
      baseUomId: 'uom-pcs',
      perBase: { 'uom-pcs': 1 },
      source: 'product',
    }
    expect(batchQuantityInLineUnit(7, { unit: 'pcs', measure: pieces })).toBe(7)
    expect(lineQuantityInBatchUnit(7, { unit: 'pcs', measure: pieces })).toBe(7)
  })

  it('единицы, до которой в снимке нет пути, количество не меняет', () => {
    // Не ноль и не исключение: «пересчитать не удалось» — это исходное число,
    // ровно как у `toWarehouseQuantity` в домене.
    expect(batchQuantityInLineUnit(5, { unit: 'm', measure: tonnesAndKilos })).toBe(5)
    expect(lineQuantityInBatchUnit(5, { unit: 'm', measure: tonnesAndKilos })).toBe(5)
  })
})

/**
 * Каталожная цена → цена за единицу СТРОКИ (Р1).
 *
 * Одна функция на проект: модалка добавления и сид заказов зовут её, а не
 * повторяют `priceIn` у себя. Мутационный критерий задачи 10d: убери из её
 * тела `priceIn` (верни `catalogPrice` как есть) — этот блок краснеет
 * минимум на арматуре: 1351,35 €/т при 0,888 кг/м это 1,20 €/м, а не 1351,35
 * и не 14,40.
 */
describe('catalogPriceInLineUnit — цена строки из каталожной', () => {
  /** Единственное статическое правило справочника, которое здесь нужно. */
  const CONVERSIONS: UomConversion[] = [
    { id: 'conv-ton-kg', fromUomId: 'uom-t', toUomId: 'uom-kg', type: 'static', factor: 1000 },
  ]

  /**
   * Мера арматуры `prod-107` из сида: 0,888 кг/м, хлыст 12 м. Те же числа,
   * что снимает `measureForProduct` на сервере; подпись — не второй снимок,
   * а одно и то же правило `productMeasure`.
   */
  const rebar = productMeasure(
    {
      warehouseUomId: 'uom-m',
      saleUomId: 'uom-m',
      warehouseToSaleFactor: null,
      weightPerWarehouseUnitKg: 0.888,
      pieceLengthM: 12,
      pieceAreaM2: null,
    },
    CONVERSIONS,
  )

  it('арматура: 1351,35 €/т при 0,888 кг/м — это 1,20 €/м, а не 14,40', () => {
    // 1,20 — это цена МЕТРА: цена за тонну × вес МЕТРА (0,888 кг).
    // Точность 4, а не 6: 1351,35 × 0,000888 = 1,1999988 — это 1,20 при
    // показе, но не 1,200000 в двоичной арифметике, и шесть знаков требовали
    // бы от произведения точности, которой у него нет.
    expect(catalogPriceInLineUnit(1351.35, 'uom-t', 'uom-m', rebar)).toBeCloseTo(1.2, 4)
    // 14,40 — цена ХЛЫСТА (1,20 × 12); ошибка ловится этим же тестом и
    // означает, что в формуле вес хлыста вместо веса метра.
    expect(catalogPriceInLineUnit(1351.35, 'uom-t', 'uom-m', rebar)).not.toBeCloseTo(14.4, 2)
    // И это НЕ «просто каталожное число»: 1351,35 при 1,20 — та самая ошибка,
    // которую лечит `priceIn`.
    expect(catalogPriceInLineUnit(1351.35, 'uom-t', 'uom-m', rebar)).not.toBe(1351.35)
  })

  it('цена уже в единице строки — каталожное число возвращается как есть', () => {
    expect(catalogPriceInLineUnit(42, 'uom-m', 'uom-m', rebar)).toBe(42)
    // `priceUomId === null` значит «как единица строки» — тоже без перевода.
    expect(catalogPriceInLineUnit(42, null, 'uom-m', rebar)).toBe(42)
  })

  it('без пути перевода — каталожная цена остаётся, а не обнуляется', () => {
    // Мера штучная: пути штук → метры нет. `priceIn` вернёт null, и вернуть
    // вместо него ноль значило бы сказать, что товар бесплатен.
    const pieces = productMeasure(
      {
        warehouseUomId: 'uom-pcs',
        saleUomId: 'uom-pcs',
        warehouseToSaleFactor: null,
        weightPerWarehouseUnitKg: null,
        pieceLengthM: null,
        pieceAreaM2: null,
      },
      CONVERSIONS,
    )
    expect(catalogPriceInLineUnit(42, 'uom-m', 'uom-pcs', pieces)).toBe(42)
  })

  it('без меры вообще — тоже каталожная цена как есть', () => {
    expect(catalogPriceInLineUnit(7, 'uom-t', 'uom-m', null)).toBe(7)
  })
})

describe('вес строки (Р10)', () => {
  /** Единственное статическое правило справочника, которое здесь нужно. */
  const CONVERSIONS: UomConversion[] = [
    { id: 'conv-ton-kg', fromUomId: 'uom-t', toUomId: 'uom-kg', type: 'static', factor: 1000 },
  ]

  /**
   * Мера арматуры `prod-107` из сида, собранная тем же `productMeasure`, которым
   * её собирает мок: склад и продажа в метрах, 0,888 кг/м, хлыст 12 м. Числа
   * руками не выписаны нарочно — выписанный `perBase` был бы второй записью того
   * же правила, и путаница «вес метра / вес хлыста» в нём уже не читалась бы.
   */
  const rebar = productMeasure(
    {
      warehouseUomId: 'uom-m',
      saleUomId: 'uom-m',
      warehouseToSaleFactor: null,
      weightPerWarehouseUnitKg: 0.888,
      pieceLengthM: 12,
      pieceAreaM2: null,
    },
    CONVERSIONS,
  )

  /** Штуки, у которых мера есть, а пути до килограммов в ней нет. */
  const pieces: LineMeasure = {
    baseUomId: 'uom-pcs',
    perBase: { 'uom-pcs': 1 },
    source: 'product',
  }

  it('десять метров весят вес десяти МЕТРОВ, а не десяти хлыстов', () => {
    const line = { quantity: 10, unit: 'm', measure: rebar }

    // 10 м × 0,888 кг/м. Хлыст — 12 м, то есть 10,656 кг; счёт по хлысту дал бы
    // 106,56 кг, и число это выглядит столь же правдоподобно.
    expect(lineWeightIn(line, 'uom-kg')).toBe(8.88)
    expect(lineWeightIn(line, 'uom-kg')).not.toBe(106.56)

    // И ровно то же число приходит через сумму: одна функция на обе стороны.
    expect(weightOfLines([line])).toEqual({ kg: 8.88, withoutWeight: 0 })
  })

  it('единица строки — та, которой строка себя называет, а не та, в которой весят', () => {
    // Десять ХЛЫСТОВ — это 120 м, и весят они в двенадцать раз больше, чем
    // десять метров. Ответ «10» здесь означал бы, что вернули количество.
    expect(lineWeightIn({ quantity: 10, unit: 'pcs', measure: rebar }, 'uom-kg')).toBe(106.56)
    expect(lineWeightIn({ quantity: 10, unit: 'm', measure: rebar }, 'uom-kg')).not.toBe(10)
  })

  it('весовая единица — аргумент: те же десять метров в тоннах', () => {
    expect(lineWeightIn({ quantity: 10, unit: 'm', measure: rebar }, 'uom-t')).toBe(0.00888)
  })

  it('без меры — null, а не ноль: «неизвестно» и «невесомо» не одно и то же', () => {
    expect(lineWeightIn({ quantity: 10, unit: 'm', measure: null }, 'uom-kg')).toBeNull()
    expect(lineWeightIn({ quantity: 10, unit: 'm', measure: null }, 'uom-kg')).not.toBe(0)
  })

  it('мера без пути до килограммов — тоже null, и строка идёт в счётчик', () => {
    const line = { quantity: 5, unit: 'pcs', measure: pieces }
    expect(lineWeightIn(line, 'uom-kg')).toBeNull()

    // Та же строка в сумме: не слагаемое-ноль, а единица счётчика «без веса».
    expect(weightOfLines([line])).toEqual({ kg: 0, withoutWeight: 1 })
  })
})
