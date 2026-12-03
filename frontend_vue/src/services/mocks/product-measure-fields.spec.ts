import { describe, it, expect, afterEach } from 'vitest'
import { ApiRequestError } from '@/types/api'
import { mockGetProduct, mockPatchProduct } from './products'

/**
 * Р7: три поля товара — единица цены, длина хлыста, площадь листа.
 *
 * Карточка отправляет их отдельным PATCH'ем (`ProductCardPage.vue`), потому что
 * `ProductForm` композабла их не объявляет; значит проверяется именно провод:
 * `mockPatchProduct` обязан их сохранить, а не молча выбросить.
 *
 * Восстановление — потому что `STORE` живёт на уровне модуля: без него проба
 * оставила бы `prod-004` с чужими числами для следующего теста.
 */
const ID = 'prod-004'

const original = {
  priceUomId: 'uom-t',
  pieceLengthM: 6,
  pieceAreaM2: null,
} as const

async function restore(): Promise<void> {
  await mockPatchProduct(ID, { ...original })
}

afterEach(restore)

describe('product measure fields travel through PATCH and survive a re-read', () => {
  it('PATCH stores all three and a re-read returns the same numbers and the same priceUomId', async () => {
    const patched = await mockPatchProduct(ID, {
      priceUomId: 'uom-m',
      pieceLengthM: 12,
      pieceAreaM2: 4.5,
    })
    expect(patched.priceUomId).toBe('uom-m')
    expect(patched.pieceLengthM).toBe(12)
    expect(patched.pieceAreaM2).toBe(4.5)

    const reread = await mockGetProduct(ID)
    expect(reread.priceUomId).toBe('uom-m')
    expect(reread.pieceLengthM).toBe(12)
    expect(reread.pieceAreaM2).toBe(4.5)
  })

  it('a cleared field arrives as null and stays null — «not set» is not zero', async () => {
    // Пустое поле карточка нормализует в `null` (`measureOrNull` в `ProductCardPage.vue`)
    // и отправляет именно его. Мок обязан сохранить «не задано» как «не задано»:
    // подставленный ноль значил бы, что у товара нулевая длина хлыста.
    await mockPatchProduct(ID, {
      priceUomId: null,
      pieceLengthM: null,
      pieceAreaM2: null,
    })

    const reread = await mockGetProduct(ID)
    expect(reread.priceUomId).toBeNull()
    expect(reread.pieceLengthM).toBeNull()
    expect(reread.pieceAreaM2).toBeNull()
  })

  it('an empty string is refused, not silently coerced to zero or null', async () => {
    // До мока пустая строка доходить не должна — нормализация ровно одна и она в
    // карточке. Но если дойдёт, ответ обязан быть 422: молчаливый ноль в поле
    // измерения хуже отказа, а молчаливый `null` спрятал бы, что нормализации нет.
    await expect(
      mockPatchProduct(ID, { pieceLengthM: '' as unknown as number }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
    })
  })

  it('a negative length is refused with VALIDATION_ERROR, not silently stored', async () => {
    await expect(mockPatchProduct(ID, { pieceLengthM: -1 })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
    })
    await expect(mockPatchProduct(ID, { pieceLengthM: -1 })).rejects.toBeInstanceOf(ApiRequestError)
  })

  it('a non-finite length is refused with VALIDATION_ERROR', async () => {
    await expect(mockPatchProduct(ID, { pieceLengthM: Number.NaN })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
    })
  })

  it('a negative area is refused with VALIDATION_ERROR', async () => {
    await expect(mockPatchProduct(ID, { pieceAreaM2: -0.5 })).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
    })
  })

  it('an unknown priceUomId is refused with UOM_NOT_FOUND, not stored', async () => {
    await expect(
      mockPatchProduct(ID, { priceUomId: 'uom-no-such-unit-ever' }),
    ).rejects.toMatchObject({
      code: 'UOM_NOT_FOUND',
      status: 422,
    })
    await expect(
      mockPatchProduct(ID, { priceUomId: 'uom-no-such-unit-ever' }),
    ).rejects.toBeInstanceOf(ApiRequestError)
  })
})
