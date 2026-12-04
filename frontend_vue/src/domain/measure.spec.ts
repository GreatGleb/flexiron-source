import { describe, it, expect } from 'vitest'
import {
  productMeasure,
  withBatchActuals,
  convertQuantity,
  convertibleUnits,
  isWeightUom,
  priceIn,
  priceText,
  wholePieces,
  toWarehouseQuantity,
  fromWarehouseQuantity,
} from './measure'
import type { LineMeasure, MeasureProductInput } from './measure'
import type { UomConversion } from '@/types/settings'

/**
 * Справочник пересчётов строит спека сама — только статические правила,
 * которые реально нужны случаям ниже. Мок настроек сюда не тянется: он несёт
 * ещё и динамические правила, которых этот модуль не читает (задача 3).
 */
function conversions(tonKgFactor = 1000): UomConversion[] {
  return [
    {
      id: 'conv-ton-kg',
      fromUomId: 'uom-t',
      toUomId: 'uom-kg',
      type: 'static',
      factor: tonKgFactor,
    },
    { id: 'conv-m-mm', fromUomId: 'uom-m', toUomId: 'uom-mm', type: 'static', factor: 1000 },
  ]
}

function product(overrides: Partial<MeasureProductInput>): MeasureProductInput {
  return {
    warehouseUomId: null,
    saleUomId: null,
    warehouseToSaleFactor: null,
    weightPerWarehouseUnitKg: null,
    pieceLengthM: null,
    pieceAreaM2: null,
    ...overrides,
  }
}

describe('productMeasure', () => {
  it('возвращает null, если у товара нет складской единицы', () => {
    expect(productMeasure(product({}), conversions())).toBeNull()
  })

  it('мера — плоский снимок ровно с тремя собственными ключами', () => {
    const m = productMeasure(
      product({ warehouseUomId: 'uom-t', saleUomId: 'uom-kg' }),
      conversions(),
    )
    expect(m).not.toBeNull()
    const keys = Object.keys(m as LineMeasure)
    expect(keys).toHaveLength(3)
    expect(keys).toContain('baseUomId')
    expect(keys).toContain('perBase')
    expect(keys).toContain('source')
  })

  it('мера переживает JSON.stringify/parse без потери поведения', () => {
    const m = productMeasure(
      product({
        warehouseUomId: 'uom-m',
        saleUomId: 'uom-m',
        weightPerWarehouseUnitKg: 11.71,
        pieceLengthM: 6,
      }),
      conversions(),
    )
    const roundTripped = JSON.parse(JSON.stringify(m)) as LineMeasure
    expect(convertQuantity(120, 'uom-m', 'uom-pcs', roundTripped)).toBe(
      convertQuantity(120, 'uom-m', 'uom-pcs', m),
    )
  })
})

describe('convertQuantity — prod-003: продажа кг, склад т, 1000 из справочника', () => {
  const m = productMeasure(product({ warehouseUomId: 'uom-t', saleUomId: 'uom-kg' }), conversions())

  it('кг → т и т → кг', () => {
    expect(convertQuantity(100, 'uom-kg', 'uom-t', m)).toBe(0.1)
    expect(convertQuantity(0.1, 'uom-t', 'uom-kg', m)).toBe(100)
  })

  it('коэффициент тонны берётся из справочника: factor=500 меняет ответ', () => {
    const m500 = productMeasure(
      product({ warehouseUomId: 'uom-t', saleUomId: 'uom-kg' }),
      conversions(500),
    )
    expect(convertQuantity(100, 'uom-kg', 'uom-t', m500)).toBe(0.2)
  })
})

