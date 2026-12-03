import { describe, it, expect } from 'vitest'
import {
  mockAddOrderItem,
  mockCancelShipment,
  mockCreateOrder,
  mockCreateShipment,
  mockGetOrder,
  mockReserveOrder,
} from './orders'
import { mockGetClients } from './clients'
import {
  batchById,
  batchesForProduct,
  mockCreateBatch,
  mockGetMovementsFor,
  mockGetOffcut,
  mockGetOffcutOffers,
  mockGetOffcuts,
} from './warehouse'
import {
  reservedForLineOnBatch,
  reservedForLineOnOffcut,
  reservedOn,
  reservedOnOffcut,
} from './reservations'
import { measureForProduct } from '@/services/orderLines'
import { convertibleUnits } from '@/domain/measure'
import { orderLineUnit } from '@/domain/uom'
import { mockGetSettings } from './settings'
import { STORE as PRODUCTS_STORE } from './products'
import { round2 } from '@/domain/orderPricing'
import type { OffcutOffer } from '@/types/warehouse'

/**
 * Задача 5 плана `metal-trader-stage1-plan.md`, решение Р4, сторона ОТМЕНЫ ОТГРУЗКИ.
 *
 * Правило то же, что у отгрузки и у удержаний: количество строки, её раскладка и
 * `shipment.lines[].quantity` — в единице СТРОКИ; остаток партии, удержания,
 * движения склада и `shipment.lines[].heldReleased` — в единице ПАРТИИ. Переход —
 * только парой `batchQuantityInLineUnit` / `lineQuantityInBatchUnit` из
 * `services/orderLines.ts`.
 *
 * Что именно ломалось, пока перевода в цикле «хват возвращается на полку» не было:
 * сравнение `Math.min(hold.quantity, left, free)` клало рядом тонны (`hold.quantity`,
 * `free`) и килограммы (`left`), а денежный `round2` поверх тонн решал за склад.
 * Замер на этом дереве ДО правки: хват в 6 кг возвращался как **0,01 т** (десять
 * килограммов, которых отгрузка не снимала), хват в 1 кг — как **0**, то есть
 * исчезал совсем, а при занятой полке партия в одну тонну оказывалась обещана на
 * 1,004 т. На круглых 100 кг число совпадало случайно: минимум брал `hold.quantity`,
 * уже выраженный в единице партии.
 *
 * Товар `prod-003` — единственный в сиде, у которого единицы склада (т) и продажи
 * (кг) различаются; на нём и проверяется перевод. У остальных множитель 1, поэтому
 * штучный случай ниже сторожит не перевод, а его ОТСУТСТВИЕ.
 */

const ALL = { page: 1, pageSize: 1000 }

