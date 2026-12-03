import type { TranslatedString } from './i18n'
import type { PaginatedResponse } from './api'

// ─── Enums ──────────────────────────────────────────────────────────────────

/** Movement direction */
export type MovementType =
  | 'receipt'
  | 'expense'
  | 'transfer'
  | 'write-off'
  | 'return'
  | 'return-to-supplier'
  | 'correction'
  | 'production'
  | 'sale'
  | 'storage'
  | 'offcut'

/** Batch status — based on aggregate distribution */
export type BatchStatus =
  | 'available'
  | 'in_storage'
  | 'in_production'
  | 'sold'
  | 'scrapped'
  | 'expensed'
  | 'returned_to_supplier'
  | 'partial'
  | 'depleted'
  | 'reserved'
  | 'converted_to_offcuts'

/** Offcut (обрезок) status — analogous to BatchStatus */
export type OffcutStatus =
  | 'available'
  | 'reserved'
  | 'in_production'
  | 'sold'
  | 'scrapped'
  | 'expensed'
  | 'returned_to_supplier'
  | 'in_storage'

/** Deficit urgency level */
export type DeficitPriority = 'critical' | 'high' | 'medium' | 'low'

/** Deficit status */
export type DeficitStatus = 'open' | 'in_progress' | 'ordered' | 'resolved' | 'cancelled'

// ─── Batch File ─────────────────────────────────────────────────────────────

export interface WarehouseBatchFile {
  id: string
  name: TranslatedString
  size: number
  type: string
  uploadedAt: string
}

// ─── Batch (Партия) ─────────────────────────────────────────────────────────

export interface WarehouseBatch {
  id: string
  /**
   * Прикреплённые файлы. Необязательно СОЗНАТЕЛЬНО (решение 2026-08-25): контракт
   * для складских сущностей это поле не описывает, а значит гарантии, что сервер
   * его пришлёт, нет. Сделаешь обязательным — страховки в композаблах станут
   * мёртвым кодом, их снимут, и первый же ответ без `files` уронит карточку.
   */
  files?: WarehouseBatchFile[]
  /**
   * Ссылка на товар. Имени товара здесь нет НАМЕРЕННО (пункт 4e): владелец имени —
   * карточка товара, а копия в партии разошлась с ней у 92 партий из 100. Подпись
   * собирает `productLabel` из `@/domain/product` в момент показа.
   */
  productId: string
  /** Supplier reference */
  supplierId: string | null
  supplierName: TranslatedString | null
  /** Batch identifier from supplier (invoice/waybill №) */
  batchNumber: string
  /** Internal lot code (auto-generated or manual) */
  lotCode: string
  /** Quantity (in warehouse_uom of the product) */
  quantity: number
  /** Remaining quantity (in warehouse_uom) */
  quantityRemaining: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
  /**
   * Warehouse cost per warehouse_uom, ALWAYS in the base currency.
   *
   * `null` when nobody priced it: the purchase was in another currency and the
   * base-currency sum was left empty. There is no exchange rate in this system,
   * so the batch has no cost until a human names one — and `null` says exactly
   * that, where 0 would claim the goods were free.
   */
  unitPrice: number | null
  /** Total cost = quantity × unitPrice; `null` when the batch has no cost. */
  totalCost: number | null
  /** Currency of `unitPrice` — the base currency, and nothing else (§7.1). */
  currency: string
  /** Date of receipt */
  receivedAt: string
  /** Expiration / shelf-life date (nullable) */
  expiresAt: string | null
  /** Storage location (rack/shelf/zone) */
  location: string | null
  /** Quality certificate / document reference */
  certificateRef: string | null
  status: BatchStatus
  /** Notes */
  notes: string | null
  /** Link to order if batch is reserved/allocated to an order */
  orderId: string | null
  createdAt: string
  updatedAt: string
  /** Profit margin percent (editable, default from settings.constants.defaultMargin) */
  marginPercent: number | null