describe('convertQuantity — труба: склад и продажа м, 11.71 кг/м, хлыст 6 м', () => {
  const m = productMeasure(
    product({
      warehouseUomId: 'uom-m',
      saleUomId: 'uom-m',
      weightPerWarehouseUnitKg: 11.71,
      pieceLengthM: 6,
    }),
    conversions(),
  )

  it('120 м = 20 шт', () => {
    expect(convertQuantity(120, 'uom-m', 'uom-pcs', m)).toBe(20)
  })

  it('120 м = 1.4052 т (два шага: м → кг → т)', () => {
    expect(convertQuantity(120, 'uom-m', 'uom-t', m)).toBe(1.4052)
  })

  it('туда и обратно возвращает исходное с точностью roundQuantity', () => {
    const asPieces = convertQuantity(120, 'uom-m', 'uom-pcs', m)
    expect(asPieces).not.toBeNull()
    expect(convertQuantity(asPieces as number, 'uom-pcs', 'uom-m', m)).toBe(120)
  })
})

describe('convertQuantity — лист: склад шт, площадь и вес листа', () => {
  const m = productMeasure(
    product({ warehouseUomId: 'uom-pcs', pieceAreaM2: 2, weightPerWarehouseUnitKg: 15.7 }),
    conversions(),
  )

  it('шт ↔ м²', () => {
    expect(convertQuantity(3, 'uom-pcs', 'uom-m2', m)).toBe(6)
    expect(convertQuantity(6, 'uom-m2', 'uom-pcs', m)).toBe(3)
  })

  it('шт ↔ кг', () => {
    expect(convertQuantity(3, 'uom-pcs', 'uom-kg', m)).toBe(47.1)
  })

  it('м² ↔ кг — путь через складскую единицу, а не прямое ребро', () => {
    expect(convertQuantity(6, 'uom-m2', 'uom-kg', m)).toBe(47.1)
  })
})

describe('convertQuantity — warehouseToSaleFactor как ребро графа', () => {
  const m = productMeasure(
    product({ warehouseUomId: 'uom-pcs', saleUomId: 'uom-m', warehouseToSaleFactor: 6 }),
    conversions(),
  )

  it('шт → мм = 6000 (два шага графа подряд)', () => {
    expect(convertQuantity(1, 'uom-pcs', 'uom-mm', m)).toBe(6000)
  })
})

describe('convertQuantity — товар без веса', () => {
  const m = productMeasure(product({ warehouseUomId: 'uom-m', saleUomId: 'uom-m' }), conversions())

  it('нет ключа uom-kg в perBase', () => {
    expect(m).not.toBeNull()
    expect('uom-kg' in (m as LineMeasure).perBase).toBe(false)
  })

  it('convertQuantity в килограммы — null, а не 0', () => {
    expect(convertQuantity(1, 'uom-m', 'uom-kg', m)).toBeNull()
  })
})

describe('convertQuantity — без меры', () => {
  it('m === null даёт null', () => {
    expect(convertQuantity(1, 'uom-m', 'uom-kg', null)).toBeNull()
  })
})

describe('priceIn', () => {
  const tonMeasure = productMeasure(
    product({ warehouseUomId: 'uom-t', saleUomId: 'uom-kg' }),
    conversions(),
  )

  it('850 €/т = 0.85 €/кг, без округления', () => {
    expect(priceIn(850, 'uom-t', 'uom-kg', tonMeasure)).toBe(0.85)
  })

  it('круг «м → кг → м» возвращает исходную цену', () => {
    const m = productMeasure(
      product({ warehouseUomId: 'uom-m', saleUomId: 'uom-m', weightPerWarehouseUnitKg: 11.71 }),
      conversions(),
    )
    const pricePerM = 37.472
    const pricePerKg = priceIn(pricePerM, 'uom-m', 'uom-kg', m)
    expect(pricePerKg).not.toBeNull()
    const back = priceIn(pricePerKg as number, 'uom-kg', 'uom-m', m)
    expect(back).toBeCloseTo(pricePerM, 10)
  })

  it('без меры — null', () => {
    expect(priceIn(850, 'uom-t', 'uom-kg', null)).toBeNull()
  })

  it('единица без пересчёта в мере — null', () => {
    expect(priceIn(850, 'uom-t', 'uom-eur-per-hour', tonMeasure)).toBeNull()
  })
})

