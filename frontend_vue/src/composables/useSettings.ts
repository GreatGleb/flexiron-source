import { ref, reactive } from 'vue'
import { useI18n } from 'vue-i18n'
import * as settingsService from '@/services/settingsService'
import { errorMessageKey } from '@/services/apiErrorCode'
import type {
  AppSettings,
  Currency,
  Uom,
  UomConversion,
  OrderStatusSetting,
  UserProfile,
  MailServerSettings,
  MailServerPayload,
} from '@/types/settings'

/**
 * Коды отказа справочников, у которых есть своя фраза (слайсы С4 и С5).
 *
 * Код берётся из ПОЛЯ `code` (`errorCode`/`errorMessageKey`), а не из текста исключения:
 * так его кладёт сервер (§2 общих соглашений). Таблица одна на обе вкладки — единицы и
 * валюты сохраняются одним Save (`save()` ниже), и второй такой же разбор на каждой
 * вкладке был бы вторым источником того же правила (Л5).
 *
 * С5 добавил сюда коды проверок тела запроса (категория единицы, связка
 * коэффициент/формула, дубль пары, занятый код, неизвестная валюта, логотип, reorder),
 * а С15 — границы финансовых констант: вкладки те же, второй таблицы рядом не заводится.
 */
const SAVE_ERROR_KEYS: ReadonlyArray<readonly [string, string]> = [
  ['UOM_IN_USE', 'settingsUom.error_uom_in_use'],
  ['CURRENCY_IN_USE', 'settingsFinance.error_currency_in_use'],
  ['CURRENCY_IS_DEFAULT', 'settingsFinance.error_currency_is_default'],
  ['UOM_CATEGORY_UNKNOWN', 'settingsUom.error_uom_category_unknown'],
  ['CONVERSION_FACTOR_REQUIRED', 'settingsUom.error_conversion_factor_required'],
  ['CONVERSION_FORMULA_REQUIRED', 'settingsUom.error_conversion_formula_required'],
  ['CONVERSION_PAIR_TAKEN', 'settingsUom.error_conversion_pair_taken'],
  ['CURRENCY_CODE_TAKEN', 'settingsFinance.error_currency_code_taken'],
  ['DEFAULT_CURRENCY_UNKNOWN', 'settingsFinance.error_default_currency_unknown'],
  ['CONSTANT_OUT_OF_RANGE', 'settingsFinance.error_constant_out_of_range'],
  ['LOGO_URL_NOT_A_URL', 'settingsCompany.error_logo_not_a_url'],
  ['ORDER_STATUS_REORDER_INCOMPLETE', 'settingsStatuses.error_reorder_incomplete'],
]

const defaultSettings: AppSettings = {
  company: { name: '', legalAddress: '', vatCode: '', bankName: '', bankAccount: '' },
  // Пустой почтовый сервер — это «письма отправлять не через что», и BCC-инструмент
  // читает это состояние как запрет на отправку, а не как «наверное, настроено».
  mail: {
    host: '',
    port: 587,
    encryption: 'none',
    username: '',
    passwordSet: false,
    fromEmail: '',
    fromName: '',
  },
  constants: {
    vatRate: 21,
    defaultMargin: 15,
    defaultCurrency: 'EUR',
    defaultDiscountPercent: 0,
    lowMarginPercent: 5,
    weightBasis: 'theoretical',
  },
  // Empty until the server answers: nobody is granted anything by a default that
  // exists only because the settings have not loaded yet.
  orderPermissions: { seeCost: [], manualCost: [], correction: [] },
  currencies: [],
  uoms: [],
  conversions: [],
  orderStatuses: [],
  warehouseMap: null,
  users: [],
  profile: { firstName: '', lastName: '', email: '', phone: '', role: 'owner' },
}

