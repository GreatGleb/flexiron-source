import {
  MATERIAL_ERROR_CODE,
  computeCuttingConsumption,
  isCountedBatchUnit,
  isLinearBatchUnit,
  resolveOffcutMaterial,
} from '@/domain/cutting'
import { roundQuantity } from '@/domain/quantity'
import type {
  WarehouseBatch,
  WarehouseOffcut,
  OffcutStatus,
  WarehouseMovement,
  MovementListItem,
  MovementType,
  WarehouseDeficit,
  DeficitListResponse,
  StockOverviewItem,
  StockAuditEntry,
  CuttingOperation,
  BatchStatusAggregate,
  BatchActiveSale,
  StockOverviewResponse,
  StockPatchPayload,
  BatchListResponse,
  BatchListItem,
  BatchCreatePayload,
  BatchPatchPayload,
  OffcutListResponse,
  OffcutOffer,
  OffcutCreatePayload,
  OffcutPatchPayload,
  MovementListResponse,
  DeficitCreatePayload,
  DeficitPatchPayload,
} from '@/types/warehouse'
import { ApiRequestError, type PaginatedResponse } from '@/types/api'
import type { TranslatedString } from '@/types/i18n'
import type { Uom, Currency } from '@/types/settings'
import { STORE as PRODUCTS_STORE, registerProductBatchLookup } from './products'
import { notifyBatchReceived, notifyStockDeficit } from './notifications'
import { MOCK_SETTINGS, mockGetSettings } from './settings'
import {
  mockBatches as mockBatchesData,
  mockOffcuts as mockOffcutsData,
  mockMovements as mockMovementsData,
  mockDeficit as mockDeficitData,
  mockStockOverview as mockStockOverviewData,
} from '@/mocks/warehouse'
import {
  allocateFifo,
  computeAvailable,
  round2,
  type FifoBatch,
  type FifoResult,
} from '@/domain/orderPricing'
import { reservedOn, reservedForLineOnBatch } from './reservations'
import { measureForProduct, offcutAllocation } from '@/services/orderLines'
import type { OrderLineAllocation } from '@/types/order'
import { priceIn } from '@/domain/measure'
import { compareDocumentNumbers } from '@/services/documentNumbers'
import { sealAuditIds, type AuditSeeded } from '@/mocks/auditIds'
import type { AuditSource } from '@/types/audit'
import { shiftAuditSeries } from './auditClock'

/**
 * The one currency the warehouse layer speaks (contract §7.1).
 *
 * Currencies coexist in this system and nothing converts between them — there is
 * no rate anywhere, and that is a decision, not a gap. So the border is drawn at
 * the warehouse: a batch is priced in the base currency or it is not priced at
 * all. A purchase in another currency stays on the purchase trail, where it is a
 * record of what was paid, and never becomes the price of goods on the shelf.
 */
const BASE_CURRENCY: string =
  (MOCK_SETTINGS.currencies as Currency[]).find((c) => c.isDefault)?.code ??
  MOCK_SETTINGS.constants.defaultCurrency

// ─── Helpers to resolve code strings to UUIDs from settings ──────────────
function _resolveUomId(code: string): string {
  const uom = (MOCK_SETTINGS.uoms as Uom[]).find(
    (u) => u.code.en === code || u.code.ru === code || u.code.lt === code,
  )
  return uom?.id ?? code
}
function _resolveCurrencyId(code: string): string {
  const cur = (MOCK_SETTINGS.currencies as Currency[]).find((c) => c.code === code)
  return cur?.id ?? code
}

// ─── In-memory stores ───────────────────────────────────────────────────────

/** Normalize static mock batch data: convert code strings like 'pcs'/'EUR'
 *  in receivedUnitId/receivedCurrencyId to proper UUIDs from settings,
 *  and set default marginPercent if missing. */
function _normalizeBatchAudit(b: WarehouseBatch): WarehouseBatch {
  if (
    b.receivedUnitId &&
    !b.receivedUnitId.startsWith('uom-') &&
    !b.receivedUnitId.startsWith('cur-')
  ) {
    b.receivedUnitId = _resolveUomId(b.receivedUnitId)
  }
  if (
    b.receivedCurrencyId &&
    !b.receivedCurrencyId.startsWith('cur-') &&
    !b.receivedCurrencyId.startsWith('uom-')
  ) {
    b.receivedCurrencyId = _resolveCurrencyId(b.receivedCurrencyId)
  }
  // Default marginPercent from settings if not set
  if (b.marginPercent == null) {
    b.marginPercent = MOCK_SETTINGS.constants.defaultMargin
  }
  return b
}

/**
 * A batch does not own the product's name — the catalogue does.
 *
 * Each seeded batch used to carry its own, and they had drifted: prod-001 was
 * "Steel Sheet 3mm" in the catalogue, "Лист стальной 2мм" on the batch and
 * "Stainless steel sheet 2mm" on the stock row. The warehouse journal then signed a
 * steel sheet write-off as "Oxygen gas". Until 2026-08-27 that was patched HERE, by
 * overwriting the stored copy on load — which repaired the symptom and kept the
 * field. Пункт 4e removed the field instead: nothing stores a product's name any
 * more, and the screens ask the catalogue at display time (`@/domain/product`).
 *
 * What is left is what a server does anyway — search and sort by a name it holds in
 * another table. Читается, не пишется.
 */
function _productName(productId: string): TranslatedString | null {
  return PRODUCTS_STORE.find((p) => p.id === productId)?.name ?? null
}

/** Одна строка правила «искать по имени товара» — на партии, обрезки и движения. */
function _matchesProductName(productId: string, query: string): boolean {
  const name = _productName(productId)
  if (!name) return false
  return (
    name.ru.toLowerCase().includes(query) ||
    name.en.toLowerCase().includes(query) ||
    name.lt.toLowerCase().includes(query)
  )
}

/** И одна строка правила «сортировать по имени товара» — тем же трём спискам. */
function _compareProductName(a: { productId: string }, b: { productId: string }): number {
  return (_productName(a.productId)?.en ?? '').localeCompare(_productName(b.productId)?.en ?? '')
}

/** Stable 0…1 from a string — so the same batch always costs the same. */
function _seedFrom(text: string): number {
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return ((hash >>> 0) % 10000) / 10000
}

/**
 * A batch is bought to be sold, and the two numbers have to live in one world.
 *
 * The seeded batches were priced with no reference to the catalogue, so the
 * warehouse held a pipe at 1 000,00 that the catalogue sells at 45,00, and a coil
 * at 9,50 against a price of 185 000,00. Every order line drawing on them showed a
 * margin of −91% or +2 106%, and one demo line in six was sold below cost. The
 * arithmetic was right every time; the data it ran on was nonsense, in the one
 * place the demo exists to explain.
 *
 * Reconciled here for the same reason the drifted product names are, a few lines
 * up: one catalogue, one truth, settled at load. The spread between batches is
 * kept — that is what makes FIFO worth showing — and a product the catalogue does
 * not price keeps whatever it was seeded with, because there is nothing to anchor
 * it to.
 */
function _resolveBatchCost(batch: WarehouseBatch): void {
  const product = PRODUCTS_STORE.find((p) => p.id === batch.productId)
  const price = product?.price
  if (product == null || price == null || price <= 0) return
  // Каталожная цена названа за ЕДИНИЦУ ЦЕНЫ товара (`priceUomId`) — у арматуры
  // за тонну, — а партия лежит и стоит в своей единице (`batch.uomId`). Доля от
  // цены за тонну, записанная как цена за метр, и есть тот самый «один мир» из
  // абзаца выше, вывернутый наизнанку: та же строка заказа показала бы маржу в
  // тысячи процентов, только знаком наружу.
  //
  // Перевод — `priceIn` домена на снимке меры товара, ровно той же функцией,
  // какой строка заказа снимает меру себе. Место перевода здесь одно, своего
  // деления и своих множителей нет: второй экземпляр правила разошёлся бы с
  // первым на первой же правке.
  //
  // Пути до единицы партии в мере нет — переводить некуда, и остаётся прежнее
  // число — ровно как у `catalogueProducts` в моке заказов. Это НЕ «оставить
  // партии засеянную цену»: на момент этой задачи у 28 партий из 98 единица
  // партии до меры товара не доставала (партия в кг у товара, который хранится в
  // штуках, — дефект самих данных полки), и ранний выход вернул бы им засеянные с
  // потолка числа — лазер за 185 000,00 против себестоимости 9,50, то есть наценку
  // в 1 947 268 %, которую абзац выше и называет причиной своего существования.
  // С 2026-12-15 партии сида лежат в складской единице товара (БАГ-02,
  // `roo_code/plans/bugs/metal-trader-stage1-bugs.md`, страж `batch-units.spec.ts`),
  // а ветка «пути нет» остаётся на случай партии, у которой его действительно нет.
  const inBatchUnit =
    priceIn(
      price,
      product.priceUomId ?? batch.uomId,
      batch.uomId,
      measureForProduct(product, _SEED_CONVERSIONS),
    ) ?? price
  if (inBatchUnit <= 0) return
  // 58–84% of the selling price: a trade that pays for itself, with room for the
  // odd bad buy the deficit and margin reports exist to show.
  const unitPrice = round2(inBatchUnit * (0.58 + _seedFrom(batch.id) * 0.26))
  if (unitPrice <= 0) return
  // The purchase trail is a record of the same money in the supplier's currency
  // and unit, so it moves by the same factor rather than being invented afresh.
  const factor = batch.unitPrice != null && batch.unitPrice > 0 ? unitPrice / batch.unitPrice : 1
  if (batch.receivedUnitPrice != null) {
    batch.receivedUnitPrice = round2(batch.receivedUnitPrice * factor)
  }
  batch.unitPrice = unitPrice
  batch.totalCost = round2(batch.quantity * unitPrice)
}

// The batch seeds carry no ids either — they are sealed here rather than in the
// seed file only because that file has never been annotated with its own type.
const rawBatches = sealAuditIds(mockBatchesData as unknown as AuditSeeded<WarehouseBatch>[], 'bch')
// Справочник пересчёта снимается один раз на загрузку, а не на каждую из партий:
// `mockGetSettings` отдаёт копию всех настроек, и сто пятьдесят девять копий
// одного и того же ответа были бы платой ни за что. Настройки на этот момент уже
// собраны — `MOCK_SETTINGS` выше импортирован из того же модуля.
const _SEED_CONVERSIONS = mockGetSettings().conversions
for (const b of rawBatches) {
  _normalizeBatchAudit(b)
  _resolveBatchCost(b)
}
const batchStore: WarehouseBatch[] = rawBatches
const offcutStore: WarehouseOffcut[] = [...mockOffcutsData]
const movementStore: WarehouseMovement[] = [...mockMovementsData]
for (const m of movementStore) {
  // A movement is the batch changing hands, so it is priced at what the batch
  // costs. Left alone, the journal would go on quoting the figure the batch no
  // longer carries, and the two screens showing it would disagree.
  const batch = batchStore.find((b) => b.id === m.batchId)
  if (batch && batch.unitPrice != null) {
    m.unitPrice = batch.unitPrice
    m.totalCost = round2(m.quantity * batch.unitPrice)
  }
}
const deficitStore: WarehouseDeficit[] = [...mockDeficitData]
const stockStore: StockOverviewItem[] = [...mockStockOverviewData]

/**
 * Три сидовые заметки дефицита, которые описывают ПОКУПКУ, а не заказ клиента.
 *
 * `recordShortage` пишет ссылку на заказ в форме `Order <orderId>` — и по этой
 * форме дефицит потом и находят, и снимают при удалении строки или заказа. Три
 * seeded-записи писали `Order placed, delivery expected`, `Order placed with the
 * supplier` и `Order fulfilled`: это описание СОСТОЯНИЯ покупки, а не адрес
 * заказа, — но с точки зрения регулярки, которой ищут ссылки, слова совпали.
 * Проба «на списке покупок нет дефицита несуществующего заказа»
 * (`order-audit-ledger-orphans.spec.ts`, FINDING 22) читала эти три фразы как
 * ссылки на заказы `fulfilled`, `placed, delivery expected`, `placed with the
 * supplier` — заказов с такими id нет, и проба справедливо краснела.
 *
 * Правка не в тесте, а в данных: фраза сохраняет смысл («закупка размещена»), но
 * префикс `Purchase ` снимает совпадение с форматом ссылки `Order <id>`. Это то
 * же правило, что у кодов отказа: ни одно имя не должно содержать другое, иначе
 * одна и та же строка читается двумя способами (см. §2 соглашений).
 */
