import { describe, expect, it } from 'vitest'
import {
  draftBlocked,
  draftFromAllocations,
  draftSummary,
  draftToPicks,
  exceedsLimit,
  overLimitBatches,
  pickLimit,
  type DraftScope,
} from './batchPickDraft'
import { productMeasure } from '@/domain/measure'
import type { OrderLineAllocation } from '@/types/order'
import type { BatchOffer } from '@/types/warehouse'
import type { UomConversion } from '@/types/settings'

/** Справочник пересчётов — те же статические правила, что у мока настроек. */
const CONVERSIONS: UomConversion[] = [
  { id: 'conv-ton-kg', fromUomId: 'uom-t', toUomId: 'uom-kg', type: 'static', factor: 1000 },
]

/**
 * Товар, у которого единица склада и единица строки СОВПАДАЮТ (штуки).
 * 113 мок-товаров из 114 именно такие, и для них граница Р4 — множитель 1.
 */
const PIECES = productMeasure(
  {
    warehouseUomId: 'uom-pcs',
    saleUomId: 'uom-pcs',
    warehouseToSaleFactor: 1,
    weightPerWarehouseUnitKg: null,
    pieceLengthM: null,
    pieceAreaM2: null,
  },
  CONVERSIONS,
)

/**
 * `prod-003` мока: хранится в ТОННАХ, продаётся в КИЛОГРАММАХ, коэффициент 1000.
 * Единственный товар, на котором граница Р4 вообще видна.
 */
const TONS = productMeasure(
  {
    warehouseUomId: 'uom-t',
    saleUomId: 'uom-kg',
    warehouseToSaleFactor: 1000,
    weightPerWarehouseUnitKg: null,
    pieceLengthM: null,
    pieceAreaM2: null,
  },
  CONVERSIONS,
)

function offer(over: Partial<BatchOffer> = {}): BatchOffer {
  return {
    batchId: 'whb-001',
    batchNumber: 'B-0001',
    lotCode: 'LOT-1',
    productId: 'prod-001',
    receivedAt: '2026-01-01T00:00:00Z',
    supplierName: { ru: 'Поставщик', en: 'Supplier', lt: 'Tiekėjas' },
    location: 'A-01',
    certificateRef: 'CERT-1',
    uomId: 'uom-pcs',
    free: 10,
    heldByLine: 0,
    unitCost: 5,
    currency: 'EUR',
    actualWeightPerUnitKg: null,
    pieceLengthM: null,
    ...over,
  }
}

function allocation(over: Partial<OrderLineAllocation> = {}): OrderLineAllocation {
  return {
    batchId: 'whb-001',
    batchNumber: 'П-0001',
    offcutId: null,
    quantity: 3,
    unitCost: 5,
    currency: 'EUR',
    source: 'stock',
    pinned: false,
    ...over,
  }
}

const piecesScope: DraftScope = { lineUomId: 'uom-pcs', measure: PIECES, lineQuantity: 10 }
/** Строка на 100 КГ товара, который лежит на складе тоннами. */
const kgScope: DraftScope = { lineUomId: 'uom-kg', measure: TONS, lineQuantity: 100 }

describe('draftFromAllocations', () => {
  it('берёт только выбранные руками доли — добранное FIFO выбором не считается', () => {
    const draft = draftFromAllocations([
      allocation({ batchId: 'whb-001', quantity: 4, pinned: true }),
      allocation({ batchId: 'whb-002', quantity: 6, pinned: false }),
    ])
    expect(draft).toEqual({ 'whb-001': 4 })
  })

  it('две доли одной партии складываются в одно число поля', () => {
    const draft = draftFromAllocations([
      allocation({ batchId: 'whb-001', quantity: 1.5, pinned: true }),
      allocation({ batchId: 'whb-001', quantity: 2.25, pinned: true }),
    ])
    expect(draft).toEqual({ 'whb-001': 3.75 })
  })

  it('доля обрезка в черновик не попадает — у неё нет партии', () => {
    expect(
      draftFromAllocations([allocation({ batchId: null, offcutId: 'off-1', pinned: true })]),
    ).toEqual({})
  })
})

describe('pickLimit', () => {
  // Это и есть выражение сервера, названное в единице строки: `batchPickShares`
  // отказывает при `pick.quantity > offer.free + 1e-9`.
  it('совпадает со свободным партии, когда единицы строки и партии совпадают', () => {
    expect(pickLimit(offer({ free: 7.5 }), piecesScope)).toBe(7.5)
  })

  it('называет то же свободное в единице СТРОКИ: 0,1 т свободно = 100 кг', () => {
    expect(pickLimit(offer({ uomId: 'uom-t', free: 0.1 }), kgScope)).toBe(100)
  })

  // `free` уже посчитано за вычетом ЧУЖИХ резервов и уже включает своё
  // удержание строки. Предел не вправе поправляться на `heldByLine` — это был бы
  // второй счёт, расходящийся с серверным.
  it('не прибавляет и не вычитает удержание ЭТОЙ строки', () => {
    expect(pickLimit(offer({ free: 2, heldByLine: 8 }), piecesScope)).toBe(2)
  })
})

