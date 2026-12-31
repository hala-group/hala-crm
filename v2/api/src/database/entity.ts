import { Prop, PropOptions, Schema } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';

export type EntityClass<T extends object = object> = new () => T;
export type DeleteRule = 'CASCADE' | 'SET NULL' | 'RESTRICT';

export interface Relation {
  name: string;
  target: () => EntityClass;
  /** Field on this entity for `BelongsTo`, or on the target for `HasMany`. */
  key: string;
  many: boolean;
  /** Field of the target that `key` points to. */
  targetKey: string;
  eager: boolean;
  onDelete: DeleteRule;
}

/** How a record belongs to business domains, and so which users may see it. */
export interface DomainRule {
  /** Field with the ID of the domain, or with a list of them. */
  domain: string;
  /** Field with the ID of the WhatsApp number, for records that also need access to the number. */
  account?: string;
  /** Records without a domain are visible in every domain. */
  optional?: boolean;
}

interface EntityIndex {
  fields: string[];
  unique: boolean;
}

/** Every entity whose file has been loaded. Delete rules are followed through this list. */
export const entities = new Set<EntityClass>();
const relations = new Map<object, Relation[]>();
const indexes = new Map<object, EntityIndex[]>();
const hidden = new Map<object, string[]>();
const domainRules = new Map<object, DomainRule>();

function add<V>(store: Map<object, V[]>, prototype: object, value: V): void {
  store.set(prototype, [...(store.get(prototype) ?? []), value]);
}

/** Values declared on a class and on the classes it extends. */
function inherited<V>(store: Map<object, V[]>, entity: EntityClass): V[] {
  const values: V[] = [];
  for (let proto = entity.prototype; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto))
    values.push(...(store.get(proto) ?? []));
  return values;
}

export const relationsOf = (entity: EntityClass): Relation[] => inherited(relations, entity);
export const indexesOf = (entity: EntityClass): EntityIndex[] => inherited(indexes, entity);
export const hiddenFieldsOf = (entity: EntityClass): string[] => inherited(hidden, entity);

/** Users see only the records of their own domains, in every query. */
export function InDomains(rule: DomainRule): ClassDecorator {
  return (target) => void domainRules.set(target.prototype, rule);
}
export const domainRuleOf = (entity: EntityClass): DomainRule | undefined => domainRules.get(entity.prototype);

/** A class stored in its own collection. Text is compared and sorted without regard to letter case. */
export function Entity(collection: string): ClassDecorator {
  return (target) => {
    entities.add(target as unknown as EntityClass);
    Schema({
      collection,
      collation: { locale: 'en', strength: 2 },
      versionKey: false,
      id: false,
      minimize: false,
      autoCreate: false,
      autoIndex: false,
    })(target);
  };
}

/** On a class: an index over several fields. On a property: an index over that field. */
export function Index(fields?: string[], options: { unique?: boolean } = {}) {
  return (target: object, property?: string | symbol): void => {
    const prototype = property ? target : (target as EntityClass).prototype;
    add(indexes, prototype, { fields: fields ?? [String(property)], unique: options.unique ?? false });
  };
}

/** The ID of another record: a string in code, an ObjectId in the database. */
export function RefId(options: { nullable?: boolean } = {}): PropertyDecorator {
  return Prop({
    type: SchemaTypes.ObjectId,
    ...(options.nullable ? { default: null } : { required: true }),
  } as PropOptions);
}

/** The IDs of several other records. */
export function RefIds(): PropertyDecorator {
  return Prop({ type: [SchemaTypes.ObjectId], default: [] } as PropOptions);
}

/** A number kept to a fixed count of decimal places. */
export function Decimal(places: number, options: { nullable?: boolean; default?: number } = {}): PropertyDecorator {
  const factor = 10 ** places;
  return Prop({
    type: Number,
    set: (value: unknown) =>
      typeof value === 'number' ? Math.round((value + Number.EPSILON) * factor) / factor : value,
    ...(options.nullable
      ? { default: null }
      : options.default === undefined ? { required: true } : { default: options.default }),
  } as PropOptions);
}

/** Never loaded when the record comes in through a relation of another record. */
export function Hidden(): PropertyDecorator {
  return (prototype, property) => add(hidden, prototype, String(property));
}

/** `key` on this entity holds the ID of `target`. `onDelete` says what happens here when the target is deleted. */
export function BelongsTo(
  target: () => EntityClass<any>,
  key: string,
  options: { onDelete?: DeleteRule; eager?: boolean; targetKey?: string } = {},
): PropertyDecorator {
  return (prototype, property) =>
    add(relations, prototype, {
      name: String(property),
      target,
      key,
      many: false,
      targetKey: options.targetKey ?? '_id',
      eager: options.eager ?? false,
      onDelete: options.onDelete ?? 'RESTRICT',
    });
}

/** The records of `target` whose `key` holds the ID of this entity. */
export function HasMany(target: () => EntityClass<any>, key: string): PropertyDecorator {
  return (prototype, property) =>
    add(relations, prototype, {
      name: String(property),
      target,
      key,
      many: true,
      targetKey: '_id',
      eager: false,
      onDelete: 'RESTRICT',
    });
}
