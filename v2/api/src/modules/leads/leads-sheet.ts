import type { Row } from 'exceljs';
import type { Domain } from '../domains/entities/domain.entity';
import type { Service } from '../domains/entities/service.entity';

/** Names in a sheet are typed by people: spaces and letter case do not matter. */
const key = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** What a cell shows. Links and formatted text are objects in `value`. */
export function cellText(row: Row, column: number): string {
  const cell = row.getCell(column);
  return cell.value === null || cell.value === undefined ? '' : String(cell.text ?? '').trim();
}

/** The domain named in a row, or the one chosen for the whole file. Domains are those the user works in. */
export function domainOfRow(domains: Domain[], name: string, defaultId: string | null): Domain {
  const domain = domains.find(({ id, name: own }) => (name ? key(own) === key(name) : id === defaultId));
  if (!domain) throw new Error(name ? `المجال "${name}" غير موجود أو غير متاح لك` : 'المجال مطلوب');
  if (!domain.is_active) throw new Error(`المجال "${domain.name}" متوقف ولا يقبل سجلات جديدة`);
  return domain;
}

/** Service names separated by commas, semicolons or new lines. */
export function servicesOfRow(domain: Domain, text: string, allowStopped = false): Service[] {
  if (!text) return [];
  const find = (name: string) => domain.services.find((service) => key(service.name) === key(name));
  // A name may have a comma of its own.
  const whole = find(text);
  const names = text.split(/[,،;؛\n|]/).map((name) => name.trim()).filter(Boolean);
  const services = whole ? [whole] : names.map((name) => {
    const service = find(name);
    if (!service) throw new Error(`الخدمة "${name}" غير موجودة في مجال ${domain.name}`);
    return service;
  });
  const stopped = services.find(({ is_active }) => !is_active);
  if (stopped && !allowStopped) throw new Error(`الخدمة "${stopped.name}" متوقفة`);
  return [...new Set(services)];
}
