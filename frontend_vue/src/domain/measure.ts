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
 * Модуль целиком закрывает задачу 3 плана (три части): граф меры товара,
 * цену и факты партии (`productMeasure`, `withBatchActuals`,
 * `convertibleUnits`, `wholePieces`) и единственную границу строка↔партия
 * (`toWarehouseQuantity`, `fromWarehouseQuantity`, Р4) — обе тонкие обёртки
 * над `convertQuantity`, без собственной формулы пересчёта.
 */

import type { UomConversion, WeightBasis } from '@/types/settings'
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
const UOM_T = 'uom-t'
const UOM_PCS = 'uom-pcs'
const UOM_M = 'uom-m'
const UOM_MM = 'uom-mm'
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
 * Фактическая длина хлыста партии заменяет длину в мере, когда база — штуки
 * или метры: это единственные базы, у которых ребро «штука ↔ метр» идёт
 * напрямую от базовой единицы, поэтому замену можно сделать без графа —
 * по снимку. Миллиметр масштабируется тем же множителем, что и метр: их
 * отношение в снимке уже несёт статический коэффициент справочника (1000),
 * и повторный литерал здесь не нужен — множитель читается из самого снимка.
 * Любая другая база — длина партии её не касается, снимок не трогается.
 */
function applyPieceLength(
  perBase: Record<string, number>,
  baseUomId: string,
  pieceLengthM: number,
): boolean {
  if (baseUomId === UOM_PCS) {
    const oldM = perBase[UOM_M]
    if (oldM === undefined) return false
    const scale = pieceLengthM / oldM
    perBase[UOM_M] = pieceLengthM
    if (UOM_MM in perBase) {
      perBase[UOM_MM] = (perBase[UOM_MM] as number) * scale
    }
    return true
  }
  if (baseUomId === UOM_M) {
    if (!(UOM_PCS in perBase)) return false
    perBase[UOM_PCS] = 1 / pieceLengthM
    return true
  }
  return false
}

/**
 * Фактический вес партии заменяет вес в мере ровно там, где вес пришёл
 * прямым рёбром «база → кг» (товар хранится не в кг и не в т, а
 * `weightPerWarehouseUnitKg` у него задан). Когда база сама — кг или т,
 * связь с килограммами статическая (1 т = 1000 кг — правило справочника,
 * не товара) и фактическим весом не трогается: тонна обязана остаться
 * тысячей килограммов после подмены (замер — проход Л5 прежней приёмки).
 * Ключа `uom-kg` не было в снимке — замена его не создаёт: отсутствие
 * ключа и есть «мера не знает килограммов», и третьей попытке задачи
 * отвечать на этот вопрос иначе здесь не место (единственная развилка —
 * эта функция).
 *
 * Тонна масштабируется тем же множителем, что и килограмм, — ровно по той
 * же причине, по которой выше миллиметр следует за метром: обе величины
 * выражают ОДИН вес одной базовой единицы, и оставить одну на номинале,
 * подменив другую, значило бы сказать, что в тонне больше не тысяча
 * килограммов. Множитель читается из самого снимка, литерала 1000 здесь
 * нет. Номинальный вес нулевой — масштабировать не от чего: подмена не
 * делается вовсе, иначе тонна стала бы `NaN`.
 */
function applyActualWeight(
  perBase: Record<string, number>,
  baseUomId: string,
  actualWeightPerUnitKg: number,
): boolean {
  if (baseUomId === UOM_KG || baseUomId === UOM_T) return false
  const oldKg = perBase[UOM_KG]
  if (oldKg === undefined || oldKg === 0) return false
  const scale = actualWeightPerUnitKg / oldKg
  perBase[UOM_KG] = actualWeightPerUnitKg
  if (UOM_T in perBase) {
    perBase[UOM_T] = (perBase[UOM_T] as number) * scale
  }
  return true
}

/**
 * Р3: длина хлыста партии берётся всегда, когда она есть у партии;
 * фактический вес партии — только при `weightBasis = 'actual'`, при
 * `'theoretical'` вес меры не меняется. `source` становится `'batch'`,
 * если хоть что-то из снимка действительно поменялось, иначе остаётся
 * прежним — снимок без партийных фактов не выдаёт себя за него.
 */
