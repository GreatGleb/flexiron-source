import { describe, it, expect } from 'vitest'
import { mockAddOrderItem, mockCreateOrder, mockGetOrder, mockUpdateOrderItem } from './orders'
import { mockGetClients } from './clients'
import { batchesForProduct, mockCreateBatch } from './warehouse'
import { STORE as PRODUCTS_STORE } from './products'
import { round2 } from '@/domain/orderPricing'
import type { OrderLineAllocation } from '@/types/order'

/**
 * Задача 5 плана `metal-trader-stage1-plan.md`, звено 5б, решение Р4 — ЛЕСТНИЦА
 * ДОБОРА (`topUpLadder`, поле ответа `costTopUp`).
 *
 * Правило то же, что у покрытия, удержаний, отгрузки и возврата: раскладка строки
 * и её ступеньки — в единице СТРОКИ; остатки партий, заявка, переданная FIFO, и
 * движения склада — в единице ПАРТИИ. Переход — только парой границы
 * (`claimsInBatchUnits` на входе, `fifoShareInLineUnit` на выходе) из
 * `services/orderLines.ts`.
 *
 * Что ломалось до правки. Лестница отдавала ступеньки прямо из ответа FIFO, то
 * есть в единице ПАРТИИ, а потребитель — `settleCostAfterQuantity` — сравнивает
 * `next.quantity` с нехваткой, посчитанной из `line.quantity`, то есть ждёт
 * единицу СТРОКИ. Для товара со складом в тоннах и продажей в килограммах
 * карточка обещала админу тысячную долю того, что склад на самом деле даст, и по
 * цене за тонну вместо цены за килограмм. Вторая половина дефекта — заявка
 * строки: `claimedByLine` считает по раскладке (единица строки), а FIFO вычитает
 * её из остатка партии, поэтому строка на 100 кг заявляла сто ТОНН, и партия, на
 * которой она стоит, выпадала из лестницы целиком.
 *
 * Товар под случаи отбирается по ПРИЗНАКУ — складская единица ≠ единица продажи
 * и коэффициент ≠ 1, — а не по имени: товар, у которого единицы сравняются,
 * обязан выпасть из выборки сам.
 */