function freshOrder(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

let seq = 0

/**
 * Своя партия под случай — тем же приёмом, что в `order-shipment-boundary.spec.ts`
 * и `order-holds-boundary.spec.ts`. Единица партии копируется у соседней партии
 * товара: она свойство товара, а не выдуманное тестом число. Дата поступления
 * уходит на год назад с каждым вызовом, поэтому FIFO всегда берёт свежесозданную,
 * а не недоиспользованную партию предыдущего случая.
 */
async function shelfBatch(productId: string, quantity: number, unitPrice: number) {
  seq += 1
  const sample = batchesForProduct(productId)[0]
  if (!sample) throw new Error(`у товара ${productId} нет ни одной партии — нечего копировать`)
  return mockCreateBatch({
    productId,
    batchNumber: `TEST-CANCEL-BOUND-${seq}`,
    lotCode: `TEST-CANCEL-BOUND-LOT-${seq}`,
    quantity,
    uomId: sample.uomId,
    unitPrice,
    receivedAt: new Date(Date.UTC(1900 - seq, 0, 1)).toISOString(),
  })
}

/**
 * Обнуляет остатки всех партий товара: иначе FIFO добирает строку с сидовой полки,
 * и проверяется сид, а не граница перевода. Восстановления нет намеренно — каждый
 * случай заводит свою партию заново, пустая полка и есть изоляция.
 */
function emptyShelf(productId: string): void {
  for (const batch of batchesForProduct(productId)) batch.quantityRemaining = 0
}

/**
 * Товар, у которого и склад, и продажа, и партии — штуки: множитель 1, перевода нет.
 *
 * `prod-001` для этого не годится, хотя продаётся в штуках: его партии лежат в
 * килограммах, и строка в штуках переводилась бы в килограммы — то есть проверялась
 * бы как раз граница. Признак берётся у товара и у его полки, а не из списка id:
 * товар, сменивший складскую единицу, обязан выпасть из этого случая сам.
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

/**
 * Свободный кусок, чей материал выразим в единице строки своего товара.
 *
 * Выразимость спрашивается тем же `convertibleUnits`, каким её спрашивает сервер
 * при добавлении строки: своего перечня единиц здесь не заводится. Материал куска
 * считается в единице ПАРТИИ, поэтому и строка берётся в ней же — так доля куска
 * доходит до раскладки одним числом.
 *
 * База снимка меры обязана совпадать с единицей партии, и это не придирка к
 * данным. У `prod-021` партия лежит в килограммах, а база меры — метры: снятие
 * хвата в `mockCreateShipment` переводит БЮДЖЕТ снятия в базу снимка, тогда как
 * хват на кусок поставлен без перевода, и после отгрузки на куске остаётся
 * непогашенный остаток (замер на этом дереве: 0,074074 из 1). Это остаток
 * переписи на стороне ОТГРУЗКИ (задача 05bw, ветка обрезков), он есть и до правки
 * этой задачи, и после неё. Здесь проверяется ветка обрезков в ОТМЕНЕ, поэтому
 * случай берётся тот, где посторонний перевод в сцену не вмешивается.
 */
async function offcutOffer(): Promise<OffcutOffer> {
  const rows = (await mockGetOffcuts({ search: '' }, ALL)).items
  for (const row of rows) {
    const offer = mockGetOffcutOffers(row.productId).find((o) => o.id === row.id)
    if (!offer || round2(offer.material) !== offer.material) continue
    const product = PRODUCTS_STORE.find((p) => p.id === offer.productId)
    const ownUnitId = product?.saleUomId ?? product?.warehouseUomId
    if (!product || !ownUnitId) continue
    const measure = measureForProduct(product, mockGetSettings().conversions)
    if (!convertibleUnits(measure, ownUnitId).includes(offer.batchUomId)) continue
    if (measure?.baseUomId !== offer.batchUomId) continue
    return offer
  }
  throw new Error('в сидах нет свободного куска, выразимого в единице строки своего товара')
}

describe('mockCancelShipment — хват возвращается на полку в единице ПАРТИИ', () => {
  it('100 кг prod-003: остаток вернулся к исходному, а хват строки — 0,1 т', async () => {
    emptyShelf('prod-003')
    const batch = await shelfBatch('prod-003', 1, 1500)
    expect(batch.uomId).toBe('uom-t')
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })
    expect(item.allocations.map((a) => a.batchId)).toEqual([batch.id])

    mockReserveOrder(orderId)
    expect(reservedForLineOnBatch(orderId, item.id, batch.id)).toBe(0.1)
    const shipment = mockCreateShipment(orderId, {
      lines: [{ lineId: item.id, quantity: 100 }],
    })
    // Отгрузка сняла хват в единице ПАРТИИ — его и читает отмена.
    expect(shipment.lines[0]!.heldReleased).toEqual([
      { batchId: batch.id, offcutId: null, quantity: 0.1 },
    ])
    expect(batchById(batch.id)!.quantityRemaining).toBe(0.9)

    mockCancelShipment(orderId, shipment.id)

    // Остаток партии вернулся к исходному — единица ПАРТИИ.
    expect(batchById(batch.id)!.quantityRemaining).toBe(1)
    // И хват строки на этой партии снова 0,1 т: не 100 (количество строки,
    // записанное складу как тонны) и не 0,001 (килограмм, принятый за тонну).
    expect(reservedForLineOnBatch(orderId, item.id, batch.id)).toBe(0.1)
    expect(mockGetOrder(orderId)!.items[0]!.shippedQuantity).toBe(0)

    // Обратное движение копирует проданное: количество и цена уже складские, и
    // второго перевода им не нужно.
    const sale = mockGetMovementsFor('order-shipment', shipment.id).find((m) => m.type === 'sale')!
    const back = mockGetMovementsFor('order-shipment-cancelled', shipment.id).find(
      (m) => m.type === 'return',
    )!
    expect([back.quantity, back.unitPrice]).toEqual([sale.quantity, sale.unitPrice])
    expect([back.quantity, back.unitPrice]).toEqual([0.1, 1500])
  })

  it('6 кг возвращаются шестью килограммами, а не десятью', async () => {
    // Денежное округление на складской стороне: 6 кг — это 0,006 т, и `round2`
    // поверх тонн поднимал их до 0,01 т. Четыре лишних килограмма брались ниоткуда.
    emptyShelf('prod-003')
    const batch = await shelfBatch('prod-003', 1, 1500)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 6,
      unit: 'kg',
      unitPrice: 2,
    })
    mockReserveOrder(orderId)
    expect(reservedForLineOnBatch(orderId, item.id, batch.id)).toBe(0.006)
    const shipment = mockCreateShipment(orderId, { lines: [{ lineId: item.id, quantity: 6 }] })
    expect(batchById(batch.id)!.quantityRemaining).toBe(0.994)

    mockCancelShipment(orderId, shipment.id)

    expect(batchById(batch.id)!.quantityRemaining).toBe(1)
    expect(reservedForLineOnBatch(orderId, item.id, batch.id)).toBe(0.006)
    expect(reservedOn(batch.id)).toBe(0.006)
  })

  it('1 кг возвращается, а не исчезает нулём', async () => {
    // 1 кг — это 0,001 т. `round2` записывал ноль, хват пропадал целиком, и строка
    // теряла своё место в очереди за партией, ничего об этом не сказав.
    emptyShelf('prod-003')
    const batch = await shelfBatch('prod-003', 1, 1500)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 1,
      unit: 'kg',
      unitPrice: 2,
    })
    mockReserveOrder(orderId)
    const shipment = mockCreateShipment(orderId, { lines: [{ lineId: item.id, quantity: 1 }] })
    expect(shipment.lines[0]!.heldReleased).toEqual([
      { batchId: batch.id, offcutId: null, quantity: 0.001 },
    ])

    mockCancelShipment(orderId, shipment.id)

    expect(batchById(batch.id)!.quantityRemaining).toBe(1)
    expect(reservedForLineOnBatch(orderId, item.id, batch.id)).toBe(0.001)
  })

  it('чужой заказ занял полку: обратно встаёт только действительно свободное', async () => {
    emptyShelf('prod-003')
    const batch = await shelfBatch('prod-003', 1, 1500)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 6,
      unit: 'kg',
      unitPrice: 2,
    })
    mockReserveOrder(orderId)
    const shipment = mockCreateShipment(orderId, { lines: [{ lineId: item.id, quantity: 6 }] })
    expect(batchById(batch.id)!.quantityRemaining).toBe(0.994)

    // Пока товар ехал, остаток партии забрал себе другой заказ — целиком.
    const otherId = freshOrder()
    const other = mockAddOrderItem(otherId, {
      productId: 'prod-003',
      quantity: 994,
      unit: 'kg',
      unitPrice: 2,
    })
    mockReserveOrder(otherId)
    expect(reservedForLineOnBatch(otherId, other.id, batch.id)).toBe(0.994)

    mockCancelShipment(orderId, shipment.id)

    const remaining = batchById(batch.id)!.quantityRemaining
    expect(remaining).toBe(1)
    // Вернулось ровно то, что освободило обратное движение, — 0,006 т.
    expect(reservedForLineOnBatch(orderId, item.id, batch.id)).toBe(0.006)
    // И обещано в сумме не больше, чем лежит: чужой хват 0,994 плюс свой 0,006.
    // До перевода сумма выходила 1,004 т на партии в одну тонну.
    expect(reservedOn(batch.id)).toBe(1)
    expect(reservedOn(batch.id)).toBeLessThanOrEqual(remaining)
  })
})

