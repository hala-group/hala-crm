import { Schema, Types } from 'mongoose';

type Operator = 'in' | 'not' | 'lt' | 'lte' | 'gt' | 'gte' | 'contains';

/**
 * A comparison other than "equals". Only these objects are turned into database operators,
 * so an object sent by a client can never become one.
 */
export class Comparison {
  constructor(
    readonly operator: Operator,
    readonly value: unknown,
  ) {}
}

export const In = (values: readonly unknown[]) => new Comparison('in', values);
/** Also matches records where the field is empty. */
export const Not = (value: unknown) => new Comparison('not', value);
export const LessThan = (value: unknown) => new Comparison('lt', value);
export const LessThanOrEqual = (value: unknown) => new Comparison('lte', value);
export const MoreThan = (value: unknown) => new Comparison('gt', value);
export const MoreThanOrEqual = (value: unknown) => new Comparison('gte', value);
/** The text appears anywhere in the field, in any letter case. */
export const Contains = (text: string) => new Comparison('contains', text);

/** Conditions on fields. An array for a field means that all of its comparisons must hold. */
export type Where<T> = {
  [K in keyof T]?: T[K] | null | Comparison | Comparison[];
} & {
  or?: Where<T>[];
  /** Several groups that must all hold, for example two separate `or` groups. */
  and?: Where<T>[];
};

type Filter = Record<string, unknown>;
const nothing = { $in: [] };

const isObjectId = (value: unknown) =>
  value instanceof Types.ObjectId || (typeof value === 'string' && /^[0-9a-f]{24}$/i.test(value));

function condition(schema: Schema, path: string, value: unknown): unknown {
  const field = schema.path(path);
  if (!field) throw new Error(`Unknown field in query: ${path}`);
  // A list is compared by what is in it, never as a whole.
  const type = field instanceof Schema.Types.Array ? field.embeddedSchemaType : field;
  if (value === undefined) throw new Error(`The query has no value for "${path}"`);

  const isId = type instanceof Schema.Types.ObjectId;
  // A malformed ID belongs to no record; that is an empty result, not a failure.
  const cast = (item: unknown) => {
    if (item === null) return null;
    if (typeof item === 'object' && !(item instanceof Date) && !(item instanceof Types.ObjectId))
      throw new Error(`"${path}" cannot be compared with an object`);
    return type.cast(item);
  };
  const usable = (item: unknown) => !isId || item === null || isObjectId(item);

  if (!(value instanceof Comparison)) return usable(value) ? cast(value) : nothing;

  const { operator, value: operand } = value;
  if (operand === undefined) throw new Error(`The query has no value for "${path}"`);
  if (operator === 'in') return { $in: (operand as unknown[]).filter(usable).map(cast) };
  if (operator === 'contains')
    return { $regex: String(operand).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
  if (operator === 'not')
    return operand instanceof Comparison
      ? { $not: condition(schema, path, operand) }
      : usable(operand) ? { $ne: cast(operand) } : { $exists: true };
  return { [`$${operator}`]: cast(operand) };
}

/** Turns conditions into a MongoDB filter whose values have the types stored in the database. */
export function toFilter<T>(schema: Schema, where: Where<T>): Filter {
  const all: Filter[] = [];
  for (const [key, value] of Object.entries(where)) {
    if (key === 'or' || key === 'and') {
      const groups = (value as Where<T>[]).map((group) => toFilter(schema, group));
      if (key === 'or') all.push(groups.length ? { $or: groups } : { _id: nothing });
      else all.push(...groups);
      continue;
    }
    const path = key === 'id' ? '_id' : key;
    for (const item of Array.isArray(value) ? value : [value])
      all.push({ [path]: condition(schema, path, item) });
  }
  if (all.length === 0) return {};
  return all.length === 1 ? all[0] : { $and: all };
}