describe('exceedsLimit', () => {
  it('ровно свободное — можно', () => {
    expect(exceedsLimit(10, offer({ free: 10 }), piecesScope)).toBe(false)
  })

  it('больше свободного — нельзя', () => {
    expect(exceedsLimit(10.5, offer({ free: 10 }), piecesScope)).toBe(true)
  })

  // Тот же случай на границе Р4: свободно 0,1 т, то есть 100 кг. 100 кг взять
  // можно, 101 — нет, и судит это предел в единице строки.
  it('на товаре со складом в тоннах судит по тем же 100 кг', () => {
    const batch = offer({ uomId: 'uom-t', free: 0.1 })
    expect(exceedsLimit(100, batch, kgScope)).toBe(false)
    expect(exceedsLimit(101, batch, kgScope)).toBe(true)
  })
})

describe('overLimitBatches и draftBlocked', () => {
  const offers = [offer({ batchId: 'whb-001', free: 4 }), offer({ batchId: 'whb-002', free: 6 })]

  it('пустой черновик применять можно', () => {
    expect(overLimitBatches({}, offers, piecesScope)).toEqual([])
    expect(draftBlocked({}, offers, piecesScope)).toBe(false)
  })

  it('в пределах свободного применять можно', () => {
    const draft = { 'whb-001': 4, 'whb-002': 6 }
    expect(overLimitBatches(draft, offers, piecesScope)).toEqual([])
    expect(draftBlocked(draft, offers, piecesScope)).toBe(false)
  })

  it('одна партия сверх свободного блокирует применение и названа поимённо', () => {
    const draft = { 'whb-001': 4, 'whb-002': 6.5 }
    expect(overLimitBatches(draft, offers, piecesScope)).toEqual(['whb-002'])
    expect(draftBlocked(draft, offers, piecesScope)).toBe(true)
  })

  // Партии, которой нет среди предложений, предела не существует: о ней говорит
  // сервер отказом `BATCH_PICK_NOT_FOUND`, а не этот модуль.
  it('черновик про партию вне списка предложений применение не блокирует', () => {
    expect(draftBlocked({ 'whb-999': 1000 }, offers, piecesScope)).toBe(false)
  })
})

describe('draftToPicks', () => {
  it('на совпадающих единицах количество едет как есть', () => {
    expect(draftToPicks({ 'whb-001': 3 }, [offer()], piecesScope)).toEqual([
      { batchId: 'whb-001', quantity: 3 },
    ])
  })

  // Граница Р4 целиком: 100 кг строки — это 0,1 т партии, а не 100 т.
  it('переводит количество строки в единицу ПАРТИИ: 100 кг → 0,1 т', () => {
    const batch = offer({ uomId: 'uom-t', free: 1 })
    expect(draftToPicks({ 'whb-001': 100 }, [batch], kgScope)).toEqual([
      { batchId: 'whb-001', quantity: 0.1 },
    ])
  })

  it('нулевая доля — это «не выбирал», а не пик на ноль', () => {
    expect(draftToPicks({ 'whb-001': 0 }, [offer()], piecesScope)).toEqual([])
  })

  it('отрицательное число в поле пиком не становится', () => {
    expect(draftToPicks({ 'whb-001': -5 }, [offer()], piecesScope)).toEqual([])
  })

  it('партия вне списка предложений в выбор не едет', () => {
    expect(draftToPicks({ 'whb-999': 5 }, [offer()], piecesScope)).toEqual([])
  })
})

describe('draftSummary', () => {
  it('складывает выбранное в единице СТРОКИ и называет количество строки', () => {
    const offers = [offer({ batchId: 'whb-001' }), offer({ batchId: 'whb-002' })]
    expect(draftSummary({ 'whb-001': 2.5, 'whb-002': 3.25 }, offers, piecesScope)).toEqual({
      selected: 5.75,
      total: 10,
    })
  })

  it('на товаре со складом в тоннах итог остаётся в килограммах строки', () => {
    const batch = offer({ uomId: 'uom-t', free: 1 })
    expect(draftSummary({ 'whb-001': 100 }, [batch], kgScope)).toEqual({
      selected: 100,
      total: 100,
    })
  })

  it('пустой черновик — ноль из количества строки, остальное по FIFO', () => {
    expect(draftSummary({}, [offer()], piecesScope)).toEqual({ selected: 0, total: 10 })
  })
})