describe('buildEdges игнорирует то, что не является статическим правилом с коэффициентом', () => {
  it('динамическое правило справочника не создаёт ребро', () => {
    const withDynamicRule: UomConversion[] = [
      ...conversions(),
      {
        id: 'conv-m-kg',
        fromUomId: 'uom-m',
        toUomId: 'uom-kg',
        type: 'dynamic',
        formulaType: 'weight_per_meter',
      },
    ]
    const m = productMeasure(
      product({ warehouseUomId: 'uom-m', saleUomId: 'uom-m' }),
      withDynamicRule,
    )
    expect(m).not.toBeNull()
    expect('uom-kg' in (m as LineMeasure).perBase).toBe(false)
  })

  it('статическое правило без factor не создаёт ребро', () => {
    const withoutFactor: UomConversion[] = [
      { id: 'conv-broken', fromUomId: 'uom-t', toUomId: 'uom-kg', type: 'static' },
    ]
    const m = productMeasure(
      product({ warehouseUomId: 'uom-t', saleUomId: 'uom-kg' }),
      withoutFactor,
    )
    expect(m).not.toBeNull()
    expect('uom-kg' in (m as LineMeasure).perBase).toBe(false)
  })
})

describe('withBatchActuals', () => {
  function trubaMeasure(): LineMeasure {
    const m = productMeasure(
      product({
        warehouseUomId: 'uom-m',
        saleUomId: 'uom-m',
        weightPerWarehouseUnitKg: 11.71,
        pieceLengthM: 6,
      }),
      conversions(),
    )
    expect(m).not.toBeNull()
    return m as LineMeasure
  }

  it('theoretical: вес меры не трогает, длина хлыста партии берётся всегда', () => {
    const after = withBatchActuals(
      trubaMeasure(),
      { actualWeightPerUnitKg: 12.4, pieceLengthM: 12 },
      'theoretical',
    )
    expect(convertQuantity(1, 'uom-m', 'uom-kg', after)).toBe(11.71)
    expect(convertQuantity(120, 'uom-m', 'uom-pcs', after)).toBe(10)
    expect(after.source).toBe('batch')
  })

  it('actual: вес меры меняется на фактический партии', () => {
    const after = withBatchActuals(
      trubaMeasure(),
      { actualWeightPerUnitKg: 12.4, pieceLengthM: null },
      'actual',
    )
    expect(convertQuantity(1, 'uom-m', 'uom-kg', after)).toBe(12.4)
    expect(after.source).toBe('batch')
  })

  it('actual: тонна следует за килограммом, и в тонне остаётся тысяча килограммов', () => {
    // Килограмм и тонна выражают ОДИН вес одной базовой единицы. Подменить
    // килограмм фактическим весом партии и оставить тонну номинальной значило
    // бы завести меру, в которой тонна — не тысяча килограммов: цена за тонну
    // считалась бы по номиналу, а вес строки — по факту.
    const after = withBatchActuals(
      trubaMeasure(),
      { actualWeightPerUnitKg: 12.4, pieceLengthM: null },
      'actual',
    )
    expect(convertQuantity(1, 'uom-m', 'uom-kg', after)).toBe(12.4)
    expect(convertQuantity(1, 'uom-m', 'uom-t', after)).toBe(0.0124)
    expect(convertQuantity(1, 'uom-t', 'uom-kg', after)).toBe(1000)
  })

  it('actual при нулевом номинальном весе подмены не делает — масштабировать не от чего', () => {
    const zeroWeight = productMeasure(
      product({
        warehouseUomId: 'uom-m',
        saleUomId: 'uom-m',
        weightPerWarehouseUnitKg: 0,
        pieceLengthM: 6,
      }),
      conversions(),
    )
    expect(zeroWeight).not.toBeNull()
    const after = withBatchActuals(
      zeroWeight as LineMeasure,
      { actualWeightPerUnitKg: 12.4, pieceLengthM: null },
      'actual',
    )
    // Ни `NaN`, ни `Infinity`: ноль остаётся нулём, и мера остаётся товарной.
    expect(convertQuantity(1, 'uom-m', 'uom-kg', after)).toBe(0)
    expect(convertQuantity(1, 'uom-m', 'uom-t', after)).toBe(0)
    expect(after.source).toBe('product')
  })

  it('мера без килограммов плюс actual — ключ не появляется, пересчёт в кг остаётся null', () => {
    const noWeight = productMeasure(
      product({ warehouseUomId: 'uom-m', saleUomId: 'uom-m', pieceLengthM: 6 }),
      conversions(),
    )
    expect(noWeight).not.toBeNull()
    const after = withBatchActuals(
      noWeight as LineMeasure,
      { actualWeightPerUnitKg: 999, pieceLengthM: null },
      'actual',
    )
    expect('uom-kg' in after.perBase).toBe(false)
    expect(convertQuantity(1, 'uom-m', 'uom-kg', after)).toBeNull()
  })

  it('тонна остаётся тысячей килограммов — фактический вес партии её не трогает', () => {
    const tonMeasure = productMeasure(
      product({ warehouseUomId: 'uom-t', saleUomId: 'uom-kg' }),
      conversions(),
    )
    expect(tonMeasure).not.toBeNull()
    const after = withBatchActuals(
      tonMeasure as LineMeasure,
      { actualWeightPerUnitKg: 777, pieceLengthM: 12 },
      'actual',
    )
    expect(convertQuantity(1, 'uom-t', 'uom-kg', after)).toBe(1000)
    expect(convertQuantity(1, 'uom-kg', 'uom-t', after)).toBe(0.001)
    expect(after.source).toBe('product')
  })

  it('миллиметр остаётся тысячной метра после подмены длины хлыста', () => {
    const after = withBatchActuals(
      trubaMeasure(),
      { actualWeightPerUnitKg: null, pieceLengthM: 12 },
      'theoretical',
    )
    expect(convertQuantity(1, 'uom-m', 'uom-mm', after)).toBe(1000)
  })

  it('товар, хранящийся штуками: хлыст партии 12 м — шт→м и шт→мм числами, кг штуки не тронуты', () => {
    const pcsProduct = productMeasure(
      product({ warehouseUomId: 'uom-pcs', pieceLengthM: 6, weightPerWarehouseUnitKg: 2.5 }),
      conversions(),
    )
    expect(pcsProduct).not.toBeNull()
    const after = withBatchActuals(
      pcsProduct as LineMeasure,
      { actualWeightPerUnitKg: null, pieceLengthM: 12 },
      'theoretical',
    )
    expect(convertQuantity(1, 'uom-pcs', 'uom-m', after)).toBe(12)
    expect(convertQuantity(1, 'uom-pcs', 'uom-mm', after)).toBe(12000)
    expect(convertQuantity(1, 'uom-pcs', 'uom-kg', after)).toBe(2.5)
  })

  it('база шт без ребра м→мм в справочнике: миллиметры не появляются из ниоткуда', () => {
    const pcsOnly = productMeasure(
      product({ warehouseUomId: 'uom-pcs', pieceLengthM: 6, weightPerWarehouseUnitKg: 2.5 }),
      [],
    )
    expect(pcsOnly).not.toBeNull()
    const after = withBatchActuals(
      pcsOnly as LineMeasure,
      { actualWeightPerUnitKg: null, pieceLengthM: 12 },
      'theoretical',
    )
    expect(convertQuantity(1, 'uom-pcs', 'uom-m', after)).toBe(12)
    expect('uom-mm' in after.perBase).toBe(false)
  })

  it('база шт без номинальной длины: партийный хлыст не создаёт связь с метрами', () => {
    const pcsNoLength = productMeasure(
      product({ warehouseUomId: 'uom-pcs', weightPerWarehouseUnitKg: 2.5 }),
      conversions(),
    )
    expect(pcsNoLength).not.toBeNull()
    const after = withBatchActuals(
      pcsNoLength as LineMeasure,
      { actualWeightPerUnitKg: null, pieceLengthM: 12 },
      'theoretical',
    )
    expect('uom-m' in after.perBase).toBe(false)
    expect(after.source).toBe('product')
  })

  it('база м без пересчёта в штуки: длина партии не создаёт связь, которой не было', () => {
    const noPieces = productMeasure(
      product({ warehouseUomId: 'uom-m', saleUomId: 'uom-m', weightPerWarehouseUnitKg: 11.71 }),
      conversions(),
    )
    expect(noPieces).not.toBeNull()
    const after = withBatchActuals(
      noPieces as LineMeasure,
      { actualWeightPerUnitKg: null, pieceLengthM: 12 },
      'theoretical',
    )
    expect('uom-pcs' in after.perBase).toBe(false)
    expect(after.source).toBe('product')
  })

  it('без фактов партии source и perBase не меняются', () => {
    const m = trubaMeasure()
    const after = withBatchActuals(m, { actualWeightPerUnitKg: null, pieceLengthM: null }, 'actual')
    expect(after.source).toBe('product')
    expect(after.perBase).toEqual(m.perBase)
  })

  it('согласие двух дорог: JSON-снимок отвечает так же, как исходный, на всех парах perBase — до и после withBatchActuals', () => {
    const before = trubaMeasure()
    const after = withBatchActuals(
      before,
      { actualWeightPerUnitKg: 12.4, pieceLengthM: 12 },
      'actual',
    )
    for (const measure of [before, after]) {
      const roundTripped = JSON.parse(JSON.stringify(measure)) as LineMeasure
      const keys = Object.keys(measure.perBase)
      for (const from of keys) {
        for (const to of keys) {
          expect(convertQuantity(3, from, to, roundTripped)).toBe(
            convertQuantity(3, from, to, measure),
          )
        }
      }
    }
  })
})

