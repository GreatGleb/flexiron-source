import { describe, it, expect } from 'vitest'
import {
  mockAddOrderItem,
  mockCancelShipment,
  mockCreateOrder,
  mockCreateReturn,
  mockCreateShipment,
  mockGetOrder,
  mockReserveOrder,
} from './orders'
import { mockGetClients } from './clients'
import {
  batchById,
  batchesForProduct,
  mockCreateBatch,
  mockCreateOffcut,
  mockGetMovementsFor,
  mockGetOffcut,
  mockGetOffcutOffers,
} from './warehouse'
import { findReservations } from './reservations'
import { STORE as PRODUCTS_STORE } from './products'
import { mockGetSettings } from './settings'
import { measureForProduct } from '@/services/orderLines'
import { resolveOffcutMaterial } from '@/domain/cutting'
import { orderLineUnit } from '@/domain/uom'
import { round2 } from '@/domain/orderPricing'
import type { LineMeasure } from '@/domain/measure'
import type { OffcutOffer } from '@/types/warehouse'

/**
 * Задача 5 плана `metal-trader-stage1-plan.md`, решение Р4, последнее звено границы —
 * доля ОБРЕЗКА.
 *
 * Правило то же, что у долей FIFO, удержаний, отгрузки, отмены отгрузки и возврата:
 * раскладка строки (`allocations`), строки отгрузки и возврата — в единице СТРОКИ;
 * остатки партий, удержания и движения склада — в единице ПАРТИИ. Переход делает одна
 * пара (`toWarehouseQuantity`/`fromWarehouseQuantity` домена, обёртки
 * `batchQuantityInLineUnit`/`lineQuantityInBatchUnit`/`fifoShareInLineUnit` в
 * `services/orderLines.ts`).
 *
 * Что ломалось, пока доля куска не переводилась: `offcutAllocation` считает материал
 * `resolveOffcutMaterial`'ом по `batch.uomId`, то есть в единице ПАРТИИ, и клал его
 * прямо в `OrderLineAllocation.quantity`. Для товара, который хранится в тоннах, а
 * продаётся в килограммах, строка на 50 кг получала долю «0,05», её сумма считалась по
 * этим 0,05, а `OFFCUTS_EXCEED_QUANTITY` сравнивал тонны с килограммами. Вокруг этого
 * в отгрузке стояли два особых случая «кусок не переводится», и они держались друг за
 * друга.
 *
 * Проверки сняты по ответу склада (остаток партии, статус куска, записи удержаний) и по
 * движениям, а не по полям строки: поля строки граница не переводит и переводить не
 * должна.
 *
 * Товар под случаи отбирается по ПРИЗНАКУ, а не по имени, — см. `factorProduct` и
 * `pieceProduct` ниже.
 */

/** Запас партии сверх куска — смешанной строке есть чем добрать хвост. */
const TAIL_SHARE = 0.6

/**
 * Форма куска со всеми размерами сразу.
 *
 * Какой из них нужен, решает единица партии (`REQUIRED_DIMENSION` в `domain/cutting`),
 * и второй такой таблицы здесь не заводится: лишние размеры резолвер просто не читает.
 */
const PIECE_SHAPE = {
  offcutType: 'linear' as const,
  lengthMm: 1200,
  widthMm: 500,
  thicknessMm: 10,
  weightKg: 50,
  quantity: 1,
  uomId: 'uom-pcs',
  location: 'TEST-OFFCUT-BOUND',
}

interface FactorCase {
  productId: string
  measure: LineMeasure
  /** Единица ПАРТИИ, она же база снимка меры. */
  baseUomId: string
  /** Единица СТРОКИ — единица продажи товара. */
  lineUnit: string
  /** Сколько единиц СТРОКИ в одной единице ПАРТИИ, по полю товара. */
  factor: number
}

