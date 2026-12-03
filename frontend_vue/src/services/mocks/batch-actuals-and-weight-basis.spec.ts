/**
 * Фактические меры партии и две новые константы этапа 1 (решения Р3, Р8, П137 п. 7).
 *
 * Спека поведенческая: она ВЫЗЫВАЕТ моки и утверждает поля, а не ищет
 * подстроки в их тексте. Покрывает:
 *  - PATCH партии сохраняет `actualWeightPerUnitKg` и `pieceLengthM`,
 *    повторное чтение отдаёт те же числа;
 *  - пустое значение (`null`) сохраняется как `null`, а не 0 и не NaN;
 *  - `NaN` с формы (питфолл #25) нормализуется в `null`;
 *  - пустая строка (питфолл #50) нормализуется в `null`;
 *  - отрицательная мера отвергается кодом `VALIDATION_ERROR` (422) — тем
 *    же ядровым кодом, каким мок товара отвечает на негодную меру
 *    (`requireProductMeasureNumber` в `mocks/products.ts`);
 *  - создание партии принимает и сохраняет оба поля;
 *  - PATCH констант сохраняет `lowMarginPercent` и `weightBasis`, повторное
 *    чтение отдаёт оба;
 *  - `weightBasis` вне двух значений отвергается кодом
 *    `CONSTANT_OUT_OF_RANGE` (422) — тем самым, каким сервер отказывает С15;
 *  - не-число в `lowMarginPercent` отказывается тем же кодом, а ОТРИЦАТЕЛЬНОЕ
 *    число принимается: нижней границы у этой константы владелец не назначал
 *    (`api/settings.md`: «числа задаёт владелец, а не константа в коде»), и
 *    мок, отказывая в нём, врал бы о поведении сервера (Л4).
 *
 * Два случая про `lowMarginPercent` разделены намеренно, и это не педантизм.
 * Прежняя редакция отвергала отрицательное значение — граница, которой никто
 * не назначал: в серверном словаре `CONSTANT_BOUNDS` этой константы нет вовсе,
 * а у соседнего `defaultMargin` нижняя граница −100. Такой отказ закреплял
 * в пробе правило, которого нет в продукте, и мешал владельцу поставить
 * отрицательный порог маржи, если он того захочет.
 *
 * Инверсии (журнал `verify-runs/metal-trader-stage1-12d.md`):
 *  - убрать из `mockPatchBatch` присваивание `actualWeightPerUnitKg`
 *    (из `Object.assign` и/или последующего `if (nextWeight !== undefined) …`)
 *    — краснеет `PATCH сохраняет оба поля…` или `NaN с формы… нормализуется
 *    в null`;
 *  - убрать проверку значения `weightBasis` в `mockPatchConstants` — краснеет
 *    `weightBasis вне двух значений отвергается…`.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { ApiRequestError } from '@/types/api'
import { mockCreateBatch, mockGetBatch, mockPatchBatch } from './warehouse'
import { mockGetConstants, mockPatchConstants } from './settings'

let createSeq = 0

/** Свежая партия для каждого случая — мутации одного не текут в соседний. */
async function freshBatchId(): Promise<string> {
  createSeq++
  const batch = await mockCreateBatch({
    productId: 'prod-003',
    batchNumber: `TEST-${createSeq}`,
    lotCode: `LOT-TEST-${createSeq}`,
    quantity: 1,
    uomId: 'uom-t',
    receivedAt: '2026-12-03',
  })
  return batch.id
}

