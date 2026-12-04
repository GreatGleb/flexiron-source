<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFeatureFlag } from '@/composables/useFeatureFlag'
import { useSettings } from '@/composables/useSettings'
import { useUnitLabel } from '@/composables/useUnitLabel'
import GlassPanel from '@/components/admin/GlassPanel.vue'
import SvgIcon from '@/components/admin/SvgIcon.vue'
import UnitAmountInput from '@/components/admin/ui/UnitAmountInput.vue'
import { convertQuantity, convertibleUnits, wholePieces } from '@/domain/measure'
import { roundQuantity } from '@/domain/quantity'
import { orderLineUnit, uomIdFromOrderLineUnit } from '@/domain/uom'
import { isPriceLocked } from '@/domain/orderPricing'
import { toPricingLine } from '@/services/orderLines'
import { unitChangeRefusal, type LineEditOp, type LineKind } from '@/services/orderLineEdits'
import type { OrderItem } from '@/types/order'
import {
  batchChipState,
  canEditCell,
  canRemoveLine,
  cellValue,
  commitCellEdit,
  commitCellText,
  commitPriceInPriceUom,
  isFrozenLine,
  lineMargin,
  lineStateLabel,
  lineWeightText,
  marginClass,
  marginPerWeightText,
  marginWeightUom,
  priceInPriceUomText,
  visibleLineCells,
  type CellField,
  type CellRights,
  type OrderLine,
} from '@/services/orderLineCells'

import '@styles/admin/orders_card.css'

/**
 * The goods table of an order. Lifted out of the card, and since then two columns
 * have changed. The unit is no longer a column of its own but part of the quantity
 * cell (`UnitAmountInput`), together with the same quantity expressed in the
 * other units the line can take and a hint that it will need cutting. And the
 * line's weight is a column of its own (`line-weight`), standing between the
 * numeric cells and the margin.
 *
 * The weight column is shown to everyone, `canSeeCost` or not: how much metal the
 * line is, is what the client is buying — it is not a cost, and the reader who
 * may not see the money may still have to load the lorry. `lineWeightText` is the
 * only thing asked for it, and behind it stands the same `lineWeightIn` that sums
 * into `Order.totalWeight` (Р10) — a second weight formula beside that one would
 * let the row and the total disagree.
 *
 * The price cell has since grown a caption of its own (`cell-price-uom`): the same
 * money named in the product's price unit — «850.00 t» under a field holding «9.95»
 * per metre (Р1). It is a field, not a label, while the price cell itself is
 * editable: a trader names a price per tonne, and typing it per metre is how a
 * cent of rounding turns into three euros. Both directions of that conversion are
 * `priceIn` and nothing else; the caption carries no currency sign, because no cell
 * of this table does and the goods line has no currency field of its own.
 *
 * The margin now takes two columns instead of one. Beside the money
 * (`line-margin`) stands the same margin per unit of weight
 * (`line-margin-per-weight`) — in the product's price unit when that unit
 * weighs, in kilograms otherwise, which is the number a metal trader actually
 * compares between lines. Both carry the same threshold highlight (Р8):
 * `marginClass` decides it once, from the ACTUAL margin left after the discount
 * and the tenant's `constants.lowMarginPercent`, and the old `margin-negative`
 * of this table is gone with it.
 *
 * В колонке действий появился вход в выбор партии (`line-batch-pick-btn`, К4):
 * он виден при включённом `orderBatchPick` (Р12) и у НЕзамороженной строки —
 * у замороженной раскладка уже названа документом, и менять её нечем. Клик
 * только испускает событие: склад и диалог — дело карточки.
 *
 * Рядом с ним стоит чип партии (`line-batch-chip`, К4): «Авто (FIFO)» или номер
 * выбранной партии — «П-0012», «П-0012 +1». Он виден при том же флаге и у
 * ЗАМОРОЖЕННОЙ строки тоже: менять раскладку там нечем, а знать, каким железом
 * строка закрыта, нужно ровно так же. Что показать, решает `batchChipState`
 * (`services/orderLineCells.ts`); здесь только ключ перевода и модификатор.
 *
 * Режим `'create'` (задача 10е плана этапа 1) гасит и кнопку, и чип. У
 * несохранённого заказа нет ни `orderId`, ни `lineId`, без которых свободное на
 * партии считается не для этой строки; нет ни одного удержания, нет и раскладки
 * у местной строки. Кнопка, которая не может открыть диалог, хуже отсутствующей,
 * а чип, который нечего показать, — то же самое. На карточке поведение прежнее:
 * её строки существуют на сервере и раскладку называют.
 *
 * Everything else is unchanged markup, classes and data-test, because the create
 * page renders this table too and the e2e suite reaches into it by `data-test`.
 *
 * `mode: 'create'` refuses to offer a cost typed by hand — the server refuses
 * that on `POST items`, and a field that always loses its value is worse than
 * no field. Every other difference between the two screens is a right or a
 * toggle, and those already arrive as props.
 */
