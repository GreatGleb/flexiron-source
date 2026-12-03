import { mockGetAnalyticsPage } from './analytics'
import {
  mockGetNotifications,
  mockGetUnreadCount,
  mockMarkAsRead,
  mockMarkAllAsRead,
} from './notifications'
import type { NotificationFilters } from '@/types/notifications'
import {
  mockGetStockOverview,
  mockGetStockItem,
  mockGetBatches,
  mockGetBatch,
  mockGetBatchOffers,
  mockCreateBatch,
  mockPatchBatch,
  mockDeleteBatch,
  mockGetOffcuts,
  mockGetOffcutOffers,
  mockGetOffcut,
  mockCreateOffcut,
  mockPatchOffcut,
  mockDeleteOffcut,
  mockGetMovements,
  mockGetMovement,
  mockCreateMovement,
  mockDeleteMovement,
  mockExecuteCutting,
  mockGetDeficitList,
  mockGetDeficitItem,
  mockCreateDeficitItem,
  mockPatchDeficitItem,
  mockPatchStockItem,
  mockDeleteDeficitItem,
  mockGetStockAudit,
  mockDeleteStockAuditEntry,
  mockGetBatchAudit,
  mockDeleteBatchAuditEntry,
  mockGetOffcutAudit,
  mockDeleteOffcutAuditEntry,
  mockGetMovementAudit,
  mockDeleteMovementAuditEntry,
  mockGetDeficitAudit,
  mockDeleteDeficitAuditEntry,
  mockExportWarehouseCsv,
  mockGetBatchAggregates,
  mockGetBatchActiveSales,
  mockCalculateFifoCost,
} from './warehouse'
import {
  mockGetCategories,
  mockGetCategory,
  mockCreateCategory,
  mockPatchCategory,
  mockDeleteCategory,
  mockPutCategoryFields,
} from './categories'
import type { CategoryFilters, CategoryField } from '@/types/category'
import {
  mockGetProducts,
  mockGetProduct,
  mockCreateProduct,
  mockPatchProduct,
  mockDeleteProduct,
  mockDeleteProductAuditEntry,
  STORE as PRODUCTS_STORE,
} from './products'
import type { ProductFilters } from '@/types/product'
import {
  mockGetServices,
  mockGetService,
  mockCreateService,
  mockPatchService,
  mockDeleteService,
} from './services'
import type { ServiceFilters } from '@/types/service'
import {
  mockGetSuppliers,
  mockGetSupplier,
  mockPatchSupplier,
  mockUpdateSupplierStatus,
  mockDeleteAuditEntry,
  mockCreateSupplier,
  mockExportSuppliersCsv,
  MOCK_SUPPLIERS,
} from './suppliers'
import {
  mockGetClients,
  mockGetClient,
  mockCreateClient,
  mockPatchClient,
  mockDeleteClient,
  mockGetClientAudit,
  mockDeleteClientAuditEntry,
  mockAddClientInteraction,
  mockDeleteClientInteraction,
} from './clients'
import {
  mockGetBccCategories,
  mockGetBccRecipients,
  mockGetBccHistory,
  mockSendBccRequest,
  mockLogBccRequest,
  mockAcceptResponse,
  mockMarkNoResponse,
} from './bcc'
import {
  mockGetFieldLibrary,
  mockGetSections,
  mockSaveSections,
  mockSaveFieldLibrary,
  mockGetPermissions,
  mockSavePermissions,
  mockCreateField,
  mockUpdateField,
  mockDeleteField,
  mockCreateSection,
  mockUpdateSection,
  mockDeleteSection,
} from './config'
import {
  mockGetCompany,
  mockPatchCompany,
  mockGetConstants,
  mockGetOrderPermissions,
  mockPatchConstants,
  mockGetCurrencies,
  mockCreateCurrency,
  mockUpdateCurrency,
  mockDeleteCurrency,
  mockGetUoms,
  mockCreateUom,
  mockUpdateUom,
  mockDeleteUom,
  mockGetConversions,
  mockCreateConversion,
  mockUpdateConversion,
  mockDeleteConversion,
  mockGetOrderStatuses,
  mockCreateOrderStatus,
  mockUpdateOrderStatus,
  mockMoveOrderStatus,
  mockDeleteOrderStatus,
  mockGetProfile,
  mockPatchProfile,
  mockGetMail,
  mockPatchMail,
  mockSendMailTest,
  mockGetWarehouseMap,
  mockSaveWarehouseMap,
  mockDeleteWarehouseMap,
} from './settings'
import {
  mockGetOrders,
  mockGetSalesCrmStats,
  mockGetOrder,
  mockCreateOrder,
  mockPatchOrder,
  mockPatchOrderStatus,
  mockPlanOrderShipment,
  mockPlanStatusTransition,
  mockDeleteOrder,
  mockAddOrderItem,
  mockUpdateOrderItem,
  mockDeleteOrderItem,
  mockAddOrderService,
  mockUpdateOrderService,
  mockDeleteOrderService,
  mockDeleteOrderAuditEntry,
  mockAddOrderFile,
  mockRemoveOrderFile,
  mockAllocateOrderTotal,
  mockSplitOrderItem,
  mockCorrectOrderLine,
  mockGetShipments,
  mockCreateShipment,
  mockCancelShipment,
  mockGetReturns,
  mockPlanReturn,
  mockCreateReturn,
  mockReserveOrder,
  mockGetReservations,
  mockGetOrderPayments,
  mockAddOrderPayment,
  mockDeleteOrderPayment,
  mockGetInvoices,
  mockGetClientInvoiceSummary,
  mockCreateInvoice,
} from './orders'
import type { SupplierFilters, SupplierCardData } from '@/types/supplier'
import type { ClientFormData } from '@/types/client'
import type { PaginationParams } from '@/types/api'
import type { OrderFilters } from '@/types/order'
import {
  mockGetPayments,
  mockGetPayment,
  mockPatchPayment,
  mockGetArchive,
  mockGetReceivables,
} from './finance'
import { mockGetAuditFeed, mockGetAuditFeedUsers } from './auditFeed'
import type { AuditFeedFilters } from '@/types/audit'
import { ApiRequestError } from '@/types/api'

/**
 * How many mock answers are still on their way.
 *
 * Every mock response goes through `delay`, so this is the one place that knows
 * whether the "server" is done. E2E needs that number: under mocks there is no
 * network request at all — an answer is a `setTimeout` — so Playwright's
 * `networkidle` reports quiet while the data is still pending, and a test that
 * waits for it reads a page that has rendered nothing yet.
 *
 * Published on `window` rather than exported, because the reader is the test
 * runner in another process. Nothing in the app may branch on it.
 */
let pendingMockRequests = 0
/**
 * Сколько запросов мок принял ЗА ВСЁ ВРЕМЯ — монотонно, не убывает.
 *
 * Без этого числа запрос, успевший начаться и закончиться между двумя опросами
 * хелпера, невидим: `__mockPending` в оба момента ноль, и ожидание уходит по ветке
 * «страница ничего не спрашивала» — то есть возвращается ДО данных, которые уже
 * пришли. Ноль здесь значит «ещё ничего не спрашивали», и только он.
 */
let totalMockRequests = 0

function publishPending() {
  const w = globalThis as unknown as { __mockPending?: number; __mockCalls?: number }
  w.__mockPending = pendingMockRequests
  w.__mockCalls = totalMockRequests
}
publishPending()

/**
 * Считает ЗАПРОС, а не ответ, и делает это на границе диспетчера.
 *
 * Раньше счёт вёлся в `delay()`, то есть только по успешным ответам: обработчик,
 * бросивший ошибку до задержки (`BATCH_NOT_FOUND` и вся семья «не найдено»), для
 * ожидания не существовал вовсе — страница, спросившая и получившая отказ, выглядела
 * как страница, которая ничего не спрашивала.
 */
/**
 * Крючок «сервер требует подпись» — им и становится достижимой ветка 401 под моками.
 *
 * Почему флагом, а не по умолчанию: под моками админка доступна БЕЗ входа намеренно —
 * охранник роутера выходит первой строкой (`router/index.ts`, `if (USE_MOCKS) return`),
 * и отказывай мок неподписанным запросам всегда, демо перестало бы работать целиком,
 * а с ним и весь браузерный набор.
 *
 * Почему флаг залипающий, а не одноразовый: питфолл #65 — сбой в моке это СОСТОЯНИЕ, а не
 * мгновение. Композаблы уровня модуля синглтоны, колокольчик спрашивает моки на каждой
 * админской странице, и одноразовый флаг достался бы тому, кто дошёл первым, — а кто
 * дойдёт первым, тест назвать не может. Снимает флаг тест, сам он не стирается.
 *
 * Почему `ApiRequestError`, а не голый `Error`: мок обязан быть неотличим от сервера
 * (линза Л4). Настоящий 401 приходит с кодом `UNAUTHORIZED` (`core/exceptions.py:30-34`),
 * и клиент читает его из `code`, а не из текста.
 *
 * Заголовки сюда доходят с тех пор, как `api.ts` собирает подпись и для мок-ветки тоже.
 * До этого проверять было нечего — отсюда и «путь 401 под моками недостижим».
 */
function authRequiredByFlag(): boolean {
  try {
    return localStorage.getItem('test_mock_require_auth') === 'true'
  } catch {
    return false
  }
}