/**
 * Товар, у которого единица партии равна базе снимка меры, а единица СТРОКИ отличается
 * коэффициентом (склад в тоннах, продажа в килограммах).
 *
 * Отбор по ПРИЗНАКУ, а не по списку id, — тем же приёмом, что `wholeOffer` в
 * `offcut-order-pick.spec.ts` и `pieceProduct` в `order-return-boundary.spec.ts`. Признака
 * три, и каждый нужен:
 *
 * 1. `warehouseToSaleFactor` больше единицы — иначе случай вырождается в «множитель 1» и
 *    перестаёт сторожить перевод (питфолл #68: утверждение, которое устраивает
 *    бездействие);
 * 2. единица партии СОВПАДАЕТ с базой снимка меры. У `prod-021`/`prod-022` они расходятся
 *    (партия в килограммах, мера в метрах) — это чужая, уже записанная находка (журналы
 *    `05bw`, `05ca`, `05cb`), и такая пара проверяла бы её, а не границу;
 * 3. размер куска в единице партии выразим — иначе куска в строке не будет вовсе.
 *
 * Коэффициент берётся у ТОВАРА (`warehouseToSaleFactor`), а не из `perBase` снимка:
 * снимок строит тот же модуль, который проверяется, и ожидание, снятое с него, повторило
 * бы его же ошибку вместо того, чтобы её поймать.
 */
function factorProduct(): FactorCase {
  const conversions = mockGetSettings().conversions
  for (const product of PRODUCTS_STORE) {
    const measure = measureForProduct(product, conversions)
    if (!measure) continue
    const { saleUomId, warehouseUomId, warehouseToSaleFactor: factor } = product
    if (!saleUomId || !warehouseUomId || saleUomId === warehouseUomId) continue
    if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 1) continue
    if (warehouseUomId !== measure.baseUomId) continue
    const shelf = batchesForProduct(product.id)
    if (shelf.length === 0 || shelf.some((b) => b.uomId !== measure.baseUomId)) continue
    if (!resolveOffcutMaterial(PIECE_SHAPE, measure.baseUomId).ok) continue
    return {
      productId: product.id,
      measure,
      baseUomId: measure.baseUomId,
      lineUnit: orderLineUnit(saleUomId),
      factor,
    }
  }
  throw new Error(
    'в сидах нет товара, у которого единица партии равна базе меры, а продажа отличается коэффициентом',
  )
}

/**
 * Товар, у которого склад, продажа и партии — штуки: множитель 1, переводить нечего.
 * Отбор тот же по построению, что в `order-return-boundary.spec.ts`.
 */
function pieceProduct(min: number): string {
  for (const product of PRODUCTS_STORE) {
    if (product.warehouseUomId !== 'uom-pcs' || product.saleUomId !== 'uom-pcs') continue
    const shelf = batchesForProduct(product.id)
    if (shelf.length === 0 || shelf.some((b) => b.uomId !== 'uom-pcs')) continue
    if (shelf.reduce((sum, b) => sum + b.quantityRemaining, 0) < min) continue
    return product.id
  }
  throw new Error('в сидах нет товара, у которого и склад, и продажа, и партии — штуки')
}

