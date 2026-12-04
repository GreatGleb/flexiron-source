<script setup lang="ts">
/**
 * A number and the unit it is counted in, side by side.
 *
 * Deliberately dumb: it does not know what a unit conversion is, what the
 * catalogue holds, or what language the page is in. The caller passes the units
 * this line may take and their labels, and gets back the text typed and the unit
 * picked. A second list of units or a conversion formula here would be a second
 * answer to a question `domain/measure` already answers.
 *
 * Built from `SuffixSelect`, never a native `<select>` — one control on a page,
 * no mix (pitfall #14). The wrapper carries `.input-with-suffix` because that is
 * how `SuffixSelect` tells a click on this unit from a click on the currency
 * picker three columns away; the box itself is undone in `_input-suffix.css`,
 * where a 41px field would set the height of every row of the table.
 */
import { computed, nextTick } from 'vue'
import SuffixSelect from './SuffixSelect.vue'

import '@styles/admin/components/_input-suffix.css'

const props = withDefaults(
  defineProps<{
    /** What the field shows — the text the caller wants in it. */
    modelValue: string
    /** The line's unit: an entry of `units`, not a label. */
    unit: string
    /** Codes this line may be expressed in. */
    units: string[]
    /** Labels, the same length and order as `units`. */
    unitLabels: string[]
    step?: string
    inputClass?: string
    inputTest?: string
    triggerTest?: string
    optionTest?: string
  }>(),
  // `inputTest` / `triggerTest` / `optionTest` are optional because a caller
  // that passes no `data-test` is legitimate — the create page's table does not
  // need them. Declared here rather than left to the type, because `npm run lint`
  // runs with `--max-warnings=0` and `vue/require-default-prop` would otherwise
  // fail the gate over three props that are meant to be absent.
  {
    step: '0.001',
    inputClass: '',
    inputTest: undefined,
    triggerTest: undefined,
    optionTest: undefined,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: string): void
  (e: 'update:unit', value: string): void
}>()

/** One unit is not a choice — the suffix states it and nothing else. */
const hasChoice = computed(() => props.units.length > 1)

/** What the field says the line is counted in. */
const currentLabel = computed(() => {
  const index = props.units.indexOf(props.unit)
  return index >= 0 ? (props.unitLabels[index] ?? props.unit) : props.unit
})

/**
 * The typed text goes up as it is; the number is not parsed here, because
 * whether "0" or "1,5" is an edit or a mistake is the line's rule, not a text
 * field's. What the field then shows is the caller's answer: when `modelValue`
 * did not move, the edit was refused or meant nothing, and a field left showing
 * the refused number is what makes an admin believe it landed.
 */
function onTyped(event: Event) {
  const el = event.target as HTMLInputElement
  // Saying what the caller already holds is not an edit. Without this the field
  // putting itself back — the reset below — would be reported as a second,
  // opposite edit, and the caller would hear an answer to a question it never
  // asked. Measured: the spec saw `['250.5'], ['120']` for one keystroke and a
  // Tab, because the reset is a value assignment the DOM reports as a change.
  if (el.value === props.modelValue) return
  emit('update:modelValue', el.value)
  void nextTick(() => {
    if (el.value !== props.modelValue) el.value = props.modelValue
  })
}

function onUnitPick(value: string) {
  emit('update:unit', value)
}
</script>

<template>
  <span class="input-with-suffix unit-amount">
    <input
      type="number"
      :class="inputClass"
      :step="step"
      :value="modelValue"
      :data-test="inputTest"
      @change="onTyped"
      @keyup.enter="onTyped"
    />
    <SuffixSelect
      v-if="hasChoice"
      :model-value="unit"
      :options="units"
      :option-labels="unitLabels"
      :display-value="currentLabel"
      :trigger-test="triggerTest"
      :option-test="optionTest"
      option-attr="unit"
      @update:model-value="onUnitPick"
    />
    <span v-else class="input-suffix static-suffix" :data-test="triggerTest">{{
      currentLabel
    }}</span>
  </span>
</template>
