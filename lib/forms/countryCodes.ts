// Dial codes for the phone field's country picker, plus a best guess of the
// visitor's country from the browser's time zone (then its language tag).
// Client-safe: no server imports.

export const DIAL_CODES: Record<string, string> = {
  GH: '+233', NG: '+234', CI: '+225', TG: '+228', BJ: '+229', BF: '+226', SN: '+221', ML: '+223', NE: '+227', LR: '+231',
  SL: '+232', GM: '+220', GN: '+224', CM: '+237', KE: '+254', UG: '+256', TZ: '+255', RW: '+250', ET: '+251', ZA: '+27',
  ZW: '+263', ZM: '+260', BW: '+267', NA: '+264', AO: '+244', MZ: '+258', EG: '+20', MA: '+212', TN: '+216', DZ: '+213',
  GB: '+44', IE: '+353', US: '+1', CA: '+1', DE: '+49', FR: '+33', NL: '+31', BE: '+32', CH: '+41', AT: '+43',
  IT: '+39', ES: '+34', PT: '+351', SE: '+46', NO: '+47', DK: '+45', FI: '+358', PL: '+48', GR: '+30', TR: '+90',
  AE: '+971', SA: '+966', QA: '+974', KW: '+965', BH: '+973', OM: '+968', LB: '+961', IL: '+972', JO: '+962', IN: '+91',
  PK: '+92', CN: '+86', HK: '+852', SG: '+65', MY: '+60', JP: '+81', KR: '+82', AU: '+61', NZ: '+64', BR: '+55',
  MX: '+52', JM: '+1', TT: '+1',
}

const TZ_COUNTRY: Record<string, string> = {
  'Africa/Accra': 'GH', 'Africa/Lagos': 'NG', 'Africa/Abidjan': 'CI', 'Africa/Lome': 'TG', 'Africa/Porto-Novo': 'BJ',
  'Africa/Ouagadougou': 'BF', 'Africa/Dakar': 'SN', 'Africa/Bamako': 'ML', 'Africa/Niamey': 'NE', 'Africa/Monrovia': 'LR',
  'Africa/Freetown': 'SL', 'Africa/Banjul': 'GM', 'Africa/Conakry': 'GN', 'Africa/Douala': 'CM', 'Africa/Nairobi': 'KE',
  'Africa/Kampala': 'UG', 'Africa/Dar_es_Salaam': 'TZ', 'Africa/Kigali': 'RW', 'Africa/Addis_Ababa': 'ET',
  'Africa/Johannesburg': 'ZA', 'Africa/Harare': 'ZW', 'Africa/Lusaka': 'ZM', 'Africa/Gaborone': 'BW', 'Africa/Windhoek': 'NA',
  'Africa/Luanda': 'AO', 'Africa/Maputo': 'MZ', 'Africa/Cairo': 'EG', 'Africa/Casablanca': 'MA', 'Africa/Tunis': 'TN',
  'Africa/Algiers': 'DZ', 'Europe/London': 'GB', 'Europe/Dublin': 'IE', 'Europe/Berlin': 'DE', 'Europe/Paris': 'FR',
  'Europe/Amsterdam': 'NL', 'Europe/Brussels': 'BE', 'Europe/Zurich': 'CH', 'Europe/Vienna': 'AT', 'Europe/Rome': 'IT',
  'Europe/Madrid': 'ES', 'Europe/Lisbon': 'PT', 'Europe/Stockholm': 'SE', 'Europe/Oslo': 'NO', 'Europe/Copenhagen': 'DK',
  'Europe/Helsinki': 'FI', 'Europe/Warsaw': 'PL', 'Europe/Athens': 'GR', 'Europe/Istanbul': 'TR', 'Asia/Dubai': 'AE',
  'Asia/Riyadh': 'SA', 'Asia/Qatar': 'QA', 'Asia/Kuwait': 'KW', 'Asia/Bahrain': 'BH', 'Asia/Muscat': 'OM',
  'Asia/Beirut': 'LB', 'Asia/Jerusalem': 'IL', 'Asia/Amman': 'JO', 'Asia/Kolkata': 'IN', 'Asia/Calcutta': 'IN',
  'Asia/Karachi': 'PK', 'Asia/Shanghai': 'CN', 'Asia/Hong_Kong': 'HK', 'Asia/Singapore': 'SG', 'Asia/Kuala_Lumpur': 'MY',
  'Asia/Tokyo': 'JP', 'Asia/Seoul': 'KR', 'Australia/Sydney': 'AU', 'Australia/Melbourne': 'AU', 'Pacific/Auckland': 'NZ',
  'America/Sao_Paulo': 'BR', 'America/Mexico_City': 'MX', 'America/Jamaica': 'JM', 'America/Port_of_Spain': 'TT',
  'America/Toronto': 'CA', 'America/Vancouver': 'CA', 'America/Edmonton': 'CA', 'America/Halifax': 'CA',
}

// A browser language with no region, mapped to the country it most likely means.
const LANG_COUNTRY: Record<string, string> = {
  fr: 'FR', de: 'DE', it: 'IT', es: 'ES', nl: 'NL', pt: 'PT', ja: 'JP', ko: 'KR', zh: 'CN', hi: 'IN', he: 'IL', tr: 'TR',
}

/** The visitor's likely country within `allowed`, else the first allowed one. */
export function guessCountry(allowed: string[]): string {
  const fallback = allowed[0] ?? 'GH'
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''
    let guess = TZ_COUNTRY[tz] ?? (tz.startsWith('America/') ? 'US' : '')
    if (!guess) {
      // "fr-FR" gives FR; a bare language ("fr") maps to its main country.
      const [lang = '', region = ''] = (navigator.language || '').split('-')
      guess = region.toUpperCase() || LANG_COUNTRY[lang.toLowerCase()] || ''
    }
    return allowed.includes(guess) ? guess : fallback
  } catch {
    return fallback
  }
}

// Countries whose national numbers keep their leading zero after the
// country code (Italian landlines: +39 06 …).
const KEEP_TRUNK_ZERO = new Set(['IT'])

const group = (digits: string) => digits.replace(/(\d{2,3})(?=(\d{3})+$)/g, '$1 ')

/** The full number as sent with the lead, e.g. GH + "024 123 4567" → "+233 241 234 567".
 *  A number the visitor typed with its own "+" or "00" prefix is kept as typed
 *  (spaces tidied, "00" read as "+") and the picker is ignored. Digits are never
 *  dropped: a national number that happens to start with the country code's
 *  digits (India "91234 56789", Italy "393 123 4567") keeps every digit. */
export function formatPhone(country: string, raw: string): string {
  const typed = raw.trim().replace(/\s+/g, ' ')
  const digits = typed.replace(/\D/g, '')
  if (!digits) return ''
  if (typed.startsWith('+')) return typed
  if (typed.startsWith('00')) return '+' + typed.slice(2).trimStart()
  const dial = DIAL_CODES[country] ?? ''
  const national = KEEP_TRUNK_ZERO.has(country) ? digits : digits.replace(/^0+/, '')
  return `${dial} ${group(national)}`.trim()
}