const DEFICIT_NOTES_BY_PURCHASE: Record<string, string> = {
  'whd-002': 'Purchase order placed, delivery expected',
  'whd-007': 'Purchase order placed with the supplier',
  'whd-020': 'Purchase order fulfilled',
}
for (const deficit of deficitStore) {
  const asPurchase = DEFICIT_NOTES_BY_PURCHASE[deficit.id]
  if (asPurchase) deficit.notes = asPurchase
}

// Track IDs of pre-existing mock entities so we can distinguish them
// from dynamically created ones (e.g. to avoid generating fake audit data for new entities)
const preExistingMovementIds = new Set(mockMovementsData.map((m) => m.id))

// ─── The five warehouse logs ride the demo clock ────────────────────────────
//
// Five series, five ends, five shifts: their newest entries were 2025-05-10
// (batches), 2025-04-05 (stock), 2025-04-01 (deficit), 2025-01-20 (offcuts) and
// 2025-01-15 (movements). One shared end would leave the last two a year and a half
// behind, which is the whole reason `demoShiftDays` takes the end as a parameter.
//
// Movements are shifted HERE, on the seed, and not through `getOrCreateMovementAudit`:
// that accessor copies the seed into `movementAuditStore` on first read, and the copy
// is what the card and the feed are served. Shift the seed before anything reads it
// and the copy inherits the shift; shift the copy instead and the seed stays behind,
// which is two truths about one log. Every caller of that accessor runs at request
// time, never at module load, so "before anything reads it" is here.
shiftAuditSeries(stockStore.map((item) => item.auditLog))
shiftAuditSeries(batchStore.map((batch) => batch.auditLog))
shiftAuditSeries(offcutStore.map((offcut) => offcut.auditLog))
shiftAuditSeries(movementStore.map((movement) => movement.auditLog))
shiftAuditSeries(deficitStore.map((deficit) => deficit.auditLog))

let batchSeq = batchStore.length + 1
let offcutSeq = offcutStore.length + 1
let movementSeq = movementStore.length + 1
let deficitSeq = deficitStore.length + 1

// ─── Helper: get current value of a specific aggregate from movements ─────
function getAggregateQty(batchId: string, targetType: string): number {
  const movements = movementStore.filter((m) => m.batchId === batchId)
  let qty = 0
  for (const m of movements) {
    if (m.type === 'receipt' || m.type === 'transfer') continue
    if (m.type === 'correction') continue
    if (movesOffcut(m)) continue
    if (m.type === targetType) qty += m.quantity
    else if (m.type === 'return' && m.referenceType === targetType) qty -= m.quantity
  }
  // Apply corrections for this type
  for (const m of movements) {
    if (m.type !== 'correction' || m.referenceType !== targetType) continue
    qty = m.quantity
  }
  return qty
}

// ─── Compute batch status from aggregate distribution ─────────────────────
// Rules:
//   receipt > 0 AND no other aggregates → 'available'
//   receipt > 0 AND other aggregates exist → 'partial'
//   receipt = 0 AND other aggregates exist → 'depleted'
/** Map aggregate type → batch status when 100% of goods are in that type */
const AGGREGATE_TO_STATUS: Record<string, string> = {
  receipt: 'available',
  storage: 'in_storage',
  production: 'in_production',
  sale: 'sold',
  'write-off': 'scrapped',
  expense: 'expensed',
  'return-to-supplier': 'returned_to_supplier',
  offcut: 'converted_to_offcuts',
}

/**
 * Статус КУСКА по типу движения — то же правило, что `AGGREGATE_TO_STATUS` говорит про
 * партию, сказанное про неделимую штуку.
 *
 * Отдельная запись, а не производная от той: у куска нет `receipt` (он не приходит от
 * поставщика, его отрезают) и нет `converted_to_offcuts` (кусок из куска в этой модели не
 * режут) — зато есть `return`, которого у агрегатов партии быть не может: партия
 * возвращённое кладёт в остаток числом, а кусок возвращается на полку целиком.
 *
 * `offcut` здесь не нужен намеренно: это движение самой резки, и оно рождает кусок
 * `available` — тем же `mockCreateOffcut`, который его пишет. `movesOffcut` этот тип
 * отсекает раньше.
 */
const OFFCUT_STATUS_BY_MOVEMENT: Readonly<Record<string, OffcutStatus>> = {
  sale: 'sold',
  'write-off': 'scrapped',
  production: 'in_production',
  expense: 'expensed',
  storage: 'in_storage',
  'return-to-supplier': 'returned_to_supplier',
  return: 'available',
}

function computeBatchStatus(batch: WarehouseBatch): string {
  const movements = movementStore.filter((m) => m.batchId === batch.id)
  const byType: Record<string, number> = {}

  for (const m of movements) {
    if (m.type === 'receipt' || m.type === 'transfer') continue
    if (m.type === 'correction') continue
    // Движение по куску партию не двигает — см. `movesOffcut`. В агрегат партии оно
    // положило бы тот же металл второй раз: он уже посчитан движением `offcut`.
    if (movesOffcut(m)) continue
    if (m.type === 'return') {
      const reduceType = m.referenceType || ''
      if (reduceType && OUTGOING_MOVEMENT_TYPES.has(reduceType))
        byType[reduceType] = (byType[reduceType] || 0) - m.quantity
      continue
    }
    if (OUTGOING_MOVEMENT_TYPES.has(m.type)) byType[m.type] = (byType[m.type] || 0) + m.quantity
  }
  // Second pass: corrections set aggregate directly
  for (const m of movements) {
    if (m.type !== 'correction' || !m.referenceType || m.referenceType === 'receipt') continue
    if (OUTGOING_MOVEMENT_TYPES.has(m.referenceType)) byType[m.referenceType] = m.quantity
  }

  // Find which single aggregate has 100% of goods
  const nonZero = Object.entries(byType).filter(([, q]) => q > 0)
  const hasReceipt = batch.quantityRemaining > 0

  // If receipt is the ONLY aggregate → 'available'
  if (hasReceipt && nonZero.length === 0) return 'available' as const

  // If receipt + other aggregates → 'partial'
  if (hasReceipt && nonZero.length > 0) return 'partial' as const

  // No receipt: check if goods are 100% in one other aggregate
  if (!hasReceipt && nonZero.length === 1) {
    return AGGREGATE_TO_STATUS[nonZero[0]![0]] || 'depleted'
  }

  // No receipt, multiple aggregates or none → 'depleted'
  return 'depleted'
}

/**
 * Типы движений, уносящие металл с партии.
 *
 * ОДИН список на два правила: по нему `writeMovement` списывает при записи, и по нему же
 * остаток пересчитывается из журнала. Разойдись они — и пересчёт «вернул» бы партии то,
 * что при записи с неё ушло: молча и только после пересборки хранилища. Резка пишет
 * `offcut` на куски и `write-off` на пропил с отходом — оба здесь.
 */
const OUTGOING_MOVEMENT_TYPES: ReadonlySet<string> = new Set([
  'sale',
  'expense',
  'write-off',
  'production',
  'return-to-supplier',
  'storage',
  'offcut',
])

/**
 * Двигает ли движение КУСОК, а не партию.
 *
 * Материал куска уходит с партии ровно один раз — движением `offcut`, то есть самой
 * резкой. Всё, что случается с куском ПОСЛЕ неё — продажа, списание, возврат отменённой
 * отгрузки, — происходит с куском: он лежит на полке отдельно от своей партии, и вычесть
 * его из неё второй раз значило бы уничтожить металл, которого там уже нет. Партия в
 * таком движении названа для происхождения — тем же приёмом, что у переноса куска
 * (`transfer` в `writeMovement`): `batchId` на движении это его родитель, и родитель при
 * этом стоит.
 *
 * Одна функция на все места, где журнал превращается в число партии: списание при записи,
 * пересчёт остатка из журнала, агрегаты и статус. Разойдись они — и партия «вернула» бы
 * себе кусок при следующей пересборке хранилища: молча и только после перезагрузки.
 */
function movesOffcut(m: { type: string; offcutId?: string | null }): boolean {
  return m.offcutId != null && m.type !== 'offcut'
}

/** Уносит ли движение металл С ПАРТИИ: тип уносящий И двигает оно партию, а не кусок. */
function takesFromBatch(m: { type: string; offcutId?: string | null }): boolean {
  return OUTGOING_MOVEMENT_TYPES.has(m.type) && !movesOffcut(m)
}

/**
 * Приводит остатки и статусы партий в согласие с журналом движений.
 *
 * Вызывается один раз при загрузке модуля — и вызываема из тестов, потому что это
 * инвариант, а не разовая инициализация: остаток, посчитанный из журнала целиком, обязан
 * совпадать с остатком, полученным вычитаниями по одному движению. Бэкенд сделает
 * ровно этот пересчёт при старте с сохранённого журнала.
 */
export function syncBatchQuantities() {
  for (const batch of batchStore) {
    const movements = movementStore.filter((m) => m.batchId === batch.id)
    let remaining = batch.quantity
    for (const m of movements) {
      if (takesFromBatch(m)) {
        remaining -= m.quantity
      } else if (m.type === 'return' && !movesOffcut(m)) {
        remaining += m.quantity
      }
    }
    // Округление тем же правилом, что при записи: иначе сумма журнала и цепочка
    // вычитаний разойдутся в последних битах, и «тот же остаток» перестанет быть тем же.
    batch.quantityRemaining = Math.max(0, roundQuantity(remaining))
    batch.status = computeBatchStatus(batch) as WarehouseBatch['status']
  }
}

// Runs once at module load to ensure all batches reflect their movements.
syncBatchQuantities()

// ─── Helpers ────────────────────────────────────────────────────────────────

function paginate<T>(items: T[], page: number, pageSize: number): PaginatedResponse<T> {
  const total = items.length
  const start = (page - 1) * pageSize
  return {
    items: items.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  }
}

// ─── Stock Overview ─────────────────────────────────────────────────────────

/**
 * A stock row is a PROJECTION of the batches behind it, not a record of its own.
 *
 * Everything a batch can answer is read off the batches: how much is there, in how
 * many of them, at what average price, worth what, in which unit. The seeded row
 * had its own numbers, and they had drifted into fiction — prod-001 claimed 150
 * pieces at 45 EUR where the batches hold 2 608 kg at 1,20. It had its own product
 * name too, a third one, different from both the catalogue and the batch.
 *
 * What stays on the row is what no batch knows: the minimum threshold, the
 * category and its own audit trail.
 */
function projectStockRow(row: StockOverviewItem): StockOverviewItem {
  const batches = batchesForProduct(row.productId)
  const product = PRODUCTS_STORE.find((p) => p.id === row.productId)
  const totalQuantity = round2(batches.reduce((sum, b) => sum + b.quantityRemaining, 0))
  // Money only from batches that have a cost. Every batch here is in the base
  // currency, so this is one currency added to itself; a batch nobody priced
  // contributes nothing, because an unknown cost is not zero and not NaN.
  const costed = batches.filter((b) => b.unitPrice != null)
  const costedQuantity = round2(costed.reduce((sum, b) => sum + b.quantityRemaining, 0))
  const totalValue = round2(
    costed.reduce((sum, b) => sum + b.quantityRemaining * (b.unitPrice ?? 0), 0),
  )
  const reserved = round2(batches.reduce((sum, b) => sum + reservedOn(b.id), 0))
  return {
    ...row,
    productName: product?.name ?? row.productName,
    totalQuantity,
    batchCount: batches.length,
    // Weighted by what is left, not by what arrived: the cheap batch that sold out
    // stops being part of the average the moment it does. Weighted over the priced
    // batches only — an unpriced one would otherwise drag the average towards zero.
    avgUnitPrice: costedQuantity > 0 ? round2(totalValue / costedQuantity) : 0,
    totalValue,
    uomId: batches[0]?.uomId ?? row.uomId,
    // Reserved and available are derived for the same reason: a hold belongs to an
    // order, and a number copied here would lie the moment that order shipped.
    reservedQuantity: reserved,
    availableQuantity: computeAvailable(totalQuantity, reserved),
    isDeficit: row.minStock !== null && totalQuantity < row.minStock,
  }
}

