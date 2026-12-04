/**
 * One table cell of an order line — shared by the goods table and the services
 * table.
 *
 * Both tables show the same six numeric columns, read them the same way, and
 * turn the same typed number into the same edit. Kept in one place so the two
 * cannot drift apart: a change here is a change to both, and a second copy of
 * any of these is forbidden.
 *
 * The goods table's quantity cell wraps its input in a unit picker (этап 1, Р2)
 * and therefore reports text rather than an event — the rule that decides what
 * an edit is (`commitCellText`) is shared, which is the whole point of the file.
 *
 * Pure module: no Vue, no toast, no composable. The only things it needs from
 * the page are a translation function and the handler that actually applies an
 * edit — both passed in.
 */
import { canDeleteLine, canEditLineField, type LineEditOp, type LineKind } from './orderLineEdits'
import { lineWeightIn, toPricingLine } from './orderLines'
import { calcLine, formatCents as money } from '@/domain/orderPricing'
import type { OrderItem, OrderService } from '@/types/order'

export type CellField =
  | 'quantity'
  | 'unitCost'
  | 'marginPercent'
  | 'discountPercent'
  | 'unitPrice'
  | 'lineTotal'

export type OrderLine = OrderItem | OrderService

export interface LineCell {
  field: CellField
  label: string
  step: string
  suffix: string
}

export const ALL_LINE_CELLS = [
  { field: 'quantity', label: 'orders.col_quantity', step: '0.001', suffix: '' },
  { field: 'unitCost', label: 'orders.col_unit_cost', step: '0.01', suffix: '' },
  { field: 'marginPercent', label: 'orders.col_margin_percent', step: '0.1', suffix: '%' },
  { field: 'discountPercent', label: 'orders.col_discount', step: '0.1', suffix: '%' },
  { field: 'unitPrice', label: 'orders.col_unit_price', step: '0.01', suffix: '' },
  { field: 'lineTotal', label: 'orders.col_total_price', step: '0.01', suffix: '' },
] as const satisfies ReadonlyArray<LineCell>

/**
 * What the reader may do with a line, as one value.
 *
 * Passed whole rather than as two loose booleans: `canSeeCost` and
 * `canSetManualCost` are both true-or-false, and two neighbours of the same
 * type are how an argument ends up in the wrong slot.
 */
export interface CellRights {
  /** May this reader see cost and markup at all. */
  canSeeCost: boolean
  /** May this reader state a cost by hand over goods. */
  canSetManualCost: boolean
}

/**
 * Without the right to see cost, the cost and the markup are not columns at
 * all. What is left is the client's side of the line — how much, at what price,
 * for how much — which is exactly what the model says those users work with.
 */
export function visibleLineCells(rights: CellRights): ReadonlyArray<LineCell> {
  return rights.canSeeCost
    ? ALL_LINE_CELLS
    : ALL_LINE_CELLS.filter((c) => c.field !== 'unitCost' && c.field !== 'marginPercent')
}

/** What the cell shows — and what it goes back to after any commit. */
export function cellValue(line: OrderLine, field: CellField): string {
  switch (field) {
    case 'quantity':
      return String(line.quantity)
    case 'unitCost':
      return money(line.unitCost)
    case 'marginPercent':
      // No cost, no markup — 0.00 here would read as "sold at cost".
      return line.unitCost > 0 ? money(line.marginPercent) : '—'
    case 'discountPercent':
      return money(line.discountPercent)
    case 'unitPrice':
      return money('unitPrice' in line ? line.unitPrice : line.price)
    case 'lineTotal':
      return money(line.totalPrice)
  }
}

export function opFor(field: CellField, value: number, reason?: string): LineEditOp {
  switch (field) {
    case 'quantity':
      return { field: 'quantity', value }
    case 'unitCost':
      return reason ? { field: 'unitCost', value, reason } : { field: 'unitCost', value }
    case 'marginPercent':
      return { field: 'marginPercent', value }
    case 'discountPercent':
      return { field: 'discountPercent', value }
    case 'unitPrice':
      return { field: 'unitPrice', value }
    case 'lineTotal':
      return { field: 'lineTotal', value }
  }
}

/**
 * Whether the cell opens for editing at all. Cost and its reset are
 * additionally behind the right to state a cost by hand, which the caller
 * passes in — this module does not know who the reader is.
 */
export function canEditCell(
  line: OrderLine,
  field: CellField | 'resetPrice' | 'resetCost',
  rights: CellRights,
): boolean {
  if ((field === 'unitCost' || field === 'resetCost') && !rights.canSetManualCost) return false
  return canEditLineField(toPricingLine(line), field)
}

