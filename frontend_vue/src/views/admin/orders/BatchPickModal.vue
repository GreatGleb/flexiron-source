<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useTranslatedField } from '@/composables/useTranslatedData'
import { useUnitLabel } from '@/composables/useUnitLabel'
import AppModal from '@/components/admin/ui/AppModal.vue'
import { formatCents as money } from '@/domain/orderPricing'
import { uomIdFromOrderLineUnit } from '@/domain/uom'
import {
  draftBlocked,
  draftFromAllocations,
  draftSummary,
  draftToPicks,
  exceedsLimit,
  overLimitBatches,
  pickLimit,
  type BatchPickDraft,
  type DraftScope,
} from '@/services/batchPickDraft'
import type { OrderItem } from '@/types/order'
import type { BatchOffer, BatchPick } from '@/types/warehouse'

import '@styles/admin/orders_card.css'

/**
 * Выбор партии для строки заказа (К4, Р9 плана этапа 1).
 *
 * Диалог только РИСУЕТ и ЗОВЁТ. Весь счёт — начальный черновик, предел по
 * партии, перевод в `BatchPick[]`, итог и признак «применять нельзя» — живёт в
 * `services/batchPickDraft.ts`, без единого импорта Vue; здесь нет ни одной
 * собственной арифметики над количествами. Так же устроены таблица строк
 * (`orderLineCells.ts`) и сама правка (`orderLineEdits.ts`).
 *
 * **Количество вводится в единице СТРОКИ**, а в `BatchPick.quantity` уходит
 * количество в единице ПАРТИИ: границу Р4 переходит `toWarehouseQuantity`
 * внутри `draftToPicks`. У товара, который хранится в тоннах и продаётся в
 * килограммах, 100 кг — это 0,1 т, и перепутать здесь легче всего.
 *
 * Склад диалог не спрашивает и правку не применяет: предложения приносит
 * карточка (она же знает `orderId` и `lineId`), она же зовёт `editLine` — один
 * путь применения на все правки строки.
 *
 * Поле количества держит ТЕКСТ, а не число. Причина не стилистическая: при
 * `:value`-привязке к числу набранное «1.» превращается в «1» прямо под
 * курсором, а `v-model.number` кладёт `NaN` на пустое поле (питфолл #25).
 * Текст — ровно то, что набрал человек; числом он становится один раз, в
 * `quantityOf`.
 */
const props = defineProps<{
  show: boolean
  /** Строка, для которой выбирают партию. `null` — диалогу нечего показывать. */
  line: OrderItem | null
  offers: readonly BatchOffer[]
  canSeeCost: boolean
}>()

const emit = defineEmits<{
  close: []
  /** Массив — выбранное первым; `null` — назад к чистому FIFO (Р9). */
  apply: [picks: BatchPick[] | null]
}>()

const { t } = useI18n()
const { tf } = useTranslatedField()
const unitLabel = useUnitLabel()

/** Одна строка диалога: предложение склада и набранное по нему количество. */
interface DraftEntry {
  offer: BatchOffer
  /** Текст поля — в единице СТРОКИ. */
  text: string
}

const entries = ref<DraftEntry[]>([])

