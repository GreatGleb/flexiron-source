<script setup lang="ts">
import { inject, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import GlassPanel from '@/components/admin/GlassPanel.vue'
import InputGroup from '@/components/admin/ui/InputGroup.vue'
import SvgIcon from '@/components/admin/SvgIcon.vue'
import { useTranslatedField } from '@/composables/useTranslatedData'
import type { AppSettings } from '@/types/settings'

import '@styles/admin/components/_radio.css'

const { t } = useI18n()
const { tf } = useTranslatedField()

const settings = inject<AppSettings>('settings')!
const updateConstants =
  inject<(patch: Partial<AppSettings['constants']>) => void>('updateConstants')!
const removeCurrency = inject<(id: string) => void>('removeCurrency')!
const handleSetDefaultCurrency = inject<(id: string) => void>('handleSetDefaultCurrency')!
const currencyModal = inject<Ref<boolean>>('currencyModal')!
</script>

<template>
  <GlassPanel>
    <div class="settings-form">
      <InputGroup :label="t('settingsFinance.vatRate')">
        <input
          :value="settings.constants.vatRate"
          class="glass-input"
          type="number"
          step="0.1"
          data-test="settings-finance-vat-rate"
          @input="updateConstants({ vatRate: Number(($event.target as HTMLInputElement).value) })"
        />
      </InputGroup>

      <InputGroup :label="t('settingsFinance.defaultMargin')">
        <input
          :value="settings.constants.defaultMargin"
          class="glass-input"
          type="number"
          step="0.1"
          data-test="settings-finance-default-margin"
          @input="
            updateConstants({ defaultMargin: Number(($event.target as HTMLInputElement).value) })
          "
        />
      </InputGroup>

      <InputGroup :label="t('settingsFinance.defaultDiscount')">
        <input
          :value="settings.constants.defaultDiscountPercent"
          class="glass-input"
          type="number"
          step="0.1"
          data-test="settings-finance-default-discount"
          @input="
            updateConstants({
              defaultDiscountPercent: Number(($event.target as HTMLInputElement).value),
            })
          "
        />
      </InputGroup>

      <!-- `min` здесь НЕ ставится, и это осознанно. У порога маржи нет
           назначенной владельцем нижней границы — в серверном словаре
           `CONSTANT_BOUNDS` этой константы нет вовсе. `min="0"` был бы подсказкой
           браузеру о запрете, которого нет в продукте: отрицательный порог
           законен, и форма, помечающая его негодным, врала бы о сервере. -->
      <InputGroup :label="t('settingsFinance.lowMarginPercent')">
        <input
          :value="settings.constants.lowMarginPercent"
          class="glass-input"
          type="number"
          step="0.1"
          data-test="settings-finance-low-margin-percent"
          @input="
            updateConstants({
              lowMarginPercent: Number(($event.target as HTMLInputElement).value),
            })
          "
        />
      </InputGroup>

      <InputGroup :label="t('settingsFinance.weightBasis')">
        <div class="weight-basis-group" data-test="settings-finance-weight-basis">
          <label class="radio-label" data-test="settings-finance-weight-basis-theoretical">
            <input
              type="radio"
              class="radio-input"
              name="weight-basis"
              value="theoretical"
              :checked="settings.constants.weightBasis === 'theoretical'"
              @change="updateConstants({ weightBasis: 'theoretical' })"
            />
            <span class="radio-custom"></span>
            <span class="weight-basis-label">{{
              t('settingsFinance.weightBasisTheoretical')
            }}</span>
          </label>
          <label class="radio-label" data-test="settings-finance-weight-basis-actual">
            <input
              type="radio"
              class="radio-input"
              name="weight-basis"
              value="actual"
              :checked="settings.constants.weightBasis === 'actual'"
              @change="updateConstants({ weightBasis: 'actual' })"
            />
            <span class="radio-custom"></span>
            <span class="weight-basis-label">{{ t('settingsFinance.weightBasisActual') }}</span>
          </label>
        </div>
      </InputGroup>
    </div>

    <div class="currency-section">
      <div class="currency-table-header">
        <h3>{{ t('settingsFinance.currencies') }}</h3>
        <button
          class="btn btn-secondary"
          data-test="settings-finance-add-currency"
          @click="currencyModal = true"
        >
          <SvgIcon name="plus-add" width="14" height="14" />
          {{ t('settingsFinance.add_currency') }}
        </button>
      </div>

      <div v-if="settings.currencies.length" class="data-table-wrapper">
        <table class="data-table" data-test="settings-finance-currencies-table">
          <thead>
            <tr>
              <th>{{ t('settingsFinance.currency_code') }}</th>
              <th>{{ t('settingsFinance.currency_name') }}</th>
              <th>{{ t('settingsFinance.is_default') }}</th>
              <th class="text-right"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="cur in settings.currencies" :key="cur.id">
              <td>
                <strong>{{ cur.code }}</strong>
              </td>
              <td>{{ tf(cur.name) }}</td>
              <td>
                <label class="radio-label">
                  <input
                    type="radio"
                    class="radio-input"
                    name="default-currency"
                    :checked="cur.isDefault"
                    @change="handleSetDefaultCurrency(cur.id)"
                  />
                  <span class="radio-custom"></span>
                </label>
              </td>
              <td class="text-right">
                <button
                  v-tooltip="t('btn.delete')"
                  class="action-icon-btn"
                  :class="{ 'action-danger': !cur.isDefault, 'action-disabled': cur.isDefault }"
                  data-test="settings-finance-currency-delete"
                  :disabled="cur.isDefault"
                  @click="removeCurrency(cur.id)"
                >
                  <SvgIcon name="x-close" width="14" height="14" />
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <div v-else class="currency-empty">
        {{ t('settingsFinance.add_currency') }}
      </div>
    </div>
  </GlassPanel>
</template>

<style scoped>
.settings-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
  max-width: 480px;
  margin-bottom: 32px;
}