/**
 * Commits what was typed in a cell, through the caller's own edit handler.
 *
 * An empty cell is not a zero. A number input also empties itself on anything
 * it cannot parse ("380,50" with a comma), and reading that as 0 would wipe a
 * quantity or give the goods away for nothing.
 *
 * Committing the same number the cell was already showing is not an edit
 * either, and that matters: a cell shows two decimals while the price behind it
 * may carry more (a spread total does), so sending the rounded reading back
 * would move the money by a cent for someone who only tabbed through the row.
 *
 * A cost typed by hand over goods asks its reason first; every other field goes
 * straight to `apply`. Both handlers come from the caller — nothing is decided
 * here about what a reason is or where it is shown.
 *
 * Split out of `commitCellEdit` because the quantity cell is no longer a bare
 * `<input>`: it carries the unit beside it (`UnitAmountInput`) and reports the
 * TEXT typed rather than the DOM event. The rule about what counts as an edit
 * stays here, in one place, for both shapes of the cell.
 */
export function commitCellText(
  typedText: string,
  line: OrderLine,
  kind: LineKind,
  field: CellField,
  apply: (lineId: string, kind: LineKind, op: LineEditOp) => void,
  askCostReason?: (item: OrderItem, value: number) => void,
): void {
  const raw = typedText.trim()
  const typed = Number(raw)
  const shown = Number(cellValue(line, field))
  if (raw === '' || !Number.isFinite(typed) || Math.abs(typed - shown) <= 1e-9) return

  if (field === 'unitCost' && kind === 'item' && askCostReason) {
    askCostReason(line as OrderItem, typed)
    return
  }
  apply(line.id, kind, opFor(field, typed))
}

/** The same commit for a cell that is a plain `<input>` — see `commitCellText`. */
export function commitCellEdit(
  event: Event,
  line: OrderLine,
  kind: LineKind,
  field: CellField,
  apply: (lineId: string, kind: LineKind, op: LineEditOp) => void,
  askCostReason?: (item: OrderItem, value: number) => void,
): void {
  const el = event.target as HTMLInputElement
  commitCellText(el.value, line, kind, field, apply, askCostReason)

  // Applied, refused or rounded — the cell now shows what the line actually
  // holds. An input still displaying a refused value is what makes an admin
  // believe the edit landed.
  el.value = cellValue(line, field)
}

/**
 * Что показывает ячейка веса строки: число килограммов или прочерк.
 *
 * Своей формулы веса здесь нет — только вызов `lineWeightIn`, той же функции,
 * которой считает сумму `weightOfLines` (Л5). Килограмм назван здесь потому же,
 * почему он назван в заголовке колонки (`orders.col_weight_kg`): колонка о
 * килограммах и есть, и это не вторая копия справочника единиц.
 *
 * `null` — у строки нет меры или в мере нет пути до килограммов. Показывается
 * прочерк, а не `0`: ноль сказал бы «невесомо» там, где правда — «неизвестно».
 */
export function lineWeightText(line: OrderItem): string {
  const kg = lineWeightIn(line, 'uom-kg')
  return kg === null ? '—' : String(kg)
}

/** Actual margin — the money left after the discount, not the planned markup. */
export function lineMargin(line: OrderLine): number {
  return calcLine(toPricingLine(line)).marginAmount
}

/** Anything that has left the warehouse, or is named by a document, is frozen. */
export function isFrozenLine(line: OrderLine): boolean {
  return line.state !== 'draft' || line.documentIssued
}

/**
 * The bin is gone once the line is named by a document.
 *
 * Not merely disabled: removal is the strongest edit there is, and every other
 * frozen control on this row is simply absent. The server refuses it too — this
 * only keeps the admin from reaching for something that cannot happen.
 */
export function canRemoveLine(line: OrderLine): boolean {
  return canDeleteLine(toPricingLine(line))
}

export type Translate = (key: string, params?: Record<string, unknown>) => string

export function lineStateLabel(line: OrderLine, t: Translate): string {
  if (line.state === 'partially_shipped') {
    return t('orders.line_state_partial', {
      shipped: line.shippedQuantity,
      total: line.quantity,
    })
  }
  if (line.state === 'shipped') return t('orders.line_state_shipped')
  // Nothing has shipped, but it is already on a document the client holds.
  return line.documentIssued ? t('orders.line_state_invoiced') : t('orders.line_state_draft')
}
