export function parseImportNumber(raw: string, decimalSeparator: ',' | '.'): number | null {
  if (raw.trim() === '') return null
  // Разряды — только пробел и неразрывный пробел U+00A0; таб или перевод строки внутри числа
  // разрядом не считается, и такая строка не пройдёт проверку формата ниже.
  const trimmed = raw.trim().replace(/[ \u00A0]/g, '')

  // Determine thousands separator
  const thousandsSep = decimalSeparator === ',' ? '.' : ','
  const cleaned = trimmed.split(thousandsSep).join('').replace(decimalSeparator, '.')

  // Validate numeric format
  if (!/^-?\d+(\.\d+)?$/.test(cleaned)) return null

  const num = Number(cleaned)
  if (!Number.isFinite(num)) return null
  return num
}

export function parseImportDate(raw: string): string | null {
  const s = raw.trim()
  if (s === '') return null

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (isoMatch) {
    const yStr = isoMatch[1]!
    const mStr = isoMatch[2]!
    const dStr = isoMatch[3]!
    const y = Number(yStr)
    const m = Number(mStr)
    const d = Number(dStr)
    if (isValidDate(y, m, d)) return `${yStr}-${mStr.padStart(2, '0')}-${dStr.padStart(2, '0')}`
    return null
  }

  const euMatch = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(s)
  if (euMatch) {
    const dStr = euMatch[1]!
    const mStr = euMatch[2]!
    const yStr = euMatch[3]!
    const y = Number(yStr)
    const m = Number(mStr)
    const d = Number(dStr)
    if (isValidDate(y, m, d)) return `${yStr}-${mStr.padStart(2, '0')}-${dStr.padStart(2, '0')}`
    return null
  }

  return null
}

// Helper to validate day/month/year
function isValidDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12) return false
  const daysInMonth = [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day >= 1 && day <= daysInMonth[month - 1]!
}

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}
