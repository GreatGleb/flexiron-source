import { describe, it, expect } from 'vitest'
import { mockAddOrderItem, mockCreateOrder, mockReserveOrder, mockUpdateOrderItem } from './orders'
import { mockGetClients } from './clients'
import { mockGetNotifications } from './notifications'
import type { Notification } from '@/types/notifications'
import { batchesForProduct, mockCreateBatch, mockGetBatchOffers } from './warehouse'
import { findReservations, reservedOn } from './reservations'

/**
 * Задача 5 плана `metal-trader-stage1-plan.md`, решение Р4, часть «удержания».
 *
 * Удержание на партии — складской факт и живёт в единице ПАРТИИ; количество
 * строки и её раскладка — в единице СТРОКИ. До этой задачи обе величины
 * встречались в одном выражении без перевода: `mockReserveOrder` клал в
 * `holdOnBatch` количество раскладки как есть, `trimHoldToLine` сравнивал хват
 * с долгом строки напрямую, а `fullyReserved` — с количеством строки.
 *
 * Товар `prod-003` — единственный в сиде, у которого эти единицы разные
 * (замер: 114 товаров, различаются у одного): хранится в тоннах, продаётся в
 * килограммах. У остальных 113 множитель 1, и подмена единицы на них не видна
 * ни одним числом — поэтому штучный случай ниже проверяет не перевод, а его
 * отсутствие: там ни одно число измениться не должно.
 */

