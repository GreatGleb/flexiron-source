import { describe, it, expect } from 'vitest'
import { mockAddOrderItem, mockCreateOrder, mockDeleteOrder } from './orders'
import { mockGetClients } from './clients'
import { mockGetDeficitList } from './warehouse'
import { roundQuantity } from '@/domain/quantity'

/**
 * Задача 5 плана `metal-trader-stage1-plan.md`, решение Р4, часть «недостача».
 *
 * Запись дефицита — СКЛАДСКОЙ факт: `recordShortage` кладёт количество в
 * `WarehouseDeficit.deficitAmount` рядом с `currentStock`, то есть в ту же
 * систему величин, в которой живут остатки партий. Значит и количество, и
 * единица в ней обязаны быть выражены в единице ПАРТИИ, а недостача строки
 * считается в единице СТРОКИ.
 *
 * Единственный товар сида, у которого эти единицы разные, — `prod-003`
 * (хранится в тоннах, продаётся в килограммах). У остальных множитель 1, и
 * ошибка перевода на них невидима ни одним числом — поэтому здесь он, а
 * рядом `prod-001` (штуки на обеих сторонах) как доказательство, что
 * поведение совпадающих единиц не изменилось.
 */

/** «Без фильтра» — ровно теми полями, какие читает сам эндпоинт. */
const NO_FILTER = {
  search: '',
  status: '',
  priority: '',
  uomId: '',
  categoryIds: '',
  sortBy: undefined,
  sortDir: 'asc',
} as unknown as Parameters<typeof mockGetDeficitList>[0]