function assertAuthorized(headers?: Record<string, string>): void {
  // Сторож как у `readValue` в `services/authToken.ts` — `try/catch` вокруг самого обращения,
  // а не только проверка на `undefined`: браузер умеет БРОСАТЬ на localStorage в приватном
  // режиме и при запрещённых данных сайта, и тогда проверка на `undefined` упала бы сама.
  // Найдено скептиком как несимметричность; за ней тот же недосмотр, что был у getStoredCsrf.
  if (!authRequiredByFlag()) return

  // Настоящий эндпоинт отвергает по ТРЁМ поводам (`backend/app/core/uploads/action.py:38-59`):
  // нет заголовка; не тот scheme или пустой токен; токен негодный или просроченный. Мок
  // воспроизводит первые два. Третий ему недоступен по построению: чтобы отличить негодный
  // токен от годного, нужно его расшифровать, а подписывателя и хранилища сессий у мока нет.
  // Это названная граница, а не недоделка: заводить их значило бы писать в моке половину
  // сервера.
  const raw = headers?.Authorization
  if (!raw) {
    throw new ApiRequestError({
      status: 401,
      message: 'Mock: missing Authorization header',
      code: 'UNAUTHORIZED',
    })
  }
  const scheme = raw.slice(0, raw.indexOf(' ') === -1 ? raw.length : raw.indexOf(' '))
  const token = raw.slice(scheme.length + 1)
  if (scheme.toLowerCase() !== 'bearer' || token === '') {
    throw new ApiRequestError({
      status: 401,
      message: 'Mock: invalid Authorization header',
      code: 'UNAUTHORIZED',
    })
  }
}

async function dispatch<T>(run: () => Promise<T>): Promise<T> {
  pendingMockRequests += 1
  totalMockRequests += 1
  publishPending()
  try {
    return await run()
  } finally {
    pendingMockRequests -= 1
    publishPending()
  }
}

function delay<T>(data: T, ms = 300): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(data), ms))
}

// ─── Idempotency cache: (path + Idempotency-Key) → cached response, 24h (П46) ───
const idempotencyCache = new Map<string, { result: unknown; storedAt: number }>()

function withIdempotency<T>(
  path: string,
  headers: Record<string, string> | undefined,
  fn: () => T,
): T {
  const key = headers?.['Idempotency-Key'] ?? headers?.['idempotency-key']
  if (!key) return fn()
  const cached = idempotencyCache.get(`${path}\u0000${key}`)
  if (cached && Date.now() - cached.storedAt < 86400000) return cached.result as T // 24h
  const result = fn()
  idempotencyCache.set(`${path}\u0000${key}`, { result, storedAt: Date.now() })
  return result
}

// ─── Uploads (in-memory registry) ───
let uploadSeq = 1
interface UploadedFileMeta {
  fileId: string
  name: string
  size: number
  mime: string
  url: string
  uploadedAt: string
}
const uploadedFiles = new Map<string, UploadedFileMeta>()

// ─── Finance ───
function parseFinanceListParams(params?: Record<string, string>) {
  return {
    search: params?.search ?? '',
    status: params?.status ?? 'all',
    page: Number(params?.page ?? 1),
    pageSize: Number(params?.pageSize ?? 25),
  }
}

/**
 * Три кода отказа смены пароля — один источник и для мока, и для пробы.
 *
 * Коды жили литералами в двух местах: здесь (в ветках отказа) и в
 * `settings-refusals.spec.ts`. Дрейф между копиями ловился поведением, но «взят из
 * продукта» про спеку было неправдой — она держала свою копию. Теперь коды бросаются
 * отсюда, отсюда же импортируются в пробу, и та сверяет множество ключей этой таблицы
 * с драйверами — тем же приёмом, что и `SETTINGS_REFUSAL_CODES` в `mocks/settings.ts`.
 */
export const MOCK_PASSWORD_CODES = {
  wrongCurrent: 'PASSWORD_WRONG_CURRENT',
  tooShort: 'PASSWORD_TOO_SHORT',
  confirmMismatch: 'PASSWORD_CONFIRM_MISMATCH',
} as const

// ─── Demo user password (settings → profile) ───
/**
 * Пароль демо-пользователя, который «сервер» мока помнит между запросами.
 *
 * Демо-вход пароль не проверяет вовсе, поэтому значения у него не было ни
 * одного, а смена пароля отвечала `delay(undefined)` и тела не смотрела — ни
 * один из трёх путей отказа (С7) в мок-режиме не воспроизводился. Значение
 * объявлено, чтобы демо-пользователь мог его знать: сменить пароль можно,
 * только отправив текущий.
 */
const MOCK_DEMO_PASSWORD = 'demo-password'
let demoUserPassword = MOCK_DEMO_PASSWORD

