import { describe, it, expect } from 'vitest'
import { mockAddOrderItem, mockCreateOrder, mockGetOrder } from './orders'
import { mockGetClients } from './clients'
import { batchesForProduct, mockCreateBatch, mockGetBatchOffers } from './warehouse'
import { addReservation } from './reservations'
import { round2 } from '@/domain/orderPricing'
import { ApiRequestError } from '@/types/api'

/**
 * Задача 5в плана `metal-trader-stage1-plan.md`, решение Р9: выбор партии при
 * ДОБАВЛЕНИИ строки.
 *
 * Проверяется не «поле непустое», а то, ради чего выбор заводился: выбранная
 * партия идёт ПЕРВОЙ долей раскладки и помечена `pinned: true`, остальное
 * добирает FIFO с `pinned: false`; количество пика, названное в единице партии,
 * попадает в раскладку в единице строки; свободное берётся у того же списка
 * предложений, что видит менеджер; и каждый из четырёх отказов приходит своим
 * кодом и не оставляет в заказе ни строки.
 *
 * Отказы различаются поимённо, а не общим «не удалось сохранить»: партии нет,
 * партия чужого товара, свободного меньше выбранного, выбранное не помещается в
 * строку — четыре разных события, у каждого своё действие.
 */

function freshOrder(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

/** Отказ обязан быть `ApiRequestError` с кодом в поле; успех — провал пробы. */
function refusalOf(run: () => unknown): ApiRequestError {
  try {
    run()
  } catch (e) {
    expect(e).toBeInstanceOf(ApiRequestError)
    return e as ApiRequestError
  }
  throw new Error('мок ответил успехом там, где обязан был отказать')
}

let seq = 0
/**
 * Свежая партия под один тест — изоляция от сидов и от соседних тестов файла.
 *
 * Партия копирует единицу товара у его же сидовой: единица партии — это свойство
 * товара, а не выдуманное тестом число, и «взять её у товара» — единственный
 * способ не завести второе правило о том, в чём товар хранится.
 */
async function freshBatch(productId: string, quantity: number, receivedAt?: string) {
  seq += 1
  const sample = batchesForProduct(productId)[0]
  if (!sample) throw new Error(`у товара ${productId} нет ни одной партии — нечего копировать`)
  return mockCreateBatch({
    productId,
    batchNumber: `TEST-PICKS-${seq}`,
    lotCode: `TEST-PICKS-LOT-${seq}`,
    quantity,
    uomId: sample.uomId,
    unitPrice: 1,
    receivedAt: receivedAt ?? new Date().toISOString(),
  })
}

describe('выбранная партия в раскладке новой строки', () => {
  it('идёт первой долей и помечена pinned, остальное добирает FIFO', async () => {
    // Своя партия на будущий выбор и партия постарше — чтобы FIFO было куда
    // добирать. Обе свежие: их даты не совпадают с сидовыми, и в «старую»
    // половину сидовых партий тест не залезает.
    const older = await freshBatch('prod-001', 5, '2020-01-01T00:00:00Z')
    const chosenOne = await freshBatch('prod-001', 5, '2026-01-01T00:00:00Z')
    expect(older.id).not.toBe(chosenOne.id)

    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-001',
      quantity: 3,
      unit: 'pcs',
      unitPrice: 100,
      batchPicks: [{ batchId: chosenOne.id, quantity: 2 }],
    })

    // Первая доля — выбранная партия, помечена pin-ом, количество — из пика.
    expect(item.allocations[0]!.batchId).toBe(chosenOne.id)
    expect(item.allocations[0]!.pinned).toBe(true)
    expect(item.allocations[0]!.quantity).toBe(2)
    // Всё, что добрал FIFO, — не выбранное.
    const fifo = item.allocations.slice(1)
    expect(fifo.every((a) => a.pinned === false)).toBe(true)
    // Сколько строке нужно — столько и покрыто, что бы ни сложилось с FIFO.
    expect(round2(item.allocations.reduce((sum, a) => sum + a.quantity, 0))).toBe(3)
    // Одна запись на выбранную партию, а не две.
    expect(item.allocations.filter((a) => a.batchId === chosenOne.id)).toHaveLength(1)
  })

  it('пик в единице партии попадает в раскладку в единице строки: 0,1 т → 100 кг', async () => {
    // prod-003 продаётся в килограммах и хранится в тоннах (план §1, З5): у него
    // единицы строки и партии разные, и «0,1 т» строки в 100 кг — ровно тот
    // случай, ради которого граница пересчёта заведена.
    const batch = await freshBatch('prod-003', 1)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 100,
      batchPicks: [{ batchId: batch.id, quantity: 0.1 }],
    })

    // Пик покрыл всю строку: 0,1 т = 100 кг — это 100, а не 0,1 и не 100 000.
    expect(item.allocations).toHaveLength(1)
    expect(item.allocations[0]!.batchId).toBe(batch.id)
    expect(item.allocations[0]!.quantity).toBe(100)
    expect(item.allocations[0]!.pinned).toBe(true)
  })

  it('добор FIFO из выбранной партии идёт отдельной долей с pinned: false', async () => {
    // Партия выбрана руками И стоит в голове очереди FIFO: дата поступления у неё
    // старше любой сидовой, поэтому после пика очередь начинается именно с неё.
    // Пик — 2 из 5, остальные три единицы строка обязана добрать из этой же партии.
    //
    // Проверяется именно отметка. Пока слияние в `coverFromStock` искало совпадение
    // по одной партии, добранные три доставались выбранной доле, и `pinned: true`
    // стоял на всех пяти. Дальше П146 режет при уменьшении количества хвост FIFO —
    // и защищённым оказывался хвост, которого никто не выбирал.
    const batch = await freshBatch('prod-001', 10, '1900-01-01T00:00:00Z')

    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-001',
      quantity: 5,
      unit: 'pcs',
      unitPrice: 100,
      batchPicks: [{ batchId: batch.id, quantity: 2 }],
    })

    expect(item.allocations.map((a) => [a.batchId, a.quantity, a.pinned])).toEqual([
      [batch.id, 2, true],
      [batch.id, 3, false],
    ])
    // Строка покрыта целиком и ровно один раз: две доли об одной партии — два
    // решения, а не двойной счёт количества.
    expect(round2(item.allocations.reduce((sum, a) => sum + a.quantity, 0))).toBe(5)
  })
})