  /**
   * Фактический вес одной складской единицы, кг (Р3, П137 п. 7).
   *
   * `null` — замера у партии нет. Нужен только при
   * `constants.weightBasis = 'actual'`: по умолчанию вес строки считается
   * теоретическим, и эта разница до отчёта не доходит. Класть сюда номинал
   * товара было бы второй записью одного числа — номинал берётся у товара.
   */
  actualWeightPerUnitKg: number | null
  /**
   * Фактическая длина одного хлыста/листа, м (Р3, Р9).
   *
   * `null` — номинал товара. Отличается от номинала штатно: заводская партия
   * приходит на 12 м против каталоговых 6, и строка, закреплённая за такой
   * партией, обязана помнить именно 12 — иначе отгрузка «двадцати хлыстов»
   * спишет 120 м, которых на полке нет.
   */
  pieceLengthM: number | null

  /** Batch change audit log (empty for most batches) */
  auditLog?: StockAuditEntry[]

  // ═══════════════════════════════════════════════════════════════
  // Purchase audit trail (read-only, set at creation)
  // ═══════════════════════════════════════════════════════════════
  /** Original quantity at purchase (in supplier's unit) */
  receivedQuantity: number | null
  /** Supplier's unit of measure at purchase */
  receivedUnitId: string | null
  /** Original unit price in supplier's currency */
  receivedUnitPrice: number | null
  /** Original purchase currency */
  receivedCurrencyId: string | null
  /** Unit-of-measure factor used (received_qty → warehouse_qty). Not a currency rate. */
  purchaseToWarehouseRate: number | null
}

export interface BatchListItem {
  id: string
  productId: string
  batchNumber: string
  lotCode: string
  quantity: number
  quantityRemaining: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
  /** `null` when nobody priced the batch — an unknown cost is not a zero one. */
  unitPrice: number | null
  currency: string
  receivedAt: string
  status: BatchStatus
  /** Link to order if batch is reserved/allocated to an order */
  orderId: string | null
}

export interface BatchCreatePayload {
  productId: string
  supplierId?: string | null
  batchNumber: string
  lotCode: string
  quantity: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
  /**
   * Warehouse cost in the BASE currency, named by a human.
   *
   * Optional on purpose: for a purchase in the base currency it is derived from
   * the purchase and nobody is asked for it, and for a purchase in another
   * currency it may be left empty — then the batch has no cost.
   */
  unitPrice?: number | null
  /** Must be the base currency if sent at all — the warehouse layer speaks no other. */
  currency?: string
  receivedAt: string
  expiresAt?: string | null
  location?: string | null
  certificateRef?: string | null
  notes?: string | null
  /**
   * Фактический вес одной складской единицы, кг (Р3).
   *
   * `null`/не передан — замера не было: номинал берётся у товара. Ноль —
   * это измерение, а не пустота; политику нуля решает форма, здесь она не
   * навязывается, чтобы не подменять одно правило другим.
   */
  actualWeightPerUnitKg?: number | null
  /**
   * Фактическая длина одного хлыста/листа, м (Р3, Р9).
   *
   * `null`/не передан — номинал товара. Заводская партия штатно приходит
   * 12 м против каталоговых 6, и строка, закреплённая за такой партией,
   * обязана помнить именно 12.
   */
  pieceLengthM?: number | null

  // Purchase audit trail (optional for backward compat)
  receivedQuantity?: number | null
  receivedUnitId?: string | null
  receivedUnitPrice?: number | null
  receivedCurrencyId?: string | null
  purchaseToWarehouseRate?: number | null
}

export interface BatchPatchPayload {
  batchNumber?: string
  lotCode?: string
  quantity?: number
  /** Warehouse cost in the base currency; `null` clears it. */
  unitPrice?: number | null
  /** Only the base currency is accepted — see WarehouseBatch.unitPrice. */
  currency?: string
  location?: string | null
  certificateRef?: string | null
  status?: BatchStatus
  notes?: string | null
  /** Фактический вес одной складской единицы, кг; `null` возвращает «не замерено» (Р3). */
  actualWeightPerUnitKg?: number | null
  /** Фактическая длина одного хлыста/листа, м; `null` возвращает номинал товара (Р3). */
  pieceLengthM?: number | null
  /** File IDs to attach (replaces existing) */
  fileIds?: string[]
}