// ─── GET ───
async function getMockRoute<T>(
  path: string,
  params?: Record<string, string>,
  _headers?: Record<string, string>,
): Promise<T> {
  // ── Auth: get current user (validate session) ──
  if (path === '/api/auth/me') {
    const user = getStoredMockUser()
    // 401 `UNAUTHORIZED` — код ядра (`backend/app/core/exceptions.py:30-34`, §2 соглашений).
    // Текст сохранён дословно: ветки, читающие `e.message`, продолжают работать.
    if (!user) {
      throw new ApiRequestError({
        status: 401,
        message: 'Not authenticated',
        code: 'UNAUTHORIZED',
      })
    }
    return delay(user as T)
  }

  // ── Auth: magic link verification (returns email) ──
  if (path === '/api/auth/link') {
    const token = params?.token
    // `MISSING_TOKEN` объявлен не ядром, а самим эндпоинтом, и отдаётся с 401
    // (`backend/app/modules/auth/features/me/action.py:44-47`; `api/auth.md:46`).
    if (!token) {
      throw new ApiRequestError({
        status: 401,
        message: 'MISSING_TOKEN',
        code: 'MISSING_TOKEN',
      })
    }
    // Accept any non-empty token in mock mode — return MagicLinkVerifyResponse format
    return delay({ email: 'director@metalltorg.com' } as T)
  }

  const analyticsMatch = path.match(/^\/api\/analytics\/(.+)$/)
  if (analyticsMatch) {
    return delay(mockGetAnalyticsPage(analyticsMatch[1] as string) as T)
  }

  if (path === '/api/suppliers/export.csv') {
    const filters: SupplierFilters = {
      search: params?.search ?? '',
      status: (params?.status ?? 'all') as SupplierFilters['status'],
      categories: params?.categories ? params.categories.split(',') : [],
      rating: Number(params?.rating ?? 0),
    }
    return delay(mockExportSuppliersCsv(filters) as T)
  }

  if (path === '/api/suppliers/list') {
    // Return suppliers that match the IDs used in batch mock data (sup-XXX format)
    const suppliers = MOCK_SUPPLIERS.map((s) => ({
      id: `sup-${String(s.id).padStart(3, '0')}`,
      company: s.company.en,
    }))
    return delay(suppliers as T)
  }

  if (path === '/api/suppliers') {
    const filters: SupplierFilters = {
      search: params?.search ?? '',
      status: (params?.status ?? 'all') as SupplierFilters['status'],
      categories: params?.categories ? params.categories.split(',') : [],
      rating: Number(params?.rating ?? 0),
    }
    const pagination: PaginationParams = {
      page: Number(params?.page ?? 1),
      pageSize: Number(params?.pageSize ?? 25),
    }
    return delay(mockGetSuppliers(filters, pagination) as T)
  }

  const supplierCardMatch = path.match(/^\/api\/suppliers\/([^/]+)$/)
  if (supplierCardMatch && !path.includes('/status')) {
    return delay(mockGetSupplier(supplierCardMatch[1] as string) as T)
  }

  if (path === '/api/bcc/categories') return delay(mockGetBccCategories() as T)
  if (path === '/api/bcc/recipients') {
    const productIds = params?.products ? params.products.split(',') : []
    return delay(mockGetBccRecipients(productIds) as T)
  }
  if (path === '/api/bcc/history') {
    const page = Number(params?.page ?? 1)
    const pageSize = Number(params?.pageSize ?? 25)
    return delay(mockGetBccHistory(page, pageSize) as T)
  }
  // ── Notifications ──
  if (path === '/api/notifications') {
    const filters: NotificationFilters = {
      search: params?.search ?? '',
      type: params?.type ?? 'all',
      isRead: params?.isRead ? params.isRead === 'true' : null,
      sortBy: params?.sortBy ?? 'createdAt',
      sortDir: (params?.sortDir ?? 'desc') as 'asc' | 'desc',
    }
    const pagination = {
      page: Number(params?.page ?? 1),
      pageSize: Number(params?.pageSize ?? 25),
    }
    return delay(mockGetNotifications(filters, pagination) as T)
  }
  if (path === '/api/notifications/unread-count') return delay(mockGetUnreadCount() as T)

  // ── Settings granular routes ──
  if (path === '/api/settings/company') return delay(mockGetCompany() as T)
  if (path === '/api/settings/constants') return delay(mockGetConstants() as T)
  if (path === '/api/settings/order-permissions') return delay(mockGetOrderPermissions() as T)
  if (path === '/api/settings/currencies') return delay(mockGetCurrencies() as T)
  if (path === '/api/settings/uoms') return delay(mockGetUoms() as T)
  if (path === '/api/settings/conversions') return delay(mockGetConversions() as T)
  if (path === '/api/settings/order-statuses') return delay(mockGetOrderStatuses() as T)
  if (path === '/api/settings/profile') return delay(mockGetProfile() as T)
  if (path === '/api/settings/mail') return delay(mockGetMail() as T)
  if (path === '/api/settings/warehouse-map') return delay(mockGetWarehouseMap() as T)

  // The audit feed reads the nine logs where they live; it has no store of its own,
  // and deletion goes to the entity's own endpoint — never to a path under /audit-feed.
  if (path === '/api/audit-feed/users') return delay(mockGetAuditFeedUsers() as T)
  if (path === '/api/audit-feed') {
    const filters: AuditFeedFilters = {
      entityType: params?.entityType ?? '',
      user: params?.user ?? '',
      dateFrom: params?.dateFrom ?? '',
      dateTo: params?.dateTo ?? '',
      search: params?.search ?? '',
    }
    return delay(
      mockGetAuditFeed(filters, {
        page: Number(params?.page ?? 1),
        pageSize: Number(params?.pageSize ?? 25),
      }) as T,
    )
  }
  if (path === '/api/config/fields') return delay(mockGetFieldLibrary() as T)
  if (path === '/api/config/sections') return delay(mockGetSections() as T)
  if (path === '/api/config/permissions') return delay(mockGetPermissions() as T)

  if (path === '/api/categories') {
    const filters: CategoryFilters = { search: params?.search ?? '' }
    const page = Number(params?.page ?? 1)
    const pageSize = Number(params?.pageSize ?? 25)
    return delay(mockGetCategories(filters, page, pageSize) as T)
  }
  const categoryCardMatch = path.match(/^\/api\/categories\/([^/]+)$/)
  if (categoryCardMatch) {
    return delay(mockGetCategory(categoryCardMatch[1] as string) as T)
  }

  if (path === '/api/products') {
    const filters: ProductFilters = {
      search: params?.search ?? '',
      categoryIds: params?.categoryIds ? params.categoryIds.split(',') : [],
      sortBy: (params?.sortBy as ProductFilters['sortBy']) ?? null,
      sortDir: (params?.sortDir ?? 'asc') as 'asc' | 'desc',
    }
    const pagination = {
      page: params?.page ? Number(params.page) : 1,
      pageSize: params?.pageSize ? Number(params.pageSize) : 25,
    }
    return delay(mockGetProducts({ ...filters, ...pagination }) as T)
  }

  if (path === '/api/products/list') {
    // Return lightweight product list for dropdowns (id + name only)
    const products = PRODUCTS_STORE.map((p) => ({
      id: p.id,
      name: p.name,
    }))
    return delay(products as T)
  }

  const productCardMatch = path.match(/^\/api\/products\/([^/]+)$/)
  if (productCardMatch) {
    return delay(mockGetProduct(productCardMatch[1] as string) as T)
  }

  if (path === '/api/services') {
    const filters: ServiceFilters = {
      search: params?.search ?? '',
      sortBy: (params?.sortBy ?? 'name') as ServiceFilters['sortBy'],
      sortDir: (params?.sortDir ?? 'asc') as 'asc' | 'desc',
    }
    const pagination = {
      page: params?.page ? Number(params.page) : 1,
      pageSize: params?.pageSize ? Number(params.pageSize) : 25,
    }
    return delay(mockGetServices(filters, pagination) as T)
  }

  const serviceCardMatch = path.match(/^\/api\/services\/([^/]+)$/)
  if (serviceCardMatch) {
    return delay(mockGetService(serviceCardMatch[1] as string) as T)
  }

  // ── Clients ──
  if (path === '/api/clients' || path === '/api/clients/translated') {
    const search = params?.search ?? ''
    const status = params?.status ?? ''
    const sortBy = params?.sortBy ?? ''
    const sortDir = params?.sortDir ?? 'asc'
    let filtered = mockGetClients()
    if (search) {
      const q = search.toLowerCase()
      filtered = filtered.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.companyCode.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q),
      )
    }
    if (status) {
      filtered = filtered.filter((c) => c.status === status)
    }
    // Sort
    if (sortBy) {
      filtered.sort((a, b) => {
        let cmp = 0
        if (sortBy === 'name') cmp = a.name.localeCompare(b.name)
        else if (sortBy === 'email') cmp = a.email.localeCompare(b.email)
        else if (sortBy === 'status') cmp = a.status.localeCompare(b.status)
        // Asked for by the dashboard: "the five newest clients" is a sort the
        // server owns. Picking the newest out of the first page instead means
        // picking them out of whichever clients happened to be on it.
        else if (sortBy === 'createdAt') cmp = a.createdAt.localeCompare(b.createdAt)
        return sortDir === 'desc' ? -cmp : cmp
      })
    }
    const page = Number(params?.page ?? 1)
    const pageSize = Number(params?.pageSize ?? 25)
    const start = (page - 1) * pageSize
    const items = filtered.slice(start, start + pageSize)
    return delay({
      items,
      total: filtered.length,
      page,
      pageSize,
      totalPages: Math.ceil(filtered.length / pageSize),
    } as T)
  }

  const clientCardMatch = path.match(/^\/api\/clients\/([^/]+)$/)
  if (clientCardMatch) {
    const client = mockGetClient(clientCardMatch[1] as string)
    if (!client) {
      throw new ApiRequestError({
        status: 404,
        message: 'CLIENT_NOT_FOUND',
        code: 'CLIENT_NOT_FOUND',
      })
    }
    return delay(client as T)
  }

  const clientAuditMatch = path.match(/^\/api\/clients\/([^/]+)\/audit$/)
  if (clientAuditMatch) {
    return delay(mockGetClientAudit(clientAuditMatch[1] as string) as T)
  }

  // Documents, not orders — answered by the orders store, which is where an
  // invoice lives, and already knowing which of them the client still holds and
  // which of their money names no document at all.
  const clientInvoicesMatch = path.match(/^\/api\/clients\/([^/]+)\/invoices$/)
  if (clientInvoicesMatch) {
    return delay(mockGetClientInvoiceSummary(clientInvoicesMatch[1] as string) as T)
  }

  // ── Sales CRM ──
  // Counted over everything, by the side that holds everything.
  if (path === '/api/sales-crm/stats') {
    return delay(mockGetSalesCrmStats() as T)
  }

  // ── Orders ──
  if (path === '/api/orders' || path === '/api/orders/translated') {
    const filters: OrderFilters = {
      search: params?.search ?? '',
      status: params?.status ?? 'all',
      clientId: params?.clientId ?? null,
      dateFrom: params?.dateFrom ?? '',
      dateTo: params?.dateTo ?? '',
      sortBy: params?.sortBy ?? null,
      sortDir: params?.sortDir ?? 'asc',
    }
    const pagination = {
      page: params?.page ? Number(params.page) : 1,
      pageSize: params?.pageSize ? Number(params.pageSize) : 25,
    }
    return delay(mockGetOrders(filters, pagination) as T)
  }

  // Read-only: what a status change would do to the warehouse, before it does it.
  const statusPlanMatch = path.match(/^\/api\/orders\/([^/]+)\/status-plan$/)
  if (statusPlanMatch) {
    return delay(
      mockPlanStatusTransition(
        statusPlanMatch[1] as string,
        (params?.status ?? 'new') as import('@/types/order').OrderStatus,
      ) as T,
    )
  }

  // What could go on a truck right now, and how much of it.
  const shipPlanMatch = path.match(/^\/api\/orders\/([^/]+)\/ship-plan$/)
  if (shipPlanMatch) {
    return delay(mockPlanOrderShipment(shipPlanMatch[1] as string) as T)
  }

  const orderShipmentsMatch = path.match(/^\/api\/orders\/([^/]+)\/shipments$/)
  if (orderShipmentsMatch) {
    return delay(mockGetShipments(orderShipmentsMatch[1] as string) as T)
  }

  // What can still come back, and what already has. Both before the bare
  // `/api/orders/:id` below — that pattern would swallow them.
  const returnPlanMatch = path.match(/^\/api\/orders\/([^/]+)\/return-plan$/)
  if (returnPlanMatch) {
    return delay(mockPlanReturn(returnPlanMatch[1] as string) as T)
  }

  const orderReturnsMatch = path.match(/^\/api\/orders\/([^/]+)\/returns$/)
  if (orderReturnsMatch) {
    return delay(mockGetReturns(orderReturnsMatch[1] as string) as T)
  }

  const orderPaymentsMatch = path.match(/^\/api\/orders\/([^/]+)\/payments$/)
  if (orderPaymentsMatch) {
    return delay(mockGetOrderPayments(orderPaymentsMatch[1] as string) as T)
  }

  const orderInvoicesMatch = path.match(/^\/api\/orders\/([^/]+)\/invoices$/)
  if (orderInvoicesMatch) {
    return delay(mockGetInvoices(orderInvoicesMatch[1] as string) as T)
  }

  const orderReservationsMatch = path.match(/^\/api\/orders\/([^/]+)\/reservations$/)
  if (orderReservationsMatch) {
    return delay(mockGetReservations({ orderId: orderReservationsMatch[1] as string }) as T)
  }

  const orderCardMatch = path.match(/^\/api\/orders\/([^/]+)$/)
  if (orderCardMatch) {
    return delay(mockGetOrder(orderCardMatch[1] as string) as T)
  }

  // ── Warehouse ──
  if (path === '/api/warehouse/stock') {
    const page = Number(params?.page ?? 1)
    const pageSize = Number(params?.pageSize ?? 25)
    return delay(
      mockGetStockOverview(
        {
          search: params?.search ?? '',
          categoryIds: params?.categoryIds,
          uomId: params?.uomId,
          showDeficitOnly: params?.showDeficitOnly,
          showInStockOnly: params?.showInStockOnly,
          sortBy: params?.sortBy,
          sortDir: params?.sortDir,
        },
        { page, pageSize },
      ) as T,
    )
  }

  // Cost breakdown route must be checked BEFORE the generic stock card match
  const stockCostMatch = path.match(/^\/api\/warehouse\/stock\/([^/]+)\/cost$/)
  if (stockCostMatch) {
    const productId = stockCostMatch[1] as string
    const quantity = params?.quantity ? Number(params.quantity) : 1
    return delay(mockCalculateFifoCost(productId, quantity) as T)
  }

  const stockCardMatch = path.match(/^\/api\/warehouse\/stock\/([^/]+)$/)
  if (stockCardMatch) {
    // Check if this is an audit request
    if (path.endsWith('/audit')) {
      return delay(mockGetStockAudit(stockCardMatch[1] as string) as T)
    }
    return delay(mockGetStockItem(stockCardMatch[1] as string) as T)
  }

  const stockAuditMatch = path.match(/^\/api\/warehouse\/stock\/([^/]+)\/audit$/)
  if (stockAuditMatch) {
    return delay(mockGetStockAudit(stockAuditMatch[1] as string) as T)
  }

  if (path === '/api/warehouse/batches') {
    const page = Number(params?.page ?? 1)
    const pageSize = Number(params?.pageSize ?? 25)
    return delay(
      mockGetBatches(
        {
          search: params?.search ?? '',
          productId: params?.productId,
          supplierId: params?.supplierId,
          status: params?.status,
          uomId: params?.uomId,
          dateFrom: params?.dateFrom,
          dateTo: params?.dateTo,
          sortBy: params?.sortBy,
          sortDir: params?.sortDir,
        },
        { page, pageSize },
      ) as T,
    )
  }

  // Проверяется ДО карточки партии: `/batches/offers` подходит под её шаблон
  // `/batches/:id`, и обобщённое совпадение увело бы запрос в «партия не найдена» —
  // та же ловушка, что у `/offcuts/offers` чуть ниже.
  if (path === '/api/warehouse/batches/offers') {
    return delay(
      mockGetBatchOffers(params?.productId ?? '', {
        orderId: params?.orderId,
        lineId: params?.lineId,
      }) as T,
    )
  }

  const batchCardMatch = path.match(/^\/api\/warehouse\/batches\/([^/]+)$/)
  if (batchCardMatch) {
    // Check if this is an audit request
    if (path.endsWith('/audit')) {
      return delay(mockGetBatchAudit(batchCardMatch[1] as string) as T)
    }
    return delay(mockGetBatch(batchCardMatch[1] as string) as T)
  }

  const batchAuditMatch = path.match(/^\/api\/warehouse\/batches\/([^/]+)\/audit$/)
  if (batchAuditMatch) {
    return delay(mockGetBatchAudit(batchAuditMatch[1] as string) as T)
  }

  const batchAggregatesMatch = path.match(/^\/api\/warehouse\/batches\/([^/]+)\/aggregates$/)
  if (batchAggregatesMatch) {
    return delay(mockGetBatchAggregates(batchAggregatesMatch[1] as string) as T)
  }

  const batchActiveSalesMatch = path.match(/^\/api\/warehouse\/batches\/([^/]+)\/active-sales$/)
  if (batchActiveSalesMatch) {
    return delay(mockGetBatchActiveSales(batchActiveSalesMatch[1] as string) as T)
  }

  if (path === '/api/warehouse/offcuts') {
    const page = Number(params?.page ?? 1)
    const pageSize = Number(params?.pageSize ?? 25)
    return delay(
      mockGetOffcuts(
        {
          search: params?.search ?? '',
          productId: params?.productId,
          status: params?.status,
          uomId: params?.uomId,
          offcutType: params?.offcutType,
          categoryIds: params?.categoryIds,
          batchNumber: params?.batchNumber,
          sortBy: params?.sortBy,
          sortDir: params?.sortDir,
        },
        { page, pageSize },
      ) as T,
    )
  }

  // Проверяется ДО карточки обрезка: `/offcuts/offers` подходит под её шаблон
  // `/offcuts/:id`, и обобщённое совпадение увело бы запрос в «обрезок не найден».
  if (path === '/api/warehouse/offcuts/offers') {
    return delay(mockGetOffcutOffers(params?.productId ?? '') as T)
  }

  const offcutCardMatch = path.match(/^\/api\/warehouse\/offcuts\/([^/]+)$/)
  if (offcutCardMatch) {
    // Check if this is an audit request
    if (path.endsWith('/audit')) {
      return delay(mockGetOffcutAudit(offcutCardMatch[1] as string) as T)
    }
    return delay(mockGetOffcut(offcutCardMatch[1] as string) as T)
  }

  const offcutAuditMatch = path.match(/^\/api\/warehouse\/offcuts\/([^/]+)\/audit$/)
  if (offcutAuditMatch) {
    return delay(mockGetOffcutAudit(offcutAuditMatch[1] as string) as T)
  }

  // Порядок важен: аудит проверяется ПЕРВЫМ, потому что оба пути начинаются одинаково.
  const movementAuditMatch = path.match(/^\/api\/warehouse\/movements\/([^/]+)\/audit$/)
  if (movementAuditMatch) {
    return delay(mockGetMovementAudit(movementAuditMatch[1] as string) as T)
  }

  const movementCardMatch = path.match(/^\/api\/warehouse\/movements\/([^/]+)$/)
  if (movementCardMatch) {
    return delay(mockGetMovement(movementCardMatch[1] as string) as T)
  }

  if (path === '/api/warehouse/movements') {
    const page = Number(params?.page ?? 1)
    const pageSize = Number(params?.pageSize ?? 25)
    return delay(
      mockGetMovements(
        {
          search: params?.search ?? '',
          type: params?.type,
          productId: params?.productId,
          uomId: params?.uomId,
          categoryIds: params?.categoryIds,
          batchNumber: params?.batchNumber,
          referenceId: params?.referenceId,
          offcutId: params?.offcutId,
          dateFrom: params?.dateFrom,
          dateTo: params?.dateTo,
          sortBy: params?.sortBy,
          sortDir: params?.sortDir,
        },
        { page, pageSize },
      ) as T,
    )
  }

  if (path === '/api/warehouse/deficit') {
    const page = Number(params?.page ?? 1)
    const pageSize = Number(params?.pageSize ?? 25)
    return delay(
      mockGetDeficitList(
        {
          search: params?.search ?? '',
          priority: params?.priority,
          status: params?.status,
          uomId: params?.uomId,
          categoryIds: params?.categoryIds,
          sortBy: params?.sortBy,
          sortDir: params?.sortDir,
        },
        { page, pageSize },
      ) as T,
    )
  }

  const deficitCardMatch = path.match(/^\/api\/warehouse\/deficit\/([^/]+)$/)
  if (deficitCardMatch) {
    // Check if this is an audit request
    if (path.endsWith('/audit')) {
      return delay(mockGetDeficitAudit(deficitCardMatch[1] as string) as T)
    }
    return delay(mockGetDeficitItem(deficitCardMatch[1] as string) as T)
  }

  const deficitAuditMatch = path.match(/^\/api\/warehouse\/deficit\/([^/]+)\/audit$/)
  if (deficitAuditMatch) {
    return delay(mockGetDeficitAudit(deficitAuditMatch[1] as string) as T)
  }

  // ── Warehouse Export ──
  const exportMatch = path.match(
    /^\/api\/warehouse\/export\/(stock|batches|offcuts|movements|deficit)$/,
  )
  if (exportMatch) {
    return delay(mockExportWarehouseCsv(exportMatch[1] as string) as T)
  }

  // ── Finance ──
  // Реестр входящих — представление над счетами заказов, своего хранилища у него
  // нет; исходящие платежи — самостоятельные записи. Поэтому и роута два.
  if (path === '/api/finance/receivables') {
    return delay(mockGetReceivables(parseFinanceListParams(params)) as T)
  }

  if (path === '/api/finance/payments') {
    return delay(mockGetPayments(parseFinanceListParams(params)) as T)
  }

  const financePaymentCardMatch = path.match(/^\/api\/finance\/payments\/([^/]+)$/)
  if (financePaymentCardMatch) {
    return delay(mockGetPayment(financePaymentCardMatch[1] as string) as T)
  }

  if (path === '/api/finance/archive') {
    const search = params?.search ?? ''
    const type = params?.type ?? 'all'
    const relatedEntityType = params?.relatedEntityType ?? 'all'
    const page = Number(params?.page ?? 1)
    const pageSize = Number(params?.pageSize ?? 25)
    return delay(mockGetArchive({ search, type, relatedEntityType, page, pageSize }) as T)
  }

  // Промах маршрутизации — это тот же 404, которым настоящий сервер отвечает на
  // неизвестный путь (`NOT_FOUND`, `backend/app/core/exceptions.py:13-20`). Текст оставлен
  // дословно: по нему опознаёт промах `services/ordersService.spec.ts:4`.
  throw new ApiRequestError({
    status: 404,
    message: `[mock] GET ${path} not found`,
    code: 'NOT_FOUND',
  })
}

