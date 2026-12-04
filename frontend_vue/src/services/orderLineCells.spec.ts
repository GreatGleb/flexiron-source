import { describe, expect, it } from 'vitest'
import {
  ALL_LINE_CELLS,
  canEditCell,
  cellValue,
  lineWeightText,
  opFor,
  visibleLineCells,
  type CellField,
} from './orderLineCells'
import { buildOrderItem } from './orderLines'
import { productMeasure } from '@/domain/measure'
import type { OrderItem } from '@/types/order'
import type { UomConversion } from '@/types/settings'

/** One goods line, built through the same factory the app uses. */
function line(over: Partial<Parameters<typeof buildOrderItem>[0]> = {}): OrderItem {
  return buildOrderItem({
    id: 'item-1',
    lineNumber: 1,
    productId: 'prod-1',
    productName: 'Aluminium Pipe',
    quantity: 2,
    unit: 'pcs',
    unitCost: 100,
    marginPercent: 20,
    receivedCurrency: 'EUR',
    ...over,
  })
}

describe('visibleLineCells', () => {
  // The model says users without the cost right work with the client's side of
  // the line only — so without it the two cost columns are not columns at all,
  // not columns of dashes.
  it('без права видеть себестоимость нет ни себестоимости, ни наценки', () => {
    const fields = visibleLineCells({ canSeeCost: false, canSetManualCost: false }).map(
      (c) => c.field,
    )
    expect(fields).not.toContain('unitCost')
    expect(fields).not.toContain('marginPercent')
    expect(fields).toEqual(['quantity', 'discountPercent', 'unitPrice', 'lineTotal'])
  })

  it('с правом показывает все шесть колонок', () => {
    expect(visibleLineCells({ canSeeCost: true, canSetManualCost: true })).toEqual(ALL_LINE_CELLS)
  })
})

describe('cellValue', () => {
  // 0.00 in the markup cell of a line with no cost reads "sold at cost", which
  // is a claim about money — and a false one.
  it('наценка при нулевой себестоимости — прочерк, а не ноль', () => {
    expect(cellValue(line({ unitCost: 0 }), 'marginPercent')).toBe('—')
  })

  it('наценка при ненулевой себестоимости — число до сотых', () => {
    expect(cellValue(line({ unitCost: 100, marginPercent: 20 }), 'marginPercent')).toBe('20.00')
  })

  it('количество отдаётся как есть, без округления до сотых', () => {
    expect(cellValue(line({ quantity: 2.5 }), 'quantity')).toBe('2.5')
  })
})

describe('opFor', () => {
  const FIELDS: CellField[] = [
    'quantity',
    'unitCost',
    'marginPercent',
    'discountPercent',
    'unitPrice',
    'lineTotal',
  ]

  it('для каждого поля даёт операцию того же поля', () => {
    for (const field of FIELDS) {
      expect(opFor(field, 1).field).toBe(field)
    }
  })

  it('причина прикладывается только к операции себестоимости', () => {
    expect(opFor('unitCost', 5, 'supplier invoice, batch not booked in')).toEqual({
      field: 'unitCost',
      value: 5,
      reason: 'supplier invoice, batch not booked in',
    })
    expect(opFor('quantity', 5, 'ignored')).toEqual({ field: 'quantity', value: 5 })
  })
})

describe('canEditCell', () => {
  // The right to state a cost by hand is a right of its own: a draft line is
  // editable everywhere, and the cost cell is still shut without it.
  it('себестоимость закрыта без права задавать её руками, прочие клетки — нет', () => {
    const draft = line()
    const reader = { canSeeCost: true, canSetManualCost: false }
    expect(canEditCell(draft, 'unitCost', reader)).toBe(false)
    expect(canEditCell(draft, 'resetCost', reader)).toBe(false)
    expect(canEditCell(draft, 'quantity', reader)).toBe(true)
  })

  it('с правом клетка себестоимости у черновика открыта', () => {
    expect(canEditCell(line(), 'unitCost', { canSeeCost: true, canSetManualCost: true })).toBe(true)
  })
})

describe('lineWeightText', () => {
  /** Мера арматуры `prod-107`: склад и продажа в метрах, 0,888 кг/м, хлыст 12 м. */
  const CONVERSIONS: UomConversion[] = [
    { id: 'conv-ton-kg', fromUomId: 'uom-t', toUomId: 'uom-kg', type: 'static', factor: 1000 },
  ]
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

  it('ячейка показывает вес количества строки в её собственной единице', () => {
    // 10 м × 0,888 кг/м. По хлысту вышло бы «106.56» — число той же формы.
    expect(lineWeightText(line({ quantity: 10, unit: 'm', measure: rebar }))).toBe('8.88')
    expect(lineWeightText(line({ quantity: 10, unit: 'm', measure: rebar }))).not.toBe('106.56')
  })

  // Ноль в этой ячейке сказал бы «ничего не весит» про строку, вес которой никто
  // не знает, — и такой заказ выглядел бы взвешенным целиком.
  it('строка без меры показывает прочерк, а не ноль', () => {
    expect(lineWeightText(line({ measure: null }))).toBe('—')
    expect(lineWeightText(line({ measure: null }))).not.toBe('0')
  })
})