export async function mockGetStockOverview(
  filters: {
    search: string
    categoryIds?: string
    uomId?: string
    showDeficitOnly?: string
    showInStockOnly?: string
    sortBy?: string
    sortDir?: string
  },
  pagination: { page: number; pageSize: number },
): Promise<StockOverviewResponse> {
  let filtered = stockStore.map(projectStockRow)

  // Search
  if (filters.search) {
    const q = filters.search.toLowerCase()
    filtered = filtered.filter(
      (s) =>
        s.productName.ru.toLowerCase().includes(q) ||
        s.productName.en.toLowerCase().includes(q) ||
        s.productName.lt.toLowerCase().includes(q) ||
        s.productId.toLowerCase().includes(q),
    )
  }
  // Filter by category
  if (filters.categoryIds) {
    const cats = filters.categoryIds.split(',').filter(Boolean)
    if (cats.length > 0) filtered = filtered.filter((s) => cats.includes(s.categoryId!))
  }
  if (filters.uomId) filtered = filtered.filter((s) => s.uomId === filters.uomId)
  if (filters.showDeficitOnly === 'true') filtered = filtered.filter((s) => s.isDeficit)
  if (filters.showInStockOnly === 'true') filtered = filtered.filter((s) => s.availableQuantity > 0)

  // Sort
  const sortBy = filters.sortBy || 'productName'
  const sortDir = filters.sortDir || 'asc'
  filtered.sort((a, b) => {
    let cmp = 0
    if (sortBy === 'productName') cmp = a.productName.en.localeCompare(b.productName.en)
    else if (sortBy === 'totalQuantity') cmp = a.totalQuantity - b.totalQuantity
    else if (sortBy === 'availableQuantity') cmp = a.availableQuantity - b.availableQuantity
    else if (sortBy === 'avgUnitPrice') cmp = a.avgUnitPrice - b.avgUnitPrice
    else if (sortBy === 'totalValue') cmp = a.totalValue - b.totalValue
    else if (sortBy === 'minStock') cmp = (a.minStock ?? 0) - (b.minStock ?? 0)
    return sortDir === 'desc' ? -cmp : cmp
  })

  return paginateStock(filtered, pagination.page, pagination.pageSize)
}

function paginateStock(
  items: StockOverviewItem[],
  page: number,
  pageSize: number,
): StockOverviewResponse {
  const total = items.length
  const start = (page - 1) * pageSize
  return {
    items: items.slice(start, start + pageSize),
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  }
}

export async function mockGetStockItem(productId: string): Promise<StockOverviewItem> {
  const item = stockStore.find((s) => s.productId === productId)
  if (!item) throw deny(404, 'STOCK_ITEM_NOT_FOUND')
  // Through the same projection as the list: the card and the list disagreeing
  // about the same shelf is how neither gets believed.
  return projectStockRow(item)
}

export async function mockPatchStockItem(
  productId: string,
  delta: StockPatchPayload,
): Promise<StockOverviewItem> {
  const item = stockStore.find((s) => s.productId === productId)
  if (!item) throw deny(404, 'STOCK_ITEM_NOT_FOUND')
  Object.assign(item, delta)
  return { ...item }
}

// ─── Batches ────────────────────────────────────────────────────────────────

export async function mockGetBatches(
  filters: {
    search: string
    productId?: string
    supplierId?: string
    status?: string
    uomId?: string
    dateFrom?: string
    dateTo?: string
    sortBy?: string
    sortDir?: string
  },
  pagination: { page: number; pageSize: number },
): Promise<BatchListResponse> {
  let filtered = [...batchStore]
  if (filters.search) {
    const q = filters.search.toLowerCase()
    filtered = filtered.filter(
      (b) => _matchesProductName(b.productId, q) || b.batchNumber.toLowerCase().includes(q),
    )
  }
  if (filters.productId) filtered = filtered.filter((b) => b.productId === filters.productId)
  if (filters.supplierId) filtered = filtered.filter((b) => b.supplierId === filters.supplierId)
  if (filters.status) filtered = filtered.filter((b) => b.status === filters.status)
  if (filters.uomId) filtered = filtered.filter((b) => b.uomId === filters.uomId)
  if (filters.dateFrom) filtered = filtered.filter((b) => b.receivedAt >= filters.dateFrom!)
  if (filters.dateTo) filtered = filtered.filter((b) => b.receivedAt <= filters.dateTo!)

  const sortBy = filters.sortBy || 'receivedAt'
  const sortDir = filters.sortDir || 'desc'
  filtered.sort((a, b) => {
    let cmp = 0
    // A batch number is a document number, and it hits the same wall an order
    // number does at the thousandth — see `compareDocumentNumbers`.
    if (sortBy === 'batchNumber') cmp = compareDocumentNumbers(a.batchNumber, b.batchNumber)
    else if (sortBy === 'productName') cmp = _compareProductName(a, b)
    else if (sortBy === 'quantity') cmp = a.quantity - b.quantity
    else if (sortBy === 'quantityRemaining') cmp = a.quantityRemaining - b.quantityRemaining
    else if (sortBy === 'uomId') cmp = a.uomId.localeCompare(b.uomId)
    else if (sortBy === 'unitPrice') cmp = (a.unitPrice ?? 0) - (b.unitPrice ?? 0)
    else if (sortBy === 'status') cmp = a.status.localeCompare(b.status)
    else if (sortBy === 'supplierName')
      cmp = (a.supplierName?.en ?? '').localeCompare(b.supplierName?.en ?? '')
    else if (sortBy === 'receivedAt') cmp = a.receivedAt.localeCompare(b.receivedAt)
    return sortDir === 'desc' ? -cmp : cmp
  })

  return paginate(filtered.map(toBatchListItem), pagination.page, pagination.pageSize)
}

/**
 * The list row of a batch.
 *
 * `unitPrice` carries `null` through rather than falling back to 0: a batch
 * nobody priced has no cost, and a zero here would read as "free" in the column
 * and in anything that sums it. Nothing in the seeded store is unpriced, so no
 * row shows it today; a receipt in a foreign currency with the base-currency sum
 * left empty would be the first.
 */
function toBatchListItem(b: WarehouseBatch): BatchListItem {
  return {
    id: b.id,
    productId: b.productId,
    batchNumber: b.batchNumber,
    lotCode: b.lotCode,
    quantity: b.quantity,
    quantityRemaining: b.quantityRemaining,
    uomId: b.uomId,
    unitPrice: b.unitPrice,
    currency: b.currency,
    receivedAt: b.receivedAt,
    status: b.status,
    orderId: b.orderId,
  }
}

export async function mockGetBatch(id: string): Promise<WarehouseBatch> {
  const batch = batchStore.find((b) => b.id === id)
  if (!batch) throw deny(404, 'BATCH_NOT_FOUND')
  return { ...batch }
}

// ─── Location parse helper (mirrors useWarehouseBatch) ─────────────────────
// Format: "Rack: X | Row: Y | Cell: Z\nNotes: ..."
const LOCATION_RACK_RE = /Rack:\s*(.*?)\s*\|/
const LOCATION_ROW_RE = /\|\s*Row:\s*(.*?)\s*\|/
const LOCATION_CELL_RE = /\|\s*Cell:\s*(.*?)(?:\n|$)/
const LOCATION_NOTES_RE = /\nNotes:\s*(.*)$/

function parseLocation(raw: string | null): {
  locationRack: string
  locationRow: string
  locationCell: string
  locationNotes: string
} {
  const fallback = { locationRack: '', locationRow: '', locationCell: '', locationNotes: '' }
  if (!raw) return fallback

  const rackMatch = raw.match(LOCATION_RACK_RE)
  const rowMatch = raw.match(LOCATION_ROW_RE)
  const cellMatch = raw.match(LOCATION_CELL_RE)
  const notesMatch = raw.match(LOCATION_NOTES_RE)

  if (rackMatch || rowMatch || cellMatch) {
    return {
      locationRack: rackMatch?.[1]?.trim() ?? '',
      locationRow: rowMatch?.[1]?.trim() ?? '',
      locationCell: cellMatch?.[1]?.trim() ?? '',
      locationNotes: notesMatch?.[1]?.trim() ?? '',
    }
  }

  return { ...fallback, locationRack: raw }
}

/**
 * Фактическая мера партии: число ≥ 0 или `null` («замер не снят», Р3).
 *
 * Пустая строка и `NaN` с формы — это «нет числа», а не число: `v-model.number`
 * на очищенном поле даёт `NaN` (питфолл #25), а `parseFloat('')` остаётся
 * пустой строкой (питфолл #50). Оба значения означают «замера не было»,
 * а не «нулевая мера» — подмена нулём была бы вторым правилом о том, что
 * делает ноль, рядом с Р3.
 *
 * Отрицательное и бесконечное — отказ 422 с ядровым кодом `VALIDATION_ERROR`
 * (тот же приём, каким мок товара отвечает на негодную меру:
 * `requireProductMeasureNumber` в `mocks/products.ts`). Новых доменных кодов
 * не заводим: «значение вне области определения» — это валидация тела,
 * а не свойство склада.
 */
function normalizeMeasureNumber(
  field: 'actualWeightPerUnitKg' | 'pieceLengthM',
  value: unknown,
): number | null {
  if (value === null || value === undefined) return null
  if (typeof value !== 'number' || Number.isNaN(value)) return null
  if (!Number.isFinite(value) || value < 0) {
    throw new ApiRequestError({
      status: 422,
      message: `VALIDATION_ERROR: ${field} must be a non-negative finite number`,
      code: 'VALIDATION_ERROR',
    })
  }
  return value
}

export async function mockCreateBatch(
  data: BatchCreatePayload & { fileIds?: string[] },
): Promise<WarehouseBatch> {
  const id = `whb-${String(batchSeq++).padStart(3, '0')}`
  const now = new Date().toISOString()

  const parsed = parseLocation(data.location ?? null)
  const locParts: string[] = []
  if (parsed.locationRack || parsed.locationRow || parsed.locationCell) {
    locParts.push(
      `Rack: ${parsed.locationRack} | Row: ${parsed.locationRow} | Cell: ${parsed.locationCell}`,
    )
  }
  if (parsed.locationNotes) {
    locParts.push(`Notes: ${parsed.locationNotes}`)
  }

  // ── The purchase is the fact; the warehouse cost is derived from it ──────
  //
  // How much arrived, and in which unit, is the same physical event either way,
  // so those still auto-fill from the receipt. The PRICE does not: it used to be
  // copied backwards (`receivedUnitPrice = data.receivedUnitPrice ?? data.unitPrice`),
  // which invented a supplier price nobody paid — and, with a currency free to be
  // anything, put dollars on a shelf that is kept in euro. The arrow points one
  // way only: an empty purchase price stays empty.
  const receivedQuantity = data.receivedQuantity ?? data.quantity
  const receivedUnitId = data.receivedUnitId ?? data.uomId
  const receivedUnitPrice = data.receivedUnitPrice ?? null
  // A currency is a caption to a number; with no purchase price there is nothing
  // to caption. When a price came without one, it came in the base currency.
  const receivedCurrencyId =
    data.receivedCurrencyId ??
    (receivedUnitPrice != null ? _resolveCurrencyId(BASE_CURRENCY) : null)
  const purchaseToWarehouseRate =
    data.purchaseToWarehouseRate ??
    (receivedUnitId !== data.uomId
      ? data.quantity && receivedQuantity
        ? receivedQuantity / data.quantity
        : null
      : null)

  // The warehouse layer speaks the base currency and no other. A price labelled
  // in a foreign currency cannot be stored — and must not be quietly relabelled:
  // 250 USD is not 250 EUR, and nothing in this system may say it is.
  if (data.currency != null && data.currency !== BASE_CURRENCY) {
    throw deny(422, 'BATCH_CURRENCY_NOT_BASE')
  }

  const purchaseCurrencyCode =
    receivedCurrencyId == null
      ? null
      : ((MOCK_SETTINGS.currencies as Currency[]).find((c) => c.id === receivedCurrencyId)?.code ??
        receivedCurrencyId)
  const purchaseInBaseCurrency =
    receivedUnitPrice != null &&
    (purchaseCurrencyCode == null || purchaseCurrencyCode === BASE_CURRENCY)

  /**
   * base currency, same unit    → the warehouse cost IS the purchase cost
   * base currency, other unit   → the same money spread over the other unit
   * another currency            → a human names the base-currency sum, or there is none
   *
   * Converting the UNIT is arithmetic and the machine may do it; converting the
   * MONEY is a judgement, and there is no rate to make it with.
   */
  let warehouseUnitPrice: number | null = null
  if (data.unitPrice != null && data.unitPrice > 0) {
    // Named by a human, in the base currency (validated just above).
    warehouseUnitPrice = data.unitPrice
  } else if (purchaseInBaseCurrency && data.quantity > 0) {
    // The money that arrived, spread over the unit the shelf keeps. 1000 kg at
    // 2,00 is 2 000,00 whether it is stored as kilogrammes or as a tonne.
    warehouseUnitPrice = round2((receivedUnitPrice! * receivedQuantity) / data.quantity)
  }

  const batch: WarehouseBatch = {
    id,
    productId: data.productId,
    supplierId: data.supplierId || null,
    supplierName: null,
    batchNumber: data.batchNumber,
    lotCode: data.lotCode,
    quantity: data.quantity,
    quantityRemaining: data.quantity,
    uomId: data.uomId,
    unitPrice: warehouseUnitPrice,
    // No cost means no total. NaN and 0 both claim something nobody knows.
    totalCost: warehouseUnitPrice == null ? null : round2(data.quantity * warehouseUnitPrice),
    currency: BASE_CURRENCY,
    receivedAt: data.receivedAt,
    expiresAt: data.expiresAt ?? null,
    location: locParts.length > 0 ? locParts.join('\n') : null,
    certificateRef: data.certificateRef ?? null,
    status: 'available',
    notes: data.notes ?? null,
    orderId: null,
    files: [],
    createdAt: now,
    updatedAt: now,
    marginPercent: MOCK_SETTINGS.constants.defaultMargin,
    // Замер приходит в payload; `null` — «не снимали», число — фактическое
    // значение. Пропущенное поле остаётся `null`, а не подставляется из товара:
    // номинал — не замер (Р3, П137 п. 7). `NaN` и пустая строка с формы
    // нормализуются в `null` тем же помощником, что и на PATCH.
    actualWeightPerUnitKg: normalizeMeasureNumber(
      'actualWeightPerUnitKg',
      data.actualWeightPerUnitKg,
    ),
    pieceLengthM: normalizeMeasureNumber('pieceLengthM', data.pieceLengthM),
    auditLog: [],
    // ── Purchase audit trail (auto-filled from main fields) ──
    receivedQuantity,
    receivedUnitId,
    receivedUnitPrice,
    receivedCurrencyId,
    purchaseToWarehouseRate,
  }
  batchStore.push(batch)
  notifyBatchReceived(batch)
  return batch
}

