import { AsyncLocalStorage } from 'node:async_hooks';
import { ConflictException } from '@nestjs/common';
import { SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Connection, Model, Schema, Types } from 'mongoose';
import { domainRuleOf, entities, EntityClass, indexesOf, relationsOf } from './entity';
import { Repository } from './repository';
import { tenantPlugin } from './tenant.plugin';

type Values = Record<string, any>;

// Queries made inside a transaction join it without being handed its session.
mongoose.set('transactionAsyncLocalStorage', true);
// Empty text is a value; only a missing one breaks `required`.
Schema.Types.String.checkRequired((value) => typeof value === 'string');

/** The entities of one MongoDB connection. */
export class Database {
  private readonly repositories = new Map<EntityClass, Repository<any>>();
  /** What the database held when an entity was last loaded or stored. */
  private readonly snapshots = new WeakMap<object, Values>();
  /** Snapshots taken inside a transaction. They only count once it has been committed. */
  private readonly pending = new AsyncLocalStorage<Map<object, Values>>();

  constructor(private readonly connection: Connection) {
    for (const entity of entities)
      if (!connection.models[entity.name]) connection.model(entity.name, this.compile(entity));
  }

  /** Creates the collections and indexes, and checks that the server supports transactions. */
  async prepare(): Promise<void> {
    const server = await this.connection.db!.admin().command({ hello: 1 });
    if (!server.setName && server.msg !== 'isdbgrid')
      throw new Error('MongoDB must run as a replica set (one member is enough), because orders use transactions');
    await Promise.all(
      [...entities].map(async (entity) => {
        const model = this.modelOf(entity);
        await model.createCollection();
        await model.createIndexes();
      }),
    );
  }

  modelOf(entity: EntityClass): Model<any> {
    const model = this.connection.models[entity.name];
    if (!model) throw new Error(`${entity.name} is not an @Entity`);
    return model;
  }

  schemaOf(entity: EntityClass): Schema {
    return this.modelOf(entity).schema;
  }

  repository<T extends object>(entity: EntityClass<T>): Repository<T> {
    let repository = this.repositories.get(entity);
    if (!repository) {
      repository = new Repository<T>(this, entity, this.modelOf(entity));
      this.repositories.set(entity, repository);
    }
    return repository;
  }

  snapshotOf(entity: object): Values | undefined {
    return this.pending.getStore()?.get(entity) ?? this.snapshots.get(entity);
  }

  setSnapshot(entity: object, values: Values): void {
    const pending = this.pending.getStore();
    if (pending) pending.set(entity, values);
    else this.snapshots.set(entity, values);
  }

  /** Operations of one transaction must run one after the other. */
  get inTransaction(): boolean {
    return this.pending.getStore() !== undefined;
  }

  async transaction<R>(work: () => Promise<R>): Promise<R> {
    if (this.pending.getStore()) return work();
    let result!: R;
    let attempt = new Map<object, Values>();
    await this.connection.transaction(async () => {
      attempt = new Map();
      result = await this.pending.run(attempt, work);
    });
    for (const [entity, values] of attempt) this.snapshots.set(entity, values);
    return result;
  }

  /** Applies the `onDelete` rules of every relation that points to these records, then deletes them. */
  async deleteWithDependents(entity: EntityClass, ids: Types.ObjectId[]): Promise<void> {
    if (ids.length === 0) return;
    for (const dependent of entities) {
      const model = this.modelOf(dependent);
      for (const relation of relationsOf(dependent)) {
        if (relation.many || relation.targetKey !== '_id' || relation.target() !== entity) continue;
        const filter = { [relation.key]: { $in: ids } };
        if (relation.onDelete === 'CASCADE') {
          const found = await model.find(filter).select('_id').lean();
          await this.deleteWithDependents(dependent, found.map((raw: Values) => raw._id));
        } else if (relation.onDelete === 'SET NULL') {
          await model.updateMany(filter, { $set: { [relation.key]: null } });
        } else if (await model.exists(filter)) {
          throw new ConflictException('لا يمكن الحذف لوجود سجلات أخرى مرتبطة بهذا السجل');
        }
      }
    }
    await this.modelOf(entity).deleteMany({ _id: { $in: ids } });
  }

  private compile(entity: EntityClass): Schema {
    const schema = SchemaFactory.createForClass(entity) as Schema;
    const indexes = indexesOf(entity);
    // Relations are read from both sides, and followed when a record is deleted.
    for (const { key, many } of relationsOf(entity))
      if (!many && !indexes.some(({ fields }) => fields[0] === key)) indexes.push({ fields: [key], unique: false });
    for (const { fields, unique } of indexes)
      schema.index(Object.fromEntries(fields.map((field) => [field, 1])), { unique });
    for (const relation of relationsOf(entity))
      schema.virtual(relation.name, {
        ref: relation.target().name,
        localField: relation.many ? relation.targetKey : relation.key,
        foreignField: relation.many ? relation.key : relation.targetKey,
        justOne: !relation.many,
      });
    schema.plugin(tenantPlugin, { domains: domainRuleOf(entity) });
    return schema;
  }
}
