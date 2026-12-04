import { describe, expect, it } from 'vitest'
import {
  ALL_LINE_CELLS,
  batchChipState,
  canEditCell,
  cellValue,
  commitCellText,
  commitPriceInPriceUom,
  lineMargin,
  lineWeightText,
  marginClass,
  marginPerWeightText,
  marginWeightUom,
  opFor,
  priceInPriceUomText,
  visibleLineCells,
  type CellField,
} from './orderLineCells'
import type { LineEditOp, LineKind } from './orderLineEdits'
import { buildOrderItem, buildOrderService, toPricingLine } from './orderLines'
import { calcLine } from '@/domain/orderPricing'
import { priceIn, productMeasure, type LineMeasure } from '@/domain/measure'
import type { OrderItem, OrderLineAllocation } from '@/types/order'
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

/**
 * Колонка «маржа на единицу веса» и подсветка порога Р8 (задача 8, последний
 * пункт). Два правила, и оба здесь, потому что оба про одну строку таблицы:
 * сколько маржи на тонне (или на килограмме) и красить ли её.
 */
describe('маржа на единицу веса и порог Р8', () => {
  /**
   * Труба: склад и продажа в метрах, метр весит 11,71 кг. Коэффициенты заданы
   * прямо — проверяется маржа, а не постройка графа меры.
   */
  const beam: LineMeasure = {
    baseUomId: 'uom-m',
    perBase: { 'uom-m': 1, 'uom-kg': 11.71, 'uom-t': 0.01171 },
    source: 'product',
  }

  /**
   * Десять метров по себестоимости 100 и наценке 20 %: выручка 1200,
   * себестоимость 1000, маржа 200 евро. Вес — 117,1 кг, он же 0,1171 т.
   */
  function weighed(over: Partial<Parameters<typeof buildOrderItem>[0]> = {}): OrderItem {
    return line({
      quantity: 10,
      unit: 'm',
      unitCost: 100,
      marginPercent: 20,
      measure: beam,
      priceUomId: 'uom-t',
      ...over,
    })
  }

  describe('marginWeightUom', () => {
    it('единица цены весит — маржа называется в ней', () => {
      expect(marginWeightUom(weighed())).toBe('uom-t')
      expect(marginWeightUom(weighed({ priceUomId: 'uom-kg' }))).toBe('uom-kg')
    })

    // Цена за метр или за штуку веса не выражает, а сравнивают металл всё равно
    // по весу — значит килограмм, а не единица цены.
    it('единица цены не весит или её нет вовсе — килограмм', () => {
      expect(marginWeightUom(weighed({ priceUomId: 'uom-m' }))).toBe('uom-kg')
      expect(marginWeightUom(weighed({ priceUomId: 'uom-pcs' }))).toBe('uom-kg')
      expect(marginWeightUom(weighed({ priceUomId: null }))).toBe('uom-kg')
    })
  })

  describe('marginPerWeightText', () => {
    it('весовая единица цены: 200 евро на 0,1171 т — это 1707.94 за тонну', () => {
      expect(marginPerWeightText(weighed())).toBe('1707.94')
      // На килограмм вышло бы 1.71 — число той же формы и в тысячу раз меньше.
      expect(marginPerWeightText(weighed())).not.toBe('1.71')
    })

    it('невесовая единица цены: те же 200 евро на 117,1 кг — это 1.71 за килограмм', () => {
      expect(marginPerWeightText(weighed({ priceUomId: 'uom-m' }))).toBe('1.71')
      expect(marginPerWeightText(weighed({ priceUomId: null }))).toBe('1.71')
    })

    // Ноль сказал бы «маржа ровно нулевая» про строку, у которой она неизвестна.
    it('строка без меры — прочерк, а не ноль', () => {
      expect(marginPerWeightText(weighed({ measure: null }))).toBe('—')
      expect(marginPerWeightText(weighed({ measure: null }))).not.toBe('0.00')
    })

    it('мера без пути до веса — прочерк', () => {
      const noWeight: LineMeasure = {
        baseUomId: 'uom-m',
        perBase: { 'uom-m': 1, 'uom-pcs': 1 / 6 },
        source: 'product',
      }
      expect(marginPerWeightText(weighed({ measure: noWeight }))).toBe('—')
    })

    it('строка без известной себестоимости — прочерк, а не ноль', () => {
      expect(marginPerWeightText(weighed({ unitCost: 0 }))).toBe('—')
      expect(marginPerWeightText(weighed({ unitCost: 0 }))).not.toBe('0.00')
    })

    it('нулевое количество — вес нулевой, делить не на что', () => {
      expect(marginPerWeightText(weighed({ quantity: 0 }))).toBe('—')
    })
  })

  /**
   * Ловушка задания: вес берётся через вес ОДНОЙ единицы строки, а не через вес
   * хлыста. Числа настоящие — мера арматуры `prod-107` (склад и продажа в
   * метрах, 0,888 кг/м, хлыст 12 м), построенная `productMeasure`.
   */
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

    it('200 евро на 0,00888 т — это 22522.52 за тонну, а не 1876.88 (счёт по хлысту)', () => {
      const item = weighed({ measure: rebar })
      // Десять метров весят 8,88 кг = 0,00888 т. Счёт по хлысту взял бы вес
      // одного двенадцатиметрового хлыста, 10,656 кг, и дал бы 0,10656 т —
      // ровно в двенадцать раз больше, то есть маржу в двенадцать раз меньше.
      expect(marginPerWeightText(item)).toBe('22522.52')
      expect(marginPerWeightText(item)).not.toBe('1876.88')
      expect(22522.52 / 1876.88).toBeCloseTo(12, 4)
    })
  })

  describe('marginClass', () => {
    const LOW = 5

    it('маржа выше порога — класса нет', () => {
      // 10 м по 120 при себестоимости 100: маржа 200 из выручки 1200, 16.67 %.
      expect(marginClass(weighed(), LOW)).toBe('')
    })

    // Строка, на которой расходятся плановая наценка и фактическая маржа:
    // наценка 20 % (выше порога), скидка 14 %, и после неё от выручки остаётся
    // 3.1 % — ниже порога. Подсветка обязана смотреть на второе число.
    it('фактическая маржа ниже порога — жёлтый, хотя плановая наценка выше', () => {
      const discounted = weighed({ discountPercent: 14 })
      expect(marginClass(discounted, LOW)).toBe('is-margin-low')
      expect(discounted.marginPercent).toBeGreaterThan(LOW)
      expect(calcLine(toPricingLine(discounted)).actualMarginPercent).toBeCloseTo(3.1008, 4)
    })

    it('маржа ушла в минус — красный, а не жёлтый', () => {
      const underwater = weighed({ discountPercent: 30 })
      expect(marginClass(underwater, LOW)).toBe('is-margin-negative')
      expect(marginClass(underwater, LOW)).not.toBe('is-margin-low')
      expect(lineMargin(underwater)).toBeLessThan(0)
    })

    // Товар, отданный даром при известной себестоимости: выручка ноль, и доли
    // от неё не существует — `calcLine` отдаёт `actualMarginPercent: 0`
    // сторожем от деления на ноль. Читать этот ноль как «маржа в порядке»
    // значило бы погасить предупреждение в худшем из случаев.
    it('выручка ноль при известной себестоимости — красный, а не жёлтый', () => {
      const free = weighed({ marginPercent: 0, manualUnitPrice: 0 })
      expect(lineMargin(free)).toBe(-1000)
      expect(calcLine(toPricingLine(free)).actualMarginPercent).toBe(0)
      expect(marginClass(free, LOW)).toBe('is-margin-negative')
    })

    // Без себестоимости маржи нет — ни жёлтой, ни красной. Та же клетка наценки
    // показывает здесь прочерк, и предикат у них один.
    it('себестоимость не известна — подсветки нет вовсе', () => {
      const noCost = weighed({ unitCost: 0 })
      expect(marginClass(noCost, LOW)).toBe('')
      expect(cellValue(noCost, 'marginPercent')).toBe('—')
    })

    it('порог — именно аргумент: та же строка краснеет при пороге выше её маржи', () => {
      const item = weighed()
      expect(marginClass(item, 5)).toBe('')
      expect(marginClass(item, 20)).toBe('is-margin-low')
    })

    // Услуге веса не нужно: у неё нет ни меры, ни складской единицы — а
    // подсветка у неё та же, одна на обе таблицы карточки.
    it('услуга красится тем же правилом, что и товар', () => {
      const svc = buildOrderService({
        id: 'svc-1',
        serviceId: 'srv-1',
        serviceName: 'Cutting',
        quantity: 1,
        unitCost: 100,
        marginPercent: 20,
        discountPercent: 30,
      })
      expect(marginClass(svc, LOW)).toBe('is-margin-negative')
    })
  })
})

