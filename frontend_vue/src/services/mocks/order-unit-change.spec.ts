/**
 * Смена единицы строки заказа — операция правки, а не новая подпись
 * (задача 5г этапа 1 металлотрейдера, решение Р2).
 *
 * До этой задачи `mockUpdateOrderItem` клал `delta.unit` в строку напрямую:
 * количество, себестоимость, цена и раскладка оставались в ПРЕЖНЕЙ единице, и
 * строка после «смены» врала обо всех четырёх. Проба здесь ровно про это —
 * она смотрит не на подпись, а на деньги и на металл.
 *
 * Два жизненных товара, и оба настоящие, а не выдуманные под тест:
 * `prod-003` — склад в тоннах, продажа в килограммах (кг ↔ т через склад);
 * `prod-107` — арматура, склад и продажа в метрах, хлыст 12 м, 0,888 кг/м,
 * цена названа за тонну (`priceUomId: 'uom-t'`). Второй и есть «метровый
 * товар, проданный в штуках»: цепочка м → шт → т → м проходит по всем трём
 * категориям его меры.
 */
import { describe, it, expect } from 'vitest'
import {
  mockAddOrderItem,
  mockCreateOrder,
  mockCreateShipment,
  mockGetOrder,
  mockUpdateOrderItem,
} from './orders'
import { mockGetClients } from './clients'
import { mockGetDeficitList } from './warehouse'
import { lineEditErrorKey } from '../orderLineEdits'
import { adminOrders } from '@/i18n/admin/orders'
import { ApiRequestError } from '@/types/api'
import { priceIn, type LineMeasure } from '@/domain/measure'
import { roundQuantity } from '@/domain/quantity'
import { round2 } from '@/domain/orderPricing'
import { uomIdFromOrderLineUnit } from '@/domain/uom'
import type { OrderItem } from '@/types/order'

const CLIENT_ID = mockGetClients()[0]!.id

function fresh(): string {
  return mockCreateOrder({ clientId: CLIENT_ID, documentType: 'local' }).id
}

/** Отказ обязан быть `ApiRequestError` с кодом в поле `code`; успех — провал пробы. */
function refusalOf(run: () => unknown): ApiRequestError {
  try {
    run()
  } catch (e) {
    expect(e).toBeInstanceOf(ApiRequestError)
    return e as ApiRequestError
  }
  throw new Error('мок ответил успехом там, где обязан был отказать')
}

/**
 * Цена за единицу ЦЕНЫ товара — якорь Р1.
 *
 * Считается `priceIn` от хранимого числа и от той единицы, в которой строка
 * его хранит. Второй реализации того же вопроса здесь нет: `priceIn` живёт в
 * `domain/measure.ts`, и это единственная функция, отвечающая «сколько это
 * стоит в другой единице».
 */
function pricePerPriceUom(line: OrderItem): number {
  const stored = line.manualUnitPrice ?? line.namedUnitPrice
  expect(stored, 'у строки пробы цена названа, иначе якорю не за что держаться').not.toBeNull()
  const converted = priceIn(
    stored as number,
    uomIdFromOrderLineUnit(line.unit),
    line.priceUomId as string,
    line.measure as LineMeasure,
  )
  expect(converted, 'путь до единицы цены товара обязан быть в мере строки').not.toBeNull()
  return converted as number
}

function changeUnit(orderId: string, lineId: string, unit: string): OrderItem {
  return mockUpdateOrderItem(orderId, lineId, { unit })
}