function freshOrder(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

let seq = 0
/**
 * Своя партия под тест — тем же приёмом, что в `order-fifo-boundary.spec.ts`.
 *
 * Единица партии копируется у товара: она — свойство товара, а не выдуманное
 * тестом число. Дата поступления раньше сидовых, поэтому FIFO берёт эту партию
 * первой и в чужую полку тесту лезть не приходится.
 *
 * С каждым вызовом дата уходит ещё на год назад: партия предыдущего случая
 * остаётся на полке недоиспользованной, и при одинаковых датах FIFO брал бы
 * ЕЁ, а не новую — три случая из пяти так и падали на проверке «строка покрыта
 * именно этой партией».
 */
function freshBatch(productId: string, quantity: number, unitPrice: number) {
  seq += 1
  const sample = batchesForProduct(productId)[0]
  if (!sample) throw new Error(`у товара ${productId} нет ни одной партии — нечего копировать`)
  return mockCreateBatch({
    productId,
    batchNumber: `TEST-HOLD-BOUND-${seq}`,
    lotCode: `TEST-HOLD-BOUND-LOT-${seq}`,
    quantity,
    uomId: sample.uomId,
    unitPrice,
    receivedAt: new Date(Date.UTC(1900 - seq, 0, 1)).toISOString(),
  })
}

/**
 * Лента готовности склада — счётом ДО и ПОСЛЕ, а не абсолютным числом: моки
 * модульные синглтоны, и соседние проверки пишут в ту же ленту.
 */
function readyFeed(): Notification[] {
  return mockGetNotifications(
    { type: 'warehouse_ready', isRead: null, search: '', sortBy: 'createdAt', sortDir: 'desc' },
    { page: 1, pageSize: 1000 },
  ).items
}

/** Свободное на ОДНОЙ партии, в единице партии — тем же ответом склада, что видит карточка. */
function freeOn(productId: string, batchId: string): number {
  const offer = mockGetBatchOffers(productId).find((o) => o.batchId === batchId)
  if (!offer) throw new Error(`партии ${batchId} нет среди предложений товара ${productId}`)
  return offer.free
}

describe('удержания — граница строки и партии (Р4)', () => {
  it('строка 100 кг держит на партии 0,1 т, а не 100', async () => {
    const batch = await freshBatch('prod-003', 1, 1500)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })
    // Строка покрыта ИМЕННО этой партией — иначе проверять нечего.
    expect(item.allocations.map((a) => a.batchId)).toEqual([batch.id])
    // Свободно всё: до резерва партию никто не держит.
    expect(freeOn('prod-003', batch.id)).toBe(1)

    const created = mockReserveOrder(orderId)

    // Удержание записано в единице ПАРТИИ: 100 кг — это 0,1 т.
    expect(created).toHaveLength(1)
    expect(created[0]!.batchId).toBe(batch.id)
    expect(created[0]!.quantity).toBe(0.1)
    // И это ЗАПИСАНО в хранилище удержаний, а не посчитано на вылете.
    expect(reservedOn(batch.id)).toBe(0.1)
    // Доступное на партии упало на 0,1 т, а не на 100: 100 тонн партия в 1 т
    // отдать не может, и вычитание 100 оставило бы ноль.
    expect(freeOn('prod-003', batch.id)).toBe(0.9)
  })

  it('повторный резерв того же заказа второго удержания не создаёт', async () => {
    const batch = await freshBatch('prod-003', 1, 1500)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })
    expect(item.allocations.map((a) => a.batchId)).toEqual([batch.id])
    const readyBefore = readyFeed().length

    mockReserveOrder(orderId)

    // `fullyReserved` сравнивает хват с количеством строки — и обязан сравнивать
    // их в ОДНОЙ единице: 0,1 т против 100 кг читается как «не покрыта», и
    // кладовщик про готовый заказ не узнаёт вовсе.
    const ready = readyFeed()
    expect(ready.length).toBe(readyBefore + 1)
    expect(ready[0]!.entityId).toBe(orderId)

    const again = mockReserveOrder(orderId)

    // Ни одной новой записи — строка уже признана покрытой.
    expect(again).toEqual([])
    // И объявлена готовой она один раз, а не заново на каждый резерв.
    expect(readyFeed().length).toBe(readyBefore + 1)
    // И сам хват не вырос: запись одна, и она та же.
    expect(findReservations({ orderId })).toHaveLength(1)
    expect(reservedOn(batch.id)).toBe(0.1)
    expect(freeOn('prod-003', batch.id)).toBe(0.9)
  })

  it('уменьшение строки со 100 кг до 50 кг оставляет на партии 0,05 т', async () => {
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
    expect(reservedOn(batch.id)).toBe(0.1)

    mockUpdateOrderItem(orderId, item.id, { quantity: 50 })

    // Половина хвата вернулась на полку — ровно половина, а не всё и не ничего.
    expect(reservedOn(batch.id)).toBe(0.05)
    expect(freeOn('prod-003', batch.id)).toBe(0.95)
  })

  it('хват в один килограмм записывается как 0,001 т, а не как ноль', async () => {
    const batch = await freshBatch('prod-003', 1, 1500)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 1,
      unit: 'kg',
      unitPrice: 2,
    })
    expect(item.allocations.map((a) => a.batchId)).toEqual([batch.id])

    const created = mockReserveOrder(orderId)

    // Копеечное округление (`round2`) обнулило бы это число, и металл,
    // обещанный заказу, выглядел бы свободным.
    expect(created).toHaveLength(1)
    expect(created[0]!.quantity).toBe(0.001)
    expect(reservedOn(batch.id)).toBe(0.001)
    expect(freeOn('prod-003', batch.id)).toBe(0.999)
  })

  it('у штучного товара ни одно число удержания не изменилось', async () => {
    // Единица строки и единица партии совпадают — множитель 1. Этот случай
    // сторожит НЕ перевод, а его отсутствие: число хвата обязано остаться тем
    // же, что и до задачи, иначе правка стоила бы 113 товарам из 114.
    const batch = await freshBatch('prod-001', 40, 12)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-001',
      quantity: 7,
      unit: 'pcs',
      unitPrice: 20,
    })
    expect(item.allocations.map((a) => a.batchId)).toEqual([batch.id])
    expect(freeOn('prod-001', batch.id)).toBe(40)

    const created = mockReserveOrder(orderId)

    expect(created).toHaveLength(1)
    expect(created[0]!.quantity).toBe(7)
    expect(reservedOn(batch.id)).toBe(7)
    expect(freeOn('prod-001', batch.id)).toBe(33)

    // И уменьшение строки режет хват теми же числами, что и прежде.
    mockUpdateOrderItem(orderId, item.id, { quantity: 3 })
    expect(reservedOn(batch.id)).toBe(3)
    expect(freeOn('prod-001', batch.id)).toBe(37)
  })
})