// ─── localStorage cache helpers ──────────────────────────────────────────
const CACHE_VERSION = 6 // bump when data shape changes (e.g., new fields)
const CACHE_KEY = `flexiron_settings_cache_v${CACHE_VERSION}`
const LEGACY_CACHE_KEYS = [
  'flexiron_settings_cache',
  'flexiron_settings_cache_v2',
  'flexiron_settings_cache_v3',
  'flexiron_settings_cache_v4', // до появления warehouseMap
  'flexiron_settings_cache_v5', // до появления почтового сервера
] // old keys to purge
// const CACHE_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours

interface SettingsCache {
  data: AppSettings
  timestamp: number
}

// function loadFromCache(): AppSettings | null {
//   try {
//     const raw = localStorage.getItem(CACHE_KEY)
//     if (!raw) return null
//     const cache: SettingsCache = JSON.parse(raw)
//     const age = Date.now() - cache.timestamp
//     if (age >= CACHE_TTL_MS) {
//       localStorage.removeItem(CACHE_KEY)
//       return null
//     }
//     return cache.data
//   } catch {
//     return null
//   }
// }

function saveToCache(data: AppSettings) {
  try {
    const cache: SettingsCache = { data, timestamp: Date.now() }
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache))
  } catch {
    // storage full or unavailable — ignore
  }
}

// ─── Module-level singleton state ────────────────────────────────────────
const loading = ref(false)
/**
 * Set once the server has answered about the settings, whatever the answer was.
 *
 * Anything that DENIES by default has to know the difference between "the server
 * said no" and "the server has not said anything yet": without it, whatever the
 * settings gate flickers into view a moment after the page renders — which is
 * exactly how the order card's cost columns started appearing late.
 */
const settled = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
const settings = reactive<AppSettings>({ ...defaultSettings })
/**
 * Введённый пароль почты, ждущий сохранения.
 *
 * Живёт ОТДЕЛЬНО от `settings` намеренно: всё, что попадает в стор, попадает и в
 * снимок, и в кэш localStorage. Секрет там не нужен, а тип `MailServerSettings`
 * поля для него не имеет вовсе — положить его туда просто нечем.
 */
const mailPassword = ref('')
/** Snapshot captured after last load/save, used for dirty diffing */
let snapshot: AppSettings | null = null

/** Sections that have been modified since last snapshot */
const dirtySections = reactive(new Set<string>())

function markDirty(section: string) {
  dirtySections.add(section)
}

// function clearDirty() {
//   dirtySections.clear()
// }

/**
 * Версия снимка. Сам `snapshot` — обычная переменная, и вычислимые о его замене
 * не узнают: сравнение с ним читается, но зависимостью не становится.
 *
 * Без версии ломается ровно один сценарий, и он не теоретический: после
 * сохранения `settings.mail = saved` пересчитывает вычислимое СРАЗУ, ещё со
 * старым снимком, оно кеширует «раздел грязный» — и `takeSnapshot()` следом
 * сбросить его уже нечем. Адрес почты после сохранения не возвращался.
 */
const snapshotVersion = ref(0)

function takeSnapshot() {
  snapshot = JSON.parse(JSON.stringify(settings)) as AppSettings
  snapshotVersion.value++
}

/** Deep-diff a simple (non-array) section */
function sectionChanged(key: keyof AppSettings): boolean {
  if (!snapshot) return false
  return JSON.stringify(settings[key]) !== JSON.stringify(snapshot[key])
}

/**
 * Есть ли несохранённые правки в ОДНОМ разделе.
 *
 * То же условие, по которому `save()` решает, слать ли этот раздел на сервер, —
 * и это не совпадение: вопрос «разошёлся ли черновик с сервером» один, и ответ
 * на него должен быть один. Отдельно от `isDirty` понадобилось проверке почты:
 * она обязана знать, разошлась ли ПОЧТА, а не настройки вообще, иначе правка
 * названия компании гасит адрес в чужом разделе.
 *
 * Три зависимости, и все три нужны: `dirtySections` — reactive Set, `settings[key]`
 * читается внутри `sectionChanged`, а замену снимка видно только через
 * `snapshotVersion` — без него вычислимое застревает на «грязно» после сохранения.
 */