// ─── Offcut (Обрезок / Atraiža) ─────────────────────────────────────────────

export interface WarehouseOffcut {
  id: string
  /** Source batch */
  batchId: string
  batchNumber: string
  /**
   * Ссылка на товар — ВСЕГДА товар исходной партии (`batch.productId`).
   *
   * Обрезок режут из партии, значит другого товара у него быть не может. До пункта 4e
   * поле заполнялось независимо от партии, и 10 обрезков из 13 висели на партии чужого
   * товара. Имя товара, как и у партии, здесь не хранится.
   */
  productId: string
  /** Product category ID (for filtering / display) */
  categoryId: string | null
  /** Offcut type: 'sheet' for 2D materials, 'linear' for pipes/beams/etc. */
  offcutType: 'sheet' | 'linear'
  /** Dimensions */
  lengthMm: number | null
  widthMm: number | null
  thicknessMm: number | null
  /** Actual weight */
  weightKg: number | null
  /** Quantity (usually 1 piece) */
  quantity: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
  /** Storage location */
  location: string | null
  status: OffcutStatus
  /** Notes (e.g. "suitable for small parts") */
  notes: string | null
  /** QR code data (for scanning) */
  qrData: string | null
  /** Attached files (certificates, photos). Необязательно — см. `WarehouseBatch.files`. */
  files?: WarehouseBatchFile[]
  /** Link to order if offcut is reserved for an order */
  orderId: string | null
  createdAt: string
  updatedAt: string
  /** Offcut change audit log */
  auditLog: StockAuditEntry[]
}

export interface OffcutListItem {
  id: string
  batchId: string
  batchNumber: string
  productId: string
  categoryId: string | null
  offcutType: 'sheet' | 'linear'
  lengthMm: number | null
  widthMm: number | null
  weightKg: number | null
  quantity: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
  location: string | null
  status: OffcutStatus
  /** Link to order if offcut is reserved for an order */
  orderId: string | null
}

/**
 * Обрезок, ПРЕДЛОЖЕННЫЙ строке заказа: сам кусок плюс то, что о нём знает только склад.
 *
 * Отдельный тип, а не поля в `OffcutListItem`: складская вкладка перечисляет куски, а
 * это ответ на другой вопрос — «что этот кусок даст строке заказа». Материал в единице
 * ПАРТИИ и цена партии-родителя не выводятся из списочной записи (в ней нет ни толщины,
 * ни единицы партии, ни её цены), а угадывать их на клиенте значило бы завести вторую
 * реализацию правила из `offcutAllocation`.
 *
 * Пункт 7 плана `review-followups.md`: обрезки в автоматический FIFO НЕ попадают —
 * кусок выбирают глазами по размеру, а не по дате поступления, — поэтому единственный
 * путь обрезка в заказ проходит через этот список.
 */
export interface OffcutOffer {
  id: string
  batchId: string
  batchNumber: string
  productId: string
  offcutType: 'sheet' | 'linear'
  lengthMm: number | null
  widthMm: number | null
  thicknessMm: number | null
  weightKg: number | null
  /** Счётчик кусков — обычно 1. Не количество материала. */
  quantity: number
  location: string | null
  /** Сколько материала кусок забрал с партии, в единице ПАРТИИ. */
  material: number
  /** Единица партии, в которой выражен `material` (`Uom.id`). */
  batchUomId: string
  /** Цена партии-родителя за единицу — себестоимость куска. */
  unitCost: number
  /** Валюта этой цены. Подпись на числе, никогда не множитель. */
  currency: string
}

export interface OffcutCreatePayload {
  batchId: string
  categoryId?: string | null
  offcutType?: 'sheet' | 'linear'
  lengthMm?: number | null
  widthMm?: number | null
  thicknessMm?: number | null
  weightKg?: number | null
  quantity: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
  location?: string | null
  notes?: string | null
  /** File IDs to attach to the offcut */
  fileIds?: string[]
}

