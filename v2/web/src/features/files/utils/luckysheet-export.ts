import * as ExcelJS from 'exceljs';

interface LuckyCell {
  f?: string;
  v?: unknown;
  m?: unknown;
  ct?: {
    fa?: string;
    t?: string;
    s?: Array<{ v?: unknown }>;
  };
  bg?: string;
  fc?: string;
  bl?: number | boolean;
  it?: number | boolean;
  fs?: number | string;
  ht?: number | string;
  vt?: number | string;
}

interface LuckySheet {
  name?: string;
  data?: Array<Array<LuckyCell | null> | null>;
  celldata?: Array<{ r: number; c: number; v: LuckyCell }>;
  config?: {
    columnlen?: Record<string, number>;
    rowlen?: Record<string, number>;
    merge?: Record<string, { r: number; c: number; rs?: number; cs?: number }>;
  };
}

function getExcelJs(): typeof ExcelJS {
  const mod = ExcelJS as unknown as { default?: typeof ExcelJS; Workbook?: typeof ExcelJS.Workbook };
  if (mod.Workbook) return ExcelJS;
  if (mod.default?.Workbook) return mod.default;
  return ExcelJS;
}

function parseCsvRows(text: string): string[][] {
  const cleaned = text.replace(/^\uFEFF/, '');
  const firstLine = cleaned.split(/\r?\n/, 1)[0] || '';
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const delimiter = tabCount > commaCount && tabCount > semiCount ? '\t' : semiCount > commaCount ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"' && cleaned[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (cleaned[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

/**
 * Converts a plain-text CSV blob into a valid .xlsx workbook Blob for LuckyExcel.
 */
export async function convertCsvBlobToXlsxBlob(blob: Blob): Promise<Blob> {
  const ExcelJsLib = getExcelJs();
  const workbook = new ExcelJsLib.Workbook();
  workbook.creator = 'Hala CRM';
  const sheet = workbook.addWorksheet('ورقة 1');
  sheet.views = [{ rightToLeft: true }];

  const text = await blob.text();
  const rows = parseCsvRows(text);
  for (const r of rows) {
    sheet.addRow(r);
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

/**
 * Converts OLE2 (.xls, including .xls files renamed to .xlsx) or XML/HTML spreadsheets
 * into a standard .xlsx ZIP Blob via SheetJS so LuckyExcel can open them cleanly.
 */
export async function convertOleOrXlsBlobToXlsxBlob(blob: Blob): Promise<Blob> {
  const XLSX = await import('xlsx');
  const buffer = await blob.arrayBuffer();
  let workbook: import('xlsx').WorkBook;

  try {
    workbook = XLSX.read(buffer, { type: 'array', cellDates: true, cellStyles: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/encrypt|password|protected/i.test(msg)) {
      throw new Error(
        'هذا الملف محمي بكلمة مرور (مشفر) ولا يمكن فتحه في المحرر المباشر؛ يرجى إزالة كلمة المرور في Excel ثم إعادة رفعه.',
      );
    }
    throw new Error(`تعذر قراءة ملف الإكسيل: ${msg}`);
  }

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('لم يتم العثور على أوراق عمل داخل الملف.');
  }

  const outArray = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return new Blob([outArray], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

/**
 * Serializes Luckysheet workbooks back to an .xlsx Blob via ExcelJS.
 */
export async function exportLuckysheetToXlsxBlob(sheets: unknown[]): Promise<Blob> {
  const ExcelJsLib = getExcelJs();
  const workbook = new ExcelJsLib.Workbook();
  workbook.creator = 'Hala CRM';
  workbook.lastModifiedBy = 'Hala CRM';
  workbook.created = new Date();
  workbook.modified = new Date();

  for (const rawSheet of sheets) {
    const sheet = rawSheet as LuckySheet;
    if (!sheet || !sheet.name) continue;
    const worksheet = workbook.addWorksheet(sheet.name);

    if (sheet.config?.columnlen) {
      for (const [colIndex, width] of Object.entries(sheet.config.columnlen)) {
        const col = worksheet.getColumn(Number(colIndex) + 1);
        col.width = Math.max(10, Math.round(Number(width) / 8));
      }
    }

    if (sheet.config?.rowlen) {
      for (const [rowIndex, height] of Object.entries(sheet.config.rowlen)) {
        const row = worksheet.getRow(Number(rowIndex) + 1);
        row.height = Math.round(Number(height) * 0.75);
      }
    }

    const data: Array<Array<LuckyCell | null> | null> = Array.isArray(sheet.data) ? sheet.data : [];
    if (data.length === 0 && Array.isArray(sheet.celldata)) {
      for (const entry of sheet.celldata) {
        if (!Number.isInteger(entry?.r) || !Number.isInteger(entry?.c) || entry.r < 0 || entry.c < 0) continue;
        (data[entry.r] ??= [])[entry.c] = entry.v;
      }
    }
    for (let r = 0; r < data.length; r++) {
      const rowData = data[r];
      if (!rowData) continue;
      for (let c = 0; c < rowData.length; c++) {
        const rawCell = rowData[c];
        if (!rawCell) continue;
        const cell: LuckyCell = rawCell.v && typeof rawCell.v === 'object' &&
          ('v' in rawCell.v || 'm' in rawCell.v || 'f' in rawCell.v) ? rawCell.v as LuckyCell : rawCell;

        const targetCell = worksheet.getCell(r + 1, c + 1);

        const scalarValue = cell.v !== undefined && cell.v !== null && typeof cell.v !== 'object'
          ? cell.v : cell.m;
        if (cell.f) {
          targetCell.value = {
            formula: String(cell.f).replace(/^=/, ''),
            result: scalarValue as string | number | boolean | Date | undefined,
          };
        } else if (scalarValue !== undefined && scalarValue !== null) {
          targetCell.value = scalarValue as ExcelJS.CellValue;
        } else if (cell.m !== undefined && cell.m !== null) {
          targetCell.value = cell.m as ExcelJS.CellValue;
        } else if (Array.isArray(cell.ct?.s) && cell.ct.s.length > 0) {
          const inlineText = cell.ct.s
            .map((part) => (part?.v !== undefined && part?.v !== null ? String(part.v) : ''))
            .join('');
          if (inlineText !== '') {
            targetCell.value = inlineText;
          }
        }

        if (typeof cell.ct?.fa === 'string' && cell.ct.fa) targetCell.numFmt = cell.ct.fa;

        if (cell.bg && typeof cell.bg === 'string') {
          const hex = cell.bg.replace('#', '');
          targetCell.fill = {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: hex.length === 6 ? `FF${hex}` : hex },
          };
        }

        if (cell.fc || cell.bl || cell.it || cell.fs) {
          const fontConfig: Partial<ExcelJS.Font> = {};
          if (cell.fc && typeof cell.fc === 'string') {
            const fontHex = cell.fc.replace('#', '');
            fontConfig.color = { argb: fontHex.length === 6 ? `FF${fontHex}` : fontHex };
          }
          if (cell.bl) fontConfig.bold = true;
          if (cell.it) fontConfig.italic = true;
          if (cell.fs) fontConfig.size = Number(cell.fs);
          targetCell.font = fontConfig;
        }

        if (cell.ht !== undefined || cell.vt !== undefined) {
          const alignConfig: Partial<ExcelJS.Alignment> = {};
          if (cell.ht === '0' || cell.ht === 0) alignConfig.horizontal = 'center';
          else if (cell.ht === '1' || cell.ht === 1) alignConfig.horizontal = 'left';
          else if (cell.ht === '2' || cell.ht === 2) alignConfig.horizontal = 'right';

          if (cell.vt === '0' || cell.vt === 0) alignConfig.vertical = 'middle';
          else if (cell.vt === '1' || cell.vt === 1) alignConfig.vertical = 'top';
          else if (cell.vt === '2' || cell.vt === 2) alignConfig.vertical = 'bottom';

          targetCell.alignment = alignConfig;
        }
      }
    }

    if (sheet.config?.merge) {
      for (const mergeInfo of Object.values(sheet.config.merge)) {
        if (mergeInfo && typeof mergeInfo.r === 'number' && typeof mergeInfo.c === 'number') {
          const startRow = mergeInfo.r + 1;
          const startCol = mergeInfo.c + 1;
          const endRow = mergeInfo.r + (mergeInfo.rs || 1);
          const endCol = mergeInfo.c + (mergeInfo.cs || 1);
          if (startRow !== endRow || startCol !== endCol) {
            try {
              worksheet.mergeCells(startRow, startCol, endRow, endCol);
            } catch {
              // Ignore conflicting merge boundaries
            }
          }
        }
      }
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}