// ─── Auth mock user storage ───
const MOCK_AUTH_USER_KEY = 'mock_auth_user'

function getStoredMockUser(): import('@/types/auth').UserInfo | null {
  try {
    const raw = localStorage.getItem(MOCK_AUTH_USER_KEY)
    return raw ? (JSON.parse(raw) as import('@/types/auth').UserInfo) : null
  } catch {
    return null
  }
}

function setStoredMockUser(user: import('@/types/auth').UserInfo): void {
  localStorage.setItem(MOCK_AUTH_USER_KEY, JSON.stringify(user))
}

function clearStoredMockUser(): void {
  localStorage.removeItem(MOCK_AUTH_USER_KEY)
}

// ─── POST ───
async function postMockRoute<T>(
  path: string,
  body: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  // ── Auth: login ──
  if (path === '/api/auth/login') {
    const { email, password } = body as { email: string; password: string }
    if (!email || !password) {
      // 422 `VALIDATION_ERROR` — код ядра (`backend/app/core/exceptions.py:23-27`, §2 соглашений).
      throw new ApiRequestError({
        status: 422,
        message: 'Email and password are required',
        code: 'VALIDATION_ERROR',
      })
    }
    // Accept any non-empty email+password in mock mode
    const mockUser: import('@/types/auth').UserInfo = {
      id: 'usr-mock-001',
      email,
      first_name: 'Jonas',
      last_name: 'Petraitis',
      phone: '+370 600 12345',
      locale: 'lt',
      role: 'admin',
      tenant_id: 'tenant-mock-001',
      is_active: true,
    }
    setStoredMockUser(mockUser)
    const response: import('@/types/auth').LoginResponse = {
      user: mockUser,
      session: {
        token: 'mock-token-' + Date.now(),
        csrf_token: 'mock-csrf-' + Date.now(),
        expires_at: new Date(Date.now() + 86400000).toISOString(), // +1 day
      },
    }
    return delay(response as T)
  }

  // ── Auth: logout ──
  if (path === '/api/auth/logout') {
    clearStoredMockUser()
    return delay(undefined as T)
  }

  if (path === '/api/bcc/send') {
    return delay(
      withIdempotency(path, headers, () =>
        mockSendBccRequest(body as Parameters<typeof mockSendBccRequest>[0]),
      ) as T,
    )
  }
  if (path === '/api/bcc/log') {
    return delay(
      withIdempotency(path, headers, () =>
        mockLogBccRequest(body as Parameters<typeof mockLogBccRequest>[0]),
      ) as T,
    )
  }

  const acceptMatch = path.match(/^\/api\/bcc\/events\/([^/]+)\/response$/)
  if (acceptMatch) {
    const evt = withIdempotency(path, headers, () =>
      mockAcceptResponse(acceptMatch[1] as string, body as { price: number; unit: string }),
    )
    return delay(evt as T)
  }
  const noRespMatch = path.match(/^\/api\/bcc\/events\/([^/]+)\/no-response$/)
  if (noRespMatch) {
    const evt = withIdempotency(path, headers, () => mockMarkNoResponse(noRespMatch[1] as string))
    return delay(evt as T)
  }

  if (path === '/api/suppliers') {
    return delay(mockCreateSupplier(body as Parameters<typeof mockCreateSupplier>[0]) as T)
  }

  if (path === '/api/config/fields') {
    return delay(mockCreateField(body as Parameters<typeof mockCreateField>[0]) as T)
  }
  if (path === '/api/config/sections') {
    return delay(mockCreateSection(body as Parameters<typeof mockCreateSection>[0]) as T)
  }
  if (path === '/api/categories') {
    return delay(mockCreateCategory(body as Parameters<typeof mockCreateCategory>[0]) as T)
  }

  if (path === '/api/products') {
    return delay(mockCreateProduct(body as Parameters<typeof mockCreateProduct>[0]) as T)
  }

  if (path === '/api/services') {
    return delay(mockCreateService(body as Parameters<typeof mockCreateService>[0]) as T)
  }

  if (path === '/api/clients') {
    return delay(mockCreateClient(body as ClientFormData) as T)
  }

  const clientInteractionPostMatch = path.match(/^\/api\/clients\/([^/]+)\/interactions$/)
  if (clientInteractionPostMatch) {
    return delay(
      mockAddClientInteraction(
        clientInteractionPostMatch[1] as string,
        body as import('@/types/client').InteractionHistoryEntry,
      ) as T,
    )
  }

  // ── Orders POST ──
  if (path === '/api/orders') {
    return delay(
      mockCreateOrder(body as { clientId: string; documentType: 'local' | 'export' }) as T,
    )
  }

  const orderAllocateMatch = path.match(/^\/api\/orders\/([^/]+)\/allocate-total$/)
  if (orderAllocateMatch) {
    const { targetGross, version } = body as { targetGross: number; version?: number }
    return delay(mockAllocateOrderTotal(orderAllocateMatch[1] as string, targetGross, version) as T)
  }

  const orderSplitMatch = path.match(/^\/api\/orders\/([^/]+)\/items\/([^/]+)\/split$/)
  if (orderSplitMatch) {
    const { shippedQuantity, version } = body as { shippedQuantity: number; version?: number }
    return delay(
      mockSplitOrderItem(
        orderSplitMatch[1] as string,
        orderSplitMatch[2] as string,
        shippedQuantity,
        version,
      ) as T,
    )
  }

  const orderCorrectMatch = path.match(/^\/api\/orders\/([^/]+)\/items\/([^/]+)\/correct$/)
  if (orderCorrectMatch) {
    return delay(
      mockCorrectOrderLine(
        orderCorrectMatch[1] as string,
        orderCorrectMatch[2] as string,
        body as { unitPrice?: number; unitCost?: number; reason?: string; version?: number },
      ) as T,
    )
  }

  const shipmentCancelMatch = path.match(/^\/api\/orders\/([^/]+)\/shipments\/([^/]+)\/cancel$/)
  if (shipmentCancelMatch) {
    return delay(
      withIdempotency(path, headers, () =>
        mockCancelShipment(
          shipmentCancelMatch[1] as string,
          shipmentCancelMatch[2] as string,
          body as Parameters<typeof mockCancelShipment>[2],
        ),
      ) as T,
    )
  }

  // ── The two operations contract §3 calls mandatory ──
  // A shipment and a payment are the two POSTs that cost real money to repeat:
  // the same request twice gave two shipments, six units off the shelf for a
  // request about three, two 'sale' movements, and two payments of 500 adding up
  // to 1000. The only guard was a busy flag in the card, which is exactly what
  // §3 calls "not a guard". The order id is folded out of the path so the route
  // is named rather than pattern-matched, and the guard is visible on it.
  const orderRouteMatch = path.match(/^(\/api\/orders\/)([^/]+)(\/[^/]+)$/)
  if (orderRouteMatch) {
    const orderId = orderRouteMatch[2] as string
    const orderSubpath = `${orderRouteMatch[1]}:id${orderRouteMatch[3]}`
    if (orderSubpath === '/api/orders/:id/shipments') {
      return delay(
        withIdempotency(path, headers, () =>
          mockCreateShipment(orderId, body as Parameters<typeof mockCreateShipment>[1]),
        ) as T,
      )
    }
    if (orderSubpath === '/api/orders/:id/payments') {
      return delay(
        withIdempotency(path, headers, () =>
          mockAddOrderPayment(orderId, body as Parameters<typeof mockAddOrderPayment>[1]),
        ) as T,
      )
    }
    // A return moves the shelf and the documents exactly as a shipment does, so
    // it is the third operation that may not happen twice on one intent.
    if (orderSubpath === '/api/orders/:id/returns') {
      return delay(
        withIdempotency(path, headers, () =>
          mockCreateReturn(orderId, body as Parameters<typeof mockCreateReturn>[1]),
        ) as T,
      )
    }
  }

  const orderReserveMatch = path.match(/^\/api\/orders\/([^/]+)\/reserve$/)
  if (orderReserveMatch) {
    const { version } = (body ?? {}) as { version?: number }
    return delay(mockReserveOrder(orderReserveMatch[1] as string, version) as T)
  }

  const invoiceCreateMatch = path.match(/^\/api\/orders\/([^/]+)\/invoices$/)
  if (invoiceCreateMatch) {
    return delay(
      mockCreateInvoice(
        invoiceCreateMatch[1] as string,
        body as Parameters<typeof mockCreateInvoice>[1],
      ) as T,
    )
  }

  const orderItemMatch = path.match(/^\/api\/orders\/([^/]+)\/items$/)
  if (orderItemMatch) {
    return delay(
      mockAddOrderItem(
        orderItemMatch[1] as string,
        body as Parameters<typeof mockAddOrderItem>[1],
      ) as T,
    )
  }

  const orderServiceMatch = path.match(/^\/api\/orders\/([^/]+)\/services$/)
  if (orderServiceMatch) {
    return delay(
      mockAddOrderService(
        orderServiceMatch[1] as string,
        body as Parameters<typeof mockAddOrderService>[1],
      ) as T,
    )
  }

  const orderFilesPostMatch = path.match(/^\/api\/orders\/([^/]+)\/files$/)
  if (orderFilesPostMatch) {
    const { fileId, version } = body as { fileId: string; version?: number }
    const originalName = uploadedFiles.get(fileId)?.name
    return delay(
      mockAddOrderFile(orderFilesPostMatch[1] as string, fileId, originalName, version) as T,
    )
  }

  // ── Warehouse POST ──
  if (path === '/api/warehouse/batches') {
    return delay(mockCreateBatch(body as Parameters<typeof mockCreateBatch>[0]) as T)
  }

  if (path === '/api/warehouse/offcuts') {
    return delay(mockCreateOffcut(body as Parameters<typeof mockCreateOffcut>[0]) as T)
  }

  if (path === '/api/warehouse/movements') {
    return delay(mockCreateMovement(body as Parameters<typeof mockCreateMovement>[0]) as T)
  }

  if (path === '/api/warehouse/cutting') {
    return delay(mockExecuteCutting(body as Parameters<typeof mockExecuteCutting>[0]) as T)
  }

  if (path === '/api/warehouse/deficit') {
    return delay(mockCreateDeficitItem(body as Parameters<typeof mockCreateDeficitItem>[0]) as T)
  }

  // ── Settings POST ──
  if (path === '/api/settings/currencies')
    return delay(mockCreateCurrency(body as Parameters<typeof mockCreateCurrency>[0]) as T)
  if (path === '/api/settings/uoms')
    return delay(mockCreateUom(body as Parameters<typeof mockCreateUom>[0]) as T)
  if (path === '/api/settings/conversions')
    return delay(mockCreateConversion(body as Parameters<typeof mockCreateConversion>[0]) as T)
  if (path === '/api/settings/order-statuses')
    return delay(mockCreateOrderStatus(body as Parameters<typeof mockCreateOrderStatus>[0]) as T)
  if (path === '/api/settings/change-password') {
    const { currentPassword, newPassword, confirmPassword } = (body ?? {}) as {
      currentPassword?: string
      newPassword?: string
      confirmPassword?: string
    }
    const current = currentPassword ?? ''
    const next = newPassword ?? ''
    // Порядок проверок — как на сервере (С7, `profile/domain.py:127-139`):
    // текущий, длина, подтверждение. Клиент проверяет длину и совпадение до
    // отправки, но клиент — не место для серверного инварианта: под моками
    // отказ обязан приходить тем же кодом, что и с сервера.
    if (current !== demoUserPassword) {
      throw new ApiRequestError({
        status: 401,
        message: 'Current password is incorrect',
        code: MOCK_PASSWORD_CODES.wrongCurrent,
      })
    }
    if (next.length < 6) {
      throw new ApiRequestError({
        status: 422,
        message: 'New password must be at least 6 characters',
        code: MOCK_PASSWORD_CODES.tooShort,
      })
    }
    if (next !== (confirmPassword ?? '')) {
      throw new ApiRequestError({
        status: 422,
        message: 'Passwords do not match',
        code: MOCK_PASSWORD_CODES.confirmMismatch,
      })
    }
    demoUserPassword = next
    return delay(undefined as T)
  }
  if (path === '/api/settings/mail/test') return delay(mockSendMailTest() as T)

  // Промах маршрутизации — это тот же 404, которым настоящий сервер отвечает на
  // неизвестный путь (`NOT_FOUND`, `backend/app/core/exceptions.py:13-20`). Текст оставлен
  // дословно: по нему опознаёт промах `services/ordersService.spec.ts:4`.
  throw new ApiRequestError({
    status: 404,
    message: `[mock] POST ${path} not found`,
    code: 'NOT_FOUND',
  })
}