describe('фактические меры партии (Р3)', () => {
  it('PATCH сохраняет оба поля, повторное чтение отдаёт те же числа', async () => {
    const id = await freshBatchId()
    await mockPatchBatch(id, { actualWeightPerUnitKg: 1.48, pieceLengthM: 12 })
    const reread = await mockGetBatch(id)
    expect(reread.actualWeightPerUnitKg).toBe(1.48)
    expect(reread.pieceLengthM).toBe(12)
  })

  it('пустое значение сохраняется как null, а не 0 и не NaN', async () => {
    const id = await freshBatchId()
    // Сначала запись числом, затем очистка — «не замерено» после «замерено»
    // даёт именно null, а не 0.
    await mockPatchBatch(id, { actualWeightPerUnitKg: 1.48, pieceLengthM: 12 })
    await mockPatchBatch(id, { actualWeightPerUnitKg: null, pieceLengthM: null })
    const reread = await mockGetBatch(id)
    expect(reread.actualWeightPerUnitKg).toBeNull()
    expect(reread.pieceLengthM).toBeNull()
  })

  it('NaN с формы (питфолл #25) нормализуется в null', async () => {
    const id = await freshBatchId()
    await mockPatchBatch(id, {
      actualWeightPerUnitKg: Number.NaN as unknown as number,
      pieceLengthM: Number.NaN as unknown as number,
    })
    const reread = await mockGetBatch(id)
    expect(reread.actualWeightPerUnitKg).toBeNull()
    expect(reread.pieceLengthM).toBeNull()
  })

  it('пустая строка с формы (питфолл #50) нормализуется в null', async () => {
    const id = await freshBatchId()
    await mockPatchBatch(id, {
      actualWeightPerUnitKg: '' as unknown as number,
      pieceLengthM: '' as unknown as number,
    })
    const reread = await mockGetBatch(id)
    expect(reread.actualWeightPerUnitKg).toBeNull()
    expect(reread.pieceLengthM).toBeNull()
  })

  it('отрицательная мера отвергается кодом VALIDATION_ERROR (422)', async () => {
    const id = await freshBatchId()
    await expect(mockPatchBatch(id, { actualWeightPerUnitKg: -1 })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
    })
    await expect(mockPatchBatch(id, { pieceLengthM: -0.5 })).rejects.toBeInstanceOf(ApiRequestError)
  })

  it('создание партии принимает и сохраняет оба поля', async () => {
    createSeq++
    const batch = await mockCreateBatch({
      productId: 'prod-003',
      batchNumber: `TEST-CREATE-${createSeq}`,
      lotCode: `LOT-TEST-CREATE-${createSeq}`,
      quantity: 1,
      uomId: 'uom-t',
      receivedAt: '2026-12-03',
      actualWeightPerUnitKg: 1.48,
      pieceLengthM: 12,
    })
    expect(batch.actualWeightPerUnitKg).toBe(1.48)
    expect(batch.pieceLengthM).toBe(12)
    const reread = await mockGetBatch(batch.id)
    expect(reread.actualWeightPerUnitKg).toBe(1.48)
    expect(reread.pieceLengthM).toBe(12)
  })
})

describe('порог низкой маржи и основание веса (Р8, П137)', () => {
  afterEach(() => {
    // Стор настроек общий на весь файл спеки — возвращаем умолчания после
    // каждого случая, чтобы следующий увидел именно то, что сам поставил.
    mockPatchConstants({ lowMarginPercent: 5, weightBasis: 'theoretical' })
  })

  it('PATCH констант сохраняет lowMarginPercent и weightBasis', () => {
    mockPatchConstants({ lowMarginPercent: 12, weightBasis: 'actual' })
    const reread = mockGetConstants()
    expect(reread.lowMarginPercent).toBe(12)
    expect(reread.weightBasis).toBe('actual')
  })

  it('weightBasis вне двух значений отвергается кодом CONSTANT_OUT_OF_RANGE (422)', () => {
    // Оба допустимых значения проходят: они и есть граница определения.
    expect(() => mockPatchConstants({ weightBasis: 'theoretical' })).not.toThrow()
    expect(() => mockPatchConstants({ weightBasis: 'actual' })).not.toThrow()
    // Вне двух — отказ с тем же кодом, что у сервера (С15).
    let caught: unknown
    try {
      mockPatchConstants({ weightBasis: 'guessed' as unknown as 'theoretical' })
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(ApiRequestError)
    expect((caught as ApiRequestError).code).toBe('CONSTANT_OUT_OF_RANGE')
    expect((caught as ApiRequestError).status).toBe(422)
    // Отказ не записал значение в стор.
    expect(mockGetConstants().weightBasis).toBe('actual')
  })

  it('не-число в lowMarginPercent отвергается тем же кодом', () => {
    mockPatchConstants({ lowMarginPercent: 7 })
    let caught: unknown
    try {
      // `NaN` приходит в мок тем же путём, каким приходит с формы
      // (питфолл #25): число ли это — проверяется, а не предполагается.
      mockPatchConstants({ lowMarginPercent: Number.NaN as unknown as number })
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(ApiRequestError)
    expect((caught as ApiRequestError).code).toBe('CONSTANT_OUT_OF_RANGE')
    // Отказ не записал значение в стор: 7 осталось на месте.
    expect(mockGetConstants().lowMarginPercent).toBe(7)
  })

  it('отрицательный lowMarginPercent принимается: делового предела у него нет', () => {
    // Владелец не назначал этой константе нижней границы — ни в серверном
    // словаре `CONSTANT_BOUNDS`, ни в контракте. Отказывать в отрицательном
    // значило бы завести предел за него, и проба закрепила бы это как норму.
    expect(() => mockPatchConstants({ lowMarginPercent: -1 })).not.toThrow()
    expect(mockGetConstants().lowMarginPercent).toBe(-1)
  })
})