.currency-section {
  margin-top: 32px;
}

.currency-table-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.currency-table-header h3 {
  font-size: 1rem;
  font-weight: 600;
  margin: 0;
  color: rgba(255, 255, 255, 0.75);
}

.currency-empty {
  padding: 24px;
  text-align: center;
  color: var(--text-muted, #6b7280);
  font-size: 0.875rem;
}

/* Основание веса — две радиокнопки в одну строку. Использует
   `.radio-label`/`.radio-input`/`.radio-custom` из `_radio.css`
   (питфолл #14: нативный `<select>` на этой вкладке не появляется). */
.weight-basis-group {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  align-items: center;
}
.weight-basis-label {
  margin-left: 6px;
  font-size: 0.9rem;
  color: rgba(255, 255, 255, 0.8);
}

/* ─── Input text color — pure white override ─── */
.glass-input {
  color: #ffffff;
}
.glass-input::placeholder {
  color: rgba(255, 255, 255, 0.35);
}

/* Custom radio for dark theme */
.radio-label {
  display: inline-flex;
  align-items: center;
  cursor: pointer;
}

/* ─── Table cell padding — more breathing room ─── */
.data-table td {
  padding: 12px 16px;
  vertical-align: middle;
}

.data-table td:last-child {
  padding-right: 8px;
  width: 48px;
}

.data-table th {
  padding: 10px 16px;
}

.data-table th:last-child {
  padding-right: 8px;
  width: 48px;
}

/* ─── Bright, readable table cell text ─── */
.data-table td:first-child strong {
  color: #ffffff;
  font-weight: 600;
}

.data-table td:nth-child(2) {
  color: rgba(255, 255, 255, 0.8);
}

.text-right {
  text-align: right;
}

/* Disabled action icon button — muted, non-interactive */
.action-icon-btn.action-disabled {
  opacity: 0.25;
  cursor: not-allowed;
  pointer-events: none;
  border-color: transparent;
  background: transparent;
}
</style>
