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
import { isWeightUom, priceIn, priceText } from '@/domain/measure'
import { calcLine, formatCents as money } from '@/domain/orderPricing'
import { uomIdFromOrderLineUnit } from '@/domain/uom'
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

/**
 * Известна ли себестоимость строки.
 *
 * Один вопрос — один ответ: его задают клетка наценки (без себестоимости
 * наценки нет) и подсветка порога Р8 (без себестоимости подсветки нет вовсе).
 * Записанный у каждой из них отдельно, этот допуск разошёлся бы на первой же
 * правке — клетка показывала бы прочерк там, где строка уже покрашена, или
 * наоборот (Л5).
 *
 * Ноль здесь значит «не знаем», а не «досталось даром»: себестоимость строки
 * приходит с партии либо называется руками, и пока ни того, ни другого не
 * было, она стоит нулём.
 */
function hasKnownCost(line: OrderLine): boolean {
  return line.unitCost > 0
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
      return hasKnownCost(line) ? money(line.marginPercent) : '—'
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
 * Какое число было введено — и было ли введено вообще.
 *
 * `null` означает «правки нет», и это три разных случая с одним исходом: поле
 * пусто, поле не разобралось в число (числовой `<input>` сам опустошает себя на
 * «380,50» с запятой) и введено ровно то, что уже показано. Ноль вместо любого
 * из них стёр бы количество или отдал товар даром, а повторная отправка
 * показанного сдвинула бы деньги на копейку у того, кто просто прошёл строку
 * табом: клетка показывает два знака, а цена за ними несёт больше.
 *
 * Правило живёт здесь одно на всех, кто сравнивает введённое с показанным, —
 * клетки таблицы (`commitCellText`) и подпись цены в единице цены товара
 * (`commitPriceInPriceUom`). Второй записи того же сравнения рядом с этой быть
 * не должно (Л5): допуск `1e-9` разошёлся бы на первой же правке.
 *
 * Показанное, которое не число вовсе («—» в клетке наценки), сравнением не
 * проходит — и это верно: такая клетка не показывает числа, значит любое
 * введённое число от неё отличается.
 */
function typedNumberIfChanged(typedText: string, shownText: string): number | null {
  const raw = typedText.trim()
  const typed = Number(raw)
  const shown = Number(shownText)
  if (raw === '' || !Number.isFinite(typed) || Math.abs(typed - shown) <= 1e-9) return null
  return typed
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
  const typed = typedNumberIfChanged(typedText, cellValue(line, field))
  if (typed === null) return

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
 * Пара единиц, между которыми переводится цена строки: единица самой строки и
 * единица цены товара (`OrderItem.priceUomId`, снимок — Р1).
 *
 * `null` — переводить нечего, и это ровно два случая. `priceUomId === null`:
 * у товара нет своей единицы цены, цена названа за единицу строки и второго
 * имени у неё нет. Единица цены совпала с единицей строки: подпись повторила
 * бы само поле, а подпись, дублирующая поле, читается как второе число.
 *
 * Пару спрашивают оба — и показ, и ввод, — потому что отвечать на вопрос
 * «есть ли у этой цены второе имя» дважды значит развести ответы (Л5).
 */
function priceUomPair(line: OrderItem): { lineUomId: string; priceUomId: string } | null {
  const priceUomId = line.priceUomId
  if (priceUomId === null) return null
  const lineUomId = uomIdFromOrderLineUnit(line.unit)
  return priceUomId === lineUomId ? null : { lineUomId, priceUomId }
}

/**
 * Цена строки, названная в единице цены товара: «850.00» под полем, где стоит
 * «9.95» за метр.
 *
 * Считается от ХРАНИМОГО `unitPrice` в полной точности — условие владельца к Р1:
 * пересчёт делает `priceIn`, а округление стоит только на показе (`priceText`).
 * Округлить сначала до цента за метр и перевести обратно в цену за тонну значит
 * показать 849.7011 там, где человек называл 850: цент на метре — это три евро
 * на тонне, и подпись опровергала бы саму себя. Поэтому `money`/`formatCents`
 * в этой функции нет и быть не может.
 *
 * Пустая строка — подписи нет вовсе: пары единиц нет (см. `priceUomPair`) или в
 * мере строки нет пути до единицы цены. Прочерк здесь не ставится: это не
 * «неизвестная цена», а «второго имени у цены нет», и место под полем просто
 * остаётся пустым.
 */
export function priceInPriceUomText(line: OrderItem): string {
  const pair = priceUomPair(line)
  if (pair === null) return ''
  const price = priceIn(line.unitPrice, pair.lineUomId, pair.priceUomId, line.measure)
  return price === null ? '' : priceText(price)
}

/**
 * Ввод в подписи: число названо за единицу ЦЕНЫ товара, а строка хранит деньги
 * за свою собственную единицу (Р1). Поэтому введённое переводится `priceIn` в
 * цену за единицу строки и уходит той же операцией `unitPrice`, какую даёт
 * `opFor`, — своей операции у подписи нет.
 *
 * Направление перевода здесь обратно тому, что в `priceInPriceUomText`: туда
 * показывали из единицы строки в единицу цены, отсюда принимают из единицы цены
 * в единицу строки. Перепутать их местами — ошибка молчаливая: число выходит
 * правдоподобного вида, просто другое.
 *
 * И по той же причине перевод делает мера строки, которая знает вес ОДНОЙ её
 * единицы, а не вес хлыста: у `prod-107` (арматура, хлыст 12 м, 0,888 кг/м)
 * счёт по весу хлыста дал бы ровно двенадцатикратную цену. Своей арифметики
 * здесь нет вовсе — только два вызова `priceIn`, — поэтому и спутать эти две
 * величины тут нечему.
 *
 * Правкой не считается пустой ввод, не-число и то же самое число, которое
 * подпись показывала, — решает это `typedNumberIfChanged`, тот же предикат, что
 * у клеток таблицы. Нет пути до единицы строки (`priceIn` вернул `null`) —
 * правки тоже нет: подставить вместо неё хранимое число значило бы сделать вид,
 * что ввод принят.
 */
export function commitPriceInPriceUom(
  typedText: string,
  line: OrderItem,
  apply: (lineId: string, kind: LineKind, op: LineEditOp) => void,
): void {
  const pair = priceUomPair(line)
  if (pair === null) return
  const typed = typedNumberIfChanged(typedText, priceInPriceUomText(line))
  if (typed === null) return
  const perLineUnit = priceIn(typed, pair.priceUomId, pair.lineUomId, line.measure)
  if (perLineUnit === null) return
  apply(line.id, 'item', opFor('unitPrice', perLineUnit))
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

/**
 * В какой единице веса названа маржа строки: единица ЦЕНЫ товара, если она
 * весит, иначе килограмм.
 *
 * Весит ли единица, отвечает домен (`isWeightUom` поверх таблицы категорий в
 * `domain/measure.ts`), а не список весовых единиц, заведённый здесь: таблица
 * категорий в проекте одна, и вторая её копия рядом с первой — это Л5.
 *
 * Килограмм как запасной вариант назван здесь по той же причине, по которой он
 * назван у колонки веса (`lineWeightText`) и у `weightOfLines`: металл меряют
 * весом, и когда цена названа за метр или за штуку, маржа всё равно спрашивается
 * «сколько с килограмма».
 */
export function marginWeightUom(line: OrderItem): string {
  const priceUomId = line.priceUomId
  return priceUomId !== null && isWeightUom(priceUomId) ? priceUomId : 'uom-kg'
}

/**
 * Маржа строки на единицу веса: евро, делённые на вес строки в той единице,
 * которую назвала `marginWeightUom`.
 *
 * Вес берётся ТОЛЬКО вызовом `lineWeightIn` — тем же, которым считается колонка
 * веса строки и сумма `weightOfLines` (Р10). Своей арифметики по `perBase`
 * здесь нет и быть не может: `lineWeightIn` знает вес ОДНОЙ единицы строки, а
 * счёт по весу хлыста у `prod-107` (арматура, 0,888 кг/м, хлыст 12 м) дал бы
 * ровно двенадцатикратное число — правдоподобное на вид и молча неверное.
 *
 * Прочерк — три случая, и все три значат «неизвестно», а не «ноль»:
 * себестоимость не известна (делить нечего — маржи ещё нет), мера не знает
 * веса (`lineWeightIn` вернул `null`) и вес нулевой (делить не на что). Ноль
 * вместо любого из них прочитался бы как «маржа ровно нулевая».
 */
export function marginPerWeightText(line: OrderItem): string {
  if (!hasKnownCost(line)) return '—'
  const weight = lineWeightIn(line, marginWeightUom(line))
  if (weight === null || weight === 0) return '—'
  return money(lineMargin(line) / weight)
}

/**
 * Подсветка порога Р8 — одно правило на обе денежные клетки маржи и на обе
 * таблицы карточки (товары и услуги).
 *
 * Порог приходит числом (`constants.lowMarginPercent`, по умолчанию 5), а не
 * композаблом: модуль остаётся без Vue, как сказано в его шапке, — настройки
 * приносит страница.
 *
 * Сравнивается ФАКТИЧЕСКАЯ маржа строки — то, что осталось после скидки, — а не
 * плановая наценка `marginPercent`: у строки со скидкой это разные числа, и
 * наценка 20 % при скидке 14 % оставляет фактическую маржу 3,1 % — то есть
 * выше порога по наценке и ниже него по факту. Оба числа берутся из ОДНОГО
 * вызова `calcLine`.
 *
 * Красное решается знаком маржи в евро (`marginAmount`), а жёлтое — долей
 * выручки (`actualMarginPercent`), и это не два правила, а одно: пока выручка
 * строки не ноль, знаки у них совпадают по построению
 * (`actualMarginPercent = marginAmount / lineNet × 100`). Расходятся они ровно
 * там, где доли не существует: при нулевой выручке `calcLine` отдаёт
 * `actualMarginPercent: 0` сторожем от деления на ноль, а не утверждением, что
 * маржа нулевая. Товар, отданный даром при известной себестоимости, — худший
 * случай, который эта подсветка и заведена показывать; читать сторож деления
 * как «маржа в порядке» значило бы погасить предупреждение именно там.
 *
 * Себестоимость не известна — подсветки нет вовсе (ни жёлтой, ни красной):
 * предупреждать не о чем, пока не о чем считать маржу. Предикат тот же
 * `hasKnownCost`, что у клетки наценки.
 */
export function marginClass(line: OrderLine, lowMarginPercent: number): string {
  if (!hasKnownCost(line)) return ''
  const totals = calcLine(toPricingLine(line))
  if (totals.marginAmount < 0) return 'is-margin-negative'
  return totals.actualMarginPercent < lowMarginPercent ? 'is-margin-low' : ''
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

/**
 * Что чип партии в строке показывает — данными, без подписи и без разметки.
 *
 * Правило тут одно: «выбрано» — это доли раскладки с `pinned: true`, то есть
 * ровно то, что человек назвал глазами (Р9). Всё остальное — очередь FIFO, и
 * строка, у которой выбранного нет (в том числе ещё не сохранённая и без
 * раскладки вовсе), читается как «Авто». Второго ответа на вопрос «что из этой
 * строки выбрано руками» в проекте нет: тем же предикатом открывает диалог
 * `draftFromAllocations` в `services/batchPickDraft.ts`.
 *
 * Номер берётся у доли, а не ищется по складу: `OrderLineAllocation.batchNumber`
 * приносит его с собой именно затем, чтобы таблица могла назвать партию там,
 * где склада нет (карточка и страница создания рисуют одну и ту же таблицу).
 * Доля, у которой номера нет, партию и не называет — она выпадает из счёта, и
 * строка из одних таких долей остаётся «Авто»: показать «партия неизвестна»
 * хуже, чем не обещать выбора вовсе.
 *
 * Различность считается по партии (`batchId`), а не по номеру: одна партия
 * приходит в раскладку дважды — отгруженной частью и остатком, — и человеку это
 * по-прежнему одна партия.
 *
 * Подписи здесь нет намеренно: «+1» и «Авто (FIFO)» — три языка, и собирает их
 * таблица ключами с параметрами. Функция отдаёт числа и строку номера.
 */
export type BatchChipState =
  | { kind: 'auto' }
  /** Первый выбранный номер и сколько ОСТАЛЬНЫХ различных партий выбрано ещё. */
  | { kind: 'picked'; batchNumber: string; more: number }

export function batchChipState(line: OrderItem): BatchChipState {
  const picked = new Map<string, string>()
  for (const allocation of line.allocations) {
    if (!allocation.pinned || allocation.batchId === null) continue
    if (allocation.batchNumber === null) continue
    if (!picked.has(allocation.batchId)) picked.set(allocation.batchId, allocation.batchNumber)
  }
  const first = picked.values().next()
  if (first.done) return { kind: 'auto' }
  return { kind: 'picked', batchNumber: first.value, more: picked.size - 1 }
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
