/**
 * Задача 13 плана `roo_code/plans/orders/metal-trader-stage1-plan.md` —
 * эталоны приёмки (критерий «цифры совпадают до цента»).
 *
 * Входы ВЫДУМАНЫ: ни одно число здесь не взято из книг заказчика. Сверка с
 * каталогом клиентских книг (`client-excel`, скрыт от git `.gitignore`, но
 * присутствует в рабочем дереве) в эту задачу не входит и не делалась — см.
 * журнал `roo_code/roo-context/verify-runs/metal-trader-stage1-13.md`.
 *
 * Эталон — сумма строки, посчитанная ДВУМЯ независимыми путями: из
 * количества и цены за кг/т напрямую, и из количества строки и цены за
 * единицу строки, полученной через `priceIn`. Оба пути обязаны совпасть
 * между собой и с числом, вписанным в код спеки вручную — не вычисленным
 * той же формулой (`round2`/`priceIn`), которую спека и проверяет.
 *
 * Эту спеку нельзя чинить правкой `measure.ts` — он принадлежит задаче 3.
 * Недостающая функция здесь не доделывается, а уходит в журнал находкой.
 */
import { describe, it, expect } from 'vitest'
import { productMeasure, convertQuantity, priceIn } from './measure'
import type { MeasureProductInput } from './measure'
import type { UomConversion } from '@/types/settings'
import { round2 } from './orderPricing'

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

describe('Эталон А — цветной металл, цена за килограмм', () => {
  /**
   * Пруток Ø40, плотность 2700 кг/м³, хлыст 3 м. Вес погонного метра — не
   * каталожное число, а геометрия: π·(0,04/2)²·2700 ≈ 3,39292 кг/м
   * (округлено до 5 знаков ради читаемого инварианта спеки).
   */
  const m = productMeasure(
    product({
      warehouseUomId: 'uom-m',
      saleUomId: 'uom-m',
      weightPerWarehouseUnitKg: 3.39292,
      pieceLengthM: 3,
    }),
    conversions(),
  )
  const priceKg = 4.8 // €/кг, выдумано

  it('2 шт (хлыст 3 м = 6 м = 20.35752 кг): 97.72 € из кг-цены и из цены за штуку', () => {
    const kgEquivalent = convertQuantity(2, 'uom-pcs', 'uom-kg', m)
    expect(kgEquivalent).toBe(20.35752)
    const sumFromKgPrice = round2((kgEquivalent as number) * priceKg)
    expect(sumFromKgPrice).toBe(97.72)

    const pricePerPcs = priceIn(priceKg, 'uom-kg', 'uom-pcs', m)
    const sumFromLineUnitPrice = round2(2 * (pricePerPcs as number))
    expect(sumFromLineUnitPrice).toBe(97.72)
  })

  it('7 м (= 23.75044 кг): 114.00 € из кг-цены и из цены за метр', () => {
    const kgEquivalent = convertQuantity(7, 'uom-m', 'uom-kg', m)
    expect(kgEquivalent).toBe(23.75044)
    const sumFromKgPrice = round2((kgEquivalent as number) * priceKg)
    expect(sumFromKgPrice).toBe(114)

    const pricePerM = priceIn(priceKg, 'uom-kg', 'uom-m', m)
    expect(pricePerM).toBe(16.286016)
    const sumFromLineUnitPrice = round2(7 * (pricePerM as number))
    expect(sumFromLineUnitPrice).toBe(114)
  })

  it('15.3 кг: 73.44 € — единица строки это кг, цена за кг и цена строки совпадают', () => {
    const sumFromKgPrice = round2(15.3 * priceKg)
    expect(sumFromKgPrice).toBe(73.44)

    const pricePerKg = priceIn(priceKg, 'uom-kg', 'uom-kg', m)
    const sumFromLineUnitPrice = round2(15.3 * (pricePerKg as number))
    expect(sumFromLineUnitPrice).toBe(73.44)
  })
})

describe('Эталон Б — чёрный металл, цена за тонну', () => {
  /**
   * Двутавр №20 по сортаменту: 21,0 кг/м — справочное значение профиля
   * (общедоступный ГОСТ-сортамент, не книга заказчика). Хлыст 12 м. Склад —
   * тонны, продажа — метры: `warehouseToSaleFactor` = метров в одной тонне
   * = 1000 / 21.
   */
  const m = productMeasure(
    product({
      warehouseUomId: 'uom-t',
      saleUomId: 'uom-m',
      warehouseToSaleFactor: 1000 / 21,
      pieceLengthM: 12,
    }),
    conversions(),
  )
  const priceT = 777.77 // €/т, выдумано

  it('120 м = 2.52 т: 1959.98 € из т-цены и из цены за метр', () => {
    const tEquivalent = convertQuantity(120, 'uom-m', 'uom-t', m)
    expect(tEquivalent).toBe(2.52)
    const sumFromTonnePrice = round2((tEquivalent as number) * priceT)
    expect(sumFromTonnePrice).toBe(1959.98)

    const pricePerM = priceIn(priceT, 'uom-t', 'uom-m', m)
    expect(pricePerM).toBe(16.33317)
    const sumFromLineUnitPrice = round2(120 * (pricePerM as number))
    expect(sumFromLineUnitPrice).toBe(1959.98)
  })
})
