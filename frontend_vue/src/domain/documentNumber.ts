// ВРЕМЕННО (local-llm): до задачи 3 этапа 3 — потом импорт DocumentSeries из types/document.ts
export interface DocumentSeriesCounter {
  prefix: string
  pattern: string
  resetYearly: boolean
  /** последний выданный номер в году `year` */
  lastNumber: number
  year: number
}
// конец ВРЕМЕННО

/**
 * Tokens: {prefix}, {yyyy}, {yy}, {n}, {n:0K} (K — width with leading zeros, 1–9).
 * Unknown token or missing closing brace → RangeError('PATTERN_INVALID: …').
 */
export function formatDocumentNumber(
  pattern: string,
  v: { prefix: string; year: number; n: number },
): string {
  const tokenRegex = /\{([^}]+)\}/g
  let result = ''
  let lastIdx = 0
  let match: RegExpExecArray | null

  while ((match = tokenRegex.exec(pattern)) !== null) {
    result += pattern.slice(lastIdx, match.index)
    const token = match[1] ?? ''

    if (token === 'prefix') {
      result += v.prefix
    } else if (token === 'yyyy') {
      result += String(v.year).padStart(4, '0')
    } else if (token === 'yy') {
      result += String(v.year).slice(-2)
    } else if (token === 'n') {
      result += String(v.n)
    } else if (/^n:0[1-9]$/.test(token)) {
      const width = Number(token.slice(3))
      result += String(v.n).padStart(width, '0')
    } else {
      throw new RangeError(`PATTERN_INVALID: unknown token {${token}}`)
    }

    lastIdx = tokenRegex.lastIndex
  }

  // Append any trailing literal part
  result += pattern.slice(lastIdx)

  // Detect an opening brace without a closing one
  if (/\{[^}]*$/.test(pattern)) {
    throw new RangeError('PATTERN_INVALID: unclosed brace')
  }

  return result
}

/**
 * Returns the next number for a series in the given year.
 * resetYearly && year > series.year → 1
 * otherwise → series.lastNumber + 1
 * year < series.year → RangeError('SERIES_YEAR_IN_PAST: …')
 */
export function nextSeriesNumber(series: DocumentSeriesCounter, year: number): number {
  if (year < series.year) {
    throw new RangeError(`SERIES_YEAR_IN_PAST: ${year}`)
  }
  if (series.resetYearly && year > series.year) {
    return 1
  }
  return series.lastNumber + 1
}
