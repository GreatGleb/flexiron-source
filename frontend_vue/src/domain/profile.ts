import { roundQuantity } from './quantity'

export type ProfileShape =
  | 'round_bar'
  | 'square_bar'
  | 'hex_bar'
  | 'flat_bar'
  | 'round_tube'
  | 'rect_tube'
  | 'sheet'
  | 'angle'
  | 'channel'
  | 'beam'
  | 'rebar'
  | 'other'

export interface ProductProfile {
  shape: ProfileShape
  /** мм; t2 — вторая толщина (стенка) у beam и channel */
  dimsMm: { d?: number; a?: number; b?: number; t?: number; t2?: number }
  gradeId: string | null
  weightSource: 'formula' | 'table'
}

export type MaterialGroup =
  | 'steel'
  | 'stainless'
  | 'aluminium'
  | 'copper'
  | 'brass'
  | 'titanium'
  | 'other'

export interface Grade {
  id: string
  name: string
  materialGroup: MaterialGroup
  densityKgM3: number
}

export type DimKey = 'd' | 'a' | 'b' | 't' | 't2'
export type ProfileFailure = 'no_formula' | 'dimension_missing' | 'no_density'
export type Result = { ok: true; value: number } | { ok: false; reason: ProfileFailure }

export const PROFILE_DIMENSIONS: Record<
  ProfileShape,
  { required: readonly DimKey[]; optional: readonly DimKey[] }
> = {
  round_bar: { required: ['d'], optional: [] },
  square_bar: { required: ['a'], optional: [] },
  hex_bar: { required: ['a'], optional: [] },
  flat_bar: { required: ['a', 't'], optional: [] },
  round_tube: { required: ['d', 't'], optional: [] },
  rect_tube: { required: ['a', 'b', 't'], optional: [] },
  sheet: { required: ['t'], optional: ['a', 'b'] },
  angle: { required: ['a', 'b', 't'], optional: [] },
  channel: { required: ['a', 'b', 't', 't2'], optional: [] },
  beam: { required: ['a', 'b', 't', 't2'], optional: [] },
  rebar: { required: ['d'], optional: [] },
  other: { required: [], optional: [] },
}

/** Первый обязательный ключ формы (в порядке таблицы), который отсутствует или ≤ 0; иначе null. */
export function missingDimension(p: ProductProfile): DimKey | null {
  const { required } = PROFILE_DIMENSIONS[p.shape]
  for (const key of required) {
    const val = p.dimsMm[key as keyof typeof p.dimsMm]
    if (val === undefined || val <= 0) {
      return key
    }
  }
  return null
}

/** Площадь сечения в мм² */
export function sectionAreaMm2(p: ProductProfile): Result {
  // Формулы только для указанных форм
  const shape = p.shape
  if (
    !['round_bar', 'square_bar', 'hex_bar', 'flat_bar', 'round_tube', 'rect_tube'].includes(shape)
  ) {
    return { ok: false, reason: 'no_formula' }
  }

  const missing = missingDimension(p)
  if (missing) {
    return { ok: false, reason: 'dimension_missing' }
  }

  const d = p.dimsMm.d ?? 0
  const a = p.dimsMm.a ?? 0
  const b = p.dimsMm.b ?? 0
  const t = p.dimsMm.t ?? 0

  let area = 0
  switch (shape) {
    case 'round_bar':
      area = (Math.PI * d * d) / 4
      break
    case 'square_bar':
      area = a * a
      break
    case 'hex_bar':
      area = (Math.sqrt(3) / 2) * a * a
      break
    case 'flat_bar':
      area = a * t
      break
    case 'round_tube':
      area = Math.PI * (d - t) * t
      break
    case 'rect_tube':
      area = 2 * t * (a + b) - 4 * t * t
      break
  }
  return { ok: true, value: area }
}

/** Теоретический вес (кг/м) по формуле */
export function theoreticalKgPerM(p: ProductProfile, densityKgM3: number | null): Result {
  if (
    !['round_bar', 'square_bar', 'hex_bar', 'flat_bar', 'round_tube', 'rect_tube'].includes(p.shape)
  ) {
    return { ok: false, reason: 'no_formula' }
  }

  const missing = missingDimension(p)
  if (missing) {
    return { ok: false, reason: 'dimension_missing' }
  }

  if (densityKgM3 === null || densityKgM3 <= 0) {
    return { ok: false, reason: 'no_density' }
  }

  const areaRes = sectionAreaMm2(p)
  if (!areaRes.ok) {
    // Should not happen because we already checked formula & dimensions
    return areaRes
  }

  const kgPerM = areaRes.value * 1e-6 * densityKgM3
  return { ok: true, value: roundQuantity(kgPerM) }
}

/** Вес листа (кг/м²) */
export function sheetKgPerM2(p: ProductProfile, densityKgM3: number | null): Result {
  if (p.shape !== 'sheet') {
    return { ok: false, reason: 'no_formula' }
  }

  const missing = missingDimension(p)
  if (missing) {
    return { ok: false, reason: 'dimension_missing' }
  }

  if (densityKgM3 === null || densityKgM3 <= 0) {
    return { ok: false, reason: 'no_density' }
  }

  const t = p.dimsMm.t ?? 0
  const kgPerM2 = (t / 1000) * densityKgM3
  return { ok: true, value: roundQuantity(kgPerM2) }
}

/** кг на ОДНУ складскую единицу */
export function weightPerWarehouseUnitFromProfile(input: {
  profile: ProductProfile
  densityKgM3: number | null
  warehouseUomId: string
  pieceLengthM: number | null
  pieceAreaM2: number | null
}): Result {
  const { profile, densityKgM3, warehouseUomId, pieceLengthM, pieceAreaM2 } = input

  switch (warehouseUomId) {
    case 'uom-m': {
      const res = theoreticalKgPerM(profile, densityKgM3)
      return res
    }
    case 'uom-m2': {
      const res = sheetKgPerM2(profile, densityKgM3)
      return res
    }
    case 'uom-pcs': {
      if (profile.shape === 'sheet') {
        // лист: нужен кусок площади
        if (pieceAreaM2 === null) {
          return { ok: false, reason: 'dimension_missing' }
        }
        const base = sheetKgPerM2(profile, densityKgM3)
        if (!base.ok) return base
        const total = base.value * pieceAreaM2
        return { ok: true, value: roundQuantity(total) }
      } else {
        // прочие профили: нужен кусок длины
        if (pieceLengthM === null) {
          return { ok: false, reason: 'dimension_missing' }
        }
        const base = theoreticalKgPerM(profile, densityKgM3)
        if (!base.ok) return base
        const total = base.value * pieceLengthM
        return { ok: true, value: roundQuantity(total) }
      }
    }
    default:
      return { ok: false, reason: 'no_formula' }
  }
}

/** Возвращает плотность из списка марок */
export function gradeDensityKgM3(gradeId: string | null, grades: Grade[]): number | null {
  if (gradeId === null) return null
  const grade = grades.find((g) => g.id === gradeId)
  return grade ? grade.densityKgM3 : null
}