describe('prod-003: кг ↔ т через склад', () => {
  it('сумма строки до цента та же, количество возвращается, раскладка едет вместе со строкой', () => {
    const orderId = fresh()
    const line = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 3.2,
    })
    const netBefore = line.totalPrice
    const allocatedKg = round2(line.allocations.reduce((s, a) => s + a.quantity, 0))
    const spentBefore = round2(line.allocations.reduce((s, a) => s + a.quantity * a.unitCost, 0))
    expect(netBefore).toBe(320)

    const inTons = changeUnit(orderId, line.id, 't')
    expect(inTons.unit).toBe('t')
    expect(inTons.quantity).toBe(0.1)
    // Тонна стоит ровно тысячу килограммов — иначе сумма строки уехала бы в тысячу раз.
    expect(inTons.unitPrice).toBe(round2(line.unitPrice * 1000))
    expect(inTons.totalPrice).toBe(netBefore)
    // Раскладка переведена ОБОИМИ полями: количество в тоннах, цена за тонну.
    // Доля, у которой умножили количество и оставили цену, отвечала бы деньгами
    // за тонну на вопрос о килограммах.
    expect(round2(inTons.allocations.reduce((s, a) => s + a.quantity, 0))).toBe(
      round2(allocatedKg / 1000),
    )
    expect(round2(inTons.allocations.reduce((s, a) => s + a.quantity * a.unitCost, 0))).toBe(
      spentBefore,
    )

    const back = changeUnit(orderId, line.id, 'kg')
    expect(back.unit).toBe('kg')
    expect(back.quantity).toBe(roundQuantity(100))
    expect(back.totalPrice).toBe(netBefore)
    expect(back.unitPrice).toBe(line.unitPrice)
  })

  it('единица и количество в одном теле: количество прочитано в НОВОЙ единице', () => {
    const orderId = fresh()
    const line = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 3.2,
    })
    // Человек сменил единицу на тонны и тут же набрал 0,2 — это 0,2 ТОННЫ.
    // Применив количество раньше единицы, сервер прочитал бы 0,2 как килограммы
    // и перевёл бы их в тонны ещё раз: 0,0002 т и 0,64 € вместо 640,00 €.
    const edited = mockUpdateOrderItem(orderId, line.id, { unit: 't', quantity: 0.2 })
    expect(edited.unit).toBe('t')
    expect(edited.quantity).toBe(0.2)
    expect(edited.totalPrice).toBe(640)
  })
})

describe('prod-107: метровый товар, проданный в штуках', () => {
  it('цепочка м → шт → т → м держит сумму строки до цента и возвращает количество', () => {
    const orderId = fresh()
    // 120 м — это ровно 10 хлыстов по 12 м, иначе перевод в штуки отказал бы
    // (`QUANTITY_NOT_WHOLE`, Р5) и цепочка оборвалась бы на первом шаге.
    const line = mockAddOrderItem(orderId, {
      productId: 'prod-107',
      quantity: 120,
      unit: 'm',
      unitPrice: 1.25,
    })
    expect(line.priceUomId, 'цена товара названа за тонну — это и есть якорь Р1').toBe('uom-t')
    const netBefore = line.totalPrice
    const anchor = pricePerPriceUom(line)

    const inPieces = changeUnit(orderId, line.id, 'pcs')
    expect(inPieces.unit).toBe('pcs')
    expect(inPieces.quantity).toBe(10)
    expect(inPieces.totalPrice).toBe(netBefore)
    expect(pricePerPriceUom(inPieces)).toBeCloseTo(anchor, 10)

    const inTons = changeUnit(orderId, line.id, 't')
    expect(inTons.unit).toBe('t')
    // 120 м × 0,888 кг/м = 106,56 кг = 0,10656 т.
    expect(inTons.quantity).toBe(0.10656)
    expect(inTons.totalPrice).toBe(netBefore)
    expect(pricePerPriceUom(inTons)).toBeCloseTo(anchor, 10)

    const back = changeUnit(orderId, line.id, 'm')
    expect(back.unit).toBe('m')
    expect(back.quantity).toBe(roundQuantity(120))
    expect(back.totalPrice).toBe(netBefore)
    expect(back.unitPrice).toBe(line.unitPrice)
    expect(pricePerPriceUom(back)).toBeCloseTo(anchor, 10)
  })

  it('цена за единицу цены товара не меняется ни на одном шаге — это и есть Р1', () => {
    const orderId = fresh()
    const line = mockAddOrderItem(orderId, {
      productId: 'prod-107',
      quantity: 120,
      unit: 'm',
      unitPrice: 1.25,
    })
    // Цена за тонну, посчитанная от хранимой цены за метр: 1,25 / 0,000888.
    expect(pricePerPriceUom(line)).toBeCloseTo(1.25 / 0.000888, 6)
    const after = changeUnit(orderId, line.id, 'pcs')
    expect(pricePerPriceUom(after)).toBeCloseTo(1.25 / 0.000888, 6)
  })
})

/** Четыре отказа смены единицы — ровно те, что называет решение Р2 и §4.2 контракта. */
const UNIT_CODES = [
  'UNIT_NOT_IN_CATALOG',
  'UNIT_NOT_CONVERTIBLE',
  'UNIT_CHANGE_AFTER_SHIPMENT',
  'QUANTITY_NOT_WHOLE',
] as const

