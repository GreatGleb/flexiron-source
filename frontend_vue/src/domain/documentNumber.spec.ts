import { describe, expect, it } from 'vitest'
import { formatDocumentNumber, nextSeriesNumber } from './documentNumber'

describe('formatDocumentNumber – token handling', () => {
  it('replaces all known tokens', () => {
    const pattern = '{prefix}{yyyy}-{n:05}'
    const result = formatDocumentNumber(pattern, { prefix: 'SF', year: 2026, n: 7 })
    expect(result).toBe('SF2026-00007')
  })

  it('does not truncate when number exceeds width', () => {
    const pattern = '{n:03}'
    const result = formatDocumentNumber(pattern, { prefix: '', year: 2022, n: 12345 })
    expect(result).toBe('12345')
  })

  it('throws on unknown token', () => {
    expect(() => formatDocumentNumber('{foo}', { prefix: '', year: 2022, n: 1 })).toThrow(
      /^PATTERN_INVALID: /,
    )
  })

  it('throws on unclosed brace', () => {
    expect(() => formatDocumentNumber('{n', { prefix: '', year: 2022, n: 1 })).toThrow(
      /^PATTERN_INVALID: /,
    )
  })

  // New token tests
  it('handles {yy} token (two‑digit year)', () => {
    const pattern = '{prefix}{yy}-{n}'
    const result = formatDocumentNumber(pattern, { prefix: 'AB', year: 2026, n: 3 })
    expect(result).toBe('AB26-3')
  })

  it('handles {n} token without width', () => {
    const pattern = '{prefix}{yyyy}-{n}'
    const result = formatDocumentNumber(pattern, { prefix: 'CD', year: 2025, n: 42 })
    expect(result).toBe('CD2025-42')
  })
})

describe('nextSeriesNumber – logic', () => {
  it('returns 1 when resetting yearly and year advanced', () => {
    const series = { prefix: 'SF', pattern: '', resetYearly: true, lastNumber: 99, year: 2025 }
    expect(nextSeriesNumber(series, 2026)).toBe(1)
  })

  it('increments without reset', () => {
    const series = { prefix: 'SF', pattern: '', resetYearly: false, lastNumber: 5, year: 2024 }
    expect(nextSeriesNumber(series, 2024)).toBe(6)
  })

  it('throws on past year ', () => {
    const series = { prefix: 'SF', pattern: '', resetYearly: false, lastNumber: 10, year: 2025 }
    expect(() => nextSeriesNumber(series, 2024)).toThrow(/^SERIES_YEAR_IN_PAST: /)
  })

  // New test: year advances but resetYearly is false – should return lastNumber + 1
  it('year advances with resetYearly false → returns lastNumber + 1', () => {
    const series = { prefix: 'SF', pattern: '', resetYearly: false, lastNumber: 99, year: 2025 }
    expect(nextSeriesNumber(series, 2026)).toBe(100)
  })
})

describe('дописано приёмкой', () => {
  it('тот же год при resetYearly: true → lastNumber + 1, а не сброс', () => {
    const series = { prefix: 'SF', pattern: '', resetYearly: true, lastNumber: 41, year: 2026 }
    expect(nextSeriesNumber(series, 2026)).toBe(42)
  })

  it('ширина {n:0K} — только K от 1 до 9', () => {
    const v = { prefix: '', year: 2026, n: 7 }
    expect(formatDocumentNumber('{n:09}', v)).toBe('000000007')
    expect(() => formatDocumentNumber('{n:010}', v)).toThrow(/^PATTERN_INVALID: /)
    expect(() => formatDocumentNumber('{n:00}', v)).toThrow(/^PATTERN_INVALID: /)
  })
})
