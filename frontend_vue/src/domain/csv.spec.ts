import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { decodeText, detectDelimiter, parseCsv } from './csv'
import type { CsvDelimiter } from './csv'
import cases from './fixtures/import/cases.json'

describe('decodeText', () => {
  it('auto detects UTF-8 with BOM and strips it', () => {
    const bytes = readFileSync('src/domain/fixtures/import/utf8-bom-semicolon.csv')
    const { text, encoding } = decodeText(bytes, 'auto')
    expect(encoding).toBe('utf-8')
    expect(text.startsWith('kodas')).toBe(true)
  })

  it('auto falls back to windows-1257 for non‑UTF‑8 bytes', () => {
    const bytes = readFileSync('src/domain/fixtures/import/windows-1257.csv')
    const { encoding } = decodeText(bytes, 'auto')
    expect(encoding).toBe('windows-1257')
  })

  it('explicit encoding works and does not strip BOM when not present', () => {
    const bytes = readFileSync('src/domain/fixtures/import/crlf-trailing.csv')
    const { encoding, text } = decodeText(bytes, 'utf-8')
    expect(encoding).toBe('utf-8')
    expect(text).toContain('kodas')
  })

  it('explicit windows-1257 encoding works and does not strip BOM when not present', () => {
    const bytes = readFileSync('src/domain/fixtures/import/windows-1257.csv')
    const { encoding, text } = decodeText(bytes, 'windows-1257')
    expect(encoding).toBe('windows-1257')
    expect(text).toContain('kodas')
    expect(text).toContain('ą')
  })
})

describe('detectDelimiter', () => {
  it.each(cases.files as Array<{ file: string; delimiter: string }>)(
    'detects delimiter for $file',
    ({ file, delimiter }: { file: string; delimiter: string }) => {
      const bytes = readFileSync(file)
      const { text } = decodeText(bytes, 'auto')
      expect(detectDelimiter(text)).toBe(delimiter)
    },
  )
})

describe('parseCsv', () => {
  it.each(cases.files as Array<{ file: string; delimiter: string; rows: string[][] }>)(
    'parses $file correctly',
    ({ file, delimiter, rows }: { file: string; delimiter: string; rows: string[][] }) => {
      const bytes = readFileSync(file)
      const { text } = decodeText(bytes, 'auto')
      // Ensure the delimiter from the fixture is a valid CsvDelimiter
      if (![';', ',', '\t'].includes(delimiter)) {
        throw new Error(`Invalid delimiter ${delimiter}`)
      }
      const parsed = parseCsv(text, delimiter as CsvDelimiter)
      expect(parsed).toEqual(rows)
    },
  )
})
