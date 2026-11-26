import { describe, expect, it } from 'vitest'
import { formatPhone } from '@/lib/forms/countryCodes'

describe('formatPhone (form country-code picker)', () => {
  it('drops the trunk zero and groups in threes', () => {
    expect(formatPhone('GH', '024 123 4567')).toBe('+233 241 234 567')
  })
  it('keeps the leading zero for Italy', () => {
    expect(formatPhone('IT', '06 1234 5678')).toBe('+39 0612 345 678')
  })
  it('keeps a number typed with its own + prefix as typed and ignores the picker', () => {
    expect(formatPhone('GH', '+44 20 7946 0958')).toBe('+44 20 7946 0958')
  })
  it('reads a 00 prefix as +', () => {
    expect(formatPhone('GH', '0044 20 7946 0958')).toBe('+44 20 7946 0958')
  })
  it('never drops digits from a national number that starts with the code digits', () => {
    expect(formatPhone('IN', '91234 56789')).toBe('+91 9123 456 789')
    expect(formatPhone('IT', '393 123 4567')).toBe('+39 3931 234 567')
    expect(formatPhone('BR', '(55) 91234-5678')).toBe('+55 55 912 345 678')
  })
  it('returns empty for an empty field', () => {
    expect(formatPhone('GH', '  ')).toBe('')
  })
})
