/**
 * Засеянные строки заказов меряют деньги в той же единице, в какой меряют товар.
 *
 * Шесть товаров каталога несут собственную единицу ЦЕНЫ (`priceUomId`): арматура
 * названа за тонну, лист — за килограмм. Строка заказа держит деньги за ОДНУ свою
 * единицу (Р1), и перевод между этими двумя мирами делает `priceIn` домена на снимке
 * меры товара. Пока сид клал каталожное число в строку как есть, демо показывало
 * 6 660,97 «за метр» при себестоимости 47,37 — наценку в тридцать восемь тысяч
 * процентов, и ровно в том месте, которое существует, чтобы объяснять деньги.
 *
 * Проверяется по ВСЕМ заказам мока, а не на примере: один заказ ничего не говорит о
 * генераторе, а дефект сюда и приходил генератором.
 *
 * Чем проверяется цена строки — хранимым числом, а не показанным. Показанное
 * (`item.unitPrice`) домен округляет до четвёртого знака и вычитает из него скидку:
 * у арматуры четвёртый знак — это 0,06 € на тонне, то есть грубее порога, который
 * требует приёмка. Хранится цена в `manualUnitPrice`, а у строки, которой цену
 * назвали руками, каталожное число переживает правку в `marginPercent` — и это не
 * вторая формула, а `rawBasePrice` домена, прочитанная здесь по полям ответа
 * (функция домена не экспортирована, а `calcLine` отдаёт её уже округлённой).
 */
import { describe, it, expect } from 'vitest'
import { STORE as PRODUCTS_STORE } from './products'
import { mockGetSettings } from './settings'
import { mockGetOrders, mockGetOrder } from './orders'
import { measureForProduct, toPricingLine } from '@/services/orderLines'
import { priceIn } from '@/domain/measure'
import { uomIdFromOrderLineUnit } from '@/domain/uom'
import type { Order, OrderItem } from '@/types/order'
import type { Product } from '@/types/product'

/** Все заказы мока целиком — по ним и только по ним судят утверждения ниже. */
function allOrders(): Order[] {
  const page = mockGetOrders(
    {
      search: '',
      status: 'all',
      clientId: null,
      dateFrom: '',
      dateTo: '',
      sortBy: null,
      sortDir: 'asc',
    },
    { page: 1, pageSize: 1000 },
  )
  return page.items.map((row) => mockGetOrder(row.id))
}

/** Товарные строки всех заказов вместе с товаром каталога, если он там есть. */
function productLines(): { order: Order; item: OrderItem; product: Product | undefined }[] {
  const out: { order: Order; item: OrderItem; product: Product | undefined }[] = []
  for (const order of allOrders()) {
    for (const item of order.items) {
      if (!item.productId) continue
      out.push({ order, item, product: PRODUCTS_STORE.find((p) => p.id === item.productId) })
    }
  }
  return out
}

/**
 * Цена строки ДО скидки и без округления — то самое число, которое положил сид.
 *
 * Та же развилка, что у `rawBasePrice` домена: пока цена следует себестоимости,
 * хранимое число и есть цена; как только её назвали руками, домен переписывает
 * хранимое поле назначенной ценой, а засеянная остаётся записанной в марже.
 */
function seededLinePrice(item: OrderItem): number {
  const line = toPricingLine(item)
  if (line.priceFollowsCost && line.manualUnitPrice !== null) return line.manualUnitPrice
  return item.unitCost * (1 + item.marginPercent / 100)
}