// ─── PUT (bulk replace) ───
async function putMockRoute<T>(
  path: string,
  body: unknown,
  _headers?: Record<string, string>,
): Promise<T> {
  // ── Settings PUT ──
  if (path === '/api/settings/order-statuses/reorder') {
    mockMoveOrderStatus((body as { orderedIds: string[] }).orderedIds)
    return delay(undefined as T)
  }
  if (path === '/api/settings/warehouse-map') {
    return delay(mockSaveWarehouseMap(body as Parameters<typeof mockSaveWarehouseMap>[0]) as T)
  }
  if (path === '/api/config/sections') {
    mockSaveSections(body as Parameters<typeof mockSaveSections>[0])
    return delay(undefined as T)
  }
  if (path === '/api/config/fields') {
    mockSaveFieldLibrary(body as Parameters<typeof mockSaveFieldLibrary>[0])
    return delay(undefined as T)
  }
  if (path === '/api/config/permissions') {
    mockSavePermissions(body as Parameters<typeof mockSavePermissions>[0])
    return delay(undefined as T)
  }

  const categoryFieldsMatch = path.match(/^\/api\/categories\/([^/]+)\/fields$/)
  if (categoryFieldsMatch) {
    const { fields } = body as { fields: CategoryField[] }
    return delay(mockPutCategoryFields(categoryFieldsMatch[1] as string, fields) as T)
  }

  // Промах маршрутизации — это тот же 404, которым настоящий сервер отвечает на
  // неизвестный путь (`NOT_FOUND`, `backend/app/core/exceptions.py:13-20`). Текст оставлен
  // дословно: по нему опознаёт промах `services/ordersService.spec.ts:4`.
  throw new ApiRequestError({
    status: 404,
    message: `[mock] PUT ${path} not found`,
    code: 'NOT_FOUND',
  })
}