const props = withDefaults(
  defineProps<{
    items: ReadonlyArray<OrderItem>
    canSeeCost: boolean
    canSetManualCost: boolean
    returnedByLine: Record<string, number>
    mode?: 'create' | 'card'
  }>(),
  { mode: 'card' },
)

const emit = defineEmits<{
  (e: 'add'): void
  (e: 'edit', lineId: string, kind: LineKind, op: LineEditOp): void
  (e: 'remove', id: string): void
  (e: 'split', item: OrderItem): void
  (e: 'correct', item: OrderItem, kind: LineKind): void
  (e: 'costReason', item: OrderItem, value: number): void
  /**
   * Человек хочет выбрать партию для этой строки (К4, Р9).
   *
   * Таблица только говорит, ЧЬЮ партию выбирают, — ни склада, ни модалки она не
   * знает. Предложения спрашивает карточка (у неё есть `orderId` и `lineId`,
   * без которых свободное считается не для этой строки), она же держит диалог и
   * применяет выбор тем же `editLine`, что и все прочие правки строки.
   */
  (e: 'batchPick', item: OrderItem): void
}>()

const { t } = useI18n()
const unitLabel = useUnitLabel()
const { settings } = useSettings()

/** Р12: раздел «выбор партии». Выключен — входа в выбор в строке нет вовсе. */
const batchPickOn = useFeatureFlag('orderBatchPick')

/**
 * Порог маржи арендатора (Р8). Приносится сюда тем же способом, что и справочник
 * единиц у `useUnitLabel`, — композаблом, а не новым пропсом: это настройка,
 * одна на всё приложение, и прокидывать её через карточку значило бы заводить
 * второй путь к тому же числу.
 */
const lowMarginPercent = computed(() => settings.constants.lowMarginPercent)

/** Класс подсветки обеих денежных клеток маржи — правило одно, живёт в домене клеток. */
function marginClassFor(line: OrderLine): string {
  return marginClass(line, lowMarginPercent.value)
}

/**
 * Подпись чипа партии (К4, Р9) — три языка, ключами с параметрами.
 *
 * Решает, ЧТО показать, не этот компонент: он спрашивает `batchChipState`, и
 * второго предиката «выбрано руками» в шаблоне нет. Здесь остаётся только
 * выбор ключа — ровно то, чего чистая функция делать не должна.
 */
function batchChipText(item: OrderItem): string {
  const state = batchChipState(item)
  if (state.kind === 'auto') return t('orders.batch_chip_auto')
  if (state.more === 0) return t('orders.batch_chip_one', { number: state.batchNumber })
  return t('orders.batch_chip_more', { number: state.batchNumber, more: state.more })
}

/** Модификатор BEM чипа: «авто» и «выбрано» выглядят по-разному. */
function batchChipClass(item: OrderItem): string {
  return batchChipState(item).kind === 'auto' ? 'line-batch-chip--auto' : 'line-batch-chip--picked'
}

/** Who is reading, as one value — the same shape the services table passes. */
const rights = computed<CellRights>(() => ({
  canSeeCost: props.canSeeCost,
  // `'create'` never offers a cost typed by hand: `POST items` refuses it.
  canSetManualCost: props.mode === 'card' && props.canSetManualCost,
}))

const LINE_CELLS = computed(() => visibleLineCells(rights.value))

function canEdit(line: OrderLine, field: CellField | 'resetPrice' | 'resetCost'): boolean {
  return canEditCell(line, field, rights.value)
}

function lineStateText(line: OrderLine): string {
  return lineStateLabel(line, t)
}

function onCellCommit(event: Event, line: OrderLine, kind: LineKind, field: CellField) {
  commitCellEdit(
    event,
    line,
    kind,
    field,
    (lineId, k, op) => emit('edit', lineId, k, op),
    (item, value) => emit('costReason', item, value),
  )
}

/**
 * Коммит подписи цены. Введённое — цена за единицу ЦЕНЫ товара; что с ней
 * делать, решает `commitPriceInPriceUom`, здесь только передаётся текст поля и
 * возвращается показанное.
 *
 * Поле возвращается к `priceInPriceUomText(item)` по той же причине, по которой
 * это делает `commitCellEdit` у соседних клеток: отказанный или округлённый
 * ввод, оставшийся на экране, — это ровно то, из-за чего человек верит, что
 * правка применилась.
 */
