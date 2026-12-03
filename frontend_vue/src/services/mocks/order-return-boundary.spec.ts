import { describe, it, expect } from 'vitest'
import {
  mockAddOrderItem,
  mockCreateOrder,
  mockCreateReturn,
  mockCreateShipment,
  mockGetOrder,
  mockPlanReturn,
} from './orders'
import { mockGetClients } from './clients'
import { batchById, batchesForProduct, mockCreateBatch, mockGetMovementsFor } from './warehouse'
import { STORE as PRODUCTS_STORE } from './products'
import { round2 } from '@/domain/orderPricing'

/**
 * Задача 5 плана `metal-trader-stage1-plan.md`, решение Р4, сторона ВОЗВРАТА клиента.
 *
 * Правило то же, что у отгрузки, удержаний и отмены отгрузки: количество строки,
 * её раскладка, `item.returnedQuantity` и количество в запросе возврата — в единице
 * СТРОКИ; ступеньки лестницы возврата, `restored[].quantity`, остаток партии и
 * движения склада (`return`, `write-off`) — в единице ПАРТИИ. Переход — только парой
 * `batchQuantityInLineUnit` / `lineQuantityInBatchUnit` из `services/orderLines.ts`.
 *
 * Что ломалось, пока бюджет возврата не переводился: ступеньки лестницы строятся из
 * движений `sale`, то есть выражены в единице ПАРТИИ (это сделала задача 05bw), а
 * `left` брался прямо из запроса — единица СТРОКИ. Для `prod-003` (склад — тонны,
 * продажа — килограммы) возврат 100 кг искал на лестнице сто ТОНН: либо не находил
 * ступеньки и отказывал `RETURN_BATCH_NOT_FOUND`, либо клал на партию в тысячу раз
 * больше того, что уезжало.
 *
 * Проверки сняты по ответу склада и по движениям, а не по полям строки: поля строки
 * граница не переводит и переводить не должна.
 *
 * `prod-003` — единственный товар сида, у которого единицы склада и продажи
 * различаются; у остальных множитель 1, поэтому штучный случай ниже сторожит не
 * перевод, а его ОТСУТСТВИЕ.
 */

