import { ref, computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useToast } from '@/composables/useToast'
import { useSettings } from '@/composables/useSettings'
import { usePagination } from '@/composables/usePagination'
import {
  createOrder,
  getOrder,
  patchOrder,
  addOrderItem,
  addOrderService,
  addOrderFile,
} from '@/services/ordersService'
import { getClients } from '@/services/clientsService'
import type { Order, OrderDocumentType, OrderItem, OrderService, OrderFile } from '@/types/order'
import type { Client } from '@/types/client'
import type { UploadedFile } from '@/services/uploadsService'
import {
  baseCurrencyOf,
  buildOrderItem,
  buildOrderService,
  pricingSeedFor,
  stockCostFor,
  toPricingLine,
  weightOfLines,
} from '@/services/orderLines'
import { rollupOrder, type VatMode } from '@/domain/orderPricing'
import { suggestedDocumentType } from '@/domain/countries'
import type { LineMeasure } from '@/domain/measure'
import {
  applyLineEdit,
  lineEditErrorKey,
  type LineEditContext,
  type LineEditOp,
  type LineKind,
} from '@/services/orderLineEdits'

export function useOrderCreate() {
  const { t } = useI18n()
  const toast = useToast()
  const { settings } = useSettings()

  const form = ref<{
    clientId: string | null
    documentType: OrderDocumentType
    notes: string | null
    currency: string
  }>({
    clientId: null,
    documentType: 'local',
    notes: null,
    currency: settings.constants.defaultCurrency,
  })

  const errors = ref<{ clientId?: string }>({})
  const saving = ref(false)
  const error = ref<string | null>(null)
  const clients = ref<Client[]>([])
  const loadingClients = ref(false)
  /**
   * A failed load is not an empty directory.
   *
   * Kept apart from `clients` so the page can say which of the two happened: an
   * empty list under a broken request reads as "this company has no clients",
   * and the admin has no way to tell, nor anything to press.
   */
  const clientsError = ref<string | null>(null)
  /** The chosen client, kept whole — the selection has to survive paging away. */
  const selectedClient = ref<Client | null>(null)
  const clientSearch = ref('')
  const clientPagination = usePagination(5)

  // ─── Local order state (for UI rendering before server creation) ────────
  const localOrder = ref<{
    items: OrderItem[]
    services: OrderService[]
    files: OrderFile[]
    totalCost: number
    totalAmount: number
    totalVat: number
    totalWithVat: number
    totalWeight: number
  }>({
    items: [],
    services: [],
    files: [],
    totalCost: 0,
    totalAmount: 0,
    totalVat: 0,
    totalWithVat: 0,
    totalWeight: 0,
  })

  // ─── What will be sent after the order is created ─────────────────────
  //
  // There is no second list. `localOrder` is both the table on screen and the
  // thing that gets saved: a queue kept beside it drifted from it — it was
  // emptied by product, so removing one of two lines of the same product
  // removed both from the queue and the admin got an order that was missing a
  // line they were looking at when they pressed Save.
  //
  // Its one reader is the guard that asks before leaving the page, so it counts
  // everything the reader would lose — not only the lines. A chosen client and a
  // typed note used to leave without a word, while the guard's own comment said
  // nothing typed is worth losing to a mis-click.
  const hasPendingChanges = computed(
    () =>
      localOrder.value.items.length > 0 ||
      localOrder.value.services.length > 0 ||
      localOrder.value.files.length > 0 ||
      form.value.clientId !== null ||
      (form.value.notes ?? '').trim().length > 0,
  )

  // ─── Computed for template convenience ─────────────────────────────────
  const totalAmount = computed(() => localOrder.value.totalAmount)
  const totalWeight = computed(() => localOrder.value.totalWeight)

  // ─── Client loading ────────────────────────────────────────────────────
  //
  // Search and paging belong to the server, the same as on the clients list.
  // Asking for one page of a thousand and filtering it here looked like "load
  // everything": the client at position 1001 was unreachable and indistinguishable
  // from a client that does not exist, and the local filter searched name and
  // e-mail while the server also searches the company code — so the same query
  // found a client on one screen and nothing on this one.
  let clientsInitialized = false

  async function loadClients() {
    // Skeleton on the first load only. The search field lives inside the panel,
    // and `.glass-panel.loading .panel-body` hides it — re-showing it on every
    // keystroke would take the focus with it (pitfall #20).
    if (!clientsInitialized) loadingClients.value = true
    clientsError.value = null
    try {
      const result = await getClients({
        search: clientSearch.value,
        // Every client, active or not: refusing an order for a client somebody
        // marked inactive is a decision for the order rules, not for a picker.
        status: null,
        sortBy: 'name',
        sortDir: 'asc',
        page: clientPagination.page.value,
        pageSize: clientPagination.pageSize.value,
      })
      clients.value = result.items
      clientPagination.total.value = result.total
      clientsInitialized = true
    } catch (e) {
      clientsError.value = String(e)
      clients.value = []
      clientPagination.total.value = 0
    } finally {
      loadingClients.value = false
    }
  }

  // A new query starts from the first page; the page watcher below must not then
  // fire a second identical request — same guard as `useClients`.
  let skipNextPageWatch = false
  watch(clientSearch, () => {
    skipNextPageWatch = clientPagination.page.value !== 1
    clientPagination.page.value = 1
    loadClients()
  })

  watch([clientPagination.page, clientPagination.pageSize], () => {
    if (skipNextPageWatch) {
      skipNextPageWatch = false
      return
    }
    loadClients()
  })

  function selectClient(client: Client) {
    form.value.clientId = client.id
    selectedClient.value = client
    clearError('clientId')

    /**
     * Тип комплекта документов система ПРЕДЛАГАЕТ по стране клиента: Литва —
     * локальный, любая другая — экспорт (ТЗ, Process 2.1 §2).
     *
     * Предложение делается только здесь — в момент выбора клиента, — и потому
     * не вотчером на `form.clientId`: менеджер вправе поменять тип, и вотчер,
     * сработавший на любой последующей правке заказа, затёр бы его выбор.
     *
     * Ветки «у клиента страны нет, поэтому не трогаем» здесь нет: `documentType`
     * уже стоит `'local'` по умолчанию (см. `form` выше), так что не подставить
     * ничего — значит оставить локальный комплект и 21 % НДС заказу, который
     * может быть экспортным. Правило полное, и оно всегда применяется.
     */
    form.value.documentType = suggestedDocumentType(client.country)
  }

  // ─── Validation ────────────────────────────────────────────────────────
  function validate(): boolean {
    errors.value = {}
    if (!form.value.clientId) {
      errors.value.clientId = t('orders.error_no_client')
      return false
    }
    return true
  }

  function clearError(field: 'clientId') {
    if (errors.value[field]) {
      const next = { ...errors.value }
      delete next[field]
      errors.value = next
    }
  }

  // ─── Item handlers (local only) ────────────────────────────────────────
  function addItem(
    data:
      | Array<{
          productId: string
          productName: string
          quantity: number
          unit: string
          unitPrice: number
          unitCost?: number
          /** The warehouse could not cover the whole line — the cost is an estimate. */
          hasShortage?: boolean
          offcutIds?: string[]
          /**
           * Снимок меры строки (Р3) — той же функцией `measureForProduct`, что и
           * у сервера. Модалка его передаёт из тех же полей товара, что видит
           * `mockAddOrderItem`, поэтому вес строки на экране совпадает с весом
           * сохранённой; без снимка строка ведёт себя как раньше (веса нет,
           * пересчёта нет).
           */
          measure?: LineMeasure | null
          /**
           * Единица цены товара (Р1). `null` — цена за единицу строки, то есть
           * нынешнее поведение; иное — снимок `product.priceUomId`, по тому же
           * правилу, что у `mockAddOrderItem`.
           */
          priceUomId?: string | null
        }>
      | {
          productId: string
          productName: string
          quantity: number
          unit: string
          unitPrice: number
          unitCost?: number
          /** The warehouse could not cover the whole line — the cost is an estimate. */
          hasShortage?: boolean
          offcutIds?: string[]
          measure?: LineMeasure | null
          priceUomId?: string | null
        },
  ) {
    const items = Array.isArray(data) ? data : [data]

    const now = Date.now()
    const newItems: OrderItem[] = items.map((item, idx) => {
      // One rule for both sides — see `stockCostFor`. A product the warehouse
      // cannot cost gets no cost at all rather than an invented one, which is
      // also what the server will store when this line is created.
      const { unitCost, costSource } = stockCostFor(item.unitCost ?? null, item.hasShortage)
      return buildOrderItem({
        // A guessed cost is marked as a guess, so reports can tell them apart.
        costSource,
        id: `temp-${now}-${Math.random().toString(36).slice(2, 8)}-${idx}`,
        lineNumber: localOrder.value.items.length + idx + 1,
        productId: item.productId,
        productName: item.productName,
        quantity: item.quantity,
        unit: item.unit,
        unitCost,
        ...pricingSeedFor(unitCost, item.unitPrice),
        // The caption on a warehouse cost — see `baseCurrencyOf`.
        receivedCurrency: baseCurrencyOf(settings),
        // Снимок меры и единица цены едут с локальной строкой — из тех же
        // полей товара, что и у сервера (`measureForProduct`, `priceUomId`).
        // Так вес на странице создания совпадает с весом сохранённого заказа,
        // а не считается нулём до сохранения (задача 10d п. 5).
        measure: item.measure ?? null,
        priceUomId: item.priceUomId ?? null,
      })
    })

    newItems.forEach((line, idx) => {
      const chosen = items[idx]?.offcutIds
      if (chosen && chosen.length > 0) offcutsByLine.value.set(line.id, chosen)
    })

    localOrder.value = {
      ...localOrder.value,
      items: [...localOrder.value.items, ...newItems],
    }
    recalcLocalTotals()
  }

  function removeItem(lineId: string) {
    localOrder.value = {
      ...localOrder.value,
      items: localOrder.value.items.filter((i) => i.id !== lineId),
    }
    recalcLocalTotals()
  }

  // ─── Service handlers (local only) ─────────────────────────────────────
  function addService(
    data:
      | Array<{
          serviceId: string
          serviceName: string
          quantity: number
          price: number
          cost?: number
        }>
      | {
          serviceId: string
          serviceName: string
          quantity: number
          price: number
          cost?: number
        },
  ) {
    const items = Array.isArray(data) ? data : [data]

    const now = Date.now()
    const newServices: OrderService[] = items.map((item, idx) =>
      buildOrderService({
        id: `temp-svc-${now}-${Math.random().toString(36).slice(2, 8)}-${idx}`,
        serviceId: item.serviceId,
        serviceName: item.serviceName,
        quantity: item.quantity,
        unitCost: item.cost ?? 0,
        ...pricingSeedFor(item.cost ?? 0, item.price),
      }),
    )

    localOrder.value = {
      ...localOrder.value,
      services: [...localOrder.value.services, ...newServices],
    }
    recalcLocalTotals()
  }

  function removeService(svcId: string) {
    localOrder.value = {
      ...localOrder.value,
      services: localOrder.value.services.filter((s) => s.id !== svcId),
    }
    recalcLocalTotals()
  }

  // ─── File handlers (local only) ────────────────────────────────────────
  function onFilesUploaded(files: UploadedFile[]) {
    for (const f of files) {
      localOrder.value = {
        ...localOrder.value,
        files: [
          ...localOrder.value.files,
          {
            id: f.fileId,
            name: f.name,
            fileId: f.fileId,
            url: '#',
            size: f.size,
            mime: f.mime,
            uploadedAt: new Date().toISOString(),
          },
        ],
      }
    }
  }

  function removeFile(fileId: string) {
    localOrder.value = {
      ...localOrder.value,
      files: localOrder.value.files.filter((f) => f.fileId !== fileId),
    }
  }

  // ─── Line edits ────────────────────────────────────────────────────────
  //
  // The same function the card runs (`services/orderLineEdits.ts`) over the
  // local line: one rule for what an edit does, whether the order exists on
  // the server or not. A second way to reprice a line here — a price written
  // into a field, a margin computed beside `applyLineEdit` — would drift from
  // the card on the first change and store something the reader did not see.
  //
  // Refusal, not silence: `applyLineEdit` throws before writing anything, so a
  // refused edit leaves the line untouched; the same `lineEditErrorKey` the
  // card uses turns the code into a sentence the reader can act on, and this
  // returns false so the caller can stop.
  //
  // Context — what a line edit cannot read off the line itself. Only the
  // default discount is here, because that is the one field of the order the
  // edits reference (`resetPrice` re-applies it). The ladder (`costTopUp`) and
  // the batch offers (`batchOffers`) belong to a SAVED order — a line here has
  // no server id and the warehouse has never been asked what to give it, so
  // those fields are left out on purpose. That is the same "no word from the
  // warehouse" state a row that has never been to the server is already in,
  // not a second path that quietly answers differently.
  function editLine(lineId: string, kind: LineKind, op: LineEditOp): boolean {
    const line =
      kind === 'item'
        ? localOrder.value.items.find((i) => i.id === lineId)
        : localOrder.value.services.find((s) => s.id === lineId)
    if (!line) return false

    const ctx: LineEditContext = {
      // Умолчание скидки заказа — из настроек, а не из формы: на странице
      // создания собственного поля скидки заказа нет (её задаёт модалка
      // добавления позиции, `settings.constants.defaultDiscountPercent`).
      // Второе число рядом разошлось бы с ним на первой правке.
      defaultDiscountPercent: settings.constants.defaultDiscountPercent,
    }

    try {
      applyLineEdit(line, op, ctx)
    } catch (e) {
      toast.error(t(lineEditErrorKey(e)))
      return false
    }
    recalcLocalTotals()
    return true
  }

  // ─── Local totals ──────────────────────────────────────────────────────
  //
  // Same pricing module as everywhere else: no second VAT rate, no invented
  // weight. The rate follows the document type, because that is what the server
  // does the moment the order is created — `mockCreateOrder` sets
  // `vatMode: documentType === 'export' ? 'export_zero' : 'standard'`. Reading it
  // as standard regardless meant an export order showed 21% here and came back
  // zero-rated: the totals on screen were not the totals being created.
  const vatMode = computed<VatMode>(() =>
    form.value.documentType === 'export' ? 'export_zero' : 'standard',
  )

  function recalcLocalTotals() {
    const lines = [...localOrder.value.items, ...localOrder.value.services].map(toPricingLine)
    const rolled = rollupOrder(lines, vatMode.value, settings.constants.vatRate)
    localOrder.value = {
      ...localOrder.value,
      totalCost: rolled.totalCost,
      totalAmount: rolled.totalNet,
      totalVat: rolled.totalVat,
      totalWithVat: rolled.totalGross,
      // Вес — производное (Р10), и считает его та же `weightOfLines`, что
      // зовёт мок-сервер в `recalcOrder`: строка, добавленная здесь, обязана
      // дать тот же вес, что покажет карточка после сохранения. Строки без
      // меры в сумму не входят, и их счёт берётся из того же вызова.
      totalWeight: weightOfLines(localOrder.value.items).kg,
    }
  }

  // Switching Local ↔ Export changes the rate, so the totals have to be redone —
  // they used to be recomputed only when a line was added or removed.
  watch(vatMode, recalcLocalTotals)

  // ─── Save: create order → patch notes → add items/services/files ────
  //
  // Creating an order is five kinds of request, and the order exists after the
  // first of them. So the whole thing has to be resumable: if a line is refused
  // half-way — and the server refuses lines on purpose, `ZERO_QUANTITY`,
  // `CATALOG_PRODUCT_NOT_FOUND`, a number that is not finite — the order is
  // already on the server. Starting over would create a second one and leave the
  // first half-built, while the admin was told nothing was created at all.
  //
  // What has already landed is remembered here, so pressing Create again finishes
  // the order that exists instead of beginning another.
  const createdOrderId = ref<string | null>(null)
  const notesSaved = ref(false)
  const savedLineIds = ref(new Set<string>())
  /**
   * Куски, выбранные для строки руками, по локальному id строки.
   *
   * Рядом с `savedLineIds` и по той же причине: `OrderItem` такого поля не имеет, а
   * выбор менеджера обязан дожить до `addOrderItem`. Ключ — тот же локальный id, что
   * и у таблицы на экране, поэтому две строки одного товара не путаются, а запись
   * удалённой строки просто перестаёт спрашиваться.
   */
  const offcutsByLine = ref(new Map<string, string[]>())

  /** True once the order exists on the server — the next Save resumes it. */
  const isPartiallySaved = computed(() => createdOrderId.value !== null)

  async function handleSave(): Promise<Order | null> {
    if (!validate()) {
      toast.error(t('orders.error_no_client'))
      return null
    }

    saving.value = true
    error.value = null

    try {
      // 1. The order itself — once. On a retry it is already there.
      if (!createdOrderId.value) {
        const created = await createOrder({
          clientId: form.value.clientId!,
          documentType: form.value.documentType,
          currency: form.value.currency,
        })
        createdOrderId.value = created.id
      }
      const orderId = createdOrderId.value

      // 2. Patch notes if provided
      if (form.value.notes && !notesSaved.value) {
        await patchOrder(orderId, { notes: form.value.notes })
        notesSaved.value = true
      }

      // 3. The lines, in the order they are on screen. Each line is sent once,
      //    including two lines of the same product: they are two lines. The local
      //    id is what marks a line as sent — the same id the table is keyed by,
      //    so a duplicate product cannot mark its twin as done.
      for (const item of localOrder.value.items) {
        if (savedLineIds.value.has(item.id)) continue
        await addOrderItem(orderId, {
          productId: item.productId,
          quantity: item.quantity,
          unit: item.unit,
          unitPrice: item.unitPrice,
          // Sent explicitly, as on the card: the server would otherwise apply
          // the new order's default discount and the price would change under
          // the admin between the table they saw and the order they got.
          discountPercent: item.discountPercent,
          // Куски, выбранные руками: FIFO их не найдёт — он строится только из партий.
          offcutIds: offcutsByLine.value.get(item.id),
          // `batchPicks` НЕ отправляется, и это решение, а не пропуск (задача
          // 10е плана этапа 1, п. 5). Выбор партии — операция, которой нужны
          // `orderId`, `lineId` и предложения `GET /warehouse/batches/offers`
          // от склада; у несохранённого заказа нет ни того, ни другого, ни
          // третьего. Писать ветку, которая никогда не выполняется, — это
          // заводить второй путь к тому же полю, который придёт только на
          // карточке (задача 9). Единица же шлётся: она уже выбрана на странице
          // создания и обязана приехать ровно такой, какой была на экране.
        })
        savedLineIds.value.add(item.id)
      }

      // 4. Services, same rule.
      for (const svc of localOrder.value.services) {
        if (savedLineIds.value.has(svc.id)) continue
        await addOrderService(orderId, {
          serviceId: svc.serviceId,
          quantity: svc.quantity,
          price: svc.price,
          discountPercent: svc.discountPercent,
        })
        savedLineIds.value.add(svc.id)
      }

      // 5. Files
      for (const file of localOrder.value.files) {
        if (savedLineIds.value.has(file.id)) continue
        await addOrderFile(orderId, file.fileId)
        savedLineIds.value.add(file.id)
      }

      toast.success(t('orders.toast_created'))
      // Read back rather than returning what `createOrder` answered: that copy
      // predates every line, and on a resumed save there is no such copy at all.
      return await getOrder(orderId)
    } catch (e) {
      error.value = String(e)
      // Two different failures, and telling them apart is the whole point: before
      // the order exists nothing was written, after it exists the admin owns a
      // half-built order and needs to know it is there.
      toast.error(
        createdOrderId.value
          ? t('orders.toast_error_create_partial')
          : t('orders.toast_error_create'),
      )
      return null
    } finally {
      saving.value = false
    }
  }

  return {
    // Form
    form,
    errors,
    saving,
    error,
    settings,
    // Validation
    validate,
    clearError,
    // Clients
    clients,
    loadingClients,
    clientsError,
    clientSearch,
    clientPagination,
    selectedClient,
    selectClient,
    loadClients,
    // Local order state
    localOrder,
    totalAmount,
    totalWeight,
    hasPendingChanges,
    isPartiallySaved,
    // Actions
    addItem,
    removeItem,
    addService,
    removeService,
    onFilesUploaded,
    removeFile,
    editLine,
    handleSave,
  }
}
