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

const DELIMITERS_BY_PRIORITY: readonly CsvDelimiter[] = [';', ',', '\t']

function isDelimiter(ch: string | undefined): ch is CsvDelimiter {
  return ch === ';' || ch === ',' || ch === '\t'
}

/** Начало первой непустой строки (строка из одних пробелов — пустая). */
function firstNonEmptyLineStart(text: string): number {
  let start = 0
  for (;;) {
    const nl = text.indexOf('\n', start)
    const line = text.slice(start, nl === -1 ? text.length : nl)
    if (line.trim() !== '' || nl === -1) return start
    start = nl + 1
  }
}

/** Разделитель по первой непустой строке: считаются `;`, `,` и таб вне двойных кавычек.
 *
 *  Правило кавычек то же, что в `parseCsv`: кавычка открывает поле только в начале поля, посреди
 *  поля она — обычный символ («Vamzdis 1/2"» — дюймы). Разделитель ещё неизвестен, поэтому
 *  началом поля считается начало строки и место сразу после ЛЮБОГО из трёх разделителей.
 *  Перебирать кандидатов через `parseCsv` нельзя: при «чужом» кандидате кавычка второго поля
 *  оказывается посреди поля, и разделители внутри кавычек засчитываются.
 *  Строка читается до перевода строки вне кавычек — поле с переводом строки её не обрывает. */
export function detectDelimiter(text: string): CsvDelimiter {
  const counts: Record<CsvDelimiter, number> = { ';': 0, ',': 0, '\t': 0 }
  let inQuotes = false
  let fieldStart = true
  for (let i = firstNonEmptyLineStart(text); i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') i++
        else inQuotes = false
      }
      continue
    }
    if (ch === '\n' || ch === '\r') break
    if (ch === '"' && fieldStart) {
      inQuotes = true
      fieldStart = false
    } else if (isDelimiter(ch)) {
      counts[ch]++
      fieldStart = true
    } else {
      fieldStart = false
    }
  }

  let best: CsvDelimiter = ','
  let bestCount = 0
  for (const delimiter of DELIMITERS_BY_PRIORITY) {
    // строго больше: при равенстве остаётся более ранний по приоритету
    if (counts[delimiter] > bestCount) {
      best = delimiter
      bestCount = counts[delimiter]
    }
  }
  return best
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
    if (ch === '"' && field === '') {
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
