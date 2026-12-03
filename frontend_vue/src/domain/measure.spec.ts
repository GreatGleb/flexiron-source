import { describe, it, expect } from 'vitest'
import { productMeasure, convertQuantity, priceIn, priceText } from './measure'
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