function onPriceInUomCommit(event: Event, item: OrderItem) {
  const el = event.target as HTMLInputElement
  commitPriceInPriceUom(el.value, item, (lineId, kind, op) => emit('edit', lineId, kind, op))
  el.value = priceInPriceUomText(item)
}

function resetLinePriceCmd(item: OrderItem) {
  emit('edit', item.id, 'item', { field: 'resetPrice' })
}

function resetLineCostCmd(item: OrderItem) {
  emit('edit', item.id, 'item', { field: 'resetCost' })
}

function canResetCost(item: OrderItem): boolean {
  return item.manualUnitCost !== null && item.allocations.length > 0 && canEdit(item, 'resetCost')
}

function canDelete(item: OrderItem): boolean {
  return canRemoveLine(item)
}

/** Текущая единица строки идентификатором справочника — в нём ключуется мера. */
function lineUomId(item: OrderItem): string {
  return uomIdFromOrderLineUnit(item.unit)
}

/**
 * Единицы, в которые строку можно перевести, — ответ домена, а не список
 * таблицы. Первой идёт текущая единица строки, поэтому у строки без меры он
 * один и выбор единицы не предлагается вовсе.
 */
function lineUnits(item: OrderItem): string[] {
  return convertibleUnits(item.measure, lineUomId(item))
}

/**
 * Из перечня меры — только те единицы, в которые строку действительно можно
 * перевести, — и спрашивается это у домена, а не решается здесь.
 *
 * Р2 запрещает менять единицу после отгрузки, а количество у ЧАСТИЧНО
 * отгруженной строки править ещё можно. Список, нарисованный по одному
 * `convertibleUnits`, обещал бы такой строке выбор, каждый вариант которого
 * `applyLineEdit` отклоняет, — тогда как всё остальное, чего строка уже не
 * может, на ней просто отсутствует. Отбор идёт тем же `unitChangeRefusal`,
 * которым руководствуется сама правка: второго правила «когда единицу менять
 * можно» здесь нет.
 *
 * Своя единица остаётся всегда: она не перевод, а то, чем строка уже считается.
 */
function selectableUnits(item: OrderItem): string[] {
  const own = lineUomId(item)
  return lineUnits(item).filter((uomId) => uomId === own || unitChangeRefusal(item, uomId) === null)
}

/** Подписи для любого перечня единиц этой строки — один способ на всех. */
function unitLabelsFor(uomIds: string[]): string[] {
  return uomIds.map((uomId) => unitLabel(uomId))
}

/**
 * Ввод числа идёт тем же путём, что и раньше: то же решение «правка это или
 * нет» (`commitCellText`) и та же операция количества. Отличается только форма
 * входа — текст поля, потому что единицу рядом с полем рисует компонент.
 */
function onQuantityTyped(item: OrderItem, typedText: string) {
  commitCellText(typedText, item, 'item', 'quantity', (lineId, kind, op) =>
    emit('edit', lineId, kind, op),
  )
}

/**
 * Смена единицы строки (Р2) — операция `unit`. Количество, себестоимость и
 * цены за единицу пересчитывает `applyLineEdit`, а не таблица: здесь только
 * выбор человека, переведённый из id справочника в код, каким строка его хранит.
 */
function onUnitPicked(item: OrderItem, uomId: string) {
  const unit = orderLineUnit(uomId)
  // Та же единица — не правка; клик по текущему варианту не пачкает карточку.
  if (unit === item.unit) return
  emit('edit', item.id, 'item', { field: 'unit', value: unit })
}

/**
 * То же количество в остальных доступных единицах; у строки без меры — пусто.
 *
 * Перечень берётся у `lineUnits`, а не собирается здесь вторым вызовом
 * `convertibleUnits`: единицы строки называет один вызов, и порядок у него
 * детерминированный. Отбирать его для выбора (`selectableUnits`) здесь
 * намеренно не надо — производная строка говорит, ЧЕМ ЕЩЁ это количество
 * является, и после отгрузки это остаётся правдой, хотя выбрать другую единицу
 * уже нельзя.
 */
function derivedQty(item: OrderItem): string {
  const measure = item.measure
  if (measure === null) return ''
  const own = lineUomId(item)
  return lineUnits(item)
    .filter((uomId) => uomId !== own)
    .map((uomId) => {
      const quantity = convertQuantity(item.quantity, own, uomId, measure)
      return quantity === null ? '' : `${roundQuantity(quantity)} ${unitLabel(uomId)}`
    })
    .filter((part) => part !== '')
    .join(' · ')
}

