<script setup lang="ts">
import { ref, computed, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { getProducts } from '@/services/productsService'
import {
  getStockOverview,
  getBatchCostBreakdown,
  getOffcutOffers,
} from '@/services/warehouseService'
import { useToast } from '@/composables/useToast'
import { useSettings } from '@/composables/useSettings'
import { usePagination } from '@/composables/usePagination'
import { useTranslatedField } from '@/composables/useTranslatedData'
import type { ProductListItem } from '@/types/product'
import type { StockOverviewItem, OffcutOffer } from '@/types/warehouse'
import type { SelectOption } from '@/components/admin/ui/CustomSelect.vue'
import AppModal from '@/components/admin/ui/AppModal.vue'
import CustomSelect from '@/components/admin/ui/CustomSelect.vue'
import SearchInput from '@/components/admin/ui/SearchInput.vue'
import SvgIcon from '@/components/admin/SvgIcon.vue'
import Pagination from '@/components/admin/ui/Pagination.vue'
import UnitAmountInput from '@/components/admin/ui/UnitAmountInput.vue'
import AddLineModeChooser from './AddLineModeChooser.vue'
import {
  calcLine,
  formatCents as money,
  round2,
  type AddLineMode,
  type LineTotals,
} from '@/domain/orderPricing'
import {
  catalogPriceInLineUnit,
  fifoShareInLineUnit,
  lineQuantityInBatchUnit,
  measureForProduct,
  pricingSeedFor,
  stockCostFor,
  stockInLineUnit,
  type ProductMeasureSource,
} from '@/services/orderLines'
import { convertibleUnits, type LineMeasure } from '@/domain/measure'
import { orderLineUnit, uomCode, uomIdFromOrderLineUnit } from '@/domain/uom'
import { useFeatureFlag } from '@/composables/useFeatureFlag'

const { t, locale } = useI18n()
const toast = useToast()
const { settings } = useSettings()
const { tf } = useTranslatedField()

const props = withDefaults(
  defineProps<{
    show: boolean
    /** What to ask about pricing, if anything — model, section 10. */
    modes?: AddLineMode[]
    /** The discount the order really gave; the number "order terms" applies. */
    effectiveDiscount?: number
    defaultMarginPercent?: number
    defaultDiscountPercent?: number
  }>(),
  { modes: () => [], effectiveDiscount: 0, defaultMarginPercent: 0, defaultDiscountPercent: 0 },
)

const emit = defineEmits<{
  close: []
  add: [
    items: Array<{
      productId: string
      productName: string
      quantity: number
      unit: string
      unitPrice: number
      unitCost?: number
      /** The warehouse could not cover the whole line — the cost is an estimate. */
      hasShortage?: boolean
      /** Quantity in warehouse UoM (converted from sale qty if UoMs differ) */
      warehouseQty?: number
      /** Куски, выбранные руками. FIFO их не найдёт — он строится только из партий. */
      offcutIds?: string[]
      /**
       * Снимок меры строки (Р3) — той же функцией `measureForProduct`, что и у
       * сервера. `null` значит «мера не снята» (поля товара пусты), а не «нулевая
       * мера»: строка тогда ведёт себя как раньше — без веса и без пересчёта.
       */
      measure?: LineMeasure | null
      /**
       * Единица цены товара (Р1). `null` — цена за единицу строки, то есть
       * нынешнее поведение; иное — снимок `product.priceUomId`.
       */
      priceUomId?: string | null
    }>,
    mode: AddLineMode | null,
  ]
}>()

// ─── How the new lines should be priced ───────────────────────────────────
const chosenMode = ref<AddLineMode>(props.modes[0] ?? 'computed_price')

watch(
  () => [props.show, props.modes] as const,
  () => {
    // Reopening starts from the recommended option rather than from whatever was
    // picked last time — the order may look completely different by now.
    chosenMode.value = props.modes[0] ?? 'computed_price'
  },
)

/** The discount the chosen mode implies, in percent. */
const modeDiscount = computed(() =>
  chosenMode.value === 'order_terms' ? props.effectiveDiscount : props.defaultDiscountPercent,
)

// ─── Product data ─────────────────────────────────────────────────────────
const products = ref<ProductListItem[]>([])
const productsLoading = ref(false)
const saving = ref(false)

// ─── Stock overview data (for showing availability in saleUoM) ────────────
const stockMap = ref<Map<string, StockOverviewItem>>(new Map())
const stockLoading = ref(false)

/**
 * Подпись единицы по её id из справочника. Правило подписи одно на проект —
 * `uomCode` в домене (пункт 4c плана); здесь только запасной вариант, свой у
 * каждого места показа.
 */
function resolveUomCode(uomId: string | null): string {
  if (!uomId) return '—'
  return uomCode(uomId, settings.uoms, locale.value) ?? uomId.slice(0, 8) + '…'
}

/**
 * Поля товара, из которых собирается мера строки. Отдельной функцией, а не
 * спредом `product`: у `ProductListItem` часть полей объявлена опциональной
 * (в списке они появились позже, чем в карточке), а `ProductMeasureSource`
 * требует ответа на каждое — приводим `?? null` здесь, а не в типе списка
 * (задание 10d, п. 5).
 */
function measureSourceOf(p: ProductListItem): ProductMeasureSource {
  return {
    warehouseUomId: p.warehouseUomId,
    saleUomId: p.saleUomId,
    warehouseToSaleFactor: p.warehouseToSaleFactor,
    weightPerWarehouseUnitKg: p.weightPerWarehouseUnitKg ?? null,
    pieceLengthM: p.pieceLengthM ?? null,
    pieceAreaM2: p.pieceAreaM2 ?? null,
  }
}

/** Снимок меры товара — тот же `measureForProduct`, что у сервера (Р3). */
function measureOf(p: ProductListItem): LineMeasure | null {
  return measureForProduct(measureSourceOf(p), settings.conversions)
}

/**
 * Остаток полки, выраженный в единице ПРОДАЖИ товара.
 *
 * Раньше тут стояла своя арифметика на `warehouseToSaleFactor`; после задачи
 * 10d плана этап 1 её быть не должно (З7). Остаток полки умеет переводить
 * `stockInLineUnit` — он и только он: множитель товара — ребро графа внутри
 * `productMeasure`, и второе умножение на него рядом с графом было бы второй
 * записью одного правила. Мера — снимок `measureForProduct` (Р3), тот же,
 * что у сервера, а не отдельный расчёт.
 */
function availableStock(product: ProductListItem): { qty: number; label: string } | null {
  const stock = stockMap.value.get(product.id)
  if (!stock) return null
  const warehouseQty = stock.availableQuantity ?? stock.totalQuantity
  const orderUnit = orderLineUnit(product.saleUomId)
  const qty = stockInLineUnit(
    warehouseQty,
    orderUnit,
    measureSourceOf(product),
    settings.conversions,
  )
  const uomId = uomIdFromOrderLineUnit(orderUnit)
  return { qty, label: `${qty.toFixed(2)} ${resolveUomCode(uomId)}` }
}

const productSearch = ref('')
const productCategoryFilter = ref('all')

// ─── Categories ───────────────────────────────────────────────────────────
const categories = computed(() => {
  const map = new Map<string, string>()
  for (const p of products.value) {
    if (p.categoryId && p.categoryName) {
      const name = tf(p.categoryName)
      if (!map.has(p.categoryId)) {
        map.set(p.categoryId, name)
      }
    }
  }
  return Array.from(map.entries()).map(([id, name]) => ({ id, name }))
})

const categoryFilterOptions = computed<SelectOption[]>(() => [
  { value: 'all', label: t('orders.add_item_modal_all_categories') },
  ...categories.value.map((c) => ({ value: c.id, label: c.name })),
])

// ─── Filtered products ────────────────────────────────────────────────────
const filteredProducts = computed(() => {
  const q = productSearch.value.trim().toLowerCase()
  const cat = productCategoryFilter.value
  return products.value.filter((p) => {
    if (cat !== 'all' && p.categoryId !== cat) return false
    if (q) {
      const name = tf(p.name).toLowerCase()
      if (!name.includes(q)) return false
    }
    return true
  })
})

// ─── Selected products (checkboxes) ──────────────────────────────────────
interface SelectedOrderItem {
  productId: string
  productName: string
  quantity: number
  unit: string
  unitPrice: number
  /** Quantity in warehouse UoM (computed from sale qty via factor) */
  warehouseQty: number
  /** Куски, выбранные руками для этой строки. */
  offcutIds: string[]
}

const selectedItems = ref<SelectedOrderItem[]>([])

/** FIFO batch cost breakdown per selected product (unitPrice + totalCost) */
const selectedItemsCosts = ref<
  Map<string, { unitPrice: number; totalCost: number; shortageQuantity: number }>
>(new Map())

/** Products whose cost is still on its way — one click, one row. */
const pendingProducts = ref(new Set<string>())

async function toggleProduct(id: string) {
  const idx = selectedItems.value.findIndex((item) => item.productId === id)
  if (idx !== -1) {
    selectedItems.value = selectedItems.value.filter((v) => v.productId !== id)
    return
  }
  const product = products.value.find((p) => p.id === id)
  if (!product || pendingProducts.value.has(id)) return

  const saleQty = 1
  // Единица строки — та, в которой товар продаётся. Может поменяться ниже,
  // в самом диалоге: список единиц даёт `convertibleUnits` по мере товара.
  const unit = orderLineUnit(product.saleUomId)
  const measure = measureOf(product)
  // The row waits for the cost instead of appearing without it. The cost decides
  // the price for a product the catalogue prices at nothing, and it decides
  // whether the line takes the order's discount at all — a row shown first and
  // corrected a moment later quotes a number that was never going to be true.
  pendingProducts.value = new Set(pendingProducts.value).add(id)
  try {
    await recalcFifoCost(id, saleQty, unit, measure)
  } finally {
    const rest = new Set(pendingProducts.value)
    rest.delete(id)
    pendingProducts.value = rest
  }

  selectedItems.value = [
    ...selectedItems.value,
    {
      productId: product.id,
      productName: tf(product.name),
      quantity: saleQty,
      unit,
      unitPrice: priceFor(product, selectedItemsCosts.value.get(product.id)?.unitPrice, unit),
      warehouseQty: lineQuantityInBatchUnit(saleQty, { unit, measure }),
      offcutIds: [],
    },
  ]
  loadOffcutOffers(product.id)
}

function removeProduct(id: string) {
  selectedItems.value = selectedItems.value.filter((v) => v.productId !== id)
}

/** Resolve display unit for a product: use saleUomId + settings */
function getProductDisplayUnit(product: ProductListItem): string {
  if (!product.saleUomId) return '—'
  return uomCode(product.saleUomId, settings.uoms, locale.value) ?? '—'
}

// Helper to check if a product is selected (used in template)
function isSelected(id: string): boolean {
  return selectedItems.value.some((item) => item.productId === id)
}

// ─── Обрезки выбранного товара ────────────────────────────────────────────
//
// Обрезки НЕ участвуют в автоматическом подборе по партиям и участвовать не будут
// (пункт 7 плана `review-followups.md`): кусок выбирают глазами по размеру, а не по
// дате поступления. Поэтому список спрашивается отдельно и только для тех товаров,
// которые менеджер уже положил в заказ, — открытие диалога не должно тянуть обрезки
// по всему каталогу.
const offcutOffers = ref<Map<string, OffcutOffer[]>>(new Map())
const offcutsLoading = ref(new Set<string>())
const cuttingEnabled = useFeatureFlag('warehouseCutting')

async function loadOffcutOffers(productId: string) {
  if (offcutOffers.value.has(productId) || offcutsLoading.value.has(productId)) return
  offcutsLoading.value = new Set(offcutsLoading.value).add(productId)
  try {
    const offers = await getOffcutOffers(productId)
    offcutOffers.value = new Map(offcutOffers.value).set(productId, offers)
  } catch {
    // Молчание здесь намеренное: обрезки — дополнение к строке, а не условие её
    // существования. Ошибка тоста о сохранении товара сказала бы неправду о том,
    // что именно не получилось; пустой список честнее и ничего не обещает.
    offcutOffers.value = new Map(offcutOffers.value).set(productId, [])
  } finally {
    const rest = new Set(offcutsLoading.value)
    rest.delete(productId)
    offcutsLoading.value = rest
  }
}

function offersFor(productId: string): OffcutOffer[] {
  return offcutOffers.value.get(productId) ?? []
}

/** Подпись размера куска — то, по чему его и выбирают. */
function offcutSize(offer: OffcutOffer): string {
  const dimensions = [offer.lengthMm, offer.widthMm, offer.thicknessMm].filter(
    (value): value is number => typeof value === 'number' && value > 0,
  )
  if (dimensions.length === 0) return '—'
  // Подпись «мм» берётся из справочника единиц, а не пишется строкой: правило подписи
  // одно на проект (пункт 4c плана), и вторая его запись разошлась бы с первой.
  return `${dimensions.join(' × ')} ${resolveUomCode('uom-mm')}`
}

/** Материал куска с подписью единицы ПАРТИИ — в ней он и списывается. */
function offcutMaterial(offer: OffcutOffer): string {
  return `${offer.material} ${resolveUomCode(offer.batchUomId)}`
}

function isOffcutChosen(item: SelectedOrderItem, offcutId: string): boolean {
  return item.offcutIds.includes(offcutId)
}

/**
 * Выбор куска — и подтягивание количества строки под него.
 *
 * Сервер отказывает строке, в которую выбранные куски не помещаются
 * (`OFFCUTS_EXCEED_QUANTITY`): обрезок неделим, и урезать его до количества строки
 * значило бы списать половину куска, которого в природе нет. Поэтому количество
 * поднимается здесь, на глазах у менеджера, а не отказывается на сохранении.
 */
function toggleOffcut(item: SelectedOrderItem, offer: OffcutOffer) {
  item.offcutIds = isOffcutChosen(item, offer.id)
    ? item.offcutIds.filter((id) => id !== offer.id)
    : [...item.offcutIds, offer.id]
  const chosen = round2(
    offersFor(item.productId)
      .filter((o) => item.offcutIds.includes(o.id))
      .reduce((sum, o) => sum + o.material, 0),
  )
  if (item.quantity < chosen) item.quantity = chosen
}

// ─── Pagination ───────────────────────────────────────────────────────────
// `usePagination` — the same one the create page's client list uses. The window
// of page numbers used to be copied here, character for character.
const pagination = usePagination(5)
const {
  page: productPage,
  pageSize: productPageSize,
  totalPages: productTotalPages,
  pageNumbers: productPageNumbers,
} = pagination

const PAGE_SIZE_OPTIONS_PRODUCTS: SelectOption[] = [
  { value: '5', label: '5' },
  { value: '15', label: '15' },
  { value: '30', label: '30' },
  { value: '50', label: '50' },
]
const productPageSizeStr = computed({
  get: () => String(productPageSize.value),
  set: (v: string) => {
    productPageSize.value = Number(v)
    pagination.reset()
  },
})

// The list is filtered in the browser, so the count the composable pages over
// is the filtered length, not a number the server sent.
watchEffect(() => {
  pagination.total.value = filteredProducts.value.length
})
// A filter that shortens the list can leave the current page past the end.
watch(productTotalPages, () => pagination.goTo(productPage.value))

// Group products by category and slice for current page
const pagedProductGroups = computed(() => {
  const catMap = new Map<string, ProductListItem[]>()
  for (const p of filteredProducts.value) {
    const catName = p.categoryName ? tf(p.categoryName) : t('orders.add_item_modal_uncategorized')
    const list = catMap.get(catName)
    if (list) {
      list.push(p)
    } else {
      catMap.set(catName, [p])
    }
  }
  const allGrouped: { categoryName: string; products: ProductListItem[] }[] = []
  for (const [catName, prods] of catMap) {
    allGrouped.push({ categoryName: catName, products: prods })
  }
  const start = (productPage.value - 1) * productPageSize.value
  let count = 0
  const result: typeof allGrouped = []
  for (const group of allGrouped) {
    const groupSize = group.products.length
    if (count + groupSize <= start) {
      count += groupSize
      continue
    }
    if (count >= start + productPageSize.value) break
    const localStart = Math.max(0, start - count)
    const localEnd = Math.min(groupSize, start + productPageSize.value - count)
    result.push({
      categoryName: group.categoryName,
      products: group.products.slice(localStart, localEnd),
    })
    count += groupSize
  }
  return result
})

// ─── Load products + stock overview ──────────────────────────────────────
async function loadProducts() {
  productsLoading.value = true
  stockLoading.value = true
  try {
    const [prodRes, stockRes] = await Promise.all([
      getProducts(
        { search: '', categoryIds: [], sortBy: 'name', sortDir: 'asc' },
        { page: 1, pageSize: 1000 },
      ),
      getStockOverview(
        {
          search: '',
          categoryIds: [],
          uomId: '',
          showDeficitOnly: false,
          showInStockOnly: false,
          sortBy: 'name',
          sortDir: 'asc',
        },
        { page: 1, pageSize: 1000 },
      ),
    ])
    products.value = prodRes.items
    // Build stock map keyed by productId
    const map = new Map<string, import('@/types/warehouse').StockOverviewItem>()
    for (const item of stockRes.items) {
      map.set(item.productId, item)
    }
    stockMap.value = map
  } catch {
    toast.error(t('orders.toast_error_save'))
  } finally {
    productsLoading.value = false
    stockLoading.value = false
  }
}

watch(
  () => props.show,
  (open) => {
    if (open) {
      selectedItems.value = []
      // Кэш предложений сбрасывается вместе с выбором: кусок мог уйти в другой заказ
      // между двумя открытиями диалога, и показать его снова значило бы предложить
      // выбор, который откажут на сохранении.
      offcutOffers.value = new Map()
      productSearch.value = ''
      productCategoryFilter.value = 'all'
      productPage.value = 1
      loadProducts()
    }
  },
)

// ─── Recalc FIFO cost for a product when quantity changes ──────────────
/**
 * Спросить себестоимость у склада — и вернуть ответ в единицу строки.
 *
 * Вопрос уходит с количеством в единице СКЛАДА (Р4): остатки партий выражены в
 * ней, и `mockFifoAllocation` идёт по остаткам, а не по строке. Ответ приходит
 * за единицу ПАРТИИ — и в строку обязан попасть за единицу СТРОКИ, иначе
 * строка 100 кг у товара, который хранится в тоннах, получила бы «цену за
 * тонну» на вопрос о килограммах. Оба перевода — парой границы домена на
 * одном снимке меры (Р3), а не две разные формулы.
 */
async function recalcFifoCost(
  productId: string,
  lineQty: number,
  lineUnit: string,
  measure: LineMeasure | null,
) {
  const lineUomId = uomIdFromOrderLineUnit(lineUnit)
  // Вопрос — в единице склада (её задаёт снимок меры: `baseUomId`).
  const warehouseQty = lineQuantityInBatchUnit(lineQty, { unit: lineUnit, measure })
  try {
    const cost = await getBatchCostBreakdown(productId, warehouseQty)
    // Ответ пришёл за единицу ПАРТИИ; в строку он обязан попасть за единицу
    // СТРОКИ. Переводит его та же `fifoShareInLineUnit`, которой мок заказов
    // переводит долю раскладки целиком: количество и цена переходят границу
    // вместе, одной функцией. Второй её экземпляр здесь разошёлся бы с моком
    // молча — обе цены выглядят правдоподобно, а видно расхождение на сумме.
    const { unitCost: unitCostInLineUnit } = fifoShareInLineUnit(
      { quantity: warehouseQty, unitCost: cost.unitPrice },
      lineUomId,
      measure,
    )
    selectedItemsCosts.value.set(productId, { ...cost, unitPrice: unitCostInLineUnit })
    // The cost never becomes the price. It only fills in for a product the
    // catalogue prices at nothing, and then as a markup, not at cost.
    const item = selectedItems.value.find((i) => i.productId === productId)
    const product = products.value.find((p) => p.id === productId)
    if (item && product && product.price == null) {
      item.unitPrice = priceFor(product, unitCostInLineUnit, item.unit)
    }
  } catch {
    selectedItemsCosts.value.delete(productId)
  }
}

// ─── Watch quantity changes → recalculate warehouseQty + FIFO cost ─────
watch(
  () =>
    selectedItems.value.map((item) => ({
      id: item.productId,
      qty: item.quantity,
      unit: item.unit,
    })),
  (newVals, oldVals) => {
    const prev = oldVals ?? []
    for (let i = 0; i < newVals.length; i++) {
      const { id, qty, unit } = newVals[i]!
      const before = prev[i]
      const item = selectedItems.value.find((i) => i.productId === id)
      const product = products.value.find((p) => p.id === id)
      if (!item || !product) continue
      const measure = measureOf(product)
      item.warehouseQty = lineQuantityInBatchUnit(qty, { unit, measure })
      // Единица строки поменялась — каталожная цена переезжает вместе с ней:
      // 1 351,35 €/т в тоннах — это 1,20 €/м в метрах, а не те же 1 351,35.
      if (before && before.unit !== unit) {
        item.unitPrice = priceFor(product, selectedItemsCosts.value.get(id)?.unitPrice, unit)
      }
      // Склад спрашивают заново при любой смене количества или единицы: старая
      // цена партии не отвечает на новый вопрос о металле.
      if (!before || before.qty !== qty || before.unit !== unit) {
        recalcFifoCost(id, qty, unit, measure)
      }
    }
  },
  { deep: true },
)

/**
 * What the line will be sold at, before the discount.
 *
 * The catalogue price is a real business figure and wins. Only when the product
 * carries none is the price computed from the cost and the order's markup.
 * Selling at cost — which this dialog did by overwriting the price with the FIFO
 * figure — is not a default anybody chose.
 */
function priceFor(
  product: ProductListItem | undefined,
  cost: number | undefined,
  unit: string,
): number {
  if (!product) {
    return cost !== undefined && cost > 0
      ? round2(cost * (1 + props.defaultMarginPercent / 100))
      : 0
  }
  // Каталожная цена названа за единицу ЦЕНЫ товара (`priceUomId`), а строка
  // держит деньги за единицу СВОЮ (Р1). Перевод — одна функция проекта
  // `catalogPriceInLineUnit`; у арматуры 1 351,35 €/т при 0,888 кг/м даёт
  // 1,20 €/м, а повторение `priceIn` здесь разошлось бы с сидом на первой
  // правке. Каталожная цена нуля — это отсутствие данных, а не «отдаём
  // бесплатно»: тогда цена считается от себестоимости.
  if (product.price != null && product.price > 0) {
    return catalogPriceInLineUnit(
      product.price,
      product.priceUomId ?? null,
      uomIdFromOrderLineUnit(unit),
      measureOf(product),
    )
  }
  if (cost === undefined || cost <= 0) return 0
  return round2(cost * (1 + props.defaultMarginPercent / 100))
}

/**
 * What the product will be quoted at, for the picker's price column.
 *
 * The column used to show the warehouse's average cost for anything in stock
 * and the catalogue price for everything else — two different quantities under
 * one heading, in neighbouring rows. It shows the selling price now, arrived at
 * exactly the way selecting the product arrives at it, so the number does not
 * change when the row moves into the table below.
 *
 * Единица рядом с числом — не украшение: без неё «1 351,35» читается как
 * цена за метр, а это цена за тонну. Подпись собирается из того же
 * `resolveUomCode`, что и подпись единицы строки.
 */
function catalogueQuote(product: ProductListItem): string {
  const unit = orderLineUnit(product.saleUomId)
  const price = priceFor(product, stockMap.value.get(product.id)?.avgUnitPrice, unit)
  if (price <= 0) return '—'
  const uomId = uomIdFromOrderLineUnit(unit)
  return `${money(price)} ${settings.constants.defaultCurrency}/${resolveUomCode(uomId)}`
}

/**
 * Список единиц, в которые эту строку можно перевести — источник `UnitAmountInput`.
 *
 * Правило, в какие единицы строка переводится, живёт в `convertibleUnits`
 * домена (Р2): свой список здесь был бы вторым ответом на один вопрос и
 * разошёлся бы с сервером на первой правке. `own` — единица, в которой товар
 * продаётся (как у `mockAddOrderItem`).
 */
function convertibleUnitsOf(item: SelectedOrderItem): string[] {
  const product = products.value.find((p) => p.id === item.productId)
  if (!product) return [uomIdFromOrderLineUnit(item.unit)]
  const own = product.saleUomId ?? product.warehouseUomId ?? 'uom-pcs'
  return convertibleUnits(measureOf(product), own)
}

/** Подписи к тому же списку единиц — порядок совпадает с `convertibleUnitsOf`. */
function unitLabelsOf(item: SelectedOrderItem): string[] {
  return convertibleUnitsOf(item).map((uomId) => resolveUomCode(uomId))
}

/**
 * Коммит числа в строке. `UnitAmountInput` отдаёт текст, а не число, — его
 * разбор и проверку делает строка, потому что только она знает, что значат
 * «0», «минус один» и пустое поле.
 */
function onQuantityInput(item: SelectedOrderItem, value: string) {
  const n = Number(value)
  if (!Number.isFinite(n)) return
  item.quantity = Math.max(0, n)
}

/**
 * Смена единицы в строке. Короткий код строки — то, что уходит в `POST items`;
 * сам пересчёт количества и цены делает вотчер выше.
 */
function onUnitInput(item: SelectedOrderItem, uomId: string) {
  item.unit = orderLineUnit(uomId)
}

/** The cost this product would come into the order with — one rule for both sides. */
function costFor(productId: string): ReturnType<typeof stockCostFor> {
  const answer = selectedItemsCosts.value.get(productId)
  return stockCostFor(answer?.unitPrice ?? null, (answer?.shortageQuantity ?? 0) > 0)
}

/**
 * The row as the order will really hold it — built the way the card builds it and
 * priced by the same `calcLine`.
 *
 * Not "price × (1 − discount)" spelled out again here: that copy did not know the
 * rule that a line with no cost takes no discount (model section 10), so a product
 * the warehouse cannot cost was quoted at 880,00 and landed in the order at
 * 1 000,00. A preview that runs the real function cannot promise a total the order
 * then does not show — including the rounding, which is why the total comes from
 * `lineNet` rather than from a rounded unit price multiplied out.
 */
const previews = computed(() => {
  const rows = new Map<string, LineTotals>()
  for (const item of selectedItems.value) {
    const { unitCost } = costFor(item.productId)
    rows.set(
      item.productId,
      calcLine({
        id: item.productId,
        quantity: item.quantity,
        unitCost,
        costSource: 'stock',
        ...pricingSeedFor(unitCost, item.unitPrice),
        // A line with no cost keeps its stated price: a discount is a share of a
        // computed price, and it has none.
        discountPercent: unitCost > 0 ? modeDiscount.value : 0,
        state: 'draft',
        shippedQuantity: 0,
        documentIssued: false,
      }),
    )
  }
  return rows
})

// ─── Save ─────────────────────────────────────────────────────────────────
function onSave() {
  if (selectedItems.value.length === 0) return
  const items = selectedItems.value
    .filter((item) => item.quantity > 0)
    .map((item) => {
      const answer = selectedItemsCosts.value.get(item.productId)
      const product = products.value.find((p) => p.id === item.productId)
      return {
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        unit: item.unit,
        // The price before the discount: the mode decides the discount, and the
        // line stores the two separately.
        unitPrice: item.unitPrice,
        unitCost: answer?.unitPrice,
        hasShortage: (answer?.shortageQuantity ?? 0) > 0,
        warehouseQty: item.warehouseQty,
        offcutIds: item.offcutIds.length > 0 ? [...item.offcutIds] : undefined,
        // Снимок меры и единица цены едут вместе со строкой: страница
        // создания и карточка обязаны нести ту же `measure` и тот же
        // `priceUomId`, что строка, созданная через `POST items` — иначе
        // вес и обозначение денег на экране разойдутся с сохранёнными
        // (Р3, Р1, задача 10d п. 5). Оба значения берутся из того же
        // товара, что у модалки, второй запрос не нужен.
        measure: product ? measureOf(product) : null,
        priceUomId: product?.priceUomId ?? null,
      }
    })
  if (items.length > 0) {
    emit('add', items, props.modes.length > 0 ? chosenMode.value : null)
    emit('close')
  }
}

function onCancel() {
  emit('close')
}
</script>

<template>
  <AppModal
    :model-value="show"
    :title="t('orders.add_item_modal_title')"
    size="large"
    data-test="add-order-items-modal"
    @update:model-value="
      (v: boolean) => {
        if (!v) emit('close')
      }
    "
  >
    <div class="modal-form" data-test="add-order-items-form">
      <div class="add-items-section">
        <div class="products-filters" data-test="add-items-filters">
          <div class="filter-search">
            <SearchInput v-model="productSearch" :placeholder="t('orders.add_item_modal_search')" />
          </div>
          <div class="filter-category">
            <CustomSelect v-model="productCategoryFilter" :options="categoryFilterOptions" />
          </div>
        </div>

        <div class="data-table-wrapper">
          <table class="data-table products-table" data-test="add-items-products-table">
            <thead>
              <tr>
                <th class="col-checkbox"></th>
                <th>{{ t('orders.col_product') }}</th>
                <th>{{ t('orders.add_item_modal_col_category') }}</th>
                <th>{{ t('orders.col_unit') }}</th>
                <th class="col-avail-header">{{ t('orders.col_available') }}</th>
                <th class="col-price-header">{{ t('orders.col_unit_price') }}</th>
              </tr>
            </thead>
            <tbody>
              <template v-if="filteredProducts.length === 0 && !productsLoading">
                <tr>
                  <td :colspan="6" class="empty-cell">
                    {{ t('orders.add_item_modal_no_products') }}
                  </td>
                </tr>
              </template>
              <template v-for="group in pagedProductGroups" :key="group.categoryName">
                <tr class="product-group-header">
                  <td :colspan="6" class="group-header-cell">
                    {{ group.categoryName }}
                  </td>
                </tr>
                <tr
                  v-for="p in group.products"
                  :key="p.id"
                  :data-product-id="p.id"
                  class="product-row"
                  :class="{ 'row-selected': isSelected(p.id) }"
                  data-test="add-items-product-row"
                  @click="toggleProduct(p.id)"
                >
                  <td class="col-checkbox">
                    <input
                      type="checkbox"
                      :checked="isSelected(p.id)"
                      data-test="add-items-product-checkbox"
                      tabindex="-1"
                      @click.stop
                      @change.stop="toggleProduct(p.id)"
                    />
                  </td>
                  <td class="col-product-name">{{ tf(p.name) }}</td>
                  <td class="col-category">{{ p.categoryName ? tf(p.categoryName) : '—' }}</td>
                  <td class="col-unit-cell">{{ getProductDisplayUnit(p) }}</td>
                  <td class="col-avail-cell">
                    <template v-if="stockLoading">
                      <span class="stock-loading">…</span>
                    </template>
                    <template v-else>
                      <span
                        v-if="availableStock(p)"
                        v-tooltip="availableStock(p)!.label"
                        class="stock-value"
                        :class="{ 'stock-low': availableStock(p)!.qty < (p.minStock ?? 0) }"
                      >
                        {{ Number(availableStock(p)!.qty.toFixed(2)).toLocaleString() }}
                      </span>
                      <span v-else class="stock-na">—</span>
                    </template>
                  </td>
                  <td class="col-price-cell" data-test="add-items-product-price">
                    <template v-if="stockLoading">
                      <span class="stock-loading">…</span>
                    </template>
                    <template v-else>
                      <span>
                        {{ catalogueQuote(p) }}
                      </span>
                    </template>
                  </td>
                </tr>
              </template>
            </tbody>
            <tfoot v-if="filteredProducts.length > 0">
              <tr>
                <td :colspan="6" class="pagination-cell">
                  <Pagination
                    v-model:page="productPage"
                    v-model:size="productPageSizeStr"
                    :total-pages="productTotalPages"
                    :pages="productPageNumbers()"
                    :page-size-options="PAGE_SIZE_OPTIONS_PRODUCTS"
                    :size-label="t('orders.page_size')"
                    :compact="true"
                  />
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div v-if="selectedItems.length > 0" class="add-items-section">
        <div class="section-divider"></div>
        <h3 class="selected-items-title">
          {{ t('orders.add_item_modal_selected_title') }}
          <span class="selected-count-badge">{{ selectedItems.length }}</span>
        </h3>
        <div class="data-table-wrapper">
          <table class="data-table selected-table" data-test="add-items-selected-table">
            <thead>
              <tr>
                <th>{{ t('orders.col_product') }}</th>
                <th class="col-qty-header">{{ t('orders.col_quantity') }}</th>
                <th class="col-price-ro-header">{{ t('orders.col_unit_price') }}</th>
                <th class="col-total-header">{{ t('orders.col_total_price') }}</th>
                <th class="col-action-header"></th>
              </tr>
            </thead>
            <tbody>
              <template v-for="item in selectedItems" :key="item.productId">
                <tr class="selected-row" data-test="add-items-selected-row">
                  <td class="col-product-name">{{ item.productName }}</td>
                  <td class="col-qty-cell">
                    <UnitAmountInput
                      :model-value="String(item.quantity)"
                      :unit="uomIdFromOrderLineUnit(item.unit)"
                      :units="convertibleUnitsOf(item)"
                      :unit-labels="unitLabelsOf(item)"
                      input-class="glass-input qty-input"
                      input-test="add-items-selected-qty"
                      trigger-test="add-items-selected-unit-trigger"
                      option-test="add-items-selected-unit-option"
                      @update:model-value="(v: string) => onQuantityInput(item, v)"
                      @update:unit="(u: string) => onUnitInput(item, u)"
                    />
                  </td>
                  <td class="col-price-ro-cell">
                    <span class="price-display" data-test="add-items-price"
                      >{{ money(previews.get(item.productId)?.unitPrice ?? 0) }}
                      {{ settings.constants.defaultCurrency }}</span
                    >
                  </td>
                  <td class="col-total-cell">
                    <span class="item-total" data-test="add-items-total"
                      >{{ money(previews.get(item.productId)?.lineNet ?? 0) }}
                      {{ settings.constants.defaultCurrency }}</span
                    >
                  </td>
                  <td class="col-action-cell">
                    <button
                      v-tooltip="t('orders.btn_remove_item')"
                      class="action-icon-btn action-danger"
                      data-test="add-items-remove-btn"
                      @click="removeProduct(item.productId)"
                    >
                      <SvgIcon name="trash" :width="14" :height="14" />
                    </button>
                  </td>
                </tr>
                <tr class="offcuts-row" data-test="add-items-offcuts-row">
                  <td :colspan="6" class="offcuts-cell">
                    <div class="offcuts-head">
                      <span class="offcuts-title">{{ t('orders.offcuts_title') }}</span>
                      <span class="offcuts-hint">{{ t('orders.offcuts_hint') }}</span>
                      <router-link
                        v-if="cuttingEnabled"
                        :to="{ name: 'admin-warehouse-cutting' }"
                        target="_blank"
                        class="btn btn-secondary btn-create-offcut"
                        data-test="add-items-create-offcut-link"
                      >
                        {{ t('orders.btn_create_offcut') }}
                      </router-link>
                    </div>
                    <p
                      v-if="
                        !offcutsLoading.has(item.productId) &&
                        offersFor(item.productId).length === 0
                      "
                      class="offcuts-empty"
                      data-test="add-items-offcuts-empty"
                    >
                      {{ t('orders.offcuts_none') }}
                    </p>
                    <table
                      v-else-if="offersFor(item.productId).length > 0"
                      class="data-table offcuts-table"
                      data-test="add-items-offcuts-table"
                    >
                      <thead>
                        <tr>
                          <th class="col-checkbox"></th>
                          <th>{{ t('orders.offcut_col_size') }}</th>
                          <th>{{ t('orders.offcut_col_weight') }}</th>
                          <th>{{ t('orders.offcut_col_batch') }}</th>
                          <th>{{ t('orders.offcut_col_location') }}</th>
                          <th class="col-material-header">{{ t('orders.offcut_col_material') }}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr
                          v-for="offer in offersFor(item.productId)"
                          :key="offer.id"
                          class="offcut-row"
                          :class="{ 'row-selected': isOffcutChosen(item, offer.id) }"
                          data-test="add-items-offcut-row"
                          @click="toggleOffcut(item, offer)"
                        >
                          <td class="col-checkbox">
                            <input
                              type="checkbox"
                              :checked="isOffcutChosen(item, offer.id)"
                              data-test="add-items-offcut-checkbox"
                              tabindex="-1"
                              @click.stop
                              @change.stop="toggleOffcut(item, offer)"
                            />
                          </td>
                          <td data-test="add-items-offcut-size">{{ offcutSize(offer) }}</td>
                          <td>{{ offer.weightKg ?? '—' }}</td>
                          <td>
                            <router-link
                              :to="{ name: 'admin-warehouse-batch', params: { id: offer.batchId } }"
                              target="_blank"
                              class="name-link"
                              data-test="add-items-offcut-batch"
                              @click.stop
                            >
                              {{ offer.batchNumber }}
                            </router-link>
                          </td>
                          <td>{{ offer.location ?? '—' }}</td>
                          <td class="col-material-cell" data-test="add-items-offcut-material">
                            {{ offcutMaterial(offer) }}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </td>
                </tr>
              </template>
            </tbody>
          </table>
        </div>
      </div>

      <AddLineModeChooser
        v-if="selectedItems.length > 0"
        v-model="chosenMode"
        :modes="modes"
        :effective-discount="effectiveDiscount"
      />
    </div>

    <template #footer>
      <button
        type="button"
        class="btn btn-secondary"
        :disabled="saving"
        data-test="add-items-cancel-btn"
        @click="onCancel"
      >
        {{ t('btn.cancel') }}
      </button>
      <button
        type="button"
        class="btn btn-primary"
        :disabled="saving || selectedItems.length === 0"
        data-test="add-items-save-btn"
        @click="onSave"
      >
        <SvgIcon v-if="saving" name="loader" :width="16" :height="16" class="spin" />
        {{ t('orders.add_item_modal_save_btn', { count: selectedItems.length }) }}
      </button>
    </template>
  </AppModal>
</template>

<style scoped>
/* ─── Section spacing ──────────────────────────────────── */
.add-items-section {
  margin-bottom: 20px;
}

.section-divider {
  height: 1px;
  background: rgba(255, 255, 255, 0.08);
  margin-bottom: 16px;
}

/* ─── Filters row ──────────────────────────────────────── */
.products-filters {
  display: flex;
  gap: 8px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}
.filter-search {
  flex: 1 1 180px;
}
.filter-category {
  min-width: 160px;
}

/* ─── Selected items header ────────────────────────────── */
.selected-items-title {
  font-size: 13px;
  font-weight: 600;
  margin: 0 0 10px 0;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-dim);
}

