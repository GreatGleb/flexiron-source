import { describe, it, expect } from 'vitest'
import { mockAddOrderItem, mockCreateOrder, mockGetOrder, mockPatchOrder } from './orders'
import { mockGetClients } from './clients'
import { weightOfLines } from '@/services/orderLines'
import type { OrderItem } from '@/types/order'

/**
 * Задача 5 (подпункт 5г) и задача 6 плана `metal-trader-stage1-plan.md`,
 * решение Р10: вес заказа — производное.
 *
 * Проверяется не «поле непустое», а четыре вещи, каждая из которых ломается
 * своей ошибкой: вес заказа равен сумме весов строк; строка, чья мера
 * килограммов не знает, НЕ даёт нуля, а попадает в счётчик; килограммы строки
 * выводятся из её собственной единицы, а не из количества и не из веса хлыста;
 * и присланный в теле `PATCH /orders/:id` вес производное число не трогает.
 *
 * Товары взяты сидовые и разные нарочно: `prod-003` хранится в тоннах и
 * продаётся в килограммах (перевод обязателен), `prod-107` — метровая арматура
 * с хлыстом 12 м (путаница «вес метра / вес хлыста» даёт двенадцатикратную
 * ошибку), `prod-001` — штуки без веса вовсе.
 */

/** Штуки без веса: мера есть, пути до килограммов в ней нет. */
const PCS_NO_WEIGHT = 'prod-001'
/** Склад — тонны, продажа — килограммы, коэффициент 1000. */
const TONNES = 'prod-003'
/** Арматура A500C 12 мм: 0,888 кг/м, хлыст 12 м. */
const REBAR = 'prod-107'

function freshOrder(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

function addLine(orderId: string, productId: string, quantity: number, unit: string): OrderItem {
  return mockAddOrderItem(orderId, { productId, quantity, unit, unitPrice: 100 })
}

describe('вес заказа — производное от строк (Р10)', () => {
  it('равен сумме весов строк, и строка без веса в сумму не входит', () => {
    const orderId = freshOrder()
    // 2 т = 2000 кг.
    addLine(orderId, TONNES, 2, 't')
    // 120 м по 0,888 кг/м = 106,56 кг.
    addLine(orderId, REBAR, 120, 'm')

    const order = mockGetOrder(orderId)!
    expect(order.totalWeight).toBe(2000 + 106.56)

    // Третья строка весит неизвестно сколько — и сумма от неё не меняется.
    // Это и есть «ноль не подставляется»: прибавление нуля сумму бы сохранило,
    // поэтому отдельно проверяется счётчик ниже.
    addLine(orderId, PCS_NO_WEIGHT, 5, 'pcs')
    expect(mockGetOrder(orderId)!.totalWeight).toBe(2000 + 106.56)
  })

  it('строка без веса не становится нулём, а попадает в счётчик', () => {
    const orderId = freshOrder()
    addLine(orderId, PCS_NO_WEIGHT, 5, 'pcs')
    addLine(orderId, PCS_NO_WEIGHT, 7, 'pcs')

    const order = mockGetOrder(orderId)!
    // Заказ целиком из невзвешиваемых строк показывает 0 кг — и это правда
    // ровно потому, что складывать было нечего. Отличает одно от другого
    // счётчик: ноль слагаемых, а не два слагаемых по нулю.
    expect(order.totalWeight).toBe(0)
    expect(weightOfLines(order.items)).toEqual({ kg: 0, withoutWeight: 2 })

    // И он не «всегда равен числу строк»: взвешиваемая строка в него не идёт.
    addLine(orderId, TONNES, 1, 't')
    const grown = mockGetOrder(orderId)!
    expect(weightOfLines(grown.items)).toEqual({ kg: 1000, withoutWeight: 2 })
  })

  it('prod-003: килограммы считаются из единицы строки, а не из её количества', () => {
    const orderId = freshOrder()
    // Склад — тонны, строка — в тоннах: 2,5 т это 2500 кг, а не 2,5.
    addLine(orderId, TONNES, 2.5, 't')
    expect(mockGetOrder(orderId)!.totalWeight).toBe(2500)

    // Та же мера с другой стороны: строка в килограммах весит своё количество.
    const other = freshOrder()
    addLine(other, TONNES, 250, 'kg')
    expect(mockGetOrder(other)!.totalWeight).toBe(250)
  })

  it('prod-107: вес метра, а не вес хлыста — иначе ошибка в двенадцать раз', () => {
    const orderId = freshOrder()
    addLine(orderId, REBAR, 120, 'm')

    const order = mockGetOrder(orderId)!
    // 120 м × 0,888 кг/м. Хлыст — 12 м, то есть 10,656 кг; счёт по хлысту дал
    // бы 1278,72 кг, и число это выглядит столь же правдоподобно.
    expect(order.totalWeight).toBe(106.56)
    expect(order.totalWeight).not.toBe(1278.72)

    // Та же мера, выраженная в штуках: 10 хлыстов — те же 120 м.
    const inPieces = freshOrder()
    addLine(inPieces, REBAR, 10, 'pcs')
    expect(mockGetOrder(inPieces)!.totalWeight).toBe(106.56)
  })

  it('PATCH /orders/:id с присланным totalWeight производное число не меняет', () => {
    const orderId = freshOrder()
    addLine(orderId, REBAR, 120, 'm')
    const before = mockGetOrder(orderId)!
    expect(before.totalWeight).toBe(106.56)

    // Тело запроса называет вес — и принято оно быть не должно: отказа тут нет,
    // поле просто не читается, ровно как `totalAmount` и `totalVat`.
    const patched = mockPatchOrder(orderId, {
      totalWeight: 999,
      notes: 'вес прислан в теле',
      version: before.version,
    })

    expect(patched.totalWeight).toBe(106.56)
    expect(patched.notes).toBe('вес прислан в теле')
    expect(mockGetOrder(orderId)!.totalWeight).toBe(106.56)

    // И вес, присланный мусором, отказа не вызывает: непрочитанное поле нечего
    // и проверять. Пока `totalWeight` стоял в `requireFiniteNumbers`, этот же
    // запрос отвечал `NUMBER_NOT_FINITE` и не сохранял даже заметку — то есть
    // ключ, которого в белом списке будто бы нет, всё-таки решал судьбу запроса.
    const junk = mockPatchOrder(orderId, {
      totalWeight: Number.NaN,
      notes: 'вес прислан мусором',
      version: patched.version,
    })
    expect(junk.totalWeight).toBe(106.56)
    expect(junk.notes).toBe('вес прислан мусором')
  })
})
