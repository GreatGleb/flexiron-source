import { describe, it, expect, afterEach } from 'vitest'
import { mockAddOrderItem, mockCreateOrder, mockGetOrder, mockUpdateOrderItem } from './orders'
import { mockGetClients } from './clients'
import { mockGetSettings, mockPatchConstants } from './settings'
import { priceIn } from '@/domain/measure'
import { uomIdFromOrderLineUnit } from '@/domain/uom'

/**
 * Р3: мера строки берёт факты ЗАКРЕПЛЁННОЙ партии — и Р1: цена за единицу цены
 * товара переживает эту смену.
 *
 * Два правила, одна спека, потому что проверяются они одним и тем же действием:
 * выбор партии переписывает меру, а мера — это то, через что цена за единицу
 * строки и цена за единицу цены переводятся друг в друга. Разъедини их — и
 * «мера сменилась» проверялось бы на строке, у которой денег нет, а «цена
 * устояла» — на строке, у которой мера не менялась.
 *
 * Стенд — засеянные данные, а не выдуманные числа (Л4):
 * - `prod-004` (труба 100×5): склад и продажа в метрах, номинальный хлыст 6 м,
 *   номинальный вес 11,71 кг/м, единица цены — тонна;
 * - `whb-077` — партия того же товара с ДРУГОЙ фактической длиной хлыста (12 м)
 *   и ДРУГИМ фактическим весом (11,48 кг/м);
 * - `whb-078` — вторая такая же партия (12 м, 11,95 кг/м): нужна, чтобы
 *   проверить, что ДВА пика меру не трогают;
 * - `prod-027` с партией `whb-020` (12 м против номинала 6 м) — товар БЕЗ
 *   единицы цены: якорить нечего.
 */
const NOMINAL_PIECE_M = 6
const NOMINAL_KG_PER_M = 11.71
const ACTUAL_KG_PER_M = 11.48
const ACTUAL_PIECE_M = 12

function freshOrderId(): string {
  const client = mockGetClients()[0]!
  return mockCreateOrder({ clientId: client.id, documentType: 'local' }).id
}

/** Цена за единицу цены товара — то самое число, которое обязано не двигаться. */
function pricePerPriceUom(item: {
  unit: string
  priceUomId: string | null
  measure: Parameters<typeof priceIn>[3]
  manualUnitPrice: number | null
  namedUnitPrice: number | null
}): number {
  const stored = item.manualUnitPrice ?? item.namedUnitPrice
  expect(stored).not.toBeNull()
  expect(item.priceUomId).not.toBeNull()
  const value = priceIn(stored!, uomIdFromOrderLineUnit(item.unit), item.priceUomId!, item.measure)
  expect(value).not.toBeNull()
  return value!
}

afterEach(() => {
  // Основание веса — настройка арендатора, общая на весь модуль: тест, который
  // её поднял, обязан вернуть умолчание, иначе соседняя спека получит чужое.
  mockPatchConstants({ weightBasis: 'theoretical' })
})

