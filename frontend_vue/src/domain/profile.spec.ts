import { describe, expect, test } from 'vitest'
import {
  PROFILE_DIMENSIONS,
  missingDimension,
  sectionAreaMm2,
  theoreticalKgPerM,
  sheetKgPerM2,
  weightPerWarehouseUnitFromProfile,
  gradeDensityKgM3,
  type ProductProfile,
  type Grade,
} from './profile'

const profileRoundBar: ProductProfile = {
  shape: 'round_bar',
  dimsMm: { d: 20 },
  gradeId: null,
  weightSource: 'formula',
}

describe('PROFILE_DIMENSIONS', () => {
  test('contains exactly 12 shapes', () => {
    expect(Object.keys(PROFILE_DIMENSIONS)).toHaveLength(12)
  })
  test('uom-pcs without length returns dimension_missing', () => {
    const res = weightPerWarehouseUnitFromProfile({
      profile: profileRoundBar,
      densityKgM3: 7850,
      warehouseUomId: 'uom-pcs',
      pieceLengthM: null,
      pieceAreaM2: null,
    })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.reason).toBe('dimension_missing')
    }
  })
})

describe('missingDimension', () => {
  test('beam without t2 returns t2', () => {
    const p: ProductProfile = {
      shape: 'beam',
      dimsMm: { a: 100, b: 200, t: 10 },
      gradeId: null,
      weightSource: 'formula',
    }
    expect(missingDimension(p)).toBe('t2')
  })

  test('sheet without a/b returns null', () => {
    const p: ProductProfile = {
      shape: 'sheet',
      dimsMm: { t: 3 },
      gradeId: null,
      weightSource: 'formula',
    }
    expect(missingDimension(p)).toBeNull()
  })

  test('other shape returns null', () => {
    const p: ProductProfile = {
      shape: 'other',
      dimsMm: {},
      gradeId: null,
      weightSource: 'formula',
    }
    expect(missingDimension(p)).toBeNull()
  })

  test('round_bar with d:0 returns d', () => {
    const p: ProductProfile = {
      shape: 'round_bar',
      dimsMm: { d: 0 },
      gradeId: null,
      weightSource: 'formula',
    }
    expect(missingDimension(p)).toBe('d')
  })
})

