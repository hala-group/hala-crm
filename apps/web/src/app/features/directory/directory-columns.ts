import { type DirectoryField } from './directory';

export type ColumnMapping = Partial<Record<string, number>>;

const plain = (value: string): string => value.normalize('NFKC').trim().replace(/[_\s]+/g, ' ').replace(/[أإآ]/g, 'ا').toLowerCase();

/** Suggests a column only when its title is a known name; the user can change every choice. */
export function guessColumns(fields: readonly DirectoryField[], headers: readonly string[]): ColumnMapping {
  const titles = headers.map(plain);
  const mapping: ColumnMapping = {};
  const used = new Set<number>();
  for (const field of fields) {
    const index = field.names.map(name => titles.indexOf(plain(name))).find(found => found >= 0 && !used.has(found));
    if (index === undefined) continue;
    mapping[field.key] = index;
    used.add(index);
  }
  return mapping;
}

export function mappingError(directory: { columnsProblem(mapping: ColumnMapping): string }, mapping: ColumnMapping): string {
  const problem = directory.columnsProblem(mapping);
  if (problem) return problem;
  const columns = Object.values(mapping);
  return new Set(columns).size === columns.length ? '' : 'اخترت العمود نفسه لأكثر من خانة.';
}
