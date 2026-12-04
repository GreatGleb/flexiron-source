import { describe, it, expect } from 'vitest'
import { mockAddOrderItem, mockCreateOrder, mockGetOrder, mockUpdateOrderItem } from './orders'
import { mockGetClients } from './clients'
import {
  batchesForProduct,
  mockCreateBatch,
  mockGetBatchOffers,
  mockGetDeficitList,
} from './warehouse'
import { addReservation } from './reservations'
import { batchChipState } from '../orderLineCells'
import { round2 } from '@/domain/orderPricing'
import { ApiRequestError } from '@/types/api'
import type { OrderItem } from '@/types/order'

/**
 * Задача 5в плана `metal-trader-stage1-plan.md`, решение Р9: выбор партии при
 * ДОБАВЛЕНИИ строки, и задача 5г — он же при ПРАВКЕ строки.
 *
 * Проверяется не «поле непустое», а то, ради чего выбор заводился: выбранная
 * партия идёт ПЕРВОЙ долей раскладки и помечена `pinned: true`, остальное
 * добирает FIFO с `pinned: false`; количество пика, названное в единице партии,
 * попадает в раскладку в единице строки; свободное берётся у того же списка
 * предложений, что видит менеджер; и каждый из четырёх отказов приходит своим
 * кодом и не оставляет в заказе ни строки.
 *
 * Отказы различаются поимённо, а не общим «не удалось сохранить»: партии нет,
 * партия чужого товара, свободного меньше выбранного, выбранное не помещается в
 * строку — четыре разных события, у каждого своё действие.
 */

