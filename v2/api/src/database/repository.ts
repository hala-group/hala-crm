import { BadRequestException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { Model, PipelineStage, PopulateOptions, Schema, SortOrder, Types } from 'mongoose';
import type { Database } from './database';
import { EntityClass, hiddenFieldsOf, Relation, relationsOf } from './entity';
import { acrossDomains, currentScope, runAsTenant } from './scope';
import { In, toFilter, Where } from './where';

type Item<V> = NonNullable<V> extends (infer I)[] ? I : NonNullable<V>;
type Direction = 'ASC' | 'DESC';
type Raw = Record<string, any>;

export type Relations<T> = {
  [K in keyof T]?: Item<T[K]> extends object ? boolean | Relations<Item<T[K]>> : never;
};
export type Order<T> = {
  [K in keyof T]?: Item<T[K]> extends Date ? Direction : Item<T[K]> extends object ? Order<Item<T[K]>> : Direction;
};

export interface FindOptions<T> {
  /** An array means "any of these". */
  where?: Where<T> | Where<T>[];
  relations?: Relations<T>;
  order?: Order<T>;
  select?: { [K in keyof T]?: boolean };
  skip?: number;
  take?: number;
}

const isDirection = (value: unknown): value is Direction => value === 'ASC' || value === 'DESC';

/** A copy in which ObjectIds are strings, at any depth. */
export function plain<R>(value: unknown): R {
  if (value instanceof Types.ObjectId) return value.toHexString() as R;
  if (Array.isArray(value)) return value.map((item) => plain(item)) as R;
  if (value instanceof Date) return new Date(value) as R;
  if (value && typeof value === 'object' && !Buffer.isBuffer(value))
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)])) as R;
  return value as R;
}

/**
 * Reads and writes one collection as plain instances of its entity class, with string IDs.
 * Every query is limited to one company: the current one, or the `tenant_id` in its conditions.
 */
export class Repository<T extends object> {
  private readonly schema: Schema;
  private readonly fields: string[];
  private readonly scoped: boolean;

  constructor(
    private readonly database: Database,
    readonly entity: EntityClass<T>,
    readonly model: Model<any>,
  ) {
    this.schema = model.schema;
    this.fields = Object.keys(this.schema.paths).filter((path) => path !== '_id');
    this.scoped = this.fields.includes('tenant_id');
  }

  /** A new instance that is not stored yet. */
  create(values: Partial<T>): T {
    const entity = new this.entity();
    for (const [key, value] of Object.entries(values)) if (value !== undefined) (entity as Raw)[key] = value;
    return entity;
  }

  async find(options: FindOptions<T> = {}): Promise<T[]> {
    return this.within(options.where, async (filter) => {
      const query = this.model.find(filter).lean();
      const sort = Object.entries(options.order ?? {}).filter(([, value]) => isDirection(value));
      if (sort.length) query.sort(this.sort(sort));
      if (options.skip) query.skip(options.skip);
      if (options.take !== undefined) query.limit(options.take);
      const selected = this.selection(options);
      if (selected) query.select(selected);
      const populate = this.populate(this.entity, options.relations, options.order, !options.select);
      if (populate.length) query.populate(populate);
      return ((await query) as Raw[]).map((raw) => this.hydrate(raw, selected));
    });
  }

  async findOne(options: FindOptions<T> & { where: Where<T> | Where<T>[] }): Promise<T | null> {
    return (await this.find({ ...options, take: 1 }))[0] ?? null;
  }

  async findAndCount(options: FindOptions<T> = {}): Promise<[T[], number]> {
    const count = () => this.count({ where: options.where });
    if (this.database.inTransaction) return [await this.find(options), await count()];
    return Promise.all([this.find(options), count()]);
  }

  async count(options: { where?: Where<T> | Where<T>[] } = {}): Promise<number> {
    return this.within(options.where, (filter) => this.model.countDocuments(filter));
  }

  /** Runs `stages` over the records that match `where`. IDs in the result are strings. */
  async aggregate<R>(where: Where<T>, stages: PipelineStage[]): Promise<R[]> {
    return this.within(where, async (filter) =>
      plain<R[]>(await this.model.aggregate([{ $match: filter }, ...stages])),
    );
  }

  /**
   * Stores new records, and only the changed fields of records that were loaded before.
   * Records loaded through a relation are not stored with their parent.
   */
  save(entity: T): Promise<T>;
  save(entities: T[]): Promise<T[]>;
  async save(input: T | T[]): Promise<T | T[]> {
    const list = Array.isArray(input) ? input : [input];
    const created: T[] = [];
    for (const entity of list) {
      if (this.database.snapshotOf(entity) || (await this.adopt(entity))) await this.modify(entity);
      else created.push(entity);
    }
    const byTenant = Object.groupBy(created, (entity) => (this.scoped ? this.tenantOf(entity) : ''));
    for (const group of Object.values(byTenant)) await this.insert(group!);
    return input;
  }