/** Число из текста поля: пустое и нечисловое — это «не выбирал», то есть 0. */
function quantityOf(entry: DraftEntry): number {
  const parsed = Number(entry.text)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Черновик пересобирается при каждом открытии и при каждой смене предложений.
 *
 * Начальное состояние — то, что строка уже выбрала руками (`pinned: true`), и
 * спрашивается оно у `draftFromAllocations`, а не читается из раскладки здесь:
 * «что считается выбором» — одно правило, и живёт оно в модуле счёта.
 */
function resetDraft() {
  const base: BatchPickDraft = props.line ? draftFromAllocations(props.line.allocations) : {}
  entries.value = props.offers.map((offer) => {
    const quantity = base[offer.batchId] ?? 0
    return { offer, text: quantity > 0 ? String(quantity) : '' }
  })
}

watch(() => [props.show, props.line, props.offers], resetDraft, { immediate: true })

/** Единица строки идентификатором справочника — в нём ключуется снимок меры. */
const lineUomId = computed(() => (props.line ? uomIdFromOrderLineUnit(props.line.unit) : 'uom-pcs'))

const scope = computed<DraftScope>(() => ({
  lineUomId: lineUomId.value,
  measure: props.line?.measure ?? null,
  lineQuantity: props.line?.quantity ?? 0,
}))

const draft = computed<BatchPickDraft>(() =>
  Object.fromEntries(entries.value.map((entry) => [entry.offer.batchId, quantityOf(entry)])),
)

const blocked = computed(() => draftBlocked(draft.value, props.offers, scope.value))

/** Номера партий, по которым набрано больше свободного, — для текста причины. */
const overBatchNumbers = computed(() => {
  const ids = new Set(overLimitBatches(draft.value, props.offers, scope.value))
  return props.offers
    .filter((offer) => ids.has(offer.batchId))
    .map((offer) => offer.batchNumber)
    .join(', ')
})

const summary = computed(() => draftSummary(draft.value, props.offers, scope.value))

const summaryText = computed(() =>
  t('orders.batch_pick_summary', {
    selected: summary.value.selected,
    total: summary.value.total,
    unit: unitLabel(props.line?.unit),
  }),
)

/** Предел по партии — в единице строки; он же стоит в `max` поля. */
function limitOf(offer: BatchOffer): number {
  return pickLimit(offer, scope.value)
}

function isOverFree(entry: DraftEntry): boolean {
  return exceedsLimit(quantityOf(entry), entry.offer, scope.value)
}

/** Длина хлыста и фактический вес показываются только там, где они заданы. */
const showPieceLength = computed(() => props.offers.some((o) => o.pieceLengthM !== null))
const showActualWeight = computed(() => props.offers.some((o) => o.actualWeightPerUnitKg !== null))

function onApply() {
  if (blocked.value) return
  emit('apply', draftToPicks(draft.value, props.offers, scope.value))
}

function onAuto() {
  emit('apply', null)
}

function onModalValue(open: boolean) {
  if (!open) emit('close')
}
</script>

<template>
  <AppModal
    :model-value="show"
    :title="t('orders.batch_pick_title', { line: line?.productName ?? '' })"
    size="large"
    data-test="order-batch-pick-modal"
    @update:model-value="onModalValue"
  >
    <div v-if="line" class="batch-pick-body">
      <p v-if="entries.length === 0" class="batch-pick-empty" data-test="batch-pick-empty">
        {{ t('orders.batch_pick_empty') }}
      </p>
      <div v-else class="data-table-wrapper">
        <table class="data-table batch-pick-table" data-test="batch-pick-table">
          <thead>
            <tr>
              <th>{{ t('orders.batch_pick_col_number') }}</th>
              <th>{{ t('orders.batch_pick_col_received') }}</th>
              <th>{{ t('orders.batch_pick_col_supplier') }}</th>
              <th class="num">{{ t('orders.batch_pick_col_free') }}</th>
              <th v-if="canSeeCost" class="num">{{ t('orders.batch_pick_col_cost') }}</th>
              <th>{{ t('orders.batch_pick_col_lot') }}</th>
              <th>{{ t('orders.batch_pick_col_certificate') }}</th>
              <th>{{ t('orders.batch_pick_col_location') }}</th>
              <th v-if="showPieceLength" class="num">
                {{ t('orders.batch_pick_col_piece_length') }}
              </th>
              <th v-if="showActualWeight" class="num">
                {{ t('orders.batch_pick_col_actual_weight') }}
              </th>
              <th class="num">{{ t('orders.batch_pick_col_take') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="entry in entries"
              :key="entry.offer.batchId"
              class="batch-pick-row"
              data-test="batch-pick-row"
            >
              <td data-test="batch-pick-number">{{ entry.offer.batchNumber }}</td>
              <td>{{ entry.offer.receivedAt.slice(0, 10) }}</td>
              <td data-test="batch-pick-supplier">{{ tf(entry.offer.supplierName) }}</td>
              <td class="num" data-test="batch-pick-free">
                <span class="batch-pick-free-batch"
                  >{{ entry.offer.free }} {{ unitLabel(entry.offer.uomId) }}</span
                >
                <span class="batch-pick-free-line" data-test="batch-pick-free-in-line"
                  >{{ limitOf(entry.offer) }} {{ unitLabel(lineUomId) }}</span
                >
              </td>
              <td v-if="canSeeCost" class="num" data-test="batch-pick-cost">
                <template v-if="entry.offer.unitCost !== null"
                  >{{ money(entry.offer.unitCost) }} {{ entry.offer.currency }}</template
                >
                <template v-else>—</template>
              </td>
              <td data-test="batch-pick-lot">{{ entry.offer.lotCode }}</td>
              <td data-test="batch-pick-certificate">{{ entry.offer.certificateRef ?? '—' }}</td>
              <td data-test="batch-pick-location">{{ entry.offer.location ?? '—' }}</td>
              <td v-if="showPieceLength" class="num" data-test="batch-pick-piece-length">
                <span v-if="entry.offer.pieceLengthM !== null">{{ entry.offer.pieceLengthM }}</span>
              </td>
              <td v-if="showActualWeight" class="num" data-test="batch-pick-actual-weight">
                <span v-if="entry.offer.actualWeightPerUnitKg !== null">{{
                  entry.offer.actualWeightPerUnitKg
                }}</span>
              </td>
              <td class="num">
                <span class="batch-pick-take">
                  <input
                    v-model="entry.text"
                    class="glass-input batch-pick-qty"
                    :class="{ 'is-over-free': isOverFree(entry) }"
                    type="number"
                    min="0"
                    step="0.001"
                    :max="limitOf(entry.offer)"
                    data-test="batch-pick-qty"
                  />
                  <span class="batch-pick-qty-unit">{{ unitLabel(line.unit) }}</span>
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p class="batch-pick-summary" data-test="batch-pick-summary">{{ summaryText }}</p>
    </div>

    <template #footer>
      <p v-if="blocked" class="batch-pick-reason" data-test="batch-pick-reason">
        {{ t('orders.batch_pick_over_free', { batches: overBatchNumbers }) }}
      </p>
      <button
        type="button"
        class="btn btn-secondary"
        data-test="batch-pick-cancel"
        @click="emit('close')"
      >
        {{ t('btn.cancel') }}
      </button>
      <button type="button" class="btn btn-secondary" data-test="batch-pick-auto" @click="onAuto">
        {{ t('orders.batch_pick_btn_auto') }}
      </button>
      <button
        type="button"
        class="btn btn-primary"
        :disabled="blocked"
        data-test="batch-pick-apply"
        @click="onApply"
      >
        {{ t('orders.batch_pick_btn_apply') }}
      </button>
    </template>
  </AppModal>
</template>
