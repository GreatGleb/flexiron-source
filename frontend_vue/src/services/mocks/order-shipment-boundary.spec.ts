import { describe, it, expect } from 'vitest'
import {
  mockAddOrderItem,
  mockCreateOrder,
  mockCreateShipment,
  mockGetOrder,
  mockPlanOrderShipment,
  mockPlanStatusTransition,
  mockReserveOrder,
} from './orders'
import { mockGetClients } from './clients'
import { batchById, batchesForProduct, mockCreateBatch, mockGetMovementsFor } from './warehouse'
import { reservedForLineOnBatch, reservedOn } from './reservations'
import { mockGetSettings, mockSaveSettings } from './settings'
import { STORE as PRODUCTS_STORE } from './products'
import { round2 } from '@/domain/orderPricing'

/**
 * Задача 5 плана `metal-trader-stage1-plan.md`, решение Р4, сторона ОТГРУЗКИ.
 *
 * Правило: раскладка строки и её `unitCost` выражены в единице СТРОКИ; остаток
 * партии, удержания, движения склада — в единице ПАРТИИ. Переход — только
 * через пару `batchQuantityInLineUnit` / `lineQuantityInBatchUnit` из
 * `services/orderLines.ts`.
 *
 * Проверяется не «отгрузка не упала», а то, ради чего граница заведена: `prod-003`
 * хранится в тоннах и продаётся в килограммах, поэтому количество и цена,
 * записанные в движении `sale`, обязаны быть складскими — 0,1 и 1500, а не 100
 * и 1,5. У остальных 113 товаров сида единицы совпадают (множитель 1), и подмена
 * единицы на них не видна ни одним числом; поэтому штучный случай ниже сторожит
 * не перевод, а его отсутствие.
 */