export async function mockPatchBatch(
  id: string,
  delta: BatchPatchPayload,
): Promise<WarehouseBatch> {
  const batch = batchStore.find((b) => b.id === id)
  if (!batch) throw deny(404, 'BATCH_NOT_FOUND')
  // The same border as on creation: a batch cannot be re-labelled into a currency
  // the warehouse layer does not speak, on the way in or later.
  if (delta.currency != null && delta.currency !== BASE_CURRENCY) {
    throw deny(422, 'BATCH_CURRENCY_NOT_BASE')
  }
  // Фактические меры нормализуются ДО записи: `Object.assign` положил бы
  // в объект `NaN` или пустую строку, и следующее чтение вернуло бы не-число
  // (питфоллы #25 и #50). Проверка идёт до мутации — отказ не оставляет
  // партию полу-правленой. Поле, которого нет в дельте, не трогаем:
  // `undefined` — «поле не передано», а не «поставить null».
  const nextWeight =
    'actualWeightPerUnitKg' in delta
      ? normalizeMeasureNumber('actualWeightPerUnitKg', delta.actualWeightPerUnitKg)
      : undefined
  const nextLength =
    'pieceLengthM' in delta ? normalizeMeasureNumber('pieceLengthM', delta.pieceLengthM) : undefined
  Object.assign(batch, delta, { updatedAt: new Date().toISOString() })
  if (nextWeight !== undefined) batch.actualWeightPerUnitKg = nextWeight
  if (nextLength !== undefined) batch.pieceLengthM = nextLength
  // The total follows the cost it is a total of.
  if (delta.unitPrice !== undefined || delta.quantity !== undefined) {
    batch.totalCost = batch.unitPrice == null ? null : round2(batch.quantity * batch.unitPrice)
  }
  // If location changed, auto-create a transfer movement
  if (delta.location && delta.location !== batch.location) {
    // (This is handled by useWarehouseBatch composable)
  }
  return { ...batch }
}

export async function mockDeleteBatch(id: string): Promise<void> {
  const batch = batchStore.find((b) => b.id === id)
  if (!batch) throw deny(404, 'BATCH_NOT_FOUND')
  if (batch.orderId) throw deny(409, 'BATCH_LINKED_TO_ORDER')
  batchStore.splice(batchStore.indexOf(batch), 1)
}

// ─── Offcuts ────────────────────────────────────────────────────────────────

export async function mockGetOffcuts(
  filters: {
    search: string
    productId?: string
    status?: string
    uomId?: string
    offcutType?: string
    categoryIds?: string
    batchNumber?: string
    sortBy?: string
    sortDir?: string
  },
  pagination: { page: number; pageSize: number },
): Promise<OffcutListResponse> {
  let filtered = [...offcutStore]
  if (filters.search) {
    const q = filters.search.toLowerCase()
    filtered = filtered.filter((o) => _matchesProductName(o.productId, q))
  }
  if (filters.productId) filtered = filtered.filter((o) => o.productId === filters.productId)
  if (filters.status) filtered = filtered.filter((o) => o.status === filters.status)
  if (filters.uomId) filtered = filtered.filter((o) => o.uomId === filters.uomId)
  if (filters.offcutType) filtered = filtered.filter((o) => o.offcutType === filters.offcutType)
  if (filters.categoryIds) {
    const cats = filters.categoryIds.split(',').filter(Boolean)
    if (cats.length > 0)
      filtered = filtered.filter((o) => o.categoryId != null && cats.includes(o.categoryId))
  }
  if (filters.batchNumber)
    filtered = filtered.filter((o) =>
      o.batchNumber.toLowerCase().includes(filters.batchNumber!.toLowerCase()),
    )
  const sortBy = filters.sortBy || 'createdAt'
  const sortDir = filters.sortDir || 'desc'
  filtered.sort((a, b) => {
    let cmp = 0
    if (sortBy === 'createdAt') cmp = a.createdAt.localeCompare(b.createdAt)
    else if (sortBy === 'productName') cmp = _compareProductName(a, b)
    else if (sortBy === 'quantity') cmp = a.quantity - b.quantity
    return sortDir === 'desc' ? -cmp : cmp
  })
  return paginate(filtered, pagination.page, pagination.pageSize)
}

export async function mockGetOffcut(id: string): Promise<WarehouseOffcut> {
  const offcut = offcutStore.find((o) => o.id === id)
  if (!offcut) throw deny(404, 'OFFCUT_NOT_FOUND')
  return { ...offcut }
}

/**
 * Создаёт обрезок и списывает с партии РОВНО столько материала, сколько он забрал.
 *
 * Три вещи, которых здесь раньше не было.
 *
 * 1. Партия обязательна. Без неё нет ни единицы измерения (а значит и размера
 *    куска), ни номера, ни цены — обрезок без партии был бы записью, которую
 *    невозможно ни посчитать, ни найти. `writeMovement` требует того же.
 * 2. Списывается материал, а не `quantity`. `quantity` — счётчик кусков: «1 шт»
 *    из партии в метрах списывало один метр. Размер куска считает
 *    `resolveOffcutMaterial` — одна функция на оба пути, ручной и резку.
 * 3. Количество партии уменьшает ТОЛЬКО `writeMovement`. Здесь стояло второе
 *    такое же вычитание, и обрезок в 3 забирал с партии 6.
 */
export async function mockCreateOffcut(
  data: OffcutCreatePayload,
  /**
   * Сколько этот кусок забирает с партии, если это знает не он сам.
   *
   * Единственный законный случай — резка ШТУЧНОЙ партии: там расход принадлежит
   * операции, а не куску (лист один, кусков из него четыре), и операция передаёт
   * сюда ноль, списывая свой лист одним движением. Во всех остальных случаях
   * размер куска и есть его расход, и параметра тут быть не должно: он был бы
   * вторым путём списания, ради отсутствия которого всё это и написано.
   */
  options?: { batchDebit: number },
): Promise<WarehouseOffcut> {
  const batch = batchStore.find((b) => b.id === data.batchId)
  if (!batch) throw deny(404, 'BATCH_NOT_FOUND')

  const material = resolveOffcutMaterial(data, batch.uomId)
  if (!material.ok) throw deny(422, MATERIAL_ERROR_CODE[material.reason])
  const debit = options?.batchDebit ?? material.material
  // Списать больше, чем лежит, и отчитаться об успехе — значит создать металл из
  // ничего: `Math.max(0, …)` ниже по стеку молча согласился бы.
  if (debit > batch.quantityRemaining) throw deny(422, 'INSUFFICIENT_QUANTITY')

  const id = `offcut-${String(offcutSeq++).padStart(3, '0')}`
  const now = new Date().toISOString()
  const batchNumber = batch.batchNumber

  const offcut: WarehouseOffcut = {
    id,
    batchId: data.batchId,
    batchNumber,
    // Товар берётся у ПАРТИИ, а не у payload: обрезок режут из партии, значит другого
    // товара у него быть не может. Отдельное поле в запросе позволяло им разойтись —
    // и в сидах они разошлись у десяти записей из тринадцати (п. 4e).
    productId: batch.productId,
    categoryId: data.categoryId ?? null,
    offcutType: data.offcutType ?? 'sheet',
    lengthMm: data.lengthMm ?? null,
    widthMm: data.widthMm ?? null,
    thicknessMm: data.thicknessMm ?? null,
    weightKg: data.weightKg ?? null,
    quantity: data.quantity,
    uomId: data.uomId,
    location: data.location ?? null,
    status: 'available',
    notes: data.notes ?? null,
    qrData: null,
    orderId: null,
    files: [],
    createdAt: now,
    updatedAt: now,
    auditLog: [],
  }
  offcutStore.push(offcut)

  // Движение — единственный владелец количества партии: оно и списывает. Нулевой
  // расход движения не пишет: списывать нечего, а движение на ноль — запись о том,
  // чего не было.
  if (debit > 0) {
    await mockCreateMovement({
      type: 'offcut',
      batchId: data.batchId,
      offcutId: id,
      quantity: debit,
      movedAt: now,
      notes: `Offcut created from batch ${batchNumber}`,
    })
  }

  return offcut
}

/**
 * Кто уже стоит на куске — вопрос к ЗАКАЗАМ, потому что записан этот хват в разбивке
 * строки, а не на складе.
 *
 * Регистрацией, а не импортом, и по той же причине, что `registerClientOrderLookup` и
 * `registerProductSalesLookup`: склад спрашивает, заказы отвечают, а импорт в эту сторону
 * был бы циклом — `orders.ts` уже импортирует этот модуль.
 *
 * Пока никто не зарегистрировался (склад подняли без модуля заказов), занятых кусков
 * нет — это правда, а не заглушка: без заказов и претендентов на кусок не существует.
 */
let offcutClaimLookup: (() => ReadonlySet<string>) | null = null

export function registerOffcutClaimLookup(lookup: () => ReadonlySet<string>): void {
  offcutClaimLookup = lookup
}

/**
 * Куски, которые уже кому-то обещаны и второй раз обещаны быть не могут.
 *
 * Обрезок — ОДИН физический кусок, и делится он только резкой: «остатка», из которого
 * вычитают чужой хват, у него нет. Поэтому занят он не частично, а целиком — с той
 * минуты, как его назвали в разбивке строки, и задолго до того, как кто-нибудь его
 * зарезервирует.
 *
 * Спрашивается только разбивка, хотя держат кусок и резервы. Так и надо: резерв на
 * кусок возникает единственным способом — из разбивки, которая его назвала
 * (`mockReserveOrder`), — и разбивку переживает, потому что удаление строки снимает
 * хват, а не наоборот. Разбивка тут шире резерва и старше его, так что второй вопрос
 * дал бы тот же ответ и завёл бы второй источник одного правила.
 *
 * Ничего не хранится: занятость ВЫВОДИТСЯ из того, кто на куске стоит. Поэтому строка,
 * которую удалили, отпускает кусок сама — отдельного «освободить кусок», который
 * когда-нибудь забудут позвать, не нужно. Обратная сторона того же: аннулированный
 * заказ кусок НЕ отдаёт, пока его строки живы, — ровно как аннулированный заказ не
 * отпускает и хват на партии. Это одно поведение, и менять его надо сразу для обоих.
 */
function takenOffcuts(): ReadonlySet<string> {
  return offcutClaimLookup?.() ?? new Set<string>()
}

/**
 * Кусок, который прямо сейчас лежит на полке, — или `null`.
 *
 * Отгрузка спрашивает это перед тем, как списать кусок: между выбором куска в строку и
 * приездом машины кладовщик мог отправить его в утиль или в производство, и отгрузить
 * то, чего на полке нет, нельзя. Возвращается родительская партия, а не сам кусок:
 * движение записывается против партии («каждое движение — и движение куска тоже —
 * пишется против партии», см. `writeMovement`), а больше отгрузке от куска ничего не
 * нужно.
 *
 * Занятость здесь НЕ спрашивается: строка, которая кусок отгружает, — это ровно та
 * строка, которая его заняла, и `takenOffcuts` ответил бы «занят» ей самой.
 */
