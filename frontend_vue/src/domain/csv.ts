export type ImportEncoding = 'utf-8' | 'windows-1257' | 'windows-1251' | 'iso-8859-13'
export type CsvDelimiter = ',' | ';' | '\t'

export function decodeText(
  bytes: Uint8Array,
  encoding: ImportEncoding | 'auto',
): { text: string; encoding: ImportEncoding } {
  let usedEncoding: ImportEncoding
  let text: string

  if (encoding === 'auto') {
    try {
      const decoder = new TextDecoder('utf-8', { fatal: true })
      text = decoder.decode(bytes)
      usedEncoding = 'utf-8'
    } catch {
      const decoder = new TextDecoder('windows-1257')
      text = decoder.decode(bytes)
      usedEncoding = 'windows-1257'
    }
  } else {
    const decoder = new TextDecoder(encoding)
    text = decoder.decode(bytes)
    usedEncoding = encoding
  }

  // Strip BOM if present
  if (text && text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1)
  }

  return { text, encoding: usedEncoding }
}

export function detectDelimiter(text: string): CsvDelimiter {
  const lines = text.split(/\r?\n/)
  const firstNonEmpty = lines.find((l) => l.trim() !== '') ?? ''
  const counts: Record<CsvDelimiter, number> = { ',': 0, ';': 0, '\t': 0 }

  let inQuotes = false
  for (let i = 0; i < firstNonEmpty.length; i++) {
    const ch = firstNonEmpty[i]
    if (ch === '"') {
      if (inQuotes && firstNonEmpty[i + 1] === '"') {
        i++ // escaped quote
      } else {
        inQuotes = !inQuotes
      }
    } else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) {
      counts[ch as CsvDelimiter]++
    }
  }

  const max = Math.max(counts[';'], counts[','], counts['\t'])
  if (max === 0) return ','
  if (counts[';'] === max) return ';'
  if (counts[','] === max) return ','
  return '\t'
}

export function parseCsv(text: string, delimiter: CsvDelimiter): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let inQuotes = false
  let i = 0

  const pushField = () => {
    row.push(field)
    field = ''
  }
  const pushRow = () => {
    rows.push(row)
    row = []
  }

  while (i < text.length) {
    const ch = text[i]

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        } else {
          inQuotes = false
          i++
          continue
        }
      } else {
        field += ch
        i++
        continue
      }
    }

    if (ch === '"') {
      inQuotes = true
      i++
      continue
    }

    if (ch === delimiter) {
      pushField()
      i++
      continue
    }

    if (ch === '\r' && text[i + 1] === '\n') {
      pushField()
      pushRow()
      i += 2
      continue
    }

    if (ch === '\n') {
      pushField()
      pushRow()
      i++
      continue
    }

    field += ch
    i++
  }

  // handle last line (may not end with newline)
  if (field !== '' || row.length > 0) {
    pushField()
    pushRow()
  }

  // discard trailing empty row if present
  if (rows.length > 0) {
    const lastRow = rows[rows.length - 1]!
    if (lastRow.length === 0) rows.pop()
  }

  return rows
}
