/**
 * Черновик выбора партии — весь счёт диалога Р9 и ничего, кроме счёта.
 *
 * Здесь нет ни одного импорта Vue, и это не вкус: модалка
 * (`views/admin/orders/BatchPickModal.vue`) рисует и зовёт, а считает этот
 * модуль — ровно как `orderLineCells.ts` считает за таблицу строк, а
 * `orderLineEdits.ts` — за правку. Счёт, живущий в `<script setup>`, нельзя ни
 * проверить спекой без браузера, ни переиспользовать на странице создания
 * (задача 10 плана), и он неизбежно становится второй записью того же правила.
 *
 * **Единица черновика — единица СТРОКИ**, потому что в ней человек вводит
 * количество: он называет 100 кг, а не 0,1 т. В `BatchPick.quantity` уходит
 * количество в единице ПАРТИИ — границу Р4 переходит `toWarehouseQuantity`, и
 * переходит она ровно в одном месте этого модуля (`draftToPicks`). Обратное
 * направление — `fromWarehouseQuantity` в `pickLimit`. Обе функции домена
 * (`domain/measure.ts`), своей арифметики пересчёта здесь нет.
 */

import { fromWarehouseQuantity, toWarehouseQuantity, type LineMeasure } from '@/domain/measure'
import { roundQuantity } from '@/domain/quantity'
import type { OrderLineAllocation } from '@/types/order'
import type { BatchOffer, BatchPick } from '@/types/warehouse'

/**
 * Сколько взять из каждой партии — в единице СТРОКИ, ключ — `batchId`.
 *
 * Плоская запись, а не массив строк: у партии в черновике ровно одно число, и
 * массив позволил бы двум записям говорить о той же партии разное.
 */
export type BatchPickDraft = Record<string, number>

/**
 * Всё, что счёт берёт у строки заказа.
 *
 * Отдельный тип, а не `OrderItem`: черновику нужны три величины, и перечислены
 * они поимённо — чтобы новое поле строки не начало участвовать в счёте само
 * собой. Та же причина, по которой `ProductMeasureSource` не является
 * `Partial<Product>`.
 */
export interface DraftScope {
  /** Единица строки ИДЕНТИФИКАТОРОМ справочника: снимок меры ключуется ими. */
  lineUomId: string
  /** Снимок меры строки (Р3). `null` — пересчёта нет, множитель 1. */
  measure: LineMeasure | null
  /** Количество строки — то самое M из «выбрано N из M». */
  lineQuantity: number
}

/**
 * Допуск сравнения со свободным — то же число, с каким отказывает сервер.
 *
 * Списан с `batchPickShares` (`services/orderLines.ts`): там отказ звучит как
 * `pick.quantity > offer.free + 1e-9`. Это допуск против мусора двоичной дроби,
 * а не запас: он на три порядка меньше шага округления количеств
 * (`roundQuantity` — шесть знаков).
 */
const FREE_TOLERANCE = 1e-9

/**
 * Начальный черновик — то, что строка уже выбрала руками (Р9).
 *
 * Выбранные доли раскладки помечены `pinned: true`; остальное добрал FIFO, и
 * показывать его выбором было бы неправдой — человек этого не выбирал. Доли
 * лежат в единице СТРОКИ (Р4), то есть ровно в той, в которой черновик и
 * считается: переводить здесь нечего.
 *
 * Две доли одной партии складываются: разбивка упорядочена по партиям, но одна
 * партия может прийти в неё дважды (отгруженная часть и остаток), а в поле
 * ввода число одно.
 */
export function draftFromAllocations(allocations: readonly OrderLineAllocation[]): BatchPickDraft {
  const draft: BatchPickDraft = {}
  for (const allocation of allocations) {
    if (!allocation.pinned || allocation.batchId === null) continue
    draft[allocation.batchId] = roundQuantity(
      (draft[allocation.batchId] ?? 0) + allocation.quantity,
    )
  }
  return draft
}

