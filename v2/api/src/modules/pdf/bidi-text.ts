/** A piece of a line that is drawn in one go with one font. */
export interface Piece {
  text: string;
  script: 'arabic' | 'latin';
}

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const mirrored: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '<': '>', '>': '<', '«': '»', '»': '«' };

export const hasArabic = (text: string): boolean => ARABIC.test(text);

/** Latin digits throughout, and none of the invisible marks that some keyboards add. */
export const cleanText = (text: string): string =>
  text
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/\t/g, ' ');

/**
 * The pieces of one line from left to right. In a line with Arabic, words run from right to left,
 * while numbers and Latin text inside it keep their own direction.
 */
export function visualOrder(line: string, rightToLeft: boolean): Piece[] {
  if (!rightToLeft) return line ? [{ text: line, script: 'latin' }] : [];
  // Arabic words; Latin text and numbers with what joins them; and single signs or spaces.
  const pieces = line.match(
    /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+|[+\-−#$€£]?[\p{L}\p{N}](?:[^\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF\n]*(?![\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF])[\p{L}\p{N}%])?|[^]/gu,
  ) ?? [];
  return pieces
    .map((text): Piece => ({ text: mirrored[text] ?? text, script: hasArabic(text) ? 'arabic' : 'latin' }))
    .reverse();
}

/** Breaks text into lines no wider than `width`. A word that is wider alone is broken inside. */
export function wrap(text: string, width: number, measure: (line: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    let line = '';
    for (let word of paragraph.split(/ +/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (measure(longer) <= width) {
        line = longer;
        continue;
      }
      if (line) lines.push(line);
      while (measure(word) > width && word.length > 1) {
        let count = word.length - 1;
        while (count > 1 && measure(word.slice(0, count)) > width) count--;
        lines.push(word.slice(0, count));
        word = word.slice(count);
      }
      line = word;
    }
    lines.push(line);
  }
  return lines;
}