  async update(target: string | Where<T>, changes: Partial<T>): Promise<{ affected: number }> {
    const set: Raw = {};
    for (const [key, value] of Object.entries(changes)) if (value !== undefined) set[key] = this.cast(key, value);
    if (this.fields.includes('updated_at')) set.updated_at = new Date();
    return this.within(this.asWhere(target), async (filter) => {
      await this.checkReferences([set]);
      const result = await this.model.updateMany(filter, { $set: set }, { runValidators: true });
      return { affected: result.matchedCount };
    });
  }

  /** Deletes the matching records and whatever the relations of other entities say must go with them. */
  async delete(target: string | Where<T>): Promise<{ affected: number }> {
    return this.within(this.asWhere(target), (filter) =>
      this.database.transaction(async () => {
        const ids = (await this.model.find(filter).select('_id').lean()).map((raw: Raw) => raw._id);
        // Records of domains that the user cannot see depend on these ones too.
        await acrossDomains(async () => await this.database.deleteWithDependents(this.entity, ids));
        return { affected: ids.length };
      }),
    );
  }

  async remove(input: T | T[]): Promise<void> {
    const list = (Array.isArray(input) ? input : [input]) as Raw[];
    if (list.length === 0) return;
    const tenant = this.scoped ? { tenant_id: this.tenantOf(list[0] as T) } : {};
    await this.delete({ id: In(list.map((entity) => entity.id)), ...tenant } as unknown as Where<T>);
  }

  /** Empties a collection that does not belong to companies. */
  async clear(): Promise<void> {
    if (this.scoped) throw new Error('Company data cannot be cleared');
    await this.model.deleteMany({});
  }

  /** Every repository used inside `work` takes part. `work` may run again after a write conflict. */
  transaction<R>(work: () => Promise<R>): Promise<R> {
    return this.database.transaction(work);
  }

  private asWhere(target: string | Where<T>): Where<T> {
    return typeof target === 'string' ? ({ id: target } as unknown as Where<T>) : target;
  }

  private tenantOf(entity: T): string {
    const tenantId = (entity as Raw).tenant_id;
    if (!tenantId) throw new Error(`${this.entity.name} needs a tenant_id`);
    return String(tenantId);
  }

  /** Runs `work` in the current scope or, outside any scope, in that of the company named in `where`. */
  private async within<R>(
    where: Where<T> | Where<T>[] | undefined,
    work: (filter: Raw) => Promise<R>,
  ): Promise<R> {
    const list = Array.isArray(where) ? where : [where ?? {}];
    // Started inside `run`, because a Mongoose query only reads the scope once it is executed.
    const run = async () => await work(filter);
    const filter = toFilter(this.schema, (list.length === 1 ? list[0] : { or: list }) as Where<T>);
    if (this.scoped && !currentScope()) {
      const tenants = new Set(list.map((item) => (item as Raw).tenant_id));
      const [tenantId] = tenants;
      if (tenants.size !== 1 || typeof tenantId !== 'string' || !Types.ObjectId.isValid(tenantId))
        throw new Error(`A query on ${this.entity.name} must name one company`);
      return runAsTenant(tenantId, run);
    }
    return run();
  }

  private sort(order: [string, unknown][]): Record<string, SortOrder> {
    const sort: Record<string, SortOrder> = {};
    for (const [key, value] of order) sort[key === 'id' ? '_id' : key] = value === 'DESC' ? -1 : 1;
    // Records with equal values keep the order in which they were added.
    sort._id ??= order.at(-1)?.[1] === 'DESC' ? -1 : 1;
    return sort;
  }

  private selection({ select, relations }: FindOptions<T>): string[] | null {
    if (!select) return null;
    const keys = Object.entries(select).filter(([, wanted]) => wanted).map(([key]) => key);
    for (const relation of relationsOf(this.entity))
      if ((relations as Raw | undefined)?.[relation.name] && !relation.many) keys.push(relation.key);
    return keys.map((key) => (key === 'id' ? '_id' : key));
  }

  private populate(entity: EntityClass, wanted: Raw = {}, order: Raw = {}, eager = true): PopulateOptions[] {
    return relationsOf(entity)
      .filter((relation) => wanted[relation.name] || (eager && relation.eager))
      .map((relation) => {
        const target = relation.target();
        const nested = typeof wanted[relation.name] === 'object' ? wanted[relation.name] : {};
        const nestedOrder = order[relation.name] ?? {};
        const hidden = hiddenFieldsOf(target);
        return {
          path: relation.name,
          ordered: this.database.inTransaction,
          populate: this.populate(target, nested, nestedOrder),
          ...(hidden.length ? { select: hidden.map((field) => `-${field}`).join(' ') } : {}),
          ...(relation.many ? { options: { sort: this.sort(Object.entries(nestedOrder)) } } : {}),
        };
      });
  }

  private hydrate(raw: Raw, selected: string[] | null): T {
    const entity = this.build(this.entity, raw, selected);
    this.database.setSnapshot(entity, this.read(entity as Raw));
    return entity as T;
  }