function freshOrder(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

/** Отказ обязан быть `ApiRequestError` с кодом в поле; успех — провал пробы. */
function refusalOf(run: () => unknown): ApiRequestError {
  try {
    run()
  } catch (e) {
    expect(e).toBeInstanceOf(ApiRequestError)
    return e as ApiRequestError
  }
  throw new Error('мок ответил успехом там, где обязан был отказать')
}

let seq = 0
/**
 * Свежая партия под один тест — изоляция от сидов и от соседних тестов файла.
 *
 * Партия копирует единицу товара у его же сидовой: единица партии — это свойство
 * товара, а не выдуманное тестом число, и «взять её у товара» — единственный
 * способ не завести второе правило о том, в чём товар хранится.
 */
async function freshBatch(productId: string, quantity: number, receivedAt?: string, unitPrice = 1) {
  seq += 1
  const sample = batchesForProduct(productId)[0]
  if (!sample) throw new Error(`у товара ${productId} нет ни одной партии — нечего копировать`)
  return mockCreateBatch({
    productId,
    batchNumber: `TEST-PICKS-${seq}`,
    lotCode: `TEST-PICKS-LOT-${seq}`,
    quantity,
    uomId: sample.uomId,
    unitPrice,
    receivedAt: receivedAt ?? new Date().toISOString(),
  })
}

/** Строка `prod-001` в своём заказе — то, что правка будет пересобирать. */
function lineOf(quantity: number, batchPicks?: Array<{ batchId: string; quantity: number }>) {
  const orderId = freshOrder()
  const item = mockAddOrderItem(orderId, {
    productId: 'prod-001',
    quantity,
    unit: 'pcs',
    unitPrice: 100,
    ...(batchPicks ? { batchPicks } : {}),
  })
  return { orderId, item }
}

/** Доли раскладки в сравнимом виде: партия, количество, отметка выбора. */
function shape(item: OrderItem): Array<[string | null, number, boolean]> {
  return item.allocations.map((a) => [a.batchId, a.quantity, a.pinned])
}

/** Записи дефицита, которые завёл этот заказ, — чтобы доказать, что отказ их не тронул. */
async function shortagesOf(orderId: string) {
  const list = await mockGetDeficitList({ search: '' }, { page: 1, pageSize: 500 })
  return list.items
    .filter((d) => d.notes === `Order ${orderId}`)
    .map((d) => [d.productId, d.deficitAmount])
}

describe('выбранная партия в раскладке новой строки', () => {
  it('идёт первой долей и помечена pinned, остальное добирает FIFO', async () => {
    // Своя партия на будущий выбор и партия постарше — чтобы FIFO было куда
    // добирать. Обе свежие: их даты не совпадают с сидовыми, и в «старую»
    // половину сидовых партий тест не залезает.
    const older = await freshBatch('prod-001', 5, '2020-01-01T00:00:00Z')
    const chosenOne = await freshBatch('prod-001', 5, '2026-01-01T00:00:00Z')
    expect(older.id).not.toBe(chosenOne.id)

    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-001',
      quantity: 3,
      unit: 'pcs',
      unitPrice: 100,
      batchPicks: [{ batchId: chosenOne.id, quantity: 2 }],
    })

    // Первая доля — выбранная партия, помечена pin-ом, количество — из пика.
    expect(item.allocations[0]!.batchId).toBe(chosenOne.id)
    expect(item.allocations[0]!.pinned).toBe(true)
    expect(item.allocations[0]!.quantity).toBe(2)
    // Всё, что добрал FIFO, — не выбранное.
    const fifo = item.allocations.slice(1)
    expect(fifo.every((a) => a.pinned === false)).toBe(true)
    // Сколько строке нужно — столько и покрыто, что бы ни сложилось с FIFO.
    expect(round2(item.allocations.reduce((sum, a) => sum + a.quantity, 0))).toBe(3)
    // Одна запись на выбранную партию, а не две.
    expect(item.allocations.filter((a) => a.batchId === chosenOne.id)).toHaveLength(1)
  })

  it('пик в единице партии попадает в раскладку в единице строки: 0,1 т → 100 кг', async () => {
    // prod-003 продаётся в килограммах и хранится в тоннах (план §1, З5): у него
    // единицы строки и партии разные, и «0,1 т» строки в 100 кг — ровно тот
    // случай, ради которого граница пересчёта заведена.
    const batch = await freshBatch('prod-003', 1)
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-003',
      quantity: 100,
      unit: 'kg',
      unitPrice: 100,
      batchPicks: [{ batchId: batch.id, quantity: 0.1 }],
    })

    // Пик покрыл всю строку: 0,1 т = 100 кг — это 100, а не 0,1 и не 100 000.
    expect(item.allocations).toHaveLength(1)
    expect(item.allocations[0]!.batchId).toBe(batch.id)
    expect(item.allocations[0]!.quantity).toBe(100)
    expect(item.allocations[0]!.pinned).toBe(true)
  })

  it('добор FIFO из выбранной партии идёт отдельной долей с pinned: false', async () => {
    // Партия выбрана руками И стоит в голове очереди FIFO: дата поступления у неё
    // старше любой сидовой, поэтому после пика очередь начинается именно с неё.
    // Пик — 2 из 5, остальные три единицы строка обязана добрать из этой же партии.
    //
    // Проверяется именно отметка. Пока слияние в `coverFromStock` искало совпадение
    // по одной партии, добранные три доставались выбранной доле, и `pinned: true`
    // стоял на всех пяти. Дальше П146 режет при уменьшении количества хвост FIFO —
    // и защищённым оказывался хвост, которого никто не выбирал.
    const batch = await freshBatch('prod-001', 10, '1900-01-01T00:00:00Z')

    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-001',
      quantity: 5,
      unit: 'pcs',
      unitPrice: 100,
      batchPicks: [{ batchId: batch.id, quantity: 2 }],
    })

    expect(item.allocations.map((a) => [a.batchId, a.quantity, a.pinned])).toEqual([
      [batch.id, 2, true],
      [batch.id, 3, false],
    ])
    // Строка покрыта целиком и ровно один раз: две доли об одной партии — два
    // решения, а не двойной счёт количества.
    expect(round2(item.allocations.reduce((sum, a) => sum + a.quantity, 0))).toBe(5)
  })
})

/**
 * К4, первый пункт задачи 9: строка умеет НАЗВАТЬ выбранную партию.
 *
 * Чип читает долю раскладки (`batchChipState` в `services/orderLineCells.ts`), а
 * доли строит сервер — поэтому и судить их надо вместе. Спека чипа над
 * фабричными долями проверяет правило; эта — что сервер правилу даёт то, из чего
 * оно считается, и что номер в доле тот же, что в списке предложений, а не
 * второе имя той же партии.
 */