function freshOrder(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

let seq = 0
/**
 * Своя партия под тест — тем же приёмом, что в `order-holds-boundary.spec.ts`
 * и `order-fifo-boundary.spec.ts`. Единица партии копируется у соседней партии
 * товара: она — свойство товара, а не выдуманное тестом число. Дата поступления
 * раньше сидовых, поэтому FIFO берёт эту партию первой. С каждым вызовом дата
 * уходит ещё на год назад: партия предыдущего случая остаётся на полке, и при
 * одинаковых датах FIFO брал бы её, а не новую.
 */
async function freshBatch(productId: string, quantity: number, unitPrice: number) {
  seq += 1
  const sample = batchesForProduct(productId)[0]
  if (!sample) throw new Error(`у товара ${productId} нет ни одной партии — нечего копировать`)
  return mockCreateBatch({
    productId,
    batchNumber: `TEST-SHIP-BOUND-${seq}`,
    lotCode: `TEST-SHIP-BOUND-LOT-${seq}`,
    quantity,
    uomId: sample.uomId,
    unitPrice,
    receivedAt: new Date(Date.UTC(1900 - seq, 0, 1)).toISOString(),
  })
}

/**
 * Обнуляет остатки ВСЕХ партий товара.
 *
 * Без этого стенд проверяет сид, а не границу перевода. У `prod-003` в сиде есть
 * свои партии, и FIFO, взяв нашу свежую первой, добирает остаток из них:
 * «партия 0,05 т против строки 100 кг» оказывается полностью покрытой строкой,
 * недостачи не возникает, а `allocations` содержит не одну долю — то есть три
 * утверждения ниже проверяли бы чужой остаток.
 *
 * Восстановления нет намеренно: каждый тест файла заводит свою партию заново, и
 * чужие остатки ему только мешают. Пустая полка и есть изоляция.
 */
function drainShelves(productId: string): void {
  for (const batch of batchesForProduct(productId)) batch.quantityRemaining = 0
}

/**
 * Товар, у которого и склад, и продажа — штуки: множитель 1, перевода нет.
 *
 * `prod-001` для этого не годится, хотя продаётся в штуках: его партии лежат в
 * килограммах (это прямо названо в `offcut-order-pick.spec.ts`), и строка в
 * штуках переводится в килограммы — то есть проверяет как раз границу, а не её
 * отсутствие. Признак берётся у товара, а не из списка id: товар, сменивший
 * складскую единицу, обязан выпасть из этого теста сам.
 */
function pieceProduct(min: number): string {
  for (const product of PRODUCTS_STORE) {
    if (product.warehouseUomId !== 'uom-pcs' || product.saleUomId !== 'uom-pcs') continue
    const shelf = batchesForProduct(product.id)
    if (shelf.length === 0 || shelf[0]!.uomId !== 'uom-pcs') continue
    if (shelf.reduce((sum, b) => sum + b.quantityRemaining, 0) < min) continue
    return product.id
  }
  throw new Error('в сидах нет товара, у которого и склад, и продажа — штуки')
}

describe('mockCreateShipment — граница строки и партии в движении sale', () => {
  it('строка 100 кг prod-003 отгружается как 0,1 т: количество и цена движения — складские', async () => {
    drainShelves('prod-003')
    const batch = await freshBatch('prod-003', 1, 1500)
    expect(batch.uomId).toBe('uom-t')
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })
    expect(item.allocations.map((a) => a.batchId)).toEqual([batch.id])
    // Раскладка строки — в единице СТРОКИ: 100 кг и 1,5 €/кг.
    expect(item.allocations[0]!.quantity).toBe(100)
    expect(item.allocations[0]!.unitCost).toBe(1.5)

    const shipment = mockCreateShipment(orderId, {
      lines: [{ lineId: item.id, quantity: 100 }],
    })

    // Остаток партии — единица ПАРТИИ: 1 т − 0,1 т.
    expect(batchById(batch.id)!.quantityRemaining).toBe(0.9)

    const sales = mockGetMovementsFor('order-shipment', shipment.id).filter(
      (m) => m.type === 'sale',
    )
    expect(sales).toHaveLength(1)
    expect(sales[0]!.batchId).toBe(batch.id)
    // Движение — единица ПАРТИИ: 0,1, а не количество строки 100.
    expect(sales[0]!.quantity).toBe(0.1)
    // И цена движения — за единицу партии: 1500 €/т, а не 1,5 €/т.
    expect(sales[0]!.unitPrice).toBe(1500)
    // Произведение количества на цену совпадает до цента с себестоимостью доли
    // раскладки: количество и цена переведены согласованно, одним снимком меры.
    expect(round2(sales[0]!.quantity * sales[0]!.unitPrice)).toBe(
      round2(item.allocations[0]!.quantity * item.allocations[0]!.unitCost),
    )
  })

  it('после отгрузки хват строки на этой партии снят полностью', async () => {
    drainShelves('prod-003')
    const batch = await freshBatch('prod-003', 1, 1500)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })
    expect(item.allocations.map((a) => a.batchId)).toEqual([batch.id])

    mockReserveOrder(orderId)
    // Хват живёт в единице ПАРТИИ: 100 кг — это 0,1 т.
    expect(reservedOn(batch.id)).toBe(0.1)
    expect(reservedForLineOnBatch(orderId, item.id, batch.id)).toBe(0.1)

    mockCreateShipment(orderId, { lines: [{ lineId: item.id, quantity: 100 }] })

    // Снят ровно весь хват: не остаток от строки и не отрицательное число.
    expect(reservedForLineOnBatch(orderId, item.id, batch.id)).toBe(0)
    expect(reservedOn(batch.id)).toBe(0)
  })
})