describe('мера строки берёт факты закреплённой партии (Р3)', () => {
  it('умолчание основания веса в сиде настроек — теоретическое', () => {
    // Ставит его `'actual'` только тот тест, которому это нужно, и возвращает
    // обратно. Правило «фактический вес — по настройке» нечего проверять, если
    // настройка молча переехала в сиде.
    expect(mockGetSettings().constants.weightBasis).toBe('theoretical')
  })

  it('пик одной партии даёт количество строки по фактическому хлысту, а не по номиналу', () => {
    // Строка в ШТУКАХ, пик — в единице ПАРТИИ (метры). 24 м партии с хлыстом
    // 12 м — это две штуки; номинальная мера товара (6 м) насчитала бы четыре,
    // то есть вдвое больше железа, чем выбрал человек.
    const orderId = freshOrderId()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-004',
      quantity: 4,
      unit: 'pcs',
      unitPrice: 200,
      batchPicks: [{ batchId: 'whb-077', quantity: 24 }],
    })

    expect(item.measure!.source).toBe('batch')
    expect(item.measure!.perBase['uom-pcs']).toBeCloseTo(1 / ACTUAL_PIECE_M, 12)
    const pinned = item.allocations.filter((a) => a.pinned)
    expect(pinned).toHaveLength(1)
    expect(pinned[0]!.batchId).toBe('whb-077')
    expect(pinned[0]!.quantity).toBe(24 / ACTUAL_PIECE_M)
    // И это не «почти то же самое»: по номиналу вышло бы вчетверо от хлыста.
    expect(pinned[0]!.quantity).not.toBe(24 / NOMINAL_PIECE_M)
  })

  it('длина хлыста партии берётся и при теоретическом основании веса, вес — нет', () => {
    const orderId = freshOrderId()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-004',
      quantity: 50,
      unit: 'm',
      unitPrice: 20,
      batchPicks: [{ batchId: 'whb-077', quantity: 50 }],
    })

    // Хлыст — от партии…
    expect(item.measure!.perBase['uom-pcs']).toBeCloseTo(1 / ACTUAL_PIECE_M, 12)
    // …вес — номинальный: основание веса теоретическое.
    expect(item.measure!.perBase['uom-kg']).toBe(NOMINAL_KG_PER_M)
    expect(mockGetOrder(orderId)!.totalWeight).toBe(50 * NOMINAL_KG_PER_M)
  })

  it('фактический вес партии берётся только при основании веса «фактическое»', () => {
    mockPatchConstants({ weightBasis: 'actual' })
    const orderId = freshOrderId()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-004',
      quantity: 50,
      unit: 'm',
      unitPrice: 20,
      batchPicks: [{ batchId: 'whb-077', quantity: 50 }],
    })

    expect(item.measure!.perBase['uom-kg']).toBe(ACTUAL_KG_PER_M)
    // Тонна следует за килограммом: иначе в мере одной строки в тонне было бы
    // не тысяча килограммов, и цена за тонну считалась бы по номиналу.
    expect(item.measure!.perBase['uom-t']).toBeCloseTo(ACTUAL_KG_PER_M / 1000, 12)
    expect(mockGetOrder(orderId)!.totalWeight).toBe(50 * ACTUAL_KG_PER_M)
  })

  it('два пика оставляют меру номинальной', () => {
    mockPatchConstants({ weightBasis: 'actual' })
    const orderId = freshOrderId()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-004',
      quantity: 50,
      unit: 'm',
      unitPrice: 20,
      batchPicks: [
        { batchId: 'whb-077', quantity: 20 },
        { batchId: 'whb-078', quantity: 30 },
      ],
    })

    // У двух партий хлысты и веса СВОИ: взять длину у одной значило бы соврать
    // про другую. Поэтому мера остаётся товарной.
    expect(item.measure!.source).toBe('product')
    expect(item.measure!.perBase['uom-pcs']).toBeCloseTo(1 / NOMINAL_PIECE_M, 12)
    expect(item.measure!.perBase['uom-kg']).toBe(NOMINAL_KG_PER_M)
  })

  it('пустой выбор оставляет меру номинальной', () => {
    mockPatchConstants({ weightBasis: 'actual' })
    const orderId = freshOrderId()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-004',
      quantity: 50,
      unit: 'm',
      unitPrice: 20,
      batchPicks: [],
    })

    expect(item.measure!.source).toBe('product')
    expect(item.measure!.perBase['uom-kg']).toBe(NOMINAL_KG_PER_M)
  })

  it('правка `batchPicks: null` возвращает номинальную меру', () => {
    mockPatchConstants({ weightBasis: 'actual' })
    const orderId = freshOrderId()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-004',
      quantity: 50,
      unit: 'm',
      unitPrice: 20,
      batchPicks: [{ batchId: 'whb-077', quantity: 50 }],
    })
    expect(item.measure!.perBase['uom-kg']).toBe(ACTUAL_KG_PER_M)

    const back = mockUpdateOrderItem(orderId, item.id, { batchPicks: null })

    expect(back.measure!.source).toBe('product')
    expect(back.measure!.perBase['uom-kg']).toBe(NOMINAL_KG_PER_M)
    expect(back.measure!.perBase['uom-pcs']).toBeCloseTo(1 / NOMINAL_PIECE_M, 12)
    expect(back.allocations.every((a) => !a.pinned)).toBe(true)
  })
})

