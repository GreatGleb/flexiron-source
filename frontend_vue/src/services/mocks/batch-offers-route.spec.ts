import { describe, it, expect } from 'vitest'
import { getBatchOffers } from '@/services/warehouseService'
import { mockGetBatches } from './warehouse'
import { ApiRequestError } from '@/types/api'

/**
 * Л3: у каждого вызванного маршрута есть мок (питфолл #40). Спрашивается именно через
 * сервисный слой, а не напрямую функцию мока: `/batches/offers` подходит под шаблон
 * карточки партии `/batches/:id`, и порядок проверок в диспетчере — это то, что здесь
 * доказывается. Если бы диспетчер разобрал `offers` как id партии, неизвестный товар
 * привёл бы к `BATCH_NOT_FOUND` вместо `CATALOG_PRODUCT_NOT_FOUND` — вторая проверка
 * ловит именно это расхождение, а не только факт отказа.
 */
describe('GET /api/warehouse/batches/offers', () => {
  it('доходит до мока, а не до карточки партии', async () => {
    const batches = (await mockGetBatches({ search: '' }, { page: 1, pageSize: 1000 })).items
    const batch = batches[0]!
    expect(batch).toBeDefined()

    const offers = await getBatchOffers(batch.productId)
    expect(Array.isArray(offers)).toBe(true)
    expect(offers.length).toBeGreaterThan(0)
    expect(offers.map((o) => o.batchId)).toContain(batch.id)
  })

  it('на неизвестный товар отвечает кодом каталога, а не кодом партии', async () => {
    const error = await getBatchOffers('prod-does-not-exist').catch((e) => e)
    expect(error).toBeInstanceOf(ApiRequestError)
    expect((error as ApiRequestError).code).toBe('CATALOG_PRODUCT_NOT_FOUND')
  })
})