function freshOrder(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

let seq = 0

/**
 * Своя партия под случай — тем же приёмом, что в `order-shipment-boundary.spec.ts`
 * и `order-cancel-shipment-boundary.spec.ts`. Единица партии копируется у соседней
 * партии товара: она свойство товара, а не выдуманное тестом число. Дата поступления
 * уходит на год назад с каждым вызовом, поэтому FIFO берёт свежесозданную, а не
 * недоиспользованную партию предыдущего случая.
 */
async function shelfBatch(productId: string, quantity: number, unitPrice: number) {
  seq += 1
  const sample = batchesForProduct(productId)[0]
  if (!sample) throw new Error(`у товара ${productId} нет ни одной партии — нечего копировать`)
  return mockCreateBatch({
    productId,
    batchNumber: `TEST-RET-BOUND-${seq}`,
    lotCode: `TEST-RET-BOUND-LOT-${seq}`,
    quantity,
    uomId: sample.uomId,
    unitPrice,
    receivedAt: new Date(Date.UTC(1900 - seq, 0, 1)).toISOString(),
  })
}

/**
 * Обнуляет остатки всех партий товара: иначе FIFO добирает строку с сидовой полки,
 * раскладка перестаёт быть одной долей, и утверждения ниже проверяли бы чужой
 * остаток. Восстановления нет намеренно — каждый случай заводит свою партию заново.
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

/** Движения одного вида по этому возврату — то, чем склад отвечает на запись. */
function movementsOf(returnId: string, type: string) {
  return mockGetMovementsFor('order-return', returnId)
    .concat(mockGetMovementsFor('order-return-writeoff', returnId))
    .filter((m) => m.type === type)
}

describe('mockCreateReturn — граница строки и партии на возврате', () => {
  it('100 кг prod-003 возвращаются как 0,1 т: движение складское, строка — строчная', async () => {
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

    const shipment = mockCreateShipment(orderId, { lines: [{ lineId: item.id, quantity: 100 }] })
    expect(batchById(batch.id)!.quantityRemaining).toBe(0.9)

    const planned = mockPlanReturn(orderId).find((l) => l.lineId === item.id)!
    // План возврата — о строке заказа: 100 кг, а не 0,1 т.
    expect([planned.unit, planned.shipped, planned.returnable]).toEqual(['kg', 100, 100])

    const ret = mockCreateReturn(orderId, {
      lines: [{ lineId: item.id, quantity: 100, condition: 'good', compensated: false }],
      reason: 'Full return of a tonne-stored product',
    })

    // Полка вернулась ровно к исходному — не к 101 т и не к 0,9001 т.
    expect(batchById(batch.id)!.quantityRemaining).toBe(1)

    const returns = movementsOf(ret.id, 'return')
    expect(returns).toHaveLength(1)
    expect(returns[0]!.batchId).toBe(batch.id)
    // Движение — единица ПАРТИИ: 0,1, а не количество строки 100.
    expect(returns[0]!.quantity).toBe(0.1)
    // Цена ступеньки не переводится второй раз: товар ушёл по 1500 €/т.
    expect(returns[0]!.unitPrice).toBe(1500)
    // `restored` — складской факт того же рода, что `heldReleased`: единица ПАРТИИ.
    expect(ret.lines[0]!.restored).toEqual([{ batchId: batch.id, offcutId: null, quantity: 0.1 }])
    // А строка возврата и счётчик строки — в единице СТРОКИ.
    expect(ret.lines[0]!.quantity).toBe(100)
    expect(mockGetOrder(orderId).items.find((i) => i.id === item.id)!.returnedQuantity).toBe(100)

    const sales = mockGetMovementsFor('order-shipment', shipment.id).filter(
      (m) => m.type === 'sale',
    )
    expect(sales).toHaveLength(1)
    // Деньги движения возврата совпадают до цента с деньгами отменяемой продажи:
    // количество переведено, цена оставлена той, по которой товар ушёл.
    expect(round2(returns[0]!.quantity * returns[0]!.unitPrice)).toBe(
      round2(sales[0]!.quantity * sales[0]!.unitPrice),
    )
    expect(round2(returns[0]!.quantity * returns[0]!.unitPrice)).toBe(150)
  })

  it('два возврата по 50 кг подряд не удваивают приход на партию', async () => {
    emptyShelf('prod-003')
    const batch = await shelfBatch('prod-003', 1, 1500)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })
    mockCreateShipment(orderId, { lines: [{ lineId: item.id, quantity: 100 }] })
    expect(batchById(batch.id)!.quantityRemaining).toBe(0.9)

    const first = mockCreateReturn(orderId, {
      lines: [{ lineId: item.id, quantity: 50, condition: 'good', compensated: false }],
      reason: 'Half came back',
    })
    expect(first.lines[0]!.restored).toEqual([
      { batchId: batch.id, offcutId: null, quantity: 0.05 },
    ])
    expect(batchById(batch.id)!.quantityRemaining).toBe(0.95)
    // Вторая лестница не предлагает того, что забрал первый возврат: вернуть можно
    // ещё 50 кг, не 100.
    expect(mockPlanReturn(orderId).find((l) => l.lineId === item.id)!.returnable).toBe(50)

    const second = mockCreateReturn(orderId, {
      lines: [{ lineId: item.id, quantity: 50, condition: 'good', compensated: false }],
      reason: 'The rest came back',
    })
    expect(second.lines[0]!.restored).toEqual([
      { batchId: batch.id, offcutId: null, quantity: 0.05 },
    ])
    // Остаток вернулся к исходному ровно один раз — не 1,05 т и не 1,9 т.
    expect(batchById(batch.id)!.quantityRemaining).toBe(1)
    expect(mockGetOrder(orderId).items.find((i) => i.id === item.id)!.returnedQuantity).toBe(100)
    // И больше возвращать нечего: строка в списке возвратов не появляется.
    expect(mockPlanReturn(orderId).find((l) => l.lineId === item.id)).toBeUndefined()

    // Третий возврат отказывают по строчному счёту, а не по складскому.
    expect(() =>
      mockCreateReturn(orderId, {
        lines: [{ lineId: item.id, quantity: 1, condition: 'good', compensated: false }],
        reason: 'Once more',
      }),
    ).toThrow('RETURN_EXCEEDS_SHIPPED')
  })

  it('99 кг, потом 1 кг: остаток ступеньки не стирается денежным округлением', async () => {
    // Складская сторона округляется `roundQuantity` (шесть знаков), а не `round2`:
    // один килограмм товара, который лежит в тоннах, — это 0,001, то есть ноль
    // копеек и не ноль металла. Случай ловит обе стороны сразу: остаток ступеньки
    // лестницы после первого возврата и бюджет второго.
    emptyShelf('prod-003')
    const batch = await shelfBatch('prod-003', 1, 1500)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })
    mockCreateShipment(orderId, { lines: [{ lineId: item.id, quantity: 100 }] })

    const bulk = mockCreateReturn(orderId, {
      lines: [{ lineId: item.id, quantity: 99, condition: 'good', compensated: false }],
      reason: 'Almost everything came back',
    })
    expect(bulk.lines[0]!.restored).toEqual([
      { batchId: batch.id, offcutId: null, quantity: 0.099 },
    ])
    expect(batchById(batch.id)!.quantityRemaining).toBe(0.999)

    const last = mockCreateReturn(orderId, {
      lines: [{ lineId: item.id, quantity: 1, condition: 'good', compensated: false }],
      reason: 'And the last kilogram',
    })
    // Ступенька не исчезла и не отдала больше, чем на ней осталось.
    expect(last.lines[0]!.restored).toEqual([
      { batchId: batch.id, offcutId: null, quantity: 0.001 },
    ])
    expect(movementsOf(last.id, 'return').map((m) => m.quantity)).toEqual([0.001])
    expect(batchById(batch.id)!.quantityRemaining).toBe(1)
    expect(mockGetOrder(orderId).items.find((i) => i.id === item.id)!.returnedQuantity).toBe(100)
  })

  it('брак: write-off несёт то же складское количество, и полка не меняется', async () => {
    emptyShelf('prod-003')
    const batch = await shelfBatch('prod-003', 1, 1500)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })
    mockCreateShipment(orderId, { lines: [{ lineId: item.id, quantity: 100 }] })
    const before = batchById(batch.id)!.quantityRemaining
    expect(before).toBe(0.9)

    const ret = mockCreateReturn(orderId, {
      lines: [{ lineId: item.id, quantity: 100, condition: 'defective', compensated: false }],
      reason: 'Arrived bent',
    })

    const returns = movementsOf(ret.id, 'return')
    const writeOffs = movementsOf(ret.id, 'write-off')
    expect(returns).toHaveLength(1)
    expect(writeOffs).toHaveLength(1)
    // Списание брака — то же складское число, что приход, и та же цена.
    expect([writeOffs[0]!.quantity, writeOffs[0]!.unitPrice]).toEqual([0.1, 1500])
    expect(writeOffs[0]!.quantity).toBe(returns[0]!.quantity)
    expect(writeOffs[0]!.batchId).toBe(batch.id)
    // Пара движений гасит сама себя: брак не оседает на полке и не уводит её в минус.
    expect(batchById(batch.id)!.quantityRemaining).toBe(before)
    // Но строка всё равно знает, что товар вернулся — в единице СТРОКИ.
    expect(mockGetOrder(orderId).items.find((i) => i.id === item.id)!.returnedQuantity).toBe(100)
  })
})

describe('штучный товар (множитель 1): ни одно число не изменилось', () => {
  it('отгрузить → вернуть: остаток, движения и счётчик строки прежние', async () => {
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
    expect(item.allocations.map((a) => a.batchId)).toEqual([batch.id])

    mockCreateShipment(orderId, { lines: [{ lineId: item.id, quantity: 7 }] })
    expect(batchById(batch.id)!.quantityRemaining).toBe(33)

    const ret = mockCreateReturn(orderId, {
      lines: [{ lineId: item.id, quantity: 7, condition: 'good', compensated: false }],
      reason: 'Wrong profile delivered',
    })

    expect(batchById(batch.id)!.quantityRemaining).toBe(40)
    expect(movementsOf(ret.id, 'return').map((m) => [m.quantity, m.unitPrice])).toEqual([[7, 12]])
    expect(ret.lines[0]!.restored).toEqual([{ batchId: batch.id, offcutId: null, quantity: 7 }])
    expect(ret.lines[0]!.quantity).toBe(7)
    expect(mockGetOrder(orderId).items.find((i) => i.id === item.id)!.returnedQuantity).toBe(7)
  })
})