export interface OffcutPatchPayload {
  status?: OffcutStatus
  notes?: string | null
  location?: string | null
  /**
   * Вес, ВВЕДЁННЫЙ РУКАМИ. `null` — «не вводили, пусть отвечает вывод».
   *
   * Выведенное значение здесь не хранится и храниться не должно: оно считается из
   * размеров куска и плотности материала, а ни то, ни другое со временем не меняется.
   * Образец `unitCost` / `costSource` / `manualUnitCost` у строки заказа хранит все три
   * НАМЕРЕННО — там себестоимость это снимок момента (FIFO-цена партий на дату строки),
   * и она обязана не меняться вслед за складом. У веса такой причины нет, поэтому форма
   * здесь другая: одно поле, а источник вычисляется — есть значение, значит руками.
   */
  weightKg?: number | null
  /** File IDs to attach (replaces existing) */
  fileIds?: string[]
}

// ─── Movement (Движение) ────────────────────────────────────────────────────

export interface WarehouseMovement {
  id: string
  type: MovementType
  /** Reference to batch */
  batchId: string
  batchNumber: string
  /** Reference to offcut (if movement belongs to an offcut) */
  offcutId: string | null
  /** Link to product — always the product of `batchId`; see `WarehouseOffcut.productId`. */
  productId: string
  /** Quantity moved */
  quantity: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
  /** Unit price at time of movement */
  unitPrice: number
  /** Total cost = quantity × unitPrice */
  totalCost: number
  /** For expense: reference to order / production order */
  referenceId: string | null
  referenceType: string | null
  /** For transfer: source/destination location */
  fromLocation: string | null
  toLocation: string | null
  /** Performer */
  performedBy: string | null
  /** Notes / reason */
  notes: string | null
  /** Timestamp */
  movedAt: string
  createdAt: string
  /** Movement change audit log */
  auditLog: StockAuditEntry[]
  /** Currency copied from batch.currency at creation */
  currency: string
}

export interface MovementListItem {
  id: string
  type: MovementType
  batchId: string
  batchNumber: string
  offcutId: string | null
  productId: string
  quantity: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
  unitPrice: number
  referenceId: string | null
  referenceType: string | null
  notes: string | null
  movedAt: string
  currency: string
}

export interface MovementCreatePayload {
  type: MovementType
  batchId: string
  /** Reference to offcut (if movement belongs to an offcut) */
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
  currency?: string
}

// ─── Cutting (Резка) — special operation ────────────────────────────────────

export interface CuttingOperation {
  /** Source batch ID */
  sourceBatchId: string
  /** Quantity of source material consumed */
  sourceQuantity: number
  /** Kerf (ширина реза) in mm */
  kerfMm: number
  /** Resulting offcuts */
  offcuts: Omit<OffcutCreatePayload, 'batchId'>[]
  /** Waste / scrap quantity */
  wasteQuantity: number
  /**
   * Сколько ШТУК ПАРТИИ пущено в резку. Только для штучной партии: у измеримой
   * расход выводится из размеров кусков, а у штучной выводиться не из чего —
   * лист, распущенный на четыре куска, это один ушедший лист.
   */
  sourcePieces?: number
  /** Notes */
  notes?: string | null
}

// ─── Deficit (Дефицит) ──────────────────────────────────────────────────────

export interface WarehouseDeficit {
  id: string
  /** Link to product that is in deficit */
  productId: string
  productName: TranslatedString
  /** Current stock quantity */
  currentStock: number
  /** Minimum required stock */
  minRequired: number
  /** Deficit amount = minRequired - currentStock (positive) */
  deficitAmount: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
  priority: DeficitPriority
  status: DeficitStatus
  /** Suggested order quantity */
  suggestedOrderQty: number | null
  /** Link to purchase order if ordered */
  purchaseOrderId: string | null
  /** Notes */
  notes: string | null
  createdAt: string
  updatedAt: string
  /** Deficit change audit log */
  auditLog: StockAuditEntry[]
}