describe('засеянные строки: цена в единице строки, якорь — в единице цены товара', () => {
  it('переведённая обратно цена строки совпадает с каталожной до четвёртого знака', () => {
    const checked: string[] = []
    const products = new Set<string>()
    const bad: string[] = []

    for (const { order, item, product } of productLines()) {
      if (!product || product.priceUomId == null || product.price == null) continue
      const back = priceIn(
        seededLinePrice(item),
        uomIdFromOrderLineUnit(item.unit),
        product.priceUomId,
        item.measure,
      )
      checked.push(`${order.id}/${item.id}`)
      products.add(product.id)
      if (back === null || Math.abs(back - product.price) > 1e-4) {
        bad.push(
          `${order.id}/${item.id} ${product.id}: ${seededLinePrice(item)} за ${item.unit} → ${back} ` +
            `за ${product.priceUomId}, в каталоге ${product.price}`,
        )
      }
    }

    // Утверждение об отсутствии доказывает что-то только там, где присутствие было
    // возможно: без этих двух строк спека осталась бы зелёной и на пустом моке, и на
    // моке, из которого единицу цены вырезали целиком.
    expect(checked.length, 'засеянных строк с собственной единицей цены').toBeGreaterThan(5)
    expect(products.size, 'разных товаров среди них').toBeGreaterThanOrEqual(4)
    expect(bad, bad.join('\n')).toEqual([])
  })

  it('мера товара известна каждой такой строке — иначе переводить было бы нечем', () => {
    const conversions = mockGetSettings().conversions
    const missing: string[] = []
    for (const { order, item, product } of productLines()) {
      if (!product || product.priceUomId == null) continue
      if (item.measure === null)
        missing.push(`${order.id}/${item.id} ${product.id}: снимка меры нет`)
      // Снимок строки — тот же, что отдаёт `measureForProduct` товару: сид не вправе
      // снять строке меру, отличную от меры её товара.
      const own = measureForProduct(product, conversions)
      if (item.measure !== null && own !== null) {
        const lineUom = uomIdFromOrderLineUnit(item.unit)
        if (item.measure.perBase[lineUom] === undefined) {
          missing.push(`${order.id}/${item.id} ${product.id}: в мере нет ${lineUom}`)
        }
      }
    }
    expect(missing, missing.join('\n')).toEqual([])
  })
})

describe('засеянные строки: priceUomId снимается правилом mockAddOrderItem', () => {
  it('у каждой товарной строки priceUomId равен product.priceUomId ?? null', () => {
    const bad: string[] = []
    let withUom = 0
    let total = 0
    for (const { order, item, product } of productLines()) {
      if (!product) continue
      total += 1
      const expected = product.priceUomId ?? null
      if (expected !== null) withUom += 1
      if ((item.priceUomId ?? null) !== expected) {
        bad.push(`${order.id}/${item.id} ${product.id}: ${item.priceUomId} вместо ${expected}`)
      }
    }
    expect(total, 'товарных строк во всём моке').toBeGreaterThan(100)
    expect(withUom, 'строк, у которых правило даёт НЕ null').toBeGreaterThan(5)
    expect(bad, bad.join('\n')).toEqual([])
  })
})

describe('засеянные строки: цена и себестоимость живут в одном мире', () => {
  /**
   * Потолок наценки и запрет продажи ниже себестоимости — одно утверждение о двух
   * половинах демо: каталожная цена переводится в единицу строки, складская — в
   * единицу партии. Разойдись они, и одна половина покажет тысячи процентов, а
   * вторая — минус девяносто.
   */
  it('ни одна строка не продаётся ниже себестоимости', () => {
    const bad: string[] = []
    let judged = 0
    for (const { order, item } of productLines()) {
      if (item.unitCost <= 0) continue
      judged += 1
      const price = seededLinePrice(item)
      if (price < item.unitCost) {
        bad.push(`${order.id}/${item.id} ${item.productName}: ${price} при ${item.unitCost}`)
      }
    }
    expect(judged, 'строк с ненулевой себестоимостью').toBeGreaterThan(100)
    expect(bad, bad.join('\n')).toEqual([])
  })

  it('ни одна строка не показывает наценки больше 200 %', () => {
    const bad: string[] = []
    let judged = 0
    for (const { order, item } of productLines()) {
      if (item.unitCost <= 0) continue
      judged += 1
      const markup = ((seededLinePrice(item) - item.unitCost) / item.unitCost) * 100
      if (markup > 200) {
        bad.push(
          `${order.id}/${item.id} ${item.productName}: наценка ${markup.toFixed(0)} % ` +
            `(цена ${seededLinePrice(item)}, себестоимость ${item.unitCost})`,
        )
      }
    }
    expect(judged, 'строк с ненулевой себестоимостью').toBeGreaterThan(100)
    expect(bad, bad.join('\n')).toEqual([])
  })
})