function freshOrder(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

/**
 * Обнуляет остатки всех партий товара: иначе FIFO добирает строку с сидовой полки и
 * утверждения ниже проверяли бы чужой остаток. Восстановления нет намеренно — каждый
 * случай заводит свою партию заново.
 */
function emptyShelf(productId: string): void {
  for (const batch of batchesForProduct(productId)) batch.quantityRemaining = 0
}

let seq = 0

/**
 * Полка под один случай: пустая, с одной свежей партией в единице ПАРТИИ и одним свежим
 * куском из неё.
 *
 * Кусок одноразов — тест, который его продал, забрал его у всех следующих, — поэтому
 * каждый случай режет свой. Дата поступления уходит на год назад с каждым вызовом, чтобы
 * FIFO брал именно эту партию.
 */
async function shelfWithPiece(
  productId: string,
  baseUomId: string,
  quantity: number,
  unitPrice: number,
): Promise<{ batchId: string; offer: OffcutOffer }> {
  seq += 1
  emptyShelf(productId)
  const batch = await mockCreateBatch({
    productId,
    batchNumber: `TEST-OFFCUT-BOUND-${seq}`,
    lotCode: `TEST-OFFCUT-BOUND-LOT-${seq}`,
    quantity,
    uomId: baseUomId,
    unitPrice,
    receivedAt: new Date(Date.UTC(1880 - seq, 0, 1)).toISOString(),
  })
  const piece = await mockCreateOffcut({ batchId: batch.id, ...PIECE_SHAPE })
  const offer = mockGetOffcutOffers(productId).find((o) => o.id === piece.id)
  if (!offer) throw new Error(`кусок ${piece.id} не попал в предложения товара ${productId}`)
  return { batchId: batch.id, offer }
}

/** Движения отгрузки одного вида — то, чем склад отвечает на списание. */
function movementsOf(referenceType: string, referenceId: string, type: string) {
  return mockGetMovementsFor(referenceType, referenceId).filter((m) => m.type === type)
}

describe('доля обрезка переходит границу вместе с долями партий', () => {
  it('раскладка несёт материал куска в единице СТРОКИ, и по нему же считаются сумма и себестоимость', async () => {
    const { productId, baseUomId, lineUnit, factor } = factorProduct()
    const { offer } = await shelfWithPiece(productId, baseUomId, 1, 1500)

    // Склад называет кусок в своей единице — так его и показывают в диалоге.
    expect(offer.batchUomId).toBe(baseUomId)
    const material = offer.material
    const lineQuantity = round2(material * factor)
    // Случай не вырожден: перевод действительно меняет число. Без этой строки
    // утверждения ниже устроил бы множитель 1 (питфолл #68).
    expect(lineQuantity).not.toBe(material)

    const orderId = freshOrder()
    const line = mockAddOrderItem(orderId, {
      productId,
      quantity: lineQuantity,
      unit: lineUnit,
      unitPrice: 3,
      offcutIds: [offer.id],
    })

    // Строка покрыта ОДНИМ куском: партий в раскладке нет вовсе.
    expect(line.allocations.map((a) => [a.batchId, a.offcutId])).toEqual([[null, offer.id]])
    const share = line.allocations[0]!
    // Доля — в единице СТРОКИ, а не в единице партии, которой её отдал склад.
    expect(share.quantity).toBe(lineQuantity)
    expect(share.unitCost).toBe(round2(offer.unitCost / factor))
    expect(share.pinned).toBe(true)
    // Деньги при переводе не поехали: цена пересчитана вместе с количеством.
    expect(round2(share.quantity * share.unitCost)).toBe(round2(material * offer.unitCost))
    // Себестоимость строки — та же доля, и сумма считается по количеству строки.
    expect(line.unitCost).toBe(round2(offer.unitCost / factor))
    expect(line.costSource).toBe('stock')
    expect(line.totalPrice).toBe(round2(lineQuantity * 3))
  })

  it('резерв кладёт на кусок складское число — то же, что материал куска', async () => {
    const { productId, baseUomId, lineUnit, factor } = factorProduct()
    const { offer } = await shelfWithPiece(productId, baseUomId, 1, 1500)
    const lineQuantity = round2(offer.material * factor)

    const orderId = freshOrder()
    const line = mockAddOrderItem(orderId, {
      productId,
      quantity: lineQuantity,
      unit: lineUnit,
      unitPrice: 3,
      offcutIds: [offer.id],
    })

    const created = mockReserveOrder(orderId)
    expect(created.map((r) => [r.batchId, r.offcutId, r.quantity])).toEqual([
      [null, offer.id, offer.material],
    ])
    // И в хранилище удержаний лежит ровно оно же — складское число, не строчное.
    expect(
      findReservations({ orderId, lineId: line.id }).map((r) => [r.offcutId, r.quantity]),
    ).toEqual([[offer.id, offer.material]])
    expect(offer.material).not.toBe(lineQuantity)
  })

  it('движение sale по куску — складское количество и цена за складскую единицу', async () => {
    const { productId, baseUomId, lineUnit, factor } = factorProduct()
    const { batchId, offer } = await shelfWithPiece(productId, baseUomId, 1, 1500)
    const lineQuantity = round2(offer.material * factor)

    const orderId = freshOrder()
    const line = mockAddOrderItem(orderId, {
      productId,
      quantity: lineQuantity,
      unit: lineUnit,
      unitPrice: 3,
      offcutIds: [offer.id],
    })
    const share = line.allocations[0]!

    const shipment = mockCreateShipment(orderId, {
      lines: [{ lineId: line.id, quantity: lineQuantity }],
    })
    const sales = movementsOf('order-shipment', shipment.id, 'sale')
    expect(sales).toHaveLength(1)
    const sale = sales[0]!
    // Движение пишется против РОДИТЕЛЬСКОЙ партии и несёт её единицу.
    expect([sale.batchId, sale.offcutId, sale.uomId]).toEqual([batchId, offer.id, baseUomId])
    expect(sale.quantity).toBe(offer.material)
    expect(sale.unitPrice).toBe(offer.unitCost)
    // Деньги движения совпадают до цента с деньгами доли раскладки.
    expect(round2(sale.quantity * sale.unitPrice)).toBe(round2(share.quantity * share.unitCost))
    // Кусок ушёл с полки целиком — остатка у него нет, есть статус.
    expect((await mockGetOffcut(offer.id)).status).toBe('sold')
  })

  it('отмена отгрузки возвращает ровно то, что ушло, — и ровно один раз', async () => {
    const { productId, baseUomId, lineUnit, factor } = factorProduct()
    const { batchId, offer } = await shelfWithPiece(productId, baseUomId, 1, 1500)
    const pieceInLine = round2(offer.material * factor)
    // Строка смешанная: кусок плюс хвост с партии. Иначе остаток партии не двигался бы
    // вовсе и утверждение «вернулось ровно то, что ушло» устроило бы бездействие (#68).
    const tail = round2(pieceInLine * TAIL_SHARE)
    const quantity = round2(pieceInLine + tail)

    const orderId = freshOrder()
    const line = mockAddOrderItem(orderId, {
      productId,
      quantity,
      unit: lineUnit,
      unitPrice: 3,
      offcutIds: [offer.id],
    })
    expect(line.allocations.map((a) => [a.offcutId, a.quantity])).toEqual([
      [offer.id, pieceInLine],
      [null, tail],
    ])
    mockReserveOrder(orderId)
    const onShelf = batchById(batchId)!.quantityRemaining

    const shipment = mockCreateShipment(orderId, { lines: [{ lineId: line.id, quantity }] })
    // С партии ушёл только её хвост: материал куска она отдала в момент резки.
    expect(batchById(batchId)!.quantityRemaining).toBe(round2(onShelf - tail / factor))
    expect(shipment.lines[0]!.heldReleased).toEqual([
      { batchId: null, offcutId: offer.id, quantity: offer.material },
      { batchId, offcutId: null, quantity: round2(tail / factor) },
    ])

    mockCancelShipment(orderId, shipment.id)

    // Полка вернулась к исходному — ровно один раз, не на коэффициент больше.
    expect(batchById(batchId)!.quantityRemaining).toBe(onShelf)
    expect((await mockGetOffcut(offer.id)).status).toBe('available')
    // И хват вернулся тем же складским числом, каким его снимала отгрузка.
    expect(
      findReservations({ orderId, lineId: line.id }).map((r) => [
        r.batchId,
        r.offcutId,
        r.quantity,
      ]),
    ).toEqual([
      [null, offer.id, offer.material],
      [batchId, null, round2(tail / factor)],
    ])
  })

  it('возврат возвращает ровно то, что ушло, — и ровно один раз', async () => {
    const { productId, baseUomId, lineUnit, factor } = factorProduct()
    const { batchId, offer } = await shelfWithPiece(productId, baseUomId, 1, 1500)
    const pieceInLine = round2(offer.material * factor)
    const tail = round2(pieceInLine * TAIL_SHARE)
    const quantity = round2(pieceInLine + tail)

    const orderId = freshOrder()
    const line = mockAddOrderItem(orderId, {
      productId,
      quantity,
      unit: lineUnit,
      unitPrice: 3,
      offcutIds: [offer.id],
    })
    const onShelf = batchById(batchId)!.quantityRemaining
    mockCreateShipment(orderId, { lines: [{ lineId: line.id, quantity }] })

    const ret = mockCreateReturn(orderId, {
      lines: [{ lineId: line.id, quantity, condition: 'good', compensated: false }],
      reason: 'Everything came back',
    })

    // `restored` — складской факт: единица ПАРТИИ у обеих долей.
    expect(ret.lines[0]!.restored).toEqual([
      { batchId, offcutId: offer.id, quantity: offer.material },
      { batchId, offcutId: null, quantity: round2(tail / factor) },
    ])
    // А строка документа возврата и счётчик строки — в единице СТРОКИ.
    expect(ret.lines[0]!.quantity).toBe(quantity)
    expect(mockGetOrder(orderId).items.find((i) => i.id === line.id)!.returnedQuantity).toBe(
      quantity,
    )
    expect(
      movementsOf('order-return', ret.id, 'return').map((m) => [m.offcutId, m.quantity]),
    ).toEqual([
      [offer.id, offer.material],
      [null, round2(tail / factor)],
    ])
    // Полка вернулась к исходному ровно один раз, и кусок снова на ней.
    expect(batchById(batchId)!.quantityRemaining).toBe(onShelf)
    expect((await mockGetOffcut(offer.id)).status).toBe('available')
  })

  it('OFFCUTS_EXCEED_QUANTITY сравнивает величины одной единицы', async () => {
    const { productId, baseUomId, lineUnit, factor } = factorProduct()
    const { offer } = await shelfWithPiece(productId, baseUomId, 1, 1500)
    const lineQuantity = round2(offer.material * factor)

    // Материал куска, выраженный в единице строки, больше количества строки — отказ.
    const tooSmall = freshOrder()
    expect(() =>
      mockAddOrderItem(tooSmall, {
        productId,
        quantity: round2(lineQuantity - 1),
        unit: lineUnit,
        unitPrice: 3,
        offcutIds: [offer.id],
      }),
    ).toThrow('OFFCUTS_EXCEED_QUANTITY')
    // Отказ до первой записи: строки в заказе не осталось.
    expect(mockGetOrder(tooSmall).items).toEqual([])

    // Ровно в кусок — проходит. Без этой половины отказ выше доказывал бы только то,
    // что отказывают всегда.
    const exact = freshOrder()
    const line = mockAddOrderItem(exact, {
      productId,
      quantity: lineQuantity,
      unit: lineUnit,
      unitPrice: 3,
      offcutIds: [offer.id],
    })
    expect(line.allocations.map((a) => [a.offcutId, a.quantity])).toEqual([
      [offer.id, lineQuantity],
    ])
  })
})

describe('штучный товар (множитель 1): ни одно число не изменилось', () => {
  it('выбрать → зарезервировать → отгрузить → вернуть: все числа прежние', async () => {
    const productId = pieceProduct(1)
    const { batchId, offer } = await shelfWithPiece(productId, 'uom-pcs', 40, 12)
    // Множитель 1: материал куска и количество строки — одно и то же число.
    expect(offer.batchUomId).toBe('uom-pcs')
    expect(offer.material).toBe(1)
    const onShelf = batchById(batchId)!.quantityRemaining
    expect(onShelf).toBe(39)

    const orderId = freshOrder()
    const line = mockAddOrderItem(orderId, {
      productId,
      quantity: 4,
      unit: 'pcs',
      unitPrice: 20,
      offcutIds: [offer.id],
    })
    expect(line.allocations.map((a) => [a.offcutId, a.quantity, a.unitCost])).toEqual([
      [offer.id, 1, 12],
      [null, 3, 12],
    ])

    expect(mockReserveOrder(orderId).map((r) => [r.batchId, r.offcutId, r.quantity])).toEqual([
      [null, offer.id, 1],
      [batchId, null, 3],
    ])

    const shipment = mockCreateShipment(orderId, { lines: [{ lineId: line.id, quantity: 4 }] })
    expect(
      movementsOf('order-shipment', shipment.id, 'sale').map((m) => [
        m.offcutId,
        m.quantity,
        m.unitPrice,
      ]),
    ).toEqual([
      [offer.id, 1, 12],
      [null, 3, 12],
    ])
    expect(batchById(batchId)!.quantityRemaining).toBe(36)

    const ret = mockCreateReturn(orderId, {
      lines: [{ lineId: line.id, quantity: 4, condition: 'good', compensated: false }],
      reason: 'Wrong profile delivered',
    })
    expect(ret.lines[0]!.restored).toEqual([
      { batchId, offcutId: offer.id, quantity: 1 },
      { batchId, offcutId: null, quantity: 3 },
    ])
    expect(batchById(batchId)!.quantityRemaining).toBe(onShelf)
    expect((await mockGetOffcut(offer.id)).status).toBe('available')
    expect(mockGetOrder(orderId).items.find((i) => i.id === line.id)!.returnedQuantity).toBe(4)
  })
})
