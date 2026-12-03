import { describe, it, expect } from 'vitest'
import { mockAddOrderItem, mockCreateOrder, mockGetOrder } from './orders'
import { mockGetClients } from './clients'
import { mockGetSettings } from './settings'
import { measureForProduct } from '@/services/orderLines'

/**
 * Р3: строка заказа запоминает меру своего товара в момент создания.
 *
 * Проверяется НЕ «поле непустое»: у меры спрашивают количество в другой единице,
 * и утверждается именно то, ради чего снимок заводился — за что названы
 * коэффициенты и в какой единице они выражены.
 */
function freshOrderId(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

describe('the measure a new line takes from its product (Р3)', () => {
  it('snapshots the stock unit as the base, with kilograms as a thousandth of a tonne', () => {
    // prod-003 хранится в тоннах и продаётся в килограммах: коэффициент товара
    // склад→продажа 1000 — это и есть ребро «тонна → килограмм» внутри графа,
    // а не отдельная ветка рядом с ним.
    const orderId = freshOrderId()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 100,
    })

    const measure = item.measure
    expect(measure).not.toBeNull()
    expect(measure!.baseUomId).toBe('uom-t')
    expect(measure!.perBase['uom-t']).toBe(1)
    expect(measure!.perBase['uom-kg']).toBe(1000)
    expect(measure!.source).toBe('product')

    // И это записано, а не только подсчитано на вылете: карточка читает ту же меру.
    expect(mockGetOrder(orderId)!.items[0]!.measure).toEqual(measure)
  })

  it('is a snapshot of the product, not of the unit the client sent', () => {
    // Один товар, две строки, разные единицы: мера описывает товар, поэтому у
    // обеих строк она одна. Иначе смена единицы переписывала бы снимок, а он —
    // то, что делает прошлую отгрузку объяснимой.
    const orderId = freshOrderId()
    const inMetres = mockAddOrderItem(orderId, {
      productId: 'prod-004',
      quantity: 12,
      unit: 'm',
      unitPrice: 100,
    })
    const inPieces = mockAddOrderItem(orderId, {
      productId: 'prod-004',
      quantity: 2,
      unit: 'pcs',
      unitPrice: 100,
    })

    expect(inMetres.measure).not.toBeNull()
    expect(inPieces.measure).toEqual(inMetres.measure)
  })

  it('is null when there is nothing to convert — not zero and not an empty object', () => {
    // Граница названа прямо: у товара нет складской единицы — переводить нечего.
    // Ноль читался бы как «ничего не осталось», пустой объект — как мера без
    // единиц; оба ответа означают другое.
    const measure = measureForProduct(
      {
        warehouseUomId: null,
        saleUomId: 'uom-kg',
        warehouseToSaleFactor: null,
        weightPerWarehouseUnitKg: null,
      },
      mockGetSettings().conversions,
    )
    expect(measure).toBeNull()
    expect(measure).not.toEqual({})
  })
})