export function shelvedOffcut(offcutId: string): { id: string; batchId: string } | null {
  const offcut = offcutStore.find((o) => o.id === offcutId)
  if (!offcut || offcut.status !== 'available') return null
  return { id: offcut.id, batchId: offcut.batchId }
}

/**
 * Обрезки, которые СТРОКА ЗАКАЗА может взять по этому товару.
 *
 * Обрезки не участвуют в автоматическом FIFO и участвовать не будут (пункт 7 плана
 * `review-followups.md`): кусок выбирают глазами по размеру, а не по дате поступления.
 * Поэтому FIFO по-прежнему строится только из партий, а этот список — единственная
 * дорога куска в заказ.
 *
 * Предлагается только СВОБОДНЫЙ кусок: не проданный и не списанный (`status`) и никем не
 * занятый (`takenOffcuts`). Партии тут не пример для подражания: у партии
 * `mockFifoAllocation` вычитает чужой хват из количества, а у куска вычитать нечего — он
 * один и делится только резкой. Кусок, размер которого в единице партии невыразим, не
 * предлагается вовсе — взять его в строку всё равно не получилось бы, и показать его
 * значило бы пообещать выбор, который откажут на сохранении.
 */
export function mockGetOffcutOffers(productId: string): OffcutOffer[] {
  const taken = takenOffcuts()
  const offers: OffcutOffer[] = []
  for (const offcut of offcutStore) {
    if (offcut.productId !== productId || offcut.status !== 'available') continue
    if (taken.has(offcut.id)) continue
    const batch = batchStore.find((b) => b.id === offcut.batchId)
    if (!batch) continue
    const allocation = offcutAllocation(offcut, batch)
    if (!allocation) continue
    offers.push({
      id: offcut.id,
      batchId: offcut.batchId,
      batchNumber: offcut.batchNumber,
      productId: offcut.productId,
      offcutType: offcut.offcutType,
      lengthMm: offcut.lengthMm,
      widthMm: offcut.widthMm,
      thicknessMm: offcut.thicknessMm,
      weightKg: offcut.weightKg,
      quantity: offcut.quantity,
      location: offcut.location,
      material: allocation.quantity,
      batchUomId: batch.uomId,
      unitCost: allocation.unitCost,
      currency: allocation.currency,
    })
  }
  return offers
}

/**
 * Аллокации под ВЫБРАННЫЕ куски — то, чем строка заказа начинает своё покрытие.
 *
 * Каждый отказ назван кодом, а не пропущен молча: кусок, которого нет, кусок чужого
 * товара и кусок, уже отданный кому-то, — это три разные ошибки, и строка, которая
 * тихо потеряла один из выбранных кусков, обещает клиенту металл по цене, которой
 * никто не считал. Один и тот же id дважды — один кусок: он физически один.
 *
 * «Уже отданный» проверяется ТЕМ ЖЕ `takenOffcuts`, которым отбирается список
 * предложений, — иначе отказ и предложение разошлись бы, и то, что второму заказу
 * показали, третьему бы не сохранилось. Список отсеивает занятое заранее, а этот отказ
 * ловит то, что заняли между показом и сохранением: список — вежливость, отказ — правило.
 */
export function mockOffcutAllocations(
  productId: string,
  offcutIds: readonly string[],
): OrderLineAllocation[] {
  const taken = takenOffcuts()
  const allocations: OrderLineAllocation[] = []
  for (const id of new Set(offcutIds)) {
    const offcut = offcutStore.find((o) => o.id === id)
    if (!offcut) throw deny(404, 'OFFCUT_NOT_FOUND')
    if (offcut.productId !== productId) throw deny(422, 'OFFCUT_PRODUCT_MISMATCH')
    if (offcut.status !== 'available' || taken.has(offcut.id))
      throw deny(422, 'OFFCUT_NOT_AVAILABLE')
    const batch = batchStore.find((b) => b.id === offcut.batchId)
    if (!batch) throw deny(404, 'BATCH_NOT_FOUND')
    const allocation = offcutAllocation(offcut, batch)
    if (!allocation) throw deny(422, 'OFFCUT_SIZE_NOT_EXPRESSIBLE')
    allocations.push(allocation)
  }
  return allocations
}

export async function mockPatchOffcut(
  id: string,
  data: OffcutPatchPayload,
): Promise<WarehouseOffcut> {
  const offcut = offcutStore.find((o) => o.id === id)
  if (!offcut) throw deny(404, 'OFFCUT_NOT_FOUND')
  Object.assign(offcut, data, { updatedAt: new Date().toISOString() })
  return { ...offcut }
}

export async function mockDeleteOffcut(id: string): Promise<void> {
  const offcut = offcutStore.find((o) => o.id === id)
  if (!offcut) throw deny(404, 'OFFCUT_NOT_FOUND')
  if (offcut.orderId) throw deny(409, 'OFFCUT_LINKED_TO_ORDER')
  offcutStore.splice(offcutStore.indexOf(offcut), 1)
}

// ─── Movements ──────────────────────────────────────────────────────────────

function toMovementListItem(m: WarehouseMovement): MovementListItem {
  return {
    id: m.id,
    type: m.type,
    batchId: m.batchId,
    batchNumber: m.batchNumber,
    offcutId: m.offcutId,
    productId: m.productId,
    quantity: m.quantity,
    uomId: m.uomId,
    unitPrice: m.unitPrice,
    referenceId: m.referenceId,
    referenceType: m.referenceType,
    notes: m.notes,
    movedAt: m.movedAt,
    currency: m.currency,
  }
}

export async function mockGetMovements(
  filters: {
    search: string
    type?: string
    productId?: string
    uomId?: string
    categoryIds?: string
    batchNumber?: string
    referenceId?: string
    offcutId?: string
    dateFrom?: string
    dateTo?: string
    sortBy?: string
    sortDir?: string
  },
  pagination: { page: number; pageSize: number },
): Promise<MovementListResponse> {
  let filtered = [...movementStore]
  if (filters.search) {
    const q = filters.search.toLowerCase()
    filtered = filtered.filter(
      (m) => _matchesProductName(m.productId, q) || m.batchNumber.toLowerCase().includes(q),
    )
  }
  if (filters.type) filtered = filtered.filter((m) => m.type === filters.type)
  if (filters.productId) filtered = filtered.filter((m) => m.productId === filters.productId)
  if (filters.uomId) filtered = filtered.filter((m) => m.uomId === filters.uomId)
  if (filters.batchNumber)
    filtered = filtered.filter((m) =>
      m.batchNumber.toLowerCase().includes(filters.batchNumber!.toLowerCase()),
    )
  if (filters.referenceId) filtered = filtered.filter((m) => m.referenceId === filters.referenceId)
  if (filters.offcutId) filtered = filtered.filter((m) => m.offcutId === filters.offcutId)
  if (filters.dateFrom) filtered = filtered.filter((m) => m.movedAt >= filters.dateFrom!)
  if (filters.dateTo) filtered = filtered.filter((m) => m.movedAt <= filters.dateTo!)

  const sortBy = filters.sortBy || 'movedAt'
  const sortDir = filters.sortDir || 'desc'
  filtered.sort((a, b) => {
    let cmp = 0
    if (sortBy === 'movedAt') cmp = a.movedAt.localeCompare(b.movedAt)
    else if (sortBy === 'type') cmp = a.type.localeCompare(b.type)
    else if (sortBy === 'productName') cmp = _compareProductName(a, b)
    else if (sortBy === 'batchNumber') cmp = a.batchNumber.localeCompare(b.batchNumber)
    else if (sortBy === 'quantity') cmp = a.quantity - b.quantity
    else if (sortBy === 'uomId') cmp = a.uomId.localeCompare(b.uomId)
    else if (sortBy === 'unitPrice') cmp = a.unitPrice - b.unitPrice
    else if (sortBy === 'totalCost') cmp = a.quantity * a.unitPrice - b.quantity * b.unitPrice
    else if (sortBy === 'referenceId')
      cmp = (a.referenceId ?? '').localeCompare(b.referenceId ?? '')
    return sortDir === 'desc' ? -cmp : cmp
  })

  return paginate(filtered.map(toMovementListItem), pagination.page, pagination.pageSize)
}

/**
 * Writes a movement and moves the batch, synchronously.
 *
 * A shipment has to record itself and write off the stock in one go: with an
 * `await` in the middle, a failure between the two leaves goods sold and still
 * on the shelf. The async export below is the API-facing wrapper.
 */
export function writeMovement(data: {
  type: string
  batchId: string
  offcutId?: string | null
  quantity: number
  unitPrice?: number
  referenceId?: string | null
  referenceType?: string | null
  fromLocation?: string | null
  toLocation?: string | null
  performedBy?: string | null
  notes?: string | null
  movedAt?: string
}): WarehouseMovement {
  // Every movement — an offcut's included — is recorded against a batch: the record
  // copies its number, product, unit, price and currency from there, so a batch is
  // not decoration but the only place those fields exist. `batchId` is required by
  // the payload type and by `WarehouseOffcut` itself, so a movement without one is
  // unrepresentable; an unknown one fails here, BEFORE anything is written, and in
  // particular before any location is moved. Nothing is left half-done.
  const batch = batchStore.find((b) => b.id === data.batchId)
  if (!batch) throw deny(404, 'BATCH_NOT_FOUND')

  const id = `whm-${String(movementSeq++).padStart(3, '0')}`
  const now = new Date().toISOString()
  const movement: WarehouseMovement = {
    id,
    type: data.type as WarehouseMovement['type'],
    batchId: data.batchId,
    batchNumber: batch.batchNumber,
    offcutId: data.offcutId ?? null,
    productId: batch.productId,
    quantity: data.quantity,
    uomId: batch.uomId,
    // A movement is priced at what the batch costs; a batch with no cost moves
    // goods without moving a known amount of money.
    unitPrice: data.unitPrice ?? batch.unitPrice ?? 0,
    totalCost: data.quantity * (data.unitPrice ?? batch.unitPrice ?? 0),
    referenceId: data.referenceId ?? null,
    referenceType: data.referenceType ?? null,
    fromLocation: data.fromLocation ?? null,
    toLocation: data.toLocation ?? null,
    performedBy: data.performedBy ?? null,
    notes: data.notes ?? null,
    movedAt: data.movedAt ?? now,
    createdAt: now,
    auditLog: [],
    currency: batch.currency,
  }

  // ─── For non-receipt correction: compute delta BEFORE movement added ──
  // (getAggregateQty would include the new movement and return delta=0)
  let correctionDelta = 0
  if (data.type === 'correction' && data.referenceType && data.referenceType !== 'receipt') {
    if (OUTGOING_MOVEMENT_TYPES.has(data.referenceType)) {
      const currentQty = getAggregateQty(batch.id, data.referenceType)
      correctionDelta = data.quantity - currentQty
    }
  }

  movementStore.push(movement)

  // ─── Update batch quantity remaining based on movement type ──────────
  // Тот же набор, что у пересчёта из журнала: два списка «что уносит металл» — это
  // две правды об одном правиле, и расходятся они на первом же новом типе.
  if (takesFromBatch(data)) {
    // Округление — здесь, у единственного владельца количества: списание 2.503 с
    // партии 102.24 иначе оставляет в хранилище 99.73700000000001.
    batch.quantityRemaining = Math.max(0, roundQuantity(batch.quantityRemaining - data.quantity))
  } else if (data.type === 'receipt') {
    batch.quantityRemaining = roundQuantity(batch.quantityRemaining + data.quantity)
    batch.quantity = roundQuantity(batch.quantity + data.quantity)
    if (batch.totalCost != null && batch.unitPrice != null) {
      batch.totalCost += data.quantity * batch.unitPrice
    }
  } else if (data.type === 'return' && !movesOffcut(data)) {
    batch.quantityRemaining = roundQuantity(batch.quantityRemaining + data.quantity)
  } else if (data.type === 'correction') {
    if (data.referenceType === 'receipt') {
      // receipt correction: set remaining directly and adjust total by delta
      const oldRemaining = batch.quantityRemaining
      batch.quantityRemaining = Math.max(0, data.quantity)
      batch.quantity += batch.quantityRemaining - oldRemaining
    } else if (correctionDelta !== 0) {
      // Non-receipt correction: adjusts total batch quantity and cost, NOT remaining.
      // Goods are added/removed from inventory, not transferred from receipt.
      batch.quantity += correctionDelta
      if (batch.totalCost != null && batch.unitPrice != null) {
        batch.totalCost += correctionDelta * batch.unitPrice
      }
    }
  } else if (data.type === 'transfer') {
    // A transfer moves metal, not stock: the quantities stay as they are. What it
    // moves is the place the metal is found in — and a location is free text (there
    // is no sector reference), so that string is the whole guarantee the metal gets
    // found again. A stale one is worse than an empty one: it points the wrong way.
    //
    // With no destination named there is nothing better to write, so the known place
    // is kept rather than blanked.
    const destination =
      typeof data.toLocation === 'string' && data.toLocation !== '' ? data.toLocation : null
    if (destination != null) {
      if (data.offcutId != null) {
        // An offcut is ONE physical piece: it cannot be in two places, so there is no
        // partial move to weigh — any transfer takes all of it. `batchId` on the
        // movement is its parent, carried for provenance; the parent stays put.
        // An unknown offcutId writes nothing: the movement is recorded, but a piece
        // the warehouse has never heard of is not given a shelf.
        const offcut = offcutStore.find((o) => o.id === data.offcutId)
        if (offcut) {
          offcut.location = destination
          offcut.updatedAt = now
        }
      } else if (data.quantity >= batch.quantityRemaining) {
        // A batch is divisible, so this one is weighed: the field follows the metal
        // only when the WHOLE remainder goes. On a partial transfer the batch is in
        // two places at once, and overwriting the origin would claim it had all left
        // — the field is left alone and the second place is written by hand.
        batch.location = destination
      }
    }
  }

  // ─── Кусок: движение меняет его статус ──────────────────────────────────────
  // Статус куска — это и есть его остаток: кусок неделим, «сколько его лежит» у него
  // нет, есть только «лежит или нет». Поэтому статус переписывает сюда же, где партия
  // теряет количество, а не отдельным вызовом рядом: забытый вызов оставил бы кусок
  // `available`, и его предложили бы следующему заказу вторым.
  //
  // Правило — по ТИПУ движения, а не по перечню случаев, которые вспомнились. Пока
  // здесь стояли только `sale` и `return`, бракованный возврат оставлял кусок свободным:
  // возврат клал его на полку (`available`), следующий за ним акт списания уносил его в
  // утиль — и никто не переписывал статус, потому что `write-off` в перечень не попал.
  // У ПАРТИИ тот же сценарий сходился в ноль сам, у куска — нет: количества у него нет,
  // весь его остаток и есть статус.
  const offcutStatus = movesOffcut(data) ? OFFCUT_STATUS_BY_MOVEMENT[data.type] : undefined
  if (offcutStatus) {
    const offcut = offcutStore.find((o) => o.id === data.offcutId)
    if (offcut) {
      offcut.status = offcutStatus
      offcut.updatedAt = now
    }
  }

  // Auto-update batch status based on aggregate distribution
  batch.status = computeBatchStatus(batch) as WarehouseBatch['status']
  batch.updatedAt = now

  return movement
}

