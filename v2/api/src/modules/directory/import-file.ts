import { BadRequestException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';

export const IMPORT_MAX_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 500;
export const IMPORT_MAX_COLUMNS = 40;
const MAX_CELL_LENGTH = 2000;

/** Row numbers are those shown by Excel, so that the user can find a row again. */
export interface ParsedSheet { headers: string[]; rows: Array<{ rowNumber: number; cells: string[] }> }

export interface ImportLimits {
  maxRows?: number;
  /** Reads the first sheet of a workbook with several, instead of refusing it. */
  firstSheetOnly?: boolean;
}

function validateMatrix(matrix: string[][], maxRows: number): ParsedSheet {
  if (!matrix.length) throw new BadRequestException('الملف فارغ أو لا يحتوي على صف عناوين');
  const headers = (matrix[0] ?? []).map((value, index) => (value.trim() || `عمود ${index + 1}`).slice(0, 100));
  if (!headers.length || headers.length > IMPORT_MAX_COLUMNS) {
    throw new BadRequestException(`يجب ألا يتجاوز عدد الأعمدة ${IMPORT_MAX_COLUMNS}`);
  }
  if (matrix.length - 1 > maxRows) throw new BadRequestException(`الحد الأقصى ${maxRows} صفًا في الملف`);
  const rows: ParsedSheet['rows'] = [];
  for (let index = 1; index < matrix.length; index++) {
    const cells = matrix[index] ?? [];
    if (cells.length > headers.length) throw new BadRequestException(`عدد الخلايا يتجاوز عدد العناوين في الصف ${index + 1}`);
    if (cells.every(value => !value.trim())) continue;
    rows.push({ rowNumber: index + 1, cells });
  }
  return { headers, rows };
}

function parseCsv(source: string, maxRows: number): string[][] {
  const matrix: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index]!;
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') { field += '"'; index++; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field.length === 0) quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index++;
      row.push(field); field = '';
      matrix.push(row); row = [];
      if (matrix.length > maxRows + 1) throw new BadRequestException(`الحد الأقصى ${maxRows} صفًا في الملف`);
    } else field += char;
    if (field.length > MAX_CELL_LENGTH) throw new BadRequestException('يوجد نص يتجاوز الحد المسموح في إحدى الخلايا');
    if (row.length > IMPORT_MAX_COLUMNS) throw new BadRequestException(`يجب ألا يتجاوز عدد الأعمدة ${IMPORT_MAX_COLUMNS}`);
  }
  if (quoted) throw new BadRequestException('تنسيق CSV غير مكتمل: توجد علامة اقتباس غير مغلقة');
  if (field.length || row.length || !matrix.length) { row.push(field); matrix.push(row); }
  return matrix;
}

function cellText(value: ExcelJS.CellValue | null): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value).slice(0, MAX_CELL_LENGTH + 1);
  if (value instanceof Date) return value.toISOString();
  if ('text' in value && typeof value.text === 'string') return value.text.slice(0, MAX_CELL_LENGTH + 1);
  if ('richText' in value && Array.isArray(value.richText)) return value.richText.map(item => item.text).join('').slice(0, MAX_CELL_LENGTH + 1);
  if ('result' in value) return cellText(value.result ?? null);
  return '';
}

export async function parseImportFile(
  fileName: string, buffer: Buffer, { maxRows = IMPORT_MAX_ROWS, firstSheetOnly = false }: ImportLimits = {},
): Promise<ParsedSheet> {
  if (buffer.length === 0 || buffer.length > IMPORT_MAX_BYTES) throw new BadRequestException('حجم الملف غير مسموح');
  const extension = fileName.toLowerCase().split('.').at(-1);
  if (extension === 'csv') {
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
    catch { throw new BadRequestException('يجب حفظ CSV بترميز UTF-8'); }
    return validateMatrix(parseCsv(text.replace(/^\uFEFF/, ''), maxRows), maxRows);
  }
  if (extension !== 'xlsx' || buffer[0] !== 0x50 || buffer[1] !== 0x4b) {
    throw new BadRequestException('الصيغ المدعومة هي CSV وXLSX فقط');
  }
  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
    if (!firstSheetOnly && workbook.worksheets.length !== 1) throw new BadRequestException('يجب أن يحتوي ملف Excel على ورقة عمل واحدة فقط');
    const sheet = workbook.worksheets[0];
    if (!sheet || sheet.rowCount > maxRows + 1 || sheet.columnCount > IMPORT_MAX_COLUMNS) {
      throw new BadRequestException(`يجب ألا يتجاوز الملف ${maxRows} صفًا و${IMPORT_MAX_COLUMNS} عمودًا`);
    }
    const matrix: string[][] = [];
    for (let row = 1; row <= sheet.rowCount; row++) {
      const current = sheet.getRow(row);
      const cells: string[] = [];
      for (let column = 1; column <= sheet.columnCount; column++) {
        const text = cellText(current.getCell(column).value);
        if (text.length > MAX_CELL_LENGTH) throw new BadRequestException(`النص في الصف ${row} يتجاوز الحد المسموح`);
        cells.push(text);
      }
      matrix.push(cells);
    }
    return validateMatrix(matrix, maxRows);
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException('تعذر قراءة ملف XLSX. تحقق من سلامة الورقة ثم أعد المحاولة.');
  }
}