// ─── PATCH (merge) ───
async function patchMockRoute<T>(
  path: string,
  body: unknown,
  _headers?: Record<string, string>,
): Promise<T> {
  const statusMatch = path.match(/^\/api\/suppliers\/([^/]+)\/status$/)
  if (statusMatch) {
    const { status } = body as { status: string }
    mockUpdateSupplierStatus(statusMatch[1] as string, status)
    return delay(undefined as T)
  }

  const supplierMatch = path.match(/^\/api\/suppliers\/([^/]+)$/)
  if (supplierMatch) {
    return delay(
      mockPatchSupplier(supplierMatch[1] as string, body as Partial<SupplierCardData>) as T,
    )
  }

  const categoryMatch = path.match(/^\/api\/categories\/([^/]+)$/)
  if (categoryMatch) {
    return delay(
      mockPatchCategory(
        categoryMatch[1] as string,
        body as Parameters<typeof mockPatchCategory>[1],
      ) as T,
    )
  }

  const productPatchMatch = path.match(/^\/api\/products\/([^/]+)$/)
  if (productPatchMatch) {
    return delay(
      mockPatchProduct(
        productPatchMatch[1] as string,
        body as Parameters<typeof mockPatchProduct>[1],
      ) as T,
    )
  }

  const sectionMatch = path.match(/^\/api\/config\/sections\/([^/]+)$/)
  if (sectionMatch) {
    const updated = mockUpdateSection(
      sectionMatch[1] as string,
      body as Parameters<typeof mockUpdateSection>[1],
    )
    return delay(updated as T)
  }

  const fieldMatch = path.match(/^\/api\/config\/fields\/([^/]+)$/)
  if (fieldMatch) {
    const updated = mockUpdateField(
      fieldMatch[1] as string,
      body as Parameters<typeof mockUpdateField>[1],
    )
    return delay(updated as T)
  }

  const servicePatchMatch = path.match(/^\/api\/services\/([^/]+)$/)
  if (servicePatchMatch) {
    return delay(
      mockPatchService(
        servicePatchMatch[1] as string,
        body as Parameters<typeof mockPatchService>[1],
      ) as T,
    )
  }

  const clientPatchMatch = path.match(/^\/api\/clients\/([^/]+)$/)
  if (clientPatchMatch) {
    return delay(
      mockPatchClient(
        clientPatchMatch[1] as string,
        body as Partial<import('@/types/client').Client>,
      ) as T,
    )
  }

  // ── Orders PATCH ──
  const orderStatusMatch = path.match(/^\/api\/orders\/([^/]+)\/status$/)
  if (orderStatusMatch) {
    const { status, version } = body as {
      status: import('@/types/order').OrderStatus
      version?: number
    }
    return delay(mockPatchOrderStatus(orderStatusMatch[1] as string, status, version) as T)
  }

  const orderServiceUpdateMatch = path.match(/^\/api\/orders\/([^/]+)\/services\/([^/]+)$/)
  if (orderServiceUpdateMatch) {
    return delay(
      mockUpdateOrderService(
        orderServiceUpdateMatch[1] as string,
        orderServiceUpdateMatch[2] as string,
        body as Parameters<typeof mockUpdateOrderService>[2],
      ) as T,
    )
  }

  const orderItemUpdateMatch = path.match(/^\/api\/orders\/([^/]+)\/items\/([^/]+)$/)
  if (orderItemUpdateMatch) {
    return delay(
      mockUpdateOrderItem(
        orderItemUpdateMatch[1] as string,
        orderItemUpdateMatch[2] as string,
        body as Parameters<typeof mockUpdateOrderItem>[2],
      ) as T,
    )
  }

  const orderPatchMatch = path.match(/^\/api\/orders\/([^/]+)$/)
  if (orderPatchMatch) {
    return delay(
      mockPatchOrder(
        orderPatchMatch[1] as string,
        body as Partial<import('@/types/order').Order>,
      ) as T,
    )
  }

  // ── Warehouse PATCH ──
  const batchPatchMatch = path.match(/^\/api\/warehouse\/batches\/([^/]+)$/)
  if (batchPatchMatch) {
    return delay(
      mockPatchBatch(
        batchPatchMatch[1] as string,
        body as Parameters<typeof mockPatchBatch>[1],
      ) as T,
    )
  }

  const deficitPatchMatch = path.match(/^\/api\/warehouse\/deficit\/([^/]+)$/)
  if (deficitPatchMatch) {
    return delay(
      mockPatchDeficitItem(
        deficitPatchMatch[1] as string,
        body as Parameters<typeof mockPatchDeficitItem>[1],
      ) as T,
    )
  }

  const stockPatchMatch = path.match(/^\/api\/warehouse\/stock\/([^/]+)$/)
  if (stockPatchMatch) {
    return delay(
      mockPatchStockItem(stockPatchMatch[1] as string, body as { minStock?: number | null }) as T,
    )
  }

  const offcutPatchMatch = path.match(/^\/api\/warehouse\/offcuts\/([^/]+)$/)
  if (offcutPatchMatch) {
    return delay(
      mockPatchOffcut(
        offcutPatchMatch[1] as string,
        body as Parameters<typeof mockPatchOffcut>[1],
      ) as T,
    )
  }

  // ── Settings PATCH ──
  if (path === '/api/settings/company') {
    const result = mockPatchCompany(body as Parameters<typeof mockPatchCompany>[0])
    return delay(result as T)
  }
  if (path === '/api/settings/constants') {
    const result = mockPatchConstants(body as Parameters<typeof mockPatchConstants>[0])
    return delay(result as T)
  }
  if (path === '/api/settings/profile') {
    const result = mockPatchProfile(body as Parameters<typeof mockPatchProfile>[0])
    return delay(result as T)
  }
  if (path === '/api/settings/mail') {
    const result = mockPatchMail(body as Parameters<typeof mockPatchMail>[0])
    return delay(result as T)
  }

  const currencyPatchMatch = path.match(/^\/api\/settings\/currencies\/([^/]+)$/)
  if (currencyPatchMatch) {
    mockUpdateCurrency(
      currencyPatchMatch[1] as string,
      body as Parameters<typeof mockUpdateCurrency>[1],
    )
    return delay(undefined as T)
  }
  const conversionPatchMatch = path.match(/^\/api\/settings\/conversions\/([^/]+)$/)
  if (conversionPatchMatch) {
    mockUpdateConversion(
      conversionPatchMatch[1] as string,
      body as Parameters<typeof mockUpdateConversion>[1],
    )
    return delay(undefined as T)
  }
  const uomPatchMatch = path.match(/^\/api\/settings\/uoms\/([^/]+)$/)
  if (uomPatchMatch) {
    mockUpdateUom(uomPatchMatch[1] as string, body as Parameters<typeof mockUpdateUom>[1])
    return delay(undefined as T)
  }

  const statusPatchMatch = path.match(/^\/api\/settings\/order-statuses\/([^/]+)$/)
  if (statusPatchMatch) {
    mockUpdateOrderStatus(
      statusPatchMatch[1] as string,
      body as Parameters<typeof mockUpdateOrderStatus>[1],
    )
    return delay(undefined as T)
  }

  // ── Notifications PATCH ──
  if (path === '/api/notifications/read-all') {
    mockMarkAllAsRead()
    return delay(undefined as T)
  }
  const notifReadMatch = path.match(/^\/api\/notifications\/([^/]+)\/read$/)
  if (notifReadMatch) {
    mockMarkAsRead(notifReadMatch[1] as string)
    return delay(undefined as T)
  }

  // ── Finance PATCH ──
  const financePaymentPatchMatch = path.match(/^\/api\/finance\/payments\/([^/]+)$/)
  if (financePaymentPatchMatch) {
    return delay(
      mockPatchPayment(
        financePaymentPatchMatch[1] as string,
        body as Partial<import('@/types/finance').FinancePayment>,
        (fileId) => uploadedFiles.get(fileId),
      ) as T,
    )
  }

  // Промах маршрутизации — это тот же 404, которым настоящий сервер отвечает на
  // неизвестный путь (`NOT_FOUND`, `backend/app/core/exceptions.py:13-20`). Текст оставлен
  // дословно: по нему опознаёт промах `services/ordersService.spec.ts:4`.
  throw new ApiRequestError({
    status: 404,
    message: `[mock] PATCH ${path} not found`,
    code: 'NOT_FOUND',
  })
}

