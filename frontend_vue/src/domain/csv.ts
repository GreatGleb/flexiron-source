// ВРЕМЕННО (local-llm): до задачи 2 этапа 4а — потом импорт из types/import.ts
export type ImportEncoding = 'utf-8' | 'windows-1257' | 'windows-1251' | 'iso-8859-13'
export type CsvDelimiter = ',' | ';' | '\t'
// конец ВРЕМЕННО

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
  // Поле начиналось с кавычки: отличает пустое поле в кавычках `""` от отсутствия поля.
  let quoted = false
  let i = 0

  const pushField = () => {
    row.push(field)
    field = ''
    quoted = false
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

    // Кавычка открывает поле в кавычках только в начале поля. Посреди поля она — обычный символ:
    // «Vamzdis 1/2"» — полдюйма, а не начало кавычек, которое съело бы остаток файла.
    if (ch === '"' && field === '' && !quoted) {
      inQuotes = true
      quoted = true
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

  // Последняя строка без перевода строки в конце. Перевод строки в конце файла её не создаёт:
  // после него поле пустое, не в кавычках, и строка пуста — она отбрасывается.
  if (field !== '' || quoted || row.length > 0) {
    pushField()
    pushRow()
  }

  return rows
}