describe('строка называет выбранную партию (чип)', () => {
  it('номер выбранной партии доезжает до чипа строки', async () => {
    const chosenOne = await freshBatch('prod-001', 5, '2026-01-01T00:00:00Z')
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-001',
      quantity: 2,
      unit: 'pcs',
      unitPrice: 100,
      batchPicks: [{ batchId: chosenOne.id, quantity: 2 }],
    })

    // Номер в доле — тот же, которым партию зовёт список предложений, то есть
    // тот же, что человек видел в диалоге. Второго имени у партии нет.
    const offer = mockGetBatchOffers('prod-001', { orderId, lineId: item.id }).find(
      (o) => o.batchId === chosenOne.id,
    )!
    expect(item.allocations[0]!.batchNumber).toBe(offer.batchNumber)
    expect(batchChipState(item)).toEqual({
      kind: 'picked',
      batchNumber: chosenOne.batchNumber,
      more: 0,
    })
  })

  it('две выбранные партии — номер первой и ещё одна', async () => {
    const first = await freshBatch('prod-001', 5, '2026-02-01T00:00:00Z')
    const second = await freshBatch('prod-001', 5, '2026-02-02T00:00:00Z')
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-001',
      quantity: 4,
      unit: 'pcs',
      unitPrice: 100,
      batchPicks: [
        { batchId: first.id, quantity: 2 },
        { batchId: second.id, quantity: 2 },
      ],
    })

    expect(batchChipState(item)).toEqual({
      kind: 'picked',
      batchNumber: first.batchNumber,
      more: 1,
    })
  })

  it('строка без выбора читается как «авто», хотя раскладка у неё есть', async () => {
    await freshBatch('prod-001', 10, '2026-03-01T00:00:00Z')
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-001',
      quantity: 2,
      unit: 'pcs',
      unitPrice: 100,
    })

    // Доли есть, и номера у них проставлены — «авто» здесь говорит отсутствие
    // выбора, а не пустая раскладка и не отсутствие номеров.
    expect(item.allocations.length).toBeGreaterThan(0)
    expect(item.allocations.every((a) => a.batchNumber !== null)).toBe(true)
    expect(batchChipState(item)).toEqual({ kind: 'auto' })
  })
})

