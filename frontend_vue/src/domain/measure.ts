/**
 * Мера строки заказа и пересчёт её единиц (Р1, Р3, Р4 плана
 * `roo_code/plans/orders/metal-trader-stage1-plan.md`).
 *
 * `productMeasure` строит граф пересчёта из статических правил справочника
 * (`UomConversion` с `type: 'static'`) и чисел товара
 * (`warehouseToSaleFactor`, `weightPerWarehouseUnitKg`, `pieceLengthM`,
 * `pieceAreaM2`), затем обходит его от складской единицы и записывает
 * результат плоским снимком — `perBase`. Рёбра графа в снимке не хранятся:
 * иначе получилась бы вторая запись того же правила рядом с первой.
 *
 * Эта часть задачи 3 пишет только граф меры товара и цену. Остальные функции
 * §3 плана (`withBatchActuals`, `convertibleUnits`, `wholePieces`,
 * `toWarehouseQuantity`, `fromWarehouseQuantity`) здесь не реализованы —
 * их пишут следующие части той же задачи (факты партии и граница
 * строка↔партия).
 */

import type { UomConversion } from '@/types/settings'
import { roundQuantity } from './quantity'

/**
 * Сколько каждой единицы в ОДНОЙ складской единице товара.
 *
 * Граф, а не таблица пар: цена приходит за одну единицу, спрашивают за другую,
 * и путь между ними почти никогда не прямой — м → кг, когда товар хранится в
 * тоннах, это м → т (через коэффициент товара) → кг (статическое правило
 * справочника). Таблица пар не выразила бы этот путь, граф выражает.
 */
export interface LineMeasure {
  /** Складская единица товара (`Uom.id`) — в ней выражены коэффициенты. */
  baseUomId: string
  /** Сколько каждой единицы в ОДНОЙ базовой. Базовая — 1. Нет ключа — пересчёта нет. */
  perBase: Record<string, number>
  /** Откуда длина и вес: номинал товара или факт закреплённой партии (Р3). */
  source: 'product' | 'batch'
}

/**
 * Всё, что граф пересчёта получает от товара.
 *
 * Отдельный интерфейс, а не `Partial<Product>`: `productMeasure` не должна
 * случайно начать читать поле, которого нет у вызывающего, — тип назовёт только
 * то, что ей действительно нужно, и добавление поля станет решением, а не
 * следствием спреда.
 */
export interface MeasureProductInput {
  warehouseUomId: string | null
  saleUomId: string | null
  warehouseToSaleFactor: number | null
  weightPerWarehouseUnitKg: number | null
  pieceLengthM: number | null
  pieceAreaM2: number | null
}

/**
 * Единицы, к которым поля товара привязаны по смыслу, а не по справочнику
 * конкретного арендатора: `weightPerWarehouseUnitKg` — всегда килограммы,
 * `pieceLengthM` — всегда метры одного хлыста/листа, `pieceAreaM2` — всегда
 * площадь одного листа в м². Это не вторая копия справочника единиц — это
 * то, что уже зашито в имени самого поля (Р6, Р7 плана).
 */
const UOM_KG = 'uom-kg'
const UOM_PCS = 'uom-pcs'
const UOM_M = 'uom-m'
const UOM_M2 = 'uom-m2'

/** Ребро графа: 1 единица `from` = `factor` единиц `to`. */
interface MeasureEdge {
  from: string
  to: string
  factor: number
}

/**
 * Рёбра графа: статические правила справочника (кроме динамических — их
 * числа уже даёт товар напрямую, см. ниже) плюс числа самого товара.
 */
