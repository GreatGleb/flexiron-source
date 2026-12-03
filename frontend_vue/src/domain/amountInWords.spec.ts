import { describe, expect, it } from 'vitest'
import { amountInWords } from './amountInWords'
import fixtures from './amountInWords.fixtures.json'

describe('amountInWords – EN & LT', () => {
  it.each(fixtures)('EN: $amount $currency → $en', ({ amount, currency, en }) => {
    expect(amountInWords(amount, currency, 'en')).toBe(en)
  })

  it.each(fixtures)('LT: $amount $currency → $lt', ({ amount, currency, lt }) => {
    expect(amountInWords(amount, currency, 'lt')).toBe(lt)
  })
})

describe('amountInWords – validation errors', () => {
  const invalid = ['-1', '1,5', '1.234', '', '1000000000']
  it.each(invalid)('throws on %s', (value) => {
    expect(() => amountInWords(value, 'EUR', 'en')).toThrow(/^AMOUNT_INVALID: /)
  })
})