describe('отказы, каждый своим кодом и без следа в заказе', () => {
  it('BATCH_PICK_NOT_FOUND — партии нет на складе', () => {
    const orderId = freshOrder()
    const error = refusalOf(() =>
      mockAddOrderItem(orderId, {
        productId: 'prod-001',
        quantity: 1,
        unit: 'pcs',
        unitPrice: 100,
        batchPicks: [{ batchId: 'whb-does-not-exist', quantity: 1 }],
      }),
    )
    expect([error.code, error.status]).toEqual(['BATCH_PICK_NOT_FOUND', 404])
    // Отказ ничего не оставил: ни строки, ни записи о дефиците, ни поднятой версии.
    expect(mockGetOrder(orderId)!.items).toEqual([])
  })

  it('BATCH_PRODUCT_MISMATCH — партия чужого товара', async () => {
    const foreign = await freshBatch('prod-002', 5)
    const orderId = freshOrder()
    const error = refusalOf(() =>
      mockAddOrderItem(orderId, {
        productId: 'prod-001',
        quantity: 1,
        unit: 'pcs',
        unitPrice: 100,
        batchPicks: [{ batchId: foreign.id, quantity: 1 }],
      }),
    )
    expect([error.code, error.status]).toEqual(['BATCH_PRODUCT_MISMATCH', 422])
    expect(mockGetOrder(orderId)!.items).toEqual([])
  })

  it('BATCH_PICK_EXCEEDS_FREE — пик больше свободного с учётом ЧУЖОГО резерва', async () => {
    const batch = await freshBatch('prod-001', 10)
    // Чужой резерв забирает 8 из 10. Свободно 2 — и это не число из головы:
    // его подтверждает тот же список предложений, что видит диалог.
    addReservation({
      id: `test-foreign-${batch.id}`,
      batchId: batch.id,
      offcutId: null,
      orderId: 'test-foreign-order',
      lineId: 'test-foreign-line',
      quantity: 8,
      createdAt: new Date().toISOString(),
    })
    const offer = mockGetBatchOffers('prod-001').find((o) => o.batchId === batch.id)!
    expect(offer.free).toBe(2)
    // У новой строки своего удержания нет — она ещё не сохранена.
    expect(offer.heldByLine).toBe(0)

    const orderId = freshOrder()
    const error = refusalOf(() =>
      mockAddOrderItem(orderId, {
        productId: 'prod-001',
        quantity: 5,
        unit: 'pcs',
        unitPrice: 100,
        batchPicks: [{ batchId: batch.id, quantity: 5 }],
      }),
    )
    expect([error.code, error.status]).toEqual(['BATCH_PICK_EXCEEDS_FREE', 422])
    expect(mockGetOrder(orderId)!.items).toEqual([])
  })

  it('BATCH_PICKS_EXCEED_QUANTITY — выбранное не помещается в количество строки', async () => {
    const batch = await freshBatch('prod-001', 10)
    const orderId = freshOrder()
    const error = refusalOf(() =>
      mockAddOrderItem(orderId, {
        productId: 'prod-001',
        quantity: 2,
        unit: 'pcs',
        unitPrice: 100,
        // Свободного хватает: 3 из 10 помещаются в партию, но не в строку из 2.
        batchPicks: [{ batchId: batch.id, quantity: 3 }],
      }),
    )
    expect([error.code, error.status]).toEqual(['BATCH_PICKS_EXCEED_QUANTITY', 422])
    expect(mockGetOrder(orderId)!.items).toEqual([])
  })

  it('чужой резерв уменьшает свободное, а пик ровно в свободное проходит', async () => {
    const batch = await freshBatch('prod-001', 10)
    addReservation({
      id: `test-foreign-fit-${batch.id}`,
      batchId: batch.id,
      offcutId: null,
      orderId: 'test-foreign-order',
      lineId: 'test-foreign-line',
      quantity: 6,
      createdAt: new Date().toISOString(),
    })
    // Свободно 4 после чужого резерва. Пик ровно в свободное принимается —
    // иначе отказ выше проверял бы не «сколько свободно», а «есть ли резерв».
    const orderId = freshOrder()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-001',
      quantity: 4,
      unit: 'pcs',
      unitPrice: 100,
      batchPicks: [{ batchId: batch.id, quantity: 4 }],
    })
    expect(item.allocations[0]!.batchId).toBe(batch.id)
    expect(item.allocations[0]!.quantity).toBe(4)
    expect(item.allocations[0]!.pinned).toBe(true)
  })
})

/**
 * Задача 5г и третий пункт задачи 6 плана: тот же выбор партий, но на СУЩЕСТВУЮЩЕЙ
 * строке — `PATCH /api/orders/:id/items/:id` с телом `batchPicks`.
 *
 * Проверяется не «поле доехало», а четыре вещи, ради которых правка заводилась:
 * раскладка пересобирается сервером (выбранное первым, остальное FIFO), `null`
 * возвращает строку к чистому FIFO, собственное удержание строки не считается
 * чужим резервом, и каждый отказ приходит своим кодом, не оставив следа.
 */
