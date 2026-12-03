// ВРЕМЕННО (local-llm): до задачи 3 этапа 3 — потом импорт из types/document.ts
export type DocumentLang = 'lt' | 'en'
// конец ВРЕМЕННО

function validateAmount(amount: string): void {
  if (!/^\d+(\.\d{1,2})?$/.test(amount)) {
    throw new RangeError(`AMOUNT_INVALID: ${amount}`)
  }
  const [intPart] = amount.split('.')
  if (Number(intPart) >= 1_000_000_000) {
    throw new RangeError(`AMOUNT_INVALID: ${amount}`)
  }
}

function padCents(frac?: string): string {
  if (!frac) return '00'
  if (frac.length === 1) return `${frac}0`
  return frac
}

// ---------- English conversion ----------
const EN_UNITS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
]
const EN_TENS = [
  '',
  '',
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
]

function numberToWordsEn(n: number): string {
  if (n < 20) return EN_UNITS[n]!
  if (n < 100) {
    const ten = Math.floor(n / 10)
    const unit = n % 10
    return unit === 0 ? EN_TENS[ten]! : `${EN_TENS[ten]!}-${EN_UNITS[unit]!}`
  }
  if (n < 1_000) {
    const hundred = Math.floor(n / 100)
    const rest = n % 100
    return rest === 0
      ? `${EN_UNITS[hundred]!} hundred`
      : `${EN_UNITS[hundred]!} hundred ${numberToWordsEn(rest)}`
  }
  if (n < 1_000_000) {
    const thousand = Math.floor(n / 1_000)
    const rest = n % 1_000
    const thousandPart = `${numberToWordsEn(thousand)} thousand`
    return rest === 0 ? thousandPart : `${thousandPart} ${numberToWordsEn(rest)}`
  }
  // up to 999 999 999 (validated earlier)
  const million = Math.floor(n / 1_000_000)
  const rest = n % 1_000_000
  const millionPart = `${numberToWordsEn(million)} million`
  return rest === 0 ? millionPart : `${millionPart} ${numberToWordsEn(rest)}`
}

// ---------- Lithuanian conversion ----------
const LT_UNITS = [
  'nulis',
  'vienas',
  'du',
  'trys',
  'keturi',
  'penki',
  'šeši',
  'septyni',
  'aštuoni',
  'devyni',
]
const LT_TEENS = [
  'dešimt',
  'vienuolika',
  'dvylika',
  'trylika',
  'keturiolika',
  'penkiolika',
  'šešiolika',
  'septyniolika',
  'aštuoniolika',
  'devyniolika',
]
const LT_TENS = [
  '',
  '',
  'dvidešimt',
  'trisdešimt',
  'keturiasdešimt',
  'penkiasdešimt',
  'šešiasdešimt',
  'septyniasdešimt',
  'aštuoniasdešimt',
  'devyniasdešimt',
]

function numberToWordsLt(n: number): string {
  if (n === 0) return LT_UNITS[0]!
  const parts: string[] = []

  // ---- millions ----
  const millions = Math.floor(n / 1_000_000)
  if (millions) {
    const restAfterMillions = n % 1_000_000
    // always include the number word (e.g., “vienas milijonas”)
    parts.push(`${numberToWordsLt(millions)} ${ltCurrencyForm(millions, 'milijonas')}`)
    n = restAfterMillions
  }

  // ---- thousands ----
  const thousands = Math.floor(n / 1_000)
  if (thousands) {
    const restAfterThousands = n % 1_000
    // Omit “vienas” only when the whole number is exactly 1000
    if (thousands === 1 && restAfterThousands === 0) {
      parts.push(ltCurrencyForm(1, 'tūkstantis'))
    } else {
      parts.push(`${numberToWordsLt(thousands)} ${ltCurrencyForm(thousands, 'tūkstantis')}`)
    }
    n = restAfterThousands
  }

  // ---- hundreds ----
  if (n >= 100) {
    const hundreds = Math.floor(n / 100)
    if (hundreds === 1) {
      parts.push('šimtas')
    } else {
      parts.push(`${LT_UNITS[hundreds]!} šimtai`)
    }
    n %= 100
  }

  // ---- tens & units ----
  if (n >= 20) {
    const ten = Math.floor(n / 10)
    const unit = n % 10
    parts.push(LT_TENS[ten]! + (unit ? ` ${LT_UNITS[unit]!}` : ''))
  } else if (n >= 10) {
    parts.push(LT_TEENS[n - 10]!)
  } else if (n > 0) {
    parts.push(LT_UNITS[n]!)
  }

  return parts.join(' ')
}

/**
 * Returns the correct Lithuanian form for EUR / thousand / million based on the value.
 * `base` is the nominative singular form ('euras', 'tūkstantis', 'milijonas').
 */
function ltCurrencyForm(value: number, base: 'euras' | 'tūkstantis' | 'milijonas'): string {
  const lastTwo = value % 100
  const last = value % 10

  // 11‑19 → genitive plural
  if (lastTwo >= 11 && lastTwo <= 19) {
    if (base === 'tūkstantis') return 'tūkstančių'
    if (base === 'milijonas') return 'milijonų'
    return 'eurų'
  }

  if (last === 0) {
    if (base === 'tūkstantis') return 'tūkstančių'
    if (base === 'milijonas') return 'milijonų'
    return 'eurų'
  }

  if (last === 1) {
    if (base === 'tūkstantis') return 'tūkstantis'
    if (base === 'milijonas') return 'milijonas'
    return 'euras'
  }

  // 2‑9 → nominative plural
  if (base === 'tūkstantis') return 'tūkstančiai'
  if (base === 'milijonas') return 'milijonai'
  return 'eurai'
}

// ---------- Main API ----------
export function amountInWords(amount: string, currency: string, lang: DocumentLang): string {
  validateAmount(amount)

  const [intStr, fracStr] = amount.split('.')
  const intPart = Number(intStr)
  const cents = padCents(fracStr)

  const words = lang === 'en' ? numberToWordsEn(intPart) : numberToWordsLt(intPart)

  if (currency === 'EUR') {
    if (lang === 'en') {
      return `${words} euro and ${cents} cents`
    } else {
      const curForm = ltCurrencyForm(intPart, 'euras')
      return `${words} ${curForm} ${cents} ct`
    }
  } else {
    // other currency – same format for both languages
    return `${words} ${currency} ${cents}/100`
  }
}