function freshOrder(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

/**
 * Записи дефицита, которые открыл по этому заказу сам мок, — ищутся по заметке
 * `Order <orderId>`, как это делает `order-audit-ledger-orphans.spec.ts`:
 * форму заметки задаёт `recordShortage`, и второго способа узнать «чей это
 * дефицит» в хранилище нет.
 */
async function deficitsFor(orderId: string) {
  const list = await mockGetDeficitList(NO_FILTER, { page: 1, pageSize: 5000 })
  return list.items.filter((d) => d.notes === `Order ${orderId}`)
}

const covered = (allocations: ReadonlyArray<{ quantity: number }>) =>
  allocations.reduce((sum, a) => sum + a.quantity, 0)

/**
 * Сколько килограммов `prod-003` полка отдаёт прямо сейчас — спрошено у самого
 * мока, а не посчитано второй формулой по остаткам и удержаниям: вторая формула
 * разошлась бы с FIFO на первой же правке (Л5). Пробный заказ удаляется, и
 * `mockDeleteOrder` уносит открытую им запись дефицита с собой.
 */
function coverableKg(): number {
  const probe = freshOrder()
  const item = mockAddOrderItem(probe, {
    productId: 'prod-003',
    quantity: 10_000_000,
    unit: 'kg',
    unitPrice: 2,
  })
  const kg = covered(item.allocations)
  mockDeleteOrder(probe)
  return kg
}

describe('syncShortages — граница строки и партии у записи дефицита', () => {
  it('строка в килограммах открывает дефицит в тоннах: непокрытое делится на 1000', async () => {
    const orderId = freshOrder()
    const quantity = 10_000_000
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity,
      unit: 'kg',
      unitPrice: 2,
    })

    // Непокрытая часть строки — в килограммах, в которых строка и задана.
    const gapKg = quantity - covered(item.allocations)
    expect(gapKg).toBeGreaterThan(0)

    const records = await deficitsFor(orderId)
    expect(records).toHaveLength(1)
    const record = records[0]!
    // Единица записи — единица ПАРТИИ (`measure.baseUomId`), а не единица строки.
    expect(record.uomId).toBe('uom-t')
    expect(item.measure!.baseUomId).toBe('uom-t')
    // И количество — то же число в тоннах: килограммы, делённые на 1000.
    expect(record.deficitAmount).toBe(roundQuantity(gapKg / 1000))
    expect(record.minRequired).toBe(roundQuantity(gapKg / 1000))
    // Величина заведомо НЕ равна самому числу килограммов — иначе утверждение
    // выше выполнялось бы и без перевода (множитель 1000 ≠ 1).
    expect(record.deficitAmount).not.toBe(gapKg)
  })

  it('один килограмм недостачи записывается как 0,001 т, а не как ноль', async () => {
    // Ровно один килограмм сверх того, что полка отдаёт: самая мелкая недостача,
    // какая на этом товаре бывает. Двузначное округление на складской стороне
    // превратило бы её в ноль — то есть «не хватает нисколько», и строку никто
    // никогда не докупил бы.
    const quantity = coverableKg() + 1

    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity,
      unit: 'kg',
      unitPrice: 2,
    })
    expect(quantity - covered(item.allocations)).toBe(1)

    const records = await deficitsFor(orderId)
    expect(records).toHaveLength(1)
    expect(records[0]!.uomId).toBe('uom-t')
    expect(records[0]!.deficitAmount).toBe(0.001)
    expect(records[0]!.minRequired).toBe(0.001)
  })

  it('две строки одного товара в разных единицах складываются ПОСЛЕ перевода', async () => {
    // Килограммы и тонны — разные величины, записанные одинаковыми цифрами.
    // Сложить их до перевода значит получить число, которого нет ни в одной
    // единице: 500 кг + 4,5 т дали бы «504,5», и чем бы ни подписали результат,
    // он неверен.
    // Сколько полка отдаёт прямо сейчас — спрошено у мока, а не зашито числом:
    // остаток prod-003 в сиде (около 17 т) больше 16 000 кг, поэтому прежние
    // 16 000 / 20 покрывались целиком и проверять «складываются после перевода»
    // было не на чем. Запросы взяты заведомо выше полки, и в ОБЕИХ единицах.
    const coverable = coverableKg()
    const kgQuantity = roundQuantity(coverable + 1000)
    const tonnesQuantity = Math.ceil(coverable / 1000) + 1

    const orderId = freshOrder()
    const inKg = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: kgQuantity,
      unit: 'kg',
      unitPrice: 2,
    })
    const inTonnes = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: tonnesQuantity,
      unit: 't',
      unitPrice: 2000,
    })

    const gapKg = roundQuantity(kgQuantity - covered(inKg.allocations))
    const gapT = roundQuantity(tonnesQuantity - covered(inTonnes.allocations))
    expect(gapKg).toBeGreaterThan(0)
    expect(gapT).toBeGreaterThan(0)

    const records = await deficitsFor(orderId)
    expect(records).toHaveLength(1)
    expect(records[0]!.uomId).toBe('uom-t')
    expect(records[0]!.deficitAmount).toBe(roundQuantity(gapKg / 1000 + gapT))
    // Сумма до перевода — то, что стояло здесь раньше; она обязана НЕ совпасть,
    // иначе утверждение выше проходило бы и на неисправленном коде.
    expect(records[0]!.deficitAmount).not.toBe(roundQuantity(gapKg + gapT))
  })

  it('у товара, где единицы совпадают, число и единица записи прежние', async () => {
    // `prod-001` — штуки и на полке, и в продаже: множитель 1, перевод ничего
    // не меняет. Это и есть доказательство, что граница не тронула 113 товаров
    // из 114.
    const orderId = freshOrder()
    const quantity = 10_000_000
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-001',
      quantity,
      unit: 'pcs',
      unitPrice: 200,
    })
    const gap = quantity - covered(item.allocations)
    expect(gap).toBeGreaterThan(0)
    expect(item.measure!.baseUomId).toBe('uom-pcs')

    const records = await deficitsFor(orderId)
    expect(records).toHaveLength(1)
    expect(records[0]!.uomId).toBe('uom-pcs')
    expect(records[0]!.deficitAmount).toBe(roundQuantity(gap))
  })
})