describe('выбор партий при правке строки', () => {
  it('кладёт выбранное первым, остальное добирает FIFO', async () => {
    // Партия поступила ПОЗЖЕ сидовых: сама очередь до неё не дошла бы, поэтому
    // её появление в голове раскладки может объясняться только выбором.
    const chosen = await freshBatch('prod-001', 10, '2026-07-01T00:00:00Z', 7)
    const { orderId, item } = lineOf(5)
    // До правки выбранной партии в раскладке нет вовсе — иначе проверка ниже
    // устраивалась бы бездействием.
    expect(item.allocations.some((a) => a.batchId === chosen.id)).toBe(false)
    expect(item.allocations.every((a) => a.pinned === false)).toBe(true)

    const patched = mockUpdateOrderItem(orderId, item.id, {
      batchPicks: [{ batchId: chosen.id, quantity: 2 }],
    })

    expect(patched.allocations[0]!.batchId).toBe(chosen.id)
    expect(patched.allocations[0]!.quantity).toBe(2)
    expect(patched.allocations[0]!.pinned).toBe(true)
    // Всё, что стоит за выбранным, — добор очереди, и он не помечен выбором.
    expect(patched.allocations.slice(1).every((a) => a.pinned === false)).toBe(true)
    // Строка покрыта ровно на своё количество: пересборка не теряет и не удваивает.
    expect(round2(patched.allocations.reduce((sum, a) => sum + a.quantity, 0))).toBe(5)
    // Себестоимость переехала вслед за выбором: дешёвая выбранная партия вошла в
    // средневзвешенную, и строка больше не стоит ровно столько, сколько стоила.
    expect(patched.unitCost).not.toBe(item.unitCost)
    // И доехала до хранилища, а не осталась в ответе.
    expect(shape(mockGetOrder(orderId)!.items[0]!)).toEqual(shape(patched))
  })

  it('batchPicks: null возвращает строку к чистому FIFO', async () => {
    const chosen = await freshBatch('prod-001', 10, '2026-07-02T00:00:00Z', 7)
    const { orderId, item } = lineOf(5, [{ batchId: chosen.id, quantity: 2 }])
    expect(item.allocations.some((a) => a.pinned)).toBe(true)

    const cleared = mockUpdateOrderItem(orderId, item.id, { batchPicks: null })

    // Ни одной доли, выбранной руками, не осталось.
    expect(cleared.allocations.some((a) => a.pinned)).toBe(false)
    // И раскладка та же, что получила бы строка, которую никто не выбирал: эталон
    // снимается такой же строкой в своём заказе, а не описывается словами.
    const { item: reference } = lineOf(5)
    expect(shape(cleared)).toEqual(shape(reference))
    expect(cleared.unitCost).toBe(reference.unitCost)
  })

  it('своё удержание строки входит в свободное, чужой резерв — нет', async () => {
    // Одна и та же партия, одно и то же число 8, разница только в том, ЧЬЁ это
    // удержание. Этим и доказывается, что предложения спрашиваются с `orderId` и
    // `lineId` строки: без них оба случая были бы отказом.
    const own = await freshBatch('prod-001', 10, '2026-07-03T00:00:00Z')
    const { orderId, item } = lineOf(10)
    addReservation({
      id: `test-own-${own.id}`,
      batchId: own.id,
      offcutId: null,
      orderId,
      lineId: item.id,
      quantity: 8,
      createdAt: new Date().toISOString(),
    })
    // Свободное глазами склада: без строки — 2, с нею — 10.
    expect(mockGetBatchOffers('prod-001').find((o) => o.batchId === own.id)!.free).toBe(2)
    const mine = mockGetBatchOffers('prod-001', { orderId, lineId: item.id }).find(
      (o) => o.batchId === own.id,
    )!
    expect([mine.free, mine.heldByLine]).toEqual([10, 8])

    const patched = mockUpdateOrderItem(orderId, item.id, {
      batchPicks: [{ batchId: own.id, quantity: 10 }],
    })
    expect(shape(patched)).toEqual([[own.id, 10, true]])

    // А чужой резерв того же размера на другой партии из свободного вычитается.
    const foreign = await freshBatch('prod-001', 10, '2026-07-04T00:00:00Z')
    addReservation({
      id: `test-foreign-patch-${foreign.id}`,
      batchId: foreign.id,
      offcutId: null,
      orderId: 'test-foreign-order',
      lineId: 'test-foreign-line',
      quantity: 8,
      createdAt: new Date().toISOString(),
    })
    const error = refusalOf(() =>
      mockUpdateOrderItem(orderId, item.id, {
        batchPicks: [{ batchId: foreign.id, quantity: 10 }],
      }),
    )
    expect([error.code, error.status]).toEqual(['BATCH_PICK_EXCEEDS_FREE', 422])
  })

  it('уменьшение количества режет хвост FIFO, а выбранное — последним и с конца', async () => {
    const chosen = await freshBatch('prod-001', 10, '2026-07-05T00:00:00Z', 7)
    const { orderId, item } = lineOf(5, [{ batchId: chosen.id, quantity: 2 }])
    expect(item.allocations[0]!.batchId).toBe(chosen.id)
    const fifoBefore = round2(
      item.allocations.filter((a) => !a.pinned).reduce((sum, a) => sum + a.quantity, 0),
    )
    expect(fifoBefore).toBe(3)

    // Сняли две единицы — ушли они из хвоста очереди, выбранное цело.
    const smaller = mockUpdateOrderItem(orderId, item.id, { quantity: 3 })
    expect(smaller.allocations[0]).toMatchObject({ batchId: chosen.id, quantity: 2, pinned: true })
    expect(
      round2(smaller.allocations.filter((a) => !a.pinned).reduce((sum, a) => sum + a.quantity, 0)),
    ).toBe(1)

    // Сняли ещё — очереди уже нет, и режется выбранное, тоже с конца.
    const smallest = mockUpdateOrderItem(orderId, item.id, { quantity: 1 })
    expect(shape(smallest)).toEqual([[chosen.id, 1, true]])
  })
})