export async function mockCreateMovement(
  data: Parameters<typeof writeMovement>[0],
): Promise<WarehouseMovement> {
  return writeMovement(data)
}

/** Batches of one product, oldest first — the order FIFO consumes them in. */
export function batchesForProduct(productId: string): WarehouseBatch[] {
  return batchStore
    .filter((b) => b.productId === productId)
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))
}

/**
 * "What is on the shelf, at what cost?" is a question about the warehouse, so the
 * warehouse answers it.
 *
 * Registered rather than imported the other way round. The catalogue used to read
 * the raw seed array itself and average it at module load — the same array this
 * module reprices a moment later, and always afterwards, because warehouse imports
 * products and not the reverse. One mutable array with two owners: whoever read it
 * first kept prices that no longer existed anywhere. Now it has one owner, and the
 * average is asked for when it is needed instead of frozen at import time.
 */
registerProductBatchLookup((productId) =>
  batchesForProduct(productId).map((b) => ({
    quantityRemaining: b.quantityRemaining,
    unitPrice: b.unitPrice,
    currency: b.currency,
  })),
)

/** Movements written against one reference — a shipment, for instance. */
export function mockGetMovementsFor(
  referenceType: string,
  referenceId: string,
): WarehouseMovement[] {
  return movementStore.filter(
    (m) => m.referenceType === referenceType && m.referenceId === referenceId,
  )
}

/** One batch, or undefined. For callers that hold an allocation and need its cost. */
export function batchById(batchId: string): WarehouseBatch | undefined {
  return batchStore.find((b) => b.id === batchId)
}

export async function mockGetMovement(id: string): Promise<WarehouseMovement> {
  const movement = movementStore.find((m) => m.id === id)
  if (!movement) throw deny(404, 'MOVEMENT_NOT_FOUND')
  const audit = preExistingMovementIds.has(id) ? [...getOrCreateMovementAudit(id)] : []
  return { ...movement, auditLog: audit }
}

export async function mockDeleteMovement(id: string): Promise<void> {
  const idx = movementStore.findIndex((m) => m.id === id)
  if (idx === -1) throw deny(404, 'MOVEMENT_NOT_FOUND')
  movementStore.splice(idx, 1)
}

// ─── Batch Aggregates & Active Sales ────────────────────────────────────────

export async function mockGetBatchAggregates(batchId: string): Promise<BatchStatusAggregate[]> {
  const batch = batchStore.find((b) => b.id === batchId)
  // One rule for the five logs and both aggregates of this domain: a batch that
  // does not exist is BATCH_NOT_FOUND, exactly as its deletions already answer.
  // An empty answer used to mean both "no such batch" and "nothing moved yet",
  // so the card drew an empty table where it should have shown the refusal.
  if (!batch) throw deny(404, 'BATCH_NOT_FOUND')

  const movements = movementStore.filter((m) => m.batchId === batchId)
  const byType: Record<string, number> = {}

  for (const m of movements) {
    if (m.type === 'receipt' || m.type === 'transfer') continue
    if (m.type === 'correction') continue // applied in second pass
    if (movesOffcut(m)) continue
    if (m.type === 'return') {
      const reduceType = m.referenceType || ''
      if (reduceType && OUTGOING_MOVEMENT_TYPES.has(reduceType))
        byType[reduceType] = (byType[reduceType] || 0) - m.quantity
      continue
    }
    byType[m.type] = (byType[m.type] || 0) + m.quantity
  }
  // Second pass: corrections set aggregate directly
  for (const m of movements) {
    if (m.type !== 'correction' || !m.referenceType || m.referenceType === 'receipt') continue
    if (OUTGOING_MOVEMENT_TYPES.has(m.referenceType)) byType[m.referenceType] = m.quantity
  }

  const receiptQty = Math.max(0, batch.quantityRemaining)
  const result: BatchStatusAggregate[] = []
  if (receiptQty > 0) result.push({ type: 'receipt', quantity: receiptQty, uomId: batch.uomId })

  const sorted = Object.entries(byType)
    .filter(([, q]) => q > 0)
    .sort(([, a], [, b]) => b - a)
  for (const [type, quantity] of sorted) {
    result.push({ type: type as MovementType, quantity, uomId: batch.uomId })
  }
  return result
}

export async function mockGetBatchActiveSales(batchId: string): Promise<BatchActiveSale[]> {
  const batch = batchStore.find((b) => b.id === batchId)
  // Same rule as the aggregate above.
  if (!batch) throw deny(404, 'BATCH_NOT_FOUND')

  const returnQtyByRef: Record<string, number> = {}
  for (const m of movementStore) {
    if (m.batchId === batchId && m.type === 'return' && m.referenceId) {
      returnQtyByRef[m.referenceId] = (returnQtyByRef[m.referenceId] || 0) + m.quantity
    }
  }

  const sales = movementStore.filter((m) => m.batchId === batchId && m.type === 'sale')
  let idx = 0
  const result: BatchActiveSale[] = []
  for (const s of sales) {
    const returnedQty = s.referenceId ? returnQtyByRef[s.referenceId] || 0 : 0
    const remaining = s.quantity - returnedQty
    if (remaining <= 0) continue
    idx++
    result.push({
      id: `sale-${batchId}-${String(idx).padStart(3, '0')}`,
      movementId: s.id,
      quantity: remaining,
      uomId: s.uomId,
      referenceId: s.referenceId ?? null,
      soldAt: s.movedAt,
    })
  }
  return result
}

// ─── Cutting Operation ──────────────────────────────────────────────────────

/**
 * Резка: из партии выходят куски, пропилы и отходы.
 *
 * До этого здесь была заглушка — она списывала присланное `sourceQuantity`, не
 * смотрела ни на `offcuts`, ни на `kerfMm`, возвращала `{ offcuts: [],
 * wasteQuantity: 0 }` и не писала ни одного движения. То есть операция «прошла», а
 * обрезков не появлялось нигде.
 *
 * Всё, что уходит с партии, уходит через `mockCreateOffcut` и `writeMovement` — те
 * же две функции, что и при ручном создании обрезка. Второго пути списания нет.
 *
 * `sourceQuantity` здесь НЕ ВХОДНОЕ ЧИСЛО, а сверка: расход считается заново из
 * кусков, пропилов и отходов, и разошедшееся с клиентом значение — отказ, а не
 * повод поверить клиенту. Два числа, которые обязаны совпадать, расходятся ровно
 * тогда, когда одно из них считают в двух местах.
 */
export async function mockExecuteCutting(
  data: CuttingOperation,
): Promise<{ offcuts: WarehouseOffcut[]; wasteQuantity: number }> {
  const batch = batchStore.find((b) => b.id === data.sourceBatchId)
  if (!batch) throw deny(404, 'BATCH_NOT_FOUND')
  if (!Array.isArray(data.offcuts) || data.offcuts.length === 0) {
    throw deny(422, 'CUTTING_NO_OFFCUTS')
  }

  const kerfMm = data.kerfMm ?? 0
  const wasteQuantity = data.wasteQuantity ?? 0
  // Отрицательные пропил и отход отказывает `computeCuttingConsumption` — тем же
  // кодом `CUTTING_NEGATIVE_AMOUNT`, что стоял здесь отдельной строкой. Правило
  // переехало в домен, потому что форма его не знала: своя копия на сервере
  // означала, что клиент может её не иметь, и он её не имел.
  // Ширина реза в килограммах не выражается без веса погонного метра. Отказ, а не
  // молчаливый ноль: присланный пропил означает, что клиент считает его значащим.
  if (kerfMm > 0 && !isLinearBatchUnit(batch.uomId)) throw deny(422, 'CUTTING_KERF_NOT_APPLICABLE')

  const consumption = computeCuttingConsumption({
    offcuts: data.offcuts,
    kerfMm,
    wasteQuantity,
    uomId: batch.uomId,
    sourcePieces: data.sourcePieces,
  })
  if (!consumption.ok) throw deny(422, MATERIAL_ERROR_CODE[consumption.reason])
  if (consumption.consumed > batch.quantityRemaining) throw deny(422, 'INSUFFICIENT_QUANTITY')
  if (
    typeof data.sourceQuantity === 'number' &&
    Math.abs(data.sourceQuantity - consumption.consumed) > 1e-6
  ) {
    throw deny(422, 'CUTTING_QUANTITY_MISMATCH')
  }

  // Проверки закончились — теперь пишем. Ни одного отказа после первой записи:
  // резка одна проводка, и половина заявленного хуже, чем ничего.
  // У штучной партии расход принадлежит ОПЕРАЦИИ, а не куску: лист один, кусков из
  // него четыре, и списание по кускам списало бы четыре листа. Куски пишутся без
  // движения, а ушедшие листы уходят одним движением ниже. У измеримой партии всё
  // как было: сумма кусков и есть ушедший материал, и списывает его каждый кусок сам.
  const counted = isCountedBatchUnit(batch.uomId)
  const offcuts: WarehouseOffcut[] = []
  for (const offcut of data.offcuts) {
    offcuts.push(
      await mockCreateOffcut(
        { ...offcut, batchId: batch.id },
        counted ? { batchDebit: 0 } : undefined,
      ),
    )
  }

  if (counted) {
    await mockCreateMovement({
      type: 'offcut',
      batchId: batch.id,
      quantity: consumption.offcutTotal,
      referenceType: 'cutting',
      notes: `Cutting: ${consumption.offcutTotal} pieces cut into ${consumption.cuts} offcuts`,
    })
  }

  // Пропил и отход — металл, который с партии ушёл, но обрезком не стал. Одно
  // списание на оба, с расшифровкой в примечании: пропила физически больше нет,
  // отход существует и негоден.
  const scrap = roundQuantity(consumption.kerfTotal + consumption.waste)
  if (scrap > 0) {
    await mockCreateMovement({
      type: 'write-off',
      batchId: batch.id,
      quantity: scrap,
      referenceType: 'cutting',
      notes: `Cutting: kerf ${consumption.kerfTotal} (${consumption.cuts} cuts x ${kerfMm} mm), waste ${consumption.waste}`,
    })
  }

  return { offcuts, wasteQuantity: consumption.waste }
}