.selected-count-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 10px;
  background: rgba(24, 144, 255, 0.2);
  color: #1890ff;
  font-size: 11px;
  font-weight: 700;
}

/* ─── Product table ────────────────────────────────────── */

/* Checkbox column */
.products-table .col-checkbox {
  width: 32px;
  text-align: center;
  vertical-align: middle;
}

.products-table input[type='checkbox'] {
  width: 14px;
  height: 14px;
  accent-color: var(--primary);
  cursor: pointer;
  display: block;
  margin: 0 auto;
}

/* Price column in products table */
.col-price-header,
.col-price-cell {
  width: 110px;
  text-align: right;
  white-space: nowrap;
}

/* Product name column */
.products-table .col-product-name {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Category column */
.products-table .col-category {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Unit column */
.products-table .col-unit-cell {
  width: 60px;
  text-align: center;
}

/* Available stock column */
.col-avail-header,
.col-avail-cell {
  width: 100px;
  text-align: right;
  white-space: nowrap;
}
.stock-loading {
  opacity: 0.4;
}
.stock-na {
  opacity: 0.4;
}
.stock-value {
  cursor: help;
  border-bottom: 1px dashed rgba(255, 255, 255, 0.2);
  padding-bottom: 1px;
}
.stock-low {
  color: #ff6b6b;
}

/* Product row hover / selected */
.products-table .product-row {
  cursor: pointer;
  transition: background 0.15s;
}
.products-table .product-row:hover {
  background: rgba(255, 255, 255, 0.05);
}
.products-table .product-row.row-selected {
  background: rgba(24, 144, 255, 0.08);
}
.products-table .product-group-header td {
  border-bottom: none;
  padding-top: 14px;
  padding-bottom: 4px;
}

.group-header-cell {
  font-weight: 700;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  opacity: 0.5;
  padding-top: 14px !important;
}

.empty-cell {
  text-align: center;
  opacity: 0.5;
  padding: 24px 0;
}

/* ─── Pagination ───────────────────────────────────────── */
.products-table tfoot td {
  overflow: visible;
  padding-top: 12px;
}

/* ─── Selected items table ─────────────────────────────── */
.selected-table {
  width: 100%;
}

/* Column widths for selected items */
.col-qty-header,
.col-qty-cell {
  width: 100px;
  text-align: center;
}
.col-unit-header,
.col-unit-cell {
  width: 60px;
  text-align: center;
}
.col-price-ro-header,
.col-price-ro-cell {
  width: 130px;
  text-align: right;
}
.col-cost-header,
.col-cost-cell {
  width: 110px;
  text-align: right;
}
.col-total-header,
.col-total-cell {
  width: 130px;
  text-align: right;
}
.col-action-header,
.col-action-cell {
  width: 32px;
  text-align: center;
}

/* Quantity input */
.qty-input {
  width: 80px;
  padding: 4px 8px;
  font-size: 13px;
  text-align: center;
}

/* Unit label */
.unit-label {
  display: inline-block;
  padding: 4px 8px;
  font-size: 13px;
  color: rgba(255, 255, 255, 0.6);
}

/* Price display (read-only) */
.price-display {
  display: inline-block;
  padding: 4px 8px;
  font-size: 13px;
  color: rgba(255, 255, 255, 0.7);
  white-space: nowrap;
  background: rgba(255, 255, 255, 0.03);
  border-radius: 4px;
}

/* Cost display (FIFO avg unit cost) */
.cost-display {
  display: inline-block;
  padding: 4px 8px;
  font-size: 13px;
  color: rgba(255, 255, 255, 0.7);
  white-space: nowrap;
  background: rgba(255, 255, 255, 0.03);
  border-radius: 4px;
}

/* Total display */
.item-total {
  display: inline-block;
  padding: 4px 8px;
  font-weight: 600;
  color: rgba(255, 255, 255, 0.9);
  white-space: nowrap;
}

/* ─── Обрезки выбранной строки ─────────────────────────── */
.offcuts-row td {
  border-bottom: 1px solid rgba(255, 255, 255, 0.05);
}
.offcuts-cell {
  padding: 4px 8px 14px 8px !important;
}
.offcuts-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}
.offcuts-title {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  opacity: 0.5;
}
.offcuts-hint {
  font-size: 11px;
  opacity: 0.4;
}
.btn-create-offcut {
  margin-left: auto;
  padding: 4px 10px;
  font-size: 12px;
}
.offcuts-empty {
  margin: 0;
  font-size: 12px;
  opacity: 0.5;
}
.offcuts-table {
  width: 100%;
}
.offcuts-table .col-checkbox {
  width: 32px;
  text-align: center;
  vertical-align: middle;
}
.offcuts-table input[type='checkbox'] {
  width: 14px;
  height: 14px;
  accent-color: var(--primary);
  cursor: pointer;
  display: block;
  margin: 0 auto;
}
.offcuts-table .offcut-row {
  cursor: pointer;
  transition: background 0.15s;
}
.offcuts-table .offcut-row:hover td {
  background: rgba(255, 255, 255, 0.05);
}
.offcuts-table .offcut-row.row-selected td {
  background: rgba(24, 144, 255, 0.08);
}
.col-material-header,
.col-material-cell {
  width: 140px;
  text-align: right;
  white-space: nowrap;
}
/* `name-link` не глобальный — питфолл #63: класс из чужого файла страницы здесь не
   работает, поэтому правило записано там же, где используется. */
.offcuts-table .name-link {
  color: inherit;
  text-decoration: none;
  transition: text-decoration-color 0.2s ease;
  text-decoration-line: underline;
  text-decoration-color: transparent;
  text-underline-offset: 2px;
}
.offcuts-table .name-link:hover {
  text-decoration-color: currentColor;
}

@media (max-width: 600px) {
  .offcuts-head {
    flex-direction: column;
    align-items: stretch;
  }
  .btn-create-offcut {
    margin-left: 0;
    justify-content: center;
  }
}

/* ─── Data table overrides for proper vertical alignment ── */
.products-table tbody td {
  vertical-align: middle;
}

.selected-table tbody td {
  vertical-align: middle;
}

/* Remove even-row and hover background for selected items table */
.selected-table tbody tr:nth-child(even) td {
  background: transparent;
}
.selected-table tbody tr:hover td {
  background: transparent;
}
</style>