describe('отказы правки — поимённо и без следа в строке', () => {
  /**
   * Отказ обязан оставить строку, удержания, дефицит и версию ровно такими, какими
   * они были, — §1 правило 6 контракта домена. Снимок снимается до запроса и
   * сверяется после: «строка не изменилась» проверяется сравнением, а не доверием.
   */
  async function expectNoTrace(
    setUp: () => Promise<{ orderId: string; item: OrderItem; body: { batchPicks: unknown } }>,
    code: string,
    status: number,
  ) {
    const { orderId, item, body } = await setUp()
    const before = mockGetOrder(orderId)!
    const allocationsBefore = structuredClone(before.items[0]!.allocations)
    const versionBefore = before.version
    const offersBefore = mockGetBatchOffers('prod-001').map((o) => [o.batchId, o.free])
    const shortagesBefore = await shortagesOf(orderId)

    const error = refusalOf(() =>
      mockUpdateOrderItem(orderId, item.id, body as Parameters<typeof mockUpdateOrderItem>[2]),
    )
    expect([error.code, error.status]).toEqual([code, status])

    const after = mockGetOrder(orderId)!
    expect(after.items[0]!.allocations).toEqual(allocationsBefore)
    expect(after.version).toBe(versionBefore)
    expect(mockGetBatchOffers('prod-001').map((o) => [o.batchId, o.free])).toEqual(offersBefore)
    expect(await shortagesOf(orderId)).toEqual(shortagesBefore)
  }

  it('BATCH_PICK_NOT_FOUND — партии нет на складе', async () => {
    await expectNoTrace(
      async () => ({
        ...lineOf(2),
        body: { batchPicks: [{ batchId: 'whb-does-not-exist', quantity: 1 }] },
      }),
      'BATCH_PICK_NOT_FOUND',
      404,
    )
  })

  it('BATCH_PRODUCT_MISMATCH — партия чужого товара', async () => {
    const foreign = await freshBatch('prod-002', 5)
    await expectNoTrace(
      async () => ({ ...lineOf(2), body: { batchPicks: [{ batchId: foreign.id, quantity: 1 }] } }),
      'BATCH_PRODUCT_MISMATCH',
      422,
    )
  })

  it('BATCH_PICK_EXCEEDS_FREE — пик больше свободного за вычетом чужого резерва', async () => {
    const batch = await freshBatch('prod-001', 10, '2026-07-06T00:00:00Z')
    addReservation({
      id: `test-foreign-free-${batch.id}`,
      batchId: batch.id,
      offcutId: null,
      orderId: 'test-foreign-order',
      lineId: 'test-foreign-line',
      quantity: 8,
      createdAt: new Date().toISOString(),
    })
    expect(mockGetBatchOffers('prod-001').find((o) => o.batchId === batch.id)!.free).toBe(2)
    await expectNoTrace(
      async () => ({ ...lineOf(5), body: { batchPicks: [{ batchId: batch.id, quantity: 5 }] } }),
      'BATCH_PICK_EXCEEDS_FREE',
      422,
    )
  })

  it('BATCH_PICKS_EXCEED_QUANTITY — выбранное не помещается в количество строки', async () => {
    const batch = await freshBatch('prod-001', 10, '2026-07-07T00:00:00Z')
    // Свободного хватает: 3 из 10 помещаются в партию, но не в строку из 2.
    await expectNoTrace(
      async () => ({ ...lineOf(2), body: { batchPicks: [{ batchId: batch.id, quantity: 3 }] } }),
      'BATCH_PICKS_EXCEED_QUANTITY',
      422,
    )
  })
})