describe('isWeightUom', () => {
  // Та же таблица категорий, по которой `convertibleUnits` решает, что строке
  // вообще предлагать. Второго списка весовых единиц рядом с ней нет — и эта
  // спека существует ровно для того, чтобы он не появился незаметно.
  it('килограмм и тонна — весовые', () => {
    expect(isWeightUom('uom-kg')).toBe(true)
    expect(isWeightUom('uom-t')).toBe(true)
  })

  it('метр, штука и квадратный метр — не весовые', () => {
    expect(isWeightUom('uom-m')).toBe(false)
    expect(isWeightUom('uom-pcs')).toBe(false)
    expect(isWeightUom('uom-m2')).toBe(false)
  })

  // Миллиметр у справочника — толщина, а не длина и тем более не вес; час
  // услуги таблице категорий не известен вовсе. Оба обязаны ответить «нет», а
  // не упасть: отсутствие ключа и есть ответ.
  it('единица вне таблицы категорий не весовая и исключения не бросает', () => {
    expect(isWeightUom('uom-mm')).toBe(false)
    expect(isWeightUom('uom-h')).toBe(false)
    expect(isWeightUom('')).toBe(false)
  })

  // Инверсия самой спеки: вес есть ровно у тех единиц, которые `convertibleUnits`
  // относит к весовой категории, и ни у одной другой из того же перечня.
  it('весовых единиц среди перечисленных ровно две', () => {
    const all = ['uom-kg', 'uom-t', 'uom-m', 'uom-m2', 'uom-pcs', 'uom-mm', 'uom-h']
    expect(all.filter(isWeightUom)).toEqual(['uom-kg', 'uom-t'])
  })
})