/**
 * Р5: целых хлыстов (листов) из этого количества не выходит. Подсказка, а не
 * запрет — ввод не блокируется и строка не краснеет: продажа резом появится
 * этапом 4, а пока металл режут и так.
 */
function requiresCut(item: OrderItem): boolean {
  const pieces = wholePieces(item.quantity, lineUomId(item), item.measure)
  return pieces !== null && !pieces.whole
}
</script>

<template>
  <GlassPanel data-test="order-items">
    <template #header>
      <span class="panel-title">{{ t('orders.section_items') }}</span>
      <button class="btn btn-sm btn-primary" data-test="order-add-item-btn" @click="emit('add')">
        <SvgIcon name="plus-add" :width="14" :height="14" />
        {{ t('orders.btn_add_item') }}
      </button>
    </template>
    <div v-if="items.length === 0" class="empty-state-inline">
      <p>{{ t('orders.items_empty') }}</p>
    </div>
    <div v-else class="data-table-wrapper order-lines-wrapper">
      <table class="data-table order-lines-table">
        <thead>
          <tr>
            <th>{{ t('orders.col_line') }}</th>
            <th>{{ t('orders.col_product') }}</th>
            <th v-for="cell in LINE_CELLS" :key="cell.field" class="num">
              {{ t(cell.label) }}
            </th>
            <th class="num">{{ t('orders.col_weight_kg') }}</th>
            <th v-if="canSeeCost" class="num">{{ t('orders.col_margin_amount') }}</th>
            <th v-if="canSeeCost" class="num">{{ t('orders.col_margin_per_weight') }}</th>
            <th>{{ t('orders.col_state') }}</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in items"
            :key="item.id"
            class="order-item-row"
            :class="{
              'line-frozen': isFrozenLine(item),
              'is-returned': (returnedByLine[item.id] ?? 0) > 0,
              'is-returned-fully': (returnedByLine[item.id] ?? 0) >= item.shippedQuantity,
            }"
            data-test="order-item-row"
          >
            <td>{{ item.lineNumber }}</td>
            <td class="line-product">
              {{ item.productName }}
              <span
                v-if="(returnedByLine[item.id] ?? 0) > 0"
                class="pill pill-warning line-returned-pill"
                data-test="line-returned"
              >
                {{ t('orders.line_returned', { qty: returnedByLine[item.id] }) }}
              </span>
            </td>
            <td
              v-for="cell in LINE_CELLS"
              :key="cell.field"
              class="num"
              :data-test="'cell-' + cell.field"
            >
              <UnitAmountInput
                v-if="cell.field === 'quantity' && canEdit(item, 'quantity')"
                :model-value="cellValue(item, 'quantity')"
                :unit="lineUomId(item)"
                :units="selectableUnits(item)"
                :unit-labels="unitLabelsFor(selectableUnits(item))"
                :step="cell.step"
                input-class="cell-input"
                input-test="cell-input"
                @update:model-value="onQuantityTyped(item, $event)"
                @update:unit="onUnitPicked(item, $event)"
              />
              <span v-else-if="cell.field === 'quantity'" class="cell-wrap">
                <span class="cell-static">{{ cellValue(item, 'quantity') }}</span>
                <span class="cell-suffix">{{ unitLabel(item.unit) }}</span>
              </span>
              <span v-else class="cell-wrap">
                <input
                  v-if="canEdit(item, cell.field)"
                  class="cell-input"
                  type="number"
                  :step="cell.step"
                  :value="cellValue(item, cell.field)"
                  data-test="cell-input"
                  @change="onCellCommit($event, item, 'item', cell.field)"
                  @keyup.enter="onCellCommit($event, item, 'item', cell.field)"
                />
                <span v-else class="cell-static">{{ cellValue(item, cell.field) }}</span>
                <span v-if="cell.suffix" class="cell-suffix">{{ cell.suffix }}</span>
                <template v-if="cell.field === 'unitPrice' && isPriceLocked(toPricingLine(item))">
                  <span
                    v-tooltip="t('orders.badge_manual_price')"
                    class="cell-badge"
                    data-test="line-lock"
                  >
                    <SvgIcon name="lock" :width="12" :height="12" />
                  </span>
                  <button
                    v-if="canEdit(item, 'resetPrice')"
                    v-tooltip="t('orders.btn_reset_price')"
                    class="action-icon-btn cell-action"
                    data-test="line-reset-price"
                    @click="resetLinePriceCmd(item)"
                  >
                    <SvgIcon name="refresh-cw" :width="12" :height="12" />
                  </button>
                </template>
                <template v-if="cell.field === 'unitCost'">
                  <span
                    v-if="item.manualUnitCost !== null"
                    v-tooltip="
                      t('orders.badge_manual_cost', {
                        reason: item.manualCostReason ?? '—',
                      })
                    "
                    class="cell-badge cell-badge-warn"
                    data-test="line-manual-cost"
                    >M</span
                  >
                  <span
                    v-else-if="item.costSource === 'estimate'"
                    v-tooltip="t('orders.badge_cost_estimate')"
                    class="cell-badge cell-badge-warn"
                    data-test="line-cost-estimate"
                    >≈</span
                  >
                  <button
                    v-if="canResetCost(item)"
                    v-tooltip="t('orders.btn_reset_cost')"
                    class="action-icon-btn cell-action"
                    data-test="line-reset-cost"
                    @click="resetLineCostCmd(item)"
                  >
                    <SvgIcon name="refresh-cw" :width="12" :height="12" />
                  </button>
                </template>
              </span>
              <span
                v-if="cell.field === 'unitPrice' && priceInPriceUomText(item)"
                class="cell-price-uom"
              >
                <input
                  v-if="canEdit(item, 'unitPrice')"
                  class="cell-price-uom__input"
                  type="number"
                  step="0.0001"
                  :title="t('orders.line_price_in_uom_hint')"
                  :value="priceInPriceUomText(item)"
                  data-test="line-price-in-uom"
                  @change="onPriceInUomCommit($event, item)"
                  @keyup.enter="onPriceInUomCommit($event, item)"
                />
                <span v-else class="cell-price-uom__value" data-test="line-price-in-uom-static">{{
                  priceInPriceUomText(item)
                }}</span>
                <span class="cell-price-uom__unit">{{ unitLabel(item.priceUomId) }}</span>
              </span>
              <span
                v-if="cell.field === 'quantity' && derivedQty(item)"
                class="cell-derived"
                data-test="line-qty-derived"
                >{{ derivedQty(item) }}</span
              >
              <span
                v-if="cell.field === 'quantity' && requiresCut(item)"
                class="cell-hint"
                data-test="line-requires-cut"
                >{{ t('orders.line_requires_cut') }}</span
              >
            </td>
            <td class="num" data-test="line-weight">{{ lineWeightText(item) }}</td>
            <td v-if="canSeeCost" class="num" :class="marginClassFor(item)" data-test="line-margin">
              {{ lineMargin(item).toFixed(2) }}
            </td>
            <td
              v-if="canSeeCost"
              class="num"
              :class="marginClassFor(item)"
              data-test="line-margin-per-weight"
            >
              <span class="cell-wrap">
                <span class="cell-static">{{ marginPerWeightText(item) }}</span>
                <span v-if="marginPerWeightText(item) !== '—'" class="cell-suffix">{{
                  unitLabel(marginWeightUom(item))
                }}</span>
              </span>
            </td>
            <td class="line-state" data-test="line-state">{{ lineStateText(item) }}</td>
            <td class="line-actions">
              <span
                v-if="batchPickOn && mode !== 'create'"
                class="line-batch-chip"
                :class="batchChipClass(item)"
                data-test="line-batch-chip"
                >{{ batchChipText(item) }}</span
              >
              <button
                v-if="batchPickOn && mode !== 'create' && !isFrozenLine(item)"
                v-tooltip="t('orders.btn_batch_pick')"
                class="action-icon-btn"
                data-test="line-batch-pick-btn"
                @click="emit('batchPick', item)"
              >
                <SvgIcon name="package" :width="14" :height="14" />
              </button>
              <button
                v-if="item.state === 'partially_shipped'"
                v-tooltip="t('orders.btn_split_line')"
                class="action-icon-btn"
                data-test="line-split-btn"
                @click="emit('split', item)"
              >
                <SvgIcon name="scissors" :width="14" :height="14" />
              </button>
              <button
                v-if="isFrozenLine(item)"
                v-tooltip="t('orders.btn_correct_line')"
                class="action-icon-btn"
                data-test="line-correct-btn"
                @click="emit('correct', item, 'item')"
              >
                <SvgIcon name="edit" :width="14" :height="14" />
              </button>
              <button
                v-if="canDelete(item)"
                v-tooltip="t('orders.btn_remove_item')"
                class="action-icon-btn action-danger"
                data-test="line-remove-btn"
                @click="emit('remove', item.id)"
              >
                <SvgIcon name="trash" :width="14" :height="14" />
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </GlassPanel>
</template>
