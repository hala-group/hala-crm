export type DirectoryPhoneResult = { phone: string } | { reason: string };

/** Normalizes an imported WhatsApp number to E.164, rejecting values whose country cannot be known. */
export function parseDirectoryPhone(value: string): DirectoryPhoneResult {
  let clean = value.normalize('NFKC')
    .replace(/[\u0660-\u0669]/g, digit => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, digit => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[\s().\-\u200e\u200f\u202a-\u202e]/g, '');
  const explicit = clean.startsWith('+') || clean.startsWith('00');
  if (clean.startsWith('+')) clean = clean.slice(1);
  else if (clean.startsWith('00')) clean = clean.slice(2);
  if (!/^\d+$/.test(clean)) return { reason: 'رقم واتساب غير صالح' };
  // Without + or 00, short values are local numbers (Excel also drops their leading zero).
  if (clean.startsWith('0') || (!explicit && clean.length < 11)) {
    return { reason: 'رقم واتساب يحتاج رمز الدولة، مثل +201001234567' };
  }
  return clean.length >= 8 && clean.length <= 15 ? { phone: `+${clean}` } : { reason: 'رقم واتساب غير صالح' };
}