describe('convertibleUnits', () => {
  it('без меры — массив из одной собственной единицы', () => {
    expect(convertibleUnits(null, 'uom-kg')).toEqual(['uom-kg'])
  })

  it('prod-003 (база т, продажа кг): собственная единица первой, т — весовая категория', () => {
    const m = productMeasure(
      product({ warehouseUomId: 'uom-t', saleUomId: 'uom-kg' }),
      conversions(),
    )
    expect(convertibleUnits(m, 'uom-kg')).toEqual(['uom-kg', 'uom-t'])
  })

  it('труба (база м): все достижимые единицы весовой/длинной/количественной категорий, миллиметр (толщина) не входит', () => {
    const m = productMeasure(
      product({
        warehouseUomId: 'uom-m',
        saleUomId: 'uom-m',
        weightPerWarehouseUnitKg: 11.71,
        pieceLengthM: 6,
      }),
      conversions(),
    )
    expect(convertibleUnits(m, 'uom-m')).toEqual(['uom-m', 'uom-kg', 'uom-pcs', 'uom-t'])
  })

  it('собственная единица присутствует, даже если недостижима в мере', () => {
    const m = productMeasure(
      product({ warehouseUomId: 'uom-t', saleUomId: 'uom-kg' }),
      conversions(),
    )
    expect(convertibleUnits(m, 'uom-h')).toEqual(['uom-h', 'uom-t', 'uom-kg'])
  })
})