// ─── Audit helpers & generators ─────────────────────────────────────────────

function getOrCreateMovementAudit(movementId: string): StockAuditEntry[] {
  if (!movementAuditStore[movementId]) {
    const movement = movementStore.find((m) => m.id === movementId)
    // The asymmetry was worst here: an unknown movement got an empty log made
    // for it on the spot, so the read answered `[]` and the paired deletion
    // blamed the ENTRY (AUDIT_ENTRY_NOT_FOUND) for a movement that does not
    // exist. MOVEMENT_NOT_FOUND is the domain's own code — mockDeleteMovement
    // already refuses with it.
    if (!movement) throw deny(404, 'MOVEMENT_NOT_FOUND')
    movementAuditStore[movementId] = movement.auditLog ? structuredClone(movement.auditLog) : []
  }
  return movementAuditStore[movementId]
}

const movementAuditStore: Record<string, StockAuditEntry[]> = {}

// ─── Deficit ────────────────────────────────────────────────────────────────

export async function mockGetDeficitList(
  filters: {
    search: string
    priority?: string
    status?: string
    uomId?: string
    categoryIds?: string
    sortBy?: string
    sortDir?: string
  },
  pagination: { page: number; pageSize: number },
): Promise<DeficitListResponse> {
  let filtered = [...deficitStore]

  // Search by product name
  if (filters.search) {
    const q = filters.search.toLowerCase()
    filtered = filtered.filter(
      (d) =>
        d.productName.ru.toLowerCase().includes(q) ||
        d.productName.en.toLowerCase().includes(q) ||
        d.productName.lt.toLowerCase().includes(q),
    )
  }

  // Filter by priority
  if (filters.priority) {
    filtered = filtered.filter((d) => d.priority === filters.priority)
  }

  // Filter by status
  if (filters.status) {
    filtered = filtered.filter((d) => d.status === filters.status)
  }

  // Filter by unit
  if (filters.uomId) {
    filtered = filtered.filter((d) => d.uomId === filters.uomId)
  }

  // Sort
  const sortBy = filters.sortBy || 'deficitAmount'
  const sortDir = filters.sortDir || 'desc'
  filtered.sort((a, b) => {
    let cmp = 0
    if (sortBy === 'productName') cmp = a.productName.en.localeCompare(b.productName.en)
    else if (sortBy === 'currentStock') cmp = a.currentStock - b.currentStock
    else if (sortBy === 'minRequired') cmp = a.minRequired - b.minRequired
    else if (sortBy === 'deficitAmount') cmp = a.deficitAmount - b.deficitAmount
    else if (sortBy === 'priority') {
      const order: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 }
      cmp = (order[a.priority] ?? 0) - (order[b.priority] ?? 0)
    }
    return sortDir === 'desc' ? -cmp : cmp
  })

  return paginate(filtered, pagination.page, pagination.pageSize)
}

export async function mockGetDeficitItem(id: string): Promise<WarehouseDeficit> {
  const deficit = deficitStore.find((d) => d.id === id)
  if (!deficit) throw deny(404, 'DEFICIT_NOT_FOUND')
  return { ...deficit }
}

/**
 * Records that an order asked for more than the warehouse can cover.
 *
 * Synchronous so it can happen inside the same operation that accepted the line:
 * a shortage nobody wrote down is a shortage nobody buys, and the order would sit
 * there un-shippable with no trace of why.
 *
 * Количество приходит уже в единице ПАРТИИ (Р4) — это складской факт, и округляется
 * он складским правилом `roundQuantity` (шесть знаков), а не денежным `round2`. Один
 * килограмм недостачи у товара, который хранится в тоннах, — это 0,001 т: два знака
 * превратили бы его в ноль, и запись сказала бы «не хватает нисколько».
 */
export function recordShortage(data: {
  productId: string
  productName: string
  quantity: number
  uomId: string
  orderId: string
}): WarehouseDeficit {
  const now = new Date().toISOString()
  // Matched on the whole note, not a substring: "Order ORD-1" is contained in
  // "Order ORD-10", and one order's shortage would quietly overwrite another's.
  const note = `Order ${data.orderId}`
  const existing = deficitStore.find(
    (d) => d.productId === data.productId && d.status === 'open' && d.notes === note,
  )
  if (existing) {
    // The same order asking again is the same shortage, not a second one.
    existing.deficitAmount = roundQuantity(Math.max(existing.deficitAmount, data.quantity))
    existing.minRequired = existing.deficitAmount
    existing.updatedAt = now
    return existing
  }

  const deficit: WarehouseDeficit = {
    id: `whd-${String(deficitSeq++).padStart(3, '0')}`,
    productId: data.productId,
    productName: { ru: data.productName, en: data.productName, lt: data.productName },
    currentStock: 0,
    minRequired: roundQuantity(data.quantity),
    deficitAmount: roundQuantity(data.quantity),
    uomId: data.uomId,
    priority: 'high',
    status: 'open',
    suggestedOrderQty: roundQuantity(data.quantity),
    purchaseOrderId: null,
    notes: note,
    createdAt: now,
    updatedAt: now,
    auditLog: [],
  }
  deficitStore.push(deficit)
  // Only the record that was just OPENED is an event. The branch above — the
  // same order asking again — raises the amount on a shortage the user has
  // already been told about, and a second note about it says nothing new.
  notifyStockDeficit({ productId: deficit.productId, productName: deficit.productName })
  return deficit
}

/**
 * Takes back what an order filed, for one product or for all of them.
 *
 * A shortage is something a line PRODUCED, exactly as its reservation is, and it
 * has to go the same way: the line that asked for more than the shelf holds is
 * deleted, the order is deleted, and the record must not outlive either. Left
 * behind, it sits on the buying list asking somebody to purchase goods for an
 * order that cannot even be opened (contract §4.2).
 *
 * Only records this module filed itself are touched — a shortage entered by hand
 * carries no order note and is nobody's to remove.
 */
export function clearShortages(filter: { orderId: string; productId?: string }): void {
  const note = `Order ${filter.orderId}`
  for (let i = deficitStore.length - 1; i >= 0; i--) {
    const deficit = deficitStore[i]!
    if (deficit.notes !== note) continue
    if (filter.productId && deficit.productId !== filter.productId) continue
    deficitStore.splice(i, 1)
  }
}

export async function mockCreateDeficitItem(data: DeficitCreatePayload): Promise<WarehouseDeficit> {
  const id = `whd-${String(deficitSeq++).padStart(3, '0')}`
  const now = new Date().toISOString()
  const deficit: WarehouseDeficit = {
    id,
    productId: data.productId,
    productName: { ru: '', en: '', lt: '' },
    currentStock: 0,
    minRequired: data.minRequired,
    deficitAmount: data.minRequired,
    uomId: 'uom-pcs',
    priority: data.priority,
    status: 'open',
    suggestedOrderQty: null,
    purchaseOrderId: null,
    notes: data.notes ?? null,
    createdAt: now,
    updatedAt: now,
    auditLog: [],
  }
  deficitStore.push(deficit)
  return deficit
}

export async function mockPatchDeficitItem(
  id: string,
  delta: DeficitPatchPayload,
): Promise<WarehouseDeficit> {
  const deficit = deficitStore.find((d) => d.id === id)
  if (!deficit) throw deny(404, 'DEFICIT_NOT_FOUND')
  Object.assign(deficit, delta, { updatedAt: new Date().toISOString() })
  return { ...deficit }
}

export async function mockDeleteDeficitItem(id: string): Promise<void> {
  const idx = deficitStore.findIndex((d) => d.id === id)
  if (idx === -1) throw deny(404, 'DEFICIT_NOT_FOUND')
  deficitStore.splice(idx, 1)
}

// ─── FIFO Cost Calculation ──────────────────────────────────────────────────

/**
 * Which batches a quantity would consume, oldest first — and what it would cost.
 *
 * Runs on what is AVAILABLE, not on what is on the shelf: a batch already
 * promised to another order cannot also be promised here, or two orders would
 * both price the same tonne and only one could ever write it off.
 *
 * `exceptLine` excludes one line's own hold, so a line asking about itself is not
 * blocked by the goods it is already holding. Everyone else's holds count —
 * including other lines of the same order, which are separate claims.
 *
 * `claimed` is the other half of that same sentence, and it was missing. A hold
 * is not the only way a line stands on a batch: its breakdown claims those units
 * too, from the moment the line is written down and long before anybody reserves
 * anything. Asked for more without being told, FIFO offered a line the very batch
 * it was already standing on — 305 units handed out twice, a breakdown of 405
 * against a batch of 305, and a cost 3,1% under the truth wearing the label
 * "from stock".
 *
 * A shortage is REPORTED, never quietly averaged over: the caller decides whether
 * to accept the order and mark the cost as an estimate, and the goods still
 * cannot be shipped.
 */
export function mockFifoAllocation(
  productId: string,
  quantity: number,
  options?: {
    exceptLine?: { orderId: string; lineId: string }
    /** Per batch: what the asking line already claims and has not shipped. */
    claimed?: ReadonlyMap<string, number>
  },
): FifoResult {
  const batches: FifoBatch[] = batchesForProduct(productId).map((b) => ({
    batchId: b.id,
    offcutId: null,
    receivedAt: b.receivedAt,
    availableQuantity: computeAvailable(
      b.quantityRemaining,
      round2(
        reservedOn(b.id, { exceptLine: options?.exceptLine }) + (options?.claimed?.get(b.id) ?? 0),
      ),
    ),
    // A batch with no cost still holds goods, so FIFO must still see it. What it
    // cannot do is name a price: the order module has no "unknown" to carry, so
    // it reads 0 here. See the note in the audit report — the line should sell at
    // the price it was given and show "—" for margin (model §11.9), and that needs
    // a cost of `null` in FifoBatch, which lives outside this module.
    unitCost: b.unitPrice ?? 0,
    currency: b.currency,
  }))
  return allocateFifo(batches, quantity)
}

/**
 * The cost of a quantity, for the card to show before the line exists. Same
 * function the order module uses, so the preview and the stored line agree.
 */
export function mockCalculateFifoCost(
  productId: string,
  quantity: number,
  options?: { exceptLine?: { orderId: string; lineId: string } },
): { unitPrice: number; totalCost: number; shortageQuantity: number } {
  const fifo = mockFifoAllocation(productId, quantity, options)
  const covered = round2(quantity - fifo.shortageQuantity)
  return {
    // The shortage is priced at what the covered part costs — there is nothing
    // better to price it at — but it is reported so it can be called an estimate.
    unitPrice: fifo.weightedUnitCost,
    totalCost: round2(fifo.weightedUnitCost * covered),
    shortageQuantity: fifo.shortageQuantity,
  }
}

// ─── Export ─────────────────────────────────────────────────────────────────

export async function mockExportWarehouseCsv(_tab: string): Promise<string> {
  return 'mock-csv-data'
}

// ─── Audit endpoints ────────────────────────────────────────────────────────

export async function mockGetStockAudit(productId: string): Promise<StockAuditEntry[]> {
  const item = stockStore.find((s) => s.productId === productId)
  // "No such stock record" and "the log is empty" are two different answers, and
  // the deletion below has always told them apart. The read answered `[]` to
  // both, so the page drew an empty journal instead of the refusal.
  if (!item) throw deny(404, 'STOCK_NOT_FOUND')
  return item.auditLog ? structuredClone(item.auditLog) : []
}

export async function mockDeleteStockAuditEntry(productId: string, entryId: string): Promise<void> {
  const item = stockStore.find((s) => s.productId === productId)
  // The missing ENTITY is STOCK_NOT_FOUND; a record that exists with no log yet
  // is an entry nobody can find — the same answer the read gives by handing back
  // an empty journal. The old condition merged the two and called both "no stock".
  if (!item) throw deny(404, 'STOCK_NOT_FOUND')
  if (!item.auditLog) throw deny(404, 'AUDIT_ENTRY_NOT_FOUND')
  const idx = item.auditLog.findIndex((entry) => entry.id === entryId)
  if (idx === -1) throw deny(404, 'AUDIT_ENTRY_NOT_FOUND')
  item.auditLog.splice(idx, 1)
}

