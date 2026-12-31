import { DirectoryKind } from '../../src/modules/directory/entities/directory-record.entity';
import { ReportMetric } from '../../src/modules/service-reports/dto/service-report.dto';

/** The addresses of a list, with the parameters it cannot do without. */
export const addressesOf = (path: string): string[] =>
  path === '/service-reports/records' ? Object.values(ReportMetric).map((metric) => `${path}?metric=${metric}`) : [path];

const query = 'MARK';
/** Searches and exports that change nothing, with what they are sent. */
export const SEARCHES: [string, object][] = [
  ['/audit-logs/search', {}],
  ['/audit-logs/export', {}],
  ['/customers/search', { query }],
  ['/directory/search', { query, kind: DirectoryKind.COMPANY }],
  ['/leads/search', { query }],
  ['/orders/search', { query }],
  ['/payments/search', { query }],
];
