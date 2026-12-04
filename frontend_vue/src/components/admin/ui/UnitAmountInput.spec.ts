// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import UnitAmountInput from './UnitAmountInput.vue'

/**
 * Компонент «число + единица» нарочно ничего не знает о пересчётах, и спека
 * сторожит именно это: наружу уходят КОДЫ единиц, а подписи остаются внутри.
 * Перепутать их — значит записать в строку заказа «кг» вместо `uom-kg`, и
 * никакая подпись это потом не починит (тот же дефект, что описан у
 * `orderLineUnit` в `domain/uom.ts`).
 */
const UNITS = ['uom-kg', 'uom-t', 'uom-pcs']
const LABELS = ['кг', 'т', 'шт']

function mountInput(props: Record<string, unknown> = {}) {
  return mount(UnitAmountInput, {
    props: {
      modelValue: '120',
      unit: 'uom-kg',
      units: UNITS,
      unitLabels: LABELS,
      inputClass: 'cell-input',
      inputTest: 'cell-input',
      ...props,
    },
  })
}

describe('UnitAmountInput', () => {
  it('в подписи поля показывает подпись текущей единицы, а не её код', () => {
    const wrapper = mountInput({ unit: 'uom-t' })
    expect(wrapper.find('.custom-select-trigger .curr-val').text()).toBe('т')
  })

  it('клик по варианту отдаёт наружу код единицы, а не подпись', async () => {
    const wrapper = mountInput()
    await wrapper.find('.custom-select-trigger').trigger('click')
    const options = wrapper.findAll('.custom-select-option')
    expect(options.map((option) => option.text())).toEqual(LABELS)

    await options[2]!.trigger('click')
    expect(wrapper.emitted('update:unit')).toEqual([['uom-pcs']])
  })

  it('коммит числа отдаёт текст поля — числом его делает вызывающий', async () => {
    const wrapper = mountInput()
    const input = wrapper.find('input.cell-input')
    expect(input.attributes('data-test')).toBe('cell-input')

    await input.setValue('250.5')
    await input.trigger('change')
    expect(wrapper.emitted('update:modelValue')).toEqual([['250.5']])
  })

  it('одна единица — не выбор: списка нет, подпись показана', () => {
    const wrapper = mountInput({ unit: 'uom-kg', units: ['uom-kg'], unitLabels: ['кг'] })
    expect(wrapper.find('.custom-select-trigger').exists()).toBe(false)
    expect(wrapper.findAll('.custom-select-option')).toHaveLength(0)
    expect(wrapper.find('.input-suffix').text()).toBe('кг')
  })
})
