<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useUnitLabel } from '@/composables/useUnitLabel'
import GlassPanel from '@/components/admin/GlassPanel.vue'
import SvgIcon from '@/components/admin/SvgIcon.vue'
import { isPriceLocked } from '@/domain/orderPricing'
import { toPricingLine } from '@/services/orderLines'
import type { LineEditOp, LineKind } from '@/services/orderLineEdits'
import type { OrderItem } from '@/types/order'
import {
  canEditCell,
  canRemoveLine,
  cellValue,
  commitCellEdit,
  isFrozenLine,
  lineMargin,
  lineStateLabel,
  visibleLineCells,
  type CellField,
  type CellRights,
  type OrderLine,
} from '@/services/orderLineCells'

import '@styles/admin/orders_card.css'

/**
 * The goods table of an order. Lifted out of the card unchanged: same markup,
 * same classes, same data-test — the only new thing is that the card can also
 * use it on the create page, where nothing has been saved yet.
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
}>()

const { t } = useI18n()
const unitLabel = useUnitLabel()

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
            <th>{{ t('orders.col_unit') }}</th>
            <th v-for="cell in LINE_CELLS" :key="cell.field" class="num">
              {{ t(cell.label) }}
            </th>
            <th v-if="canSeeCost" class="num">{{ t('orders.col_margin_amount') }}</th>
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
            <td>{{ unitLabel(item.unit) }}</td>
            <td
              v-for="cell in LINE_CELLS"
              :key="cell.field"
              class="num"
              :data-test="'cell-' + cell.field"
            >
              <span class="cell-wrap">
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
            </td>
            <td
              v-if="canSeeCost"
              class="num"
              :class="{ 'margin-negative': lineMargin(item) < 0 }"
              data-test="line-margin"
            >
              {{ lineMargin(item).toFixed(2) }}
            </td>
            <td class="line-state" data-test="line-state">{{ lineStateText(item) }}</td>
            <td class="line-actions">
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