describe('wholePieces', () => {
  const m = productMeasure(
    product({
      warehouseUomId: 'uom-m',
      saleUomId: 'uom-m',
      weightPerWarehouseUnitKg: 11.71,
      pieceLengthM: 6,
    }),
    conversions(),
  )

  it('120 м при хлысте 6 м — 20 целых', () => {
    expect(wholePieces(120, 'uom-m', m)).toEqual({ pieces: 20, whole: true })
  })

  it('125 м при хлысте 6 м — не целое', () => {
    const result = wholePieces(125, 'uom-m', m)
    expect(result).not.toBeNull()
    expect((result as { pieces: number; whole: boolean }).whole).toBe(false)
  })

  it('без меры — null', () => {
    expect(wholePieces(120, 'uom-m', null)).toBeNull()
  })

  it('мера без длины хлыста — null', () => {
    const sheet = productMeasure(
      product({ warehouseUomId: 'uom-pcs', pieceAreaM2: 2, weightPerWarehouseUnitKg: 15.7 }),
      conversions(),
    )
    expect(wholePieces(3, 'uom-pcs', sheet)).toBeNull()
  })

  it('мера без штук — null', () => {
    const noPieces = productMeasure(
      product({ warehouseUomId: 'uom-m', saleUomId: 'uom-m', weightPerWarehouseUnitKg: 11.71 }),
      conversions(),
    )
    expect(wholePieces(10, 'uom-m', noPieces)).toBeNull()
  })
})

describe('toWarehouseQuantity / fromWarehouseQuantity — граница строка↔партия (Р4)', () => {
  it('товар продаётся в кг, хранится в т: 100 кг строки = 0.1 т партии и обратно', () => {
    const m = productMeasure(
      product({ warehouseUomId: 'uom-t', saleUomId: 'uom-kg' }),
      conversions(),
    )
    expect(toWarehouseQuantity(100, 'uom-kg', m)).toBe(0.1)
    expect(fromWarehouseQuantity(0.1, 'uom-kg', m)).toBe(100)
  })

  it('мера null — множитель 1, исходное количество без изменений', () => {
    expect(toWarehouseQuantity(100, 'uom-kg', null)).toBe(100)
    expect(fromWarehouseQuantity(100, 'uom-kg', null)).toBe(100)
  })

  it('мера есть, но не знает единицы строки — множитель 1, исходное количество без изменений', () => {
    const m = productMeasure(
      product({ warehouseUomId: 'uom-m', saleUomId: 'uom-m' }),
      conversions(),
    )
    expect(toWarehouseQuantity(5, 'uom-kg', m)).toBe(5)
    expect(fromWarehouseQuantity(5, 'uom-kg', m)).toBe(5)
  })

  it('обратимость: fromWarehouseQuantity(toWarehouseQuantity(q, …), …) = q с точностью roundQuantity', () => {
    const m = productMeasure(
      product({
        warehouseUomId: 'uom-m',
        saleUomId: 'uom-m',
        weightPerWarehouseUnitKg: 11.71,
        pieceLengthM: 6,
      }),
      conversions(),
    )
    const whQty = toWarehouseQuantity(120, 'uom-pcs', m)
    expect(fromWarehouseQuantity(whQty, 'uom-pcs', m)).toBe(120)
  })
})

describe('priceText', () => {
  it.each([
    [850, '850.00'],
    [1.25, '1.25'],
    [3.456, '3.456'],
    [0.01, '0.01'],
    [0.85, '0.85'],
  ])('%s → %s', (price, expected) => {
    expect(priceText(price)).toBe(expected)
  })
})