describe('отказы — поимённо, и ни один не оставляет следов', () => {
  /**
   * Что проба считает «следов не осталось»: сама строка, версия заказа и
   * записи о дефиците, которые этот заказ породил. Дефицит живёт на складе и
   * помечен номером заказа в `notes` (`recordShortage`) — отказ, успевший
   * завести или подвинуть такую запись, предложил бы закупку под правку,
   * которой не было.
   */
  async function snapshot(orderId: string) {
    const order = mockGetOrder(orderId)!
    const deficits = await mockGetDeficitList({ search: '' }, { page: 1, pageSize: 500 })
    return {
      items: structuredClone(order.items),
      version: order.version,
      shortages: structuredClone(deficits.items.filter((d) => d.notes === `Order ${orderId}`)),
    }
  }

  it('единицы нет в справочнике: UNIT_NOT_IN_CATALOG, 422', async () => {
    const orderId = fresh()
    const line = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 3.2,
    })
    const before = await snapshot(orderId)
    const e = refusalOf(() => changeUnit(orderId, line.id, 'furlong'))
    expect(e.code).toBe('UNIT_NOT_IN_CATALOG')
    expect(e.status).toBe(422)
    expect(await snapshot(orderId)).toEqual(before)
  })

  it('мера строки в эту единицу не переводит: UNIT_NOT_CONVERTIBLE, 422', async () => {
    // prod-002 продаётся и хранится в штуках; метра в его мере нет вовсе.
    const orderId = fresh()
    const line = mockAddOrderItem(orderId, {
      productId: 'prod-002',
      quantity: 2,
      unit: 'pcs',
      unitPrice: 10,
    })
    const before = await snapshot(orderId)
    const e = refusalOf(() => changeUnit(orderId, line.id, 'm'))
    expect(e.code).toBe('UNIT_NOT_CONVERTIBLE')
    expect(e.status).toBe(422)
    expect(await snapshot(orderId)).toEqual(before)
  })

  it('по строке уже отгружено: UNIT_CHANGE_AFTER_SHIPMENT, 422', async () => {
    const orderId = fresh()
    const line = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 3.2,
    })
    mockCreateShipment(orderId, { lines: [{ lineId: line.id, quantity: 40 }] })
    expect(mockGetOrder(orderId)!.items[0]!.shippedQuantity).toBe(40)
    const before = await snapshot(orderId)
    const e = refusalOf(() => changeUnit(orderId, line.id, 't'))
    expect(e.code).toBe('UNIT_CHANGE_AFTER_SHIPMENT')
    expect(e.status).toBe(422)
    expect(await snapshot(orderId)).toEqual(before)
  })

  it('после перевода в штуки количество дробное: QUANTITY_NOT_WHOLE, 422', async () => {
    const orderId = fresh()
    // 130 м — это 10 хлыстов и ещё 10 метров: в штуках такого количества нет (Р5).
    const line = mockAddOrderItem(orderId, {
      productId: 'prod-107',
      quantity: 130,
      unit: 'm',
      unitPrice: 1.25,
    })
    const before = await snapshot(orderId)
    const e = refusalOf(() => changeUnit(orderId, line.id, 'pcs'))
    expect(e.code).toBe('QUANTITY_NOT_WHOLE')
    expect(e.status).toBe(422)
    expect(await snapshot(orderId)).toEqual(before)
  })

  it('у каждого из четырёх кодов есть сообщение человеку на всех трёх языках', () => {
    // Статусы сняты поведением выше — каждым отказом поимённо. Здесь вторая
    // половина требования: код обязан доходить до предложения, которое человек
    // может прочитать, и на всех трёх языках, а не на одном (Л2). Ключ берётся
    // той же таблицей, которой его возьмёт карточка (`lineEditErrorKey`), а не
    // переписывается сюда руками.
    const missing: string[] = []
    for (const code of UNIT_CODES) {
      const key = lineEditErrorKey(new ApiRequestError({ status: 422, message: code, code }))
      expect(key, `${code} не дошёл до сообщения`).not.toBe('orders.toast_error_save')
      const [, name] = key.split('.')
      for (const locale of ['ru', 'en', 'lt'] as const) {
        const text = (adminOrders[locale].orders as Record<string, unknown>)[name as string]
        if (typeof text !== 'string' || text.trim() === '') missing.push(`${code} / ${locale}`)
      }
    }
    expect(missing).toEqual([])
  })
})
