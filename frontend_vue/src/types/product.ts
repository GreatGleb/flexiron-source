import type { CategoryFieldType } from './category'
import type { TranslatedString } from './i18n'
import type { SupplierAuditEntry } from './supplier'
import type { ConversionFormulaType } from './settings'

// PriceUnit is now dynamic from settings; keep as string alias for backward compat
export type PriceUnit = string

export interface ProductFieldValue {
  fieldId: string
  fieldName: TranslatedString
  fieldType: CategoryFieldType
  value: string | number | boolean | string[] | null
  inherited: boolean
  options?: TranslatedString[]
}

export interface LinkedSupplier {
  id: string
  name: TranslatedString
  price: number | null
  /**
   * За что берётся цена поставщика — id единицы из справочника (`uom-kg`, `uom-pcs`, …).
   *
   * Здесь стояла собранная подпись вида `EUR/pcs`, и код единицы в ней был всегда
   * английским: `uom.code.en`. То есть литовский пользователь, добавив поставщика,
   * записывал в данные `pcs` вместо `vnt` — «показали не на том языке» чинится в
   * шаблоне, «сохранили не на том языке» читает потом кто-то другой. Валюта цены
   * лежит в `currency` рядом, второй раз её хранить незачем; подпись собирается там,
   * где её показывают.
   */
  priceUomId: string | null
  leadDays: number | null
  currency: string | null // snapshot of supplier's currency at time of linking
}

export interface ProductListItem {
  id: string
  name: TranslatedString
  categoryId: string | null
  categoryName: TranslatedString | null
  sku: string | null
  price: number | null
  minStock: number | null
  avgCostPrice: number | null
  /** Average price actually achieved on shipped sales; `null` when nothing sold. */
  avgSalePrice?: number | null
  createdAt: string

  // UoM references for unit display in order modals
  saleUomId: string | null
  warehouseUomId: string | null
  warehouseToSaleFactor: number | null

  /**
   * Единица цены (Р7). `null` — цена названа за единицу продажи, то есть
   * нынешнее поведение.
   *
   * Списочной строке нужна своя копия, а не «сходит за товаром»: модалка
   * добавления показывает цену в другой единице (`€/т` рядом с `€/кг`), и без
   * этого поля ей пришлось бы делать второй запрос на каждую строку пикера.
   *
   * Необязательное — и здесь, и у `Product`, по одной причине: поле объявлено
   * раньше, чем его начали отдавать. `undefined` значит ровно то же, что `null`
   * — «не задано», — и переводится в `null` там, где эти данные выбираются.
   * Обязательным его сделать нельзя, не переписав 114 сидовых строк и три
   * конструктора в `src/services/mocks/products.ts`, а этот файл не входит в
   * правки задачи: правился бы источник данных ради типа, а не наоборот.
   */
  priceUomId?: string | null
  /** Длина одного хлыста или листа, м (Р7). `null` — геометрия неизвестна. */
  pieceLengthM?: number | null
  /** Площадь одного листа, м² (Р7). `null` — товар не листовой. */
  pieceAreaM2?: number | null
  /**
   * Килограммов в одной складской единице — то же поле, что у `Product`.
   *
   * Модалке добавления оно нужно как мера: подпись веса строки и перевод в кг
   * строятся по нему. Копия здесь не второй источник правила — это тот же
   * источник, прочитанный списком; расхождение возможно только там, где сервер
   * отдаст о товаре два разных ответа, а это была бы находка, а не повод
   * ходить за одной цифрой отдельным запросом.
   *
   * Необязательное по той же причине, что три поля выше: списочная строка
   * собирается из товара, а не диктуется отдельно, и сид её поля не несёт.
   */
  weightPerWarehouseUnitKg?: number | null
}

export interface Product {
  id: string
  name: TranslatedString
  categoryId: string | null
  categoryName: TranslatedString | null
  sku: string | null
  description: TranslatedString | null

  // === Pricing ===
  price: number | null
  priceQuantity: number // price per N sale units (default 1)
  currencyId: string | null
  minStock: number | null
  avgCostPrice: number | null
  avgSalePrice: number | null

  // === UoM references (3 separate) ===
  purchaseUomId: string | null
  warehouseUomId: string | null
  saleUomId: string | null

  // === Conversion overrides (optional) ===
  // Имя формулы — только из справочника формул (`CONVERSION_FORMULA_TYPES`).
  // `null` означает пересчёт коэффициентом, без формулы.
  purchaseToWarehouseFormulaType: ConversionFormulaType | null
  purchaseToWarehouseFactor: number | null
  warehouseToSaleFormulaType: ConversionFormulaType | null
  warehouseToSaleFactor: number | null

  /**
   * Килограммов в ОДНОЙ складской единице этого товара.
   *
   * Знаменатель не хранится, потому что он и есть `warehouseUomId`: у метрового товара
   * это кг/м, у площадного кг/м², у штучного кг/шт. Одна величина, а не три — в
   * кастомных полях каталога она лежала под тремя написаниями («Вес на метр (кг)» 26
   * товаров, «Вес на метр (кг/м)» 12, «Вес на м² (кг)» 30), то есть два написания
   * одного и того же плюс площадной вариант.
   *
   * НЕ переиспользует `purchaseToWarehouseFactor` / `warehouseToSaleFactor`: те отвечают
   * на конкретные пары единиц (закупка→склад, склад→продажа) и совпали бы с этим числом
   * только там, где одна из сторон случайно килограммы. Вывод «когда получится» — это
   * выдуманный коэффициент, замаскированный под существующее поле.
   *
   * `null` у килограммовых и тонных товаров СОЗНАТЕЛЬНО: там это 1 и 1000, то есть
   * пересказ единицы, а выведенная константа рядом с тем, из чего она выводится, —
   * вторая правда об одном числе.
   */
  weightPerWarehouseUnitKg: number | null

  /**
   * Единица цены — за что назван `price` (Р7). `null` — единица продажи.
   *
   * Ссылка на справочник (`Uom.id`), а не строка-подпись: подпись собирается
   * там, где её показывают, и на языке читателя.
   *
   * Необязательное — см. объяснение у `ProductListItem`: сид товаров этих
   * полей пока не несёт, а `undefined` и `null` здесь значат одно и то же.
   */
  priceUomId?: string | null
  /** Длина одного хлыста или листа, м. `null` — геометрия неизвестна. */
  pieceLengthM?: number | null
  /** Площадь одного листа, м². `null` — товар не листовой. */
  pieceAreaM2?: number | null

  createdAt: string
  fieldValues: ProductFieldValue[]
  linkedSuppliers: LinkedSupplier[]
  auditLog: SupplierAuditEntry[]
}

export interface ProductFilters {
  search: string
  categoryIds: string[]
  sortBy: 'name' | 'category' | 'price' | null
  sortDir: 'asc' | 'desc'
}