  /** Turns a stored document into an instance. Fields that were never stored read as null. */
  private build(type: EntityClass, raw: Raw, selected: string[] | null = null, isRelation = false): object {
    const entity = new type() as Raw;
    const hidden = isRelation ? hiddenFieldsOf(type) : [];
    if (raw._id !== undefined) entity.id = plain(raw._id);
    for (const path of Object.keys(this.database.schemaOf(type).paths)) {
      if (path === '_id' || hidden.includes(path) || (selected && !selected.includes(path))) continue;
      entity[path] = plain(raw[path] ?? null);
    }
    for (const relation of relationsOf(type)) {
      const value = raw[relation.name];
      if (value === undefined) continue;
      const target = relation.target();
      entity[relation.name] = Array.isArray(value)
        ? value.map((item) => this.build(target, item, null, true))
        : value && this.build(target, value, null, true);
    }
    return entity;
  }

  /** The stored fields of an entity as they are now, copied so that later changes can be noticed. */
  private read(entity: Raw): Raw {
    const values: Raw = {};
    for (const field of this.fields)
      if (entity[field] !== undefined) values[field] = plain(this.cast(field, entity[field]));
    return values;
  }

  private cast(field: string, value: unknown): any {
    const type = this.schema.path(field);
    if (!type) throw new Error(`${this.entity.name} has no field "${field}"`);
    if (value === null) return null;
    if (type.instance === 'Array') return Array.from(value as unknown[], String);
    if (type.instance === 'Mixed') return value;
    try {
      // The setter that rounds decimals runs before the conversion, so numbers sent as text are converted first.
      const converted = type.cast(value);
      return type instanceof Schema.Types.Number ? (type as any).applySetters(converted, null) : converted;
    } catch {
      throw new BadRequestException(`قيمة غير صالحة للحقل ${field}`);
    }
  }

  /** An entity built by hand with the ID of a stored record counts as that record. */
  private async adopt(entity: T): Promise<boolean> {
    const { id } = entity as Raw;
    if (!id) return false;
    const where = { id, ...(this.scoped ? { tenant_id: this.tenantOf(entity) } : {}) } as unknown as Where<T>;
    const stored = await this.within(where, (filter) => this.model.findOne(filter).lean());
    if (!stored) return false;
    this.database.setSnapshot(entity, this.read(this.build(this.entity, stored) as Raw));
    return true;
  }

  private async modify(entity: T): Promise<void> {
    const before = this.database.snapshotOf(entity)!;
    const after = this.read(entity as Raw);
    delete after.updated_at;
    const changed = Object.keys(after).filter((field) => !isDeepStrictEqual(after[field], before[field]));
    if (changed.length === 0) return;
    if (changed.includes('tenant_id')) throw new Error('A record cannot move to another company');
    if (this.fields.includes('updated_at')) {
      after.updated_at = new Date();
      changed.push('updated_at');
    }
    const set = Object.fromEntries(changed.map((field) => [field, this.cast(field, after[field])]));
    const where = {
      id: (entity as Raw).id,
      ...(this.scoped ? { tenant_id: before.tenant_id } : {}),
    } as unknown as Where<T>;
    await this.within(where, async (filter) => {
      await this.checkReferences([set]);
      const result = await this.model.updateOne(filter, { $set: set }, { runValidators: true });
      if (result.matchedCount === 0) throw new Error(`${this.entity.name} no longer exists`);
    });
    this.store(entity, after);
  }

  private async insert(list: T[]): Promise<void> {
    if (list.length === 0) return;
    const now = new Date();
    const documents = list.map((entity) => {
      const values: Raw = this.read(entity as Raw);
      if ((entity as Raw).id) values._id = (entity as Raw).id;
      for (const field of ['created_at', 'updated_at']) if (this.fields.includes(field)) values[field] ??= now;
      // Fills in the default values.
      return new this.model(values).toObject() as Raw;
    });
    const where = (this.scoped ? { tenant_id: this.tenantOf(list[0]) } : {}) as unknown as Where<T>;
    await this.within(where, async () => {
      await this.checkReferences(documents);
      await this.model.insertMany(documents);
    });
    list.forEach((entity, index) => {
      (entity as Raw).id = plain(documents[index]._id);
      this.store(entity, this.read(this.build(this.entity, documents[index]) as Raw));
    });
  }

  /** Shows the stored values on the entity and remembers them. */
  private store(entity: T, values: Raw): void {
    Object.assign(entity, plain<Raw>(values));
    this.database.setSnapshot(entity, { ...this.database.snapshotOf(entity), ...values });
  }

  /** Refuses IDs of records that do not exist or that belong to another company. */
  private async checkReferences(documents: Raw[]): Promise<void> {
    for (const relation of relationsOf(this.entity))
      if (!relation.many) await this.checkReference(relation, documents);
  }

  private async checkReference(relation: Relation, documents: Raw[]): Promise<void> {
    const keys = [...new Set(documents.map((document) => document[relation.key]).filter(Boolean).map(String))];
    if (keys.length === 0) return;
    const model = this.database.modelOf(relation.target());
    const found = await model.countDocuments({ [relation.targetKey]: { $in: keys } });
    if (found !== keys.length) throw new BadRequestException(`السجل المرتبط غير موجود (${relation.key})`);
  }
}
