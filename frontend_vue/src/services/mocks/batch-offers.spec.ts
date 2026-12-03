import { describe, it, expect } from 'vitest'
import {
  mockGetBatchOffers,
  mockFifoAllocation,
  mockCreateBatch,
  batchesForProduct,
} from './warehouse'
import { addReservation } from './reservations'
import { STORE as PRODUCTS_STORE } from './products'

/**
 * Задача 5д плана `metal-trader-stage1-plan.md`: только функция мока и её
 * спека. Маршрута в `mocks/index.ts` и клиента в `warehouseService.ts` здесь
 * нет — их пишет следующая задача, и это не недосмотр (см. журнал цикла).
 */

/** Любой товар, у которого в сидах уже есть хотя бы одна партия. */
function productWithBatches() {
  const product = PRODUCTS_STORE.find((p) => batchesForProduct(p.id).length > 0)
  if (!product) throw new Error('в сидах нет ни одного товара с партией — проверять нечего')
  return product
}

let seq = 0
/** Свежая партия под один тест — изоляция от сидов и от других тестов этого файла. */
async function freshBatch(productId: string, quantity: number) {
  seq += 1
  return mockCreateBatch({
    productId,
    batchNumber: `TEST-BATCH-OFFERS-${seq}`,
    lotCode: `TEST-LOT-${seq}`,
    quantity,
    uomId: batchesForProduct(productId)[0]!.uomId,
    receivedAt: new Date().toISOString(),
  })
}

describe('mockGetBatchOffers', () => {
  it('товар с партиями отдаёт непустой список, и uomId каждого предложения — единица партии', () => {
    const product = productWithBatches()
    const offers = mockGetBatchOffers(product.id)
    expect(offers.length).toBeGreaterThan(0)

    const batches = batchesForProduct(product.id)
    for (const offer of offers) {
      const batch = batches.find((b) => b.id === offer.batchId)!
      expect(offer.uomId).toBe(batch.uomId)
    }
  })

  it('у несохранённой строки (без orderId/lineId) heldByLine — 0 у каждого предложения', () => {
    const product = productWithBatches()
    const offers = mockGetBatchOffers(product.id)
    expect(offers.length).toBeGreaterThan(0)
    expect(offers.every((o) => o.heldByLine === 0)).toBe(true)
  })

  it('неизвестный товар получает отказ кодом CATALOG_PRODUCT_NOT_FOUND, а не пустой список', () => {
    let error: unknown
    try {
      mockGetBatchOffers('prod-does-not-exist')
    } catch (e) {
      error = e
    }
    expect(error).toMatchObject({ code: 'CATALOG_PRODUCT_NOT_FOUND', status: 404 })
  })

  it('партия без назначенной цены приходит с unitCost: null, а не с нулём', async () => {
    const product = productWithBatches()
    const batch = await freshBatch(product.id, 10)
    expect(batch.unitPrice).toBeNull() // посылка: mockCreateBatch без unitPrice/receivedUnitPrice цены не изобретает

    const offer = mockGetBatchOffers(product.id).find((o) => o.batchId === batch.id)!
    expect(offer).toBeDefined()
    expect(offer.unitCost).toBeNull()
    expect(offer.currency).toBe(batch.currency)
  })

  it('чужой резерв уменьшает free', async () => {
    const product = productWithBatches()
    const batch = await freshBatch(product.id, 50)
    addReservation({
      id: `test-foreign-${batch.id}`,
      batchId: batch.id,
      offcutId: null,
      orderId: 'test-order-foreign',
      lineId: 'test-line-foreign',
      quantity: 20,
      createdAt: new Date().toISOString(),
    })

    // Без своего orderId/lineId все резервы на партии — чужие.
    const offer = mockGetBatchOffers(product.id).find((o) => o.batchId === batch.id)!
    expect(offer.free).toBe(30)
    expect(offer.heldByLine).toBe(0)
  })

  it('свой резерв free не уменьшает, а heldByLine равен ему', async () => {
    const product = productWithBatches()
    const batch = await freshBatch(product.id, 50)
    const own = { orderId: 'test-order-own', lineId: 'test-line-own' }
    addReservation({
      id: `test-own-${batch.id}`,
      batchId: batch.id,
      offcutId: null,
      orderId: own.orderId,
      lineId: own.lineId,
      quantity: 20,
      createdAt: new Date().toISOString(),
    })

    const offer = mockGetBatchOffers(product.id, own).find((o) => o.batchId === batch.id)!
    expect(offer.free).toBe(50) // свой резерв исключён — остаток не тронут
    expect(offer.heldByLine).toBe(20)
  })

  /**
   * Л5: `free` не заводит второй формулы — он обязан совпасть с тем, что для
   * той же партии и той же строки считает `mockFifoAllocation`. Резерв стоит
   * и свой, и чужой разом, чтобы несовпадение любой из двух половин формулы
   * (`computeAvailable` или `exceptLine`) расходилось с FIFO, а не случайно
   * сошлось нулём.
   */
  it('free по партии совпадает с тем, что по ней же даёт FIFO (одно правило — одно число)', async () => {
    const product = productWithBatches()
    const batch = await freshBatch(product.id, 100)
    const own = { orderId: 'test-order-own-2', lineId: 'test-line-own-2' }
    addReservation({
      id: `test-own-2-${batch.id}`,
      batchId: batch.id,
      offcutId: null,
      orderId: own.orderId,
      lineId: own.lineId,
      quantity: 12,
      createdAt: new Date().toISOString(),
    })
    addReservation({
      id: `test-foreign-2-${batch.id}`,
      batchId: batch.id,
      offcutId: null,
      orderId: 'test-order-foreign-2',
      lineId: 'test-line-foreign-2',
      quantity: 7,
      createdAt: new Date().toISOString(),
    })

    const offer = mockGetBatchOffers(product.id, own).find((o) => o.batchId === batch.id)!
    expect(offer.free).toBe(93) // 100 - 7 (чужое); своё (12) исключено
    expect(offer.heldByLine).toBe(12)

    // Заведомо больше, чем лежит на полке у товара целиком — FIFO отдаст по
    // каждой партии её полный доступный остаток, не ограничиваясь запросом.
    const fifo = mockFifoAllocation(product.id, 1_000_000, { exceptLine: own })
    const fromThisBatch = fifo.allocations.find((a) => a.batchId === batch.id)!
    expect(fromThisBatch).toBeDefined()
    expect(fromThisBatch.quantity).toBe(offer.free)
  })
})