// ─── DELETE ───
/**
 * A DELETE carries no body, so the version it is written against arrives as
 * `If-Match` — contract §3. Absent means the caller never read a version and is
 * making no claim about what it saw; the mock then checks nothing, exactly as it
 * does for a body without one.
 */
function ifMatchVersion(headers?: Record<string, string>): number | undefined {
  const raw = headers?.['If-Match'] ?? headers?.['if-match']
  if (raw === undefined) return undefined
  const parsed = Number(raw)
  return Number.isFinite(parsed) ? parsed : undefined
}

async function deleteMockRoute<T>(path: string, headers?: Record<string, string>): Promise<T> {
  const version = ifMatchVersion(headers)
  const auditMatch = path.match(/^\/api\/suppliers\/([^/]+)\/audit\/([^/]+)$/)
  if (auditMatch) {
    mockDeleteAuditEntry(auditMatch[1] as string, auditMatch[2] as string)
    return delay(undefined as T)
  }

  const stockAuditMatch = path.match(/^\/api\/warehouse\/stock\/([^/]+)\/audit\/([^/]+)$/)
  if (stockAuditMatch) {
    mockDeleteStockAuditEntry(stockAuditMatch[1] as string, stockAuditMatch[2] as string)
    return delay(undefined as T)
  }

  const batchAuditMatch = path.match(/^\/api\/warehouse\/batches\/([^/]+)\/audit\/([^/]+)$/)
  if (batchAuditMatch) {
    mockDeleteBatchAuditEntry(batchAuditMatch[1] as string, batchAuditMatch[2] as string)
    return delay(undefined as T)
  }

  const offcutAuditDeleteMatch = path.match(/^\/api\/warehouse\/offcuts\/([^/]+)\/audit\/([^/]+)$/)
  if (offcutAuditDeleteMatch) {
    mockDeleteOffcutAuditEntry(
      offcutAuditDeleteMatch[1] as string,
      offcutAuditDeleteMatch[2] as string,
    )
    return delay(undefined as T)
  }

  const movementAuditDeleteMatch = path.match(
    /^\/api\/warehouse\/movements\/([^/]+)\/audit\/([^/]+)$/,
  )
  if (movementAuditDeleteMatch) {
    mockDeleteMovementAuditEntry(
      movementAuditDeleteMatch[1] as string,
      movementAuditDeleteMatch[2] as string,
    )
    return delay(undefined as T)
  }

  const deficitAuditDeleteMatch = path.match(/^\/api\/warehouse\/deficit\/([^/]+)\/audit\/([^/]+)$/)
  if (deficitAuditDeleteMatch) {
    mockDeleteDeficitAuditEntry(
      deficitAuditDeleteMatch[1] as string,
      deficitAuditDeleteMatch[2] as string,
    )
    return delay(undefined as T)
  }

  const fieldMatch = path.match(/^\/api\/config\/fields\/([^/]+)$/)
  if (fieldMatch) {
    mockDeleteField(fieldMatch[1] as string)
    return delay(undefined as T)
  }

  const sectionMatch = path.match(/^\/api\/config\/sections\/([^/]+)$/)
  if (sectionMatch) {
    mockDeleteSection(sectionMatch[1] as string)
    return delay(undefined as T)
  }

  const categoryDeleteMatch = path.match(/^\/api\/categories\/([^/]+)$/)
  if (categoryDeleteMatch) {
    const result = mockDeleteCategory(categoryDeleteMatch[1] as string)
    if (!result.ok) {
      // Статусы — унаследованный замысел прежнего контракта, совпадающий с классами ядра:
      // 404 у `CATEGORY_NOT_FOUND`, 409 у `CATEGORY_HAS_PRODUCTS` и `CATEGORY_HAS_CHILDREN`
      // (`api/categories.md:68-73`). Запасное значение недостижимо: каждая ветка отказа
      // в `mockDeleteCategory` кладёт код (`mocks/categories.ts:1479-1481`).
      const code = result.code ?? 'CATEGORY_NOT_FOUND'
      throw new ApiRequestError({
        status: code === 'CATEGORY_NOT_FOUND' ? 404 : 409,
        message: code,
        code,
      })
    }
    return delay(undefined as T)
  }

  const productAuditDeleteMatch = path.match(/^\/api\/products\/([^/]+)\/audit\/([^/]+)$/)
  if (productAuditDeleteMatch) {
    mockDeleteProductAuditEntry(
      productAuditDeleteMatch[1] as string,
      productAuditDeleteMatch[2] as string,
    )
    return delay(undefined as T)
  }

  const productDeleteMatch = path.match(/^\/api\/products\/([^/]+)$/)
  if (productDeleteMatch) {
    const result = await mockDeleteProduct(productDeleteMatch[1] as string)
    if (!result.ok) {
      // 404 у `PRODUCT_NOT_FOUND`, 409 у `PRODUCT_IN_USE` (`api/products.md:877`) — то же
      // мапирование на классы ядра. Запасное значение сохранено дословно из прежней строки.
      const code = result.code ?? 'PRODUCT_NOT_FOUND'
      throw new ApiRequestError({
        status: code === 'PRODUCT_NOT_FOUND' ? 404 : 409,
        message: code,
        code,
      })
    }
    return delay(undefined as T)
  }

  const serviceDeleteMatch = path.match(/^\/api\/services\/([^/]+)$/)
  if (serviceDeleteMatch) {
    // `await` здесь не украшение: без него `deleted` — это промис, он всегда
    // истинный, и проверка ниже не срабатывала НИКОГДА. Удаление несуществующей
    // услуги молча возвращало успех вместо ошибки. Нашло правило
    // no-unnecessary-condition, включённое 2026-08-26.
    const deleted = await mockDeleteService(serviceDeleteMatch[1] as string)
    if (!deleted) {
      throw new ApiRequestError({
        status: 404,
        message: 'CATALOG_SERVICE_NOT_FOUND',
        code: 'CATALOG_SERVICE_NOT_FOUND',
      })
    }
    return delay(undefined as T)
  }

  const clientDeleteMatch = path.match(/^\/api\/clients\/([^/]+)$/)
  if (clientDeleteMatch) {
    mockDeleteClient(clientDeleteMatch[1] as string)
    return delay(undefined as T)
  }

  const clientAuditDeleteMatch = path.match(/^\/api\/clients\/([^/]+)\/audit\/([^/]+)$/)
  if (clientAuditDeleteMatch) {
    mockDeleteClientAuditEntry(
      clientAuditDeleteMatch[1] as string,
      clientAuditDeleteMatch[2] as string,
    )
    return delay(undefined as T)
  }

  const clientInteractionDeleteMatch = path.match(/^\/api\/clients\/([^/]+)\/interactions\/(\d+)$/)
  if (clientInteractionDeleteMatch) {
    mockDeleteClientInteraction(
      clientInteractionDeleteMatch[1] as string,
      Number(clientInteractionDeleteMatch[2]),
    )
    return delay(undefined as T)
  }

  // ── Orders DELETE ──
  const orderItemDeleteMatch = path.match(/^\/api\/orders\/([^/]+)\/items\/([^/]+)$/)
  if (orderItemDeleteMatch) {
    mockDeleteOrderItem(
      orderItemDeleteMatch[1] as string,
      orderItemDeleteMatch[2] as string,
      version,
    )
    return delay(undefined as T)
  }

  const paymentDeleteMatch = path.match(/^\/api\/orders\/([^/]+)\/payments\/([^/]+)$/)
  if (paymentDeleteMatch) {
    mockDeleteOrderPayment(
      paymentDeleteMatch[1] as string,
      paymentDeleteMatch[2] as string,
      version,
    )
    return delay(undefined as T)
  }

  const orderServiceDeleteMatch = path.match(/^\/api\/orders\/([^/]+)\/services\/([^/]+)$/)
  if (orderServiceDeleteMatch) {
    mockDeleteOrderService(
      orderServiceDeleteMatch[1] as string,
      orderServiceDeleteMatch[2] as string,
      version,
    )
    return delay(undefined as T)
  }

  const orderDeleteMatch = path.match(/^\/api\/orders\/([^/]+)$/)
  if (orderDeleteMatch) {
    mockDeleteOrder(orderDeleteMatch[1] as string, version)
    return delay(undefined as T)
  }

  // The entry is named, not counted. A position in a list that other people are
  // appending to and deleting from names a different record by the time the
  // request arrives — see contract §4.1.
  const orderAuditDeleteMatch = path.match(/^\/api\/orders\/([^/]+)\/audit\/([^/]+)$/)
  if (orderAuditDeleteMatch) {
    mockDeleteOrderAuditEntry(
      orderAuditDeleteMatch[1] as string,
      orderAuditDeleteMatch[2] as string,
      version,
    )
    return delay(undefined as T)
  }

  const orderFileDeleteMatch = path.match(/^\/api\/orders\/([^/]+)\/files\/([^/]+)$/)
  if (orderFileDeleteMatch) {
    mockRemoveOrderFile(
      orderFileDeleteMatch[1] as string,
      orderFileDeleteMatch[2] as string,
      version,
    )
    return delay(undefined as T)
  }

  // ── Warehouse DELETE ──
  const batchDeleteMatch = path.match(/^\/api\/warehouse\/batches\/([^/]+)$/)
  if (batchDeleteMatch) {
    await mockDeleteBatch(batchDeleteMatch[1] as string)
    return delay(undefined as T)
  }

  const offcutDeleteMatch = path.match(/^\/api\/warehouse\/offcuts\/([^/]+)$/)
  if (offcutDeleteMatch) {
    await mockDeleteOffcut(offcutDeleteMatch[1] as string)
    return delay(undefined as T)
  }

  const movementDeleteMatch = path.match(/^\/api\/warehouse\/movements\/([^/]+)$/)
  if (movementDeleteMatch) {
    mockDeleteMovement(movementDeleteMatch[1] as string)
    return delay(undefined as T)
  }

  const deficitDeleteMatch = path.match(/^\/api\/warehouse\/deficit\/([^/]+)$/)
  if (deficitDeleteMatch) {
    mockDeleteDeficitItem(deficitDeleteMatch[1] as string)
    return delay(undefined as T)
  }

  // ── Settings DELETE ──
  const currencyDeleteMatch = path.match(/^\/api\/settings\/currencies\/([^/]+)$/)
  if (currencyDeleteMatch) {
    mockDeleteCurrency(currencyDeleteMatch[1] as string)
    return delay(undefined as T)
  }
  const uomDeleteMatch = path.match(/^\/api\/settings\/uoms\/([^/]+)$/)
  if (uomDeleteMatch) {
    mockDeleteUom(uomDeleteMatch[1] as string)
    return delay(undefined as T)
  }
  const conversionDeleteMatch = path.match(/^\/api\/settings\/conversions\/([^/]+)$/)
  if (conversionDeleteMatch) {
    mockDeleteConversion(conversionDeleteMatch[1] as string)
    return delay(undefined as T)
  }
  const statusDeleteMatch = path.match(/^\/api\/settings\/order-statuses\/([^/]+)$/)
  if (statusDeleteMatch) {
    mockDeleteOrderStatus(statusDeleteMatch[1] as string)
    return delay(undefined as T)
  }
  if (path === '/api/settings/warehouse-map') {
    mockDeleteWarehouseMap()
    return delay(undefined as T)
  }

  // Промах маршрутизации — это тот же 404, которым настоящий сервер отвечает на
  // неизвестный путь (`NOT_FOUND`, `backend/app/core/exceptions.py:13-20`). Текст оставлен
  // дословно: по нему опознаёт промах `services/ordersService.spec.ts:4`.
  throw new ApiRequestError({
    status: 404,
    message: `[mock] DELETE ${path} not found`,
    code: 'NOT_FOUND',
  })
}

