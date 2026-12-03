/**
 * Задача 13 плана `roo_code/plans/orders/metal-trader-stage1-plan.md` —
 * тест эха цены (условие владельца к Р1): цена, введённая в какой-то
 * единице, обязана показываться той же строкой, которую набрали, — и после
 * произвольной цепочки смен единицы строки, и до неё.
 *
 * Проверка — строкой (`priceText`), а не числом с допуском: `toBeCloseTo`
 * прощает ровно тот дрейф дробной арифметики, который Р1 запрещает увидеть
 * пользователю.
 *
 * Круг «сохранить → перечитать» через мок заказов (`mockAddOrderItem` →
 * `mockGetOrder`) сюда НЕ входит — он принадлежит задаче 5: мок кладёт в
 * строку `measure = null` (`src/services/mocks/orders.ts`, `mockAddOrderItem`)
 * и единицу цены не хранит вовсе, так что эхо через него ничего не покажет.
 * См. журнал `roo_code/roo-context/verify-runs/metal-trader-stage1-13.md`.
 *
 * Эту спеку нельзя чинить правкой `measure.ts` — он принадлежит задаче 3.
 */
import { describe, it, expect } from 'vitest'
import { productMeasure, priceIn, priceText } from './measure'
import type { LineMeasure, MeasureProductInput } from './measure'
import type { UomConversion } from '@/types/settings'

function conversions(): UomConversion[] {
  return [{ id: 'conv-t-kg', fromUomId: 'uom-t', toUomId: 'uom-kg', type: 'static', factor: 1000 }]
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

/** Труба А: 11.71 кг/м, хлыст 4 м. */
const PIPE_A = productMeasure(
  product({
    warehouseUomId: 'uom-m',
    saleUomId: 'uom-m',
    weightPerWarehouseUnitKg: 11.71,
    pieceLengthM: 4,
  }),
  conversions(),
) as LineMeasure

/** Труба Б: 0.888 кг/м, хлыст 2.5 м. */
const PIPE_B = productMeasure(
  product({
    warehouseUomId: 'uom-m',
    saleUomId: 'uom-m',
    weightPerWarehouseUnitKg: 0.888,
    pieceLengthM: 2.5,
  }),
  conversions(),
) as LineMeasure

/**
 * Лист: 49.0625 кг — вес ОДНОГО листа, склад в штуках. У листа в этой мере
 * нет единицы длины (ни `pieceLengthM`, ни `pieceAreaM2` не заданы): ребро
 * до `uom-m` в графе `buildEdges` не строится, и ключа `'uom-m'` в
 * `perBase` нет. Цена 1.25 названа владельцем в €/м — на листе её проверяет
 * `SHEET_PRICES` ниже в `uom-kg` (единица, которая у листа есть, и не та,
 * в которой уже проверены 3.456/0.01), а не пропуск: у листа отсутствует
 * ровно единица измерения, а не способность эха как такового.
 */
const SHEET = productMeasure(
  product({ warehouseUomId: 'uom-pcs', saleUomId: 'uom-pcs', weightPerWarehouseUnitKg: 49.0625 }),
  conversions(),
) as LineMeasure

/** Пять цен владельца, с единицей, в которой они названы. */
const PRICES: { value: number; text: string; unit: string }[] = [
  { value: 850, text: '850.00', unit: 'uom-t' },
  { value: 1.25, text: '1.25', unit: 'uom-m' },
  { value: 3.456, text: '3.456', unit: 'uom-kg' },
  { value: 0.01, text: '0.01', unit: 'uom-kg' },
  { value: 12345.67, text: '12345.67', unit: 'uom-t' },
]

/**
 * Те же пять цен для листа: у листа нет `uom-m`, поэтому единственная цена,
 * названная в метрах (1.25), проверяется здесь в `uom-kg` — единице, которую
 * лист имеет. Значение и ожидаемая строка показа те же, меняется только
 * единица проверки.
 */
const SHEET_PRICES = PRICES.map((p) => (p.unit === 'uom-m' ? { ...p, unit: 'uom-kg' } : p))

/**
 * «Ввод в единице цены» + «показ в той же единице»: цена уходит в базовую
 * единицу меры и возвращается назад в единицу, в которой её назвали, — круг
 * через реальную арифметику `priceIn`, а не тождество без расчёта.
 */
function roundTripEcho(price: number, unitId: string, measure: LineMeasure): string | null {
  if (!(unitId in measure.perBase)) return null
  const storedAtBase = priceIn(price, unitId, measure.baseUomId, measure)
  const shownBack = priceIn(storedAtBase as number, measure.baseUomId, unitId, measure)
  return priceText(shownBack as number)
}

describe('Эхо цены — ввод и показ в одной и той же единице', () => {
  it.each(PRICES)('труба А: $value $unit → $text', ({ value, text, unit }) => {
    expect(roundTripEcho(value, unit, PIPE_A)).toBe(text)
  })

  it.each(PRICES)('труба Б: $value $unit → $text', ({ value, text, unit }) => {
    expect(roundTripEcho(value, unit, PIPE_B)).toBe(text)
  })

  it.each(SHEET_PRICES)('лист: $value $unit → $text', ({ value, text, unit }) => {
    expect(roundTripEcho(value, unit, SHEET)).toBe(text)
  })
})

/**
 * Р2: цепочка смен единицы строки — каждая смена через ОДИН `priceIn` от
 * предыдущей единицы, не пересчётом от исходной. У трубы единица строки —
 * метры, цепочка названа в задаче буквально: м → шт → т → м.
 */
function chainPipe(price: number, measure: LineMeasure): string {
  let current = priceIn(price, 'uom-m', 'uom-pcs', measure) as number
  current = priceIn(current, 'uom-pcs', 'uom-t', measure) as number
  current = priceIn(current, 'uom-t', 'uom-m', measure) as number
  return priceText(current)
}

/**
 * У листа нет метров — его собственная единица строки это штуки, а не метры.
 * Цепочка того же смысла (три смены единицы и возврат к исходной) идёт по
 * единицам, которые у листа есть: шт → кг → т → шт. Это не второй продукт,
 * а то же свойство Р2, проверенное на мере без длины.
 */
function chainSheet(price: number, measure: LineMeasure): string {
  let current = priceIn(price, 'uom-pcs', 'uom-kg', measure) as number
  current = priceIn(current, 'uom-kg', 'uom-t', measure) as number
  current = priceIn(current, 'uom-t', 'uom-pcs', measure) as number
  return priceText(current)
}

describe('Эхо цены — после цепочки смен единицы строки (Р2)', () => {
  it.each(PRICES)('труба А, м → шт → т → м: $value → $text', ({ value, text }) => {
    expect(chainPipe(value, PIPE_A)).toBe(text)
  })

  it.each(PRICES)('труба Б, м → шт → т → м: $value → $text', ({ value, text }) => {
    expect(chainPipe(value, PIPE_B)).toBe(text)
  })

  it.each(PRICES)('лист, шт → кг → т → шт: $value → $text', ({ value, text }) => {
    expect(chainSheet(value, SHEET)).toBe(text)
  })
})
