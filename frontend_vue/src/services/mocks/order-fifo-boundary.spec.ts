import { describe, it, expect } from 'vitest'
import { mockAddOrderItem, mockCreateOrder, mockGetOrder } from './orders'
import { mockGetClients } from './clients'
import { batchesForProduct, mockCreateBatch } from './warehouse'

/**
 * Задача 5б плана `metal-trader-stage1-plan.md`, решение Р4: единственная
 * граница «строка заказа ↔ партия» прошла через `coverFromStock`.
 *
 * Проверяется не «сумма не ноль», а то, ради чего граница заведена: количество
 * и цена доли выражены в единице СТРОКИ, а не в единице партии. Товар `prod-003`
 * — единственный в сиде, у которого эти единицы разные: хранится в тоннах,
 * продаётся в килограммах. У остальных 113 товаров множитель 1, и на них дефект
 * невидим ни одним числом.
 *
 * До правки FIFO клал 0,1 (тонны) в раскладку строки, где количество считается
 * в килограммах: строка на 100 кг оказывалась покрыта одной десятой, недостача
 * объявлялась на 99,9, а себестоимость строки выходила в тысячу раз больше
 * правды. Ожидание здесь — 100, а не 0,1.
 */

function freshOrder(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

let seq = 0
/**
 * Своя партия под тест — тем же приёмом, что в `order-batch-picks.spec.ts`.
 *
 * Единица партии копируется у товара: она — свойство товара, а не выдуманное
 * тестом число. Партия свежая и с датой поступления раньше сидовых, поэтому
 * FIFO берёт её первой и залезать в чужую полку тесту не приходится.
 */
async function freshBatch(
  productId: string,
  quantity: number,
  unitPrice: number,
  receivedAt?: string,
) {
  seq += 1
  const sample = batchesForProduct(productId)[0]
  if (!sample) throw new Error(`у товара ${productId} нет ни одной партии — нечего копировать`)
  return mockCreateBatch({
    productId,
    batchNumber: `TEST-FIFO-BOUND-${seq}`,
    lotCode: `TEST-FIFO-BOUND-LOT-${seq}`,
    quantity,
    uomId: sample.uomId,
    unitPrice,
    receivedAt: receivedAt ?? new Date().toISOString(),
  })
}

describe('coverFromStock — граница строки и партии', () => {
  it('партия в тоннах покрывает строку в килограммах: 1 т → 100 кг, а не 0,1', async () => {
    // Цена партии за тонну выбрана так, чтобы «делить на 1000» и «умножать на
    // 1000» давали заведомо разные числа и подмена направления была видна
    // сразу: 1500/1000 = 1,5 — представимое в double значение, поэтому
    // сравнение с ним не зависит от округления.
    // Цена партии задаётся при её создании, а не дописывается в возвращённый
    // объект: «создали и подкрутили» сработало бы только потому, что
    // `mockCreateBatch` вернул ссылку на элемент хранилища. Тест, опирающийся
    // на это, перестал бы проверять перевод цены в тот день, когда мок начнёт
    // отдавать копию, как это уже делают чтения.
    //
    // Вопрос здесь о том, как цена ПЕРЕВОДИТСЯ, а не откуда она взялась.
    const pricePerTonne = 1500
    const batch = await freshBatch('prod-003', 1, pricePerTonne, '1900-01-01T00:00:00Z')

    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 2,
    })

    // Строка покрыта ИМЕННО этой партией: спрашивать надо 0,1 т, а не 100.
    expect(item.allocations).toHaveLength(1)
    expect(item.allocations[0]!.batchId).toBe(batch.id)
    // Количество доли — в КИЛОГРАММАХ строки, а не в тоннах партии.
    expect(item.allocations[0]!.quantity).toBe(100)
    // Цена доли — за килограмм строки, а не за тонну партии.
    expect(item.allocations[0]!.unitCost).toBe(pricePerTonne / 1000)
    // Себестоимость строки считается на тех же числах: 100 кг × цена/кг.
    expect(item.unitCost).toBe(pricePerTonne / 1000)
    // Недостачи нет: покрытие равно количеству строки, а не одной десятой её.
    expect(item.costSource).toBe('stock')
    // И это ЗАПИСАНО, а не подсчитано на вылете.
    expect(mockGetOrder(orderId)!.items[0]!.allocations[0]!.quantity).toBe(100)
  })
})