// ─── UPLOAD ───
// `_headers` принимается по тому же правилу, что у PUT и PATCH: заголовки запроса не
// теряются на границе мока. Подпись проверяет `assertAuthorized` выше по вызову; сама
// маршрутизация загрузки заголовков не читает. Идемпотентность загрузки решена П50 —
// отсев повторов делает клиент, сервер о них не знает.
async function uploadMockRoute<T>(
  path: string,
  file: File,
  _headers?: Record<string, string>,
): Promise<T> {
  if (path === '/api/uploads') {
    const fileId = `file-${uploadSeq++}-${Date.now()}`
    // Convert file to data URL so the URL survives localStorage cache across page reloads.
    // In production the backend returns a permanent URL — this is mock-only.
    const dataUrl = await fileToDataUrl(file)
    const meta: UploadedFileMeta = {
      fileId,
      name: file.name,
      size: file.size,
      mime: file.type || 'application/octet-stream',
      url: dataUrl,
      uploadedAt: new Date().toISOString(),
    }
    uploadedFiles.set(fileId, meta)
    return delay(meta as T)
  }
  // Промах маршрутизации — это тот же 404, которым настоящий сервер отвечает на
  // неизвестный путь (`NOT_FOUND`, `backend/app/core/exceptions.py:13-20`). Текст оставлен
  // дословно: по нему опознаёт промах `services/ordersService.spec.ts:4`.
  throw new ApiRequestError({
    status: 404,
    message: `[mock] UPLOAD ${path} not found`,
    code: 'NOT_FOUND',
  })
}

/** Helper: read a File as a base64 data URL */
function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('Failed to read file'))
    reader.readAsDataURL(file)
  })
}

// ─── Точки входа: один счётчик на все шесть ─────────────────────────────────
// Имена и подписи те же, что были: `services/api.ts` их и вызывает.

export async function getMock<T>(
  path: string,
  params?: Record<string, string>,
  headers?: Record<string, string>,
): Promise<T> {
  assertAuthorized(headers)
  return dispatch(() => getMockRoute<T>(path, params, headers))
}

export async function postMock<T>(
  path: string,
  body: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  assertAuthorized(headers)
  return dispatch(() => postMockRoute<T>(path, body, headers))
}

export async function putMock<T>(
  path: string,
  body: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  assertAuthorized(headers)
  return dispatch(() => putMockRoute<T>(path, body, headers))
}

export async function patchMock<T>(
  path: string,
  body: unknown,
  headers?: Record<string, string>,
): Promise<T> {
  assertAuthorized(headers)
  return dispatch(() => patchMockRoute<T>(path, body, headers))
}

export async function deleteMock<T>(path: string, headers?: Record<string, string>): Promise<T> {
  assertAuthorized(headers)
  return dispatch(() => deleteMockRoute<T>(path, headers))
}

export async function uploadMock<T>(
  path: string,
  file: File,
  headers?: Record<string, string>,
): Promise<T> {
  assertAuthorized(headers)
  return dispatch(() => uploadMockRoute<T>(path, file, headers))
}
