/**
 * Utility to fix garbled filenames caused by Multer / Busboy interpreting
 * multipart/form-data header strings as ISO-8859-1 (latin1) instead of UTF-8.
 */
export function sanitizeUploadedFileName(rawName: string | null | undefined): string {
  if (!rawName) return '';

  const str = String(rawName);

  // If the string already contains characters with code point > 255 (e.g. Arabic, Cyrillic, etc.),
  // it has already been decoded properly and is not garbled latin1.
  for (let i = 0; i < str.length; i++) {
    if (str.charCodeAt(i) > 255) {
      return str;
    }
  }

  // If there are no high-byte characters (80-FF), it's standard ASCII (e.g., 'report.xlsx')
  if (!/[\x80-\xFF]/.test(str)) {
    return str;
  }

  try {
    const candidate = Buffer.from(str, 'latin1').toString('utf8');
    // If the converted string doesn't contain the replacement character U+FFFD,
    // and decoding produced a valid string, return the fixed UTF-8 string.
    if (!candidate.includes('\uFFFD')) {
      return candidate;
    }
  } catch {
    // Return original string on error
  }

  return str;
}
