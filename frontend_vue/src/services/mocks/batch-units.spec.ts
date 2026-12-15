import { describe, it, expect } from 'vitest'
import { mockBatches } from '@/mocks/warehouse-batches'
import { mockMovements } from '@/mocks/warehouse-movements'
import { STORE as products } from './products'

/**
 * БАГ-02 (`roo_code/plans/bugs/metal-trader-stage1-bugs.md`): граница раскладки
 * строка ↔ партия (`toWarehouseQuantity` / `fromWarehouseQuantity`,
 * `domain/measure.ts`) читает число партии в СКЛАДСКОЙ единице товара
 * (`measure.baseUomId`) и на `batch.uomId` не смотрит. Партия, заведённая в
 * другой единице, читается неверно, как только мера товара дотягивается до
 * её единицы: 850 «кг» становились 850 штуками, «60 м» балок — пятью балками.
 *
 * До починки так лежали 44 партии у 31 товара. Страж держит сид, а не код: учить
 * границу переводить в чужую единицу партии — отдельное решение, и пока его нет,
 * чужая единица в сиде — дефект данных.
 *
 * Движения обрезков (`offcutId !== null`) не проверяются: их количество — материал
 * куска, и единица у него своя.
 */
const warehouseUomOf = new Map(products.map((p) => [p.id, p.warehouseUomId]))

describe('партии сида в складской единице своего товара (БАГ-02)', () => {
  it('у каждой партии единица = складская единица товара', () => {
    const wrong = mockBatches
      .filter((b) => warehouseUomOf.has(b.productId))
      .filter((b) => b.uomId !== warehouseUomOf.get(b.productId))
      .map((b) => `${b.id}: ${b.uomId}, у ${b.productId} — ${warehouseUomOf.get(b.productId)}`)

    expect(wrong).toEqual([])
  })

  it('у каждого движения партии единица = единица партии', () => {
    const batchUom = new Map(mockBatches.map((b) => [b.id, b.uomId]))
    const wrong = mockMovements
      .filter((m) => m.batchId !== null && m.offcutId === null && batchUom.has(m.batchId))
      .filter((m) => m.uomId !== batchUom.get(m.batchId!))
      .map((m) => `${m.id}: ${m.uomId}, у партии ${m.batchId} — ${batchUom.get(m.batchId!)}`)

    expect(wrong).toEqual([])
  })

  it('стоимость партии = количество × цена до цента', () => {
    const wrong = mockBatches
      .filter((b) => Math.abs(b.quantity * b.unitPrice - b.totalCost) > 0.005)
      .map((b) => `${b.id}: ${b.quantity} × ${b.unitPrice} ≠ ${b.totalCost}`)

    expect(wrong).toEqual([])
  })
})