function freshOrder(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

/**
 * Товар, у которого складская единица и единица продажи РАЗНЫЕ и коэффициент не
 * единица, а партии лежат в складской единице. Именно на таком товаре перевод
 * видно числом; у товара с множителем 1 дефект невидим ни одной цифрой.
 */
function convertingProduct(): { productId: string; warehouseUomId: string; factor: number } {
  for (const product of PRODUCTS_STORE) {
    const { warehouseUomId, saleUomId, warehouseToSaleFactor } = product
    if (warehouseUomId === null || saleUomId === null) continue
    if (warehouseUomId === saleUomId) continue
    if (warehouseToSaleFactor === null || warehouseToSaleFactor === 1) continue
    const shelf = batchesForProduct(product.id)
    if (shelf.length === 0 || shelf[0]!.uomId !== warehouseUomId) continue
    return { productId: product.id, warehouseUomId, factor: warehouseToSaleFactor }
  }
  throw new Error('в сидах нет товара, у которого склад и продажа различаются коэффициентом')
}

/**
 * Товар, у которого и склад, и продажа, и партии — штуки: множитель 1, перевода
 * нет. Признак берётся у товара и у его полки, а не из списка id — тем же
 * приёмом, что в `order-return-boundary.spec.ts`.
 */
function pieceProduct(): string {
  for (const product of PRODUCTS_STORE) {
    if (product.warehouseUomId !== 'uom-pcs' || product.saleUomId !== 'uom-pcs') continue
    const shelf = batchesForProduct(product.id)
    if (shelf.length === 0 || shelf[0]!.uomId !== 'uom-pcs') continue
    return product.id
  }
  throw new Error('в сидах нет товара, у которого и склад, и продажа — штуки')
}

let seq = 0

/**
 * Своя партия под случай. Единица копируется у соседней партии товара: она
 * свойство товара, а не выдуманное тестом число. Дата поступления задаётся явно,
 * потому что порядок ступенек лестницы — это и есть порядок FIFO.
 */
async function shelfBatch(
  productId: string,
  quantity: number,
  unitPrice: number,
  receivedAt: string,
) {
  seq += 1
  const sample = batchesForProduct(productId)[0]
  if (!sample) throw new Error(`у товара ${productId} нет ни одной партии — нечего копировать`)
  return mockCreateBatch({
    productId,
    batchNumber: `TEST-LADDER-${seq}`,
    lotCode: `TEST-LADDER-LOT-${seq}`,
    quantity,
    uomId: sample.uomId,
    unitPrice,
    receivedAt,
  })
}

/**
 * Обнуляет полку товара: иначе сидовые партии попадают в лестницу, и утверждения
 * ниже проверяли бы чужой остаток, а не перевод.
 */
function emptyShelf(productId: string): void {
  for (const batch of batchesForProduct(productId)) batch.quantityRemaining = 0
}

/** Лестница строки из ответа заказа — то самое поле `costTopUp`. */
function ladderOf(orderId: string, lineId: string): OrderLineAllocation[] {
  const ladder = mockGetOrder(orderId).costTopUp?.[lineId]
  if (!ladder) throw new Error(`у строки ${lineId} нет лестницы добора в ответе заказа`)
  return ladder
}

/** Раскладка строки по партиям: batchId → количество, в единице СТРОКИ. */
function allocatedByBatch(orderId: string, lineId: string): Map<string, number> {
  const line = mockGetOrder(orderId).items.find((i) => i.id === lineId)!
  const out = new Map<string, number>()
  for (const a of line.allocations) {
    if (a.batchId) out.set(a.batchId, round2((out.get(a.batchId) ?? 0) + a.quantity))
  }
  return out
}

describe('topUpLadder — граница строки и партии на лестнице добора', () => {
  it('ступенька выражена в единице СТРОКИ: 1 т полки → 1000 кг по цене за килограмм', async () => {
    const { productId, warehouseUomId, factor } = convertingProduct()
    emptyShelf(productId)
    // Партия, с которой строка уже снялась, — она же первая ступенька лестницы.
    const standing = await shelfBatch(productId, 2, 1200, '1900-01-01T00:00:00Z')
    // И свободная партия ровно в одну складскую единицу — про неё случай.
    const pricePerWarehouseUnit = 1500
    const free = await shelfBatch(productId, 1, pricePerWarehouseUnit, '1901-01-01T00:00:00Z')
    expect([standing.uomId, free.uomId]).toEqual([warehouseUomId, warehouseUomId])

    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId,
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })
    expect(item.allocations.map((a) => a.batchId)).toEqual([standing.id])

    const ladder = ladderOf(orderId, item.id)
    const rung = ladder.find((a) => a.batchId === free.id)!
    // Количество ступеньки — в килограммах строки, а не в тоннах партии: одна
    // складская единица это `factor` единиц продажи.
    expect(rung.quantity).toBe(1 * factor)
    expect(rung.quantity).toBe(1000)
    // Цена ступеньки — за килограмм строки: цена партии за тонну ÷ 1000.
    expect(rung.unitCost).toBe(pricePerWarehouseUnit / factor)
    expect(rung.unitCost).toBe(1.5)
    // Деньги не изменились от перевода: 1000 × 1,5 — это те же 1 × 1500, до цента.
    expect(round2(rung.quantity * rung.unitCost)).toBe(round2(1 * pricePerWarehouseUnit))
    expect(round2(rung.quantity * rung.unitCost)).toBe(1500)
  })

  it('своё не предлагается дважды: по своей партии ступенька — остаток минус заявка строки', async () => {
    const { productId, factor } = convertingProduct()
    emptyShelf(productId)
    const standing = await shelfBatch(productId, 2, 1200, '1900-02-01T00:00:00Z')
    await shelfBatch(productId, 1, 1500, '1901-02-01T00:00:00Z')

    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId,
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })
    expect(item.allocations.map((a) => [a.batchId, a.quantity])).toEqual([[standing.id, 100]])

    const ladder = ladderOf(orderId, item.id)
    // Партия, на которой строка уже стоит, с лестницы не пропадает: предложить
    // она может меньше, чем лежит, но не ничего.
    expect(ladder.map((a) => a.batchId)).toContain(standing.id)
    const rung = ladder.find((a) => a.batchId === standing.id)!
    // Партия 2 т = 2000 кг, строка держит на ней 100 кг — значит предложить она
    // может 1900, и ни килограммом больше.
    expect(rung.quantity).toBe(2 * factor - 100)
    expect(rung.quantity).toBe(1900)
    // Это и есть сторож перевода `claimed`: нетронутая заявка в 100 «тонн»
    // вычла бы из двухтонной партии сто тонн и убрала бы ступеньку вовсе.
    expect(rung.quantity).toBeLessThan(2 * factor)
    expect(rung.unitCost).toBe(1200 / factor)
  })

  it('обещание лестницы совпадает с тем, что сервер кладёт в раскладку при росте строки', async () => {
    const { productId } = convertingProduct()
    emptyShelf(productId)
    const first = await shelfBatch(productId, 2, 1200, '1900-03-01T00:00:00Z')
    const second = await shelfBatch(productId, 1, 1500, '1901-03-01T00:00:00Z')

    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId,
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })

    const ladder = ladderOf(orderId, item.id)
    expect(ladder.map((a) => a.batchId)).toEqual([first.id, second.id])
    const before = allocatedByBatch(orderId, item.id)

    // Снимаем с головы лестницы ровно так, как это делает `settleCostAfterQuantity`
    // в карточке: `take = min(missing, rung.quantity)`, пока нехватка не закрыта.
    const grown = 2200
    let missing = round2(grown - 100)
    const promised = new Map<string, { quantity: number; unitCost: number }>()
    for (const rung of ladder) {
      if (missing <= 0) break
      const take = Math.min(missing, rung.quantity)
      const seen = promised.get(rung.batchId!)
      promised.set(rung.batchId!, {
        quantity: round2((seen?.quantity ?? 0) + take),
        unitCost: rung.unitCost,
      })
      missing = round2(missing - take)
    }
    expect(missing).toBe(0)
    // Лестница обещает 1900 кг с первой партии и 200 со второй — в единице строки.
    expect([...promised].map(([id, p]) => [id, p.quantity, p.unitCost])).toEqual([
      [first.id, 1900, 1.2],
      [second.id, 200, 1.5],
    ])

    mockUpdateOrderItem(orderId, item.id, { quantity: grown })
    const after = allocatedByBatch(orderId, item.id)

    // Те же партии, те же количества: разница раскладки — это обещание лестницы.
    const added = new Map<string, number>()
    for (const [batchId, quantity] of after) {
      const delta = round2(quantity - (before.get(batchId) ?? 0))
      if (delta !== 0) added.set(batchId, delta)
    }
    expect([...added]).toEqual([...promised].map(([id, p]) => [id, p.quantity]))

    // И те же `unitCost` — в полной точности, а не «примерно столько же».
    const stored = mockGetOrder(orderId).items.find((i) => i.id === item.id)!
    for (const [batchId, promise] of promised) {
      const share = stored.allocations.find((a) => a.batchId === batchId)!
      expect(share.unitCost).toBe(promise.unitCost)
    }
    // Строка покрыта целиком и стоит ровно взвешенное по этим долям.
    expect(round2(stored.allocations.reduce((sum, a) => sum + a.quantity, 0))).toBe(grown)
    expect(stored.costSource).toBe('stock')
    const spent = stored.allocations.reduce((sum, a) => sum + a.quantity * a.unitCost, 0)
    expect(round2(stored.unitCost * grown)).toBe(round2(spent))
  })
})

describe('товар с совпадающими единицами (множитель 1): ни одно число не изменилось', () => {
  it('лестница штучного товара — те же штуки, что лежат на полке', async () => {
    const productId = pieceProduct()
    emptyShelf(productId)
    const standing = await shelfBatch(productId, 40, 12, '1900-04-01T00:00:00Z')
    const free = await shelfBatch(productId, 25, 15, '1901-04-01T00:00:00Z')
    expect([standing.uomId, free.uomId]).toEqual(['uom-pcs', 'uom-pcs'])

    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId,
      quantity: 7,
      unit: 'pcs',
      unitPrice: 20,
    })
    expect(item.allocations.map((a) => [a.batchId, a.quantity])).toEqual([[standing.id, 7]])

    const ladder = ladderOf(orderId, item.id)
    // Остаток своей партии за вычетом собственных семи штук, затем вся вторая —
    // и цены те же, что у партий: переводить тут нечего.
    expect(ladder.map((a) => [a.batchId, a.quantity, a.unitCost])).toEqual([
      [standing.id, 33, 12],
      [free.id, 25, 15],
    ])
  })
})
