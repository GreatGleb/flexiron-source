import { roundQuantity } from './quantity'

// ВРЕМЕННО (local-llm): до задачи 2 этапа 4 — потом импорт из types/product.ts и types/settings.ts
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
// конец ВРЕМЕННО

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

/** Формы, у которых площадь сечения считается формулой. Единственный список: лист идёт через
 *  `sheetKgPerM2`, остальные формы — только табличный вес. */
const FORMULA_SHAPES: readonly ProfileShape[] = [
  'round_bar',
  'square_bar',
  'hex_bar',
  'flat_bar',
  'round_tube',
  'rect_tube',
]

const NO_FORMULA: Result = { ok: false, reason: 'no_formula' }
const DIMENSION_MISSING: Result = { ok: false, reason: 'dimension_missing' }
const NO_DENSITY: Result = { ok: false, reason: 'no_density' }

function hasDensity(densityKgM3: number | null): densityKgM3 is number {
  return densityKgM3 !== null && densityKgM3 > 0
}

/** Стенка трубы не может быть толще половины меньшего габарита: такой трубы не бывает, а формула
 *  дала бы отрицательную или заниженную площадь. Считается как отсутствующий размер. */
function impossibleWall(shape: ProfileShape, d: number, a: number, b: number, t: number): boolean {
  if (shape === 'round_tube') return 2 * t >= d
  if (shape === 'rect_tube') return 2 * t >= Math.min(a, b)
  return false
}

/** Площадь сечения в мм² */
export function sectionAreaMm2(p: ProductProfile): Result {
  const shape = p.shape
  if (!FORMULA_SHAPES.includes(shape)) return NO_FORMULA
  if (missingDimension(p) !== null) return DIMENSION_MISSING

  const d = p.dimsMm.d ?? 0
  const a = p.dimsMm.a ?? 0
  const b = p.dimsMm.b ?? 0
  const t = p.dimsMm.t ?? 0
  if (impossibleWall(shape, d, a, b, t)) return DIMENSION_MISSING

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

/** Округляется только итоговый вес; промежуточные значения идут без округления. */
function rounded(r: Result): Result {
  return r.ok ? { ok: true, value: roundQuantity(r.value) } : r
}

function kgPerMExact(p: ProductProfile, densityKgM3: number | null): Result {
  const area = sectionAreaMm2(p)
  if (!area.ok) return area
  if (!hasDensity(densityKgM3)) return NO_DENSITY
  return { ok: true, value: area.value * 1e-6 * densityKgM3 }
}

function sheetKgPerM2Exact(p: ProductProfile, densityKgM3: number | null): Result {
  if (p.shape !== 'sheet') return NO_FORMULA
  if (missingDimension(p) !== null) return DIMENSION_MISSING
  if (!hasDensity(densityKgM3)) return NO_DENSITY
  const t = p.dimsMm.t ?? 0
  return { ok: true, value: (t / 1000) * densityKgM3 }
}

/** Теоретический вес (кг/м) по формуле */
export function theoreticalKgPerM(p: ProductProfile, densityKgM3: number | null): Result {
  return rounded(kgPerMExact(p, densityKgM3))
}

/** Вес листа (кг/м²) */
export function sheetKgPerM2(p: ProductProfile, densityKgM3: number | null): Result {
  return rounded(sheetKgPerM2Exact(p, densityKgM3))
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
      // Лист — кг/м² × площадь штуки, остальное — кг/м × длина штуки.
      const isSheet = profile.shape === 'sheet'
      const base = isSheet
        ? sheetKgPerM2Exact(profile, densityKgM3)
        : kgPerMExact(profile, densityKgM3)
      // Порядок отказов задачи: формулы нет → размера нет → плотности нет. Размер штуки — тоже
      // размер, поэтому он проверяется раньше плотности, но после формулы.
      if (!base.ok && base.reason !== 'no_density') return base
      const piece = isSheet ? pieceAreaM2 : pieceLengthM
      if (piece === null || piece <= 0) return DIMENSION_MISSING
      if (!base.ok) return base
      return rounded({ ok: true, value: base.value * piece })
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