describe('planShipment — свободное на партии сравнивается в единице строки', () => {
  it('партия меньше строки: план предлагает ровно то, что лежит на полке, в единице строки', async () => {
    // Партия 0,05 т = 50 кг. Строка просит 100 кг.
    drainShelves('prod-003')
    const batch = await freshBatch('prod-003', 0.05, 1500)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })
    expect(item.allocations.reduce((sum, a) => sum + a.quantity, 0)).toBe(50)
    expect(batchById(batch.id)!.quantityRemaining).toBe(0.05)

    const planned = mockPlanOrderShipment(orderId).find((l) => l.lineId === item.id)!
    expect(planned.remaining).toBe(100)
    // Предложение — в единице СТРОКИ (кг), а не в тоннах: 0,05 т — это 50 кг,
    // и «меньше единицы партии» не должно читаться как «ничего нельзя увезти».
    expect(planned.shippable).toBe(50)

    // Больше, чем лежит, запись отклоняет…
    expect(() =>
      mockCreateShipment(orderId, { lines: [{ lineId: item.id, quantity: 100 }] }),
    ).toThrow('SHIPMENT_EXCEEDS_STOCK')
    // …а предложенное — принимает, и партия уходит в ноль.
    mockCreateShipment(orderId, { lines: [{ lineId: item.id, quantity: planned.shippable }] })
    expect(batchById(batch.id)!.quantityRemaining).toBe(0)
  })

  it('нехватка попадает в shortages плана перехода статуса', async () => {
    // План перехода статуса и отгрузка — одна функция `planShipment`; проверяется
    // вторая её половина: чего на полке не хватает, сказано словами, а не только
    // отказом при записи.
    const full = mockGetSettings()
    const entry = full.orderStatuses!.find((s) => s.id === 'st-shipped')!
    const before = { ...entry }
    Object.assign(entry, { writeOffOnTransition: true })
    mockSaveSettings(full)
    try {
      drainShelves('prod-003')
      await freshBatch('prod-003', 0.05, 1500)
      const orderId = freshOrder()
      const item = mockAddOrderItem(orderId, {
        productId: 'prod-003',
        quantity: 100,
        unit: 'kg',
        unitPrice: 2,
      })

      const plan = mockPlanStatusTransition(orderId, 'shipped')
      expect(plan.writesOff).toBe(true)
      expect(plan.shortages).toHaveLength(1)
      expect(plan.shortages[0]!.lineId).toBe(item.id)
      // Недостача — в единице СТРОКИ (кг): 100 − 50.
      expect(plan.shortages[0]!.missing).toBe(50)
    } finally {
      const restore = mockGetSettings()
      Object.assign(restore.orderStatuses!.find((s) => s.id === 'st-shipped')!, before)
      mockSaveSettings(restore)
    }
  })
})

describe('штучный товар (множитель 1): ни одно число не изменилось', () => {
  it('добавить → зарезервировать → отгрузить: остаток, хват и движение прежние', async () => {
    const productId = pieceProduct(40)
    drainShelves(productId)
    const batch = await freshBatch(productId, 40, 12)
    expect(batch.uomId).toBe('uom-pcs')
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId,
      quantity: 7,
      unit: 'pcs',
      unitPrice: 20,
    })
    expect(item.allocations.map((a) => a.batchId)).toEqual([batch.id])
    expect(batchById(batch.id)!.quantityRemaining).toBe(40)

    mockReserveOrder(orderId)
    expect(reservedOn(batch.id)).toBe(7)
    expect(reservedForLineOnBatch(orderId, item.id, batch.id)).toBe(7)

    const shipment = mockCreateShipment(orderId, {
      lines: [{ lineId: item.id, quantity: 7 }],
    })

    // Остаток партии уменьшился на 7 — как и до перевода (множитель 1).
    expect(batchById(batch.id)!.quantityRemaining).toBe(33)
    const sales = mockGetMovementsFor('order-shipment', shipment.id).filter(
      (m) => m.type === 'sale',
    )
    expect(sales.map((m) => [m.quantity, m.unitPrice])).toEqual([[7, 12]])
    expect(reservedForLineOnBatch(orderId, item.id, batch.id)).toBe(0)
    expect(reservedOn(batch.id)).toBe(0)
    // И строка знает, сколько уехало.
    expect(mockGetOrder(orderId)!.items[0]!.shippedQuantity).toBe(7)
  })
})