describe('отказы, каждый своим кодом и без следа в заказе', () => {
  it('BATCH_PICK_NOT_FOUND — партии нет на складе', () => {
    const orderId = freshOrder()
    const error = refusalOf(() =>
      mockAddOrderItem(orderId, {
        productId: 'prod-001',
        quantity: 1,
        unit: 'pcs',
        unitPrice: 100,
        batchPicks: [{ batchId: 'whb-does-not-exist', quantity: 1 }],
      }),
    )
    expect([error.code, error.status]).toEqual(['BATCH_PICK_NOT_FOUND', 404])
    // Отказ ничего не оставил: ни строки, ни записи о дефиците, ни поднятой версии.
    expect(mockGetOrder(orderId)!.items).toEqual([])
  })

  it('BATCH_PRODUCT_MISMATCH — партия чужого товара', async () => {
    const foreign = await freshBatch('prod-002', 5)
    const orderId = freshOrder()
    const error = refusalOf(() =>
      mockAddOrderItem(orderId, {
        productId: 'prod-001',
        quantity: 1,
        unit: 'pcs',
        unitPrice: 100,
        batchPicks: [{ batchId: foreign.id, quantity: 1 }],
      }),
    )
    expect([error.code, error.status]).toEqual(['BATCH_PRODUCT_MISMATCH', 422])
    expect(mockGetOrder(orderId)!.items).toEqual([])
  })

  it('BATCH_PICK_EXCEEDS_FREE — пик больше свободного с учётом ЧУЖОГО резерва', async () => {
    const batch = await freshBatch('prod-001', 10)
    // Чужой резерв забирает 8 из 10. Свободно 2 — и это не число из головы:
    // его подтверждает тот же список предложений, что видит диалог.
    addReservation({
      id: `test-foreign-${batch.id}`,
      batchId: batch.id,
      offcutId: null,
      orderId: 'test-foreign-order',
      lineId: 'test-foreign-line',
      quantity: 8,
      createdAt: new Date().toISOString(),
    })
    const offer = mockGetBatchOffers('prod-001').find((o) => o.batchId === batch.id)!
    expect(offer.free).toBe(2)
    // У новой строки своего удержания нет — она ещё не сохранена.
    expect(offer.heldByLine).toBe(0)

    const orderId = freshOrder()
    const error = refusalOf(() =>
      mockAddOrderItem(orderId, {
        productId: 'prod-001',
        quantity: 5,
        unit: 'pcs',
        unitPrice: 100,
        batchPicks: [{ batchId: batch.id, quantity: 5 }],
      }),
    )
    expect([error.code, error.status]).toEqual(['BATCH_PICK_EXCEEDS_FREE', 422])
    expect(mockGetOrder(orderId)!.items).toEqual([])
  })

  it('BATCH_PICKS_EXCEED_QUANTITY — выбранное не помещается в количество строки', async () => {
    const batch = await freshBatch('prod-001', 10)
    const orderId = freshOrder()
    const error = refusalOf(() =>
      mockAddOrderItem(orderId, {
        productId: 'prod-001',
        quantity: 2,
        unit: 'pcs',
        unitPrice: 100,
        // Свободного хватает: 3 из 10 помещаются в партию, но не в строку из 2.
        batchPicks: [{ batchId: batch.id, quantity: 3 }],
      }),
    )
    expect([error.code, error.status]).toEqual(['BATCH_PICKS_EXCEED_QUANTITY', 422])
    expect(mockGetOrder(orderId)!.items).toEqual([])
  })

  it('чужой резерв уменьшает свободное, а пик ровно в свободное проходит', async () => {
    const batch = await freshBatch('prod-001', 10)
    addReservation({
      id: `test-foreign-fit-${batch.id}`,
      batchId: batch.id,
      offcutId: null,
      orderId: 'test-foreign-order',
      lineId: 'test-foreign-line',
      quantity: 6,
      createdAt: new Date().toISOString(),
    })
    // Свободно 4 после чужого резерва. Пик ровно в свободное принимается —
    // иначе отказ выше проверял бы не «сколько свободно», а «есть ли резерв».
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-001',
      quantity: 4,
      unit: 'pcs',
      unitPrice: 100,
      batchPicks: [{ batchId: batch.id, quantity: 4 }],
    })
    expect(item.allocations[0]!.batchId).toBe(batch.id)
    expect(item.allocations[0]!.quantity).toBe(4)
    expect(item.allocations[0]!.pinned).toBe(true)
  })
})