describe('sectionAreaMm2', () => {
  test('round_bar area', () => {
    const p: ProductProfile = {
      shape: 'round_bar',
      dimsMm: { d: 10 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = sectionAreaMm2(p)
    expect(res.ok).toBe(true)
    if (res.ok) {
      // π·10²/4 = 78.53981633974483
      expect(res.value).toBeCloseTo(78.53981633974483, 6)
    }
  })

  test('square_bar area', () => {
    const p: ProductProfile = {
      shape: 'square_bar',
      dimsMm: { a: 5 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = sectionAreaMm2(p)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.value).toBeCloseTo(25, 6)
    }
  })

  test('hex_bar area', () => {
    const p: ProductProfile = {
      shape: 'hex_bar',
      dimsMm: { a: 4 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = sectionAreaMm2(p)
    expect(res.ok).toBe(true)
    if (res.ok) {
      // (√3/2)·4² = 13.856406460551018
      expect(res.value).toBeCloseTo(13.856406460551018, 6)
    }
  })

  test('flat_bar area', () => {
    const p: ProductProfile = {
      shape: 'flat_bar',
      dimsMm: { a: 8, t: 2 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = sectionAreaMm2(p)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.value).toBeCloseTo(16, 6)
    }
  })

  test('round_tube area', () => {
    const p: ProductProfile = {
      shape: 'round_tube',
      dimsMm: { d: 60, t: 3 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = sectionAreaMm2(p)
    expect(res.ok).toBe(true)
    if (res.ok) {
      // π·(d−t)·t = π·57·3
      // π·57·3 = 537.2123437638546
      expect(res.value).toBeCloseTo(537.2123437638546, 6)
    }
  })

  test('rect_tube area', () => {
    const p: ProductProfile = {
      shape: 'rect_tube',
      dimsMm: { a: 50, b: 30, t: 4 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = sectionAreaMm2(p)
    expect(res.ok).toBe(true)
    if (res.ok) {
      // 2t(a+b)−4t²
      // 2·4·(50+30) − 4·4² = 576
      expect(res.value).toBeCloseTo(576, 6)
    }
  })

  test('angle returns no_formula', () => {
    const p: ProductProfile = {
      shape: 'angle',
      dimsMm: { a: 10, b: 5, t: 2 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = sectionAreaMm2(p)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.reason).toBe('no_formula')
    }
  })
})

describe('theoreticalKgPerM', () => {
  test('round_tube 60×3, density 7850 → ~4.217 kg/m', () => {
    const p: ProductProfile = {
      shape: 'round_tube',
      dimsMm: { d: 60, t: 3 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = theoreticalKgPerM(p, 7850)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.value).toBeCloseTo(4.217, 3)
    }
  })

  test('missing dimension returns dimension_missing', () => {
    const p: ProductProfile = {
      shape: 'round_bar',
      dimsMm: { d: 0 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = theoreticalKgPerM(p, 7850)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.reason).toBe('dimension_missing')
    }
  })

  test('no density returns no_density', () => {
    const p: ProductProfile = {
      shape: 'square_bar',
      dimsMm: { a: 10 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = theoreticalKgPerM(p, null)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.reason).toBe('no_density')
    }
  })

  test('no formula returns no_formula', () => {
    const p: ProductProfile = {
      shape: 'angle',
      dimsMm: { a: 10, b: 5, t: 2 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = theoreticalKgPerM(p, 7850)
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.reason).toBe('no_formula')
    }
  })
})

describe('sheetKgPerM2', () => {
  test('sheet 3mm, density 7850 → 23.55 kg/m²', () => {
    const p: ProductProfile = {
      shape: 'sheet',
      dimsMm: { t: 3 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = sheetKgPerM2(p, 7850)
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.value).toBeCloseTo(23.55, 2)
    }
  })
})

describe('weightPerWarehouseUnitFromProfile', () => {
  const profileRoundBar: ProductProfile = {
    shape: 'round_bar',
    dimsMm: { d: 20 },
    gradeId: null,
    weightSource: 'formula',
  }

  test('uom-m uses theoreticalKgPerM', () => {
    const res = weightPerWarehouseUnitFromProfile({
      profile: profileRoundBar,
      densityKgM3: 7850,
      warehouseUomId: 'uom-m',
      pieceLengthM: null,
      pieceAreaM2: null,
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      // area = π*20²/4 = 314.159..., kg/m = area*1e-6*7850 ≈ 2.466
      expect(res.value).toBeCloseTo(2.466, 3)
    }
  })

  test('uom-m2 uses sheetKgPerM2', () => {
    const sheetProfile: ProductProfile = {
      shape: 'sheet',
      dimsMm: { t: 3 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = weightPerWarehouseUnitFromProfile({
      profile: sheetProfile,
      densityKgM3: 7850,
      warehouseUomId: 'uom-m2',
      pieceLengthM: null,
      pieceAreaM2: null,
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.value).toBeCloseTo(23.55, 2)
    }
  })

  test('uom-pcs for bar uses length', () => {
    const res = weightPerWarehouseUnitFromProfile({
      profile: profileRoundBar,
      densityKgM3: 7850,
      warehouseUomId: 'uom-pcs',
      pieceLengthM: 6,
      pieceAreaM2: null,
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      // kg/m ≈ 2.466150 * 6 ≈ 14.7969
      expect(res.value).toBeCloseTo(14.7969, 3)
    }
  })

  test('uom-pcs for sheet uses area', () => {
    const sheetProfile: ProductProfile = {
      shape: 'sheet',
      dimsMm: { t: 3 },
      gradeId: null,
      weightSource: 'formula',
    }
    const res = weightPerWarehouseUnitFromProfile({
      profile: sheetProfile,
      densityKgM3: 7850,
      warehouseUomId: 'uom-pcs',
      pieceLengthM: null,
      pieceAreaM2: 3,
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      // 23.55 * 3 ≈ 70.65
      expect(res.value).toBeCloseTo(70.65, 2)
    }
  })

  test('unknown uom returns no_formula', () => {
    const res = weightPerWarehouseUnitFromProfile({
      profile: profileRoundBar,
      densityKgM3: 7850,
      warehouseUomId: 'uom-kg',
      pieceLengthM: null,
      pieceAreaM2: null,
    })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.reason).toBe('no_formula')
    }
  })
})

describe('отказы и округление — дописано приёмкой', () => {
  const bar = (dimsMm: ProductProfile['dimsMm'], shape: ProductProfile['shape'] = 'round_bar') =>
    ({ shape, dimsMm, gradeId: null, weightSource: 'formula' }) satisfies ProductProfile
  const sheet = bar({ t: 3 }, 'sheet')
  const angle = bar({ a: 50, b: 50, t: 5 }, 'angle')
  const reason = (r: ReturnType<typeof theoreticalKgPerM>) => (r.ok ? `ok ${r.value}` : r.reason)
  const perUnit = (
    profile: ProductProfile,
    warehouseUomId: string,
    piece: { len?: number | null; area?: number | null; density?: number | null } = {},
  ) =>
    weightPerWarehouseUnitFromProfile({
      profile,
      densityKgM3: piece.density === undefined ? 7850 : piece.density,
      warehouseUomId,
      pieceLengthM: piece.len ?? null,
      pieceAreaM2: piece.area ?? null,
    })

  test('площадь не округляется: π·10²/4 = 78.53981633974483 целиком, не 78.539816', () => {
    expect(sectionAreaMm2(bar({ d: 10 }))).toEqual({ ok: true, value: 78.53981633974483 })
  })

  test('итоговый вес округляется до 6 знаков: π·20²/4 мм² × 7850e-6 = 2.4661502… → 2.46615', () => {
    expect(theoreticalKgPerM(bar({ d: 20 }), 7850)).toEqual({ ok: true, value: 2.46615 })
  })

  test('округляется только итог штуки: 2.4661502330… × 6 = 14.7969013… → 14.796901, не 2.46615 × 6', () => {
    expect(perUnit(bar({ d: 20 }), 'uom-pcs', { len: 6 })).toEqual({ ok: true, value: 14.796901 })
  })

  test('плотность 0 → no_density', () => {
    expect(reason(theoreticalKgPerM(bar({ d: 20 }), 0))).toBe('no_density')
    expect(reason(sheetKgPerM2(sheet, 0))).toBe('no_density')
  })

  test('sheetKgPerM2 у формы не sheet → no_formula', () => {
    expect(reason(sheetKgPerM2(bar({ d: 20 }), 7850))).toBe('no_formula')
  })

  test('стенка трубы ≥ половины габарита → dimension_missing', () => {
    // круглая: 2·5 ≥ 10; профильная: 2·10 ≥ min(40, 20)
    expect(reason(sectionAreaMm2(bar({ d: 10, t: 5 }, 'round_tube')))).toBe('dimension_missing')
    expect(reason(sectionAreaMm2(bar({ a: 40, b: 20, t: 10 }, 'rect_tube')))).toBe(
      'dimension_missing',
    )
    // чуть тоньше границы — считается: π·(10−4.9)·4.9 > 0
    expect(sectionAreaMm2(bar({ d: 10, t: 4.9 }, 'round_tube')).ok).toBe(true)
  })

  test('uom-t → no_formula', () => {
    expect(reason(perUnit(bar({ d: 20 }), 'uom-t'))).toBe('no_formula')
  })

  test('uom-pcs: формулы нет раньше, чем нет длины — уголок без длины → no_formula', () => {
    expect(reason(perUnit(angle, 'uom-pcs'))).toBe('no_formula')
  })

  test('uom-pcs: размер раньше плотности — нет ни длины, ни плотности → dimension_missing', () => {
    expect(reason(perUnit(bar({ d: 20 }), 'uom-pcs', { density: null }))).toBe('dimension_missing')
    expect(reason(perUnit(bar({ d: 20 }), 'uom-pcs', { len: 6, density: null }))).toBe('no_density')
  })

  test('uom-pcs: длина или площадь штуки ≤ 0 → dimension_missing', () => {
    expect(reason(perUnit(bar({ d: 20 }), 'uom-pcs', { len: 0 }))).toBe('dimension_missing')
    expect(reason(perUnit(sheet, 'uom-pcs', { area: -3 }))).toBe('dimension_missing')
  })
})

describe('gradeDensityKgM3', () => {
  const grades: Grade[] = [
    { id: 'g1', name: 'Grade 1', materialGroup: 'steel', densityKgM3: 7850 },
    { id: 'g2', name: 'Grade 2', materialGroup: 'aluminium', densityKgM3: 2700 },
  ]

  test('found grade returns density', () => {
    expect(gradeDensityKgM3('g1', grades)).toBe(7850)
  })

  test('missing grade returns null', () => {
    expect(gradeDensityKgM3('g3', grades)).toBeNull()
  })

  test('null gradeId returns null', () => {
    expect(gradeDensityKgM3(null, grades)).toBeNull()
  })
})
