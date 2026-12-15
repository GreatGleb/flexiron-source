import { describe, it, expect } from 'vitest'
import { mockAddOrderItem, mockCreateOrder, mockUpdateOrderItem } from './orders'
import { mockGetClients } from './clients'
import { toWarehouseQuantity } from '@/domain/measure'
import { roundQuantity } from '@/domain/quantity'

/**
 * БАГ-01 (`roo_code/plans/bugs/metal-trader-stage1-bugs.md`): количество строки
 * переходит границу строка → партия → строка дважды, и каждый переход округлён
 * `roundQuantity`. Путь туда-обратно не возвращает исходное: у `prod-004`
 * (11,71 кг/м) 1,2 кг → 0,102477 м → 1,200006 кг, 7 кг → 0,59778 м → 7,000004 кг.
 * Раскладка выходила больше строки, и `recalcOrder` отказывал 500
 * `ALLOCATION_EXCEEDS_QUANTITY`.
 *
 * Количества подобраны так, чтобы обратный перевод ПЕРЕЛЕТАЛ исходное, а не
 * недолетал: недолёт инвариант не ловит, и тест на нём ничего бы не утверждал.
 *
 * Лгущий склад (отдал больше спрошенного) по-прежнему ловится инвариантом —
 * это держит `orders-refusals.spec.ts` с подменённым `mockFifoAllocation`.
 */
const OVERSHOOTING_KG = [1.2, 7, 120]

function freshOrderId(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

function allocated(item: { allocations: Array<{ quantity: number }> }): number {
  return roundQuantity(item.allocations.reduce((sum, a) => sum + a.quantity, 0))
}

describe('граница раскладки возвращает ровно количество строки (БАГ-01)', () => {
  it.each(OVERSHOOTING_KG)('FIFO: строка %s кг трубы складывается ровно в себя', (kg) => {
    const item = mockAddOrderItem(freshOrderId(), {
      productId: 'prod-004',
      quantity: kg,
      unit: 'kg',
      unitPrice: 2,
    })

    expect(item.allocations.length).toBeGreaterThan(0)
    expect(allocated(item)).toBe(kg)
  })

  it('выбор партии: пик, равный строке, складывается ровно в строку', () => {
    const orderId = freshOrderId()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-004',
      quantity: 1.2,
      unit: 'kg',
      unitPrice: 2,
    })
    const pick = toWarehouseQuantity(1.2, 'uom-kg', item.measure)

    const picked = mockUpdateOrderItem(orderId, item.id, {
      batchPicks: [{ batchId: 'whb-077', quantity: pick }],
    })

    const pinned = picked.allocations.filter((a) => a.pinned)
    expect(pinned).toHaveLength(1)
    expect(pinned[0]!.quantity).toBe(1.2)
  })

  // Количество строки точнее сотых: остаток строки, округлённый `round2`, расходился с
  // пиком — 1,234 → 1,23 давал ложный отказ, 12,345 → 12,35 пропускал перебор в 500.
  it.each([
    [1.234, 'kg', 'uom-kg'],
    [12.345, 'kg', 'uom-kg'],
    [33.333333, 'm', 'uom-m'],
  ] as const)(
    'выбор партии на всю строку %s %s проходит и складывается ровно',
    (qty, unit, uomId) => {
      const orderId = freshOrderId()
      const item = mockAddOrderItem(orderId, {
        productId: 'prod-004',
        quantity: qty,
        unit,
        unitPrice: 2,
      })
      const pick = toWarehouseQuantity(qty, uomId, item.measure)

      const picked = mockUpdateOrderItem(orderId, item.id, {
        batchPicks: [{ batchId: 'whb-077', quantity: pick }],
      })

      expect(allocated(picked)).toBe(qty)
    },
  )

  it('обрезок длиннее строки — отказ OFFCUTS_EXCEED_QUANTITY, а не 500', () => {
    // `who-009`: 926 мм трубы `prod-021` (1,08 кг/м) = 1,00008 кг — больше строки 1 кг
    // на десятитысячные. До сотых это «не больше», и строка падала уже на записи.
    expect(() =>
      mockAddOrderItem(freshOrderId(), {
        productId: 'prod-021',
        quantity: 1,
        unit: 'kg',
        unitPrice: 2,
        offcutIds: ['who-009'],
      }),
    ).toThrow(/OFFCUTS_EXCEED_QUANTITY/)
  })

  it('выбор партии больше строки по-прежнему отказывает', () => {
    const orderId = freshOrderId()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-004',
      quantity: 1.2,
      unit: 'kg',
      unitPrice: 2,
    })
    const tooMuch = toWarehouseQuantity(2.4, 'uom-kg', item.measure)

    expect(() =>
      mockUpdateOrderItem(orderId, item.id, {
        batchPicks: [{ batchId: 'whb-077', quantity: tooMuch }],
      }),
    ).toThrow(/BATCH_PICKS_EXCEED_QUANTITY/)
  })
})