function buildEdges(p: MeasureProductInput, conversions: UomConversion[]): MeasureEdge[] {
  const edges: MeasureEdge[] = []
  for (const c of conversions) {
    if (c.type === 'static' && typeof c.factor === 'number') {
      edges.push({ from: c.fromUomId, to: c.toUomId, factor: c.factor })
    }
  }
  if (p.warehouseUomId !== null && p.saleUomId !== null && p.warehouseToSaleFactor !== null) {
    edges.push({ from: p.warehouseUomId, to: p.saleUomId, factor: p.warehouseToSaleFactor })
  }
  if (p.warehouseUomId !== null && p.weightPerWarehouseUnitKg !== null) {
    edges.push({ from: p.warehouseUomId, to: UOM_KG, factor: p.weightPerWarehouseUnitKg })
  }
  if (p.pieceLengthM !== null) {
    edges.push({ from: UOM_PCS, to: UOM_M, factor: p.pieceLengthM })
  }
  if (p.pieceAreaM2 !== null) {
    edges.push({ from: UOM_PCS, to: UOM_M2, factor: p.pieceAreaM2 })
  }
  return edges
}

/**
 * Обход графа от складской единицы (перВаза = 1) по рёбрам в обе стороны:
 * вперёд — умножение на `factor`, назад — деление. Единица, до которой нет
 * пути, в `perBase` не появляется — и это и есть «нет пересчёта».
 */
function walkEdges(baseUomId: string, edges: MeasureEdge[]): Record<string, number> {
  const perBase: Record<string, number> = { [baseUomId]: 1 }
  const queue: string[] = [baseUomId]
  let head = 0
  while (head < queue.length) {
    const current = queue[head] as string
    head += 1
    const currentValue = perBase[current] as number
    for (const edge of edges) {
      if (edge.from === current && !(edge.to in perBase)) {
        perBase[edge.to] = currentValue * edge.factor
        queue.push(edge.to)
      } else if (edge.to === current && !(edge.from in perBase)) {
        perBase[edge.from] = currentValue / edge.factor
        queue.push(edge.from)
      }
    }
  }
  return perBase
}

/**
 * Граф пересчёта товара: статические правила справочника + числа товара.
 * `null` — у товара нет складской единицы, пересчитывать нечего.
 */
export function productMeasure(
  p: MeasureProductInput,
  conversions: UomConversion[],
): LineMeasure | null {
  if (p.warehouseUomId === null) return null
  const edges = buildEdges(p, conversions)
  const perBase = walkEdges(p.warehouseUomId, edges)
  return { baseUomId: p.warehouseUomId, perBase, source: 'product' }
}

/**
 * Количество `q` в единице `fromUomId` → в единице `toUomId`, через базовую
 * единицу меры. Нет меры или нет пути до одной из единиц — `null`, а не 0
 * (0 читался бы как «ничего не осталось», а не «посчитать не удалось»).
 */
export function convertQuantity(
  q: number,
  fromUomId: string,
  toUomId: string,
  m: LineMeasure | null,
): number | null {
  if (m === null) return null
  const fromPerBase = m.perBase[fromUomId]
  const toPerBase = m.perBase[toUomId]
  if (fromPerBase === undefined || toPerBase === undefined) return null
  return roundQuantity((q / fromPerBase) * toPerBase)
}

/**
 * Цена за `fromUomId` → цена за `toUomId`, без округления (Р1, условие
 * владельца к Р1: хранение и промежуточный пересчёт — в полной точности).
 */
export function priceIn(
  pricePerFrom: number,
  fromUomId: string,
  toUomId: string,
  m: LineMeasure | null,
): number | null {
  if (m === null) return null
  const fromPerBase = m.perBase[fromUomId]
  const toPerBase = m.perBase[toUomId]
  if (fromPerBase === undefined || toPerBase === undefined) return null
  return (pricePerFrom * fromPerBase) / toPerBase
}

/**
 * Показ цены (Р1, условие владельца): не больше 4 знаков после запятой,
 * лишние нули справа срезаются, но не меньше двух. Разделитель — точка,
 * локализация запятой остаётся слою показа.
 */
export function priceText(price: number): string {
  const fixed = price.toFixed(4)
  const dotIndex = fixed.indexOf('.')
  const intPart = fixed.slice(0, dotIndex)
  let frac = fixed.slice(dotIndex + 1)
  while (frac.length > 2 && frac.endsWith('0')) {
    frac = frac.slice(0, -1)
  }
  return `${intPart}.${frac}`
}