function isSectionDirty(key: keyof AppSettings): boolean {
  void snapshotVersion.value
  return dirtySections.has(key as string) || sectionChanged(key)
}

/** Detect added items in a collection (in current but not in original) */
// function findAdded<T extends { id: string }>(
//   original: T[] | undefined,
//   current: T[],
// ): Omit<T, 'id'>[] {
//   if (!original) return current.map(({ id, ...rest }) => rest as unknown as Omit<T, 'id'>)
//   return current
//     .filter((c) => !original.find((o) => o.id === c.id))
//     .map(({ id, ...rest }) => rest as unknown as Omit<T, 'id'>)
// }

/** Detect removed items (in original but not in current) */
function findRemoved<T extends { id: string }>(original: T[] | undefined, current: T[]): string[] {
  if (!original) return []
  return original.filter((o) => !current.find((c) => c.id === o.id)).map((o) => o.id)
}

/** Detect updated items (in both sets, but data differs) */
function findUpdated<T extends { id: string }>(
  original: T[] | undefined,
  current: T[],
): { id: string; data: Partial<T> }[] {
  if (!original) return []
  const result: { id: string; data: Partial<T> }[] = []
  for (const cur of current) {
    const orig = original.find((o) => o.id === cur.id)
    if (!orig) continue
    // Compare each key except id
    const diff: Record<string, unknown> = {}
    for (const key of Object.keys(cur) as (keyof T)[]) {
      if (key === 'id') continue
      if (JSON.stringify(cur[key]) !== JSON.stringify(orig[key])) {
        diff[key as string] = cur[key] as unknown
      }
    }
    if (Object.keys(diff).length > 0) {
      result.push({ id: cur.id, data: diff as Partial<T> })
    }
  }
  return result
}