/**
 * Чип партии в строке (К4, первый пункт задачи 9 плана этапа).
 *
 * Судится функция, а не разметка: `batchChipState` отдаёт данные, подпись в трёх
 * языках собирает таблица. Доли строятся фабрикой, а не берутся у мока, — у
 * правила ровно один вход (`line.allocations`), и показывать его целиком честнее,
 * чем прятать за сценарием.
 */
describe('batchChipState', () => {
  /** Доля раскладки, названная целиком: половина формы в ожидании — половина теста. */
  function share(over: Partial<OrderLineAllocation> = {}): OrderLineAllocation {
    return {
      batchId: 'whb-001',
      batchNumber: 'П-0012',
      offcutId: null,
      quantity: 1,
      unitCost: 100,
      currency: 'EUR',
      source: 'stock',
      pinned: true,
      ...over,
    }
  }

  function withAllocations(allocations: OrderLineAllocation[]): OrderItem {
    const item = line({ quantity: 10 })
    item.allocations = allocations
    return item
  }

  it('строка, покрытая только FIFO, — «авто»', () => {
    // Доли есть, и номера у них есть: «авто» здесь говорит `pinned: false`, а не
    // пустая раскладка, иначе случай устраивался бы отсутствием данных.
    const auto = withAllocations([
      share({ pinned: false }),
      share({ batchId: 'whb-002', batchNumber: 'П-0013', pinned: false }),
    ])
    expect(batchChipState(auto)).toEqual({ kind: 'auto' })
  })

  it('строка без раскладки вовсе — тоже «авто»', () => {
    // Ещё не сохранённая строка: выбора нет, и обещать его нечем.
    expect(batchChipState(withAllocations([]))).toEqual({ kind: 'auto' })
  })

  it('одна выбранная партия — её номер и ни одной остальной', () => {
    const one = withAllocations([share(), share({ batchId: 'whb-002', pinned: false })])
    expect(batchChipState(one)).toEqual({ kind: 'picked', batchNumber: 'П-0012', more: 0 })
  })

  it('две выбранные партии — номер первой и ещё одна', () => {
    const two = withAllocations([
      share(),
      share({ batchId: 'whb-002', batchNumber: 'П-0013' }),
      // FIFO добрал остальное — в счёт выбранных он не входит.
      share({ batchId: 'whb-003', batchNumber: 'П-0014', pinned: false }),
    ])
    expect(batchChipState(two)).toEqual({ kind: 'picked', batchNumber: 'П-0012', more: 1 })
  })

  it('одна партия двумя долями — одна партия, а не две', () => {
    // Разбивка называет партию дважды (отгруженная часть и остаток); человеку
    // это по-прежнему одна партия, и «+1» здесь было бы неправдой.
    const twice = withAllocations([share({ quantity: 4 }), share({ quantity: 6 })])
    expect(batchChipState(twice)).toEqual({ kind: 'picked', batchNumber: 'П-0012', more: 0 })
  })

  it('доля без номера партию не называет — строка остаётся «авто»', () => {
    // Мутационный критерий задачи в виде утверждения: отнимите у выбранной доли
    // номер, и чип перестаёт обещать выбор, вместо того чтобы показать пустоту.
    expect(batchChipState(withAllocations([share({ batchNumber: null })]))).toEqual({
      kind: 'auto',
    })
  })

  it('доля обрезка выбором партии не считается', () => {
    // `offcutAllocation` помечает кусок `pinned: true` — он и правда выбран
    // руками, — но партии он не называет и номера не несёт (Р9).
    const offcut = withAllocations([share({ batchId: null, batchNumber: null, offcutId: 'ofc-1' })])
    expect(batchChipState(offcut)).toEqual({ kind: 'auto' })
  })
})
