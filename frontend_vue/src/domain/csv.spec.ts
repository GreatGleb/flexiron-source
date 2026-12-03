import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { decodeText, detectDelimiter, parseCsv } from './csv'
import type { CsvDelimiter, ImportEncoding } from './csv'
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

type FileCase = {
  file: string
  encoding: ImportEncoding | 'auto'
  expectedEncoding: ImportEncoding
  delimiter: CsvDelimiter
  rows: string[][]
}

describe('parseCsv', () => {
  it.each(cases.files as FileCase[])(
    'parses $file ($encoding) correctly',
    ({ file, encoding, expectedEncoding, delimiter, rows }: FileCase) => {
      const decoded = decodeText(readFileSync(file), encoding)
      expect(decoded.encoding).toBe(expectedEncoding)
      expect(parseCsv(decoded.text, delimiter)).toEqual(rows)
    },
  )
})

describe('detectDelimiter — правила задачи (дописано приёмкой)', () => {
  it.each([
    ['ничья ; и , → ;', 'a;b,c', ';'],
    ['ничья , и таб → ,', 'a,b\tc', ','],
    ['разделители внутри кавычек не считаются', '"a;b;c",d', ','],
    ['считается первая непустая строка', '\n\na;b', ';'],
    ['ни одного разделителя → ,', 'abc', ','],
    ['кавычка дюймов посреди поля не прячет разделители', 'Vamzdis 1/2";10;5,5', ';'],
    ['кавычки не в первом поле: запятые описания не считаются', 'x;"a,b,c"', ';'],
    [
      'строка прайса: десятичные запятые в описании в кавычках',
      '123;"Lakštas 1,5x1250x2500, cinkuotas, 0,5 mm";10',
      ';',
    ],
    ['таб и запятые в кавычках второго поля', 'a\t"b,c,d"', '\t'],
    ['поле с переводом строки не обрывает первую строку', '"a\nb";c;d\n1,2,3,4,5', ';'],
  ] as const)('%s', (_name, text, expected) => {
    expect(detectDelimiter(text)).toBe(expected)
  })
})

describe('parseCsv — кавычки (дописано приёмкой)', () => {
  it('кавычка посреди поля — обычный символ и не съедает остаток файла', () => {
    expect(parseCsv('Vamzdis 1/2",3\nkitas,4', ',')).toEqual([
      ['Vamzdis 1/2"', '3'],
      ['kitas', '4'],
    ])
  })

  it('пустое поле в кавычках в конце файла без перевода строки сохраняется', () => {
    expect(parseCsv('a\n""', ',')).toEqual([['a'], ['']])
    expect(parseCsv('a,""', ',')).toEqual([['a', '']])
  })
})