export async function mockGetBatchAudit(batchId: string): Promise<StockAuditEntry[]> {
  const batch = batchStore.find((b) => b.id === batchId)
  // Unknown batch — the same code its deletion answers.
  if (!batch) throw deny(404, 'BATCH_NOT_FOUND')
  // A read hands out a copy, like every other read here: returning the live array
  // let a caller edit the store by editing what it had merely asked to look at,
  // and made a deletion look as though it had not happened — the caller's own
  // array had already changed underneath it.
  return batch.auditLog ? structuredClone(batch.auditLog) : []
}

export async function mockDeleteBatchAuditEntry(batchId: string, entryId: string): Promise<void> {
  const batch = batchStore.find((b) => b.id === batchId)
  if (!batch) throw deny(404, 'BATCH_NOT_FOUND')
  if (!batch.auditLog) throw deny(404, 'AUDIT_ENTRY_NOT_FOUND')
  const idx = batch.auditLog.findIndex((entry) => entry.id === entryId)
  if (idx === -1) throw deny(404, 'AUDIT_ENTRY_NOT_FOUND')
  batch.auditLog.splice(idx, 1)
}

export async function mockGetOffcutAudit(offcutId: string): Promise<StockAuditEntry[]> {
  const offcut = offcutStore.find((o) => o.id === offcutId)
  // Unknown offcut — the same code its deletion answers.
  if (!offcut) throw deny(404, 'OFFCUT_NOT_FOUND')
  return offcut.auditLog ? structuredClone(offcut.auditLog) : []
}

export async function mockDeleteOffcutAuditEntry(offcutId: string, entryId: string): Promise<void> {
  const offcut = offcutStore.find((o) => o.id === offcutId)
  if (!offcut) throw deny(404, 'OFFCUT_NOT_FOUND')
  if (!offcut.auditLog) throw deny(404, 'AUDIT_ENTRY_NOT_FOUND')
  const idx = offcut.auditLog.findIndex((entry) => entry.id === entryId)
  if (idx === -1) throw deny(404, 'AUDIT_ENTRY_NOT_FOUND')
  offcut.auditLog.splice(idx, 1)
}

export async function mockGetMovementAudit(movementId: string): Promise<StockAuditEntry[]> {
  return structuredClone(getOrCreateMovementAudit(movementId))
}

export async function mockDeleteMovementAuditEntry(
  movementId: string,
  entryId: string,
): Promise<void> {
  const audit = getOrCreateMovementAudit(movementId)
  const idx = audit.findIndex((entry) => entry.id === entryId)
  if (idx === -1) throw deny(404, 'AUDIT_ENTRY_NOT_FOUND')
  audit.splice(idx, 1)
}

export async function mockGetDeficitAudit(deficitId: string): Promise<StockAuditEntry[]> {
  const deficit = deficitStore.find((d) => d.id === deficitId)
  // Unknown deficit — the same code its deletion answers.
  if (!deficit) throw deny(404, 'DEFICIT_NOT_FOUND')
  return deficit.auditLog ? structuredClone(deficit.auditLog) : []
}

export async function mockDeleteDeficitAuditEntry(
  deficitId: string,
  entryId: string,
): Promise<void> {
  const deficit = deficitStore.find((d) => d.id === deficitId)
  if (!deficit) throw deny(404, 'DEFICIT_NOT_FOUND')
  if (!deficit.auditLog) throw deny(404, 'AUDIT_ENTRY_NOT_FOUND')
  const idx = deficit.auditLog.findIndex((entry) => entry.id === entryId)
  if (idx === -1) throw deny(404, 'AUDIT_ENTRY_NOT_FOUND')
  deficit.auditLog.splice(idx, 1)
}

// ─── Audit sources ──────────────────────────────────────────────────────────

/**
 * The five warehouse logs, for the merged audit feed.
 *
 * Movements go through `getOrCreateMovementAudit` rather than `movement.auditLog`
 * on purpose: deletion edits that copy, and reading the seed instead would show
 * entries the delete button could never remove — two views of one log that
 * disagree, which is the whole thing the feed must not do.
 */
export function warehouseAuditSources(): AuditSource[] {
  const sources: AuditSource[] = []

  for (const item of stockStore) {
    if (item.auditLog.length) {
      sources.push({
        entityType: 'stock',
        entityId: item.productId,
        entityLabel: item.productName.en || item.productName.ru || item.productId,
        log: item.auditLog,
      })
    }
  }
  for (const batch of batchStore) {
    if (batch.auditLog?.length) {
      sources.push({
        entityType: 'batch',
        entityId: batch.id,
        entityLabel: batch.batchNumber,
        log: batch.auditLog,
      })
    }
  }
  for (const offcut of offcutStore) {
    if (offcut.auditLog.length) {
      sources.push({
        entityType: 'offcut',
        entityId: offcut.id,
        entityLabel: offcut.batchNumber ? `${offcut.batchNumber} / ${offcut.id}` : offcut.id,
        log: offcut.auditLog,
      })
    }
  }
  for (const movement of movementStore) {
    if (!preExistingMovementIds.has(movement.id)) continue
    const log = getOrCreateMovementAudit(movement.id)
    if (log.length) {
      sources.push({
        entityType: 'movement',
        entityId: movement.id,
        entityLabel: movement.batchNumber
          ? `${movement.batchNumber} / ${movement.id}`
          : movement.id,
        log,
      })
    }
  }
  for (const deficit of deficitStore) {
    if (deficit.auditLog.length) {
      sources.push({
        entityType: 'deficit',
        entityId: deficit.id,
        entityLabel: deficit.productName.en || deficit.productName.ru || deficit.id,
        log: deficit.auditLog,
      })
    }
  }

  return sources
}

// ─── Refusals ───────────────────────────────────────────────────────────────

/**
 * Коды, бросаемые литералом в этом файле, — 17 из 22 домена. Остальные пять
 * (`BATCH_UNIT_NOT_SUPPORTED`, `OFFCUT_DIMENSION_MISSING`, `OFFCUT_PIECES_NOT_INTEGER`,
 * `CUTTING_NEGATIVE_AMOUNT`, `CUTTING_SOURCE_PIECES_INVALID`) приходят из
 * `MATERIAL_ERROR_CODE` в `domain/cutting.ts`, куда эта задача не заходит — там
 * они типизированы как `string`, а не как литералы, поэтому у `deny()` ниже
 * этот тип в объединении со `string`: сузить принимаемый тип до одних
 * литералов значило бы править чужой модуль ради типа, а не ради поведения.
 * Полный каталог всех 22 кодов с эндпоинтами — в
 * `roo_code/roo-context/api/warehouse.md`.
 */
type WarehouseRefusalCode =
  | 'STOCK_ITEM_NOT_FOUND'
  | 'BATCH_NOT_FOUND'
  | 'BATCH_CURRENCY_NOT_BASE'
  | 'BATCH_LINKED_TO_ORDER'
  | 'OFFCUT_NOT_FOUND'
  | 'OFFCUT_PRODUCT_MISMATCH'
  | 'OFFCUT_NOT_AVAILABLE'
  | 'OFFCUT_SIZE_NOT_EXPRESSIBLE'
  | 'OFFCUT_LINKED_TO_ORDER'
  | 'INSUFFICIENT_QUANTITY'
  | 'MOVEMENT_NOT_FOUND'
  | 'DEFICIT_NOT_FOUND'
  | 'STOCK_NOT_FOUND'
  | 'AUDIT_ENTRY_NOT_FOUND'
  | 'CUTTING_NO_OFFCUTS'
  | 'CUTTING_KERF_NOT_APPLICABLE'
  | 'CUTTING_QUANTITY_MISMATCH'

/**
 * Отказ мока в форме настоящего сервера: код в поле `code`, статус — по таблице
 * §2 общих соглашений (`roo_code/roo-context/api/00-conventions.md:62-68`):
 * `*_NOT_FOUND` → 404, `BATCH_LINKED_TO_ORDER` и `OFFCUT_LINKED_TO_ORDER` → 409
 * (обе — конфликт состояния, а не отсутствие сущности), остальное → 422.
 *
 * Голый `Error(<код>)` держал код в `message` — сервер так не отвечает (§2).
 * `message` при этом остаётся прежним текстом целиком: на него смотрят уже
 * написанные спеки, которых эта задача не переписывает.
 *
 * Блок стоит в конце файла, а не в начале, как в `mocks/settings.ts` и
 * `mocks/clients.ts`: на `mocks/warehouse.ts:<строка>` ссылаются 144 места в
 * документах контракта, и вставка блока в начало сдвинула бы их все разом.
 * Объявление `function` поднимается (hoisting), поэтому вызовы этого
 * помощника выше его собственного объявления — законны.
 */
function deny(status: number, code: WarehouseRefusalCode | string): ApiRequestError {
  return new ApiRequestError({ status, message: code, code })
}

// Импорт типа — здесь же, а не в общем блоке наверху файла: верхний блок читают
// 144 ссылки `файл:строка` из документов контракта на *нижележащие* строки, и
// лишняя строка там сдвинула бы их все разом (та же причина, что у позиции
// `deny()`). Новый тип нужен только этому блоку, и граница импорта/вызова здесь
// внутри модуля не значит ничего — `import` поднимается, как и `function`.
import type { BatchOffer } from '@/types/warehouse'

/**
 * Партии, из которых СТРОКА ЗАКАЗА может выбрать себе доли (Р9, contract
 * `GET /api/warehouse/batches/offers`).
 *
 * Блок — в самом конце файла, тем же приёмом и по той же причине, что у
 * `deny()` чуть выше: вставка где угодно раньше сдвинула бы разом все 144
 * ссылки `файл:строка`, которые документы контракта держат на это место.
 *
 * Свободное — тем же `computeAvailable` и тем же `reservedOn`, какими FIFO
 * (`mockFifoAllocation` выше) считает `availableQuantity`: второй расчёт
 * одного и того же числа расходится с первым молча, и расхождение
 * обнаруживается только на списании. `heldByLine` — отдельный вопрос к тому
 * же хранилищу удержаний (`reservedForLineOnBatch`, построен на тех же
 * `RESERVATIONS`, что и `findReservations`), а не вычитание одного числа из
 * другого: своя доля входит в `free`, но строке нужно видеть её и отдельно.
 *
 * `orderId`/`lineId` — опциональны: у ещё не сохранённой строки их нет, а
 * удержание может возникнуть только из разбивки уже сохранённой строки —
 * значит своего хвата у неё по построению нет. Без них `heldByLine` — 0, а
 * `free` не исключает ничьего резерва (исключать нечего — это и есть «нет
 * своего»).
 *
 * Партия без цены приходит с `unitCost: null` — в отличие от FIFO, где
 * неизвестная цена подставляется нулём (причина названа там), здесь выбор
 * делает человек и должен увидеть пробел, а не выдуманную бесплатность.
 *
 * Склад не хранит заказы и не имеет права их спрашивать (модуль `orders.ts`
 * сам импортирует этот файл — обратный импорт был бы циклом), поэтому
 * принадлежность `orderId` вызывающему заказу эта функция не проверяет:
 * `orderId`/`lineId` здесь — только пара для `exceptLine`, не предмет
 * проверки прав. Эта обязанность контракта остаётся на вызывающем — записано
 * в журнале цикла проверок, а не обойдено придуманным импортом.
 */
export function mockGetBatchOffers(
  productId: string,
  options?: { orderId?: string; lineId?: string },
): BatchOffer[] {
  if (!PRODUCTS_STORE.find((p) => p.id === productId)) {
    throw deny(404, 'CATALOG_PRODUCT_NOT_FOUND')
  }

  const exceptLine =
    options?.orderId != null && options?.lineId != null
      ? { orderId: options.orderId, lineId: options.lineId }
      : undefined

  return batchesForProduct(productId).map((b) => ({
    batchId: b.id,
    batchNumber: b.batchNumber,
    lotCode: b.lotCode,
    productId: b.productId,
    receivedAt: b.receivedAt,
    supplierName: b.supplierName,
    location: b.location,
    certificateRef: b.certificateRef,
    uomId: b.uomId,
    free: computeAvailable(b.quantityRemaining, reservedOn(b.id, { exceptLine })),
    heldByLine: exceptLine
      ? reservedForLineOnBatch(exceptLine.orderId, exceptLine.lineId, b.id)
      : 0,
    unitCost: b.unitPrice,
    currency: b.currency,
    actualWeightPerUnitKg: b.actualWeightPerUnitKg,
    pieceLengthM: b.pieceLengthM,
  }))
}