describe('якорь Р1: цена за единицу цены товара переживает смену меры', () => {
  it('цена за тонну та же, а сумма строки меняется ровно как количество в тоннах', () => {
    mockPatchConstants({ weightBasis: 'actual' })
    const orderId = freshOrderId()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-004',
      quantity: 50,
      unit: 'm',
      unitPrice: 20,
      // Партия не названа: строка начинается на номинальной мере.
    })
    expect(item.priceUomId).toBe('uom-t')
    expect(item.measure!.perBase['uom-kg']).toBe(NOMINAL_KG_PER_M)

    // Цена за тонну выводится через вес ОДНОЙ единицы строки — метра, а не
    // хлыста: 20 €/м ÷ 0,01171 т/м. Через вес хлыста (шесть метров) вышло бы
    // число в шесть раз меньше, и якорь держал бы не то, что человек назвал.
    const perTonneBefore = pricePerPriceUom(item)
    expect(perTonneBefore).toBeCloseTo(20 / (NOMINAL_KG_PER_M / 1000), 6)
    const totalBefore = item.totalPrice
    expect(totalBefore).toBe(1000)

    const picked = mockUpdateOrderItem(orderId, item.id, {
      batchPicks: [{ batchId: 'whb-077', quantity: 50 }],
    })

    // Мера действительно сменилась…
    expect(picked.measure!.perBase['uom-kg']).toBe(ACTUAL_KG_PER_M)
    // …хранимая цена за МЕТР вслед за ней сдвинулась…
    expect(picked.namedUnitPrice).not.toBe(20)
    expect(picked.namedUnitPrice).toBeCloseTo(20 * (ACTUAL_KG_PER_M / NOMINAL_KG_PER_M), 9)
    // …а цена за ТОННУ — та же, что назвал человек.
    expect(pricePerPriceUom(picked)).toBeCloseTo(perTonneBefore, 6)

    // Сумма строки изменилась ровно на столько, на сколько изменился вес тех же
    // пятидесяти метров: 0,5855 т стали 0,574 т.
    const tonnesBefore = 50 * (NOMINAL_KG_PER_M / 1000)
    const tonnesAfter = 50 * (ACTUAL_KG_PER_M / 1000)
    expect(picked.totalPrice).toBeCloseTo(
      Math.round(totalBefore * (tonnesAfter / tonnesBefore) * 100) / 100,
      2,
    )
    expect(picked.totalPrice).toBeCloseTo(perTonneBefore * tonnesAfter, 2)

    // И обратно: снятый выбор возвращает и меру, и цену за метр.
    const back = mockUpdateOrderItem(orderId, item.id, { batchPicks: null })
    expect(back.namedUnitPrice).toBeCloseTo(20, 9)
    expect(pricePerPriceUom(back)).toBeCloseTo(perTonneBefore, 6)
    expect(back.totalPrice).toBe(totalBefore)
  })

  it('цена, названная руками, якорится тем же правилом, что и цена каталога', () => {
    mockPatchConstants({ weightBasis: 'actual' })
    const orderId = freshOrderId()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-004',
      quantity: 50,
      unit: 'm',
      unitPrice: 20,
    })
    // 🔒 — цена названа рукой и за себестоимостью больше не идёт.
    const locked = mockUpdateOrderItem(orderId, item.id, { manualUnitPrice: 25 })
    expect(locked.manualUnitPrice).toBe(25)
    const perTonneBefore = pricePerPriceUom(locked)

    const picked = mockUpdateOrderItem(orderId, item.id, {
      batchPicks: [{ batchId: 'whb-077', quantity: 50 }],
    })

    expect(picked.manualUnitPrice).not.toBe(25)
    expect(picked.namedUnitPrice).toBeNull()
    expect(pricePerPriceUom(picked)).toBeCloseTo(perTonneBefore, 6)
  })

  it('без единицы цены хранимая цена не трогается вовсе', () => {
    mockPatchConstants({ weightBasis: 'actual' })
    // `prod-027`: единицы цены у товара нет, и цена названа за единицу строки.
    // Якорить нечего — значит и переписывать нечего, даже когда мера сменилась.
    const orderId = freshOrderId()
    const item = mockAddOrderItem(orderId, {
      productId: 'prod-027',
      quantity: 50,
      unit: 'm',
      unitPrice: 35,
    })
    expect(item.priceUomId).toBeNull()
    const storedBefore = item.namedUnitPrice

    const picked = mockUpdateOrderItem(orderId, item.id, {
      batchPicks: [{ batchId: 'whb-020', quantity: 50 }],
    })

    // Мера сменилась — у партии свой хлыст (12 м против номинальных 6 м)…
    expect(picked.measure!.source).toBe('batch')
    expect(picked.measure!.perBase['uom-pcs']).toBeCloseTo(1 / ACTUAL_PIECE_M, 12)
    // …а хранимая цена осталась ровно той же.
    expect(picked.namedUnitPrice).toBe(storedBefore)
    expect(picked.manualUnitPrice).toBeNull()
  })
})