export function useSettings() {
  const { t } = useI18n()

  /**
   * Тянет все восемь разделов настроек и раскладывает их по стору, каждый СО СВОИМ типом.
   * Возвращает имена упавших разделов.
   *
   * До 2026-08-26 этот кусок existed в двух копиях — в `load()` и в перезагрузке, — и обе
   * клали значения через `(settings as Record<string, unknown>)[key] = value` с параллельным
   * массивом меток. Дыра была с трёх сторон: каст впускал в стор что угодно, из-за чего
   * десяток страховок вида `settings.currencies ?? []` в композаблах был не перестраховкой,
   * а необходимостью; соответствие «i-й запрос — i-я метка» держалось на порядке двух
   * списков и молча разъехалось бы, добавь кто-нибудь запрос без метки; а две копии одного
   * правила расходятся сами — это линза Л5.
   */
  async function fetchAllSections(): Promise<{
    failed: (keyof AppSettings)[]
    anySuccess: boolean
  }> {
    const [
      company,
      constants,
      mail,
      orderPermissions,
      currencies,
      uoms,
      conversions,
      orderStatuses,
      profile,
    ] = await Promise.allSettled([
      settingsService.getCompany(),
      settingsService.getConstants(),
      settingsService.getMailServer(),
      settingsService.getOrderPermissions(),
      settingsService.getCurrencies(),
      settingsService.getUoms(),
      settingsService.getConversions(),
      settingsService.getOrderStatuses(),
      settingsService.getProfile(),
    ])

    const failed: (keyof AppSettings)[] = []
    let anySuccess = false

    function take<K extends keyof AppSettings>(
      key: K,
      result: PromiseSettledResult<AppSettings[K]>,
    ): void {
      if (result.status === 'rejected') {
        failed.push(key)
        console.warn(`[useSettings] Failed to load "${key}"`)
        return
      }
      settings[key] = result.value
      anySuccess = true
    }

    take('company', company)
    take('constants', constants)
    take('mail', mail)
    take('orderPermissions', orderPermissions)
    take('currencies', currencies)
    take('uoms', uoms)
    take('conversions', conversions)
    take('orderStatuses', orderStatuses)
    take('profile', profile)

    return { failed, anySuccess }
  }

  async function load() {
    console.log('[useSettings] load() called — always fetching from API')
    console.log('[useSettings] USE_MOCKS =', import.meta.env.VITE_USE_MOCKS)

    // Always purge localStorage cache to avoid stale data
    const allCacheKeys = [CACHE_KEY, ...LEGACY_CACHE_KEYS]
    for (const key of allCacheKeys) {
      try {
        localStorage.removeItem(key)
      } catch {
        /* ignore */
      }
    }

    // Fetch from API in parallel
    // Use allSettled so one failing endpoint doesn't block the rest.
    loading.value = true
    error.value = null

    const { anySuccess } = await fetchAllSections()

    if (!anySuccess) {
      // All requests failed — don't cache
      error.value = 'Failed to load settings. Backend may be unavailable.'
      // Settled all the same: the answer is "we could not ask", and a card that
      // waits forever for it shows a skeleton forever.
      settled.value = true
      loading.value = false
      return
    }

    const data = { ...settings } as AppSettings
    saveToCache(data)
    takeSnapshot()
    settled.value = true
    loading.value = false
  }

  /** Force re-fetch from API (same as load() but with different error reporting) */
  async function reload() {
    console.log('[useSettings] reload() called — forcing API fetch')
    // Purge localStorage cache
    const allCacheKeys = [CACHE_KEY, ...LEGACY_CACHE_KEYS]
    for (const key of allCacheKeys) {
      try {
        localStorage.removeItem(key)
      } catch {
        /* ignore */
      }
    }

    loading.value = true
    error.value = null

    const { failed } = await fetchAllSections()

    if (failed.length > 0) {
      error.value = `Failed to load: ${failed.join(', ')}. Some settings may be unavailable.`
    }

    const data = { ...settings } as AppSettings
    saveToCache(data)
    takeSnapshot()
    settled.value = true
    loading.value = false
  }

  /**
   * Save only the sections that have been modified.
   * For simple sections (company, constants, profile) → PUT full section data.
   * For collection sections → diff against snapshot and POST/PATCH/DELETE individual items.
   */
  async function save() {
    saving.value = true
    error.value = null
    const promises: Promise<unknown>[] = []

    try {
      // ── Company ──
      if (dirtySections.has('company') || sectionChanged('company')) {
        promises.push(settingsService.saveCompany({ ...settings.company }))
        dirtySections.delete('company')
      }

      // ── Constants ──
      if (dirtySections.has('constants') || sectionChanged('constants')) {
        promises.push(settingsService.saveConstants({ ...settings.constants }))
        dirtySections.delete('constants')
      }

      // ── Mail server ──
      //
      // Пароль не живёт в сторе (его нет в типе) и потому не попадает ни в снимок,
      // ни в кэш: он ждёт отправки здесь и уходит только если его действительно
      // ввели. Пустое поле означает «не менять пароль», а не «стереть».
      if (dirtySections.has('mail') || sectionChanged('mail')) {
        const { passwordSet: _passwordSet, ...editable } = settings.mail
        const payload: MailServerPayload = { ...editable }
        if (mailPassword.value) payload.password = mailPassword.value
        promises.push(
          settingsService.saveMailServer(payload).then((saved) => {
            settings.mail = saved
          }),
        )
        mailPassword.value = ''
        dirtySections.delete('mail')
      }

      // ── Currencies ──
      if (dirtySections.has('currencies') || sectionChanged('currencies')) {
        const removed = findRemoved(snapshot?.currencies, settings.currencies)
        const updated = findUpdated(snapshot?.currencies, settings.currencies)
        // For added items, keep a reference to local items so we can replace IDs
        const localAdded = snapshot
          ? settings.currencies.filter((c) => !snapshot!.currencies.find((o) => o.id === c.id))
          : [...settings.currencies]
        const addedData = localAdded.map(({ id: _id, ...rest }) => rest)

        for (const item of addedData) {
          const p = settingsService.createCurrency(item).then((created) => {
            // Replace the client-generated temp ID with the server-assigned one
            const local = settings.currencies.find((c) => c.code === item.code)
            if (local && created?.id) {
              // Use defineProperty to change id on the reactive object
              const idx = settings.currencies.indexOf(local)
              if (idx !== -1) {
                settings.currencies.splice(idx, 1, created as Currency)
              }
            }
          })
          promises.push(p)
        }
        for (const id of removed) {
          promises.push(settingsService.deleteCurrency(id))
        }
        for (const { id, data } of updated) {
          promises.push(settingsService.updateCurrency(id, data))
        }
        dirtySections.delete('currencies')
      }

      // ── UOMs ──
      if (dirtySections.has('uoms') || sectionChanged('uoms')) {
        const removed = findRemoved(snapshot?.uoms, settings.uoms)
        const localAdded = snapshot
          ? settings.uoms.filter((u) => !snapshot!.uoms.find((o) => o.id === u.id))
          : [...settings.uoms]
        const addedData = localAdded.map(({ id: _id, ...rest }) => rest)

        for (const item of addedData) {
          const p = settingsService.createUom(item).then((created) => {
            const local = settings.uoms.find(
              (u) => u.category === item.category && u.code === item.code,
            )
            if (local && created?.id) {
              const idx = settings.uoms.indexOf(local)
              if (idx !== -1) settings.uoms.splice(idx, 1, created as Uom)
            }
          })
          promises.push(p)
        }
        for (const id of removed) {
          promises.push(settingsService.deleteUom(id))
        }
        dirtySections.delete('uoms')
      }

      // ── Conversions ──
      if (dirtySections.has('conversions') || sectionChanged('conversions')) {
        const removed = findRemoved(snapshot?.conversions, settings.conversions)
        const updated = findUpdated(snapshot?.conversions, settings.conversions)
        const localAdded = snapshot
          ? settings.conversions.filter((c) => !snapshot!.conversions.find((o) => o.id === c.id))
          : [...settings.conversions]
        const addedData = localAdded.map(({ id: _id, ...rest }) => rest)

        for (const item of addedData) {
          const p = settingsService.createConversion(item).then((created) => {
            // Match by fromUomId+toUomId (most reliable for conversions)
            const local = settings.conversions.find(
              (c) => c.fromUomId === item.fromUomId && c.toUomId === item.toUomId,
            )
            if (local && created?.id) {
              const idx = settings.conversions.indexOf(local)
              if (idx !== -1) settings.conversions.splice(idx, 1, created as UomConversion)
            }
          })
          promises.push(p)
        }
        for (const id of removed) {
          promises.push(settingsService.deleteConversion(id))
        }
        for (const { id, data } of updated) {
          promises.push(settingsService.updateConversion(id, data))
        }
        dirtySections.delete('conversions')
      }

      // ── Order Statuses ──
      if (dirtySections.has('orderStatuses') || sectionChanged('orderStatuses')) {
        const removed = findRemoved(snapshot?.orderStatuses, settings.orderStatuses)
        const updated = findUpdated(snapshot?.orderStatuses, settings.orderStatuses)
        const localAdded = snapshot
          ? settings.orderStatuses.filter(
              (s) => !snapshot!.orderStatuses.find((o) => o.id === s.id),
            )
          : [...settings.orderStatuses]
        const addedData = localAdded.map(({ id: _id, ...rest }) => rest)
        // Also check if order changed
        const orderChanged = snapshot?.orderStatuses?.some(
          (o, i) =>
            o.id !== settings.orderStatuses[i]?.id || o.order !== settings.orderStatuses[i]?.order,
        )

        if (removed.length > 0 || orderChanged) {
          // If items were added/removed/reordered, send the full reorder list
          const orderedIds = settings.orderStatuses.map((s) => s.id)
          promises.push(settingsService.moveOrderStatus(orderedIds))
        }

        for (const item of addedData) {
          const p = settingsService.createOrderStatus(item).then((created) => {
            // Match by order (most recently added has highest order)
            const local = snapshot
              ? settings.orderStatuses.find(
                  (s) => !snapshot!.orderStatuses.find((o) => o.id === s.id),
                )
              : null
            if (local && created?.id) {
              const idx = settings.orderStatuses.indexOf(local)
              if (idx !== -1) settings.orderStatuses.splice(idx, 1, created as OrderStatusSetting)
            }
          })
          promises.push(p)
        }
        for (const id of removed) {
          promises.push(settingsService.deleteOrderStatus(id))
        }
        for (const { id, data } of updated) {
          promises.push(settingsService.updateOrderStatus(id, data))
        }
        dirtySections.delete('orderStatuses')
      }

      // ── Profile ──
      if (dirtySections.has('profile') || sectionChanged('profile')) {
        promises.push(settingsService.saveProfile({ ...settings.profile }))
        dirtySections.delete('profile')
      }

      await Promise.all(promises)
      saveToCache({ ...settings })
      takeSnapshot()
    } catch (e) {
      // Названный отказ справочника (единица/валюта занята или валюта — валюта
      // по умолчанию) показывается своей фразой, а не общей ошибкой сохранения.
      const key = errorMessageKey(e, SAVE_ERROR_KEYS, '')
      error.value = key ? t(key) : e instanceof Error ? e.message : 'Failed to save settings'
    } finally {
      saving.value = false
    }
  }

  /** Check if any settings have been modified since last load/save */
  const isDirty = ref(false)
  // Patch each mutation to also update isDirty
  const _updateCompany = (patch: Partial<AppSettings['company']>) => {
    Object.assign(settings.company, patch)
    markDirty('company')
    isDirty.value = true
  }
  const _updateConstants = (patch: Partial<AppSettings['constants']>) => {
    Object.assign(settings.constants, patch)
    markDirty('constants')
    isDirty.value = true
  }
  const _updateMail = (patch: Partial<Omit<MailServerSettings, 'passwordSet'>>) => {
    Object.assign(settings.mail, patch)
    markDirty('mail')
    isDirty.value = true
  }
  /** Ввод пароля. Он не часть стора — только payload сохранения. */
  const _setMailPassword = (value: string) => {
    mailPassword.value = value
    if (value) {
      markDirty('mail')
      isDirty.value = true
    }
  }
  const _addCurrency = (data: Omit<Currency, 'id'>) => {
    const currency: Currency = { ...data, id: `cur-temp-${Date.now()}` }
    settings.currencies.push(currency)
    markDirty('currencies')
    isDirty.value = true
  }
  const _removeCurrency = (id: string) => {
    const idx = settings.currencies.findIndex((c) => c.id === id)
    if (idx !== -1) settings.currencies.splice(idx, 1)
    markDirty('currencies')
    isDirty.value = true
  }
  const _addUom = (data: Omit<Uom, 'id'>) => {
    const uom: Uom = { ...data, id: `uom-temp-${Date.now()}` }
    settings.uoms.push(uom)
    markDirty('uoms')
    isDirty.value = true
  }
  const _removeUom = (id: string) => {
    const idx = settings.uoms.findIndex((u) => u.id === id)
    if (idx !== -1) settings.uoms.splice(idx, 1)
    markDirty('uoms')
    isDirty.value = true
  }
  const _addConversion = (data: Omit<UomConversion, 'id'>) => {
    const conv: UomConversion = { ...data, id: `conv-temp-${Date.now()}` }
    settings.conversions.push(conv)
    markDirty('conversions')
    isDirty.value = true
  }
  const _removeConversion = (id: string) => {
    const idx = settings.conversions.findIndex((c) => c.id === id)
    if (idx !== -1) settings.conversions.splice(idx, 1)
    markDirty('conversions')
    isDirty.value = true
  }
  const _updateConversion = (id: string, patch: Partial<UomConversion>) => {
    const conv = settings.conversions.find((c) => c.id === id)
    if (conv) Object.assign(conv, patch)
    markDirty('conversions')
    isDirty.value = true
  }
  const _addOrderStatus = (data: Omit<OrderStatusSetting, 'id'>) => {
    const status: OrderStatusSetting = { ...data, id: `st-temp-${Date.now()}` }
    settings.orderStatuses.push(status)
    markDirty('orderStatuses')
    isDirty.value = true
  }
  const _removeOrderStatus = (id: string) => {
    const idx = settings.orderStatuses.findIndex((s) => s.id === id)
    if (idx !== -1) settings.orderStatuses.splice(idx, 1)
    markDirty('orderStatuses')
    isDirty.value = true
  }
  const _updateOrderStatus = (id: string, patch: Partial<OrderStatusSetting>) => {
    const st = settings.orderStatuses.find((s) => s.id === id)
    if (st) Object.assign(st, patch)
    markDirty('orderStatuses')
    isDirty.value = true
  }
  const _moveOrderStatus = (fromIdx: number, toIdx: number) => {
    const arr = settings.orderStatuses
    const moved = arr.splice(fromIdx, 1)[0]
    if (!moved) return
    arr.splice(toIdx, 0, moved)
    arr.forEach((s, i) => (s.order = i))
    markDirty('orderStatuses')
    isDirty.value = true
  }
  const _updateProfile = (patch: Partial<UserProfile>) => {
    Object.assign(settings.profile, patch)
    markDirty('profile')
    isDirty.value = true
  }

  /** Discard all changes — reset to the last snapshot */
  function discard() {
    if (snapshot) {
      Object.assign(settings, JSON.parse(JSON.stringify(snapshot)))
      dirtySections.clear()
      mailPassword.value = ''
      isDirty.value = false
    }
  }

  // Patch save to reset dirty state
  const _origSave = save
  async function _save() {
    await _origSave()
    isDirty.value = false
  }

  /**
   * Reset all settings state to defaults and clear all caches.
   * Use this after auth state changes (register/login/logout) to force
   * fresh API calls on the next load().
   */
  function resetState() {
    console.log('[useSettings] resetState() — clearing all cached data')
    // Reset reactive settings to defaults
    Object.assign(settings, JSON.parse(JSON.stringify(defaultSettings)))
    // Clear all localStorage caches
    const allCacheKeys = [CACHE_KEY, ...LEGACY_CACHE_KEYS]
    for (const key of allCacheKeys) {
      try {
        localStorage.removeItem(key)
      } catch {
        /* ignore */
      }
    }
    // Reset state flags
    loading.value = false
    saving.value = false
    error.value = null
    snapshot = null
    dirtySections.clear()
    mailPassword.value = ''
    isDirty.value = false
  }

  return {
    settings,
    loading,
    settled,
    saving,
    error,
    isDirty,
    isSectionDirty,
    load,
    reload,
    save: _save,
    discard,
    resetState,
    updateCompany: _updateCompany,
    updateConstants: _updateConstants,
    updateMail: _updateMail,
    mailPassword,
    setMailPassword: _setMailPassword,
    addCurrency: _addCurrency,
    removeCurrency: _removeCurrency,
    addUom: _addUom,
    removeUom: _removeUom,
    addConversion: _addConversion,
    removeConversion: _removeConversion,
    updateConversion: _updateConversion,
    addOrderStatus: _addOrderStatus,
    removeOrderStatus: _removeOrderStatus,
    updateOrderStatus: _updateOrderStatus,
    moveOrderStatus: _moveOrderStatus,
    updateProfile: _updateProfile,
  }
}