export interface DeficitListItem {
  id: string
  productId: string
  productName: TranslatedString
  currentStock: number
  minRequired: number
  deficitAmount: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
  priority: DeficitPriority
  status: DeficitStatus
  /**
   * Why this is on the buying list — for a shortage an order filed, it names the
   * order (`Order ORD-…`).
   *
   * Declared because the row already carried it: the list endpoint hands the
   * whole record back, and a field a payload carries but a type does not name is
   * a column nobody reads off the schema (contract §3). It is also what ties a
   * shortage to the order that caused it, which is how it gets cleared again.
   */
  notes: string | null
}

export interface DeficitCreatePayload {
  productId: string
  minRequired: number
  priority: DeficitPriority
  notes?: string | null
}

export interface DeficitPatchPayload {
  minRequired?: number
  priority?: DeficitPriority
  status?: DeficitStatus
  suggestedOrderQty?: number | null
  purchaseOrderId?: string | null
  notes?: string | null
}

// ─── Stock Audit Entry ──────────────────────────────────────────────────────

/**
 * One recorded change, addressed by `id` and never by its place in the list.
 *
 * A position always names something, so a stale one deletes whatever slid into
 * it — silently. That happens without any concurrency at all: delete one entry
 * and every later position in the same log shifts under the rows still on
 * screen. The order card met this first and answered it the same way
 * (`OrderAuditEntry`, `types/order.ts`); the other eight entities follow it here,
 * so the whole system addresses a record the same way, and the audit feed can
 * name a row as entity type + entity id + entry id.
 *
 * The id is unique inside its own log, like an order line id and for the same
 * reason: the record is reached through its entity's path,
 * `DELETE /api/<entity>/:id/audit/:entryId`. The prefix says which kind of
 * entity the log belongs to, so a row in the merged feed can be read on sight.
 */
export interface StockAuditEntry {
  id: string
  timestamp: string
  user: TranslatedString
  userInitials: string
  property: TranslatedString
  oldValue: string
  newValue: string
}

/**
 * An entry as written in a mock seed file — everything but the id.
 *
 * The seeds carry no ids: 294 of them exist across eight files, and typing them
 * out by hand would be 294 chances to repeat one. `sealAuditIds` assigns them
 * when the store is built, which is also what a real backend does with a
 * generated column.
 */
export type StockAuditSeed = Omit<StockAuditEntry, 'id'>

// ─── Batch Status Aggregate (Агрегированные данные по статусам партии) ──────

export interface BatchStatusAggregate {
  type: MovementType
  quantity: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
}

// ─── Batch Active Sale (Активная продажа для возврата) ───────────────────────

export interface BatchActiveSale {
  id: string
  movementId: string
  quantity: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
  /** Customer / order reference */
  referenceId: string | null
  /** Sale date */
  soldAt: string
}

// ─── Stock Overview (Общий остаток) ─────────────────────────────────────────

export interface StockOverviewItem {
  productId: string
  productName: TranslatedString
  /** Total quantity across all batches */
  totalQuantity: number
  /** Reserved quantity */
  reservedQuantity: number
  /** Available quantity = total - reserved */
  availableQuantity: number
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId: string
  /** Number of active batches */
  batchCount: number
  /** Weighted average unit price */
  avgUnitPrice: number
  /** Total stock value */
  totalValue: number
  /** Minimum stock threshold (from product) */
  minStock: number | null
  /** Whether this product is in deficit */
  isDeficit: boolean
  /** Product category ID (for filtering) */
  categoryId?: string | null
  /** Product category name (for display) */
  categoryName?: TranslatedString | null
  /** Stock change audit log */
  auditLog: StockAuditEntry[]
}

export interface StockPatchPayload {
  /** Product name (TranslatedString) */
  productName?: TranslatedString
  /** Единица измерения — ссылка на справочник настроек (`Uom.id`). */
  uomId?: string
  /** Weighted average unit price */
  avgUnitPrice?: number
  /** Minimum stock threshold */
  minStock?: number | null
  /** Product category name (for display) */
  categoryName?: TranslatedString | null
}