export function withBatchActuals(
  m: LineMeasure,
  batch: { actualWeightPerUnitKg: number | null; pieceLengthM: number | null },
  weightBasis: WeightBasis,
): LineMeasure {
  const perBase = { ...m.perBase }
  let changed = false
  if (batch.pieceLengthM !== null) {
    changed = applyPieceLength(perBase, m.baseUomId, batch.pieceLengthM) || changed
  }
  if (weightBasis === 'actual' && batch.actualWeightPerUnitKg !== null) {
    changed = applyActualWeight(perBase, m.baseUomId, batch.actualWeightPerUnitKg) || changed
  }
  return { baseUomId: m.baseUomId, perBase, source: changed ? 'batch' : m.source }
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
 * Якорь Р1: мера строки сменилась — цена за единицу цены товара не сдвинулась.
 *
 * Деньги строки хранятся за ОДНУ единицу строки (Р1), а единица цены товара
 * (`OrderItem.priceUomId`) — вид и якорь. Мера строки меняется, когда строка
 * закрепляется за одной партией или перестаёт быть за неё закреплена (Р3): у
 * партии другой хлыст или другой фактический вес, и то же самое количество
 * метров весит иначе. Хранимое число — цена за метр — обязано при этом
 * измениться, иначе изменится цена за тонну, которую человек и называл.
 *
 * Поэтому пересчёт идёт в два шага и обе стороны делают его ЭТОЙ функцией:
 * старой мерой — из единицы строки в единицу цены, новой мерой — обратно.
 * Второй, «запасной» путь к тому же ответу рядом с этим разошёлся бы с ним на
 * первой правке (Л5), и расхождение было бы молчаливым: обе цены выглядят
 * правдоподобно, и видно его только на сумме.
 *
 * `null` возвращается там же, где и приходит: цены нет — якорить нечего.
 * `priceUomId === null` — у товара нет единицы цены, цена названа за единицу
 * строки и за неё же и остаётся. Пути до единицы цены нет ни в одной из двух
 * мер — хранимое число отдаётся как есть: подменять его нулём значило бы
 * сказать, что строка бесплатна.
 */
export function priceAnchoredToUom(
  storedPrice: number | null,
  lineUomId: string,
  priceUomId: string | null,
  before: LineMeasure | null,
  after: LineMeasure | null,
): number | null {
  if (storedPrice === null || priceUomId === null) return storedPrice
  const perPriceUom = priceIn(storedPrice, lineUomId, priceUomId, before)
  if (perPriceUom === null) return storedPrice
  return priceIn(perPriceUom, priceUomId, lineUomId, after) ?? storedPrice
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

/**
 * Единицы, к которым в снимке есть реальный путь (вес, длина, площадь,
 * количество) — остальные категории справочника (объём, плотность,
 * толщина, час) строке заказа не нужны и в выборе единицы не показываются.
 * Миллиметра (`UOM_MM`) здесь нет: в справочнике (`Uom.category`) его
 * категория — толщина, а не длина, и толщина — ровно одна из исключаемых
 * категорий выше. Категория определяется здесь же, по фиксированным
 * идентификаторам (см. `UOM_KG`/`UOM_T`/`UOM_PCS`/`UOM_M`/`UOM_M2` выше):
 * сигнатура функции по форме плана не несёт справочник единиц, так что
 * сверяться с `Uom.category` из настроек ей неоткуда — это та же причина,
 * по которой `weightPerWarehouseUnitKg` и соседние поля уже читаются по
 * имени, а не по второму справочнику.
 */
const CONVERTIBLE_CATEGORY: Record<string, 'weight' | 'length' | 'area' | 'quantity'> = {
  [UOM_KG]: 'weight',
  [UOM_T]: 'weight',
  [UOM_M]: 'length',
  [UOM_M2]: 'area',
  [UOM_PCS]: 'quantity',
}

/**
 * Весовая ли это единица справочника — килограмм и тонна, и ничего больше.
 *
 * Вопрос задаётся ТОЙ ЖЕ таблице категорий, которой пользуется
 * `convertibleUnits` ниже (`CONVERTIBLE_CATEGORY` выше), а не второму списку
 * весовых единиц рядом с ней: такой список разошёлся бы с таблицей на первой
 * же правке справочника (Л5). Спрашивает её колонка «маржа на единицу веса»
 * (`marginWeightUom` в `services/orderLineCells.ts`): единицу цены товара она
 * берёт только тогда, когда та весит, иначе считает в килограммах.
 *
 * Неизвестный идентификатор — не весовой: отсутствие ключа и есть ответ «эта
 * единица веса не выражает», и исключения здесь нет, как нет его и у
 * `convertibleUnits`.
 */
export function isWeightUom(uomId: string): boolean {
  return CONVERTIBLE_CATEGORY[uomId] === 'weight'
}

/**
 * Единицы, в которые строку можно перевести: категории weight | length |
 * area | quantity из `perBase`. `ownUomId` присутствует всегда и идёт
 * первым — строку можно оставить в её нынешней единице, даже если та не
 * входит ни в одну из этих категорий (например, час услуги). Порядок
 * остального списка — порядок обхода `perBase` (`walkEdges`, явный и
 * детерминированный): `.sort()` здесь не нужен и не используется.
 */
export function convertibleUnits(m: LineMeasure | null, ownUomId: string): string[] {
  if (m === null) return [ownUomId]
  const rest = Object.keys(m.perBase).filter(
    (uomId) => uomId !== ownUomId && uomId in CONVERTIBLE_CATEGORY,
  )
  return [ownUomId, ...rest]
}

/**
 * Р4: единственная граница строка ↔ партия. Обе — тонкие обёртки над
 * `convertQuantity`: своей формулы пересчёта здесь нет, это и есть граница.
 * Мера `null` или `convertQuantity` не нашёл пути (нужного ключа в `perBase`
 * нет) — множитель 1, возвращается исходное количество без изменений.
 *
 * Граница считает единицей партии `m.baseUomId`, то есть складскую единицу
 * товара, и на `batch.uomId` не смотрит. Это верно, только пока партия заведена
 * в складской единице своего товара: так держит сид страж
 * `services/mocks/batch-units.spec.ts` (БАГ-02). Прежняя запись здесь — «у 113
 * из 114 мок-товаров единицы совпадают» — была неверна: до починки у 31 товара
 * партии лежали в другой единице.
 */
export function toWarehouseQuantity(
  lineQty: number,
  lineUnit: string,
  m: LineMeasure | null,
): number {
  if (m === null) return lineQty
  return convertQuantity(lineQty, lineUnit, m.baseUomId, m) ?? lineQty
}

/** Р4, обратное направление: из единицы партии (склада) — в единицу строки. */
export function fromWarehouseQuantity(
  whQty: number,
  lineUnit: string,
  m: LineMeasure | null,
): number {
  if (m === null) return whQty
  return convertQuantity(whQty, m.baseUomId, lineUnit, m) ?? whQty
}

/**
 * Р5: сколько целых хлыстов/листов в количестве `q` единицы `uomId`.
 * Переводит `q` в метры и делит на длину одного хлыста (тоже через меру —
 * `convertQuantity(1, 'uom-pcs', 'uom-m', m)`), а не читает `perBase`
 * напрямую: путь между количеством и длиной хлыста — тот же пересчёт
 * единиц, что и везде в модуле, и второй раз его тут не записывают.
 * Меры без метров или без штук нет пути — `null`, не 0 и не исключение.
 */
export function wholePieces(
  q: number,
  uomId: string,
  m: LineMeasure | null,
): { pieces: number; whole: boolean } | null {
  if (m === null) return null
  const metersInQuantity = convertQuantity(q, uomId, UOM_M, m)
  const metersPerPiece = convertQuantity(1, UOM_PCS, UOM_M, m)
  if (metersInQuantity === null || metersPerPiece === null || metersPerPiece === 0) return null
  const pieces = roundQuantity(metersInQuantity / metersPerPiece)
  return { pieces, whole: Number.isInteger(pieces) }
}

/**
 * Р5: количество в штуках бывает только целым; метры и килограммы — свободно.
 *
 * Правило одно, а спрашивают его двое: дверь, где строка заводится
 * (`mockAddOrderItem`), и дверь, где у строки меняют единицу
 * (`unitChangeRefusal`). Записанное у каждой двери отдельно, оно разошлось бы
 * на первой же правке — добавить строку в половине штуки было бы нельзя, а
 * перевести существующую в штуки с дробным остатком можно (Л5). Живёт здесь, а
 * не рядом с проверками: про то, какая единица считается штуками, знает этот
 * модуль и только он (`UOM_PCS` выше).
 */
export function wholeInPieces(q: number, uomId: string): boolean {
  return uomId !== UOM_PCS || Number.isInteger(q)
}
