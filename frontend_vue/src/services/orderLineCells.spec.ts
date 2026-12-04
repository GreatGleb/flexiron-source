import { describe, expect, it } from 'vitest'
import {
  ALL_LINE_CELLS,
  canEditCell,
  cellValue,
  commitCellText,
  commitPriceInPriceUom,
  lineWeightText,
  opFor,
  priceInPriceUomText,
  visibleLineCells,
  type CellField,
} from './orderLineCells'
import type { LineEditOp, LineKind } from './orderLineEdits'
import { buildOrderItem } from './orderLines'
import { priceIn, productMeasure, type LineMeasure } from '@/domain/measure'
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

describe('цена в единице цены товара (Р1)', () => {
  /**
   * Опорный случай задания: товар хранится и продаётся в метрах, метр весит
   * 11,71 кг, и цену ему называют за тонну. Коэффициенты заданы прямо, без
   * `productMeasure`: проверяется показ цены, а не постройка графа меры.
   */
  const PER_BASE = { 'uom-m': 1, 'uom-kg': 11.71, 'uom-t': 0.01171 }
  const beam: LineMeasure = { baseUomId: 'uom-m', perBase: PER_BASE, source: 'product' }

  /** 850 за тонну — ровно то число, которое назвал человек. */
  const PER_TONNE = 850
  const perMetre = priceIn(PER_TONNE, 'uom-t', 'uom-m', beam) as number

  /** Строка, которой эта цена задана и закреплена (цена за метр — хранимое число). */
  function priced(over: Partial<Parameters<typeof buildOrderItem>[0]> = {}): OrderItem {
    return line({
      quantity: 10,
      unit: 'm',
      measure: beam,
      priceUomId: 'uom-t',
      manualUnitPrice: perMetre,
      ...over,
    })
  }

  /** Операции, которые ушли бы в карточку; `apply` подменён собирателем. */
  function collect(): {
    ops: Array<[string, LineKind, LineEditOp]>
    apply: (lineId: string, kind: LineKind, op: LineEditOp) => void
  } {
    const ops: Array<[string, LineKind, LineEditOp]> = []
    return { ops, apply: (lineId, kind, op) => ops.push([lineId, kind, op]) }
  }

  describe('priceInPriceUomText', () => {
    // Хранимое — 9.9535 за метр. Округли его до цента (9.95) и переведи обратно
    // в тонны — выйдет 849.7011: цент на метре это три евро на тонне.
    it('850 за тонну показывается ровно как 850.00, а не как округлённое до цента', () => {
      expect(priceInPriceUomText(priced())).toBe('850.00')
      expect(priceInPriceUomText(priced())).not.toBe('849.7011')
    })

    it('хранимая цена строки при этом остаётся ценой за МЕТР', () => {
      expect(cellValue(priced(), 'unitPrice')).toBe('9.95')
      expect(priced().unitPrice).toBeCloseTo(9.9535, 10)
    })

    // Подписи нет вовсе — не прочерк и не повтор самой цены: второе имя у цены
    // либо есть, либо его нет, и «неизвестно» здесь не при чём.
    it('без единицы цены подписи нет', () => {
      expect(priceInPriceUomText(priced({ priceUomId: null }))).toBe('')
    })

    it('единица цены совпала с единицей строки — подписи нет', () => {
      const own = priced({ priceUomId: 'uom-m' })
      expect(priceInPriceUomText(own)).toBe('')
      expect(priceInPriceUomText(own)).not.toBe(cellValue(own, 'unitPrice'))
    })

    it('в мере нет пути до единицы цены — подписи нет', () => {
      const noTonne: LineMeasure = {
        baseUomId: 'uom-m',
        perBase: { 'uom-m': 1, 'uom-kg': 11.71 },
        source: 'product',
      }
      expect(priceInPriceUomText(priced({ measure: noTonne }))).toBe('')
      expect(priceInPriceUomText(priced({ measure: null }))).toBe('')
    })
  })

  describe('commitPriceInPriceUom', () => {
    it('введённое число — цена за ТОННУ, и в строку уходит цена за метр', () => {
      const { ops, apply } = collect()
      commitPriceInPriceUom('900', priced(), apply)
      expect(ops).toHaveLength(1)
      const [lineId, kind, op] = ops[0] as [string, LineKind, LineEditOp]
      expect(lineId).toBe('item-1')
      expect(kind).toBe('item')
      expect(op.field).toBe('unitPrice')
      // 900 × 0,01171 = 10,539 за метр. Перепутанные местами единицы дали бы
      // 76 857,39 — число правдоподобного вида и в тысячи раз больше.
      expect((op as { value: number }).value).toBeCloseTo(10.539, 9)
    })

    // Случай задания дословно: цена строки другая, человек называет 850 за
    // тонну — и в строку обязана уйти цена за МЕТР, 9,9535. Перепутанные
    // местами единицы дают здесь 72 587,53 за метр.
    it('ввели 850 за тонну — в строку ушла цена 9,9535 за метр', () => {
      const { ops, apply } = collect()
      commitPriceInPriceUom('850', priced({ manualUnitPrice: 5 }), apply)
      expect(ops).toHaveLength(1)
      const [, , op] = ops[0] as [string, LineKind, LineEditOp]
      expect((op as { value: number }).value).toBeCloseTo(9.9535, 9)
      expect((op as { value: number }).value).not.toBeCloseTo(72587.53, 1)
    })

    it('850, то есть ровно то, что подпись и показывала, правкой не считается', () => {
      const { ops, apply } = collect()
      commitPriceInPriceUom('850', priced(), apply)
      commitPriceInPriceUom('850.00', priced(), apply)
      expect(ops).toEqual([])
    })

    it('пустой ввод и не-число правкой не считаются', () => {
      const { ops, apply } = collect()
      commitPriceInPriceUom('', priced(), apply)
      commitPriceInPriceUom('   ', priced(), apply)
      commitPriceInPriceUom('850,00', priced(), apply)
      expect(ops).toEqual([])
    })

    it('без единицы цены и при совпадении единиц ввод не принимается вовсе', () => {
      const { ops, apply } = collect()
      commitPriceInPriceUom('900', priced({ priceUomId: null }), apply)
      commitPriceInPriceUom('900', priced({ priceUomId: 'uom-m' }), apply)
      expect(ops).toEqual([])
    })

    it('в мере нет пути до единицы цены — ввод не принимается', () => {
      const { ops, apply } = collect()
      commitPriceInPriceUom('900', priced({ measure: null }), apply)
      expect(ops).toEqual([])
    })
  })

  // Ловушка задания: цена за единицу цены выводится через вес ОДНОЙ единицы
  // продажи, а не хлыста. Числа настоящие — мера арматуры `prod-107`.
  describe('вес одной единицы, а не хлыста (prod-107)', () => {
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
    const perMetreRebar = priceIn(850, 'uom-t', 'uom-m', rebar) as number
    const rebarLine = (over: Partial<Parameters<typeof buildOrderItem>[0]> = {}) =>
      line({
        quantity: 10,
        unit: 'm',
        measure: rebar,
        priceUomId: 'uom-t',
        manualUnitPrice: perMetreRebar,
        ...over,
      })

    it('850 за тонну — это 0,7548 за метр, а не 9,0576 (вес хлыста)', () => {
      expect(perMetreRebar).toBeCloseTo(0.7548, 10)
      expect(priceInPriceUomText(rebarLine())).toBe('850.00')
    })

    it('ввод 850 за тонну кладёт в строку 0,7548 за метр, а не двенадцать раз по столько', () => {
      const { ops, apply } = collect()
      commitPriceInPriceUom('850', rebarLine({ manualUnitPrice: 1 }), apply)
      expect(ops).toHaveLength(1)
      const [, , op] = ops[0] as [string, LineKind, LineEditOp]
      expect((op as { value: number }).value).toBeCloseTo(0.7548, 10)
      expect((op as { value: number }).value).not.toBeCloseTo(9.0576, 3)
    })
  })

  // Клетки таблицы и подпись обязаны одинаково отвечать на вопрос «правка ли
  // это»: предикат у них один (`typedNumberIfChanged`), и спека держит обе
  // стороны, чтобы вторая запись правила не появилась незаметно.
  describe('«это не правка» — одно правило на клетку и на подпись', () => {
    it('показанное число, отправленное обратно, не правка ни там, ни там', () => {
      const { ops, apply } = collect()
      const item = priced()
      commitCellText(cellValue(item, 'unitPrice'), item, 'item', 'unitPrice', apply)
      commitPriceInPriceUom(priceInPriceUomText(item), item, apply)
      expect(ops).toEqual([])
    })

    it('другое число — правка и там, и там', () => {
      const { ops, apply } = collect()
      const item = priced()
      commitCellText('12', item, 'item', 'unitPrice', apply)
      commitPriceInPriceUom('900', item, apply)
      expect(ops).toHaveLength(2)
    })
  })
})