// ─── Filters ────────────────────────────────────────────────────────────────

// ─── Batch offers ──────────────────────────────────────────────────────────

/**
 * Партия, ПРЕДЛОЖЕННАЯ строке заказа (Р9, `GET /api/warehouse/batches/offers`).
 *
 * Отдельный тип, а не `WarehouseBatch`. Список партий перечисляет то, что лежит
 * на полке; это ответ на другой вопрос — «что эта партия может дать именно этой
 * строке прямо сейчас». Свободное количество считается за вычетом резервов
 * ДРУГИХ строк, а своё удержание этой строки в него не входит; выводить оба
 * числа из складской записи на клиенте значило бы завести вторую реализацию
 * правила «что свободно» (Л5).
 */
export interface BatchOffer {
  batchId: string
  batchNumber: string
  lotCode: string
  productId: string
  receivedAt: string
  supplierName: TranslatedString | null
  location: string | null
  certificateRef: string | null
  /** Единица партии — в ней выражены `free` и `heldByLine`. */
  uomId: string
  /** Свободно за вычетом резервов ДРУГИХ строк и материала обрезков. */
  free: number
  /** Сколько из партии уже держит ЭТА строка (0 для несохранённой). */
  heldByLine: number
  /** `null` — партии не назначена цена; пересчёт в цену строки невозможен. */
  unitCost: number | null
  currency: string
  actualWeightPerUnitKg: number | null
  pieceLengthM: number | null
}

/**
 * Партия, выбранная руками, и сколько из неё взять (Р9).
 *
 * Количество — в единице ПАРТИИ, потому что заказ спрашивает партию в её
 * собственной мере: у продажи и склада они совпадают у 113 товаров из 114, а у
 * оставшегося расходятся в тысячу раз. Перевод в единицу строки делает сервер,
 * где эта граница и живёт (Р4), — клиенту второго экземпляра правила не нужно.
 */
export interface BatchPick {
  batchId: string
  /** Количество в единице партии (`BatchOffer.uomId`). */
  quantity: number
}

// ─── Stock Reservation ──────────────────────────────────────────────────────

/**
 * Goods promised to an order but still physically in the warehouse.
 *
 * Deliberately NOT a movement: a reservation does not change how much is on the
 * shelf, it changes how much is available. And deliberately not a field on the
 * batch — one batch serves many orders at once, which a single `orderId` cannot
 * express. Available = quantityRemaining − sum of reservations.
 */
export interface StockReservation {
  id: string
  batchId: string | null
  offcutId: string | null
  orderId: string
  /** Which order line the reservation belongs to. */
  lineId: string
  quantity: number
  createdAt: string
}

export interface WarehouseFilters {
  search: string
  productId?: string
  supplierId?: string
  status?: BatchStatus | OffcutStatus | DeficitStatus
  type?: MovementType
  priority?: DeficitPriority
  uomId?: string
  offcutType?: 'sheet' | 'linear'
  categoryIds?: string[]
  batchNumber?: string
  referenceId?: string
  offcutId?: string
  dateFrom?: string
  dateTo?: string
  sortBy?: string
  sortDir?: 'asc' | 'desc'
}

/** Filters specific to the Stock Overview tab (server-side) */
export interface StockFilters {
  search: string
  categoryIds: string[]
  uomId: string
  showDeficitOnly: boolean
  showInStockOnly: boolean
  sortBy:
    | 'name'
    | 'totalQuantity'
    | 'availableQuantity'
    | 'uomId'
    | 'avgUnitPrice'
    | 'totalValue'
    | 'minStock'
    | null
  sortDir: 'asc' | 'desc'
}

// ─── API response wrappers (for convenience) ────────────────────────────────

export type BatchListResponse = PaginatedResponse<BatchListItem>
export type OffcutListResponse = PaginatedResponse<OffcutListItem>
export type MovementListResponse = PaginatedResponse<MovementListItem>
export type DeficitListResponse = PaginatedResponse<DeficitListItem>
export type StockOverviewResponse = PaginatedResponse<StockOverviewItem>