/**
 * Сколько из этой партии можно взять — в единице СТРОКИ.
 *
 * Число то же самое, которым отказывает сервер: `offer.free`. Выражение списано
 * с `batchPickShares` (`services/orderLines.ts`, отказ `BATCH_PICK_EXCEEDS_FREE`:
 * `pick.quantity > offer.free + 1e-9`), и здесь оно только названо в единице
 * строки — той же функцией границы Р4, что и всё остальное в модуле.
 *
 * Ни вычитания, ни прибавления к `free` тут нет, и это важно: `free` уже
 * посчитано за вычетом ЧУЖИХ резервов и уже включает то, что держит ЭТА строка
 * (`mockGetBatchOffers` зовёт `reservedOn` с `exceptLine`, а своё удержание
 * отдаёт отдельным полем `heldByLine` — для показа, не для счёта). Поправить
 * предел на `heldByLine` значило бы завести второй ответ на вопрос «сколько
 * можно взять», и разошёлся бы он с серверным молча — отказом уже после
 * сохранения.
 */
export function pickLimit(offer: BatchOffer, scope: DraftScope): number {
  return fromWarehouseQuantity(offer.free, scope.lineUomId, scope.measure)
}

/** Введённое по партии больше свободного — тем же сравнением, что у сервера. */
export function exceedsLimit(quantity: number, offer: BatchOffer, scope: DraftScope): boolean {
  return quantity > pickLimit(offer, scope) + FREE_TOLERANCE
}

/**
 * Партии черновика, по которым введено больше свободного.
 *
 * Обход идёт по ПРЕДЛОЖЕНИЯМ, а не по ключам черновика: партия, которой больше
 * нет в списке, предела не имеет вовсе, и мерить против неё нечего — об этом
 * скажет сервер отказом `BATCH_PICK_NOT_FOUND`. Та же причина у `draftToPicks`
 * и `draftSummary` ниже: один обход на весь модуль.
 */
export function overLimitBatches(
  draft: BatchPickDraft,
  offers: readonly BatchOffer[],
  scope: DraftScope,
): string[] {
  return offers
    .filter((offer) => exceedsLimit(draft[offer.batchId] ?? 0, offer, scope))
    .map((offer) => offer.batchId)
}

/** Признак «применять нельзя»: хоть одна партия черновика превышает предел. */
export function draftBlocked(
  draft: BatchPickDraft,
  offers: readonly BatchOffer[],
  scope: DraftScope,
): boolean {
  return overLimitBatches(draft, offers, scope).length > 0
}

/**
 * Черновик → `BatchPick[]`, то есть единица строки → единица ПАРТИИ (Р4).
 *
 * Единственное место модуля, где количество переходит границу в эту сторону, и
 * переходит оно `toWarehouseQuantity`. У товара со складом в тоннах и продажей
 * в килограммах (`prod-003`, коэффициент 1000) 100 кг дают 0,1 т: положить сюда
 * количество в единице СТРОКИ значило бы попросить у склада в тысячу раз больше,
 * чем назвал человек.
 *
 * Нулевые и отрицательные доли не едут: «не выбирал» — это отсутствие пика, а не
 * пик на ноль. Пустой массив при этом остаётся массивом, а не превращается в
 * `null`: `null` — отдельное решение «назад к FIFO», и говорит его кнопка
 * «Авто», а не пустой черновик.
 */
export function draftToPicks(
  draft: BatchPickDraft,
  offers: readonly BatchOffer[],
  scope: DraftScope,
): BatchPick[] {
  const picks: BatchPick[] = []
  for (const offer of offers) {
    const quantity = draft[offer.batchId] ?? 0
    if (!(quantity > 0)) continue
    picks.push({
      batchId: offer.batchId,
      quantity: toWarehouseQuantity(quantity, scope.lineUomId, scope.measure),
    })
  }
  return picks
}

/** Итог выбора: «выбрано N из M», обе величины — в единице СТРОКИ. */
export interface DraftSummary {
  /** N — сумма черновика. */
  selected: number
  /** M — количество строки. */
  total: number
}

/**
 * Итог «выбрано N из M, остальное по FIFO».
 *
 * `selected` складывается в единице строки — в той же, в которой введён каждый
 * член суммы, и в той же, в которой названо `total`. Складывать переведённые в
 * единицу партии числа было бы вторым счётом того же итога.
 */
export function draftSummary(
  draft: BatchPickDraft,
  offers: readonly BatchOffer[],
  scope: DraftScope,
): DraftSummary {
  let selected = 0
  for (const offer of offers) {
    const quantity = draft[offer.batchId] ?? 0
    if (quantity > 0) selected = roundQuantity(selected + quantity)
  }
  return { selected, total: scope.lineQuantity }
}
