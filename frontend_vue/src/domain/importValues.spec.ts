import { describe, it, expect } from 'vitest'
import { parseImportNumber, parseImportDate } from './importValues'
import cases from './fixtures/import/cases.json'

describe('parseImportNumber', () => {
  it.each(
    cases.numbers as Array<{
      raw: string
      sep: ',' | '.'
      expected: number | null
    }>,
  )(
    'parses $raw with separator $sep',
    ({ raw, sep, expected }: { raw: string; sep: ',' | '.'; expected: number | null }) => {
      expect(parseImportNumber(raw, sep as ',' | '.')).toBe(expected)
    },
  )
})

describe('parseImportDate', () => {
  it.each(cases.dates as Array<{ raw: string; expected: string | null }>)(
    'parses $raw',
    ({ raw, expected }: { raw: string; expected: string | null }) => {
      expect(parseImportDate(raw)).toBe(expected)
    },
  )
})