describe('штучный товар (множитель 1): ни одно число не изменилось', () => {
  it('зарезервировать → отгрузить → отменить: остаток, хват и движения прежние', async () => {
    const productId = pieceProduct(40)
    emptyShelf(productId)
    const batch = await shelfBatch(productId, 40, 12)
    expect(batch.uomId).toBe('uom-pcs')
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId,
      quantity: 7,
      unit: 'pcs',
      unitPrice: 20,
    })
    mockReserveOrder(orderId)
    expect(reservedForLineOnBatch(orderId, item.id, batch.id)).toBe(7)
    const shipment = mockCreateShipment(orderId, { lines: [{ lineId: item.id, quantity: 7 }] })
    expect(shipment.lines[0]!.heldReleased).toEqual([
      { batchId: batch.id, offcutId: null, quantity: 7 },
    ])
    expect(batchById(batch.id)!.quantityRemaining).toBe(33)

    mockCancelShipment(orderId, shipment.id)

    expect(batchById(batch.id)!.quantityRemaining).toBe(40)
    expect(reservedForLineOnBatch(orderId, item.id, batch.id)).toBe(7)
    expect(reservedOn(batch.id)).toBe(7)
    expect(mockGetOrder(orderId)!.items[0]!.shippedQuantity).toBe(0)
    const back = mockGetMovementsFor('order-shipment-cancelled', shipment.id)
    expect(back.map((m) => [m.type, m.quantity, m.unitPrice])).toEqual([['return', 7, 12]])
  })
})

describe('доля обрезка: ветка кусков не тронута', () => {
  it('хват на кусок встаёт обратно в прежнем виде', async () => {
    const offer = await offcutOffer()
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: offer.productId,
      quantity: offer.material,
      unit: orderLineUnit(offer.batchUomId),
      unitPrice: 100,
      offcutIds: [offer.id],
    })
    expect(item.allocations.map((a) => a.offcutId)).toEqual([offer.id])

    mockReserveOrder(orderId)
    // Хват на кусок ставится без перевода — его материал уже в единице партии.
    expect(reservedForLineOnOffcut(orderId, item.id, offer.id)).toBe(offer.material)
    const shipment = mockCreateShipment(orderId, {
      lines: [{ lineId: item.id, quantity: offer.material }],
    })
    expect((await mockGetOffcut(offer.id)).status).toBe('sold')
    expect(reservedForLineOnOffcut(orderId, item.id, offer.id)).toBe(0)

    mockCancelShipment(orderId, shipment.id)

    expect((await mockGetOffcut(offer.id)).status).toBe('available')
    // То же число, что стояло до отгрузки: ветка кусков переводом не тронута.
    expect(reservedForLineOnOffcut(orderId, item.id, offer.id)).toBe(offer.material)
    expect(reservedOnOffcut(offer.id)).toBe(offer.material)
    expect(mockGetOrder(orderId)!.items[0]!.shippedQuantity).toBe(0)
  })
})
